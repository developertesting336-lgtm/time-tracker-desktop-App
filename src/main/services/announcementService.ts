// src/main/services/announcementService.ts
// Main-process HTTP client for Company Announcements (roles strictly: user, admin, super_admin).

import { net } from 'electron'
import { forceRefreshAccessToken, getAccessToken, getAuthStatus, getServerUrl } from '../auth'

export type AnnouncementUserRole = 'user' | 'admin' | 'super_admin'
export type AnnouncementCategory =
  | 'general'
  | 'policy'
  | 'event'
  | 'hr'
  | 'achievement'
  | 'maintenance'
export type AnnouncementAudienceType = 'everyone' | 'my_team' | 'selected'

export interface VisibleAnnouncementListItem {
  id: string
  title: string
  body: string
  category: AnnouncementCategory
  is_pinned: boolean
  is_important: boolean
  audience_type: AnnouncementAudienceType
  publish_at: string
  created_by: string | null
  creator_name: string
  is_read: boolean
}

export interface DashboardAnnouncementItem {
  id: string
  title: string
  category: AnnouncementCategory
  is_pinned: boolean
  is_important: boolean
  publish_at: string
  is_read: boolean
}

export interface ManageAnnouncementItem {
  id: string
  title: string
  category: AnnouncementCategory
  is_pinned: boolean
  is_important: boolean
  audience_type: AnnouncementAudienceType
  audience_label: string
  audience_size: number
  read_count: number
  status: 'scheduled' | 'published'
  publish_at: string
  created_by: string | null
  creator_name: string
  creator_role: AnnouncementUserRole | null
  created_at: string
  updated_at: string
}

export interface ManageAnnouncementDetail extends ManageAnnouncementItem {
  body: string
  selected_user_ids: string[]
}

export interface AnnouncementListQuery {
  page?: number
  pageSize?: number
  category?: AnnouncementCategory
  unreadOnly?: boolean
}

export interface AnnouncementManageQuery {
  page?: number
  pageSize?: number
  scope?: 'mine' | 'all'
}

export interface CreateAnnouncementInput {
  title: string
  body: string
  category: AnnouncementCategory
  is_pinned?: boolean
  is_important?: boolean
  audience_type: AnnouncementAudienceType
  selected_user_ids?: string[]
  publish_at?: string | null
}

export interface UpdateAnnouncementInput {
  title?: string
  body?: string
  category?: AnnouncementCategory
  is_pinned?: boolean
  is_important?: boolean
  audience_type?: AnnouncementAudienceType
  selected_user_ids?: string[]
  publish_at?: string | null
}

export class AnnouncementApiError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
    this.name = 'AnnouncementApiError'
  }
}

export function assertAnnouncementRole(allowed: readonly AnnouncementUserRole[]): void {
  const auth = getAuthStatus()
  if (
    !auth.authenticated ||
    !auth.user ||
    !allowed.includes(auth.user.role as AnnouncementUserRole)
  ) {
    throw new AnnouncementApiError(403, 'Forbidden: insufficient permissions for announcements')
  }
}

async function fetchAnnouncementApi<T>(
  path: string,
  options: { method?: 'GET' | 'POST' | 'PATCH' | 'DELETE'; body?: unknown } = {}
): Promise<T> {
  if (!net.isOnline()) {
    throw new AnnouncementApiError(0, 'Offline: announcements require an active internet connection')
  }

  const doRequest = async (token: string): Promise<Response> => {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 15_000)
    try {
      const headers: Record<string, string> = {
        Authorization: `Bearer ${token}`
      }
      if (options.body !== undefined) {
        headers['Content-Type'] = 'application/json'
      }
      return await net.fetch(`${getServerUrl()}/api${path}`, {
        method: options.method ?? 'GET',
        headers,
        body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
        signal: controller.signal
      })
    } finally {
      clearTimeout(timer)
    }
  }

  let token = await getAccessToken()
  let res = await doRequest(token)
  if (res.status === 401) {
    const refreshed = await forceRefreshAccessToken()
    if (refreshed) {
      token = await getAccessToken()
      res = await doRequest(token)
    }
  }

  const rawText = await res.text()
  let parsed: unknown = null
  if (rawText) {
    try {
      parsed = JSON.parse(rawText)
    } catch {
      parsed = null
    }
  }

  if (!res.ok) {
    const errObj =
      parsed && typeof parsed === 'object' ? (parsed as { error?: unknown }) : null
    const msg =
      typeof errObj?.error === 'string' && errObj.error.trim().length > 0
        ? errObj.error
        : `Announcements API error (${res.status})`
    throw new AnnouncementApiError(res.status, msg)
  }

  return (parsed ?? {}) as T
}

