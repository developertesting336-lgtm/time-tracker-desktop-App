// src/main/activityPoller.ts
// Background polling service and Activity State Machine (main process single source of truth).
// Handles window detection, junk filtering, generation-based in-flight poll invalidation,
// and state broadcast to renderer.

import { app, BrowserWindow } from 'electron'
import { randomUUID } from 'crypto'
import {
  sanitizeString,
  normalizeAppName
} from '../shared/activityUtils'
import {
  insertActivitySegment,
  extendActivitySegment,
  logActivity,
  setSetting
} from './db'
import { getTimerState, onEntryFinalized } from './timerService'

export type ActivityStatus =
  | 'tracking'
  | 'desktop'
  | 'self'
  | 'locked'
  | 'idle'
  | 'sleeping'
  | 'paused'
  | 'permission_denied'

export interface ActivityState {
  status: ActivityStatus
  appName: string | null
  windowTitle: string | null
  updatedAt: number
}

// Current Activity State Machine (single source of truth)
let currentActivityState: ActivityState = {
  status: 'paused',
  appName: null,
  windowTitle: null,
  updatedAt: Date.now()
}

// Generation counter to invalidate in-flight polls that complete after lock/pause
let pollGeneration = 0

// Polling interval: 2.5 seconds
const POLL_INTERVAL_MS = 2500
let pollTimer: NodeJS.Timeout | null = null
let isPolling = false

// Active segment being continuously extended in SQLite
interface ActiveSegmentState {
  id: string
  entryId: string | null
  appName: string
  windowTitle: string
  startedAt: number
  endedAt: number
}

let activeSegment: ActiveSegmentState | null = null

let segmentsChangedDebounceTimer: NodeJS.Timeout | null = null

/**
 * Notifies all open windows that stored activity segments or time entries have changed.
 * Debounced to 500ms to coalesce multiple rapid mutations into a single IPC event.
 */
export function notifySegmentsChangedDebounced(): void {
  if (segmentsChangedDebounceTimer) {
    clearTimeout(segmentsChangedDebounceTimer)
  }
  segmentsChangedDebounceTimer = setTimeout(() => {
    segmentsChangedDebounceTimer = null
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) {
        win.webContents.send('activity:segmentsChanged')
      }
    }
  }, 500)
}

// Automatically trigger segmentsChanged whenever a time entry is finalized/stopped/recovered
onEntryFinalized(() => {
  notifySegmentsChangedDebounced()
})

/**
 * Returns current activity state snapshot.
 */
export function getActivityState(): ActivityState {
  return currentActivityState
}

/**
 * Broadcasts current activity state to all open windows.
 */
export function broadcastActivityState(): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) {
      win.webContents.send('activity:stateChanged', currentActivityState)
      win.webContents.send('activity-changed', currentActivityState)
    }
  }
}

/**
 * Sets new activity state and immediately pushes to renderer.
 * When status is not 'tracking', appName and windowTitle are strictly null.
 */
export function setActivityState(
  status: ActivityStatus,
  appName: string | null = null,
  windowTitle: string | null = null,
  timestamp: number = Date.now()
): void {
  currentActivityState = {
    status,
    appName: status === 'tracking' ? appName : null,
    windowTitle: status === 'tracking' ? windowTitle : null,
    updatedAt: timestamp
  }
  broadcastActivityState()
}

/**
 * Filters junk Windows OS process noise.
 * Ignores:
 * - explorer.exe with empty title, Program Manager, or desktop handle
 * - LockApp.exe / LogonUI.exe
 * - SearchHost / ShellExperienceHost with no title
 * - Any sample with empty title AND empty app name
 */
export function isJunkWindow(
  rawProcess: string,
  rawAppName: string,
  rawTitle: string
): boolean {
  const normProcess = rawProcess.toLowerCase()
  const normApp = rawAppName.trim().toLowerCase()
  const normTitle = rawTitle.trim()

  // 1. Empty title AND empty app name
  if (!normApp && !normTitle) {
    return true
  }

  // 2. LockApp.exe or LogonUI.exe
  if (
    normProcess.includes('lockapp') ||
    normApp.includes('lockapp') ||
    normTitle.toLowerCase().includes('lockapp') ||
    normProcess.includes('logonui') ||
    normApp.includes('logonui') ||
    normTitle.toLowerCase() === 'locked'
  ) {
    return true
  }

  // 3. explorer.exe / Windows Explorer with empty title or shell desktop
  const isExplorer =
    normProcess.endsWith('explorer.exe') ||
    normApp === 'explorer' ||
    normApp === 'explorer.exe' ||
    normApp === 'windows explorer' ||
    normApp === 'file explorer'

  if (
    isExplorer &&
    (!normTitle ||
      normTitle === '(No title)' ||
      normTitle.toLowerCase() === 'program manager' ||
      normTitle.toLowerCase() === 'desktop' ||
      normTitle.toLowerCase() === 'file explorer' ||
      normTitle.toLowerCase() === 'windows explorer')
  ) {
    return true
  }

  // 4. SearchHost or ShellExperienceHost with no title
  const isSearchOrShell =
    normProcess.includes('searchhost') ||
    normProcess.includes('shellexperiencehost') ||
    normApp.includes('searchhost') ||
    normApp.includes('shellexperiencehost') ||
    normApp.includes('startmenuexperiencehost')

  if (isSearchOrShell && !normTitle) {
    return true
  }

  return false
}

