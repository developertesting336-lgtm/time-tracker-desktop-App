import type { AttendanceAlertReason, AttendanceStatus } from '../preload'

export type AttendanceBadgeVariant =
  'default' | 'success' | 'warning' | 'danger' | 'info' | 'outline' | 'neutral'

export interface AttendanceStatusMeta {
  label: string
  variant: AttendanceBadgeVariant
}

export const ATTENDANCE_STATUS_META: Record<AttendanceStatus, AttendanceStatusMeta> = {
  present: { label: 'Present', variant: 'success' },
  late: { label: 'Late', variant: 'warning' },
  early_departure: { label: 'Early departure', variant: 'warning' },
  late_early: { label: 'Late + early', variant: 'danger' },
  absent: { label: 'Absent', variant: 'danger' },
  not_checked_in: { label: 'Not checked in', variant: 'neutral' },
  in_progress: { label: 'In progress', variant: 'info' },
  incomplete: { label: 'Incomplete', variant: 'warning' },
  off_day: { label: 'Off day', variant: 'outline' },
  holiday: { label: 'Holiday', variant: 'info' },
  on_leave: { label: 'On leave', variant: 'info' },
  half_day_leave: { label: 'Half-day leave', variant: 'info' },
  future: { label: 'Future', variant: 'outline' }
}

export const ALERT_REASON_META: Record<AttendanceAlertReason, AttendanceStatusMeta> = {
  absent: { label: 'Absent', variant: 'danger' },
  incomplete: { label: 'Incomplete', variant: 'warning' },
  not_checked_in: { label: 'Not checked in', variant: 'neutral' }
}

export function getAttendanceStatusMeta(status: AttendanceStatus): AttendanceStatusMeta {
  return ATTENDANCE_STATUS_META[status] ?? { label: status, variant: 'neutral' }
}

export function getAlertReasonMeta(reason: AttendanceAlertReason): AttendanceStatusMeta {
  return ALERT_REASON_META[reason] ?? { label: reason, variant: 'neutral' }
}

export function formatTimeInTimezone(iso: string | null | undefined, timeZone: string): string {
  if (!iso) return '—'
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return '—'

  const tz = timeZone && timeZone.trim() ? timeZone.trim() : 'UTC'
  try {
    return new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      hour: '2-digit',
      minute: '2-digit',
      hour12: true
    }).format(date)
  } catch {
    return new Intl.DateTimeFormat('en-US', {
      timeZone: 'UTC',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true
    }).format(date)
  }
}

export function formatAttendanceDuration(ms: number | null | undefined): string {
  if (ms == null || !Number.isFinite(ms) || ms <= 0) return '0m'
  if (ms < 60_000) return '<1m'
  const totalMinutes = Math.floor(ms / 60_000)
  const hours = Math.floor(totalMinutes / 60)
  const minutes = totalMinutes % 60
  if (hours === 0) return `${minutes}m`
  return `${hours}h ${String(minutes).padStart(2, '0')}m`
}

export function getTodayInTimezone(timeZone: string, now: Date = new Date()): string {
  const tz = timeZone && timeZone.trim() ? timeZone.trim() : 'UTC'
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).format(now)
  } catch {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'UTC',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).format(now)
  }
}

export function getCurrentMonthInTimezone(timeZone: string, now: Date = new Date()): string {
  return getTodayInTimezone(timeZone, now).slice(0, 7)
}

const FALLBACK_TIMEZONES = [
  'Asia/Kolkata',
  'UTC',
  'America/New_York',
  'America/Chicago',
  'America/Denver',
  'America/Los_Angeles',
  'Europe/London',
  'Europe/Berlin',
  'Asia/Dubai',
  'Asia/Singapore',
  'Asia/Tokyo',
  'Australia/Sydney'
]

export const INDIA_TIMEZONE = 'Asia/Kolkata'
export const INDIA_TIMEZONE_LABEL = 'India (Asia/Kolkata, UTC+05:30)'

export function normalizeAttendanceTimezone(tz: string): string {
  const trimmed = tz.trim()
  if (trimmed === 'Asia/Calcutta') return INDIA_TIMEZONE
  return trimmed
}

export function getSupportedTimezones(): string[] {
  try {
    const intlAny = Intl as unknown as { supportedValuesOf?: (key: string) => string[] }
    if (typeof intlAny.supportedValuesOf === 'function') {
      const list = intlAny.supportedValuesOf('timeZone')
      if (Array.isArray(list) && list.length > 0) {
        return list.includes('UTC') ? list : ['UTC', ...list]
      }
    }
  } catch {
    // Fallback below
  }
  return FALLBACK_TIMEZONES
}

export interface TimezoneSelectOption {
  value: string
  label: string
}

export function getTimezoneSelectOptions(
  savedTimezone?: string | null,
  currentTimezone?: string | null,
  supportedZones: string[] = getSupportedTimezones()
): TimezoneSelectOption[] {
  const seen = new Set<string>([INDIA_TIMEZONE])
  const rest: string[] = []

  const addZone = (raw: string | null | undefined): void => {
    if (!raw) return
    const normalized = normalizeAttendanceTimezone(raw)
    if (!normalized || seen.has(normalized)) return
    seen.add(normalized)
    rest.push(normalized)
  }

  for (const tz of supportedZones) {
    addZone(tz)
  }
  addZone('UTC')
  addZone(savedTimezone)
  addZone(currentTimezone)

  return [
    { value: INDIA_TIMEZONE, label: INDIA_TIMEZONE_LABEL },
    ...rest.map((tz) => ({ value: tz, label: tz }))
  ]
}

export async function runTrackedLoad(
  reqIdRef: { current: number },
  setLoading: (loading: boolean) => void,
  fn: (isLatest: () => boolean) => Promise<void>
): Promise<void> {
  const reqId = ++reqIdRef.current
  const isLatest = (): boolean => reqId === reqIdRef.current
  setLoading(true)
  try {
    await fn(isLatest)
  } finally {
    if (isLatest()) {
      setLoading(false)
    }
  }
}
