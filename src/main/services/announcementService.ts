// src/main/services/announcementService.ts
// Main-process HTTP client for slimmed Company Announcements (title, body, up to 3 file attachments).

import { net } from 'electron'
import { forceRefreshAccessToken, getAccessToken, getAuthStatus, getServerUrl } from '../auth'

export type AnnouncementUserRole = 'user' | 'admin' | 'super_admin'
export type AnnouncementAudienceType = 'all' | 'my_team' | 'users'

export interface AnnouncementAttachmentItem {
  id: string
  file_name: string
  content_type: string
  size_bytes: number
  position: number
  created_at: string
}

export interface AnnouncementAttachmentUploadInput {
  name: string
  data: Uint8Array
}

export interface AnnouncementAttachmentUrlResponse {
  url: string
  expires_in_seconds: number
  file_name: string
  content_type: string
  size_bytes: number
}

export interface VisibleAnnouncementListItem {
  id: string
  title: string
  body: string
  created_by: string | null
  creator_name: string
  created_at: string
  updated_at: string
  is_read: boolean
  attachments: AnnouncementAttachmentItem[]
}

export interface DashboardAnnouncementItem {
  id: string
  title: string
  created_at: string
  is_read: boolean
}

export interface ManageAnnouncementItem {
  id: string
  title: string
  audience_type: AnnouncementAudienceType
  audience_label: string
  read_count: number
  attachment_count: number
  created_by: string | null
  creator_name: string
  creator_role: AnnouncementUserRole | null
  created_at: string
  updated_at: string
}

export interface ManageAnnouncementDetail extends ManageAnnouncementItem {
  body: string
  attachments: AnnouncementAttachmentItem[]
}

export interface AnnouncementListQuery {
  page?: number
  pageSize?: number
  unreadOnly?: boolean
  search?: string
}

export interface AnnouncementManageQuery {
  page?: number
  pageSize?: number
  scope?: 'mine' | 'all'
}

export interface CreateAnnouncementInput {
  title: string
  body: string
  audience_type: AnnouncementAudienceType
  selected_user_ids?: string[]
  files?: AnnouncementAttachmentUploadInput[]
}

export interface UpdateAnnouncementInput {
  title?: string
  body?: string
  keep_attachment_ids?: string[]
  files?: AnnouncementAttachmentUploadInput[]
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
  options: { method?: 'GET' | 'POST' | 'PATCH' | 'DELETE'; body?: unknown; formData?: FormData } = {}
): Promise<T> {
  if (!net.isOnline()) {
    throw new AnnouncementApiError(0, 'Offline: announcements require an active internet connection')
  }

  const doRequest = async (token: string): Promise<Response> => {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 30_000)
    try {
      const headers: Record<string, string> = {
        Authorization: `Bearer ${token}`
      }
      let fetchBody: BodyInit | undefined
      if (options.formData !== undefined) {
        fetchBody = options.formData
      } else if (options.body !== undefined) {
        headers['Content-Type'] = 'application/json'
        fetchBody = JSON.stringify(options.body)
      }
      return await net.fetch(`${getServerUrl()}/api${path}`, {
        method: options.method ?? 'GET',
        headers,
        body: fetchBody,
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

function guessMimeFromExtension(name: string): string {
  const lower = name.toLowerCase()
  if (lower.endsWith('.pdf')) return 'application/pdf'
  if (lower.endsWith('.docx')) {
    return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  }
  if (lower.endsWith('.xlsx')) {
    return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  }
  if (lower.endsWith('.png')) return 'image/png'
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg'
  return 'application/octet-stream'
}

function appendFilesToFormData(
  form: FormData,
  files: AnnouncementAttachmentUploadInput[]
): void {
  for (const file of files) {
    const bytes = new Uint8Array(file.data.byteLength)
    bytes.set(file.data)
    const blob = new Blob([bytes], { type: guessMimeFromExtension(file.name) })
    form.append('attachments', blob, file.name)
  }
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
  if (query.unreadOnly !== undefined) params.set('unreadOnly', query.unreadOnly ? 'true' : 'false')
  if (query.search && query.search.trim().length > 0) params.set('search', query.search.trim())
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
  items: DashboardAnnouncementItem[]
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

export async function getAnnouncementAttachmentUrl(
  announcementId: string,
  attachmentId: string
): Promise<AnnouncementAttachmentUrlResponse> {
  return fetchAnnouncementApi(
    `/announcements/${encodeURIComponent(announcementId)}/attachments/${encodeURIComponent(attachmentId)}/url`
  )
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

export async function createAnnouncement(
  input: CreateAnnouncementInput
): Promise<{ announcement: ManageAnnouncementDetail }> {
  const files = input.files ?? []
  if (files.length > 0) {
    const form = new FormData()
    form.append('title', input.title)
    form.append('body', input.body)
    form.append('audience_type', input.audience_type)
    if (input.selected_user_ids !== undefined) {
      form.append('selected_user_ids', JSON.stringify(input.selected_user_ids))
    }
    appendFilesToFormData(form, files)
    return fetchAnnouncementApi('/announcements', {
      method: 'POST',
      formData: form
    })
  }
  return fetchAnnouncementApi('/announcements', {
    method: 'POST',
    body: {
      title: input.title,
      body: input.body,
      audience_type: input.audience_type,
      ...(input.selected_user_ids !== undefined
        ? { selected_user_ids: input.selected_user_ids }
        : {})
    }
  })
}

export async function updateAnnouncement(
  announcementId: string,
  input: UpdateAnnouncementInput
): Promise<{ announcement: ManageAnnouncementDetail }> {
  const files = input.files ?? []
  if (files.length > 0) {
    const form = new FormData()
    if (input.title !== undefined) form.append('title', input.title)
    if (input.body !== undefined) form.append('body', input.body)
    if (input.keep_attachment_ids !== undefined) {
      form.append('keep_attachment_ids', JSON.stringify(input.keep_attachment_ids))
    }
    appendFilesToFormData(form, files)
    return fetchAnnouncementApi(`/announcements/${encodeURIComponent(announcementId)}`, {
      method: 'PATCH',
      formData: form
    })
  }
  return fetchAnnouncementApi(`/announcements/${encodeURIComponent(announcementId)}`, {
    method: 'PATCH',
    body: {
      ...(input.title !== undefined ? { title: input.title } : {}),
      ...(input.body !== undefined ? { body: input.body } : {}),
      ...(input.keep_attachment_ids !== undefined
        ? { keep_attachment_ids: input.keep_attachment_ids }
        : {})
    }
  })
}

export async function deleteAnnouncement(announcementId: string): Promise<{ deleted: true }> {
  return fetchAnnouncementApi(`/announcements/${encodeURIComponent(announcementId)}`, {
    method: 'DELETE'
  })
}
