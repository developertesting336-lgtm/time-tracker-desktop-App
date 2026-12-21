// src/main/services/announcementIpc.ts
// IPC handler registration and role/input validation for Company Announcements.

import type { IpcMainInvokeEvent } from 'electron'
import {
  type AnnouncementAudienceType,
  type AnnouncementCategory,
  type AnnouncementListQuery,
  type AnnouncementManageQuery,
  type AnnouncementUserRole,
  type CreateAnnouncementInput,
  type UpdateAnnouncementInput,
  assertAnnouncementRole,
  createAnnouncement,
  deleteAnnouncement,
  getAnnouncementById,
  getAnnouncementDashboard,
  getAnnouncementUnreadCount,
  getManagedAnnouncementById,
  listAnnouncements,
  listManagedAnnouncements,
  markAllAnnouncementsRead,
  markAnnouncementRead,
  previewAnnouncementAudience,
  updateAnnouncement
} from './announcementService'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const ALLOWED_CATEGORIES: readonly AnnouncementCategory[] = [
  'general',
  'policy',
  'event',
  'hr',
  'achievement',
  'maintenance'
]
const ALLOWED_AUDIENCES: readonly AnnouncementAudienceType[] = ['everyone', 'my_team', 'selected']
const ALLOWED_SCOPES = ['mine', 'all'] as const

const ALL_ANNOUNCEMENT_ROLES: readonly AnnouncementUserRole[] = ['super_admin', 'admin', 'user']
const ADMIN_ANNOUNCEMENT_ROLES: readonly AnnouncementUserRole[] = ['super_admin', 'admin']

export const ANNOUNCEMENTS_CHANNEL_ROLES = {
  'announcements:list': ALL_ANNOUNCEMENT_ROLES,
  'announcements:get': ALL_ANNOUNCEMENT_ROLES,
  'announcements:unreadCount': ALL_ANNOUNCEMENT_ROLES,
  'announcements:dashboard': ALL_ANNOUNCEMENT_ROLES,
  'announcements:markRead': ALL_ANNOUNCEMENT_ROLES,
  'announcements:markAllRead': ALL_ANNOUNCEMENT_ROLES,
  'announcements:manageList': ADMIN_ANNOUNCEMENT_ROLES,
  'announcements:manageGet': ADMIN_ANNOUNCEMENT_ROLES,
  'announcements:preview': ADMIN_ANNOUNCEMENT_ROLES,
  'announcements:create': ADMIN_ANNOUNCEMENT_ROLES,
  'announcements:update': ADMIN_ANNOUNCEMENT_ROLES,
  'announcements:delete': ADMIN_ANNOUNCEMENT_ROLES
} as const satisfies Record<string, readonly AnnouncementUserRole[]>

export type AnnouncementIpcChannel = keyof typeof ANNOUNCEMENTS_CHANNEL_ROLES

function assertUuid(value: unknown, label: string): string {
  if (typeof value !== 'string' || !UUID_RE.test(value.trim())) {
    throw new Error(`Invalid ${label}: expected UUID`)
  }
  return value.trim()
}

function assertPage(value: unknown): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) {
    throw new Error('Invalid page: expected integer >= 1')
  }
  return value
}

function assertPageSize(value: unknown): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 50) {
    throw new Error('Invalid pageSize: expected integer 1..50')
  }
  return value
}

function assertCategory(value: unknown): AnnouncementCategory {
  if (typeof value !== 'string' || !ALLOWED_CATEGORIES.includes(value as AnnouncementCategory)) {
    throw new Error('Invalid category')
  }
  return value as AnnouncementCategory
}

function assertAudience(value: unknown): AnnouncementAudienceType {
  if (typeof value !== 'string' || !ALLOWED_AUDIENCES.includes(value as AnnouncementAudienceType)) {
    throw new Error('Invalid audience_type: must be everyone, my_team, or selected')
  }
  return value as AnnouncementAudienceType
}

function assertSelectedUserIds(value: unknown): string[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > 500) {
    throw new Error('Invalid selected_user_ids: expected 1..500 UUIDs')
  }
  return value.map((id) => assertUuid(id, 'user_id'))
}

