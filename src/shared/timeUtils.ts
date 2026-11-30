// src/shared/timeUtils.ts
// Shared time calculation and formatting utilities used across main, renderer, and tests.

/**
 * Calculates elapsed seconds between startedAt and endedAt (or Date.now()),
 * subtracting any idle time in milliseconds.
 *
 * Formula: elapsed = endedAt - startedAt - idleMs
 * Rule: Always uses Math.round(diffMs / 1000) for seconds (never Math.floor, never incrementing counter).
 */
export function calculateElapsedSeconds(
  startedAt: number,
  endedAt?: number | null,
  idleMs: number = 0
): number {
  const end = endedAt ?? Date.now()
  const diffMs = end - startedAt - idleMs
  if (diffMs <= 0) {
    return 0
  }
  return Math.round(diffMs / 1000)
}

export interface LiveElapsedInput {
  status?: string | null
  startedAt?: number | null
  accumulatedMs?: number | null
  durationMs?: number | null
}

/**
 * Computes elapsed seconds for a timer or time entry, clamping negative values to 0.
 * - running: accumulatedMs + max(0, nowMs - startedAt)
 * - paused: frozen at accumulatedMs
 * - stopped: stored durationMs
 */
export function computeLiveElapsedSeconds(
  input: LiveElapsedInput,
  nowMs: number = Date.now()
): number {
  const safeAccumulated = Math.max(0, input.accumulatedMs ?? 0)
  const safeDuration = Math.max(0, input.durationMs ?? 0)

  if (input.status === 'running' && input.startedAt != null) {
    const totalMs = safeAccumulated + Math.max(0, nowMs - input.startedAt)
    return Math.max(0, Math.round(totalMs / 1000))
  }
  if (input.status === 'paused') {
    return Math.max(0, Math.round(safeAccumulated / 1000))
  }
  return Math.max(0, Math.round(safeDuration / 1000))
}

/**
 * Formats a duration in seconds into digital clock format: "HH:MM:SS".
 */
export function formatTime(totalSeconds: number): string {
  const clamped = Math.max(0, totalSeconds)
  const hours = Math.floor(clamped / 3600)
  const minutes = Math.floor((clamped % 3600) / 60)
  const seconds = clamped % 60

  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`
}

/**
 * Formats a duration in milliseconds as "hh:mm" (floored whole minutes).
 */
export function formatDurationHhMm(durationMs: number): string {
  if (!Number.isFinite(durationMs) || durationMs <= 0) {
    return '00:00'
  }
  const totalMinutes = Math.floor(durationMs / 60_000)
  const hours = Math.floor(totalMinutes / 60)
  const minutes = totalMinutes % 60
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`
}

/**
 * Formats a duration in seconds into a friendly human-readable string.
 * Examples: "30s", "4m 3s", "1h 15m 20s", "1h 15m".
 */
export function formatDuration(totalSeconds: number): string {
  const clamped = Math.max(0, totalSeconds)
  if (clamped < 60) {
    return `${clamped}s`
  }
  const mins = Math.floor(clamped / 60)
  const secs = clamped % 60
  if (mins < 60) {
    return secs > 0 ? `${mins}m ${secs}s` : `${mins}m`
  }
  const hours = Math.floor(mins / 60)
  const remainingMins = mins % 60
  if (secs > 0) {
    return `${hours}h ${remainingMins}m ${secs}s`
  }
  return `${hours}h ${remainingMins}m`
}

/**
 * Formats an epoch millisecond timestamp into a 24-hour "HH:mm:ss" string.
 */
export function formatEpochTime(ms: number): string {
  const d = new Date(ms)
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}
