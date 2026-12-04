// src/main/superAdminService.ts
// Main-process HTTP client for Super Admin endpoints (/api/super-admin/* and /api/admins/*).
// Refuses to run unless authenticated user has role === 'super_admin'.

import { net } from 'electron'
import {
  AuthStatus,
  fetchWithAuthAndRefresh,
  forceRefreshAccessToken,
  getAccessToken,
  getAuthStatus,
  markAccountBlocked,
  markSessionExpired,
  updateCachedProfile,
  UserRole
} from './auth'
import { logError, logWarn } from './logger'

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

export type SuperAdminResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: { status: number; message: string } }

export interface SuperAdminDashboardStats {
  total_users: number
  active_users: number
  blocked_users: number
  total_admins: number
  active_admins: number
  blocked_admins?: number
  total_employees?: number
  active_employees?: number
  total_screenshots: number
  active_timers: number
  live_sessions?: number
}

export interface SuperAdminUserItem {
  id: string
  email: string
  name: string
  role: UserRole
  is_active: boolean
  must_change_password: boolean
  status: 'active' | 'blocked'
  blocked_at: string | null
  blocked_by: string | null
  cascade_blocked_by?: string | null
  admin_id: string | null
  admin_name?: string | null
  admin_email?: string | null
  scope_mode: 'all' | 'assigned'
  today_duration_ms?: number
  total_duration_ms?: number
  total_clicks?: number
  total_keys?: number
  created_at: string
  updated_at: string
}

export interface AdminPermissions {
  view_screenshots: boolean
  create_users: boolean
  export_reports: boolean
  edit_projects: boolean
}

export interface AdminWithDetails extends SuperAdminUserItem {
  assigned_users_count: number
  total_duration_ms?: number
  permissions: AdminPermissions
}

export interface SuperAdminUsersQuery {
  search?: string
  role?: UserRole
  status?: 'active' | 'blocked'
  admin_id?: string
  unassigned?: boolean
  is_active?: boolean
  tz?: string
  limit?: number
  offset?: number
}

export interface SuperAdminScreenshotsQuery {
  admin_id?: string
  user_id?: string
  from?: string
  to?: string
  limit?: number
  offset?: number
}

export interface SuperAdminScreenshotItem {
  id: string
  entry_id: string
  user_id: string
  user_name: string | null
  user_email: string | null
  admin_id: string | null
  captured_at: string
  size_bytes: number
  width: number | null
  height: number | null
  created_at: string
}

export interface AuditLogItem {
  id: string
  actor_id: string | null
  actor_email?: string | null
  actor_name?: string | null
  action: string
  target_type: string
  target_id: string | null
  metadata: Record<string, unknown>
  created_at: string
}

export interface SuperAdminServiceDeps {
  getAuthStatus?: () => AuthStatus
  getAccessToken?: () => Promise<string>
  forceRefreshAccessToken?: () => Promise<string>
  markSessionExpired?: () => void
  markAccountBlocked?: () => void
  fetchFn?: (url: string, init?: RequestInit) => Promise<Response>
}

function createDefaultDeps(): Required<SuperAdminServiceDeps> {
  return {
    getAuthStatus,
    getAccessToken,
    forceRefreshAccessToken,
    markSessionExpired,
    markAccountBlocked,
    fetchFn: (url: string, init?: RequestInit) => net.fetch(url, init) as unknown as Promise<Response>
  }
}

let deps: Required<SuperAdminServiceDeps> = createDefaultDeps()

export function _setSuperAdminServiceDepsForTest(overrides?: SuperAdminServiceDeps): void {
  deps = { ...createDefaultDeps(), ...overrides }
}

function assertValidUuid(id: unknown, label: string): string {
  if (typeof id !== 'string' || !UUID_REGEX.test(id)) {
    throw new Error(`Invalid ${label}: expected UUID`)
  }
  return id
}

function clampPageLimit(limit: unknown, defaultLimit = 50): number {
  if (limit === undefined || limit === null) return defaultLimit
  const n = Number(limit)
  if (!Number.isInteger(n) || n < 1 || n > 100) {
    throw new Error('Invalid limit: must be an integer between 1 and 100')
  }
  return n
}

