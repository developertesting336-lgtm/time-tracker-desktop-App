// src/main/timerService.ts
// Single source of truth for timer state in the main process.
// Enforces exactly one active timer, timestamp-based tracking, automatic pause back-dating,
// heartbeat persistence to SQLite, reboot/crash recovery, and single-click resume without away time.

import { randomUUID } from 'crypto'
import { BrowserWindow } from 'electron'
import {
  TimeEntryRecord,
  saveTimeEntry,
  getEntryById,
  getActiveOrPausedEntry,
  stopAllActiveEntries,
  updateHeartbeat
} from './db'
import { IDLE_THRESHOLD_SECONDS } from './constants'
import { onTimerPause, onTimerResume } from './activityPoller'
import { safeOnTimerPause, safeOnTimerResume } from './services/inputTracker'

export type TimerStatus = 'running' | 'paused' | 'stopped'
export type PauseReason = 'manual' | 'idle' | 'locked' | 'sleep' | null

export interface TimerState {
  entryId: string | null
  projectId: string | null
  startedAt: number | null
  accumulatedMs: number
  status: TimerStatus
  pauseReason: PauseReason
  pausedAt: number | null
  lastHeartbeatAt: number | null
  elapsedSeconds: number
}

// In-memory single active timer state
let currentState: TimerState = {
  entryId: null,
  projectId: null,
  startedAt: null,
  accumulatedMs: 0,
  status: 'stopped',
  pauseReason: null,
  pausedAt: null,
  lastHeartbeatAt: null,
  elapsedSeconds: 0
}

// Mutual exclusion lock to prevent rapid concurrent timer starts
let isStartLockAcquired = false

// Heartbeat interval timer ID (persists last_heartbeat_at to DB every 5s)
let heartbeatInterval: NodeJS.Timeout | null = null

// Stored crash recovery notice
let recoveryNotice: string | null = null

/**
 * Calculates current elapsed milliseconds strictly from timestamps.
 * Elapsed = accumulatedMs + (running ? Date.now() - startedAt : 0).
 */
export function calculateElapsedMs(state: TimerState, now: number = Date.now()): number {
  if (state.status === 'running' && state.startedAt) {
    return state.accumulatedMs + Math.max(0, now - state.startedAt)
  }
  return state.accumulatedMs
}

/**
 * Calculates current elapsed seconds with Math.round.
 */
export function calculateElapsedSeconds(state: TimerState, now: number = Date.now()): number {
  const ms = calculateElapsedMs(state, now)
  return Math.round(ms / 1000)
}

type TimerStateListener = (state: TimerState) => void
const stateListeners: Set<TimerStateListener> = new Set()

type EntryFinalizedListener = (entryId: string) => void
const entryFinalizedListeners: Set<EntryFinalizedListener> = new Set()

/**
 * Registers an internal listener for closed/finalized entries (e.g. sync worker trigger).
 */
export function onEntryFinalized(listener: EntryFinalizedListener): () => void {
  entryFinalizedListeners.add(listener)
  return () => {
    entryFinalizedListeners.delete(listener)
  }
}

function notifyEntryFinalized(entryId: string): void {
  for (const listener of entryFinalizedListeners) {
    try {
      listener(entryId)
    } catch (err) {
      console.error('[TimerService] Error in entryFinalized listener:', err)
    }
  }
}

/**
 * Registers an internal listener for timer state transitions (e.g. system tray).
 */
export function onTimerStateChange(listener: TimerStateListener): () => void {
  stateListeners.add(listener)
  return () => {
    stateListeners.delete(listener)
  }
}

/**
 * Helper to broadcast current timer state to all open windows and internal listeners.
 */
export function broadcastTimerState(): void {
  const stateSnapshot = getTimerState()
  for (const listener of stateListeners) {
    try {
      listener(stateSnapshot)
    } catch (err) {
      console.error('[timerService] Error in state listener:', err)
    }
  }
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) {
      win.webContents.send('timer:stateChanged', stateSnapshot)
    }
  }
}

/**
 * Starts the periodic heartbeat writing last_heartbeat_at to SQLite.
 */
function startHeartbeat(entryId: string): void {
  stopHeartbeat()
  heartbeatInterval = setInterval(() => {
    const now = Date.now()
    currentState.lastHeartbeatAt = now
    updateHeartbeat(entryId, now)
  }, 5000)
}

/**
 * Stops the heartbeat interval.
 */
function stopHeartbeat(): void {
  if (heartbeatInterval) {
    clearInterval(heartbeatInterval)
    heartbeatInterval = null
  }
}

/**
 * Initializes timer service on app launch: evaluates crash recovery from SQLite.
 */
