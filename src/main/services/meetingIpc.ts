// src/main/services/meetingIpc.ts
// IPC handler registration and strict role/input validation for Meetings.

import type { IpcMainInvokeEvent } from 'electron'
import { getAuthStatus } from '../auth'
import {
  type CreateMeetingInput,
  type MeetingAudienceType,
  type MeetingListQuery,
  type MeetingUserRole,
  type UpdateMeetingInput,
  assertMeetingRole,
  cancelMeeting,
  createMeeting,
  deleteMeeting,
  getManagedMeetingById,
  getMeetingById,
  isValidMeetUrl,
  joinMeeting,
  listMeetings,
  updateMeeting
} from './meetingService'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const ALLOWED_TABS = ['upcoming', 'past'] as const
const ALLOWED_AUDIENCES: readonly MeetingAudienceType[] = ['all', 'my_team', 'users']
const MAX_DURATION_MS = 12 * 60 * 60 * 1000
const MAX_FUTURE_MS = 366 * 24 * 60 * 60 * 1000

const ALL_MEETING_ROLES: readonly MeetingUserRole[] = ['super_admin', 'admin', 'user']
const ADMIN_MEETING_ROLES: readonly MeetingUserRole[] = ['super_admin', 'admin']

export const MEETINGS_CHANNEL_ROLES = {
  'meetings:list': ALL_MEETING_ROLES,
  'meetings:get': ALL_MEETING_ROLES,
  'meetings:join': ALL_MEETING_ROLES,
  'meetings:manageGet': ADMIN_MEETING_ROLES,
  'meetings:create': ADMIN_MEETING_ROLES,
  'meetings:update': ADMIN_MEETING_ROLES,
  'meetings:cancel': ADMIN_MEETING_ROLES,
  'meetings:delete': ADMIN_MEETING_ROLES
} as const satisfies Record<string, readonly MeetingUserRole[]>

export type MeetingIpcChannel = keyof typeof MEETINGS_CHANNEL_ROLES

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

function assertIsoTimestamp(value: unknown, label: string): string {
  if (typeof value !== 'string' || Number.isNaN(Date.parse(value))) {
    throw new Error(`Invalid ${label}: expected ISO timestamp`)
  }
  return value
}

function assertAudience(value: unknown): MeetingAudienceType {
  if (typeof value !== 'string' || !ALLOWED_AUDIENCES.includes(value as MeetingAudienceType)) {
    throw new Error('Invalid audience_type: must be all, my_team, or users')
  }
  return value as MeetingAudienceType
}

function assertSelectedUserIds(value: unknown): string[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > 500) {
    throw new Error('Invalid selected_user_ids: expected 1..500 UUIDs')
  }
  return value.map((id) => assertUuid(id, 'user_id'))
}

function validateListQuery(input: unknown): MeetingListQuery {
  if (input === undefined) return {}
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new Error('Invalid query object')
  }
  const raw = input as Record<string, unknown>
  const out: MeetingListQuery = {}
  if (raw.tab !== undefined) {
    if (typeof raw.tab !== 'string' || !ALLOWED_TABS.includes(raw.tab as 'upcoming' | 'past')) {
      throw new Error('Invalid tab: expected upcoming or past')
    }
    out.tab = raw.tab as 'upcoming' | 'past'
  }
  if (raw.page !== undefined) out.page = assertPage(raw.page)
  if (raw.pageSize !== undefined) out.pageSize = assertPageSize(raw.pageSize)
  if (raw.search !== undefined) {
    if (typeof raw.search !== 'string' || raw.search.trim().length > 100) {
      throw new Error('Invalid search: max 100 characters')
    }
    const trimmed = raw.search.trim()
    if (trimmed.length > 0) out.search = trimmed
  }
  return out
}

function validateCreatePayload(input: unknown): CreateMeetingInput {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new Error('Meeting payload is required')
  }
  const raw = input as Record<string, unknown>
  if (typeof raw.title !== 'string' || raw.title.trim().length === 0 || raw.title.trim().length > 150) {
    throw new Error('Invalid title: expected 1..150 characters')
  }
  let description = ''
  if (raw.description !== undefined) {
    if (typeof raw.description !== 'string' || raw.description.trim().length > 2000) {
      throw new Error('Invalid description: max 2000 characters')
    }
    description = raw.description.trim()
  }
  const start_at = assertIsoTimestamp(raw.start_at, 'start_at')
  const end_at = assertIsoTimestamp(raw.end_at, 'end_at')
  const startMs = Date.parse(start_at)
  const endMs = Date.parse(end_at)
  const nowMs = Date.now()
  if (startMs <= nowMs) {
    throw new Error('start_at must be in the future')
  }
  if (startMs > nowMs + MAX_FUTURE_MS) {
    throw new Error('start_at must be within 1 year')
  }
  if (endMs <= startMs) {
    throw new Error('end_at must be after start_at')
  }
  if (endMs - startMs > MAX_DURATION_MS) {
    throw new Error('Meeting duration cannot exceed 12 hours')
  }

  const audience_type =
    raw.audience_type !== undefined ? assertAudience(raw.audience_type) : 'all'
  const role = getAuthStatus().user?.role
  if (audience_type === 'my_team' && role !== 'admin') {
    throw new Error('my_team audience is only available for admins')
  }
  const selected_user_ids =
    audience_type === 'users' ? assertSelectedUserIds(raw.selected_user_ids) : undefined

  const meet_link_mode =
    raw.meet_link_mode === undefined ? 'auto' : raw.meet_link_mode
  if (meet_link_mode !== 'auto' && meet_link_mode !== 'manual') {
    throw new Error('Invalid meet_link_mode: must be auto or manual')
  }
  let meet_url: string | undefined
  if (meet_link_mode === 'manual') {
    if (typeof raw.meet_url !== 'string' || !isValidMeetUrl(raw.meet_url)) {
      throw new Error('Meet URL must be https://meet.google.com/xxx-xxxx-xxx')
    }
    meet_url = raw.meet_url.trim()
  } else if (raw.meet_url !== undefined) {
    throw new Error('meet_url cannot be provided when generating automatically')
  }

  return {
    title: raw.title.trim(),
    description,
    meet_link_mode,
    ...(meet_url !== undefined ? { meet_url } : {}),
    start_at,
    end_at,
    audience_type,
    ...(selected_user_ids !== undefined ? { selected_user_ids } : {})
  }
}