function parseNonNegativeOffset(offset: unknown): number {
  if (offset === undefined || offset === null) return 0
  const n = Number(offset)
  if (!Number.isInteger(n) || n < 0) {
    throw new Error('Invalid offset: must be a non-negative integer')
  }
  return n
}

async function requestSuperAdminApi<T>(
  action: string,
  method: 'GET' | 'POST' | 'PATCH' | 'PUT',
  path: string,
  body?: unknown
): Promise<SuperAdminResult<T>> {
  const status = deps.getAuthStatus()
  if (!status.authenticated || !status.user || !status.serverUrl) {
    return { ok: false, error: { status: 401, message: 'Sign in required.' } }
  }
  if (status.user.role !== 'super_admin') {
    return {
      ok: false,
      error: { status: 403, message: 'Forbidden: Super Admin role required.' }
    }
  }

  const baseUrl = status.serverUrl.replace(/\/+$/, '')
  const url = `${baseUrl}${path}`

  let res: Response
  try {
    res = await fetchWithAuthAndRefresh(
      url,
      {
        method,
        headers: body !== undefined ? { 'Content-Type': 'application/json' } : {},
        ...(body !== undefined ? { body: JSON.stringify(body) } : {})
      },
      {
        getAccessToken: deps.getAccessToken,
        forceRefreshAccessToken: deps.forceRefreshAccessToken,
        getAuthStatus: deps.getAuthStatus,
        markSessionExpired: deps.markSessionExpired,
        markAccountBlocked: deps.markAccountBlocked,
        fetchFn: deps.fetchFn
      }
    )
  } catch (err) {
    if (err instanceof Error && err.message === 'Account is blocked') {
      return {
        ok: false,
        error: { status: 403, message: 'Your account is blocked. Contact your administrator.' }
      }
    }
    if (err instanceof Error && err.message === 'Session expired') {
      return { ok: false, error: { status: 401, message: 'Session expired. Please sign in again.' } }
    }
    logError('superAdminService', `${action} failed: ${method} ${path} -> network error`, err)
    return { ok: false, error: { status: 0, message: 'Cannot reach server.' } }
  }

  if (!res.ok) {
    let serverError = `Request failed (HTTP ${res.status})`
    try {
      const errBody = (await res.json()) as { error?: string }
      if (errBody?.error) serverError = errBody.error
    } catch {
      // ignore
    }
    logWarn('superAdminService', `${action} failed: ${method} ${path} -> HTTP ${res.status}`)
    return { ok: false, error: { status: res.status, message: serverError } }
  }

  const data = (await res.json()) as T
  return { ok: true, data }
}

export async function fetchSuperAdminDashboard(): Promise<
  SuperAdminResult<SuperAdminDashboardStats>
> {
  return requestSuperAdminApi('Dashboard', 'GET', '/api/super-admin/dashboard')
}

export async function fetchSuperAdminUsers(
  query: SuperAdminUsersQuery = {}
): Promise<
  SuperAdminResult<{ total: number; limit: number; offset: number; items: SuperAdminUserItem[] }>
> {
  const qs = new URLSearchParams()
  if (typeof query.search === 'string' && query.search.trim().length > 0) {
    qs.set('search', query.search.trim())
  }
  if (query.role) qs.set('role', query.role)
  if (query.status) qs.set('status', query.status)
  if (query.admin_id) qs.set('admin_id', assertValidUuid(query.admin_id, 'admin_id'))
  if (query.unassigned === true) qs.set('unassigned', 'true')
  if (typeof query.is_active === 'boolean') qs.set('is_active', String(query.is_active))
  if (typeof query.tz === 'string' && query.tz.trim().length > 0) qs.set('tz', query.tz.trim())
  qs.set('limit', String(clampPageLimit(query.limit, 50)))
  qs.set('offset', String(parseNonNegativeOffset(query.offset)))
  return requestSuperAdminApi('List users', 'GET', `/api/super-admin/users?${qs.toString()}`)
}

