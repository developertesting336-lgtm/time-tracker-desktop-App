// src/main/services/notificationService.ts
// Main-process HTTP client for Notifications (roles strictly: user, admin, super_admin).

import { net } from 'electron'
import { forceRefreshAccessToken, getAccessToken, getAuthStatus, getServerUrl } from '../auth'

export type NotificationUserRole = 'user' | 'admin' | 'super_admin'
export type NotificationLink = 'leave' | 'holidays' | 'notifications' | 'announcements' | 'meetings'
export type NotificationAudience = 'all' | 'my_team' | 'users'
export type NotificationSendType = 'general' | 'meeting' | 'announcement'

export interface NotificationItem {
  id: string
  user_id: string
  type: string
  title: string
  message: string
  link: NotificationLink | null
  sender_id: string | null
  sender_name: string | null
  created_at: string
  read_at: string | null
}

export interface NotificationListQuery {
  limit?: number
  cursor?: string
  unread_only?: boolean
  search?: string
}

export interface NotificationListResponse {
  items: NotificationItem[]
  next_cursor: string | null
}

export interface SendNotificationInput {
  title: string
  message: string
  link?: NotificationLink | null
  audience: NotificationAudience
  type?: NotificationSendType
  user_ids?: string[]
}

export interface SendNotificationPreviewResponse {
  recipient_count: number
  excluded_count: number
}

export interface SendNotificationResponse {
  sent_count: number
  excluded_count: number
}

export interface NotificationRecipientItem {
  id: string
  name: string
  role: NotificationUserRole
}

export interface NotificationRecipientsQuery {
  search?: string
  limit?: number
  cursor?: string
}

export interface NotificationRecipientsResponse {
  items: NotificationRecipientItem[]
  next_cursor: string | null
}

export class NotificationApiError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.name = 'NotificationApiError'
    this.status = status
  }
}

export function assertNotificationRole(allowed: readonly NotificationUserRole[]): void {
  const auth = getAuthStatus()
  if (
    !auth.authenticated ||
    !auth.user ||
    !allowed.includes(auth.user.role as NotificationUserRole)
  ) {
    throw new NotificationApiError(403, 'Forbidden: insufficient permissions for notifications')
  }
}

async function fetchNotificationApi<T>(
  method: 'GET' | 'POST',
  path: string,
  body?: unknown
): Promise<T> {
  const auth = getAuthStatus()
  if (!auth.authenticated || !auth.user) {
    throw new NotificationApiError(401, 'Authentication required')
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
      throw new NotificationApiError(
        503,
        'Unable to reach server. Notifications require an internet connection.'
      )
    }
  }

  let token = await getAccessToken()
  let res = await doRequest(token)
  if (res.status === 401) {
    const refreshed = await forceRefreshAccessToken()
    if (!refreshed) {
      throw new NotificationApiError(401, 'Session expired. Please sign in again.')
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
    throw new NotificationApiError(res.status, serverMsg || `Request failed (${res.status})`)
  }

  return parsed as T
}

export async function listNotifications(
  query: NotificationListQuery = {}
): Promise<NotificationListResponse> {
  const qs = new URLSearchParams()
  if (typeof query.limit === 'number') qs.set('limit', String(query.limit))
  if (query.cursor) qs.set('cursor', query.cursor)
  if (query.unread_only === true) qs.set('unread_only', 'true')
  if (query.search && query.search.trim().length > 0) qs.set('search', query.search.trim())
  const suffix = qs.toString() ? `?${qs.toString()}` : ''
  return fetchNotificationApi<NotificationListResponse>('GET', `/api/notifications${suffix}`)
}

export async function getNotificationUnreadCount(): Promise<{ unread_count: number }> {
  return fetchNotificationApi<{ unread_count: number }>('GET', '/api/notifications/unread-count')
}

export async function markNotificationRead(
  notificationId: string
): Promise<{ notification: NotificationItem; unread_count: number }> {
  return fetchNotificationApi<{ notification: NotificationItem; unread_count: number }>(
    'POST',
    `/api/notifications/${encodeURIComponent(notificationId)}/read`
  )
}

export async function markAllNotificationsRead(): Promise<{
  updated_count: number
  unread_count: number
}> {
  return fetchNotificationApi<{ updated_count: number; unread_count: number }>(
    'POST',
    '/api/notifications/read-all'
  )
}

export async function previewSendNotification(
  input: SendNotificationInput
): Promise<SendNotificationPreviewResponse> {
  return fetchNotificationApi<SendNotificationPreviewResponse>(
    'POST',
    '/api/notifications/send/preview',
    input
  )
}

export async function sendNotification(
  input: SendNotificationInput
): Promise<SendNotificationResponse> {
  return fetchNotificationApi<SendNotificationResponse>('POST', '/api/notifications/send', input)
}

export async function listNotificationRecipients(
  query: NotificationRecipientsQuery = {}
): Promise<NotificationRecipientsResponse> {
  const qs = new URLSearchParams()
  if (query.search) qs.set('search', query.search)
  if (typeof query.limit === 'number') qs.set('limit', String(query.limit))
  if (query.cursor) qs.set('cursor', query.cursor)
  const suffix = qs.toString() ? `?${qs.toString()}` : ''
  return fetchNotificationApi<NotificationRecipientsResponse>(
    'GET',
    `/api/notifications/recipients${suffix}`
  )
}
