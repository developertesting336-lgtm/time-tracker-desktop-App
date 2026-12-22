// src/main/services/notificationIpc.ts
// IPC handler registration and role/input validation for Notifications.

import type { IpcMainInvokeEvent } from 'electron'
import {
  type NotificationAudience,
  type NotificationLink,
  type NotificationSendType,
  type NotificationUserRole,
  type SendNotificationInput,
  assertNotificationRole,
  getNotificationUnreadCount,
  listNotificationRecipients,
  listNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  previewSendNotification,
  sendNotification
} from './notificationService'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const ALLOWED_LINKS: readonly NotificationLink[] = [
  'leave',
  'holidays',
  'notifications',
  'announcements',
  'meetings'
]
const ALLOWED_AUDIENCES: readonly NotificationAudience[] = ['all', 'my_team', 'users']
const ALLOWED_SEND_TYPES: readonly NotificationSendType[] = ['general', 'meeting', 'announcement']

const ALL_NOTIFICATION_ROLES: readonly NotificationUserRole[] = ['super_admin', 'admin', 'user']
const ADMIN_NOTIFICATION_ROLES: readonly NotificationUserRole[] = ['super_admin', 'admin']

export const NOTIFICATIONS_CHANNEL_ROLES = {
  'notifications:list': ALL_NOTIFICATION_ROLES,
  'notifications:unreadCount': ALL_NOTIFICATION_ROLES,
  'notifications:markRead': ALL_NOTIFICATION_ROLES,
  'notifications:markAllRead': ALL_NOTIFICATION_ROLES,
  'notifications:send': ADMIN_NOTIFICATION_ROLES,
  'notifications:sendPreview': ADMIN_NOTIFICATION_ROLES,
  'notifications:recipients': ADMIN_NOTIFICATION_ROLES
} as const satisfies Record<string, readonly NotificationUserRole[]>

export type NotificationIpcChannel = keyof typeof NOTIFICATIONS_CHANNEL_ROLES

function assertUuid(value: unknown, label: string): string {
  if (typeof value !== 'string' || !UUID_RE.test(value.trim())) {
    throw new Error(`Invalid ${label}: expected UUID`)
  }
  return value.trim()
}

function validateSendPayload(input: unknown): SendNotificationInput {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new Error('Notification payload is required')
  }
  const raw = input as Record<string, unknown>

  if (typeof raw.title !== 'string' || raw.title.trim().length === 0 || raw.title.trim().length > 100) {
    throw new Error('Invalid title: expected 1..100 characters')
  }
  if (
    typeof raw.message !== 'string' ||
    raw.message.trim().length === 0 ||
    raw.message.trim().length > 500
  ) {
    throw new Error('Invalid message: expected 1..500 characters')
  }
  let link: NotificationLink | null | undefined = undefined
  if (raw.link !== undefined && raw.link !== null) {
    if (typeof raw.link !== 'string' || !ALLOWED_LINKS.includes(raw.link as NotificationLink)) {
      throw new Error('Invalid link: must be one of leave, holidays, notifications, announcements, meetings')
    }
    link = raw.link as NotificationLink
  } else if (raw.link === null) {
    link = null
  }

  if (
    typeof raw.audience !== 'string' ||
    !ALLOWED_AUDIENCES.includes(raw.audience as NotificationAudience)
  ) {
    throw new Error('Invalid audience: must be all, my_team, or users')
  }
  const audience = raw.audience as NotificationAudience

  let type: NotificationSendType | undefined
  if (raw.type !== undefined) {
    if (typeof raw.type !== 'string' || !ALLOWED_SEND_TYPES.includes(raw.type as NotificationSendType)) {
      throw new Error('Invalid type: must be general, meeting, or announcement')
    }
    type = raw.type as NotificationSendType
  }

  let userIds: string[] | undefined
  if (audience === 'users') {
    if (!Array.isArray(raw.user_ids) || raw.user_ids.length === 0 || raw.user_ids.length > 200) {
      throw new Error('Invalid user_ids: expected 1..200 UUIDs')
    }
    userIds = raw.user_ids.map((id) => assertUuid(id, 'user_id'))
  }

  return {
    title: raw.title.trim(),
    message: raw.message.trim(),
    ...(link !== undefined ? { link } : {}),
    audience,
    ...(type !== undefined ? { type } : {}),
    ...(userIds !== undefined ? { user_ids: userIds } : {})
  }
}

