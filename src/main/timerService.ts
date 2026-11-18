// src/main/timerService.ts
// Handles timer lifecycle, 10s heartbeat persistence, recovery on boot, and atomic single-timer protection.

import {
  TimeEntry,
  startEntry,
  stopEntry,
  reopenEntry,
  getRunningEntry,
  getEntryById,
  updateHeartbeat,
  logActivity,
  getIdleThreshold
} from './db'
import { ActivityData } from './activityPoller'
import { evaluateRecoveryState, RecoveryResult } from '../shared/recoveryUtils'

// Heartbeat interval timer ID (updates last_seen_at in DB every 10 seconds)
let heartbeatIntervalId: NodeJS.Timeout | null = null

// Stored startup recovery notice (e.g. if previous session was stopped on crash/close)
let recoveryNotice: string | null = null

// Concurrency mutex lock to prevent rapid double-click race conditions
let startTimerLock = false

/**
 * Initializes timer service on application startup.
 * Runs recovery logic against any un-ended running timer.
 */
export function initTimerService(): RecoveryResult {
  const running = getRunningEntry()
  const thresholdSeconds = getIdleThreshold()
  const now = Date.now()

  const result = evaluateRecoveryState(running, thresholdSeconds, now)

  if (result.shouldClose && result.closeTimestamp && running) {
    console.log(
      `[TimerService] Closing orphaned timer ${running.id} at last-seen: ${new Date(result.closeTimestamp).toLocaleTimeString()}`
    )
    stopEntry(running.id, result.closeTimestamp)
    recoveryNotice = result.message ?? 'Timer was stopped because the app was closed'
  } else if (result.reason === 'resumed_quickly' && running) {
    console.log(
      `[TimerService] App restarted quickly. Resuming timer ${running.id}. Started at: ${new Date(running.started_at).toLocaleTimeString()}`
    )
    // Update heartbeat to now and start the heartbeat loop
    updateHeartbeat(running.id, now)
    startHeartbeat(running.id)
  } else {
    console.log('[TimerService] No previous running timer.')
  }

  return result
}

/**
 * Retrieves and clears any pending startup recovery notice for the UI.
 */
export function getRecoveryNotice(): string | null {
  const notice = recoveryNotice
  recoveryNotice = null
  return notice
}

/**
 * Starts the 10-second heartbeat loop writing last_seen_at to SQLite.
 */
function startHeartbeat(entryId: string): void {
  stopHeartbeat()
  heartbeatIntervalId = setInterval(() => {
    updateHeartbeat(entryId, Date.now())
  }, 10000)
}

/**
 * Stops the 10-second heartbeat loop.
 */
function stopHeartbeat(): void {
  if (heartbeatIntervalId) {
    clearInterval(heartbeatIntervalId)
    heartbeatIntervalId = null
  }
}

/**
 * Starts a new timer.
 * Thread-safe: guards against rapid double-clicks and ensures only ONE timer runs.
 */
export function startTimer(projectId?: string | null): TimeEntry {
  if (startTimerLock) {
    const existing = getRunningEntry()
    if (existing) return existing
  }

  startTimerLock = true
  try {
    // 1. Atomically stop any currently running timer and insert new entry
    const entry = startEntry(projectId)

    // 2. Start periodic 10s heartbeat to SQLite
    startHeartbeat(entry.id)

    console.log(`[TimerService] Started timer entry ${entry.id} (Project: ${projectId ?? 'none'})`)
    return entry
  } finally {
    startTimerLock = false
  }
}

/**
 * Stops the currently active timer.
 */
export function stopTimer(endedAt?: number, idleSeconds: number = 0): TimeEntry | null {
  stopHeartbeat()
  const stopped = stopEntry(undefined, endedAt, idleSeconds)
  if (stopped) {
    console.log(
      `[TimerService] Stopped timer entry ${stopped.id} at ${new Date(stopped.ended_at ?? Date.now()).toLocaleTimeString()}`
    )
  }
  return stopped
}

/**
 * Handles user resuming an idle-paused timer:
 * - If keepIdle is true: re-opens the paused entry so idle time is counted as work.
 * - If keepIdle is false: starts a new timer entry from now, leaving the idle time excluded.
 */
export function resumeTimer(
  lastEntryId: string,
  keepIdle: boolean,
  _idleSeconds: number = 0
): TimeEntry {
  if (keepIdle) {
    const reopened = reopenEntry(lastEntryId)
    if (reopened) {
      startHeartbeat(reopened.id)
      console.log(`[TimerService] Resumed timer ${reopened.id} keeping idle duration.`)
      return reopened
    }
  }

  // Otherwise, start a fresh entry from now (idle time is discarded)
  const previous = getEntryById(lastEntryId) ?? getRunningEntry()
  const projectId = previous ? previous.project_id : null
  return startTimer(projectId)
}

/**
 * Returns current running timer state from SQLite.
 */
export function getCurrentTimerState(): TimeEntry | null {
  return getRunningEntry()
}

/**
 * Records an active window event to SQLite and links it to the active timer if one is running.
 */
export function handleActivityChange(activity: ActivityData): void {
  const running = getRunningEntry()
  const timeEntryId = running ? running.id : null

  logActivity(
    activity.appName,
    activity.title,
    activity.startedAt,
    activity.durationMs,
    timeEntryId
  )
}
