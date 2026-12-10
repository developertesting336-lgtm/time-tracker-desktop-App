// src/main/services/tasksService.ts
// Main-process service for employee task caching, session-backed actuals, and admin task APIs.

import { net } from 'electron'
import {
  clearCachedTasks,
  getCachedTasksForUser,
  getPendingTaskSessionSecondsMap,
  replaceCachedTasksForUser,
  TaskCacheRecord,
  TaskStatus,
  updateCachedTaskStatus
} from '../db'
import { forceRefreshAccessToken, getAccessToken, getAuthStatus, getServerUrl } from '../auth'
import { broadcastToWindows } from '../safeSend'
import { logError, logWarn } from '../logger'
import {
  broadcastSessionAndTasks,
  closeOpenSessionIfTaskUnavailable,
  closeOpenSessionsOnLifecycleEvent,
  closeTaskSessionIfActive,
  startTask,
  stopTask
} from './taskSessionService'
import type { ActiveTaskSessionDto } from './taskSessionUtils'

export interface TaskItem extends TaskCacheRecord {
  assignee_name?: string
  assignee_email?: string
  created_by?: string | null
  created_at?: string
}

export interface TaskSessionView {
  id: string
  task_id: string
  user_id: string
  time_entry_id: string | null
  started_at: string
  ended_at: string
  active_seconds: number
  created_at: string
}

export interface TaskReportRow extends TaskItem {
  active_seconds: number
  elapsed_seconds: number
  sessions_count: number
  variance_seconds: number
  variance_pct: number | null
  over_estimate: boolean
}

export interface TaskReportTotals {
  total_tasks: number
  total_estimated_seconds: number
  total_actual_seconds: number
  over_estimate_count: number
  unassigned_seconds: number
}

/**
 * Pure helper combining cached server seconds with unsynced local session seconds (never double-counts synced sessions).
 */
export function computeLocalTaskActualSeconds(
  cachedServerSeconds: number,
  unsyncedLocalSeconds: number
): number {
  return Math.max(0, Math.round(cachedServerSeconds)) + Math.max(0, Math.round(unsyncedLocalSeconds))
}

/**
 * Pure helper for task progress bar percentage and over-estimate flag.
 * An estimate of 0 means "no estimate" and never flags over_estimate.
 */
export function computeTaskProgress(
  estimatedSeconds: number,
  actualSeconds: number
): { pct: number; overEstimate: boolean; hasEstimate: boolean } {
  if (estimatedSeconds <= 0) {
    return { pct: 0, overEstimate: false, hasEstimate: false }
  }
  const pct = Math.min(100, Math.round((Math.max(0, actualSeconds) / estimatedSeconds) * 100))
  return {
    pct,
    overEstimate: actualSeconds > estimatedSeconds,
    hasEstimate: true
  }
}

async function fetchTasksApi<T>(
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
    const msg =
      typeof parsed.error === 'string' && parsed.error.length > 0
        ? parsed.error
        : `Request failed (${res.status})`
    throw new Error(msg)
  }

  return parsed as T
}

export function getTasks(): TaskItem[] {
  const auth = getAuthStatus()
  const userId = auth.user?.id
  if (!auth.authenticated || !userId) {
    return []
  }
  const cached = getCachedTasksForUser(userId)
  const pendingSessionMap = getPendingTaskSessionSecondsMap(userId)
  return cached.map((t) => ({
    ...t,
    actual_seconds: computeLocalTaskActualSeconds(
      t.actual_seconds,
      pendingSessionMap.get(t.id) ?? 0
    )
  }))
}

export async function refreshTasks(): Promise<TaskItem[]> {
  const auth = getAuthStatus()
  const userId = auth.user?.id
  if (!auth.authenticated || !userId) {
    return []
  }

  try {
    const data = await fetchTasksApi<{ items?: TaskItem[] }>('GET', '/api/tasks/mine')
    const items = Array.isArray(data.items) ? data.items : []
    replaceCachedTasksForUser(
      userId,
      items.map((item) => ({
        id: item.id,
        project_id: item.project_id,
        project_name: item.project_name ?? '',
        assignee_id: item.assignee_id,
        title: item.title,
        description: item.description ?? '',
        estimated_seconds: Number(item.estimated_seconds ?? 0),
        status: item.status,
        actual_seconds: Number(item.actual_seconds ?? 0),
        completed_at: item.completed_at ?? null,
        updated_at: item.updated_at ?? new Date().toISOString()
      }))
    )
    closeOpenSessionIfTaskUnavailable(userId, items)
    const updated = getTasks()
    broadcastToWindows('tasks:changed', updated)
    return updated
  } catch (err) {
    logWarn('tasksService', 'Failed to refresh tasks (serving local cache)', err)
    return getTasks()
  }
}

