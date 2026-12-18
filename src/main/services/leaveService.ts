// src/main/services/leaveService.ts
// Main-process HTTP client for Leave & Holiday Management (no offline queueing).

import { net } from 'electron'
import { forceRefreshAccessToken, getAccessToken, getAuthStatus, getServerUrl } from '../auth'
import { broadcastToWindows } from '../safeSend'

export type LeaveCode = 'casual' | 'sick' | 'paid' | 'unpaid'
export type LeaveHalfSlot = 'full' | 'first_half' | 'second_half'
export type LeaveRequestStatus = 'pending' | 'approved' | 'rejected' | 'cancelled'
export type LeaveUserRole = 'super_admin' | 'admin' | 'manager' | 'user'

export interface LeaveTypeWithPolicy {
  id: string
  leave_type_id?: string
  code: LeaveCode
  name: string
  is_paid: boolean
  yearly_quota: number
  allow_half_day: boolean
  max_consecutive_days: number | null
  min_notice_days: number
  carry_forward_max: number
  reason_required: boolean
  updated_at: string | null
}

export interface LeaveBalanceItem {
  user_id?: string
  user_name?: string
  user_email?: string
  leave_type_id: string
  code: LeaveCode
  name: string
  is_paid: boolean
  year: number
  allocated: number
  carried_forward: number
  adjustment: number
  used: number
  pending: number
  remaining: number | null
}

export interface LeaveRequestItem {
  id: string
  user_id: string
  user_name: string
  user_email: string
  user_role?: 'super_admin' | 'admin' | 'user'
  canReview?: boolean
  leave_type_id: string
  leave_code: LeaveCode
  leave_name: string
  start_date: string
  end_date: string
  start_half: LeaveHalfSlot
  end_half: LeaveHalfSlot
  total_days: number
  reason?: string
  status: LeaveRequestStatus
  reviewed_by: string | null
  reviewed_at: string | null
  review_note: string | null
  created_at: string
}

export interface HolidayItem {
  id: string
  holiday_date: string
  name: string
  created_at: string
}

export interface LeaveCalendarEntry {
  leave_date: string
  user_id: string
  user_name: string
  leave_code: LeaveCode
  day_fraction: number
  half_slot: LeaveHalfSlot
  status: 'approved' | 'pending'
}

export interface LeaveTeamRequestsFilter {
  status?: LeaveRequestStatus
  user_id?: string
  year?: number
  limit?: number
  offset?: number
}

export interface TeamBalancesQuery {
  year?: number
  search?: string
  page?: number
  page_size?: number
}

export interface PaginatedTeamBalanceEntry {
  leave_type_id: string
  type: LeaveCode
  name: string
  is_paid: boolean
  allocated: number | null
  carried_forward: number
  adjustment: number
  used: number
  pending: number
  remaining: number | null
}

export interface PaginatedTeamUserBalances {
  id: string
  name: string
  role: LeaveUserRole
  balances: PaginatedTeamBalanceEntry[]
}

export interface PaginatedTeamBalancesResponse {
  year: number
  page: number
  page_size: number
  total: number
  items: PaginatedTeamUserBalances[]
}

export interface ApplyLeaveInput {
  leave_type_id: string
  start_date: string
  end_date: string
  start_half?: LeaveHalfSlot
  end_half?: LeaveHalfSlot
  reason?: string
}

export interface UpdateLeavePolicyInput {
  yearly_quota: number
  allow_half_day: boolean
  max_consecutive_days: number | null
  min_notice_days: number
  carry_forward_max: number
  reason_required: boolean
}

export interface AllocateYearlyLeaveInput {
  year: number
  leave_type_id?: string
  user_ids?: string[]
  allocated?: number
  dry_run?: boolean
  overwrite_existing?: boolean
}

export interface AllocateSkippedBelowCommitted {
  user_id: string
  leave_type_id: string
  requested_allocated: number
  committed_days: number
}

export interface AllocateYearlyLeaveResult {
  dry_run: boolean
  user_count: number
  leave_types_count: number
  estimated_rows: number
  skipped_out_of_scope_count: number
  skipped_below_committed?: AllocateSkippedBelowCommitted[]
  updated_count: number
}

export interface AdjustLeaveBalanceInput {
  user_id: string
  leave_type_id: string
  year: number
  adjustment_delta: number
  adjustment_note?: string
  force?: boolean
}

export interface RolloverLeaveYearInput {
  from_year: number
  to_year: number
  user_ids?: string[]
}

export interface HolidayConflict {
  date: string
  name: string
}

export type CreateHolidayInput =
  | {
      holiday_date: string
      name: string
    }
  | {
      start_date: string
      end_date: string
      skip_existing?: boolean
      name: string
    }

