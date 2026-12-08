import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'

vi.mock('electron', () => ({
  net: { fetch: vi.fn() },
  powerMonitor: { on: vi.fn(), removeListener: vi.fn() }
}))

vi.mock('../src/main/db', () => ({
  getPendingEntriesForSync: vi.fn(() => []),
  getPendingInputBuckets: vi.fn(() => []),
  markEntriesSynced: vi.fn(),
  markEntriesFailed: vi.fn(),
  markInputBucketsSynced: vi.fn(),
  markInputBucketsFailed: vi.fn(),
  getSyncStats: vi.fn(() => ({ pendingCount: 0, failedCount: 0, syncedCount: 0, lastSyncedAt: null }))
}))

vi.mock('../src/main/auth', () => ({
  getAuthStatus: vi.fn(),
  getAccessToken: vi.fn(),
  forceRefreshAccessToken: vi.fn(),
  getServerUrl: vi.fn(() => 'http://localhost:3000'),
  markSessionExpired: vi.fn(),
  markAccountBlocked: vi.fn(),
  isAccountBlockedResponse: vi.fn(async () => false)
}))

vi.mock('../src/main/safeSend', () => ({
  broadcastToWindows: vi.fn()
}))

vi.mock('../src/main/timerService', () => ({
  getTimerState: vi.fn(() => ({ status: 'stopped' })),
  onEntryFinalized: vi.fn(),
  onTimerStateChange: vi.fn()
}))

vi.mock('../src/main/projectsService', () => ({
  refreshProjects: vi.fn(async () => {})
}))

import { _setSyncWorkerDepsForTest, runFreshSync, runSync } from '../src/main/syncWorker'

describe('runFreshSync ordering', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    _setSyncWorkerDepsForTest()
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('waits for an in-flight sync AND the queued slow follow-up sync without starting a second concurrent sync', async () => {
    let callCount = 0
    let activeCount = 0
    let maxConcurrent = 0
    let pendingEntries = [
      {
        id: 'entry-1',
        project_id: null,
        started_at: 1_700_000_000_000,
        ended_at: null,
        duration_ms: 0,
        accumulated_ms: 0,
        status: 'running',
        pause_reason: null,
        paused_at: null,
        last_heartbeat_at: 1_700_000_000_000,
        recovered: 0,
        created_at: 1_700_000_000_000,
        updated_at: 1_700_000_000_000,
        segments: []
      }
    ]

    _setSyncWorkerDepsForTest({
      getAuthStatus: () => ({
        authenticated: true,
        user: { id: 'user-1', email: 'u@example.com', name: 'User', role: 'user' },
        mustChangePassword: false,
        serverUrl: 'http://localhost:3000',
        sessionExpired: false,
        encryptionAvailable: true
      }),
      getAccessToken: async () => 'token-1',
      getServerUrl: () => 'http://localhost:3000',
      getPendingClosedEntries: () => pendingEntries as never,
      markEntriesSynced: () => {
        if (callCount >= 2) {
          pendingEntries = []
        }
      },
      getPendingInputBuckets: () => [],
      fetchFn: vi.fn(async () => {
        callCount += 1
        activeCount += 1
        maxConcurrent = Math.max(maxConcurrent, activeCount)
        const delayMs = callCount === 1 ? 100 : 5000
        await new Promise((resolve) => setTimeout(resolve, delayMs))
        activeCount -= 1
        return new Response(JSON.stringify({ accepted_ids: ['entry-1'], rejected: [], flagged: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        })
      })
    })

    // Start first sync
    const first = runSync()
    await vi.advanceTimersByTimeAsync(10)

    // Call runFreshSync while first sync is in flight
    let freshResolved = false
    const fresh = runFreshSync().then(() => {
      freshResolved = true
    })

    // Finish first sync (100ms total); queued follow-up is slow (5000ms), so fresh must NOT resolve yet
    await vi.advanceTimersByTimeAsync(100)
    await first
    expect(callCount).toBe(2)
    expect(freshResolved).toBe(false)
    expect(maxConcurrent).toBe(1)

    // Advance partway through follow-up (2000ms) -> still not resolved
    await vi.advanceTimersByTimeAsync(2000)
    expect(freshResolved).toBe(false)

    // Finish follow-up (remaining 3000ms) -> now runFreshSync resolves
    await vi.advanceTimersByTimeAsync(3100)
    await fresh
    expect(freshResolved).toBe(true)
    expect(callCount).toBe(2)
    expect(maxConcurrent).toBe(1)
  })

  it('runs one sync and resolves when no sync is in flight', async () => {
    let callCount = 0

    _setSyncWorkerDepsForTest({
      getAuthStatus: () => ({
        authenticated: true,
        user: { id: 'user-1', email: 'u@example.com', name: 'User', role: 'user' },
        mustChangePassword: false,
        serverUrl: 'http://localhost:3000',
        sessionExpired: false,
        encryptionAvailable: true
      }),
      getAccessToken: async () => 'token-1',
      getServerUrl: () => 'http://localhost:3000',
      getPendingClosedEntries: () =>
        [
          {
            id: 'entry-1',
            project_id: null,
            started_at: 1_700_000_000_000,
            ended_at: null,
            duration_ms: 0,
            accumulated_ms: 0,
            status: 'running',
            pause_reason: null,
            paused_at: null,
            last_heartbeat_at: 1_700_000_000_000,
            recovered: 0,
            created_at: 1_700_000_000_000,
            updated_at: 1_700_000_000_000,
            segments: []
          }
        ] as never,
      getPendingInputBuckets: () => [],
      fetchFn: vi.fn(async () => {
        callCount += 1
        await new Promise((resolve) => setTimeout(resolve, 200))
        return new Response(JSON.stringify({ accepted_ids: ['entry-1'], rejected: [], flagged: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        })
      })
    })

    let resolved = false
    const p = runFreshSync().then(() => {
      resolved = true
    })
    await vi.advanceTimersByTimeAsync(100)
    expect(resolved).toBe(false)
    await vi.advanceTimersByTimeAsync(150)
    await p
    expect(resolved).toBe(true)
    expect(callCount).toBe(1)
  })
})
