import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'

vi.mock('electron', () => ({
  app: { getPath: vi.fn(() => os.tmpdir()), isPackaged: false },
  net: { fetch: vi.fn() },
  Notification: { isSupported: vi.fn(() => false) },
  desktopCapturer: { getSources: vi.fn() },
  safeStorage: {
    isEncryptionAvailable: vi.fn(() => true),
    encryptString: vi.fn((s: string) => Buffer.from(`enc:${s}`, 'utf8')),
    decryptString: vi.fn((b: Buffer) => b.toString('utf8').replace(/^enc:/, ''))
  },
  screen: {
    getCursorScreenPoint: vi.fn(() => ({ x: 100, y: 100 })),
    getDisplayNearestPoint: vi.fn(() => ({ id: 1, size: { width: 1920, height: 1080 } })),
    getPrimaryDisplay: vi.fn(() => ({ id: 1, size: { width: 1920, height: 1080 } }))
  }
}))

vi.mock('../src/main/auth', () => ({
  getAuthStatus: vi.fn(),
  getServerUrl: vi.fn(() => 'http://localhost:3000'),
  getAccessToken: vi.fn(),
  forceRefreshAccessToken: vi.fn(),
  markSessionExpired: vi.fn()
}))

vi.mock('../src/main/safeSend', () => ({
  broadcastToWindows: vi.fn()
}))

vi.mock('../src/main/timerService', () => ({
  getTimerState: vi.fn(),
  onTimerStateChange: vi.fn(() => () => {})
}))

vi.mock('../src/main/syncWorker', () => ({
  runSync: vi.fn(async () => {}),
  runFreshSync: vi.fn(async () => {}),
  onSyncSuccess: vi.fn(() => () => {})
}))

vi.mock('../src/main/db', () => ({
  getEntryById: vi.fn(() => null),
  getSetting: vi.fn(() => '[]'),
  setSetting: vi.fn(),
  insertOfflineScreenshot: vi.fn(),
  listOfflineScreenshotsForUser: vi.fn(() => []),
  listAllOfflineScreenshots: vi.fn(() => []),
  updateOfflineScreenshotAttempt: vi.fn(),
  deleteOfflineScreenshotById: vi.fn(),
  deleteAllOfflineScreenshots: vi.fn(() => [])
}))

import {
  _setScreenshotServiceDepsForTest,
  AUTO_CAPTURE_TEST_MIN_MS,
  cleanupOfflineScreenshotOrphans,
  clearScreenshotState,
  drainOfflineScreenshotQueue,
  initScreenshotMonitor,
  OFFLINE_QUEUE_MAX_AGE_MS,
  refreshScreenshotSettings,
  stopScreenshotMonitor
} from '../src/main/services/screenshotService'
import type { OfflineScreenshotRecord } from '../src/main/db'
import type { TimerState } from '../src/main/timerService'

const USER_A = '22222222-2222-4222-8222-222222222222'
const USER_B = '99999999-9999-4999-8999-999999999999'
const ENTRY_ID = '33333333-3333-4333-8333-333333333333'

function makeRunningTimer(startedAt: number): TimerState {
  return {
    status: 'running',
    entryId: ENTRY_ID,
    projectId: 'proj-1',
    startedAt,
    accumulatedMs: 0,
    elapsedSeconds: 10,
    pauseReason: null,
    pausedAt: null,
    lastHeartbeatAt: startedAt + 10_000
  }
}