export interface UpdateHolidayInput {
  holiday_date: string
  name: string
  dry_run?: boolean
}

export interface UpdateHolidayResult {
  dry_run?: boolean
  id?: string
  holiday?: HolidayItem
  affected_leave_requests: number
  affected_users: number
  old_date_affected_leave_requests: number
  old_date_affected_users: number
  new_date_affected_leave_requests: number
  new_date_affected_users: number
}

export interface DeleteHolidayResult {
  dry_run?: boolean
  deleted?: boolean
  id: string
  affected_leave_requests: number
  affected_users: number
}

export interface BulkDeleteHolidaysInput {
  holiday_ids: string[]
  dry_run?: boolean
}

export interface BulkDeleteHolidaysResult {
  dry_run?: boolean
  deleted?: boolean
  count?: number
  deleted_count?: number
  affected_leave_requests: number
  affected_users: number
}

export interface LeaveYearBalanceImpact {
  year: number
  requested_days: number
  remaining_before: number | null
  remaining_after: number | null
}

export interface LeavePreviewResult {
  days: Array<{ date: string; fraction: number }>
  total_days: number
  per_year_balance_impact: LeaveYearBalanceImpact[]
  errors: string[]
}

export class LeaveApiError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.name = 'LeaveApiError'
    this.status = status
  }
}

export function assertLeaveRole(allowed: readonly LeaveUserRole[]): void {
  const auth = getAuthStatus()
  if (
    !auth.authenticated ||
    !auth.user ||
    !allowed.includes(auth.user.role as LeaveUserRole)
  ) {
    throw new LeaveApiError(403, 'Forbidden: insufficient permissions for leave management')
  }
}

