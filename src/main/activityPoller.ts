// src/main/activityPoller.ts
// Handles background polling to detect the currently active window,
// with zero-width character sanitization, 2s minimum focus debounce, and system classification.

import { BrowserWindow, powerMonitor } from 'electron'
import {
  sanitizeString,
  normalizeAppName,
  isSystemActivity
} from '../shared/activityUtils'
import { formatEpochTime } from '../shared/timeUtils'

// Data structure representing an active window event
export interface ActivityData {
  appName: string
  title: string
  timestamp: string
  startedAt: number
  durationMs: number
  category: 'app' | 'system'
}

export type ActivityCallback = (data: ActivityData) => void

// Polling interval timer
let pollTimer: NodeJS.Timeout | null = null
let isPolling = false

// Registered subscriber callback
let activityCallback: ActivityCallback | null = null

// macOS permission warning flag
let hasWarnedMacPermission = false

// Candidate window tracking for the 2-second minimum focus rule
interface ActiveCandidate {
  appName: string
  title: string
  firstSeen: number
  lastSeen: number
  emitted: boolean
  category: 'app' | 'system'
}

let activeCandidate: ActiveCandidate | null = null
let lastEmittedAt = 0
let isLockedOrSuspended = false

/**
 * Marks system lock or suspend state.
 * When locked or suspended, no activity is logged, and current activity is marked as "Locked".
 */
export function setLockedOrSuspended(locked: boolean): void {
  isLockedOrSuspended = locked
  if (locked) {
    if (activeCandidate && activeCandidate.emitted) {
      finalizeCandidate(activeCandidate)
      activeCandidate = null
    }
    // Problem 4: Mark the current activity as "Locked", not LockApp
    if (activityCallback) {
      activityCallback({
        appName: 'System',
        title: 'Locked',
        timestamp: formatEpochTime(Date.now()),
        startedAt: Date.now(),
        durationMs: 0,
        category: 'system'
      })
    }
  }
}

/**
 * Emits final duration update for an active window session when focus moves away.
 * The 2s rule: windows focused for less than 2s are not saved at all.
 */
function finalizeCandidate(candidate: ActiveCandidate): void {
  const durationMs = candidate.lastSeen - candidate.firstSeen
  if (durationMs < 2000) {
    return
  }
  const timestamp = formatEpochTime(candidate.firstSeen)
  const displayTitle = candidate.title || '(No title)'

  if (activityCallback) {
    activityCallback({
      appName: candidate.appName,
      title: displayTitle,
      timestamp,
      startedAt: candidate.firstSeen,
      durationMs,
      category: candidate.category
    })
  }
}

/**
 * Checks platform compatibility and logs warnings (e.g. Linux Wayland).
 */
function checkPlatformCompatibility(): void {
  if (process.platform === 'linux' && process.env.XDG_SESSION_TYPE === 'wayland') {
    console.warn(
      '[activityPoller] Warning: Wayland session detected (XDG_SESSION_TYPE=wayland). Active window tracking may not work without X11 or a desktop-specific extension.'
    )
  }
}

/**
 * Performs a single check of the active foreground window.
 */