type HandleIpcFn = <TArgs extends unknown[], TResult>(
  channel: string,
  handler: (event: IpcMainInvokeEvent, ...args: TArgs) => Promise<TResult> | TResult
) => void

export function registerNotificationIpcHandlers(handleIpc: HandleIpcFn): void {
  handleIpc('notifications:list', async (_event, query?: unknown) => {
    assertNotificationRole(NOTIFICATIONS_CHANNEL_ROLES['notifications:list'])
    if (query !== undefined && (typeof query !== 'object' || query === null || Array.isArray(query))) {
      throw new Error('Invalid notifications query')
    }
    const q = (query ?? {}) as Record<string, unknown>
    let limit: number | undefined
    if (q.limit !== undefined) {
      if (typeof q.limit !== 'number' || !Number.isInteger(q.limit) || q.limit < 1 || q.limit > 50) {
        throw new Error('Invalid limit: expected integer between 1 and 50')
      }
      limit = q.limit
    }
    let cursor: string | undefined
    if (q.cursor !== undefined) {
      if (typeof q.cursor !== 'string' || q.cursor.trim().length === 0 || q.cursor.length > 300) {
        throw new Error('Invalid cursor')
      }
      cursor = q.cursor.trim()
    }
    if (q.unread_only !== undefined && typeof q.unread_only !== 'boolean') {
      throw new Error('Invalid unread_only: expected boolean')
    }
    let search: string | undefined
    if (q.search !== undefined) {
      if (typeof q.search !== 'string' || q.search.trim().length > 100) {
        throw new Error('Invalid search: max 100 characters')
      }
      const trimmed = q.search.trim()
      if (trimmed.length > 0) search = trimmed
    }
    return listNotifications({
      limit,
      cursor,
      unread_only: q.unread_only as boolean | undefined,
      search
    })
  })

  handleIpc('notifications:unreadCount', async () => {
    assertNotificationRole(NOTIFICATIONS_CHANNEL_ROLES['notifications:unreadCount'])
    return getNotificationUnreadCount()
  })

  handleIpc('notifications:markRead', async (_event, notificationId: unknown) => {
    assertNotificationRole(NOTIFICATIONS_CHANNEL_ROLES['notifications:markRead'])
    const cleanId = assertUuid(notificationId, 'notification ID')
    return markNotificationRead(cleanId)
  })

  handleIpc('notifications:markAllRead', async () => {
    assertNotificationRole(NOTIFICATIONS_CHANNEL_ROLES['notifications:markAllRead'])
    return markAllNotificationsRead()
  })

  handleIpc('notifications:sendPreview', async (_event, input: unknown) => {
    assertNotificationRole(NOTIFICATIONS_CHANNEL_ROLES['notifications:sendPreview'])
    const payload = validateSendPayload(input)
    return previewSendNotification(payload)
  })

  handleIpc('notifications:send', async (_event, input: unknown) => {
    assertNotificationRole(NOTIFICATIONS_CHANNEL_ROLES['notifications:send'])
    const payload = validateSendPayload(input)
    return sendNotification(payload)
  })

  handleIpc('notifications:recipients', async (_event, query?: unknown) => {
    assertNotificationRole(NOTIFICATIONS_CHANNEL_ROLES['notifications:recipients'])
    if (query !== undefined && (typeof query !== 'object' || query === null || Array.isArray(query))) {
      throw new Error('Invalid recipients query')
    }
    const q = (query ?? {}) as Record<string, unknown>
    let search: string | undefined
    if (q.search !== undefined) {
      if (typeof q.search !== 'string' || q.search.trim().length > 100) {
        throw new Error('Invalid search: max 100 characters')
      }
      search = q.search.trim()
    }
    let limit: number | undefined
    if (q.limit !== undefined) {
      if (typeof q.limit !== 'number' || !Number.isInteger(q.limit) || q.limit < 1 || q.limit > 50) {
        throw new Error('Invalid limit: expected integer between 1 and 50')
      }
      limit = q.limit
    }
    let cursor: string | undefined
    if (q.cursor !== undefined) {
      if (typeof q.cursor !== 'string' || q.cursor.trim().length === 0 || q.cursor.length > 300) {
        throw new Error('Invalid cursor')
      }
      cursor = q.cursor.trim()
    }
    return listNotificationRecipients({ search, limit, cursor })
  })
}