export function startTaskTimer(taskId: string): ActiveTaskSessionDto {
  return startTask(taskId)
}

export function stopTaskTimer(): { closed: boolean } {
  return stopTask()
}

export async function setTaskStatus(taskId: string, status: TaskStatus): Promise<TaskItem> {
  const auth = getAuthStatus()
  if (!auth.authenticated || !auth.user) {
    throw new Error('Sign in required to update task status.')
  }

  if (status === 'completed') {
    // Close open session for this task if active, but NEVER stop the project timer
    closeTaskSessionIfActive(taskId)
  }

  let res: { task: TaskItem }
  try {
    res = await fetchTasksApi<{ task: TaskItem }>(
      'PATCH',
      `/api/tasks/${encodeURIComponent(taskId)}/status`,
      { status }
    )
  } catch (err) {
    const raw = err instanceof Error ? err.message : ''
    const looksLikeNetworkError =
      !raw ||
      /(net::|fetch failed|failed to fetch|network|ECONN|ENOTFOUND|ETIMEDOUT|EAI_AGAIN)/i.test(raw)
    const message = looksLikeNetworkError
      ? status === 'completed'
        ? 'Unable to reach the server. The task session was closed locally and will stay closed; it will sync when you are back online.'
        : 'Unable to reach the server. Please check your connection and try again.'
      : raw
    logError('tasksService', `Failed to set task status for ${taskId}`, err)
    throw new Error(message)
  }

  updateCachedTaskStatus(taskId, res.task.status, res.task.completed_at ?? null)
  broadcastSessionAndTasks(auth.user.id)
  return res.task
}

export function clearTasksCache(): void {
  try {
    closeOpenSessionsOnLifecycleEvent()
    clearCachedTasks()
    broadcastToWindows('tasks:changed', [])
  } catch (err) {
    logWarn('tasksService', 'Failed to clear tasks cache', err)
  }
}

// -------------------------------------------------------------
// Admin / Manager API Passthroughs
// -------------------------------------------------------------

export async function adminListTasks(filter: {
  status?: TaskStatus
  project_id?: string
  assignee_id?: string
  q?: string
  limit?: number
  offset?: number
}): Promise<{ total: number; limit: number; offset: number; items: TaskItem[] }> {
  const qs = new URLSearchParams()
  if (filter.status) qs.set('status', filter.status)
  if (filter.project_id) qs.set('project_id', filter.project_id)
  if (filter.assignee_id) qs.set('assignee_id', filter.assignee_id)
  if (filter.q) qs.set('q', filter.q)
  if (filter.limit !== undefined) qs.set('limit', String(filter.limit))
  if (filter.offset !== undefined) qs.set('offset', String(filter.offset))
  const suffix = qs.toString() ? `?${qs.toString()}` : ''
  return fetchTasksApi('GET', `/api/tasks${suffix}`)
}

export async function adminCreateTask(input: {
  project_id: string
  assignee_id: string
  title: string
  description?: string
  estimated_seconds: number
}): Promise<{ task: TaskItem }> {
  return fetchTasksApi('POST', '/api/tasks', input)
}

export async function adminUpdateTask(
  taskId: string,
  input: {
    project_id?: string
    assignee_id?: string
    title?: string
    description?: string
    estimated_seconds?: number
  }
): Promise<{ task: TaskItem }> {
  return fetchTasksApi('PATCH', `/api/tasks/${encodeURIComponent(taskId)}`, input)
}

export async function adminDeleteTask(taskId: string): Promise<{ success: boolean }> {
  return fetchTasksApi('DELETE', `/api/tasks/${encodeURIComponent(taskId)}`)
}

export async function adminTaskReport(filter: {
  status?: TaskStatus
  project_id?: string
  assignee_id?: string
  from?: string
  to?: string
  sort?: 'variance_desc' | 'variance_asc' | 'variance_pct_desc' | 'actual_desc' | 'updated_desc'
}): Promise<{ items: TaskReportRow[]; totals: TaskReportTotals }> {
  const qs = new URLSearchParams()
  if (filter.status) qs.set('status', filter.status)
  if (filter.project_id) qs.set('project_id', filter.project_id)
  if (filter.assignee_id) qs.set('assignee_id', filter.assignee_id)
  if (filter.from) qs.set('from', filter.from)
  if (filter.to) qs.set('to', filter.to)
  if (filter.sort) qs.set('sort', filter.sort)
  const suffix = qs.toString() ? `?${qs.toString()}` : ''
  return fetchTasksApi('GET', `/api/tasks/report${suffix}`)
}

export async function adminTaskSessions(taskId: string): Promise<{ items: TaskSessionView[] }> {
  return fetchTasksApi('GET', `/api/tasks/${encodeURIComponent(taskId)}/sessions`)
}
