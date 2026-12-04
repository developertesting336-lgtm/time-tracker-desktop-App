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

export type UserRole = 'super_admin' | 'admin' | 'manager' | 'user'

export interface TeamUser {
  id: string
  email: string
  name: string
  role: UserRole
  is_active: boolean
  must_change_password: boolean
  failed_login_count: number
  locked_until: string | null
  created_at: string
  updated_at: string
}

export interface CreateUserInput {
  email: string
  name: string
  role: UserRole
  temporary_password?: string
}

export interface UpdateUserInput {
  name?: string
  role?: UserRole
  is_active?: boolean
}

export interface UsersError {
  status: number
  message: string
}

export type UsersResult<T> = { ok: true; data: T } | { ok: false; error: UsersError }

export interface UsersServiceDeps {
  getAuthStatus?: () => AuthStatus
  getAccessToken?: () => Promise<string>
  forceRefreshAccessToken?: () => Promise<string>
  markSessionExpired?: () => void
  fetchFn?: (url: string, init?: RequestInit) => Promise<Response>
}

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const VALID_ROLES = new Set<UserRole>(['admin', 'manager', 'user'])

let deps: Required<UsersServiceDeps> = createDefaultDeps()

function createDefaultDeps(): Required<UsersServiceDeps> {
  return {
    getAuthStatus,
    getAccessToken,
    forceRefreshAccessToken,
    markSessionExpired,
    fetchFn: (url: string, init?: RequestInit) =>
      net.fetch(url, init) as unknown as Promise<Response>
  }
}

export function _setUsersServiceDepsForTest(overrides?: UsersServiceDeps): void {
  deps = { ...createDefaultDeps(), ...overrides }
}

export function canManageUsers(status: AuthStatus): boolean {
  return Boolean(
    status.authenticated &&
      (status.user?.role === 'admin' || status.user?.role === 'super_admin')
  )
}

export function validateCreateUserInput(
  raw: unknown
): { valid: true; normalized: CreateUserInput } | { valid: false; error: UsersError } {
  if (!raw || typeof raw !== 'object') {
    return { valid: false, error: { status: 400, message: 'User payload is required.' } }
  }
  const obj = raw as Record<string, unknown>
  const email = typeof obj.email === 'string' ? obj.email.trim().toLowerCase() : ''
  const name = typeof obj.name === 'string' ? obj.name.trim() : ''
  const role = obj.role as UserRole
  const tempPassword = typeof obj.temporary_password === 'string' ? obj.temporary_password : ''

  if (!email || !EMAIL_REGEX.test(email)) {
    return { valid: false, error: { status: 400, message: 'A valid email address is required.' } }
  }
  if (!name) {
    return { valid: false, error: { status: 400, message: 'Name is required.' } }
  }
  if (!VALID_ROLES.has(role)) {
    return {
      valid: false,
      error: { status: 400, message: 'Role must be admin, manager, or user.' }
    }
  }
  if (tempPassword.length > 0 && tempPassword.length < 12) {
    return {
      valid: false,
      error: { status: 400, message: 'Password must be at least 12 characters.' }
    }
  }
  if (tempPassword.length === 0 && role !== 'user') {
    return {
      valid: false,
      error: { status: 400, message: 'Admins and managers must have a personal password.' }
    }
  }

  return {
    valid: true,
    normalized: {
      email,
      name,
      role,
      temporary_password: tempPassword
    }
  }
}

