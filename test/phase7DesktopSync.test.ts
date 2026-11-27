import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

let mockUserDataDir = ''

vi.mock('electron', () => ({
  app: {
    getPath: () => mockUserDataDir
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

vi.mock('../src/main/activityPoller', () => ({
  onTimerPause: vi.fn(),
  onTimerResume: vi.fn()
}))

vi.mock('../src/main/services/inputTracker', () => ({
  safeOnTimerPause: vi.fn(),
  safeOnTimerResume: vi.fn()
}))

import {
  getDb,
  closeDb,
  setSetting,
  saveTimeEntry,
  getEntryById,
  updateHeartbeat,
  insertInputBucket,
  getPendingEntriesForSync,
  getPendingInputBuckets,
  markEntriesSynced,
  markEntriesFailed,
  markInputBucketsSynced,
  markInputBucketsFailed,
  getSyncStats,
  MAX_BUCKET_SYNC_ATTEMPTS
} from '../src/main/db'
import {
  initTimerService,
  startTimer,
  pauseTimer,
  resumeTimer,
  stopTimer
} from '../src/main/timerService'
import {
  _setSyncWorkerDepsForTest,
  runSync,
  resetBackoffAndTrigger,
  flushSyncOnQuit
} from '../src/main/syncWorker'

describe('Phase 7 desktop sync (fakes)', () => {
  beforeEach(() => {
    mockUserDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tt-p7-sync-'))
    getDb()
    setSetting('current_user_id', 'user-1')
  })

  afterEach(() => {
    stopTimer()
    _setSyncWorkerDepsForTest(undefined)
    closeDb()
    fs.rmSync(mockUserDataDir, { recursive: true, force: true })
    vi.restoreAllMocks()
  })

  it('bumps updated_at and marks sync_status pending on start, heartbeat, pause, resume, and stop', async () => {
    const started = startTimer('proj_1')
    const entryId = started.entryId!
    const e1 = getEntryById(entryId)!
    expect(e1.status).toBe('running')
    expect(e1.sync_status).toBe('pending')

    // Simulate open entry synced
    markEntriesSynced([entryId])
    expect(getEntryById(entryId)!.sync_status).toBe('synced')

    await new Promise((r) => setTimeout(r, 15))
    updateHeartbeat(entryId, Date.now())
    const eHb = getEntryById(entryId)!
    expect(eHb.sync_status).toBe('pending')
    expect(eHb.updated_at).toBeGreaterThan(e1.updated_at)

    markEntriesSynced([entryId])
    await new Promise((r) => setTimeout(r, 15))
    pauseTimer('manual')
    const ePaused = getEntryById(entryId)!
    expect(ePaused.status).toBe('paused')
    expect(ePaused.sync_status).toBe('pending')
    expect(ePaused.updated_at).toBeGreaterThan(eHb.updated_at)

    markEntriesSynced([entryId])
    await new Promise((r) => setTimeout(r, 15))
    resumeTimer()
    const eResumed = getEntryById(entryId)!
    expect(eResumed.status).toBe('running')
    expect(eResumed.sync_status).toBe('pending')
    expect(eResumed.updated_at).toBeGreaterThan(ePaused.updated_at)

    markEntriesSynced([entryId])
    await new Promise((r) => setTimeout(r, 15))
    stopTimer()
    const eStopped = getEntryById(entryId)!
    expect(eStopped.status).toBe('stopped')
    expect(eStopped.ended_at).not.toBeNull()
    expect(eStopped.sync_status).toBe('pending')
    expect(eStopped.updated_at).toBeGreaterThan(eResumed.updated_at)
  }, 20_000)

  it('pushes open running/paused entries with ended_at null and duration_ms null, then updates when stopped', async () => {
    const started = startTimer('proj_1')
    const entryId = started.entryId!

    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ success: true, accepted_ids: [entryId], rejected: [] })
    })

    _setSyncWorkerDepsForTest({
      getAuthStatus: () => ({ authenticated: true, user: { id: 'user-1' } }),
      getServerUrl: () => 'http://localhost:3000',
      getAccessToken: async () => 'tok-1',
      getPendingClosedEntries: getPendingEntriesForSync,
      getPendingInputBuckets,
      markEntriesSynced,
      markEntriesFailed,
      markInputBucketsSynced,
      markInputBucketsFailed,
      getSyncStats,
      refreshProjects: async () => {},
      fetchFn: fetchMock as unknown as typeof fetch,
      broadcastSyncState: () => {}
    })

    await runSync()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const openPayload = JSON.parse(String(fetchMock.mock.calls[0][1].body))
    expect(openPayload.entries).toHaveLength(1)
    expect(openPayload.entries[0].id).toBe(entryId)
    expect(openPayload.entries[0].status).toBe('running')
    expect(openPayload.entries[0].ended_at).toBeNull()
    expect(openPayload.entries[0].duration_ms).toBeNull()
    expect(openPayload.input_buckets).toBeUndefined()

    // Stop entry -> marks pending with ended_at -> pushes stopped payload
    stopTimer()
    await runSync()
    expect(fetchMock).toHaveBeenCalledTimes(2)
    const stoppedPayload = JSON.parse(String(fetchMock.mock.calls[1][1].body))
    expect(stoppedPayload.entries[0].status).toBe('stopped')
    expect(stoppedPayload.entries[0].ended_at).not.toBeNull()
    expect(typeof stoppedPayload.entries[0].duration_ms).toBe('number')
  }, 20_000)

  it('marks only accepted_input_bucket_ids synced and caps retries on rejected_input_buckets', async () => {
    const started = startTimer('proj_1')
    const entryId = started.entryId!
    stopTimer()

    insertInputBucket({
      id: 'b-ok',
      entry_id: entryId,
      bucket_start: 1_700_000_000_000,
      key_count: 10,
      click_count: 5,
      mouse_active_seconds: 20
    })
    insertInputBucket({
      id: 'b-bad',
      entry_id: entryId,
      bucket_start: 1_700_000_060_000,
      key_count: 3,
      click_count: 1,
      mouse_active_seconds: 5
    })

    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        success: true,
        accepted_ids: [entryId],
        rejected: [],
        accepted_input_bucket_ids: ['b-ok'],
        rejected_input_buckets: [{ id: 'b-bad', error: 'Invalid bucket' }]
      })
    })

    _setSyncWorkerDepsForTest({
      getAuthStatus: () => ({ authenticated: true, user: { id: 'user-1' } }),
      getServerUrl: () => 'http://localhost:3000',
      getAccessToken: async () => 'tok-1',
      getPendingClosedEntries: getPendingEntriesForSync,
      getPendingInputBuckets,
      markEntriesSynced,
      markEntriesFailed,
      markInputBucketsSynced,
      markInputBucketsFailed,
      getSyncStats,
      refreshProjects: async () => {},
      fetchFn: fetchMock as unknown as typeof fetch,
      broadcastSyncState: () => {}
    })

    await runSync()

    // b-ok is synced; b-bad has sync_attempts=1 and is still retryable up to MAX_BUCKET_SYNC_ATTEMPTS
    const db = getDb()
    const okRow = db.prepare('SELECT sync_status FROM input_buckets WHERE id = ?').get('b-ok') as {
      sync_status: string
    }
    expect(okRow.sync_status).toBe('synced')

    for (let i = 1; i < MAX_BUCKET_SYNC_ATTEMPTS; i++) {
      expect(getPendingInputBuckets(500).map((b) => b.id)).toEqual(['b-bad'])
      await runSync()
    }

    // After MAX_BUCKET_SYNC_ATTEMPTS failures, b-bad is no longer returned for retry
    expect(getPendingInputBuckets(500)).toEqual([])
    const badRow = db
      .prepare('SELECT sync_status, sync_attempts, last_error FROM input_buckets WHERE id = ?')
      .get('b-bad') as { sync_status: string; sync_attempts: number; last_error: string }
    expect(badRow.sync_status).toBe('failed')
    expect(badRow.sync_attempts).toBe(MAX_BUCKET_SYNC_ATTEMPTS)
    expect(badRow.last_error).toBe('Invalid bucket')
  }, 20_000)

  it('prevents overlapping syncs and queues at most one follow-up run', async () => {
    const started = startTimer('proj_1')
    const entryId = started.entryId!
    stopTimer()

    let resolveFirst!: () => void
    const firstFetchGate = new Promise<void>((r) => {
      resolveFirst = r
    })

    let callCount = 0
    const fetchMock = vi.fn().mockImplementation(async () => {
      callCount += 1
      if (callCount === 1) {
        await firstFetchGate
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({ success: true, accepted_ids: [entryId], rejected: [] })
      }
    })

    _setSyncWorkerDepsForTest({
      getAuthStatus: () => ({ authenticated: true, user: { id: 'user-1' } }),
      getServerUrl: () => 'http://localhost:3000',
      getAccessToken: async () => 'tok-1',
      getPendingClosedEntries: getPendingEntriesForSync,
      getPendingInputBuckets,
      markEntriesSynced,
      markEntriesFailed,
      markInputBucketsSynced,
      markInputBucketsFailed,
      getSyncStats,
      refreshProjects: async () => {},
      fetchFn: fetchMock as unknown as typeof fetch,
      broadcastSyncState: () => {}
    })

    const p1 = runSync()
    const p2 = runSync()
    const p3 = runSync()

    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    resolveFirst()
    await Promise.all([p1, p2, p3])
    // Wait a tick for queued follow-up run (which sees 0 pending entries and returns without fetching)
    await new Promise((r) => setTimeout(r, 10))
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('offline then online sends exactly once, and flushSyncOnQuit is bounded', async () => {
    const started = startTimer('proj_1')
    const entryId = started.entryId!
    stopTimer()

    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new Error('ENOTFOUND'))
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ success: true, accepted_ids: [entryId], rejected: [] })
      })

    _setSyncWorkerDepsForTest({
      getAuthStatus: () => ({ authenticated: true, user: { id: 'user-1' } }),
      getServerUrl: () => 'http://localhost:3000',
      getAccessToken: async () => 'tok-1',
      getPendingClosedEntries: getPendingEntriesForSync,
      getPendingInputBuckets,
      markEntriesSynced,
      markEntriesFailed,
      markInputBucketsSynced,
      markInputBucketsFailed,
      getSyncStats,
      refreshProjects: async () => {},
      fetchFn: fetchMock as unknown as typeof fetch,
      broadcastSyncState: () => {}
    })

    await runSync()
    expect(getEntryById(entryId)!.sync_status).toBe('pending')

    resetBackoffAndTrigger()
    await new Promise((r) => setTimeout(r, 20))
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(getEntryById(entryId)!.sync_status).toBe('synced')

    // Bounded quit flush never hangs even if fetch never resolves
    saveTimeEntry({
      ...getEntryById(entryId)!,
      sync_status: 'pending',
      updated_at: Date.now()
    })
    fetchMock.mockImplementationOnce(() => new Promise(() => {}))
    const t0 = Date.now()
    await flushSyncOnQuit(50)
    expect(Date.now() - t0).toBeLessThan(1000)
  })

  it('crash-recovered entry gets marked pending with bumped updated_at and pushed', async () => {
    const oldStart = Date.now() - 10 * 60 * 1000
    const oldHeartbeat = Date.now() - 5 * 60 * 1000
    const orphanId = '11111111-1111-4111-8111-111111111111'

    saveTimeEntry({
      id: orphanId,
      project_id: 'proj_1',
      user_id: 'user-1',
      started_at: oldStart,
      ended_at: null,
      duration_ms: 0,
      accumulated_ms: 0,
      status: 'running',
      pause_reason: null,
      paused_at: null,
      last_heartbeat_at: oldHeartbeat,
      recovered: 0,
      sync_status: 'synced',
      sync_attempts: 0,
      last_error: null,
      created_at: oldStart,
      updated_at: oldHeartbeat
    })

    initTimerService()
    const recovered = getEntryById(orphanId)!
    expect(recovered.status).toBe('stopped')
    expect(recovered.recovered).toBe(1)
    expect(recovered.ended_at).toBe(oldHeartbeat)
    expect(recovered.sync_status).toBe('pending')
    expect(recovered.updated_at).toBeGreaterThan(oldHeartbeat)

    const fetchMock = vi.fn().mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({ success: true, accepted_ids: [orphanId], rejected: [] })
    })

    _setSyncWorkerDepsForTest({
      getAuthStatus: () => ({ authenticated: true, user: { id: 'user-1' } }),
      getServerUrl: () => 'http://localhost:3000',
      getAccessToken: async () => 'tok-1',
      getPendingClosedEntries: getPendingEntriesForSync,
      getPendingInputBuckets,
      markEntriesSynced,
      markEntriesFailed,
      markInputBucketsSynced,
      markInputBucketsFailed,
      getSyncStats,
      refreshProjects: async () => {},
      fetchFn: fetchMock as unknown as typeof fetch,
      broadcastSyncState: () => {}
    })

    await runSync()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(getEntryById(orphanId)!.sync_status).toBe('synced')
  })
})
