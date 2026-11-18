import { describe, it, expect } from 'vitest'
import { evaluateRecoveryState } from '../src/shared/recoveryUtils'

describe('recoveryUtils (Bug 6)', () => {
  it('returns no_running_timer when no timer was running', () => {
    const result = evaluateRecoveryState(null, 300, Date.now())
    expect(result.shouldClose).toBe(false)
    expect(result.reason).toBe('no_running_timer')
  })

  it('resumes timer when the app was restarted quickly (gap <= idleThreshold)', () => {
    const now = 1000000
    const entry = {
      id: 'entry-1',
      started_at: 800000,
      last_seen_at: now - 5000 // 5 seconds ago (<= 300s threshold)
    }

    const result = evaluateRecoveryState(entry, 300, now)
    expect(result.shouldClose).toBe(false)
    expect(result.reason).toBe('resumed_quickly')
  })

  it('closes orphaned timer at lastSeenAt when gap exceeds idle threshold (app was closed/PC shut down)', () => {
    const now = 1000000
    const lastSeen = now - 600000 // 10 minutes ago (> 5m threshold)
    const entry = {
      id: 'entry-2',
      started_at: now - 1200000,
      last_seen_at: lastSeen
    }

    const result = evaluateRecoveryState(entry, 300, now)
    expect(result.shouldClose).toBe(true)
    expect(result.closeTimestamp).toBe(lastSeen)
    expect(result.reason).toBe('app_closed')
    expect(result.message).toBe('Timer was stopped because the app was closed')
  })

  it('falls back to started_at if last_seen_at was not yet recorded', () => {
    const now = 1000000
    const started = now - 400000 // > 300s
    const entry = {
      id: 'entry-3',
      started_at: started,
      last_seen_at: null
    }

    const result = evaluateRecoveryState(entry, 300, now)
    expect(result.shouldClose).toBe(true)
    expect(result.closeTimestamp).toBe(started)
    expect(result.reason).toBe('app_closed')
  })
})
