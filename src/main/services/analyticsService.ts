// src/main/services/analyticsService.ts
// Main-process client for Advanced Admin Analytics endpoints (/api/analytics/*).

import { net } from 'electron'
import { forceRefreshAccessToken, getAccessToken, getAuthStatus, getServerUrl } from '../auth'

export interface AnalyticsProductivityFilter {
  from?: string
  to?: string
  q?: string
  sort?: 'duration_desc' | 'duration_asc' | 'name_asc'
  limit?: number
  offset?: number
}

export interface AnalyticsProductivityItem {
  user_id: string
  user_name: string
  user_email: string
  total_duration_ms: number
  entries_count: number
  active_days: number
  overtime_ms: number
  has_input_data: boolean
  activity_score: number | null
}

export interface AnalyticsProductivityResponse {
  from: string
  to: string
  timezone: string
  activity_score_label: string
  total: number
  limit: number
  offset: number
  summary: {
    total_duration_ms: number
    overtime_ms: number
    avg_activity_score: number | null
  }
  items: AnalyticsProductivityItem[]
}

export interface AnalyticsCompareFilter {
  user_ids: string[]
  from?: string
  to?: string
}

export interface AnalyticsCompareUser {
  user_id: string
  user_name: string
  user_email: string
  total_duration_ms: number
  overtime_ms: number
  days_present: number
  late_days: number
  absences: number
  has_input_data: boolean
  activity_score: number | null
}

export interface AnalyticsCompareResponse {
  from: string
  to: string
  timezone: string
  activity_score_label: string
  users: AnalyticsCompareUser[]
}

export interface AnalyticsBaseFilter {
  from?: string
  to?: string
  q?: string
  limit?: number
  offset?: number
}

export interface AnalyticsWorkloadItem {
  user_id: string
  user_name: string
  user_email: string
  total_duration_ms: number
  expected_ms: number
  utilization_pct: number
  status: 'overloaded' | 'normal'
}

export interface AnalyticsWorkloadResponse {
  from: string
  to: string
  timezone: string
  overload_threshold_pct: number
  total: number
  limit: number
  offset: number
  summary: {
    total_users: number
    overloaded_count: number
    normal_count: number
    avg_utilization: number
  }
  items: AnalyticsWorkloadItem[]
}

export interface AnalyticsOvertimeItem {
  user_id: string
  user_name: string
  user_email: string
  total_duration_ms: number
  regular_ms: number
  overtime_ms: number
  overtime_days: number
}

export interface AnalyticsOvertimeResponse {
  from: string
  to: string
  timezone: string
  total: number
  limit: number
  offset: number
  summary: {
    total_overtime_ms: number
    users_with_overtime: number
  }
  items: AnalyticsOvertimeItem[]
}

export interface AnalyticsWeeklyFilter {
  from?: string
  to?: string
  user_id?: string
  limit?: number
  offset?: number
}

export interface AnalyticsWeeklyItem {
  week_start: string
  week_end: string
  partial: boolean
  total_duration_ms: number
  entries_count: number
  active_users: number
  has_input_data: boolean
  activity_score: number | null
}

export interface AnalyticsWeeklyResponse {
  from: string
  to: string
  timezone: string
  activity_score_label: string
  total: number
  limit: number
  offset: number
  weeks: AnalyticsWeeklyItem[]
}

export interface AnalyticsMonthlyMonth {
  month: string
  from: string
  to: string
  partial: boolean
  total_duration_ms: number
  overtime_ms: number
  days_present: number
  late_days: number
  absences: number
}

export interface AnalyticsMonthlyItem {
  user_id: string
  user_name: string
  user_email: string
  total_duration_ms: number
  overtime_ms: number
  days_present: number
  late_days: number
  absences: number
}

export interface AnalyticsMonthlyResponse {
  from: string
  to: string
  timezone: string
  total: number
  limit: number
  offset: number
  months: AnalyticsMonthlyMonth[]
  items: AnalyticsMonthlyItem[]
  summary: {
    total_duration_ms: number
    overtime_ms: number
    days_present: number
    late_days: number
    absences: number
  }
}

export interface AnalyticsAppsItem {
  user_id: string
  user_name: string
  user_email: string
  productive_ms: number
  neutral_ms: number
  unproductive_ms: number
  unclassified_ms: number
  total_segment_ms: number
}

export interface AnalyticsAppsResponse {
  from: string
  to: string
  timezone: string
  label: string
  total: number
  limit: number
  offset: number
  items: AnalyticsAppsItem[]
}

export type AnomalyType =
  | 'hours_spike'
  | 'hours_drop'
  | 'after_hours_burst'
  | 'low_input_long_session'
  | 'unproductive_spike'
  | 'work_on_leave'

export interface AnalyticsAnomalyItem {
  user_id: string
  user_name: string
  user_email: string
  date: string
  anomaly_type: AnomalyType
  z_score: number
  baseline_value: number
  observed_value: number
  unit: 'minutes' | 'events_per_min'
  description: string
}

