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

export const STALE_RUNNING_THRESHOLD_MS = 24 * 60 * 60 * 1000

export interface SessionDurationInput {
  status: string
  started_at: string
  duration_ms: number
  accumulated_ms?: number | null
  updated_at?: string | null
}

export interface SessionDurationDisplay {
  text: string
  tooltip?: string
  isLiveTicking: boolean
}

/**
 * Computes the display text, optional tooltip, and live-ticking flag for a session row or header.
 * - stopped: stored duration_ms
 * - paused: frozen accumulated_ms
 * - running (stale: >24h since start and updated_at missing or >24h old): saved accumulated_ms if > 0, else "Not closed"
 * - running (accumulated_ms > 0): approximate "~" + accumulated_ms (routine heartbeats bump updated_at)
 * - running (accumulated_ms === 0): live (nowMs - started_at)
 */
export function getSessionDurationDisplay(
  session: SessionDurationInput,
  nowMs: number = Date.now()
): SessionDurationDisplay {
  const accumulatedMs = Math.max(0, Number(session.accumulated_ms ?? 0) || 0)
  const durationMs = Math.max(0, Number(session.duration_ms ?? 0) || 0)

  if (session.status === 'running') {
    const startedMs = Date.parse(session.started_at)
    const updatedMs = session.updated_at ? Date.parse(session.updated_at) : Number.NaN
    const startedAgeMs = Number.isFinite(startedMs) ? nowMs - startedMs : Number.POSITIVE_INFINITY
    const updatedMissingOrOld =
      !Number.isFinite(updatedMs) || nowMs - updatedMs > STALE_RUNNING_THRESHOLD_MS

    if (startedAgeMs > STALE_RUNNING_THRESHOLD_MS && updatedMissingOrOld) {
      if (accumulatedMs > 0) {
        return {
          text: formatDuration(Math.floor(accumulatedMs / 1000)),
          tooltip: 'Session was not closed; showing last saved duration',
          isLiveTicking: false
        }
      }
      return {
        text: 'Not closed',
        tooltip: 'Session started over 24h ago and was never closed',
        isLiveTicking: false
      }
    }

    if (accumulatedMs > 0) {
      return {
        text: `~${formatDuration(Math.floor(accumulatedMs / 1000))}`,
        tooltip: 'Approximate: includes time before the last pause only',
        isLiveTicking: false
      }
    }

    const elapsedMs = Number.isFinite(startedMs) ? Math.max(0, nowMs - startedMs) : 0
    return {
      text: formatDuration(Math.floor(elapsedMs / 1000)),
      isLiveTicking: true
    }
  }

  if (session.status === 'paused') {
    return {
      text: formatDuration(Math.floor(accumulatedMs / 1000)),
      isLiveTicking: false
    }
  }

  return {
    text: formatDuration(Math.floor(durationMs / 1000)),
    isLiveTicking: false
  }
}