async function pollActiveWindow(): Promise<void> {
  if (isPolling || isLockedOrSuspended) return
  isPolling = true

  try {
    const { activeWindow } = await import('get-windows')
    const win = await activeWindow()
    const now = Date.now()

    if (!win) {
      // User minimized or desktop with no active handle
      if (activeCandidate && activeCandidate.emitted) {
        finalizeCandidate(activeCandidate)
        activeCandidate = null
      }
      return
    }

    // 1. Sanitize raw strings (strips zero-width characters \u200B-\u200D, \uFEFF)
    const rawAppName = win.owner?.name ?? 'Unknown App'
    const rawTitle = win.title ?? ''

    const sanitizedApp = normalizeAppName(rawAppName)
    const sanitizedTitle = sanitizeString(rawTitle)

    // Problem 4: If LockApp detected, mark screen as locked and do not log activity
    if (sanitizedApp.toLowerCase() === 'lockapp' || sanitizedTitle.toLowerCase().includes('lockapp')) {
      setLockedOrSuspended(true)
      return
    }

    // 2. Ignore Time Tracker's own window
    const isOurAppFocused = BrowserWindow.getAllWindows().some(
      (bw) => !bw.isDestroyed() && bw.isFocused()
    )
    const isOurAppWindow =
      win.owner?.processId === process.pid ||
      sanitizedApp === 'Time Tracker' ||
      sanitizedApp === 'time-tracker' ||
      (sanitizedApp === 'Electron' && (sanitizedTitle.includes('Time Tracker') || isOurAppFocused))

    if (isOurAppFocused || isOurAppWindow) {
      if (activeCandidate && activeCandidate.emitted) {
        finalizeCandidate(activeCandidate)
        activeCandidate = null
      }
      return
    }

    // 3. macOS permission warning
    if (process.platform === 'darwin' && !sanitizedTitle && !hasWarnedMacPermission) {
      console.warn(
        '[activityPoller] Warning: Window title is empty. On macOS, window titles require Screen Recording permission. Enable it in: System Settings > Privacy & Security > Screen Recording.'
      )
      hasWarnedMacPermission = true
    }

    const category: 'app' | 'system' = isSystemActivity(sanitizedApp, sanitizedTitle)
      ? 'system'
      : 'app'

    // 4. Evaluate candidate for the 2-second minimum focus duration rule
    if (
      activeCandidate &&
      activeCandidate.appName === sanitizedApp &&
      activeCandidate.title === sanitizedTitle
    ) {
      // Window is still focused: update lastSeen
      activeCandidate.lastSeen = now
      const durationMs = activeCandidate.lastSeen - activeCandidate.firstSeen

      // If active for >= 2000ms (2s) and not yet emitted, emit it now!
      if (!activeCandidate.emitted && durationMs >= 2000) {
        activeCandidate.emitted = true
        lastEmittedAt = now
        const timestamp = formatEpochTime(activeCandidate.firstSeen)
        const displayTitle = sanitizedTitle || '(No title)'

        console.log(`[${timestamp}] ${sanitizedApp} | ${displayTitle}`)

        if (activityCallback) {
          activityCallback({
            appName: sanitizedApp,
            title: displayTitle,
            timestamp,
            startedAt: activeCandidate.firstSeen,
            durationMs,
            category
          })
        }
      } else if (activeCandidate.emitted && now - lastEmittedAt >= 3000) {
        // While user continues working in the same window, emit periodic duration updates every 3 seconds
        lastEmittedAt = now
        const timestamp = formatEpochTime(activeCandidate.firstSeen)
        const displayTitle = sanitizedTitle || '(No title)'

        if (activityCallback) {
          activityCallback({
            appName: sanitizedApp,
            title: displayTitle,
            timestamp,
            startedAt: activeCandidate.firstSeen,
            durationMs,
            category
          })
        }
      }
    } else {
      // If previous candidate had been emitted, emit final duration before switching
      if (activeCandidate && activeCandidate.emitted) {
        finalizeCandidate(activeCandidate)
      }

      // Window changed: start a new candidate (must remain active >= 2s before emitting)
      activeCandidate = {
        appName: sanitizedApp,
        title: sanitizedTitle,
        firstSeen: now,
        lastSeen: now,
        emitted: false,
        category
      }
      lastEmittedAt = now
    }
  } catch (error) {
    if (
      process.platform === 'darwin' &&
      error instanceof Error &&
      error.message.includes('permission')
    ) {
      if (!hasWarnedMacPermission) {
        console.warn(
          '[activityPoller] Permission error on macOS: Please grant Screen Recording permission in System Settings > Privacy & Security > Screen Recording.'
        )
        hasWarnedMacPermission = true
      }
    } else {
      console.error('[activityPoller] Error polling active window:', error)
    }
  } finally {
    isPolling = false
  }
}

/**
 * Starts active window polling.
 * Uses a 1-second interval to accurately check the 2-second focus threshold.
 */
export function startActivityPoller(onChange?: ActivityCallback): void {
  activityCallback = onChange ?? null

  if (pollTimer) return

  checkPlatformCompatibility()

  // Register OS lock and suspend handlers to stop tracking and mark activity as "Locked"
  powerMonitor.on('lock-screen', () => setLockedOrSuspended(true))
  powerMonitor.on('unlock-screen', () => setLockedOrSuspended(false))
  powerMonitor.on('suspend', () => setLockedOrSuspended(true))
  powerMonitor.on('resume', () => setLockedOrSuspended(false))

  pollActiveWindow()

  // Poll every 1 second (1000ms)
  pollTimer = setInterval(pollActiveWindow, 1000)
}

/**
 * Stops active window polling and cleans up state.
 */
export function stopActivityPoller(): void {
  if (pollTimer) {
    clearInterval(pollTimer)
    pollTimer = null
  }
  if (activeCandidate && activeCandidate.emitted) {
    finalizeCandidate(activeCandidate)
  }
  activityCallback = null
  activeCandidate = null
  isPolling = false
}