export function validateUpdateUserInput(
  userId: unknown,
  raw: unknown
):
  | { valid: true; userId: string; normalized: UpdateUserInput }
  | { valid: false; error: UsersError } {
  if (typeof userId !== 'string' || !UUID_REGEX.test(userId.trim())) {
    return { valid: false, error: { status: 400, message: 'Invalid user ID.' } }
  }
  if (!raw || typeof raw !== 'object') {
    return { valid: false, error: { status: 400, message: 'Update payload is required.' } }
  }

  const obj = raw as Record<string, unknown>
  const normalized: UpdateUserInput = {}

  if (obj.name !== undefined) {
    if (typeof obj.name !== 'string' || !obj.name.trim()) {
      return { valid: false, error: { status: 400, message: 'Name cannot be empty.' } }
    }
    normalized.name = obj.name.trim()
  }

  if (obj.role !== undefined) {
    if (!VALID_ROLES.has(obj.role as UserRole)) {
      return {
        valid: false,
        error: { status: 400, message: 'Role must be admin, manager, or user.' }
      }
    }
    normalized.role = obj.role as UserRole
  }

  if (obj.is_active !== undefined) {
    if (typeof obj.is_active !== 'boolean') {
      return { valid: false, error: { status: 400, message: 'is_active must be a boolean.' } }
    }
    normalized.is_active = obj.is_active
  }

  if (
    normalized.name === undefined &&
    normalized.role === undefined &&
    normalized.is_active === undefined
  ) {
    return {
      valid: false,
      error: { status: 400, message: 'At least one field (name, role, or is_active) is required.' }
    }
  }

  return { valid: true, userId: userId.trim(), normalized }
}

function buildUsersHttpErrorMessage(
  action: string,
  method: string,
  path: string,
  status: number,
  serverError?: string
): string {
  const detail = serverError ? ` (${serverError})` : ''
  const msg = `${action} failed: ${method} ${path} -> HTTP ${status}${detail}`
  if (status >= 500) {
    logError('usersService', msg)
  } else {
    logWarn('usersService', msg)
  }
  if (serverError) {
    return `${action} failed: ${serverError}`
  }
  if (status === 404) {
    return `${action} failed: endpoint or user not found (HTTP 404).`
  }
  return `${action} failed (HTTP ${status}).`
}

async function fetchUsersApi<T>(
  path: string,
  method: 'GET' | 'POST' | 'PATCH' | 'PUT',
  action: string,
  body?: unknown
): Promise<UsersResult<T>> {
  const status = deps.getAuthStatus()
  if (!status.authenticated || !status.user) {
    return { ok: false, error: { status: 401, message: 'Not authenticated.' } }
  }
  if (!canManageUsers(status)) {
    return {
      ok: false,
      error: { status: 403, message: 'Forbidden: user management requires admin role.' }
    }
  }

  const url = `${status.serverUrl}${path}`
  const headers: Record<string, string> = {}
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json'
  }

  let res: Response
  try {
    res = await fetchWithAuthAndRefresh(
      url,
      {
        method,
        headers,
        ...(body !== undefined ? { body: JSON.stringify(body) } : {})
      },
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
    logError('usersService', `${action} failed: ${method} ${path} -> network error`, err)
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
    const msg = buildUsersHttpErrorMessage(action, method, path, res.status, serverError)
    return { ok: false, error: { status: res.status, message: msg } }
  }

  const data = (await res.json()) as T
  return { ok: true, data }
}

export async function listUsers(): Promise<UsersResult<TeamUser[]>> {
  const res = await fetchUsersApi<{ users: TeamUser[] }>('/api/users', 'GET', 'Load team users')
  if (!res.ok) return res
  return { ok: true, data: Array.isArray(res.data?.users) ? res.data.users : [] }
}

export async function createUser(input: CreateUserInput): Promise<UsersResult<TeamUser>> {
  const validation = validateCreateUserInput(input)
  if (!validation.valid) {
    return { ok: false, error: validation.error }
  }

  const res = await fetchUsersApi<{ user: TeamUser }>(
    '/api/users',
    'POST',
    'Create user',
    validation.normalized
  )
  if (!res.ok) return res
  return { ok: true, data: res.data.user }
}

export async function updateUser(
  userId: string,
  updates: UpdateUserInput
): Promise<UsersResult<TeamUser>> {
  const validation = validateUpdateUserInput(userId, updates)
  if (!validation.valid) {
    return { ok: false, error: validation.error }
  }

  const status = deps.getAuthStatus()
  if (status.user && validation.userId === status.user.id) {
    if (
      validation.normalized.role !== undefined &&
      validation.normalized.role !== status.user.role
    ) {
      return { ok: false, error: { status: 400, message: 'Admins cannot demote themselves' } }
    }
    if (validation.normalized.is_active === false) {
      return { ok: false, error: { status: 400, message: 'Admins cannot deactivate themselves' } }
    }
  }

  const res = await fetchUsersApi<{ user: TeamUser }>(
    `/api/users/${validation.userId}`,
    'PATCH',
    'Update user',
    validation.normalized
  )
  if (!res.ok) return res
  return { ok: true, data: res.data.user }
}

