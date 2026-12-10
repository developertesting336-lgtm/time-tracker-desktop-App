// src/main/services/taskSessionService.ts
// Manages task work sessions independently of the project timer via onTimerStateChange.

import { randomUUID } from 'crypto'
import {
  closeTaskSession,
  getCachedTasksForUser,
  getEntryById,
  getOpenTaskSession,
  getPendingTaskSessionSecondsMap,
  insertTaskSession,
  listAllOpenTaskSessions,
  TaskCacheRecord,
  TaskSessionRecord,
  updateCachedTaskStatus
} from '../db'
import { getAuthStatus } from '../auth'
import { broadcastToWindows } from '../safeSend'
import { getTimerState, onTimerStateChange, startTimer, TimerState } from '../timerService'
import { logError, logInfo, logWarn } from '../logger'
import {
  ActiveTaskSessionDto,
  computeSessionActiveSeconds,
  decideTimerTransitionAction,
  validateStartTaskPreconditions
} from './taskSessionUtils'

let observerUnsubscribe: (() => void) | null = null

function toActiveSessionDto(
  session: TaskSessionRecord | null,
  userId: string
): ActiveTaskSessionDto | null {
  if (!session || session.ended_at !== null) return null
  const tasks = getCachedTasksForUser(userId)
  const task = tasks.find((t) => t.id === session.task_id)
  return {
    id: session.id,
    task_id: session.task_id,
    task_title: task?.title ?? 'Task',
    project_id: task?.project_id ?? '',
    user_id: session.user_id,
    time_entry_id: session.time_entry_id,
    started_at: session.started_at
  }
}

function buildTasksSnapshot(userId: string): TaskCacheRecord[] {
  const cached = getCachedTasksForUser(userId)
  const pendingMap = getPendingTaskSessionSecondsMap(userId)
  return cached.map((t) => ({
    ...t,
    actual_seconds: Math.max(0, Math.round(t.actual_seconds)) + (pendingMap.get(t.id) ?? 0)
  }))
}

export function broadcastSessionAndTasks(
  userId: string | null,
  autoClosedReason?: 'paused' | 'idle_paused' | 'stopped' | 'unavailable'
): void {
  if (!userId) {
    broadcastToWindows('tasks:sessionChanged', { session: null, autoClosedReason })
    broadcastToWindows('tasks:changed', [])
    return
  }
  const open = getOpenTaskSession(userId)
  broadcastToWindows('tasks:sessionChanged', {
    session: toActiveSessionDto(open, userId),
    ...(autoClosedReason ? { autoClosedReason } : {})
  })
  broadcastToWindows('tasks:changed', buildTasksSnapshot(userId))
}

function closeSessionRecord(session: TaskSessionRecord, endedAtMs: number): void {
  const safeEnd = Math.max(session.started_at, endedAtMs)
  const activeSeconds = computeSessionActiveSeconds(session.started_at, safeEnd)
  closeTaskSession(session.id, safeEnd, activeSeconds)
}

export function recoverOpenTaskSessionsOnStartup(): void {
  try {
    const openSessions = listAllOpenTaskSessions()
    if (openSessions.length === 0) return

    const now = Date.now()
    for (const s of openSessions) {
      let endedAt = s.started_at
      if (s.time_entry_id) {
        const entry = getEntryById(s.time_entry_id)
        if (entry) {
          if (entry.ended_at && entry.ended_at >= s.started_at) {
            endedAt = Math.min(entry.ended_at, now)
          } else if (entry.last_heartbeat_at && entry.last_heartbeat_at >= s.started_at) {
            endedAt = Math.min(entry.last_heartbeat_at, now)
          }
        }
      }
      endedAt = Math.max(s.started_at, Math.min(endedAt, now))
      closeSessionRecord(s, endedAt)
      logInfo(
        'taskSessionService',
        `Recovered orphaned open task session ${s.id} at ${new Date(endedAt).toISOString()}`
      )
    }
  } catch (err) {
    logWarn('taskSessionService', 'Failed during open task session startup recovery', err)
  }
}

