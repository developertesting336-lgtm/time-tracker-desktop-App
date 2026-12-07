import { net } from 'electron'
import {
  getAuthStatus,
  getAccessToken,
  forceRefreshAccessToken,
  markSessionExpired,
  fetchWithAuthAndRefresh,
  AuthStatus
} from './auth'
import { logError, logWarn } from './logger'

const MAX_RANGE_MS = 366 * 24 * 60 * 60 * 1000
const DATE_ONLY_REGEX = /^\d{4}-\d{2}-\d{2}$/

export interface ReportsQueryParams {
  from: string
  to: string
  tz?: string
  project_id?: string
  user_id?: string
  limit?: number
  offset?: number
}

export interface InputTotalsReport {
  key_count: number
  click_count: number
  mouse_active_seconds: number
}

export interface OpenReportEntry {
  id: string
  user_id: string | null
  user_name: string | null
  user_email: string | null
  project_id: string | null
  project_name: string | null
  device_name?: string | null
  status: string
  started_at: string
}

export interface ReportSummaryResponse {
  from: string
  to: string
  totals: {
    entry_count: number
    total_duration_ms: number
    flagged_entries_count: number
    input_totals: InputTotalsReport
  }
  open_entries: {
    count: number
    entries: OpenReportEntry[]
  }
}

export interface ReportByUserItem {
  user_id: string | null
  user_name: string
  user_email: string | null
  entry_count: number
  total_duration_ms: number
  flagged_entries_count: number
  open_entries_count: number
  devices_used?: string[]
  input_totals: InputTotalsReport
}

export interface ReportByProjectItem {
  project_id: string | null
  project_name: string
  is_personal: boolean
  entry_count: number
  total_duration_ms: number
  flagged_entries_count: number
  open_entries_count: number
  input_totals: InputTotalsReport
}

export interface ReportByDayItem {
  date: string
  entry_count: number
  total_duration_ms: number
  flagged_entries_count: number
  open_entries_count: number
  input_totals: InputTotalsReport
}

export interface PaginatedReportResponse<T> {
  from: string
  to: string
  total: number
  limit: number
  offset: number
  items: T[]
}

export interface ReportError {
  status: number
  message: string
}

export type ReportResult<T> = { ok: true; data: T } | { ok: false; error: ReportError }

export interface ReportsServiceDeps {
  getAuthStatus?: () => AuthStatus
  getAccessToken?: () => Promise<string>
  forceRefreshAccessToken?: () => Promise<string>
  markSessionExpired?: () => void
  fetchFn?: (url: string, init?: RequestInit) => Promise<Response>
}

let deps: Required<ReportsServiceDeps> = createDefaultDeps()

function createDefaultDeps(): Required<ReportsServiceDeps> {
  return {
    getAuthStatus,
    getAccessToken,
    forceRefreshAccessToken,
    markSessionExpired,
    fetchFn: (url: string, init?: RequestInit) =>
      net.fetch(url, init) as unknown as Promise<Response>
  }
}

export function _setReportsServiceDepsForTest(overrides?: ReportsServiceDeps): void {
  deps = { ...createDefaultDeps(), ...overrides }
}

export function canAccessReports(status: AuthStatus): boolean {
  if (!status.authenticated || !status.user) return false
  return (
    status.user.role === 'admin' ||
    status.user.role === 'manager' ||
    status.user.role === 'super_admin'
  )
}