function validateUpdatePayload(input: unknown): UpdateMeetingInput {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new Error('Meeting update payload is required')
  }
  const raw = input as Record<string, unknown>
  if (raw.audience_type !== undefined || raw.selected_user_ids !== undefined) {
    throw new Error('Meeting audience cannot be modified after creation')
  }
  const out: UpdateMeetingInput = {}
  if (raw.title !== undefined) {
    if (typeof raw.title !== 'string' || raw.title.trim().length === 0 || raw.title.trim().length > 150) {
      throw new Error('Invalid title: expected 1..150 characters')
    }
    out.title = raw.title.trim()
  }
  if (raw.description !== undefined) {
    if (typeof raw.description !== 'string' || raw.description.trim().length > 2000) {
      throw new Error('Invalid description: max 2000 characters')
    }
    out.description = raw.description.trim()
  }
  const meet_link_mode =
    raw.meet_link_mode === undefined ? 'keep' : raw.meet_link_mode
  if (meet_link_mode !== 'keep' && meet_link_mode !== 'auto' && meet_link_mode !== 'manual') {
    throw new Error('Invalid meet_link_mode: must be keep, auto, or manual')
  }
  if (raw.meet_link_mode !== undefined) {
    out.meet_link_mode = meet_link_mode
  }
  if (meet_link_mode === 'manual') {
    if (typeof raw.meet_url !== 'string' || !isValidMeetUrl(raw.meet_url)) {
      throw new Error('Meet URL must be https://meet.google.com/xxx-xxxx-xxx')
    }
    out.meet_url = raw.meet_url.trim()
  } else if (raw.meet_url !== undefined) {
    throw new Error('meet_url can only be provided when meet_link_mode is manual')
  }
  if (raw.start_at !== undefined) out.start_at = assertIsoTimestamp(raw.start_at, 'start_at')
  if (raw.end_at !== undefined) out.end_at = assertIsoTimestamp(raw.end_at, 'end_at')
  if (out.start_at && out.end_at) {
    const s = Date.parse(out.start_at)
    const e = Date.parse(out.end_at)
    if (e <= s) throw new Error('end_at must be after start_at')
    if (e - s > MAX_DURATION_MS) throw new Error('Meeting duration cannot exceed 12 hours')
  }
  return out
}

type HandleIpcFn = <TArgs extends unknown[], TResult>(
  channel: string,
  handler: (event: IpcMainInvokeEvent, ...args: TArgs) => Promise<TResult> | TResult
) => void

export function registerMeetingIpcHandlers(handleIpc: HandleIpcFn): void {
  handleIpc('meetings:list', async (_event, query?: unknown) => {
    assertMeetingRole(MEETINGS_CHANNEL_ROLES['meetings:list'])
    return listMeetings(validateListQuery(query))
  })

  handleIpc('meetings:get', async (_event, meetingId: unknown) => {
    assertMeetingRole(MEETINGS_CHANNEL_ROLES['meetings:get'])
    return getMeetingById(assertUuid(meetingId, 'meeting ID'))
  })

  handleIpc('meetings:join', async (_event, meetingId: unknown) => {
    assertMeetingRole(MEETINGS_CHANNEL_ROLES['meetings:join'])
    return joinMeeting(assertUuid(meetingId, 'meeting ID'))
  })

  handleIpc('meetings:manageGet', async (_event, meetingId: unknown) => {
    assertMeetingRole(MEETINGS_CHANNEL_ROLES['meetings:manageGet'])
    return getManagedMeetingById(assertUuid(meetingId, 'meeting ID'))
  })

  handleIpc('meetings:create', async (_event, input: unknown) => {
    assertMeetingRole(MEETINGS_CHANNEL_ROLES['meetings:create'])
    return createMeeting(validateCreatePayload(input))
  })

  handleIpc('meetings:update', async (_event, meetingId: unknown, input: unknown) => {
    assertMeetingRole(MEETINGS_CHANNEL_ROLES['meetings:update'])
    return updateMeeting(assertUuid(meetingId, 'meeting ID'), validateUpdatePayload(input))
  })

  handleIpc('meetings:cancel', async (_event, meetingId: unknown) => {
    assertMeetingRole(MEETINGS_CHANNEL_ROLES['meetings:cancel'])
    return cancelMeeting(assertUuid(meetingId, 'meeting ID'))
  })

  handleIpc('meetings:delete', async (_event, meetingId: unknown) => {
    assertMeetingRole(MEETINGS_CHANNEL_ROLES['meetings:delete'])
    return deleteMeeting(assertUuid(meetingId, 'meeting ID'))
  })
}