export async function updateSuperAdminUser(
  userId: string,
  updates: { name?: string; role?: 'admin' | 'manager' | 'employee'; is_active?: boolean; admin_id?: string | null }
): Promise<SuperAdminResult<{ user: SuperAdminUserItem }>> {
  const safeId = encodeURIComponent(assertValidUuid(userId, 'userId'))
  if (updates.admin_id !== undefined && updates.admin_id !== null) {
    assertValidUuid(updates.admin_id, 'admin_id')
  }
  return requestSuperAdminApi('Update user', 'PATCH', `/api/super-admin/users/${safeId}`, updates)
}

export async function blockSuperAdminUser(
  userId: string,
  reason?: string
): Promise<SuperAdminResult<{ user: SuperAdminUserItem & { cascade_blocked_count?: number } }>> {
  const safeId = encodeURIComponent(assertValidUuid(userId, 'userId'))
  return requestSuperAdminApi(
    'Block user',
    'POST',
    `/api/super-admin/users/${safeId}/block`,
    reason ? { reason } : {}
  )
}

export async function unblockSuperAdminUser(
  userId: string
): Promise<SuperAdminResult<{ user: SuperAdminUserItem & { cascade_unblocked_count?: number } }>> {
  const safeId = encodeURIComponent(assertValidUuid(userId, 'userId'))
  return requestSuperAdminApi('Unblock user', 'POST', `/api/super-admin/users/${safeId}/unblock`, {})
}

export async function fetchAdmins(): Promise<SuperAdminResult<{ admins: AdminWithDetails[] }>> {
  return requestSuperAdminApi('List admins', 'GET', '/api/admins')
}

export async function createAdmin(input: {
  email: string
  name: string
  password?: string
}): Promise<SuperAdminResult<{ admin: SuperAdminUserItem }>> {
  const payload: { email: string; name: string; password?: string } = {
    email: input.email.trim().toLowerCase(),
    name: input.name.trim()
  }
  if (typeof input.password === 'string' && input.password.length > 0) {
    if (input.password.length < 12) {
      return {
        ok: false,
        error: { status: 400, message: 'Password must be at least 12 characters.' }
      }
    }
    payload.password = input.password
  }
  return requestSuperAdminApi('Create admin', 'POST', '/api/admins', payload)
}

export async function updateAdmin(
  adminId: string,
  updates: { name?: string; is_active?: boolean; scope_mode?: 'all' | 'assigned' }
): Promise<SuperAdminResult<{ admin: SuperAdminUserItem }>> {
  const safeId = encodeURIComponent(assertValidUuid(adminId, 'adminId'))
  return requestSuperAdminApi('Update admin', 'PATCH', `/api/admins/${safeId}`, updates)
}

export async function deactivateAdmin(
  adminId: string
): Promise<SuperAdminResult<{ admin: SuperAdminUserItem; unassigned_count: number }>> {
  const safeId = encodeURIComponent(assertValidUuid(adminId, 'adminId'))
  return requestSuperAdminApi('Deactivate admin', 'POST', `/api/admins/${safeId}/deactivate`, {})
}

export async function updateAdminPermissions(
  adminId: string,
  permissions: Partial<AdminPermissions>
): Promise<SuperAdminResult<{ permissions: AdminPermissions }>> {
  const safeId = encodeURIComponent(assertValidUuid(adminId, 'adminId'))
  return requestSuperAdminApi(
    'Update admin permissions',
    'PUT',
    `/api/admins/${safeId}/permissions`,
    permissions
  )
}

export async function assignUsersToAdmin(
  adminId: string,
  userIds: string[]
): Promise<SuperAdminResult<{ assigned_count: number }>> {
  const safeId = encodeURIComponent(assertValidUuid(adminId, 'adminId'))
  if (!Array.isArray(userIds) || userIds.length > 100) {
    throw new Error('userIds must be an array of at most 100 UUIDs')
  }
  const safeUserIds = userIds.map((id) => assertValidUuid(id, 'user_id'))
  return requestSuperAdminApi('Assign users', 'POST', `/api/admins/${safeId}/assign-users`, {
    user_ids: safeUserIds
  })
}