/**
 * Closes and flushes the currently open segment at the specified timestamp.
 */
export function finalizeCurrentSegment(timestamp?: number): void {
  if (activeSegment) {
    const end = timestamp ?? Date.now()
    extendActivitySegment(activeSegment.id, end)
    activeSegment = null
    notifySegmentsChangedDebounced()
  }
}

/**
 * Event: Screen Locked
 * Immediately stops poller, increments generation, flushes segment,
 * and sets status to 'locked' with appName = null. Never keeps the last app.
 */
export function onSystemLock(timestamp: number = Date.now()): void {
  pollGeneration++
  stopActivityPoller()
  finalizeCurrentSegment(timestamp)
  setActivityState('locked', null, null, timestamp)
  console.log('[activityPoller] System locked: poller stopped, state set to locked.')
}

/**
 * Event: Screen Unlocked
 * Does NOT show the previous app. Sets status to 'desktop' (appName = null)
 * until a fresh poll returns a real window.
 */
export function onSystemUnlock(timestamp: number = Date.now()): void {
  finalizeCurrentSegment(timestamp)
  setActivityState('desktop', null, null, timestamp)
  console.log('[activityPoller] System unlocked: state reset to desktop.')
}

/**
 * Event: System Suspend (Sleep)
 * Stops poller, flushes segment, and sets status to 'sleeping' with appName = null.
 */
export function onSystemSuspend(timestamp: number = Date.now()): void {
  pollGeneration++
  stopActivityPoller()
  finalizeCurrentSegment(timestamp)
  setActivityState('sleeping', null, null, timestamp)
  console.log('[activityPoller] System suspend: state set to sleeping.')
}

/**
 * Event: Idle Inactivity Auto-pause
 * Stops poller, flushes segment at backdated pause time, and sets status to 'idle' with appName = null.
 */
export function onSystemIdle(timestamp: number = Date.now()): void {
  pollGeneration++
  stopActivityPoller()
  finalizeCurrentSegment(timestamp)
  setActivityState('idle', null, null, timestamp)
  console.log('[activityPoller] System idle: state set to idle.')
}

/**
 * Event: Timer Paused (manual or general)
 * Stops poller, flushes segment, and sets status accordingly with appName = null.
 */
export function onTimerPause(reason?: string, timestamp: number = Date.now()): void {
  pollGeneration++
  stopActivityPoller()
  finalizeCurrentSegment(timestamp)
  const status: ActivityStatus =
    reason === 'locked'
      ? 'locked'
      : reason === 'sleep'
        ? 'sleeping'
        : reason === 'idle'
          ? 'idle'
          : 'paused'
  setActivityState(status, null, null, timestamp)
}

/**
 * Event: Timer Resumed or Started
 * Sets initial state to 'self' if our window is focused, else 'desktop', then starts poller.
 */
export function onTimerResume(): void {
  const isOurAppFocused = BrowserWindow.getAllWindows().some(
    (bw) => !bw.isDestroyed() && bw.isFocused()
  )
  if (isOurAppFocused) {
    setActivityState('self', null, null, Date.now())
  } else {
    setActivityState('desktop', null, null, Date.now())
  }
  startActivityPoller()
}

/**
 * Checks if a target PID belongs to our main Electron process or its child processes.
 */
function isOurProcess(targetPid?: number): boolean {
  if (!targetPid) return false
  if (targetPid === process.pid) return true
  try {
    for (const metric of app.getAppMetrics()) {
      if (metric.pid === targetPid) {
        return true
      }
    }
  } catch {
    // ignore
  }
  return false
}

/**
 * Checks if raw app name or window title matches our app as a fallback.
 */
function isOurAppNameOrTitle(rawAppName: string, rawTitle: string): boolean {
  const normApp = rawAppName.trim().toLowerCase()
  const normTitle = rawTitle.trim().toLowerCase()
  let ourAppName = 'time tracker'
  try {
    ourAppName = (app.getName() || 'time tracker').trim().toLowerCase()
  } catch {
    // ignore
  }

  if (
    normApp === ourAppName ||
    normApp === 'time tracker' ||
    normApp === 'time-tracker' ||
    (normApp === 'electron' &&
      (normTitle.includes('time tracker') ||
        normTitle.includes('time-tracker') ||
        normTitle === 'electron'))
  ) {
    return true
  }
  return false
}

/**
 * Checks if an active window belongs to our own app (by PID, child PIDs, or app name/title).
 */
