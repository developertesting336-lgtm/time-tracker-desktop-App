import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  app: { getPath: () => '.', isPackaged: false },
  net: { fetch: vi.fn() },
  BrowserWindow: { getAllWindows: () => [] },
  safeStorage: { isEncryptionAvailable: () => false }
}))

vi.mock('../src/main/timerService', () => ({
  getTimerState: vi.fn(),
  startTimer: vi.fn(),
  stopTimer: vi.fn()
}))

vi.mock('../src/main/db', () => ({
  clearCachedTasks: vi.fn(),
  getCachedTasksForUser: vi.fn(() => []),
  getUnsyncedTaskSecondsMap: vi.fn(() => new Map()),
  replaceCachedTasksForUser: vi.fn(),
  setEntryTaskId: vi.fn(),
  updateCachedTaskStatus: vi.fn()
}))

vi.mock('../src/main/auth', () => ({
  forceRefreshAccessToken: vi.fn(),
  getAccessToken: vi.fn(),
  getAuthStatus: vi.fn(() => ({ authenticated: false, user: null })),
  getServerUrl: vi.fn(() => 'http://localhost:3000')
}))

import {
  computeLocalTaskActualSeconds,
  computeTaskProgress
} from '../src/main/services/tasksService'
import {
  formatTaskDuration,
  formatTaskSeconds,
  parseEstimateToSeconds,
  sanitizeIntegerInput
} from '../src/shared/taskUtils'
import {
  computeSessionActiveSeconds,
  decideTimerTransitionAction,
  shouldScheduleSessionFollowUp,
  validateStartTaskPreconditions
} from '../src/main/services/taskSessionUtils'

describe('tasksService pure helpers', () => {
  it('combines cached server seconds and unsynced local seconds without double counting', () => {
    expect(computeLocalTaskActualSeconds(120, 45)).toBe(165)
    expect(computeLocalTaskActualSeconds(120, 0)).toBe(120)
    expect(computeLocalTaskActualSeconds(-10, -5)).toBe(0)
  })

  it('computes progress percentage and overEstimate flag, treating 0 estimate as no estimate', () => {
    expect(computeTaskProgress(0, 500)).toEqual({
      pct: 0,
      overEstimate: false,
      hasEstimate: false
    })

    expect(computeTaskProgress(3600, 1800)).toEqual({
      pct: 50,
      overEstimate: false,
      hasEstimate: true
    })

    expect(computeTaskProgress(3600, 5400)).toEqual({
      pct: 100,
      overEstimate: true,
      hasEstimate: true
    })
  })

  it('converts hours and minutes inputs to seconds and formats task seconds as Xh Ym', () => {
    expect(parseEstimateToSeconds('2', '0')).toBe(7200)
    expect(parseEstimateToSeconds('0', '30')).toBe(1800)
    expect(parseEstimateToSeconds('2', '')).toBe(7200)
    expect(parseEstimateToSeconds('0', '')).toBe(0)
    expect(parseEstimateToSeconds('', '')).toBe(0)

    expect(formatTaskSeconds(7200)).toBe('2h 0m')
    expect(formatTaskSeconds(1800)).toBe('0h 30m')
    expect(formatTaskSeconds(0)).toBe('0h 0m')
  })

  it('validates task start preconditions across stopped, paused, same-project, other-project, and completed', () => {
    const task = { id: 't1', project_id: 'p1', status: 'pending' as const }
    expect(validateStartTaskPreconditions(task, { status: 'stopped', projectId: null })).toEqual({
      ok: true,
      needStartProjectTimer: true
    })
    expect(validateStartTaskPreconditions(task, { status: 'running', projectId: 'p1' })).toEqual({
      ok: true,
      needStartProjectTimer: false
    })
    expect(
      validateStartTaskPreconditions(task, { status: 'running', projectId: 'p2' })
    ).toEqual({
      ok: true,
      needStartProjectTimer: false
    })
    expect(
      validateStartTaskPreconditions(task, { status: 'paused', projectId: 'p1' })
    ).toEqual({ ok: false, error: 'Resume your timer first.' })
    expect(
      validateStartTaskPreconditions(
        { ...task, status: 'completed' },
        { status: 'running', projectId: 'p1' }
      ).ok
    ).toBe(false)
  })

  it('maps timer transitions to session actions and clamps active_seconds', () => {
    const backdated = 1_700_000_000_000
    expect(
      decideTimerTransitionAction(
        { status: 'paused', pauseReason: 'idle', pausedAt: backdated },
        true,
        backdated + 30_000
      )
    ).toEqual({
      action: 'close',
      closedAtMs: backdated,
      reason: 'idle_paused'
    })

    expect(
      decideTimerTransitionAction(
        { status: 'stopped', pauseReason: null, pausedAt: null },
        true,
        backdated + 5_000
      )
    ).toEqual({
      action: 'close',
      closedAtMs: backdated + 5_000,
      reason: 'stopped'
    })

    expect(
      decideTimerTransitionAction(
        { status: 'running', pauseReason: null, pausedAt: null },
        true,
        backdated
      )
    ).toEqual({ action: 'none' })

    expect(computeSessionActiveSeconds(1000, 6500)).toBe(5)
    expect(computeSessionActiveSeconds(5000, 3000)).toBe(0)
  })

  it('only schedules session follow-up sync when at least one session was accepted or rejected', () => {
    // Old server / memory fallback / server-side session error: neither array is returned.
    expect(shouldScheduleSessionFollowUp([], [], true)).toBe(false)
    expect(shouldScheduleSessionFollowUp([], [], false)).toBe(false)

    // Accepted or rejected wording from the server, but no pending sessions remain.
    expect(shouldScheduleSessionFollowUp(['s1'], [], false)).toBe(false)
    expect(shouldScheduleSessionFollowUp([], ['s2'], false)).toBe(false)

    // Server understood the batch and another page of sessions is waiting.
    expect(shouldScheduleSessionFollowUp(['s1'], [], true)).toBe(true)
    expect(shouldScheduleSessionFollowUp([], ['s2'], true)).toBe(true)
    expect(shouldScheduleSessionFollowUp(['s1'], ['s2'], true)).toBe(true)
  })

  it('formats task durations cleanly with emptyAsDash support and sanitizes integer inputs', () => {
    expect(formatTaskDuration(0)).toBe('0m')
    expect(formatTaskDuration(0, { emptyAsDash: true })).toBe('—')
    expect(formatTaskDuration(1800)).toBe('30m')
    expect(formatTaskDuration(2700)).toBe('45m')
    expect(formatTaskDuration(3600)).toBe('1h 0m')
    expect(formatTaskDuration(7200)).toBe('2h 0m')
    expect(formatTaskDuration(7500)).toBe('2h 5m')

    expect(sanitizeIntegerInput('2e+-1', 999)).toBe('21')
    expect(sanitizeIntegerInput('90', 59)).toBe('59')
    expect(sanitizeIntegerInput('', 59)).toBe('')
  })
})
