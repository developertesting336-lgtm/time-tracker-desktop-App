// src/main/services/announcementIpc.ts
// IPC handler registration and role/input validation for slimmed Company Announcements.

import type { IpcMainInvokeEvent } from 'electron'
import { getAuthStatus } from '../auth'
import {
  type AnnouncementAttachmentUploadInput,
  type AnnouncementAudienceType,
  type AnnouncementListQuery,
  type AnnouncementManageQuery,
  type AnnouncementUserRole,
  type CreateAnnouncementInput,
  type UpdateAnnouncementInput,
  assertAnnouncementRole,
  createAnnouncement,
  deleteAnnouncement,
  getAnnouncementAttachmentUrl,
  getAnnouncementById,
  getAnnouncementDashboard,
  getAnnouncementUnreadCount,
  getManagedAnnouncementById,
  listAnnouncements,
  listManagedAnnouncements,
  markAllAnnouncementsRead,
  markAnnouncementRead,
  updateAnnouncement
} from './announcementService'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const ALLOWED_SCOPES = ['mine', 'all'] as const
const ALLOWED_AUDIENCES: readonly AnnouncementAudienceType[] = ['all', 'my_team', 'users']
const MAX_ATTACHMENTS = 3
const MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024
const ALLOWED_EXTENSIONS = ['.pdf', '.docx', '.xlsx', '.png', '.jpg', '.jpeg'] as const

const ALL_ANNOUNCEMENT_ROLES: readonly AnnouncementUserRole[] = ['super_admin', 'admin', 'user']
const ADMIN_ANNOUNCEMENT_ROLES: readonly AnnouncementUserRole[] = ['super_admin', 'admin']

export const ANNOUNCEMENTS_CHANNEL_ROLES = {
  'announcements:list': ALL_ANNOUNCEMENT_ROLES,
  'announcements:get': ALL_ANNOUNCEMENT_ROLES,
  'announcements:unreadCount': ALL_ANNOUNCEMENT_ROLES,
  'announcements:dashboard': ALL_ANNOUNCEMENT_ROLES,
  'announcements:markRead': ALL_ANNOUNCEMENT_ROLES,
  'announcements:markAllRead': ALL_ANNOUNCEMENT_ROLES,
  'announcements:attachmentUrl': ALL_ANNOUNCEMENT_ROLES,
  'announcements:manageList': ADMIN_ANNOUNCEMENT_ROLES,
  'announcements:manageGet': ADMIN_ANNOUNCEMENT_ROLES,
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

function assertAudience(value: unknown): AnnouncementAudienceType {
  if (typeof value !== 'string' || !ALLOWED_AUDIENCES.includes(value as AnnouncementAudienceType)) {
    throw new Error('Invalid audience_type: must be all, my_team, or users')
  }
  return value as AnnouncementAudienceType
}

function assertSelectedUserIds(value: unknown): string[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > 500) {
    throw new Error('Invalid selected_user_ids: expected 1..500 UUIDs')
  }
  return value.map((id) => assertUuid(id, 'user_id'))
}

function hasAllowedMagicBytes(ext: string, bytes: Uint8Array): boolean {
  if (ext === '.pdf') {
    return (
      bytes.length >= 5 &&
      bytes[0] === 0x25 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x44 &&
      bytes[3] === 0x46 &&
      bytes[4] === 0x2d
    )
  }
  if (ext === '.png') {
    return (
      bytes.length >= 8 &&
      bytes[0] === 0x89 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x4e &&
      bytes[3] === 0x47 &&
      bytes[4] === 0x0d &&
      bytes[5] === 0x0a &&
      bytes[6] === 0x1a &&
      bytes[7] === 0x0a
    )
  }
  if (ext === '.jpg' || ext === '.jpeg') {
    return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
  }
  if (ext === '.docx' || ext === '.xlsx') {
    return (
      bytes.length >= 4 &&
      bytes[0] === 0x50 &&
      bytes[1] === 0x4b &&
      bytes[2] === 0x03 &&
      bytes[3] === 0x04
    )
  }
  return false
}

