// src/main/services/meetingService.ts
// Main-process HTTP client for Meetings. meet_url is NEVER returned to the renderer on join;
// instead Main validates the URL and opens it directly via shell.openExternal.

import { net, shell } from 'electron'
import { forceRefreshAccessToken, getAccessToken, getAuthStatus, getServerUrl } from '../auth'

export type MeetingUserRole = 'user' | 'admin' | 'super_admin'
export type MeetingAudienceType = 'all' | 'my_team' | 'users'
export type MeetingStatus = 'scheduled' | 'cancelled'

const MEET_PATH_RE = /^\/[a-z]{3}-[a-z]{4}-[a-z]{3}$/

export function isValidMeetUrl(raw: string): boolean {
  const trimmed = raw.trim()
  if (!trimmed.startsWith('https://meet.google.com/')) return false
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    return false
  }
  if (parsed.protocol !== 'https:') return false
  if (parsed.hostname !== 'meet.google.com') return false
  if (parsed.port !== '' || parsed.username !== '' || parsed.password !== '') return false
  if (parsed.hash !== '') return false
  if (!MEET_PATH_RE.test(parsed.pathname)) return false
  if (parsed.search) {
    const lowerSearch = parsed.search.toLowerCase()
    if (
      lowerSearch.includes('@') ||
      lowerSearch.includes('%40') ||
      lowerSearch.includes('://') ||
      lowerSearch.includes('redirect') ||
      lowerSearch.includes('url=') ||
      lowerSearch.includes('next=')
    ) {
      return false
    }
  }
  return true
}

export interface MeetingListItem {
  id: string
  title: string
  description: string
  start_at: string
  end_at: string
  audience_type: MeetingAudienceType
  audience_label: string
  status: MeetingStatus
  created_by: string
  organizer_name: string
  can_join: boolean
  created_at: string
  updated_at: string
}

export interface MeetingDetailItem extends MeetingListItem {}

export interface ManagedMeetingDetail extends MeetingDetailItem {
  meet_url: string
  selected_user_ids: string[]
}

export interface MeetingListQuery {
  tab?: 'upcoming' | 'past'
  page?: number
  pageSize?: number
  search?: string
}

export interface CreateMeetingInput {
  title: string
  description?: string
  meet_link_mode?: 'auto' | 'manual'
  meet_url?: string
  start_at: string
  end_at: string
  audience_type: MeetingAudienceType
  selected_user_ids?: string[]
}

export interface UpdateMeetingInput {
  title?: string
  description?: string
  meet_link_mode?: 'keep' | 'auto' | 'manual'
  meet_url?: string
  start_at?: string
  end_at?: string
}

export type JoinMeetingResult =
  | { opened: true }
  | {
      opened: false
      error: 'not_open_yet' | 'meeting_ended' | 'cancelled'
      opens_at?: string
      server_now?: string
    }

export class MeetingApiError extends Error {
  status: number
  code?: string
  opens_at?: string
  server_now?: string
  constructor(
    status: number,
    message: string,
    extra?: { code?: string; opens_at?: string; server_now?: string }
  ) {
    super(message)
    this.status = status
    this.name = 'MeetingApiError'
    this.code = extra?.code
    this.opens_at = extra?.opens_at
    this.server_now = extra?.server_now
  }
}

export function assertMeetingRole(allowed: readonly MeetingUserRole[]): void {
  const auth = getAuthStatus()
  if (
    !auth.authenticated ||
    !auth.user ||
    !allowed.includes(auth.user.role as MeetingUserRole)
  ) {
    throw new MeetingApiError(403, 'Forbidden: insufficient permissions for meetings')
  }
}

async function fetchMeetingApi<T>(
  path: string,
  options: { method?: 'GET' | 'POST' | 'PATCH' | 'DELETE'; body?: unknown } = {}
): Promise<T> {
  if (!net.isOnline()) {
    throw new MeetingApiError(0, 'Offline: meetings require an active internet connection')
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
      parsed && typeof parsed === 'object'
        ? (parsed as { error?: unknown; opens_at?: unknown; server_now?: unknown })
        : null
    const msg =
      typeof errObj?.error === 'string' && errObj.error.trim().length > 0
        ? errObj.error
        : `Meetings API error (${res.status})`
    throw new MeetingApiError(res.status, msg, {
      code: typeof errObj?.error === 'string' ? errObj.error : undefined,
      opens_at: typeof errObj?.opens_at === 'string' ? errObj.opens_at : undefined,
      server_now: typeof errObj?.server_now === 'string' ? errObj.server_now : undefined
    })
  }

  return (parsed ?? {}) as T
}

export async function listMeetings(query: MeetingListQuery = {}): Promise<{
  items: MeetingListItem[]
  total: number
  page: number
  pageSize: number
  server_now: string
}> {
  const params = new URLSearchParams()
  if (query.tab) params.set('tab', query.tab)
  if (query.page !== undefined) params.set('page', String(query.page))
  if (query.pageSize !== undefined) params.set('pageSize', String(query.pageSize))
  if (query.search && query.search.trim().length > 0) params.set('search', query.search.trim())
  const qs = params.toString()
  return fetchMeetingApi(`/meetings${qs ? `?${qs}` : ''}`)
}

export async function getMeetingById(
  meetingId: string
): Promise<{ meeting: MeetingDetailItem; server_now: string }> {
  return fetchMeetingApi(`/meetings/${encodeURIComponent(meetingId)}`)
}

export async function getManagedMeetingById(
  meetingId: string
): Promise<{ meeting: ManagedMeetingDetail; server_now: string }> {
  return fetchMeetingApi(`/meetings/manage/${encodeURIComponent(meetingId)}`)
}

export async function createMeeting(
  input: CreateMeetingInput
): Promise<{ meeting: ManagedMeetingDetail; server_now: string }> {
  return fetchMeetingApi('/meetings', {
    method: 'POST',
    body: input
  })
}

export async function updateMeeting(
  meetingId: string,
  input: UpdateMeetingInput
): Promise<{ meeting: ManagedMeetingDetail; server_now: string }> {
  return fetchMeetingApi(`/meetings/${encodeURIComponent(meetingId)}`, {
    method: 'PATCH',
    body: input
  })
}

export async function cancelMeeting(meetingId: string): Promise<{ cancelled: true }> {
  return fetchMeetingApi(`/meetings/${encodeURIComponent(meetingId)}/cancel`, {
    method: 'POST'
  })
}

export async function deleteMeeting(meetingId: string): Promise<{ deleted: true }> {
  return fetchMeetingApi(`/meetings/${encodeURIComponent(meetingId)}`, {
    method: 'DELETE'
  })
}

export async function joinMeeting(meetingId: string): Promise<JoinMeetingResult> {
  try {
    const res = await fetchMeetingApi<{ meet_url: string }>(
      `/meetings/${encodeURIComponent(meetingId)}/join`,
      { method: 'POST' }
    )
    if (!res.meet_url || !isValidMeetUrl(res.meet_url)) {
      throw new MeetingApiError(500, 'Invalid meeting link received from server')
    }
    await shell.openExternal(res.meet_url)
    return { opened: true }
  } catch (err) {
    if (
      err instanceof MeetingApiError &&
      err.status === 403 &&
      (err.code === 'not_open_yet' || err.code === 'meeting_ended' || err.code === 'cancelled')
    ) {
      return {
        opened: false,
        error: err.code,
        ...(err.opens_at ? { opens_at: err.opens_at } : {}),
        ...(err.server_now ? { server_now: err.server_now } : {})
      }
    }
    throw err
  }
}
