// src/main/services/attendanceService.ts
// Main-process client for attendance schedule, daily/monthly reports, and alerts.

import { net } from 'electron'
import { forceRefreshAccessToken, getAccessToken, getAuthStatus, getServerUrl } from '../auth'

export type AttendanceStatus =
  | 'off_day'
  | 'holiday'
  | 'on_leave'
  | 'half_day_leave'
  | 'future'
  | 'absent'
  | 'not_checked_in'
  | 'in_progress'
  | 'incomplete'
  | 'present'
  | 'late'
  | 'early_departure'
  | 'late_early'

export type AttendanceAlertReason = 'absent' | 'incomplete' | 'not_checked_in'

export interface AttendanceSchedule {
  start_time: string
  end_time: string
  grace_minutes: number
  working_days: number[]
  timezone: string
  standard_daily_minutes: number
  min_entry_seconds: number
  updated_at: string | null
}

export interface UpdateAttendanceScheduleInput {
  start_time: string
  end_time: string
  grace_minutes: number
  working_days: number[]
  timezone: string
  standard_daily_minutes: number
  min_entry_seconds: number
}

export interface DailyAttendanceFilter {
  date?: string
  status?: AttendanceStatus
  q?: string
  limit?: number
  offset?: number
}

export interface DailyAttendanceSummary {
  present: number
  late: number
  early_departure: number
  late_early: number
  absent: number
  not_checked_in: number
  in_progress: number
  incomplete: number
  off_day: number
  early_arrival?: number
  checked_in?: number
  total: number
}

export interface DailyAttendanceItem {
  user_id: string
  user_name: string
  user_email: string
  first_check_in: string | null
  last_check_out: string | null
  total_duration_ms: number
  overtime_ms: number
  status: AttendanceStatus
  is_late: boolean
  is_early_departure: boolean
  late_minutes?: number
  early_arrival_minutes?: number
  early_leave_minutes?: number
  has_open_entry: boolean
}

export interface DailyAttendanceResponse {
  date: string
  schedule: AttendanceSchedule
  summary: DailyAttendanceSummary
  total: number
  limit: number
  offset: number
  items: DailyAttendanceItem[]
}

export interface MonthlyAttendanceFilter {
  month?: string
  q?: string
  limit?: number
  offset?: number
}

export interface MonthlyAttendanceItem {
  user_id: string
  user_name: string
  user_email: string
  working_days: number
  days_present: number
  late_days: number
  early_departures: number
  absences: number
  incomplete_days: number
  total_duration_ms: number
  overtime_ms: number
  off_day_ms: number
  leave_days?: {
    casual: number
    sick: number
    paid: number
    unpaid: number
    total: number
  }
  unpaid_leave_days?: number
}

export interface MonthlyAttendanceResponse {
  month: string
  from: string
  to: string
  schedule: AttendanceSchedule
  total: number
  limit: number
  offset: number
  items: MonthlyAttendanceItem[]
}

export interface AttendanceAlertsFilter {
  date?: string
  limit?: number
  offset?: number
}

export interface AttendanceAlertItem {
  user_id: string
  user_name: string
  user_email: string
  reason: AttendanceAlertReason
}

export interface AttendanceAlertsResponse {
  date: string
  count: number
  total: number
  limit: number
  offset: number
  items: AttendanceAlertItem[]
}

export interface AttendanceAlertsSummaryFilter {
  date?: string
}

export interface AttendanceAlertsSummaryResponse {
  date: string
  count: number
}

export class AttendanceApiError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
    this.name = 'AttendanceApiError'
  }
}

export function assertAttendanceRole(
  auth: { authenticated: boolean; user?: { role?: string | null } | null },
  allowed: Array<'super_admin' | 'admin'>
): void {
  if (
    !auth.authenticated ||
    !auth.user ||
    !allowed.includes(auth.user.role as 'super_admin' | 'admin')
  ) {
    throw new Error('Forbidden: insufficient permissions for attendance management')
  }
}