export async function fetchSuperAdminScreenshots(
  query: SuperAdminScreenshotsQuery = {}
): Promise<
  SuperAdminResult<{
    from: string
    to: string
    total: number
    limit: number
    offset: number
    items: SuperAdminScreenshotItem[]
  }>
> {
  const qs = new URLSearchParams()
  if (query.admin_id) qs.set('admin_id', assertValidUuid(query.admin_id, 'admin_id'))
  if (query.user_id) qs.set('user_id', assertValidUuid(query.user_id, 'user_id'))
  if (query.from) qs.set('from', query.from)
  if (query.to) qs.set('to', query.to)
  qs.set('limit', String(clampPageLimit(query.limit, 50)))
  qs.set('offset', String(parseNonNegativeOffset(query.offset)))
  return requestSuperAdminApi(
    'List screenshots',
    'GET',
    `/api/super-admin/screenshots?${qs.toString()}`
  )
}

export async function fetchSuperAdminScreenshotUrl(
  screenshotId: string
): Promise<SuperAdminResult<{ url: string; expires_in_seconds: number }>> {
  const safeId = encodeURIComponent(assertValidUuid(screenshotId, 'screenshotId'))
  return requestSuperAdminApi(
    'Get screenshot URL',
    'GET',
    `/api/super-admin/screenshots/${safeId}/url`
  )
}

export async function fetchSuperAdminAuditLogs(query: {
  action?: string
  actor_id?: string
  limit?: number
  offset?: number
} = {}): Promise<SuperAdminResult<{ total: number; items: AuditLogItem[] }>> {
  const qs = new URLSearchParams()
  if (query.action) qs.set('action', query.action)
  if (query.actor_id) qs.set('actor_id', assertValidUuid(query.actor_id, 'actor_id'))
  qs.set('limit', String(clampPageLimit(query.limit, 50)))
  qs.set('offset', String(parseNonNegativeOffset(query.offset)))
  return requestSuperAdminApi(
    'List audit logs',
    'GET',
    `/api/super-admin/audit-logs?${qs.toString()}`
  )
}

export async function updateMyProfile(input: {
  name?: string
  email?: string
  currentPassword?: string
}): Promise<SuperAdminResult<{ user: SuperAdminUserItem }>> {
  const payload: { name?: string; email?: string; currentPassword?: string } = {}
  if (typeof input.name === 'string') payload.name = input.name.trim()
  if (typeof input.email === 'string') payload.email = input.email.trim().toLowerCase()
  if (typeof input.currentPassword === 'string' && input.currentPassword.length > 0) {
    payload.currentPassword = input.currentPassword
  }

  const res = await requestSuperAdminApi<{ user: SuperAdminUserItem }>(
    'Update own profile',
    'PATCH',
    '/api/super-admin/me',
    payload
  )
  if (res.ok && res.data?.user) {
    updateCachedProfile({ name: res.data.user.name, email: res.data.user.email })
  }
  return res
}

export async function changeMyPassword(input: {
  currentPassword: string
  newPassword: string
}): Promise<SuperAdminResult<{ success: boolean; reauth_required?: boolean }>> {
  if (!input || typeof input.currentPassword !== 'string' || input.currentPassword.length === 0) {
    return { ok: false, error: { status: 400, message: 'Current password is required.' } }
  }
  if (typeof input.newPassword !== 'string' || input.newPassword.length < 12) {
    return {
      ok: false,
      error: { status: 400, message: 'New password must be at least 12 characters.' }
    }
  }

  const res = await requestSuperAdminApi<{ success: boolean; reauth_required?: boolean }>(
    'Change own password',
    'POST',
    '/api/super-admin/me/password',
    {
      currentPassword: input.currentPassword,
      newPassword: input.newPassword
    }
  )
  if (res.ok && res.data?.reauth_required) {
    markSessionExpired()
  }
  return res
}