export async function resetUserPassword(
  userId: string,
  temporaryPassword?: string,
  useDefaultPassword?: boolean
): Promise<UsersResult<{ success: true }>> {
  if (typeof userId !== 'string' || !UUID_REGEX.test(userId.trim())) {
    return { ok: false, error: { status: 400, message: 'Invalid user ID.' } }
  }
  if (!useDefaultPassword && (typeof temporaryPassword !== 'string' || temporaryPassword.length < 12)) {
    return {
      ok: false,
      error: { status: 400, message: 'New password must be at least 12 characters.' }
    }
  }

  const body = useDefaultPassword
    ? { use_default_password: true }
    : { temporary_password: temporaryPassword }

  const res = await fetchUsersApi<{ success: boolean }>(
    `/api/users/${userId.trim()}/reset-password`,
    'POST',
    'Reset user password',
    body
  )
  if (!res.ok) return res
  return { ok: true, data: { success: true } }
}

export interface AdminUsersListQuery {
  search?: string
  role?: 'admin' | 'manager' | 'user'
  status?: 'active' | 'blocked'
  page?: number
  pageSize?: number
  sort?: string
  from?: string
  to?: string
  tz?: string
}

export interface AdminUserListItem {
  id: string
  email: string
  name: string
  role: 'admin' | 'manager' | 'user'
  is_active: boolean
  status: 'active' | 'blocked'
  uses_default_password: boolean
  tracking_status: 'running' | 'paused' | 'stopped'
  today_duration_ms: number
  total_duration_ms: number
  today_clicks: number
  total_clicks: number
  today_keys: number
  total_keys: number
  today_mouse_seconds: number
  created_at: string
  updated_at: string
}

export interface AdminUsersListResponse {
  items: AdminUserListItem[]
  total: number
  page: number
  pageSize: number
}

export async function listAdminUsers(
  query: AdminUsersListQuery = {}
): Promise<UsersResult<AdminUsersListResponse>> {
  const qs = new URLSearchParams()
  if (query.search && query.search.trim()) qs.set('search', query.search.trim())
  if (query.role) qs.set('role', query.role)
  if (query.status) qs.set('status', query.status)
  if (query.page !== undefined) qs.set('page', String(query.page))
  if (query.pageSize !== undefined) qs.set('pageSize', String(query.pageSize))
  if (query.sort) qs.set('sort', query.sort)
  if (query.from) qs.set('from', query.from)
  if (query.to) qs.set('to', query.to)
  if (query.tz) qs.set('tz', query.tz)

  const suffix = qs.toString() ? `?${qs.toString()}` : ''
  return fetchUsersApi<AdminUsersListResponse>(
    `/api/admins/users${suffix}`,
    'GET',
    'Load team users'
  )
}

export async function getDefaultPasswordStatus(): Promise<
  UsersResult<{ isSet: boolean; updatedAt: string | null }>
> {
  return fetchUsersApi<{ isSet: boolean; updatedAt: string | null }>(
    '/api/admin/default-password/status',
    'GET',
    'Load default password status'
  )
}

export async function setDefaultPassword(input: {
  currentPassword: string
  newPassword: string
  signOutUsers?: boolean
}): Promise<UsersResult<{ isSet: boolean; updatedAt: string | null }>> {
  if (!input?.currentPassword) {
    return { ok: false, error: { status: 400, message: 'Current password is required.' } }
  }
  if (!input?.newPassword || input.newPassword.length < 12) {
    return {
      ok: false,
      error: { status: 400, message: 'Default password must be at least 12 characters.' }
    }
  }
  return fetchUsersApi<{ isSet: boolean; updatedAt: string | null }>(
    '/api/admin/default-password',
    'PUT',
    'Update default password',
    {
      currentPassword: input.currentPassword,
      newPassword: input.newPassword,
      signOutUsers: Boolean(input.signOutUsers)
    }
  )
}