describe('offline automatic screenshot queue', () => {
  let tempDir: string
  let queueRows: Map<string, OfflineScreenshotRecord>
  let settingsStore: Map<string, string>

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'offline-shots-'))
    queueRows = new Map()
    settingsStore = new Map()
  })

  afterEach(() => {
    stopScreenshotMonitor()
    vi.useRealTimers()
    vi.restoreAllMocks()
    fs.rmSync(tempDir, { recursive: true, force: true })
  })

  function makeQueueDeps(overrides: {
    userId?: string
    authenticated?: boolean
    nowMs?: () => number
    fetchFn?: (url: string, init?: RequestInit) => Promise<Response>
    onSyncSuccessFn?: (cb: () => void) => () => void
    captureBuffer?: Buffer
  }) {
    const getNow = overrides.nowMs ?? (() => Date.parse('2026-12-08T10:00:00.000Z'))
    const userId = overrides.userId ?? USER_A
    const authenticated = overrides.authenticated ?? true
    return {
      getAuthStatus: () => ({
        authenticated,
        user: authenticated
          ? { id: userId, email: 'u@example.com', name: 'User', role: 'user' as const }
          : null
      }),
      getServerUrl: () => 'http://localhost:3000',
      getAccessToken: vi.fn(async () => 'tok-1'),
      forceRefreshAccessToken: vi.fn(async () => 'tok-1'),
      getTimerState: () => makeRunningTimer(getNow() - 60_000),
      onTimerStateChange: () => () => {},
      getUserDataPath: () => tempDir,
      getSetting: (k: string, d: string) => settingsStore.get(k) ?? d,
      setSetting: (k: string, v: string) => {
        settingsStore.set(k, v)
      },
      safeStorageApi: {
        isEncryptionAvailable: () => true,
        encryptString: (s: string) => Buffer.from(`enc:${s}`, 'utf8'),
        decryptString: (b: Buffer) => b.toString('utf8').replace(/^enc:/, '')
      },
      insertOfflineScreenshot: (rec: OfflineScreenshotRecord) => {
        queueRows.set(rec.id, { ...rec })
      },
      listOfflineScreenshotsForUser: (uid: string) =>
        Array.from(queueRows.values())
          .filter((r) => r.user_id === uid)
          .sort((a, b) => a.created_at - b.created_at),
      listAllOfflineScreenshots: () =>
        Array.from(queueRows.values()).sort((a, b) => a.created_at - b.created_at),
      updateOfflineScreenshotAttempt: (id: string, attempts: number, nextAttemptAt: number) => {
        const row = queueRows.get(id)
        if (row) queueRows.set(id, { ...row, attempts, next_attempt_at: nextAttemptAt })
      },
      deleteOfflineScreenshotById: (id: string) => {
        queueRows.delete(id)
      },
      deleteAllOfflineScreenshots: () => {
        const all = Array.from(queueRows.values())
        queueRows.clear()
        return all
      },
      onSyncSuccess: overrides.onSyncSuccessFn ?? (() => () => {}),
      runSync: vi.fn(async () => {}),
      fetchFn: overrides.fetchFn ?? vi.fn(async () => new Response('{}', { status: 200 })),
      captureDisplay: vi.fn(async () => ({
        buffer: overrides.captureBuffer ?? Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x01, 0x02]),
        width: 1280,
        height: 720,
        capturedAt: new Date(getNow()).toISOString()
      })),
      now: getNow,
      randomFn: () => 0,
      isPackaged: () => false,
      getEnv: (k: string) => (k === 'AUTO_SCREENSHOT_TEST_MODE' ? 'true' : undefined),
      notifyAutoCapture: vi.fn()
    }
  }

  it('queues one encrypted item offline, uploads it once on sync reconnect with stored captured_at, and removes file & row', async () => {
    let nowMs = Date.parse('2026-12-08T10:00:00.000Z')
    let isOnline = false
    let syncSuccessCb: (() => void) | null = null
    const uploadedRequests: Array<{ id: string; capturedAt: string | null }> = []

    const fetchFn = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes('/api/screenshots/requests/pending')) {
        return new Response(JSON.stringify({ requests: [] }), { status: 200 })
      }
      if (init?.method === 'POST' && url.includes('/api/screenshots/')) {
        if (!isOnline) {
          throw new Error('net::ERR_INTERNET_DISCONNECTED')
        }
        const parsedUrl = new URL(url)
        const id = parsedUrl.pathname.split('/').pop() ?? ''
        uploadedRequests.push({
          id,
          capturedAt: parsedUrl.searchParams.get('captured_at')
        })
        return new Response(JSON.stringify({ screenshot: { id } }), { status: 201 })
      }
      return new Response('{}', { status: 200 })
    })

    _setScreenshotServiceDepsForTest(
      makeQueueDeps({
        nowMs: () => nowMs,
        fetchFn,
        onSyncSuccessFn: (cb) => {
          syncSuccessCb = cb
          return () => {
            syncSuccessCb = null
          }
        }
      })
    )

    initScreenshotMonitor()
    await vi.advanceTimersByTimeAsync(AUTO_CAPTURE_TEST_MIN_MS)
    await vi.waitFor(() => expect(queueRows.size).toBe(1))

    const queuedItem = Array.from(queueRows.values())[0]
    expect(fs.existsSync(queuedItem.file_path)).toBe(true)
    // File on disk is encrypted (must not start with raw JPEG header FF D8 FF)
    const diskBytes = fs.readFileSync(queuedItem.file_path)
    expect(diskBytes.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))).toBe(false)

    // Cap accounting: capture timestamp recorded at capture time (1/6)
    const timestamps = JSON.parse(settingsStore.get('auto_capture_timestamps') ?? '[]')
    expect(timestamps).toHaveLength(1)

    // Advance clock 30 min and reconnect; drain must upload stored captured_at unchanged
    nowMs += 30 * 60_000
    isOnline = true
    syncSuccessCb?.()

    await vi.waitFor(() => expect(uploadedRequests).toHaveLength(1))
    expect(uploadedRequests[0]).toEqual({
      id: queuedItem.id,
      capturedAt: queuedItem.captured_at
    })
    await vi.waitFor(() => expect(queueRows.size).toBe(0))
    expect(fs.existsSync(queuedItem.file_path)).toBe(false)
  })

  it('401 keeps the item for retry and 400 drops it', async () => {
    const nowMs = Date.parse('2026-12-08T10:00:00.000Z')
    let mode: 'offline' | '401' | '400' = 'offline'

    const fetchFn = vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'POST' && url.includes('/api/screenshots/')) {
        if (mode === 'offline') throw new Error('offline')
        return new Response(JSON.stringify({ error: mode === '401' ? 'unauthorized' : 'bad_request' }), {
          status: mode === '401' ? 401 : 400
        })
      }
      return new Response('{}', { status: 200 })
    })

    _setScreenshotServiceDepsForTest({
      ...makeQueueDeps({
        nowMs: () => nowMs,
        fetchFn
      }),
      random: () => 0
    })

    // Seed an encrypted queued item via offline capture
    initScreenshotMonitor()
    await vi.advanceTimersByTimeAsync(AUTO_CAPTURE_TEST_MIN_MS)
    await vi.waitFor(() => expect(queueRows.size).toBe(1))
    const item = Array.from(queueRows.values())[0]

    // Drain on 401 -> item is kept with attempts=1
    mode = '401'
    await drainOfflineScreenshotQueue()
    expect(queueRows.size).toBe(1)
    expect(queueRows.get(item.id)?.attempts).toBe(1)
    expect(fs.existsSync(item.file_path)).toBe(true)

    // Reset next_attempt_at and drain on 400 -> item is dropped
    queueRows.set(item.id, { ...queueRows.get(item.id)!, next_attempt_at: 0 })
    mode = '400'
    await drainOfflineScreenshotQueue()
    expect(queueRows.size).toBe(0)
    expect(fs.existsSync(item.file_path)).toBe(false)
  })

  it('prunes over-age (>24h) and over-limit (oldest evicted) items, and purges on logout / user switch', async () => {
    let nowMs = Date.parse('2026-12-08T10:00:00.000Z')
    let uploadAttempts = 0
    const fetchFn = vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'POST' && url.includes('/api/screenshots/')) {
        uploadAttempts += 1
      }
      throw new Error('offline')
    })

    _setScreenshotServiceDepsForTest({
      ...makeQueueDeps({
        nowMs: () => nowMs,
        fetchFn
      }),
      random: () => 0
    })

    // Pre-seed 1 expired item (>24h old)
    const dir = path.join(tempDir, 'offline-screenshots')
    fs.mkdirSync(dir, { recursive: true })
    const expiredPath = path.join(dir, 'expired-1.enc')
    fs.writeFileSync(expiredPath, Buffer.from('dummy'))
    queueRows.set('expired-1', {
      id: 'expired-1',
      user_id: USER_A,
      entry_id: ENTRY_ID,
      captured_at: new Date(nowMs - OFFLINE_QUEUE_MAX_AGE_MS - 1000).toISOString(),
      width: 1280,
      height: 720,
      byte_size: 5,
      file_path: expiredPath,
      created_at: nowMs - OFFLINE_QUEUE_MAX_AGE_MS - 1000,
      attempts: 0,
      next_attempt_at: 0
    })

    // Enqueue 11 new items (default cap when settings not loaded is 10) -> oldest evicted, expired pruned
    // Advance 15 min per iteration so the 6/hr rolling cap does not block captures while staying < 24h
    initScreenshotMonitor()
    for (let i = 0; i < 11; i += 1) {
      const oldestBefore = i === 10 ? Array.from(queueRows.keys())[0] : null
      nowMs += 15 * 60_000
      await vi.advanceTimersByTimeAsync(AUTO_CAPTURE_TEST_MIN_MS)
      await vi.waitFor(() => expect(uploadAttempts).toBe(i + 1))
      await vi.waitFor(() => expect(queueRows.size).toBe(Math.min(i + 1, 10)))
      if (oldestBefore) {
        await vi.waitFor(() => expect(queueRows.has(oldestBefore)).toBe(false))
      }
      await vi.waitFor(() => expect(fs.readdirSync(dir)).toHaveLength(Math.min(i + 1, 10)))
      // Flush microtasks so executeAutoCaptureOnce finally() schedules the next timer before next iteration
      await new Promise<void>((r) => setImmediate(r))
    }

    await vi.waitFor(() => expect(queueRows.size).toBe(10))
    expect(queueRows.has('expired-1')).toBe(false)
    expect(fs.existsSync(expiredPath)).toBe(false)

    // Logout (clearScreenshotState) purges all files & rows
    clearScreenshotState()
    await vi.waitFor(() => expect(queueRows.size).toBe(0))
    await vi.waitFor(() => expect(fs.readdirSync(dir)).toHaveLength(0))

    // Re-seed for USER_A, then switch to USER_B -> refreshScreenshotSettings purges USER_A's queue
    let currentUser = USER_A
    _setScreenshotServiceDepsForTest({
      ...makeQueueDeps({ nowMs: () => nowMs, fetchFn }),
      getAuthStatus: () => ({
        authenticated: true,
        user: { id: currentUser, email: 'u@example.com', name: 'User', role: 'user' as const }
      })
    })
    await refreshScreenshotSettings() // sets cachedUserId = USER_A
    const userAPath = path.join(dir, 'user-a-shot.enc')
    fs.writeFileSync(userAPath, Buffer.from('dummy'))
    queueRows.set('user-a-shot', {
      id: 'user-a-shot',
      user_id: USER_A,
      entry_id: ENTRY_ID,
      captured_at: new Date(nowMs).toISOString(),
      width: 1280,
      height: 720,
      byte_size: 5,
      file_path: userAPath,
      created_at: nowMs,
      attempts: 0,
      next_attempt_at: 0
    })

    currentUser = USER_B
    await refreshScreenshotSettings()
    await vi.advanceTimersByTimeAsync(10)
    expect(queueRows.size).toBe(0)
    expect(fs.existsSync(userAPath)).toBe(false)
  })

  it('cleans up orphan files and missing-file rows on startup, skips different user items, and deduplicates simultaneous drains', async () => {
    const nowMs = Date.parse('2026-12-08T10:00:00.000Z')
    let uploadCalls = 0

    const fetchFn = vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'POST' && url.includes('/api/screenshots/')) {
        uploadCalls += 1
        await new Promise((r) => setTimeout(r, 50))
        return new Response(JSON.stringify({ screenshot: { id: 'ok' } }), { status: 201 })
      }
      return new Response('{}', { status: 200 })
    })

    _setScreenshotServiceDepsForTest(
      makeQueueDeps({
        userId: USER_B,
        nowMs: () => nowMs,
        fetchFn
      })
    )

    const dir = path.join(tempDir, 'offline-screenshots')
    fs.mkdirSync(dir, { recursive: true })
    const orphanFile = path.join(dir, 'orphan.enc')
    fs.writeFileSync(orphanFile, Buffer.from('orphan'))
    queueRows.set('missing-file-row', {
      id: 'missing-file-row',
      user_id: USER_B,
      entry_id: ENTRY_ID,
      captured_at: new Date(nowMs).toISOString(),
      width: 1280,
      height: 720,
      byte_size: 5,
      file_path: path.join(dir, 'does-not-exist.enc'),
      created_at: nowMs,
      attempts: 0,
      next_attempt_at: 0
    })

    await cleanupOfflineScreenshotOrphans()
    expect(fs.existsSync(orphanFile)).toBe(false)
    expect(queueRows.has('missing-file-row')).toBe(false)

    // Queue an item for USER_A while offline -> must not be drained for USER_B
    let isOffline = true
    let activeUser = USER_A
    const fetchFnUserA = vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'POST' && url.includes('/api/screenshots/')) {
        if (isOffline) throw new Error('offline')
        uploadCalls += 1
        await new Promise((r) => setTimeout(r, 50))
        return new Response(JSON.stringify({ screenshot: { id: 'ok' } }), { status: 201 })
      }
      return new Response('{}', { status: 200 })
    })
    _setScreenshotServiceDepsForTest({
      ...makeQueueDeps({
        userId: USER_A,
        nowMs: () => nowMs,
        fetchFn: fetchFnUserA
      }),
      getAuthStatus: () => ({
        authenticated: true,
        user: { id: activeUser, email: 'u@example.com', name: 'User', role: 'user' as const },
        mustChangePassword: false,
        serverUrl: 'http://localhost:3000',
        sessionExpired: false,
        encryptionAvailable: true
      })
    })
    initScreenshotMonitor()
    await vi.advanceTimersByTimeAsync(AUTO_CAPTURE_TEST_MIN_MS)
    await vi.waitFor(() => expect(queueRows.size).toBe(1))
    isOffline = false

    // Switch active auth to USER_B without purging (simulating multi-user DB check) -> USER_A item skipped
    stopScreenshotMonitor()
    activeUser = USER_B
    await drainOfflineScreenshotQueue()
    expect(uploadCalls).toBe(0)
    expect(queueRows.size).toBe(1)

    // Switch back to USER_A and run two simultaneous drains -> uploads exactly once
    activeUser = USER_A
    const p1 = drainOfflineScreenshotQueue()
    const p2 = drainOfflineScreenshotQueue()
    await vi.waitFor(() => expect(uploadCalls).toBe(1))
    await vi.advanceTimersByTimeAsync(100)
    await Promise.all([p1, p2])
    expect(uploadCalls).toBe(1)
    expect(queueRows.size).toBe(0)
  })
})