export function initTaskSessionObserver(): void {
  recoverOpenTaskSessionsOnStartup()

  if (observerUnsubscribe) return
  observerUnsubscribe = onTimerStateChange((state: TimerState) => {
    try {
      const auth = getAuthStatus()
      const userId = auth.user?.id
      if (!auth.authenticated || !userId) return

      const open = getOpenTaskSession(userId)
      const decision = decideTimerTransitionAction(state, Boolean(open), Date.now())
      if (decision.action === 'close' && open) {
        closeSessionRecord(open, decision.closedAtMs)
        broadcastSessionAndTasks(userId, decision.reason)
      }
    } catch (err) {
      // Isolation rule: never let session observer errors affect timer broadcasts or other listeners
      logError('taskSessionService', 'Error in timer state observer', err)
    }
  })
}

export function getActiveSession(): ActiveTaskSessionDto | null {
  const auth = getAuthStatus()
  const userId = auth.user?.id
  if (!auth.authenticated || !userId) return null
  return toActiveSessionDto(getOpenTaskSession(userId), userId)
}

export function startTask(taskId: string): ActiveTaskSessionDto {
  const auth = getAuthStatus()
  const userId = auth.user?.id
  if (!auth.authenticated || !userId) {
    throw new Error('Sign in required to start a task.')
  }

  const cached = getCachedTasksForUser(userId)
  const task = cached.find((t) => t.id === taskId)
  const currentTimer = getTimerState()
  const check = validateStartTaskPreconditions(task, currentTimer)
  if (!check.ok || !task) {
    throw new Error(check.ok ? 'Task not found.' : check.error)
  }

  let activeTimer = currentTimer
  if (check.needStartProjectTimer) {
    activeTimer = startTimer(task.project_id)
  }

  const now = Date.now()
  // One active task session at a time: close any existing open session first
  const existingOpen = getOpenTaskSession(userId)
  if (existingOpen) {
    closeSessionRecord(existingOpen, now)
  }

  const newSession: TaskSessionRecord = {
    id: randomUUID(),
    task_id: task.id,
    user_id: userId,
    time_entry_id: activeTimer.entryId ?? null,
    started_at: now,
    ended_at: null,
    active_seconds: 0,
    sync_status: 'pending'
  }
  insertTaskSession(newSession)

  if (task.status === 'pending') {
    updateCachedTaskStatus(task.id, 'in_progress', null)
  }

  broadcastSessionAndTasks(userId)
  return toActiveSessionDto(newSession, userId)!
}

export function stopTask(): { closed: boolean } {
  const auth = getAuthStatus()
  const userId = auth.user?.id
  if (!auth.authenticated || !userId) {
    return { closed: false }
  }

  const open = getOpenTaskSession(userId)
  if (!open) {
    return { closed: false }
  }

  closeSessionRecord(open, Date.now())
  broadcastSessionAndTasks(userId)
  return { closed: true }
}

export function closeTaskSessionIfActive(taskId: string): boolean {
  const auth = getAuthStatus()
  const userId = auth.user?.id
  if (!auth.authenticated || !userId) return false

  const open = getOpenTaskSession(userId)
  if (!open || open.task_id !== taskId) return false

  closeSessionRecord(open, Date.now())
  broadcastSessionAndTasks(userId)
  return true
}

export function closeOpenSessionsOnLifecycleEvent(): void {
  try {
    const openSessions = listAllOpenTaskSessions()
    const now = Date.now()
    for (const s of openSessions) {
      closeSessionRecord(s, now)
    }
    broadcastToWindows('tasks:sessionChanged', { session: null })
  } catch (err) {
    logWarn('taskSessionService', 'Failed closing open sessions on lifecycle event', err)
  }
}

export function closeOpenSessionsForOtherUsers(activeUserId: string): void {
  try {
    const openSessions = listAllOpenTaskSessions()
    const now = Date.now()
    let closedAny = false
    for (const s of openSessions) {
      if (s.user_id !== activeUserId) {
        closeSessionRecord(s, now)
        closedAny = true
      }
    }
    if (closedAny) {
      broadcastToWindows('tasks:sessionChanged', { session: null })
    }
  } catch (err) {
    logWarn('taskSessionService', 'Failed closing open sessions for previous user', err)
  }
}

export function closeOpenSessionIfTaskUnavailable(
  userId: string,
  serverTasks: Array<{ id: string; status: string }>
): void {
  try {
    const open = getOpenTaskSession(userId)
    if (!open) return
    const match = serverTasks.find((t) => t.id === open.task_id)
    if (!match || match.status === 'completed') {
      closeSessionRecord(open, Date.now())
      broadcastSessionAndTasks(userId, 'unavailable')
    }
  } catch (err) {
    logWarn('taskSessionService', 'Failed checking open session availability on refresh', err)
  }
}