export interface AnalyticsAnomaliesResponse {
  from: string
  to: string
  timezone: string
  label: string
  disclaimer: string
  total: number
  limit: number
  offset: number
  items: AnalyticsAnomalyItem[]
}

export class AnalyticsApiError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
    this.name = 'AnalyticsApiError'
  }
}

export function assertAnalyticsRole(
  auth: { authenticated: boolean; user?: { role?: string | null } | null },
  allowed: Array<'super_admin' | 'admin'> = ['super_admin', 'admin']
): void {
  if (
    !auth.authenticated ||
    !auth.user ||
    !allowed.includes(auth.user.role as 'super_admin' | 'admin')
  ) {
    throw new Error('Forbidden: insufficient permissions for analytics')
  }
}

async function fetchAnalyticsApi<T>(path: string): Promise<T> {
  const auth = getAuthStatus()
  if (!auth.authenticated || !auth.user) {
    throw new Error('Authentication required')
  }

  const doRequest = async (token: string): Promise<Response> => {
    return net.fetch(`${getServerUrl()}${path}`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`
      }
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
    throw new AnalyticsApiError(res.status, serverMsg || `Request failed (${res.status})`)
  }

  return parsed as T
}

function buildQuery(params: Record<string, string | number | undefined>): string {
  const qs = new URLSearchParams()
  for (const [key, val] of Object.entries(params)) {
    if (val !== undefined && val !== '') {
      qs.set(key, String(val))
    }
  }
  const str = qs.toString()
  return str ? `?${str}` : ''
}

export async function getAnalyticsProductivity(
  filter: AnalyticsProductivityFilter = {}
): Promise<AnalyticsProductivityResponse> {
  const query = buildQuery({
    from: filter.from,
    to: filter.to,
    q: filter.q,
    sort: filter.sort,
    limit: filter.limit,
    offset: filter.offset
  })
  return fetchAnalyticsApi<AnalyticsProductivityResponse>(`/api/analytics/productivity${query}`)
}

export async function getAnalyticsCompare(
  filter: AnalyticsCompareFilter
): Promise<AnalyticsCompareResponse> {
  const query = buildQuery({
    user_ids: filter.user_ids.join(','),
    from: filter.from,
    to: filter.to
  })
  return fetchAnalyticsApi<AnalyticsCompareResponse>(`/api/analytics/compare${query}`)
}

export async function getAnalyticsWorkload(
  filter: AnalyticsBaseFilter = {}
): Promise<AnalyticsWorkloadResponse> {
  const query = buildQuery({
    from: filter.from,
    to: filter.to,
    q: filter.q,
    limit: filter.limit,
    offset: filter.offset
  })
  return fetchAnalyticsApi<AnalyticsWorkloadResponse>(`/api/analytics/workload${query}`)
}

export async function getAnalyticsOvertime(
  filter: AnalyticsBaseFilter = {}
): Promise<AnalyticsOvertimeResponse> {
  const query = buildQuery({
    from: filter.from,
    to: filter.to,
    q: filter.q,
    limit: filter.limit,
    offset: filter.offset
  })
  return fetchAnalyticsApi<AnalyticsOvertimeResponse>(`/api/analytics/overtime${query}`)
}

export async function getAnalyticsWeekly(
  filter: AnalyticsWeeklyFilter = {}
): Promise<AnalyticsWeeklyResponse> {
  const query = buildQuery({
    from: filter.from,
    to: filter.to,
    user_id: filter.user_id,
    limit: filter.limit,
    offset: filter.offset
  })
  return fetchAnalyticsApi<AnalyticsWeeklyResponse>(`/api/analytics/weekly${query}`)
}

export async function getAnalyticsMonthly(
  filter: AnalyticsBaseFilter = {}
): Promise<AnalyticsMonthlyResponse> {
  const query = buildQuery({
    from: filter.from,
    to: filter.to,
    q: filter.q,
    limit: filter.limit,
    offset: filter.offset
  })
  return fetchAnalyticsApi<AnalyticsMonthlyResponse>(`/api/analytics/monthly${query}`)
}

export async function getAnalyticsApps(
  filter: AnalyticsBaseFilter = {}
): Promise<AnalyticsAppsResponse> {
  const query = buildQuery({
    from: filter.from,
    to: filter.to,
    q: filter.q,
    limit: filter.limit,
    offset: filter.offset
  })
  return fetchAnalyticsApi<AnalyticsAppsResponse>(`/api/analytics/apps${query}`)
}

export async function getAnalyticsAnomalies(
  filter: AnalyticsBaseFilter = {}
): Promise<AnalyticsAnomaliesResponse> {
  const query = buildQuery({
    from: filter.from,
    to: filter.to,
    q: filter.q,
    limit: filter.limit,
    offset: filter.offset
  })
  return fetchAnalyticsApi<AnalyticsAnomaliesResponse>(`/api/analytics/anomalies${query}`)
}