export function validateReportParams(
  params: ReportsQueryParams
):
  | {
      valid: true
      normalized: {
        from: string
        to: string
        project_id?: string
        user_id?: string
        limit: number
        offset: number
      }
    }
  | { valid: false; error: ReportError } {
  if (!params || typeof params.from !== 'string' || typeof params.to !== 'string') {
    return { valid: false, error: { status: 400, message: 'from and to dates are required.' } }
  }

  const rawFrom = params.from.trim()
  const rawTo = params.to.trim()
  const fromDate = DATE_ONLY_REGEX.test(rawFrom)
    ? new Date(`${rawFrom}T00:00:00.000Z`)
    : new Date(rawFrom)
  const toDate = DATE_ONLY_REGEX.test(rawTo)
    ? new Date(`${rawTo}T23:59:59.999Z`)
    : new Date(rawTo)

  if (Number.isNaN(fromDate.getTime()) || Number.isNaN(toDate.getTime())) {
    return {
      valid: false,
      error: { status: 400, message: 'Invalid date format (expected ISO date).' }
    }
  }

  if (fromDate.getTime() > toDate.getTime()) {
    return {
      valid: false,
      error: { status: 400, message: '"From" date must be before or equal to "To" date.' }
    }
  }

  if (toDate.getTime() - fromDate.getTime() > MAX_RANGE_MS) {
    return {
      valid: false,
      error: { status: 400, message: 'Date range cannot exceed 366 days.' }
    }
  }

  const limit = params.limit === undefined ? 50 : Number(params.limit)
  if (!Number.isInteger(limit) || limit < 1 || limit > 200) {
    return {
      valid: false,
      error: { status: 400, message: 'limit must be an integer between 1 and 200.' }
    }
  }

  const offset = params.offset === undefined ? 0 : Number(params.offset)
  if (!Number.isInteger(offset) || offset < 0) {
    return {
      valid: false,
      error: { status: 400, message: 'offset must be a non-negative integer.' }
    }
  }

  return {
    valid: true,
    normalized: {
      from: rawFrom,
      to: rawTo,
      ...(params.project_id ? { project_id: params.project_id.trim() } : {}),
      ...(params.user_id ? { user_id: params.user_id.trim() } : {}),
      limit,
      offset
    }
  }
}

const REPORT_ACTION_LABELS: Record<'summary' | 'by-user' | 'by-project' | 'by-day', string> = {
  summary: 'Load report summary',
  'by-user': 'Load user report',
  'by-project': 'Load project report',
  'by-day': 'Load daily report'
}

function buildReportHttpErrorMessage(
  action: string,
  method: string,
  path: string,
  status: number,
  serverError?: string
): string {
  const detail = serverError ? ` (${serverError})` : ''
  const msg = `${action} failed: ${method} ${path} -> HTTP ${status}${detail}`
  if (status >= 500) {
    logError('reportsService', msg)
  } else {
    logWarn('reportsService', msg)
  }
  if (serverError) {
    return `${action} failed: ${serverError}`
  }
  if (status === 404) {
    return `${action} failed: endpoint or resource not found (HTTP 404). Check that the server is running the latest version.`
  }
  return `${action} failed (HTTP ${status}).`
}

