// Main-process client for /api/activity/categories.
import { net } from 'electron'
import { forceRefreshAccessToken, getAccessToken, getAuthStatus, getServerUrl } from '../auth'

export type ActivityCategory = 'productive' | 'neutral' | 'unproductive'

export interface AppCategoryListItem {
  app_name: string
  normalized_app: string
  category: ActivityCategory | null
  rule_exists: boolean
  total_ms: number
  updated_at: string | null
}

export interface ListAppCategoriesResponse {
  items: AppCategoryListItem[]
}

export interface UpsertAppCategoryRequest {
  target_type?: 'app'
  target_value: string
  category: ActivityCategory
}

export interface UpsertAppCategoryResponse {
  rule: {
    id: string
    target_type: 'app'
    target_value: string
    category: ActivityCategory
    updated_at: string
  }
}

export interface UserActivityAppItem {
  app_name: string
  normalized_app: string
  category: ActivityCategory | null
  rule_exists: boolean
  total_ms: number
}

export interface UserActivitySummaryResponse {
  user_id: string
  from: string
  to: string
  timezone: string
  category_totals: {
    productive_ms: number
    neutral_ms: number
    unclassified_ms: number
    unproductive_ms: number
  }
  apps: UserActivityAppItem[]
}

export class ActivityCategoryApiError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
    this.name = 'ActivityCategoryApiError'
  }
}

export function assertActivityCategoryRole(
  auth: { authenticated: boolean; user?: { role?: string | null } | null },
  allowed: Array<'super_admin' | 'admin'> = ['super_admin', 'admin']
): void {
  if (
    !auth.authenticated ||
    !auth.user ||
    !allowed.includes(auth.user.role as 'super_admin' | 'admin')
  ) {
    throw new Error('Forbidden: insufficient permissions for activity categories')
  }
}

async function requestActivityApi<T>(
  method: 'GET' | 'PUT',
  path: string,
  body?: unknown
): Promise<T> {
  const auth = getAuthStatus()
  if (!auth.authenticated || !auth.user) {
    throw new Error('Authentication required')
  }
  const payload = body !== undefined ? JSON.stringify(body) : undefined
  const doRequest = (token: string): Promise<Response> =>
    net.fetch(`${getServerUrl()}${path}`, {
      method,
      headers: payload
        ? { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }
        : { Authorization: `Bearer ${token}` },
      body: payload,
      signal: AbortSignal.timeout(15_000)
    })

  let token = await getAccessToken()
  let res = await doRequest(token)
  if (res.status === 401) {
    const refreshed = await forceRefreshAccessToken()
    if (!refreshed) throw new Error('Session expired. Please sign in again.')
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
    throw new ActivityCategoryApiError(res.status, serverMsg || `Request failed (${res.status})`)
  }
  return parsed as T
}

export function listAppCategories(): Promise<ListAppCategoriesResponse> {
  return requestActivityApi<ListAppCategoriesResponse>('GET', '/api/activity/categories')
}

export function upsertAppCategory(
  req: UpsertAppCategoryRequest
): Promise<UpsertAppCategoryResponse> {
  return requestActivityApi<UpsertAppCategoryResponse>('PUT', '/api/activity/categories', {
    target_type: req.target_type ?? 'app',
    target_value: req.target_value,
    category: req.category
  })
}

export function getUserActivitySummary(input: {
  userId: string
  from?: string
  to?: string
}): Promise<UserActivitySummaryResponse> {
  const params = new URLSearchParams()
  if (input.from) params.set('from', input.from)
  if (input.to) params.set('to', input.to)
  const qs = params.toString()
  return requestActivityApi<UserActivitySummaryResponse>(
    'GET',
    `/api/activity/users/${encodeURIComponent(input.userId)}/summary${qs ? `?${qs}` : ''}`
  )
}