function assertPublishAt(value: unknown): string | null {
  if (value === null) return null
  if (typeof value !== 'string' || Number.isNaN(Date.parse(value))) {
    throw new Error('Invalid publish_at: expected ISO timestamp or null')
  }
  return value
}

function validateListQuery(input: unknown): AnnouncementListQuery {
  if (input === undefined) return {}
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new Error('Invalid query object')
  }
  const raw = input as Record<string, unknown>
  const out: AnnouncementListQuery = {}
  if (raw.page !== undefined) out.page = assertPage(raw.page)
  if (raw.pageSize !== undefined) out.pageSize = assertPageSize(raw.pageSize)
  if (raw.category !== undefined) out.category = assertCategory(raw.category)
  if (raw.unreadOnly !== undefined) {
    if (typeof raw.unreadOnly !== 'boolean') throw new Error('Invalid unreadOnly: expected boolean')
    out.unreadOnly = raw.unreadOnly
  }
  return out
}

function validateManageQuery(input: unknown): AnnouncementManageQuery {
  if (input === undefined) return {}
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new Error('Invalid query object')
  }
  const raw = input as Record<string, unknown>
  const out: AnnouncementManageQuery = {}
  if (raw.page !== undefined) out.page = assertPage(raw.page)
  if (raw.pageSize !== undefined) out.pageSize = assertPageSize(raw.pageSize)
  if (raw.scope !== undefined) {
    if (typeof raw.scope !== 'string' || !ALLOWED_SCOPES.includes(raw.scope as 'mine' | 'all')) {
      throw new Error('Invalid scope: expected mine or all')
    }
    out.scope = raw.scope as 'mine' | 'all'
  }
  return out
}

function validatePreviewPayload(input: unknown): {
  audience_type: AnnouncementAudienceType
  selected_user_ids?: string[]
} {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new Error('Preview payload is required')
  }
  const raw = input as Record<string, unknown>
  const audience_type = assertAudience(raw.audience_type)
  const selected_user_ids =
    audience_type === 'selected' ? assertSelectedUserIds(raw.selected_user_ids) : undefined
  return {
    audience_type,
    ...(selected_user_ids !== undefined ? { selected_user_ids } : {})
  }
}

function validateCreatePayload(input: unknown): CreateAnnouncementInput {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new Error('Announcement payload is required')
  }
  const raw = input as Record<string, unknown>
  if (typeof raw.title !== 'string' || raw.title.trim().length === 0 || raw.title.trim().length > 150) {
    throw new Error('Invalid title: expected 1..150 characters')
  }
  if (typeof raw.body !== 'string' || raw.body.trim().length === 0 || raw.body.trim().length > 5000) {
    throw new Error('Invalid body: expected 1..5000 characters')
  }
  const category = assertCategory(raw.category)
  const audience_type = assertAudience(raw.audience_type)
  const is_pinned = raw.is_pinned !== undefined ? Boolean(raw.is_pinned) : false
  const is_important = raw.is_important !== undefined ? Boolean(raw.is_important) : false
  const selected_user_ids =
    audience_type === 'selected' ? assertSelectedUserIds(raw.selected_user_ids) : undefined
  const publish_at = raw.publish_at !== undefined ? assertPublishAt(raw.publish_at) : undefined

  return {
    title: raw.title.trim(),
    body: raw.body.trim(),
    category,
    is_pinned,
    is_important,
    audience_type,
    ...(selected_user_ids !== undefined ? { selected_user_ids } : {}),
    ...(publish_at !== undefined ? { publish_at } : {})
  }
}

function validateUpdatePayload(input: unknown): UpdateAnnouncementInput {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new Error('Announcement update payload is required')
  }
  const raw = input as Record<string, unknown>
  const out: UpdateAnnouncementInput = {}
  if (raw.title !== undefined) {
    if (typeof raw.title !== 'string' || raw.title.trim().length === 0 || raw.title.trim().length > 150) {
      throw new Error('Invalid title: expected 1..150 characters')
    }
    out.title = raw.title.trim()
  }
  if (raw.body !== undefined) {
    if (typeof raw.body !== 'string' || raw.body.trim().length === 0 || raw.body.trim().length > 5000) {
      throw new Error('Invalid body: expected 1..5000 characters')
    }
    out.body = raw.body.trim()
  }
  if (raw.category !== undefined) out.category = assertCategory(raw.category)
  if (raw.is_pinned !== undefined) out.is_pinned = Boolean(raw.is_pinned)
  if (raw.is_important !== undefined) out.is_important = Boolean(raw.is_important)
  if (raw.audience_type !== undefined) {
    out.audience_type = assertAudience(raw.audience_type)
    if (out.audience_type === 'selected') {
      out.selected_user_ids = assertSelectedUserIds(raw.selected_user_ids)
    }
  } else if (raw.selected_user_ids !== undefined) {
    out.selected_user_ids = assertSelectedUserIds(raw.selected_user_ids)
  }
  if (raw.publish_at !== undefined) {
    out.publish_at = assertPublishAt(raw.publish_at)
  }
  return out
}