async function fetchReport<T>(
  endpoint: 'summary' | 'by-user' | 'by-project' | 'by-day',
  rawParams: ReportsQueryParams
): Promise<ReportResult<T>> {
  const status = deps.getAuthStatus()
  if (!status.authenticated || !status.user) {
    return { ok: false, error: { status: 401, message: 'Not authenticated.' } }
  }
  if (!canAccessReports(status)) {
    return {
      ok: false,
      error: { status: 403, message: 'Forbidden: dashboard access requires admin or manager role.' }
    }
  }

  const validation = validateReportParams(rawParams)
  if (!validation.valid) {
    return { ok: false, error: validation.error }
  }

  const { normalized } = validation
  const qs = new URLSearchParams({
    from: normalized.from,
    to: normalized.to,
    limit: String(normalized.limit),
    offset: String(normalized.offset)
  })
  if (typeof rawParams.tz === 'string' && rawParams.tz.trim()) {
    qs.set('tz', rawParams.tz.trim())
  }
  if (normalized.project_id) qs.set('project_id', normalized.project_id)
  if (normalized.user_id) qs.set('user_id', normalized.user_id)

  const url = `${status.serverUrl}/api/reports/${endpoint}?${qs.toString()}`

  let res: Response
  try {
    res = await fetchWithAuthAndRefresh(
      url,
      { method: 'GET' },
      {
        getAccessToken: deps.getAccessToken,
        forceRefreshAccessToken: deps.forceRefreshAccessToken,
        getAuthStatus: deps.getAuthStatus,
        markSessionExpired: deps.markSessionExpired,
        fetchFn: deps.fetchFn
      }
    )
  } catch (err) {
    if (err instanceof Error && err.message === 'Session expired') {
      return { ok: false, error: { status: 401, message: 'Session expired. Please sign in again.' } }
    }
    if (err instanceof Error && err.message === 'Account is blocked') {
      return { ok: false, error: { status: 403, message: 'Your account is blocked. Contact your administrator.' } }
    }
    logError('reportsService', `${REPORT_ACTION_LABELS[endpoint]} failed: GET /api/reports/${endpoint} -> network error`, err)
    return { ok: false, error: { status: 0, message: 'Cannot reach server.' } }
  }

  if (!res.ok) {
    let serverError: string | undefined
    try {
      const errBody = (await res.json()) as { error?: string }
      if (errBody?.error) serverError = errBody.error
    } catch {
      // ignore parse error
    }
    const action = REPORT_ACTION_LABELS[endpoint]
    const msg = buildReportHttpErrorMessage(
      action,
      'GET',
      `/api/reports/${endpoint}`,
      res.status,
      serverError
    )
    return { ok: false, error: { status: res.status, message: msg } }
  }

  const data = (await res.json()) as T
  return { ok: true, data }
}

export async function fetchReportSummary(
  params: ReportsQueryParams
): Promise<ReportResult<ReportSummaryResponse>> {
  return fetchReport<ReportSummaryResponse>('summary', params)
}

export async function fetchReportByUser(
  params: ReportsQueryParams
): Promise<ReportResult<PaginatedReportResponse<ReportByUserItem>>> {
  return fetchReport<PaginatedReportResponse<ReportByUserItem>>('by-user', params)
}

export async function fetchReportByProject(
  params: ReportsQueryParams
): Promise<ReportResult<PaginatedReportResponse<ReportByProjectItem>>> {
  return fetchReport<PaginatedReportResponse<ReportByProjectItem>>('by-project', params)
}

export async function fetchReportByDay(
  params: ReportsQueryParams
): Promise<ReportResult<PaginatedReportResponse<ReportByDayItem>>> {
  return fetchReport<PaginatedReportResponse<ReportByDayItem>>('by-day', params)
}

export interface UserSessionItem {
  id: string
  started_at: string
  ended_at: string | null
  duration_ms: number
  accumulated_ms: number
  updated_at: string | null
  status: string
  click_count: number
  key_count: number
  mouse_active_seconds: number
  segments?: UserActivitySegmentItem[]
}

export interface UserActivitySegmentItem {
  id: string
  entry_id?: string
  app_name: string
  window_title: string
  started_at: string
  ended_at: string
  duration_ms: number
}