function validateFiles(rawFiles: unknown): AnnouncementAttachmentUploadInput[] | undefined {
  if (rawFiles === undefined) return undefined
  if (!Array.isArray(rawFiles)) {
    throw new Error('Invalid files: expected array')
  }
  if (rawFiles.length > MAX_ATTACHMENTS) {
    throw new Error(`Maximum ${MAX_ATTACHMENTS} attachments allowed`)
  }
  const validated: AnnouncementAttachmentUploadInput[] = []
  for (const item of rawFiles) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new Error('Invalid attachment item')
    }
    const obj = item as Record<string, unknown>
    if (typeof obj.name !== 'string' || obj.name.trim().length === 0) {
      throw new Error('Attachment name is required')
    }
    const cleanName = obj.name.trim()
    const lower = cleanName.toLowerCase()
    const matchedExt = ALLOWED_EXTENSIONS.find((ext) => lower.endsWith(ext))
    if (!matchedExt) {
      throw new Error('Unsupported file type. Allowed formats: PDF, DOCX, XLSX, PNG, JPG')
    }
    let bytes: Uint8Array
    if (obj.data instanceof Uint8Array) {
      bytes = obj.data
    } else if (ArrayBuffer.isView(obj.data)) {
      bytes = new Uint8Array(obj.data.buffer, obj.data.byteOffset, obj.data.byteLength)
    } else if (obj.data instanceof ArrayBuffer) {
      bytes = new Uint8Array(obj.data)
    } else {
      throw new Error('Invalid attachment data')
    }
    if (bytes.byteLength === 0) {
      throw new Error('Attachment file cannot be empty')
    }
    if (bytes.byteLength > MAX_ATTACHMENT_BYTES) {
      throw new Error('Attachment exceeds maximum size of 5 MB')
    }
    if (!hasAllowedMagicBytes(matchedExt, bytes)) {
      throw new Error('Attachment file content does not match allowed format')
    }
    validated.push({ name: cleanName, data: bytes })
  }
  return validated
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
  if (raw.unreadOnly !== undefined) {
    if (typeof raw.unreadOnly !== 'boolean') throw new Error('Invalid unreadOnly: expected boolean')
    out.unreadOnly = raw.unreadOnly
  }
  if (raw.search !== undefined) {
    if (typeof raw.search !== 'string' || raw.search.trim().length > 100) {
      throw new Error('Invalid search: max 100 characters')
    }
    const trimmed = raw.search.trim()
    if (trimmed.length > 0) out.search = trimmed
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
  const audience_type =
    raw.audience_type !== undefined ? assertAudience(raw.audience_type) : 'all'
  const role = getAuthStatus().user?.role
  if (audience_type === 'my_team' && role !== 'admin') {
    throw new Error('my_team audience is only available for admins')
  }
  const selected_user_ids =
    audience_type === 'users' ? assertSelectedUserIds(raw.selected_user_ids) : undefined
  const files = validateFiles(raw.files)

  return {
    title: raw.title.trim(),
    body: raw.body.trim(),
    audience_type,
    ...(selected_user_ids !== undefined ? { selected_user_ids } : {}),
    ...(files !== undefined ? { files } : {})
  }
}

function validateUpdatePayload(input: unknown): UpdateAnnouncementInput {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new Error('Announcement update payload is required')
  }
  const raw = input as Record<string, unknown>
  if (raw.audience_type !== undefined || raw.selected_user_ids !== undefined) {
    throw new Error('Announcement audience cannot be modified after publish')
  }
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
  if (raw.keep_attachment_ids !== undefined) {
    if (!Array.isArray(raw.keep_attachment_ids) || raw.keep_attachment_ids.length > MAX_ATTACHMENTS) {
      throw new Error(`Invalid keep_attachment_ids: expected 0..${MAX_ATTACHMENTS} UUIDs`)
    }
    out.keep_attachment_ids = raw.keep_attachment_ids.map((id) => assertUuid(id, 'attachment ID'))
  }
  const files = validateFiles(raw.files)
  if (files !== undefined) {
    if ((out.keep_attachment_ids?.length ?? 0) + files.length > MAX_ATTACHMENTS) {
      throw new Error(`Maximum ${MAX_ATTACHMENTS} attachments allowed`)
    }
    out.files = files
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

  handleIpc(
    'announcements:attachmentUrl',
    async (_event, announcementId: unknown, attachmentId: unknown) => {
      assertAnnouncementRole(ANNOUNCEMENTS_CHANNEL_ROLES['announcements:attachmentUrl'])
      return getAnnouncementAttachmentUrl(
        assertUuid(announcementId, 'announcement ID'),
        assertUuid(attachmentId, 'attachment ID')
      )
    }
  )

  handleIpc('announcements:manageList', async (_event, query?: unknown) => {
    assertAnnouncementRole(ANNOUNCEMENTS_CHANNEL_ROLES['announcements:manageList'])
    return listManagedAnnouncements(validateManageQuery(query))
  })

  handleIpc('announcements:manageGet', async (_event, announcementId: unknown) => {
    assertAnnouncementRole(ANNOUNCEMENTS_CHANNEL_ROLES['announcements:manageGet'])
    return getManagedAnnouncementById(assertUuid(announcementId, 'announcement ID'))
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