type HandleIpcFn = <TArgs extends unknown[], TResult>(
  channel: string,
  handler: (event: IpcMainInvokeEvent, ...args: TArgs) => Promise<TResult> | TResult
) => void

export function registerAnnouncementIpcHandlers(handleIpc: HandleIpcFn): void {
  handleIpc('announcements:list', async (_event, query?: unknown) => {
    assertAnnouncementRole(ANNOUNCEMENTS_CHANNEL_ROLES['announcements:list'])
    return listAnnouncements(validateListQuery(query))
  })

  handleIpc('announcements:get', async (_event, announcementId: unknown) => {
    assertAnnouncementRole(ANNOUNCEMENTS_CHANNEL_ROLES['announcements:get'])
    return getAnnouncementById(assertUuid(announcementId, 'announcement ID'))
  })

  handleIpc('announcements:unreadCount', async () => {
    assertAnnouncementRole(ANNOUNCEMENTS_CHANNEL_ROLES['announcements:unreadCount'])
    return getAnnouncementUnreadCount()
  })

  handleIpc('announcements:dashboard', async () => {
    assertAnnouncementRole(ANNOUNCEMENTS_CHANNEL_ROLES['announcements:dashboard'])
    return getAnnouncementDashboard()
  })

  handleIpc('announcements:markRead', async (_event, announcementId: unknown) => {
    assertAnnouncementRole(ANNOUNCEMENTS_CHANNEL_ROLES['announcements:markRead'])
    return markAnnouncementRead(assertUuid(announcementId, 'announcement ID'))
  })

  handleIpc('announcements:markAllRead', async () => {
    assertAnnouncementRole(ANNOUNCEMENTS_CHANNEL_ROLES['announcements:markAllRead'])
    return markAllAnnouncementsRead()
  })

  handleIpc('announcements:manageList', async (_event, query?: unknown) => {
    assertAnnouncementRole(ANNOUNCEMENTS_CHANNEL_ROLES['announcements:manageList'])
    return listManagedAnnouncements(validateManageQuery(query))
  })

  handleIpc('announcements:manageGet', async (_event, announcementId: unknown) => {
    assertAnnouncementRole(ANNOUNCEMENTS_CHANNEL_ROLES['announcements:manageGet'])
    return getManagedAnnouncementById(assertUuid(announcementId, 'announcement ID'))
  })

  handleIpc('announcements:preview', async (_event, input: unknown) => {
    assertAnnouncementRole(ANNOUNCEMENTS_CHANNEL_ROLES['announcements:preview'])
    return previewAnnouncementAudience(validatePreviewPayload(input))
  })

  handleIpc('announcements:create', async (_event, input: unknown) => {
    assertAnnouncementRole(ANNOUNCEMENTS_CHANNEL_ROLES['announcements:create'])
    return createAnnouncement(validateCreatePayload(input))
  })

  handleIpc('announcements:update', async (_event, announcementId: unknown, input: unknown) => {
    assertAnnouncementRole(ANNOUNCEMENTS_CHANNEL_ROLES['announcements:update'])
    return updateAnnouncement(
      assertUuid(announcementId, 'announcement ID'),
      validateUpdatePayload(input)
    )
  })

  handleIpc('announcements:delete', async (_event, announcementId: unknown) => {
    assertAnnouncementRole(ANNOUNCEMENTS_CHANNEL_ROLES['announcements:delete'])
    return deleteAnnouncement(assertUuid(announcementId, 'announcement ID'))
  })
}
