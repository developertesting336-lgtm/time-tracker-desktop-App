// src/main/services/projectsAdminService.ts
// Main-process client for admin project management (list, create, update, archive, restore, delete).

import { net } from 'electron'
import { forceRefreshAccessToken, getAccessToken, getAuthStatus, getServerUrl } from '../auth'
import { logWarn } from '../logger'
import { refreshProjects } from '../projectsService'

export type ProjectManageStatus = 'active' | 'archived' | 'all'

export interface ManagedProjectItem {
  id: string
  name: string
  is_personal: boolean
  archived: boolean
  archived_at: string | null
  created_by: string | null
  created_at: string
  updated_at: string
  member_count: number
  task_count: number
  tracked_seconds: number
}

export interface ListManagedProjectsFilter {
  q?: string
  status?: ProjectManageStatus
  limit?: number
  offset?: number
}

export interface ListManagedProjectsResponse {
  total: number
  limit: number
  offset: number
  items: ManagedProjectItem[]
}

export interface MyProjectSummaryFilter {
  from?: string
  to?: string
  tz?: string
}

export interface MyProjectSummaryItem {
  project_id: string | null
  project_name: string
  is_personal: boolean
  archived: boolean
  entry_count: number
  open_entries_count: number
  total_duration_ms: number
}

export interface MyProjectSummaryResponse {
  from: string | null
  to: string | null
  grand_total_duration_ms: number
  grand_open_entries_count: number
  items: MyProjectSummaryItem[]
}

export interface EmployeeProjectBreakdownFilter {
  from?: string
  to?: string
  tz?: string
  user_id?: string
  project_id?: string
  limit?: number
  offset?: number
}

export interface EmployeeProjectBreakdownItem {
  user_id: string
  user_name: string
  user_email: string
  project_id: string
  project_name: string
  archived: boolean
  entry_count: number
  open_entries_count: number
  total_duration_ms: number
}

export interface EmployeeProjectBreakdownResponse {
  from: string | null
  to: string | null
  total: number
  limit: number
  offset: number
  grand_total_duration_ms: number
  grand_open_entries_count: number
  items: EmployeeProjectBreakdownItem[]
}

export interface ProjectMemberItem {
  project_id: string
  user_id: string
  email: string
  name: string
  global_role: string
  role_in_project: 'member' | 'manager'
  added_by: string | null
  created_at: string
}

export interface AssignableProjectUser {
  id: string
  name: string
  email: string
  global_role: string
}

export interface AssignableUsersResponse {
  total: number
  limit: number
  offset: number
  users: AssignableProjectUser[]
}

export interface AddProjectMemberResponse {
  project_id: string
  user_id: string
  role_in_project: 'member' | 'manager'
  added_by: string | null
  created_at: string
}

export class ProjectsAdminApiError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
    this.name = 'ProjectsAdminApiError'
  }
}

export function normalizeManagedProjectName(name: string): string {
  return name.trim()
}

export function mapProjectsAdminApiError(status: number, serverMessage?: string | null): string {
  const msg = typeof serverMessage === 'string' ? serverMessage.trim() : ''
  if (status === 409) {
    if (/archive it instead/i.test(msg)) {
      return 'Has time entries or tasks. Archive it instead.'
    }
    if (/already exists|duplicate/i.test(msg)) {
      return 'A project with this name already exists.'
    }
    return msg || 'Project conflict.'
  }
  if (status === 403) {
    if (/project is outside/i.test(msg)) {
      return 'Forbidden: this project is outside your admin scope.'
    }
    return msg || 'Forbidden: insufficient permissions.'
  }
  if (status === 404) {
    return msg || 'Project not found.'
  }
  if (status === 400) {
    return msg || 'Invalid project request.'
  }
  if (status === 503) {
    return msg || 'Project management requires PostgreSQL.'
  }
  return msg || `Request failed (${status})`
}

