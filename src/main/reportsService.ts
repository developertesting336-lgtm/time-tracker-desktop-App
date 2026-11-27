import { net } from 'electron'
import {
  getAuthStatus,
  getAccessToken,
  forceRefreshAccessToken,
  markSessionExpired,
  AuthStatus
} from './auth'

const MAX_RANGE_MS = 366 * 24 * 60 * 60 * 1000
const DATE_ONLY_REGEX = /^\d{4}-\d{2}-\d{2}$/

export interface ReportsQueryParams {
  from: string
  to: string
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
  return status.user.role === 'admin' || status.user.role === 'manager'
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

async function fetchReport<T>(
  endpoint: 'summary' | 'by-user' | 'by-project' | 'by-day',
  rawParams: ReportsQueryParams
): Promise<ReportResult<T>> {
  const status = deps.getAuthStatus()
  if (!status.authenticated || !status.user) {
    return { ok: false, error: { status: 401, message: 'Not authenticated.' } }
  }
  if (status.user.role !== 'admin' && status.user.role !== 'manager') {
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
  if (normalized.project_id) qs.set('project_id', normalized.project_id)
  if (normalized.user_id) qs.set('user_id', normalized.user_id)

  const url = `${status.serverUrl}/api/reports/${endpoint}?${qs.toString()}`

  let token: string
  try {
    token = await deps.getAccessToken()
  } catch {
    return { ok: false, error: { status: 401, message: 'Session expired. Please sign in again.' } }
  }

  const doFetch = async (bearerToken: string): Promise<Response> => {
    return deps.fetchFn(url, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${bearerToken}`
      }
    })
  }

  let res: Response
  try {
    res = await doFetch(token)
  } catch {
    return { ok: false, error: { status: 0, message: 'Cannot reach server.' } }
  }

  if (res.status === 401) {
    try {
      token = await deps.forceRefreshAccessToken()
      res = await doFetch(token)
    } catch {
      deps.markSessionExpired()
      return { ok: false, error: { status: 401, message: 'Session expired. Please sign in again.' } }
    }

    if (res.status === 401) {
      deps.markSessionExpired()
      return { ok: false, error: { status: 401, message: 'Session expired. Please sign in again.' } }
    }
  }

  if (!res.ok) {
    let msg = `Request failed (HTTP ${res.status})`
    try {
      const errBody = (await res.json()) as { error?: string }
      if (errBody?.error) msg = errBody.error
    } catch {
      // ignore parse error
    }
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
