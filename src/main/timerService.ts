// src/main/timerService.ts
// Central service handling timer business logic, persistence, and linking activities to entries.

import {
  TimeEntry,
  startEntry,
  stopEntry,
  getRunningEntry,
  logActivity
} from './db'
import { ActivityData } from './activityPoller'

/**
 * Initializes the timer service when the application starts.
 * Checks for any un-ended running timer from a previous session and logs it.
 */
export function initTimerService(): void {
  const running = getRunningEntry()
  if (running) {
    const elapsed = Math.floor((Date.now() - running.started_at) / 1000)
    console.log(
      `[TimerService] Resumed active timer from previous session. Started at: ${new Date(running.started_at).toLocaleTimeString()}, Elapsed: ${elapsed}s`
    )
  } else {
    console.log('[TimerService] No active timer running from previous session.')
  }
}

/**
 * Starts a new timer for the given project.
 * If another timer is running, the database automatically stops it first.
 */
export function startTimer(projectId?: string | null): TimeEntry {
  const entry = startEntry(projectId)
  console.log(`[TimerService] Started timer entry ${entry.id} for project: ${projectId ?? 'none'}`)
  return entry
}

/**
 * Stops the currently active timer.
 * Accepts an optional endedAt timestamp (used for back-dating during idle detection).
 */
export function stopTimer(endedAt?: number): TimeEntry | null {
  const stopped = stopEntry(undefined, endedAt)
  if (stopped) {
    console.log(
      `[TimerService] Stopped timer entry ${stopped.id} at ${new Date(stopped.ended_at ?? Date.now()).toLocaleTimeString()}`
    )
  }
  return stopped
}

/**
 * Returns the current running timer entry, or null if no timer is active.
 */
export function getCurrentTimerState(): TimeEntry | null {
  return getRunningEntry()
}

/**
 * Records an active window change into SQLite and links it to the active timer if one is running.
 */
export function handleActivityChange(activity: ActivityData): void {
  const running = getRunningEntry()
  const timeEntryId = running ? running.id : null

  logActivity(activity.appName, activity.title, Date.now(), timeEntryId)
}