async function fetchProjectsAdminApi<T>(
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
  path: string,
  body?: unknown
): Promise<T> {
  const auth = getAuthStatus()
  if (!auth.authenticated || !auth.user) {
    throw new Error('Authentication required')
  }

  const doRequest = async (token: string): Promise<Response> => {
    return net.fetch(`${getServerUrl()}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {})
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {})
    })
  }

  let token = await getAccessToken()
  let res = await doRequest(token)
  if (res.status === 401) {
    const refreshed = await forceRefreshAccessToken()
    if (!refreshed) {
      throw new Error('Session expired. Please sign in again.')
    }
    token = await getAccessToken()
    res = await doRequest(token)
  }

  const text = await res.text()
  let parsed: Record<string, unknown> = {}
  try {
    parsed = text ? (JSON.parse(text) as Record<string, unknown>) : {}
  } catch {
    parsed = {}
  }

  if (!res.ok) {
    const serverMsg = typeof parsed.error === 'string' ? parsed.error : null
    throw new ProjectsAdminApiError(res.status, mapProjectsAdminApiError(res.status, serverMsg))
  }

  return parsed as T
}

export async function adminListManagedProjects(
  filter: ListManagedProjectsFilter = {}
): Promise<ListManagedProjectsResponse> {
  const qs = new URLSearchParams()
  if (filter.q && filter.q.trim()) qs.set('q', filter.q.trim())
  if (filter.status) qs.set('status', filter.status)
  if (typeof filter.limit === 'number') qs.set('limit', String(filter.limit))
  if (typeof filter.offset === 'number') qs.set('offset', String(filter.offset))
  const suffix = qs.toString() ? `?${qs.toString()}` : ''
  return fetchProjectsAdminApi<ListManagedProjectsResponse>('GET', `/api/projects/manage${suffix}`)
}

export async function adminCreateProject(input: { name: string }): Promise<{ project: unknown }> {
  const name = normalizeManagedProjectName(input.name)
  if (!name || name.length > 120) {
    throw new Error('Project name must be between 1 and 120 characters')
  }
  const res = await fetchProjectsAdminApi<{ project: unknown }>('POST', '/api/projects', { name })
  await refreshProjects()
  return res
}

export async function adminUpdateProject(
  projectId: string,
  input: { name: string }
): Promise<{ project: unknown }> {
  const name = normalizeManagedProjectName(input.name)
  if (!name || name.length > 120) {
    throw new Error('Project name must be between 1 and 120 characters')
  }
  const res = await fetchProjectsAdminApi<{ project: unknown }>(
    'PATCH',
    `/api/projects/${encodeURIComponent(projectId)}`,
    { name }
  )
  await refreshProjects()
  return res
}

export async function adminArchiveProject(projectId: string): Promise<{ project: unknown }> {
  const res = await fetchProjectsAdminApi<{ project: unknown }>(
    'POST',
    `/api/projects/${encodeURIComponent(projectId)}/archive`
  )
  await refreshProjects()
  return res
}

export async function adminRestoreProject(projectId: string): Promise<{ project: unknown }> {
  const res = await fetchProjectsAdminApi<{ project: unknown }>(
    'POST',
    `/api/projects/${encodeURIComponent(projectId)}/restore`
  )
  await refreshProjects()
  return res
}

export async function adminDeleteProject(
  projectId: string
): Promise<{ deleted: boolean; id: string }> {
  const res = await fetchProjectsAdminApi<{ deleted: boolean; id: string }>(
    'DELETE',
    `/api/projects/${encodeURIComponent(projectId)}`
  )
  await refreshProjects()
  return res
}

export async function getMyProjectSummary(
  params: MyProjectSummaryFilter = {}
): Promise<MyProjectSummaryResponse> {
  const qs = new URLSearchParams()
  if (params.from !== undefined && params.from !== '') qs.set('from', params.from)
  if (params.to !== undefined && params.to !== '') qs.set('to', params.to)
  if (params.tz !== undefined && params.tz !== '') qs.set('tz', params.tz)
  const suffix = qs.toString() ? `?${qs.toString()}` : ''
  return fetchProjectsAdminApi<MyProjectSummaryResponse>('GET', `/api/projects/my-summary${suffix}`)
}

export async function adminGetEmployeeProjectBreakdown(
  params: EmployeeProjectBreakdownFilter = {}
): Promise<EmployeeProjectBreakdownResponse> {
  const qs = new URLSearchParams()
  if (params.from !== undefined && params.from !== '') qs.set('from', params.from)
  if (params.to !== undefined && params.to !== '') qs.set('to', params.to)
  if (params.tz !== undefined && params.tz !== '') qs.set('tz', params.tz)
  if (params.user_id !== undefined && params.user_id !== '') qs.set('user_id', params.user_id)
  if (params.project_id !== undefined && params.project_id !== '') qs.set('project_id', params.project_id)
  if (typeof params.limit === 'number') qs.set('limit', String(params.limit))
  if (typeof params.offset === 'number') qs.set('offset', String(params.offset))
  const suffix = qs.toString() ? `?${qs.toString()}` : ''
  return fetchProjectsAdminApi<EmployeeProjectBreakdownResponse>(
    'GET',
    `/api/projects/employee-breakdown${suffix}`
  )
}

export async function adminListProjectMembers(
  projectId: string
): Promise<{ members: ProjectMemberItem[] }> {
  return fetchProjectsAdminApi<{ members: ProjectMemberItem[] }>(
    'GET',
    `/api/projects/${encodeURIComponent(projectId)}/members`
  )
}

export async function adminListAssignableUsers(
  projectId: string,
  q?: string,
  limit?: number,
  offset?: number
): Promise<AssignableUsersResponse> {
  const qs = new URLSearchParams()
  if (q !== undefined && q !== '') qs.set('q', q)
  if (typeof limit === 'number') qs.set('limit', String(limit))
  if (typeof offset === 'number') qs.set('offset', String(offset))
  const suffix = qs.toString() ? `?${qs.toString()}` : ''
  return fetchProjectsAdminApi<AssignableUsersResponse>(
    'GET',
    `/api/projects/${encodeURIComponent(projectId)}/assignable-users${suffix}`
  )
}

export async function adminAddProjectMember(
  projectId: string,
  userId: string,
  roleInProject: 'member' | 'manager' = 'member'
): Promise<{ member: AddProjectMemberResponse }> {
  const res = await fetchProjectsAdminApi<{ member: AddProjectMemberResponse }>(
    'POST',
    `/api/projects/${encodeURIComponent(projectId)}/members`,
    { user_id: userId, role_in_project: roleInProject }
  )
  try {
    await refreshProjects()
  } catch (err) {
    logWarn('projectsAdminService', 'Failed to refresh projects after adding member', err)
  }
  return res
}

export async function adminRemoveProjectMember(
  projectId: string,
  userId: string
): Promise<{ success: boolean }> {
  const res = await fetchProjectsAdminApi<{ success: boolean }>(
    'DELETE',
    `/api/projects/${encodeURIComponent(projectId)}/members/${encodeURIComponent(userId)}`
  )
  try {
    await refreshProjects()
  } catch (err) {
    logWarn('projectsAdminService', 'Failed to refresh projects after removing member', err)
  }
  return res
}