async function fetchAttendanceApi<T>(
  method: 'GET' | 'PUT',
  path: string,
  body?: unknown
): Promise<T> {
  const auth = getAuthStatus()
  if (!auth.authenticated || !auth.user) {
    throw new Error('Authentication required')
  }

  const doRequest = async (token: string): Promise<Response> => {
    return net.fetch(`${getServerUrl()}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {})
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {})
    })
  }

  let token = await getAccessToken()
  let res = await doRequest(token)
  if (res.status === 401) {
    const refreshed = await forceRefreshAccessToken()
    if (!refreshed) {
      throw new Error('Session expired. Please sign in again.')
    }
    token = await getAccessToken()
    res = await doRequest(token)
  }

  const text = await res.text()
  let parsed: Record<string, unknown> = {}
  try {
    parsed = text ? (JSON.parse(text) as Record<string, unknown>) : {}
  } catch {
    parsed = {}
  }

  if (!res.ok) {
    const serverMsg = typeof parsed.error === 'string' ? parsed.error.trim() : ''
    throw new AttendanceApiError(res.status, serverMsg || `Request failed (${res.status})`)
  }

  return parsed as T
}

export async function getAttendanceSchedule(): Promise<{ schedule: AttendanceSchedule }> {
  return fetchAttendanceApi<{ schedule: AttendanceSchedule }>('GET', '/api/attendance/schedule')
}

export async function updateAttendanceSchedule(
  input: UpdateAttendanceScheduleInput
): Promise<{ schedule: AttendanceSchedule }> {
  return fetchAttendanceApi<{ schedule: AttendanceSchedule }>(
    'PUT',
    '/api/attendance/schedule',
    input
  )
}

export async function getDailyAttendance(
  filter: DailyAttendanceFilter = {}
): Promise<DailyAttendanceResponse> {
  const qs = new URLSearchParams()
  if (filter.date && filter.date.trim()) qs.set('date', filter.date.trim())
  if (filter.status) qs.set('status', filter.status)
  if (filter.q && filter.q.trim()) qs.set('q', filter.q.trim())
  if (typeof filter.limit === 'number') qs.set('limit', String(filter.limit))
  if (typeof filter.offset === 'number') qs.set('offset', String(filter.offset))
  const suffix = qs.toString() ? `?${qs.toString()}` : ''
  return fetchAttendanceApi<DailyAttendanceResponse>('GET', `/api/attendance/daily${suffix}`)
}

export async function getMonthlyAttendance(
  filter: MonthlyAttendanceFilter = {}
): Promise<MonthlyAttendanceResponse> {
  const qs = new URLSearchParams()
  if (filter.month && filter.month.trim()) qs.set('month', filter.month.trim())
  if (filter.q && filter.q.trim()) qs.set('q', filter.q.trim())
  if (typeof filter.limit === 'number') qs.set('limit', String(filter.limit))
  if (typeof filter.offset === 'number') qs.set('offset', String(filter.offset))
  const suffix = qs.toString() ? `?${qs.toString()}` : ''
  return fetchAttendanceApi<MonthlyAttendanceResponse>('GET', `/api/attendance/monthly${suffix}`)
}

export async function getAttendanceAlerts(
  filter: AttendanceAlertsFilter = {}
): Promise<AttendanceAlertsResponse> {
  const qs = new URLSearchParams()
  if (filter.date && filter.date.trim()) qs.set('date', filter.date.trim())
  if (typeof filter.limit === 'number') qs.set('limit', String(filter.limit))
  if (typeof filter.offset === 'number') qs.set('offset', String(filter.offset))
  const suffix = qs.toString() ? `?${qs.toString()}` : ''
  return fetchAttendanceApi<AttendanceAlertsResponse>('GET', `/api/attendance/alerts${suffix}`)
}

export async function getAttendanceAlertsSummary(
  filter: AttendanceAlertsSummaryFilter = {}
): Promise<AttendanceAlertsSummaryResponse> {
  const qs = new URLSearchParams()
  if (filter.date && filter.date.trim()) qs.set('date', filter.date.trim())
  const suffix = qs.toString() ? `?${qs.toString()}` : ''
  return fetchAttendanceApi<AttendanceAlertsSummaryResponse>(
    'GET',
    `/api/attendance/alerts/summary${suffix}`
  )
}