export function initTimerService(): void {
  const persisted = getActiveOrPausedEntry()
  if (!persisted) {
    console.log('[TimerService] No un-ended timer session found on launch.')
    return
  }

  const now = Date.now()
  const idleThresholdMs = IDLE_THRESHOLD_SECONDS * 1000
  const lastHeartbeat = persisted.last_heartbeat_at || persisted.started_at

  // If timer was paused when app closed, restore paused state
  if (persisted.status === 'paused') {
    currentState = {
      entryId: persisted.id,
      projectId: persisted.project_id,
      startedAt: null,
      accumulatedMs: persisted.accumulated_ms,
      status: 'paused',
      pauseReason: (persisted.pause_reason as PauseReason) || 'manual',
      pausedAt: persisted.paused_at || lastHeartbeat,
      lastHeartbeatAt: lastHeartbeat,
      elapsedSeconds: Math.round(persisted.accumulated_ms / 1000)
    }
    onTimerPause(currentState.pauseReason || 'manual', currentState.pausedAt || now)
    safeOnTimerPause()
    console.log(`[TimerService] Restored paused timer ${persisted.id} (${currentState.pauseReason}).`)
    return
  }

  // If timer was running when app closed/crashed:
  const gapSinceHeartbeat = now - lastHeartbeat

  if (gapSinceHeartbeat < idleThresholdMs) {
    // Quick restart: continue timer
    const prevElapsed = persisted.accumulated_ms + Math.max(0, lastHeartbeat - persisted.started_at)
    currentState = {
      entryId: persisted.id,
      projectId: persisted.project_id,
      startedAt: now,
      accumulatedMs: prevElapsed,
      status: 'running',
      pauseReason: null,
      pausedAt: null,
      lastHeartbeatAt: now,
      elapsedSeconds: Math.round(prevElapsed / 1000)
    }
    startHeartbeat(persisted.id)
    onTimerResume()
    safeOnTimerResume(persisted.id)
    console.log(`[TimerService] Quick restart detected (< ${IDLE_THRESHOLD_SECONDS}s). Resumed timer ${persisted.id}.`)
  } else {
    // App closed / crashed long ago: close entry at last heartbeat and mark recovered
    const finalElapsed = persisted.accumulated_ms + Math.max(0, lastHeartbeat - persisted.started_at)
    const closed: TimeEntryRecord = {
      ...persisted,
      ended_at: lastHeartbeat,
      duration_ms: finalElapsed,
      status: 'stopped',
      recovered: 1,
      sync_status: 'pending',
      updated_at: now
    }
    saveTimeEntry(closed)
    notifyEntryFinalized(persisted.id)
    recoveryNotice = `Timer was stopped at ${new Date(lastHeartbeat).toLocaleTimeString()} because the app closed.`
    console.log(`[TimerService] Closed orphaned timer ${persisted.id} at heartbeat ${new Date(lastHeartbeat).toLocaleTimeString()}.`)
  }
}

/**
 * Returns the current timer state snapshot.
 */
export function getTimerState(): TimerState {
  return {
    ...currentState,
    elapsedSeconds: calculateElapsedSeconds(currentState)
  }
}

/**
 * Retrieves and clears any pending crash recovery notice.
 */
export function getRecoveryNotice(): string | null {
  const notice = recoveryNotice
  recoveryNotice = null
  return notice
}

/**
 * Starts a new timer.
 * Enforces exactly ONE active timer in memory and SQLite.
 */
export function startTimer(projectId?: string | null): TimerState {
  if (isStartLockAcquired) {
    return getTimerState()
  }

  isStartLockAcquired = true
  try {
    const now = Date.now()

    // 1. Atomically stop any currently running or paused timer
    if (currentState.status !== 'stopped' && currentState.entryId) {
      stopTimer()
    } else {
      stopAllActiveEntries(now)
    }

    // 2. Initialize new entry
    const entryId = randomUUID()
    const cleanProjectId = projectId && projectId.trim() !== '' ? projectId : null

    const entryRecord: TimeEntryRecord = {
      id: entryId,
      project_id: cleanProjectId,
      started_at: now,
      ended_at: null,
      duration_ms: 0,
      accumulated_ms: 0,
      status: 'running',
      pause_reason: null,
      paused_at: null,
      last_heartbeat_at: now,
      recovered: 0,
      sync_status: 'pending',
      sync_attempts: 0,
      last_error: null,
      created_at: now,
      updated_at: now
    }
    saveTimeEntry(entryRecord)

    // 3. Update memory state
    currentState = {
      entryId,
      projectId: cleanProjectId,
      startedAt: now,
      accumulatedMs: 0,
      status: 'running',
      pauseReason: null,
      pausedAt: null,
      lastHeartbeatAt: now,
      elapsedSeconds: 0
    }

    startHeartbeat(entryId)
    onTimerResume()
    safeOnTimerResume(entryId)
    broadcastTimerState()

    console.log(`[TimerService] Started timer ${entryId} (Project: ${cleanProjectId ?? 'none'})`)
    return getTimerState()
  } finally {
    isStartLockAcquired = false
  }
}

/**
 * Pauses a running timer with a specific reason.
 * Back-dates pausedAt and accumulates elapsed time.
 */