async function fetchLeaveApi<T>(
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  path: string,
  body?: unknown
): Promise<T> {
  const auth = getAuthStatus()
  if (!auth.authenticated || !auth.user) {
    throw new LeaveApiError(401, 'Authentication required')
  }

  const doRequest = async (token: string): Promise<Response> => {
    try {
      return await net.fetch(`${getServerUrl()}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {})
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {})
      })
    } catch {
      throw new LeaveApiError(
        0,
        'Unable to reach server. Leave & holiday actions require an internet connection.'
      )
    }
  }

  let token = await getAccessToken()
  let res = await doRequest(token)
  if (res.status === 401) {
    const refreshed = await forceRefreshAccessToken()
    if (!refreshed) {
      throw new LeaveApiError(401, 'Session expired. Please sign in again.')
    }
    token = await getAccessToken()
    res = await doRequest(token)
  }

  const text = await res.text()
  let parsed: Record<string, unknown>
  try {
    parsed = text ? (JSON.parse(text) as Record<string, unknown>) : {}
  } catch {
    parsed = {}
  }

  if (!res.ok) {
    const serverMsg = typeof parsed.error === 'string' ? parsed.error.trim() : ''
    let finalMsg = serverMsg || `Request failed (${res.status})`
    if (res.status === 409 && Array.isArray(parsed.conflicts) && parsed.conflicts.length > 0) {
      const formatted = parsed.conflicts
        .filter(
          (c): c is { date: string; name?: string } =>
            Boolean(c) && typeof (c as { date?: unknown }).date === 'string'
        )
        .map((c) => (c.name ? `${c.date} (${c.name})` : c.date))
      if (formatted.length > 0 && !finalMsg.includes(formatted[0])) {
        finalMsg = `${finalMsg}: ${formatted.join(', ')}`
      }
    }
    throw new LeaveApiError(res.status, finalMsg)
  }

  return parsed as T
}

export function emitLeaveChanged(): void {
  broadcastToWindows('leave:changed')
}

export async function getLeaveTypes(): Promise<{ items: LeaveTypeWithPolicy[] }> {
  const res = await fetchLeaveApi<{ items: LeaveTypeWithPolicy[] }>('GET', '/api/leave/types')
  return {
    items: (res.items ?? []).map((item) => ({
      ...item,
      id: item.id || item.leave_type_id || ''
    }))
  }
}

export async function updateLeavePolicy(
  typeId: string,
  input: UpdateLeavePolicyInput
): Promise<{ policy: LeaveTypeWithPolicy }> {
  const res = await fetchLeaveApi<{ policy: LeaveTypeWithPolicy }>(
    'PUT',
    `/api/leave/policies/${encodeURIComponent(typeId)}`,
    input
  )
  emitLeaveChanged()
  return res
}

export async function getMyLeaveBalances(year?: number): Promise<{ year: number; items: LeaveBalanceItem[] }> {
  const qs = typeof year === 'number' ? `?year=${encodeURIComponent(String(year))}` : ''
  return fetchLeaveApi<{ year: number; items: LeaveBalanceItem[] }>('GET', `/api/leave/balances/mine${qs}`)
}

export async function listTeamLeaveBalances(filter: {
  year?: number
  user_id?: string
} = {}): Promise<{ year: number; items: LeaveBalanceItem[] }> {
  const qs = new URLSearchParams()
  if (typeof filter.year === 'number') qs.set('year', String(filter.year))
  if (filter.user_id) qs.set('user_id', filter.user_id)
  const suffix = qs.toString() ? `?${qs.toString()}` : ''
  return fetchLeaveApi<{ year: number; items: LeaveBalanceItem[] }>('GET', `/api/leave/balances${suffix}`)
}

export async function getPaginatedTeamBalances(
  filter: TeamBalancesQuery = {}
): Promise<PaginatedTeamBalancesResponse> {
  const qs = new URLSearchParams()
  if (typeof filter.year === 'number') qs.set('year', String(filter.year))
  if (typeof filter.search === 'string' && filter.search.trim().length > 0) {
    qs.set('search', filter.search.trim())
  }
  if (typeof filter.page === 'number') qs.set('page', String(filter.page))
  if (typeof filter.page_size === 'number') qs.set('page_size', String(filter.page_size))
  const suffix = qs.toString() ? `?${qs.toString()}` : ''
  return fetchLeaveApi<PaginatedTeamBalancesResponse>('GET', `/api/leave/team-balances${suffix}`)
}

export async function allocateYearlyLeavePreview(
  input: AllocateYearlyLeaveInput
): Promise<AllocateYearlyLeaveResult> {
  return fetchLeaveApi<AllocateYearlyLeaveResult>('POST', '/api/leave/balances/allocate', {
    ...input,
    dry_run: true
  })
}

export async function allocateYearlyLeave(
  input: AllocateYearlyLeaveInput
): Promise<AllocateYearlyLeaveResult> {
  const res = await fetchLeaveApi<AllocateYearlyLeaveResult>(
    'POST',
    '/api/leave/balances/allocate',
    { ...input, dry_run: false }
  )
  emitLeaveChanged()
  return res
}

export async function adjustLeaveBalance(
  input: AdjustLeaveBalanceInput
): Promise<{ balance: LeaveBalanceItem }> {
  const res = await fetchLeaveApi<{ balance: LeaveBalanceItem }>(
    'POST',
    '/api/leave/balances/adjust',
    input
  )
  emitLeaveChanged()
  return res
}

export async function rolloverLeaveYear(
  input: RolloverLeaveYearInput
): Promise<{ rolled_over_count: number }> {
  const res = await fetchLeaveApi<{ rolled_over_count: number }>(
    'POST',
    '/api/leave/balances/rollover',
    input
  )
  emitLeaveChanged()
  return res
}

export async function listMyLeaveRequests(filter: {
  status?: LeaveRequestStatus
  year?: number
  limit?: number
  offset?: number
} = {}): Promise<{
  total: number
  limit: number
  offset: number
  today_local_date?: string
  items: LeaveRequestItem[]
}> {
  const qs = new URLSearchParams()
  if (filter.status) qs.set('status', filter.status)
  if (typeof filter.year === 'number') qs.set('year', String(filter.year))
  if (typeof filter.limit === 'number') qs.set('limit', String(filter.limit))
  if (typeof filter.offset === 'number') qs.set('offset', String(filter.offset))
  const suffix = qs.toString() ? `?${qs.toString()}` : ''
  return fetchLeaveApi<{
    total: number
    limit: number
    offset: number
    today_local_date?: string
    items: LeaveRequestItem[]
  }>('GET', `/api/leave/requests/mine${suffix}`)
}

export async function previewLeave(input: ApplyLeaveInput): Promise<LeavePreviewResult> {
  return fetchLeaveApi<LeavePreviewResult>('POST', '/api/leave/preview', input)
}

export async function applyLeave(input: ApplyLeaveInput): Promise<{ request: LeaveRequestItem }> {
  const res = await fetchLeaveApi<{ request: LeaveRequestItem }>('POST', '/api/leave/requests', input)
  emitLeaveChanged()
  return res
}

export async function listTeamLeaveRequests(
  filter: LeaveTeamRequestsFilter = {}
): Promise<{ total: number; limit: number; offset: number; items: LeaveRequestItem[] }> {
  const qs = new URLSearchParams()
  if (filter.status) qs.set('status', filter.status)
  if (filter.user_id) qs.set('user_id', filter.user_id)
  if (typeof filter.year === 'number') qs.set('year', String(filter.year))
  if (typeof filter.limit === 'number') qs.set('limit', String(filter.limit))
  if (typeof filter.offset === 'number') qs.set('offset', String(filter.offset))
  const suffix = qs.toString() ? `?${qs.toString()}` : ''
  return fetchLeaveApi<{ total: number; limit: number; offset: number; items: LeaveRequestItem[] }>(
    'GET',
    `/api/leave/requests${suffix}`
  )
}

export async function approveLeaveRequest(
  requestId: string,
  note?: string
): Promise<{ request: LeaveRequestItem }> {
  const res = await fetchLeaveApi<{ request: LeaveRequestItem }>(
    'POST',
    `/api/leave/requests/${encodeURIComponent(requestId)}/approve`,
    note !== undefined ? { note } : {}
  )
  emitLeaveChanged()
  return res
}

export async function rejectLeaveRequest(
  requestId: string,
  note?: string
): Promise<{ request: LeaveRequestItem }> {
  const res = await fetchLeaveApi<{ request: LeaveRequestItem }>(
    'POST',
    `/api/leave/requests/${encodeURIComponent(requestId)}/reject`,
    note !== undefined ? { note } : {}
  )
  emitLeaveChanged()
  return res
}

export async function cancelLeaveRequest(requestId: string): Promise<{ request: LeaveRequestItem }> {
  const res = await fetchLeaveApi<{ request: LeaveRequestItem }>(
    'POST',
    `/api/leave/requests/${encodeURIComponent(requestId)}/cancel`
  )
  emitLeaveChanged()
  return res
}

export async function getLeaveCalendar(filter: {
  from: string
  to: string
}): Promise<{ from: string; to: string; holidays: HolidayItem[]; leaves: LeaveCalendarEntry[] }> {
  const qs = new URLSearchParams({ from: filter.from, to: filter.to })
  return fetchLeaveApi<{
    from: string
    to: string
    holidays: HolidayItem[]
    leaves: LeaveCalendarEntry[]
  }>('GET', `/api/leave/calendar?${qs.toString()}`)
}

export async function listHolidays(year?: number): Promise<{ items: HolidayItem[] }> {
  const qs = typeof year === 'number' ? `?year=${encodeURIComponent(String(year))}` : ''
  return fetchLeaveApi<{ items: HolidayItem[] }>('GET', `/api/holidays${qs}`)
}

export async function createHoliday(
  input: CreateHolidayInput
): Promise<{ holiday?: HolidayItem; holidays?: HolidayItem[]; skipped_dates?: HolidayConflict[] }> {
  const res = await fetchLeaveApi<{
    holiday?: HolidayItem
    holidays?: HolidayItem[]
    skipped_dates?: HolidayConflict[]
  }>('POST', '/api/holidays', input)
  emitLeaveChanged()
  return res
}

export async function updateHoliday(
  holidayId: string,
  input: UpdateHolidayInput
): Promise<UpdateHolidayResult> {
  const res = await fetchLeaveApi<UpdateHolidayResult>(
    'PATCH',
    `/api/holidays/${encodeURIComponent(holidayId)}`,
    input
  )
  if (!input.dry_run) {
    emitLeaveChanged()
  }
  return res
}

export async function deleteHoliday(
  holidayId: string,
  options: { dry_run?: boolean } = {}
): Promise<DeleteHolidayResult> {
  const qs = options.dry_run ? '?dry_run=true' : ''
  const res = await fetchLeaveApi<DeleteHolidayResult>(
    'DELETE',
    `/api/holidays/${encodeURIComponent(holidayId)}${qs}`
  )
  if (!options.dry_run) {
    emitLeaveChanged()
  }
  return res
}

export async function bulkDeleteHolidays(
  input: BulkDeleteHolidaysInput
): Promise<BulkDeleteHolidaysResult> {
  const res = await fetchLeaveApi<BulkDeleteHolidaysResult>(
    'POST',
    '/api/holidays/bulk-delete',
    input
  )
  if (!input.dry_run) {
    emitLeaveChanged()
  }
  return res
}

const LEAVE_REFRESH_INTERVAL_MS = 5 * 60 * 1000
let leaveRefreshTimer: ReturnType<typeof setInterval> | null = null

export function startLeaveRefreshScheduler(): void {
  stopLeaveRefreshScheduler()
  const auth = getAuthStatus()
  if (auth.authenticated && net.isOnline()) {
    emitLeaveChanged()
  }
  leaveRefreshTimer = setInterval(() => {
    const current = getAuthStatus()
    if (current.authenticated && net.isOnline()) {
      emitLeaveChanged()
    }
  }, LEAVE_REFRESH_INTERVAL_MS)
  leaveRefreshTimer.unref?.()
}

export function stopLeaveRefreshScheduler(): void {
  if (leaveRefreshTimer) {
    clearInterval(leaveRefreshTimer)
    leaveRefreshTimer = null
  }
}