export interface UserDetailsResponse {
  supported: boolean
  sessions: UserSessionItem[]
  segments: UserActivitySegmentItem[]
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function fetchUserDetails(
  userId: string
): Promise<ReportResult<UserDetailsResponse>> {
  const status = deps.getAuthStatus()
  if (!status.authenticated || !status.user) {
    return { ok: false, error: { status: 401, message: 'Not authenticated.' } }
  }
  if (!canAccessReports(status)) {
    return {
      ok: false,
      error: { status: 403, message: 'Forbidden: dashboard access requires admin or manager role.' }
    }
  }
  if (typeof userId !== 'string' || !UUID_REGEX.test(userId.trim())) {
    return { ok: false, error: { status: 400, message: 'Invalid user ID.' } }
  }

  const targetUserId = userId.trim()
  if (status.user.role === 'manager' && targetUserId !== status.user.id) {
    return { ok: true, data: { supported: false, sessions: [], segments: [] } }
  }

  const url = `${status.serverUrl}/api/entries?limit=200`
  let res: Response
  try {
    res = await fetchWithAuthAndRefresh(
      url,
      { method: 'GET' },
      {
        getAccessToken: deps.getAccessToken,
        forceRefreshAccessToken: deps.forceRefreshAccessToken,
        getAuthStatus: deps.getAuthStatus,
        markSessionExpired: deps.markSessionExpired,
        fetchFn: deps.fetchFn
      }
    )
  } catch (err) {
    if (err instanceof Error && err.message === 'Session expired') {
      return { ok: false, error: { status: 401, message: 'Session expired. Please sign in again.' } }
    }
    if (err instanceof Error && err.message === 'Account is blocked') {
      return { ok: false, error: { status: 403, message: 'Your account is blocked. Contact your administrator.' } }
    }
    logError('reportsService', 'Load user activity details failed: GET /api/entries -> network error', err)
    return { ok: false, error: { status: 0, message: 'Cannot reach server.' } }
  }

  if (!res.ok) {
    let serverError: string | undefined
    try {
      const errBody = (await res.json()) as { error?: string }
      if (errBody?.error) serverError = errBody.error
    } catch {
      // ignore parse error
    }
    const msg = buildReportHttpErrorMessage(
      'Load user activity details',
      'GET',
      '/api/entries',
      res.status,
      serverError
    )
    return { ok: false, error: { status: res.status, message: msg } }
  }

  interface RawEntry {
    id: string
    user_id?: string | null
    started_at: string
    ended_at?: string | null
    duration_ms?: number | null
    accumulated_ms?: number | null
    updated_at?: string | null
    status?: string
    input_totals?: {
      click_count?: number
      key_count?: number
      mouse_active_seconds?: number
    }
    activity_segments?: Array<{
      id: string
      entry_id?: string
      app_name: string
      window_title: string
      started_at: string
      ended_at: string
    }>
  }

  const payload = (await res.json()) as { entries?: RawEntry[] }
  const userEntries = (Array.isArray(payload.entries) ? payload.entries : [])
    .filter((e) => e.user_id === targetUserId)
    .sort((a, b) => new Date(b.started_at).getTime() - new Date(a.started_at).getTime())
    .slice(0, 20)

  const mapEntrySegments = (entry: RawEntry): UserActivitySegmentItem[] =>
    (Array.isArray(entry.activity_segments) ? entry.activity_segments : [])
      .map((s) => ({
        id: s.id,
        entry_id: s.entry_id ?? entry.id,
        app_name: s.app_name,
        window_title: s.window_title,
        started_at: s.started_at,
        ended_at: s.ended_at,
        duration_ms: Math.max(0, new Date(s.ended_at).getTime() - new Date(s.started_at).getTime())
      }))
      .sort((a, b) => new Date(b.started_at).getTime() - new Date(a.started_at).getTime())

  const sessions: UserSessionItem[] = userEntries.map((e) => ({
    id: e.id,
    started_at: e.started_at,
    ended_at: e.ended_at ?? null,
    duration_ms: Number(e.duration_ms ?? 0),
    accumulated_ms: Number(e.accumulated_ms ?? 0),
    updated_at: e.updated_at ?? null,
    status: e.status ?? 'stopped',
    click_count: Number(e.input_totals?.click_count ?? 0),
    key_count: Number(e.input_totals?.key_count ?? 0),
    mouse_active_seconds: Number(e.input_totals?.mouse_active_seconds ?? 0),
    segments: mapEntrySegments(e)
  }))

  const segments: UserActivitySegmentItem[] = userEntries
    .flatMap((e) => mapEntrySegments(e))
    .sort((a, b) => new Date(b.started_at).getTime() - new Date(a.started_at).getTime())
    .slice(0, 50)

  return { ok: true, data: { supported: true, sessions, segments } }
}