export function pauseTimer(
  reason: 'manual' | 'idle' | 'locked' | 'sleep',
  backdatedAt?: number
): TimerState {
  if (currentState.status !== 'running' || !currentState.entryId) {
    return getTimerState()
  }

  stopHeartbeat()

  const now = Date.now()
  const effectivePauseTime = backdatedAt && backdatedAt < now ? backdatedAt : now
  const sessionRunMs = Math.max(0, effectivePauseTime - (currentState.startedAt ?? effectivePauseTime))
  const newAccumulatedMs = currentState.accumulatedMs + sessionRunMs

  currentState.accumulatedMs = newAccumulatedMs
  currentState.startedAt = null
  currentState.status = 'paused'
  currentState.pauseReason = reason
  currentState.pausedAt = effectivePauseTime
  currentState.lastHeartbeatAt = effectivePauseTime
  currentState.elapsedSeconds = Math.round(newAccumulatedMs / 1000)

  // Persist to SQLite
  const existing = getEntryById(currentState.entryId)
  if (existing) {
    saveTimeEntry({
      ...existing,
      accumulated_ms: newAccumulatedMs,
      status: 'paused',
      pause_reason: reason,
      paused_at: effectivePauseTime,
      last_heartbeat_at: effectivePauseTime,
      sync_status: 'pending',
      updated_at: now
    })
  }

  // Update activity state machine: immediately stop poller & set appName to null
  onTimerPause(reason, effectivePauseTime)
  safeOnTimerPause()
  broadcastTimerState()

  console.log(`[TimerService] Paused timer ${currentState.entryId} (Reason: ${reason}, elapsed: ${currentState.elapsedSeconds}s).`)
  return getTimerState()
}

/**
 * Resumes a paused timer:
 * Per Requirement 1: Resuming NEVER adds away time.
 * The new running segment starts at Date.now(); accumulatedMs stays as it was at pause.
 */
export function resumeTimer(): TimerState {
  if (currentState.status !== 'paused' || !currentState.entryId) {
    return getTimerState()
  }

  const now = Date.now()

  currentState.startedAt = now
  currentState.status = 'running'
  currentState.pauseReason = null
  currentState.pausedAt = null
  currentState.lastHeartbeatAt = now
  currentState.elapsedSeconds = Math.round(currentState.accumulatedMs / 1000)

  // Persist to SQLite
  const existing = getEntryById(currentState.entryId)
  if (existing) {
    saveTimeEntry({
      ...existing,
      accumulated_ms: currentState.accumulatedMs,
      status: 'running',
      pause_reason: null,
      paused_at: null,
      last_heartbeat_at: now,
      sync_status: 'pending',
      updated_at: now
    })
  }

  startHeartbeat(currentState.entryId)
  onTimerResume()
  safeOnTimerResume(currentState.entryId)
  broadcastTimerState()

  console.log(`[TimerService] Resumed timer ${currentState.entryId} (accumulated: ${currentState.elapsedSeconds}s).`)
  return getTimerState()
}

/**
 * Stops the active or paused timer, writing final duration to SQLite.
 */
export function stopTimer(): TimerState {
  if (currentState.status === 'stopped' || !currentState.entryId) {
    return getTimerState()
  }

  stopHeartbeat()

  const now = Date.now()
  const activeMs =
    currentState.status === 'running' && currentState.startedAt
      ? Math.max(0, now - currentState.startedAt)
      : 0
  const finalDurationMs = currentState.accumulatedMs + activeMs

  const stoppedEntryId = currentState.entryId
  const existing = getEntryById(stoppedEntryId)
  if (existing) {
    saveTimeEntry({
      ...existing,
      ended_at: now,
      duration_ms: finalDurationMs,
      status: 'stopped',
      pause_reason: null,
      paused_at: null,
      last_heartbeat_at: now,
      sync_status: 'pending',
      updated_at: now
    })
    notifyEntryFinalized(stoppedEntryId)
  }

  const stoppedState: TimerState = {
    entryId: null,
    projectId: null,
    startedAt: null,
    accumulatedMs: 0,
    status: 'stopped',
    pauseReason: null,
    pausedAt: null,
    lastHeartbeatAt: null,
    elapsedSeconds: 0
  }

  currentState = stoppedState
  onTimerPause('manual', now)
  safeOnTimerPause()
  broadcastTimerState()

  console.log(`[TimerService] Stopped timer. Final duration: ${Math.round(finalDurationMs / 1000)}s.`)
  return stoppedState
}

/**
 * Flushes state to SQLite before app quits.
 */
export function flushTimerService(): void {
  stopHeartbeat()
  if (currentState.status === 'running' && currentState.entryId) {
    pauseTimer('manual')
  }
}

/**
 * Retrieves the active timer ID if running.
 */
export function getActiveTimerId(): string | null {
  return currentState.status === 'running' ? currentState.entryId : null
}
