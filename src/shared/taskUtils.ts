// src/shared/taskUtils.ts
// Pure formatting and estimate conversion helpers for task-based time tracking.

/**
 * Converts hours and minutes form inputs into total seconds.
 * Empty or non-finite inputs fall back to 0.
 */
export function parseEstimateToSeconds(
  hoursInput: string | number,
  minutesInput: string | number
): number {
  const rawHours = typeof hoursInput === 'number' ? hoursInput : Number(String(hoursInput).trim() || '0')
  const rawMinutes =
    typeof minutesInput === 'number' ? minutesInput : Number(String(minutesInput).trim() || '0')

  const hours = Number.isFinite(rawHours) ? Math.max(0, Math.floor(rawHours)) : 0
  const minutes = Number.isFinite(rawMinutes)
    ? Math.max(0, Math.min(59, Math.floor(rawMinutes)))
    : 0

  return hours * 3600 + minutes * 60
}

/**
 * Formats a duration in seconds for task UIs:
 * - If emptyAsDash is true and seconds <= 0 -> "—"
 * - Otherwise: < 1h -> "30m" / "0m"; >= 1h -> "2h 0m" / "2h 5m"
 */
export function formatTaskDuration(
  totalSeconds: number,
  options?: { emptyAsDash?: boolean }
): string {
  if (!Number.isFinite(totalSeconds) || totalSeconds <= 0) {
    return options?.emptyAsDash ? '—' : '0m'
  }
  const totalMinutes = Math.floor(totalSeconds / 60)
  if (totalMinutes < 60) {
    return `${totalMinutes}m`
  }
  const hours = Math.floor(totalMinutes / 60)
  const minutes = totalMinutes % 60
  return `${hours}h ${minutes}m`
}

/**
 * Strips non-digit characters and clamps integer input to [0, max].
 * Allows empty string so users can clear the field before typing.
 */
export function sanitizeIntegerInput(raw: string, max: number): string {
  const digits = raw.replace(/\D+/g, '')
  if (digits === '') return ''
  const num = Math.min(max, Math.max(0, Number.parseInt(digits, 10)))
  return String(num)
}

/**
 * Formats a duration in seconds as "Xh Ym" (e.g., 7200 -> "2h 0m").
 */
export function formatTaskSeconds(totalSeconds: number): string {
  if (!Number.isFinite(totalSeconds) || totalSeconds <= 0) {
    return '0h 0m'
  }
  const totalMinutes = Math.floor(totalSeconds / 60)
  const hours = Math.floor(totalMinutes / 60)
  const minutes = totalMinutes % 60
  return `${hours}h ${minutes}m`
}