export function isOurAppFocusedOrWindow(win: any): boolean {
  const isFocused = BrowserWindow.getAllWindows().some(
    (bw) => !bw.isDestroyed() && bw.isFocused()
  )
  if (isFocused) return true

  if (!win) return false
  const targetPid = win.owner?.processId
  if (isOurProcess(targetPid)) return true

  const rawAppName = win.owner?.name ?? ''
  const rawTitle = win.title ?? ''
  return isOurAppNameOrTitle(rawAppName, rawTitle)
}

/**
 * Performs a single check of the active foreground window.
 */
async function pollActiveWindow(): Promise<void> {
  if (isPolling) return

  const timer = getTimerState()
  if (timer.status !== 'running') {
    finalizeCurrentSegment()
    return
  }

  isPolling = true
  const thisGen = pollGeneration
  const now = Date.now()
  setSetting('last_poll_at', String(now))

  try {
    // 1. If our own window is focused, skip external window poll and set status 'self'
    const isOurAppFocused = BrowserWindow.getAllWindows().some(
      (bw) => !bw.isDestroyed() && bw.isFocused()
    )
    if (isOurAppFocused) {
      finalizeCurrentSegment(now)
      setActivityState('self', null, null, now)
      return
    }

    const { activeWindow } = await import('get-windows')
    const win = await activeWindow()

    // Rule: Invalidate in-flight poll result that returns after lock/pause
    if (thisGen !== pollGeneration) {
      console.log('[activityPoller] Ignored late poll result arriving after lock/pause.')
      return
    }

    if (getTimerState().status !== 'running') {
      return
    }

    // Double-check if our app gained focus while activeWindow() was in-flight
    if (BrowserWindow.getAllWindows().some((bw) => !bw.isDestroyed() && bw.isFocused())) {
      finalizeCurrentSegment(now)
      setActivityState('self', null, null, now)
      return
    }

    // Check if the external window belongs to our app (by PID, child PIDs, or app name/title)
    if (isOurAppFocusedOrWindow(win)) {
      finalizeCurrentSegment(now)
      setActivityState('self', null, null, now)
      return
    }

    // If poll returns no window: set status 'desktop' (no activity_segments written)
    if (!win) {
      finalizeCurrentSegment(now)
      setActivityState('desktop', null, null, now)
      return
    }

    const rawProcess = (win.owner?.path || win.owner?.name || '').toLowerCase()
    const rawAppName = win.owner?.name ?? ''
    const rawTitle = win.title ?? ''

    // If junk window: set status 'desktop' (no activity_segments written)
    if (isJunkWindow(rawProcess, rawAppName, rawTitle)) {
      finalizeCurrentSegment(now)
      setActivityState('desktop', null, null, now)
      return
    }

    // macOS Screen Recording permission check
    if (process.platform === 'darwin' && !rawTitle) {
      finalizeCurrentSegment(now)
      setActivityState('permission_denied', null, null, now)
      return
    }

    const cleanAppName = normalizeAppName(rawAppName)
    const cleanTitle = sanitizeString(rawTitle) || '(No title)'

    // Fresh real window detected: set status 'tracking'
    setActivityState('tracking', cleanAppName, cleanTitle, now)

    // Write / extend activity_segments ONLY for tracking real apps
    if (
      activeSegment &&
      activeSegment.appName === cleanAppName &&
      activeSegment.windowTitle === cleanTitle &&
      activeSegment.entryId === timer.entryId
    ) {
      activeSegment.endedAt = now
      extendActivitySegment(activeSegment.id, now)
    } else {
      finalizeCurrentSegment(now)
      const segId = randomUUID()
      activeSegment = {
        id: segId,
        entryId: timer.entryId,
        appName: cleanAppName,
        windowTitle: cleanTitle,
        startedAt: now,
        endedAt: now
      }

      insertActivitySegment({
        id: segId,
        entry_id: timer.entryId,
        app_name: cleanAppName,
        window_title: cleanTitle,
        started_at: now,
        ended_at: now
      })

      // Backward compatibility log
      logActivity(cleanAppName, cleanTitle, now, 0, timer.entryId)
    }
  } catch (error) {
    console.error('[activityPoller] Error polling active window:', error)
  } finally {
    isPolling = false
  }
}

/**
 * Triggers an immediate active window poll, resetting the polling interval.
 * Called when our app window gains or loses focus.
 */
export function resumePollingImmediate(): void {
  const timer = getTimerState()
  if (timer.status === 'running') {
    if (pollTimer) {
      clearInterval(pollTimer)
      pollTimer = setInterval(pollActiveWindow, POLL_INTERVAL_MS)
    }
    pollActiveWindow()
  }
}

/**
 * Starts the active window polling loop.
 */
export function startActivityPoller(): void {
  if (pollTimer) return
  pollActiveWindow()
  pollTimer = setInterval(pollActiveWindow, POLL_INTERVAL_MS)
  console.log('[activityPoller] Started active window tracking.')
}

/**
 * Stops active window polling and finalizes the active segment.
 */
export function stopActivityPoller(): void {
  if (pollTimer) {
    clearInterval(pollTimer)
    pollTimer = null
  }
  finalizeCurrentSegment()
  isPolling = false
  console.log('[activityPoller] Stopped active window tracking.')
}