export async function listAnnouncements(query: AnnouncementListQuery = {}): Promise<{
  items: VisibleAnnouncementListItem[]
  total: number
  page: number
  pageSize: number
}> {
  const params = new URLSearchParams()
  if (query.page !== undefined) params.set('page', String(query.page))
  if (query.pageSize !== undefined) params.set('pageSize', String(query.pageSize))
  if (query.category) params.set('category', query.category)
  if (query.unreadOnly !== undefined) params.set('unreadOnly', query.unreadOnly ? 'true' : 'false')
  const qs = params.toString()
  return fetchAnnouncementApi(`/announcements${qs ? `?${qs}` : ''}`)
}

export async function getAnnouncementById(
  announcementId: string
): Promise<{ announcement: VisibleAnnouncementListItem }> {
  return fetchAnnouncementApi(`/announcements/${encodeURIComponent(announcementId)}`)
}

export async function getAnnouncementUnreadCount(): Promise<{ unread_count: number }> {
  return fetchAnnouncementApi('/announcements/unread-count')
}

export async function getAnnouncementDashboard(): Promise<{
  pinned: DashboardAnnouncementItem[]
  unread: DashboardAnnouncementItem[]
}> {
  return fetchAnnouncementApi('/announcements/dashboard')
}

export async function markAnnouncementRead(announcementId: string): Promise<{ read: true }> {
  return fetchAnnouncementApi(`/announcements/${encodeURIComponent(announcementId)}/read`, {
    method: 'POST'
  })
}

export async function markAllAnnouncementsRead(): Promise<{ marked_count: number }> {
  return fetchAnnouncementApi('/announcements/read-all', { method: 'POST' })
}

export async function listManagedAnnouncements(query: AnnouncementManageQuery = {}): Promise<{
  items: ManageAnnouncementItem[]
  total: number
  page: number
  pageSize: number
}> {
  const params = new URLSearchParams()
  if (query.page !== undefined) params.set('page', String(query.page))
  if (query.pageSize !== undefined) params.set('pageSize', String(query.pageSize))
  if (query.scope) params.set('scope', query.scope)
  const qs = params.toString()
  return fetchAnnouncementApi(`/announcements/manage${qs ? `?${qs}` : ''}`)
}

export async function getManagedAnnouncementById(
  announcementId: string
): Promise<{ announcement: ManageAnnouncementDetail }> {
  return fetchAnnouncementApi(`/announcements/manage/${encodeURIComponent(announcementId)}`)
}

export async function previewAnnouncementAudience(input: {
  audience_type: AnnouncementAudienceType
  selected_user_ids?: string[]
}): Promise<{ audience_size: number }> {
  return fetchAnnouncementApi('/announcements/preview', {
    method: 'POST',
    body: input
  })
}

export async function createAnnouncement(
  input: CreateAnnouncementInput
): Promise<{ announcement: ManageAnnouncementDetail }> {
  return fetchAnnouncementApi('/announcements', {
    method: 'POST',
    body: input
  })
}

export async function updateAnnouncement(
  announcementId: string,
  input: UpdateAnnouncementInput
): Promise<{ announcement: ManageAnnouncementDetail }> {
  return fetchAnnouncementApi(`/announcements/${encodeURIComponent(announcementId)}`, {
    method: 'PATCH',
    body: input
  })
}

export async function deleteAnnouncement(announcementId: string): Promise<{ deleted: true }> {
  return fetchAnnouncementApi(`/announcements/${encodeURIComponent(announcementId)}`, {
    method: 'DELETE'
  })
}
