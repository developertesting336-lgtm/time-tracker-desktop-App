// src/main/services/taskSessionUtils.ts
// Pure, testable state-machine helpers for Project Timer + Task Sessions.

import type { TaskStatus } from '../db'
import type { TimerState } from '../timerService'

export interface ActiveTaskSessionDto {
  id: string
  task_id: string
  task_title: string
  project_id: string
  user_id: string
  time_entry_id: string | null
  started_at: number
}

export type TimerTransitionSessionAction =
  | { action: 'none' }
  | { action: 'close'; closedAtMs: number; reason: 'paused' | 'idle_paused' | 'stopped' }

export function computeSessionActiveSeconds(startedAtMs: number, endedAtMs: number): number {
  if (!Number.isFinite(startedAtMs) || !Number.isFinite(endedAtMs) || endedAtMs <= startedAtMs) {
    return 0
  }
  return Math.max(0, Math.floor((endedAtMs - startedAtMs) / 1000))
}

/**
 * Decides whether a sync cycle should immediately schedule another batch for
 * pending task sessions.
 *
 * Only re-trigger when this cycle actually accepted or rejected at least one
 * session (the server understands `task_sessions`) AND more pending sessions
 * remain. Older servers, the memory fallback, or a per-session server error
 * return neither array, so they never cause a tight re-trigger loop.
 */
export function shouldScheduleSessionFollowUp(
  acceptedSessionIds: string[],
  rejectedSessionIds: string[],
  hasRemainingSessions: boolean
): boolean {
  return hasRemainingSessions && acceptedSessionIds.length + rejectedSessionIds.length > 0
}

export function validateStartTaskPreconditions(
  task: { id: string; project_id: string; status: TaskStatus } | undefined,
  timerState: Pick<TimerState, 'status' | 'projectId'>
):
  | { ok: true; needStartProjectTimer: boolean }
  | { ok: false; error: string } {
  if (!task) {
    return { ok: false, error: 'Task not found. Try refreshing your task list.' }
  }
  if (task.status === 'completed') {
    return { ok: false, error: 'Cannot start a completed task.' }
  }
  if (timerState.status === 'paused') {
    return { ok: false, error: 'Resume your timer first.' }
  }
  if (timerState.status === 'running') {
    return { ok: true, needStartProjectTimer: false }
  }
  return { ok: true, needStartProjectTimer: true }
}

export function decideTimerTransitionAction(
  nextState: Pick<TimerState, 'status' | 'pauseReason' | 'pausedAt'>,
  hasOpenSession: boolean,
  nowMs: number = Date.now()
): TimerTransitionSessionAction {
  if (!hasOpenSession) {
    return { action: 'none' }
  }
  if (nextState.status === 'paused') {
    const closedAtMs =
      nextState.pausedAt && nextState.pausedAt <= nowMs ? nextState.pausedAt : nowMs
    return {
      action: 'close',
      closedAtMs,
      reason: nextState.pauseReason === 'idle' ? 'idle_paused' : 'paused'
    }
  }
  if (nextState.status === 'stopped') {
    return {
      action: 'close',
      closedAtMs: nowMs,
      reason: 'stopped'
    }
  }
  // On 'running' (including resume), never auto-open or auto-resume a session
  return { action: 'none' }
}
