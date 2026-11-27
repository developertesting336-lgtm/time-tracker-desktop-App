import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.mock('electron', () => ({
  app: {
    getPath: () => ''
  },
  BrowserWindow: {
    getAllWindows: () => []
  },
  net: {
    fetch: vi.fn()
  },
  safeStorage: {
    isEncryptionAvailable: () => false,
    encryptString: (s: string) => Buffer.from(s),
    decryptString: (b: Buffer) => b.toString()
  }
}))

vi.mock('../src/main/timerService', () => ({
  onEntryFinalized: vi.fn(),
  onTimerStateChange: vi.fn(),
  getTimerState: () => ({ status: 'stopped' })
}))

import { _setSyncWorkerDepsForTest, runSync, getSyncState } from '../src/main/syncWorker'

import type { TimeEntryWithSegments } from '../src/main/db'

const makeEntry = (id: string): TimeEntryWithSegments => ({
  id,
  project_id: 'personal_user-1',
  user_id: 'user-1',
  started_at: 1000,
  ended_at: 2000,
  duration_ms: 1000,
  accumulated_ms: 1000,
  status: 'stopped' as const,
  pause_reason: null,
  paused_at: null,
  last_heartbeat_at: 2000,
  recovered: 0,
  idle_seconds: 0,
  sync_status: 'pending' as const,
  sync_attempts: 0,
  last_error: null,
  created_at: 1000,
  updated_at: 2000,
  segments: []
})

describe('syncWorker user-token tests', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(() => {
    _setSyncWorkerDepsForTest(undefined)
  })

  it('is a silent no-op when not authenticated', async () => {
    const fetchMock = vi.fn()
    _setSyncWorkerDepsForTest({
      getAuthStatus: () => ({ authenticated: false, user: null }),
      fetchFn: fetchMock as unknown as typeof fetch,
      getSyncStats: () => ({ pendingCount: 0, failedCount: 0, syncedCount: 0, lastSyncedAt: null }),
      broadcastSyncState: () => {}
    })

    await runSync()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('pushes pending entries with Bearer token, ignores flagged field, and refreshes projects', async () => {
    const synced: string[] = []
    const failed: Array<{ id: string; error: string }> = []
    let refreshed = 0
    const fetchMock = vi.fn().mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
        success: true,
        accepted_ids: ['e-1'],
        rejected: [{ id: 'e-2', error: 'bad' }],
        flagged: ['e-1']
      })
    })

    _setSyncWorkerDepsForTest({
      getAuthStatus: () => ({ authenticated: true, user: { id: 'user-1' } }),
      getServerUrl: () => 'http://localhost:3000',
      getAccessToken: async () => 'access-tok-1',
      getPendingClosedEntries: vi
        .fn()
        .mockReturnValueOnce([makeEntry('e-1'), makeEntry('e-2')])
        .mockReturnValueOnce([]),
      getPendingInputBuckets: () => [],
      markEntriesSynced: (ids) => synced.push(...ids),
      markEntriesFailed: (items) => failed.push(...items),
      getSyncStats: () => ({ pendingCount: 0, failedCount: 1, syncedCount: 1, lastSyncedAt: 2000 }),
      refreshProjects: async () => {
        refreshed += 1
      },
      fetchFn: fetchMock as unknown as typeof fetch,
      broadcastSyncState: () => {}
    })

    await runSync()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe('Bearer access-tok-1')
    expect(synced).toEqual(['e-1'])
    expect(failed).toEqual([{ id: 'e-2', error: 'bad' }])
    expect(refreshed).toBe(1)
  })

  it('on 401 from /api/sync/push, force-refreshes once and retries; marks session expired if retry also 401', async () => {
    const synced: string[] = []
    let expiredCalls = 0
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, status: 401, text: async () => 'Unauthorized' })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ success: true, accepted_ids: ['e-1'], rejected: [] })
      })

    _setSyncWorkerDepsForTest({
      getAuthStatus: () => ({ authenticated: true, user: { id: 'user-1' } }),
      getServerUrl: () => 'http://localhost:3000',
      getAccessToken: async () => 'stale-tok',
      forceRefreshAccessToken: async () => 'fresh-tok',
      markSessionExpired: () => {
        expiredCalls += 1
      },
      getPendingClosedEntries: vi
        .fn()
        .mockReturnValueOnce([makeEntry('e-1')])
        .mockReturnValueOnce([]),
      getPendingInputBuckets: () => [],
      markEntriesSynced: (ids) => synced.push(...ids),
      markEntriesFailed: () => {},
      getSyncStats: () => ({ pendingCount: 0, failedCount: 0, syncedCount: 1, lastSyncedAt: 2000 }),
      refreshProjects: async () => {},
      fetchFn: fetchMock as unknown as typeof fetch,
      broadcastSyncState: () => {}
    })

    await runSync()
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(fetchMock.mock.calls[1][1].headers.Authorization).toBe('Bearer fresh-tok')
    expect(synced).toEqual(['e-1'])
    expect(expiredCalls).toBe(0)

    // Now test retry also returning 401 -> markSessionExpired called
    fetchMock.mockReset()
    fetchMock
      .mockResolvedValueOnce({ ok: false, status: 401, text: async () => 'Unauthorized' })
      .mockResolvedValueOnce({ ok: false, status: 401, text: async () => 'Unauthorized' })

    _setSyncWorkerDepsForTest({
      getAuthStatus: () => ({ authenticated: true, user: { id: 'user-1' } }),
      getServerUrl: () => 'http://localhost:3000',
      getAccessToken: async () => 'stale-tok',
      forceRefreshAccessToken: async () => 'still-bad-tok',
      markSessionExpired: () => {
        expiredCalls += 1
      },
      getPendingClosedEntries: () => [makeEntry('e-1')],
      getPendingInputBuckets: () => [],
      markEntriesSynced: () => {},
      markEntriesFailed: () => {},
      getSyncStats: () => ({ pendingCount: 1, failedCount: 0, syncedCount: 0, lastSyncedAt: null }),
      refreshProjects: async () => {},
      fetchFn: fetchMock as unknown as typeof fetch,
      broadcastSyncState: () => {}
    })

    await runSync()
    expect(expiredCalls).toBe(1)
    expect(getSyncState().lastError).toMatch(/expired/i)
  })
})
