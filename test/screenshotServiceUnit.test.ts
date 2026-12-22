import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import * as os from 'os'

vi.mock('electron', () => ({
  app: { getPath: vi.fn(() => os.tmpdir()) },
  net: { fetch: vi.fn() },
  desktopCapturer: { getSources: vi.fn() },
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

vi.mock('../src/main/syncWorker', () => ({
  runSync: vi.fn(async () => {}),
  runFreshSync: vi.fn(async () => {}),
  onSyncSuccess: vi.fn(() => () => {})
}))

import { desktopCapturer } from 'electron'
import {
  _setScreenshotServiceDepsForTest,
  captureScreenshotForUser,
  deleteAllScreenshotsForUser,
  initScreenshotMonitor,
  isScreenshotLimitReachedForCurrentUser,
  pollPendingCaptureCommandsOnce,
  stopScreenshotMonitor
} from '../src/main/services/screenshotService'
import type { TimerState } from '../src/main/timerService'

const ADMIN_ID = '11111111-1111-4111-8111-111111111111'
const EMP_ID = '22222222-2222-4222-8222-222222222222'
const ENTRY_ID = '33333333-3333-4333-8333-333333333333'
const CMD_ID = '44444444-4444-4444-8444-444444444444'
const FAKE_JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10])

describe('admin-controlled silent screenshot capture', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(() => {
    _setScreenshotServiceDepsForTest()
  })

  it('does not capture automatically when no admin command exists, and captures exactly once per command', async () => {
    let timerState: TimerState = {
      entryId: ENTRY_ID,
      projectId: null,
      startedAt: 1_700_000_000_000,
      accumulatedMs: 0,
      status: 'running',
      pauseReason: null,
      pausedAt: null,
      lastHeartbeatAt: null,
      elapsedSeconds: 5
    }
    let pendingCommands: Array<{ id: string; user_id: string; requested_by: string; status: string; expires_at: string }> = []
    const nowMs = 1_700_000_000_000

    const captureDisplay = vi.fn(async () => ({
      buffer: FAKE_JPEG,
      width: 1280,
      height: 720,
      capturedAt: new Date(nowMs).toISOString()
    }))

    const fetchFn = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/api/screenshots/settings')) {
        return new Response(
          JSON.stringify({ enabled: true, interval_minutes: 10, consent_accepted: true, stored_count: 0, max_per_user: 10 }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      }
      if (url.endsWith('/api/screenshots/requests/pending')) {
        return new Response(JSON.stringify({ requests: pendingCommands }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        })
      }
      if (init?.method === 'POST' && url.includes('/api/screenshots/')) {
        return new Response(JSON.stringify({ screenshot: { id: 'shot-1' } }), {
          status: 201,
          headers: { 'Content-Type': 'application/json' }
        })
      }
      throw new Error(`Unexpected URL: ${url}`)
    })

    _setScreenshotServiceDepsForTest({
      getAuthStatus: () => ({
        authenticated: true,
        user: { id: EMP_ID, email: 'emp@example.com', name: 'Emp', role: 'user' },
        mustChangePassword: false,
        serverUrl: 'http://localhost:3000',
        sessionExpired: false,
        encryptionAvailable: true
      }),
      getServerUrl: () => 'http://localhost:3000',
      getAccessToken: async () => 'token-123',
      getTimerState: () => timerState,
      runSync: vi.fn(async () => {}),
      fetchFn,
      captureDisplay,
      now: () => nowMs
    })

    initScreenshotMonitor()
    await new Promise((r) => setTimeout(r, 10))
    expect(captureDisplay).not.toHaveBeenCalled()

    // A command belonging to another user is ignored by this desktop client
    pendingCommands = [
      {
        id: '55555555-5555-4555-8555-555555555555',
        user_id: ADMIN_ID,
        requested_by: ADMIN_ID,
        status: 'pending',
        expires_at: new Date(nowMs + 60_000).toISOString()
      }
    ]
    await pollPendingCaptureCommandsOnce()
    expect(captureDisplay).not.toHaveBeenCalled()

    // One admin command arrives -> captures exactly ONE screenshot
    pendingCommands = [
      {
        id: CMD_ID,
        user_id: EMP_ID,
        requested_by: ADMIN_ID,
        status: 'pending',
        expires_at: new Date(nowMs + 60_000).toISOString()
      }
    ]
    await pollPendingCaptureCommandsOnce()
    expect(captureDisplay).toHaveBeenCalledTimes(1)

    // Even if the same command ID is returned again, it is never captured twice
    await pollPendingCaptureCommandsOnce()
    expect(captureDisplay).toHaveBeenCalledTimes(1)

    stopScreenshotMonitor()
    timerState = { ...timerState, status: 'stopped', entryId: null }
  })

  it('allows admin to capture their own screen using the same silent flow', async () => {
    let commandStatus = 'pending'
    const nowMs = 1_700_000_000_000

    const captureDisplay = vi.fn(async () => ({
      buffer: FAKE_JPEG,
      width: 1280,
      height: 720,
      capturedAt: new Date(nowMs).toISOString()
    }))

    const fetchFn = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/api/screenshots/settings')) {
        return new Response(
          JSON.stringify({ enabled: true, interval_minutes: 10, consent_accepted: true, stored_count: 0, max_per_user: 10 }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      }
      if (init?.method === 'POST' && url.endsWith('/api/screenshots/requests')) {
        return new Response(
          JSON.stringify({
            request: {
              id: CMD_ID,
              user_id: ADMIN_ID,
              requested_by: ADMIN_ID,
              status: 'pending',
              expires_at: new Date(nowMs + 60_000).toISOString()
            }
          }),
          { status: 201, headers: { 'Content-Type': 'application/json' } }
        )
      }
      if (url.endsWith('/api/screenshots/requests/pending')) {
        return new Response(
          JSON.stringify({
            requests:
              commandStatus === 'pending'
                ? [
                    {
                      id: CMD_ID,
                      user_id: ADMIN_ID,
                      requested_by: ADMIN_ID,
                      status: 'pending',
                      expires_at: new Date(nowMs + 60_000).toISOString()
                    }
                  ]
                : []
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      }
      if (init?.method === 'POST' && url.includes('/api/screenshots/')) {
        commandStatus = 'completed'
        return new Response(JSON.stringify({ screenshot: { id: 'self-shot-1' } }), {
          status: 201,
          headers: { 'Content-Type': 'application/json' }
        })
      }
      if (url.endsWith(`/api/screenshots/requests/${CMD_ID}`)) {
        return new Response(
          JSON.stringify({
            request: {
              id: CMD_ID,
              user_id: ADMIN_ID,
              status: commandStatus,
              screenshot_id: 'self-shot-1'
            }
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      }
      return new Response('{}', { status: 404 })
    })

    _setScreenshotServiceDepsForTest({
      getAuthStatus: () => ({
        authenticated: true,
        user: { id: ADMIN_ID, email: 'admin@example.com', name: 'Admin', role: 'admin' },
        mustChangePassword: false,
        serverUrl: 'http://localhost:3000',
        sessionExpired: false,
        encryptionAvailable: true
      }),
      getServerUrl: () => 'http://localhost:3000',
      getAccessToken: async () => 'token-admin',
      getTimerState: () => ({
        entryId: ENTRY_ID,
        projectId: null,
        startedAt: nowMs - 10_000,
        accumulatedMs: 0,
        status: 'running',
        pauseReason: null,
        pausedAt: null,
        lastHeartbeatAt: null,
        elapsedSeconds: 10
      }),
      runSync: vi.fn(async () => {}),
      fetchFn,
      captureDisplay,
      now: () => nowMs,
      sleep: async () => {}
    })

    const result = await captureScreenshotForUser(ADMIN_ID)
    expect(result).toEqual({ ok: true, screenshot_id: 'self-shot-1' })
    expect(captureDisplay).toHaveBeenCalledTimes(1)
  })

  it('handles offline remote user without capturing admin screen, and supports Delete All reset', async () => {
    let nowMs = 1_700_000_000_000
    const captureDisplay = vi.fn()

    const fetchFn = vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'POST' && url.endsWith('/api/screenshots/requests')) {
        return new Response(
          JSON.stringify({
            request: {
              id: CMD_ID,
              user_id: EMP_ID,
              requested_by: ADMIN_ID,
              status: 'pending',
              expires_at: new Date(nowMs + 60_000).toISOString()
            }
          }),
          { status: 201, headers: { 'Content-Type': 'application/json' } }
        )
      }
      if (url.endsWith(`/api/screenshots/requests/${CMD_ID}`)) {
        return new Response(
          JSON.stringify({ request: { id: CMD_ID, user_id: EMP_ID, status: 'pending' } }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      }
      if (init?.method === 'DELETE' && url.includes('all=true')) {
        return new Response(JSON.stringify({ success: true, deleted_count: 10, failed_count: 0 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        })
      }
      return new Response('{}', { status: 404 })
    })

    _setScreenshotServiceDepsForTest({
      getAuthStatus: () => ({
        authenticated: true,
        user: { id: ADMIN_ID, email: 'admin@example.com', name: 'Admin', role: 'admin' },
        mustChangePassword: false,
        serverUrl: 'http://localhost:3000',
        sessionExpired: false,
        encryptionAvailable: true
      }),
      getServerUrl: () => 'http://localhost:3000',
      getAccessToken: async () => 'token-admin',
      fetchFn,
      captureDisplay,
      now: () => nowMs,
      sleep: async (ms: number) => {
        nowMs += ms
      }
    })

    await expect(captureScreenshotForUser(EMP_ID)).rejects.toThrow(
      'User device did not respond in time (offline or not actively tracking).'
    )
    expect(captureDisplay).not.toHaveBeenCalled()
    expect(fetchFn.mock.calls.some((c) => String(c[0]).endsWith(`/api/screenshots/requests/${CMD_ID}/expire`))).toBe(true)

    const delRes = await deleteAllScreenshotsForUser(EMP_ID)
    expect(delRes).toEqual({ success: true, deleted_count: 10, failed_count: 0 })
    expect(isScreenshotLimitReachedForCurrentUser()).toBe(false)
  })

  it('waits past 12s for slow captures/uploads without premature timeout', async () => {
    let nowMs = 1_700_000_000_000
    let polls = 0

    const fetchFn = vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'POST' && url.endsWith('/api/screenshots/requests')) {
        return new Response(
          JSON.stringify({
            request: {
              id: CMD_ID,
              user_id: EMP_ID,
              requested_by: ADMIN_ID,
              status: 'pending',
              expires_at: new Date(nowMs + 60_000).toISOString()
            }
          }),
          { status: 201, headers: { 'Content-Type': 'application/json' } }
        )
      }
      if (url.endsWith(`/api/screenshots/requests/${CMD_ID}`)) {
        polls += 1
        // Complete after 20s (> old 12s timeout, < new 45s timeout)
        const status = polls >= 20 ? 'completed' : 'pending'
        return new Response(
          JSON.stringify({
            request: {
              id: CMD_ID,
              user_id: EMP_ID,
              status,
              screenshot_id: status === 'completed' ? 'slow-shot-1' : null
            }
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      }
      return new Response('{}', { status: 404 })
    })

    _setScreenshotServiceDepsForTest({
      getAuthStatus: () => ({
        authenticated: true,
        user: { id: ADMIN_ID, email: 'admin@example.com', name: 'Admin', role: 'admin' },
        mustChangePassword: false,
        serverUrl: 'http://localhost:3000',
        sessionExpired: false,
        encryptionAvailable: true
      }),
      getServerUrl: () => 'http://localhost:3000',
      getAccessToken: async () => 'token-admin',
      fetchFn,
      now: () => nowMs,
      sleep: async (ms: number) => {
        nowMs += ms
      }
    })

    const res = await captureScreenshotForUser(EMP_ID)
    expect(res).toEqual({ ok: true, screenshot_id: 'slow-shot-1' })
    expect(polls).toBe(20)
  })

  it('clamps captured_at to entry.started_at (30 min ago) when timer was resumed 1 min ago', async () => {
    const nowMs = Date.parse('2026-12-08T03:00:00.000Z')
    const entryStartedAtMs = nowMs - 30 * 60_000 // 30 min ago
    const resumedStartedAtMs = nowMs - 1 * 60_000 // 1 min ago
    const uploadUrls: string[] = []

    const resumedTimer: TimerState = {
      entryId: ENTRY_ID,
      projectId: null,
      startedAt: resumedStartedAtMs,
      accumulatedMs: 29 * 60_000,
      status: 'running',
      pauseReason: null,
      pausedAt: null,
      lastHeartbeatAt: nowMs,
      elapsedSeconds: 29 * 60
    }

    const fetchFn = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/api/screenshots/requests/pending')) {
        return new Response(
          JSON.stringify({
            requests: [
              {
                id: CMD_ID,
                user_id: EMP_ID,
                requested_by: ADMIN_ID,
                status: 'pending',
                expires_at: new Date(nowMs + 60_000).toISOString()
              }
            ]
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      }
      if (init?.method === 'POST' && url.includes('/api/screenshots/')) {
        uploadUrls.push(url)
        return new Response(JSON.stringify({ screenshot: { id: 'shot-resumed-1' } }), {
          status: 201,
          headers: { 'Content-Type': 'application/json' }
        })
      }
      return new Response('{}', { status: 404 })
    })

    _setScreenshotServiceDepsForTest({
      getAuthStatus: () => ({
        authenticated: true,
        user: { id: EMP_ID, email: 'emp@example.com', name: 'Emp', role: 'user' },
        mustChangePassword: false,
        serverUrl: 'http://localhost:3000',
        sessionExpired: false,
        encryptionAvailable: true
      }),
      getServerUrl: () => 'http://localhost:3000',
      getAccessToken: async () => 'token-emp',
      getTimerState: () => resumedTimer,
      getEntryById: (id) =>
        id === ENTRY_ID
          ? {
              id: ENTRY_ID,
              project_id: null,
              started_at: entryStartedAtMs,
              ended_at: null,
              duration_ms: 0,
              accumulated_ms: 29 * 60_000,
              status: 'running',
              pause_reason: null,
              paused_at: null,
              last_heartbeat_at: nowMs,
              recovered: 0,
              created_at: entryStartedAtMs,
              updated_at: nowMs
            }
          : null,
      runSync: async () => {},
      fetchFn,
      now: () => nowMs,
      captureDisplay: async () => ({
        buffer: Buffer.from([0xff, 0xd8, 0xff]),
        width: 1280,
        height: 720,
        // Before entryStartedAtMs -> must clamp to entryStartedAtMs (30m ago), NOT resumedStartedAtMs (1m ago)
        capturedAt: new Date(entryStartedAtMs - 10 * 60_000).toISOString()
      })
    })

    await pollPendingCaptureCommandsOnce()
    expect(uploadUrls).toHaveLength(1)
    expect(new URL(uploadUrls[0]).searchParams.get('captured_at')).toBe(
      new Date(entryStartedAtMs).toISOString()
    )
  })

  it('clamps captured_at to entry.started_at when timer is paused (startedAt null)', async () => {
    const nowMs = Date.parse('2026-12-08T03:00:00.000Z')
    const entryStartedAtMs = nowMs - 30 * 60_000
    const uploadUrls: string[] = []

    const pausedTimer: TimerState = {
      entryId: ENTRY_ID,
      projectId: null,
      startedAt: null,
      accumulatedMs: 15 * 60_000,
      status: 'paused',
      pauseReason: 'manual',
      pausedAt: nowMs - 5 * 60_000,
      lastHeartbeatAt: nowMs,
      elapsedSeconds: 15 * 60
    }

    const fetchFn = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/api/screenshots/requests/pending')) {
        return new Response(
          JSON.stringify({
            requests: [
              {
                id: CMD_ID,
                user_id: EMP_ID,
                requested_by: ADMIN_ID,
                status: 'pending',
                expires_at: new Date(nowMs + 60_000).toISOString()
              }
            ]
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      }
      if (init?.method === 'POST' && url.includes('/api/screenshots/')) {
        uploadUrls.push(url)
        return new Response(JSON.stringify({ screenshot: { id: 'shot-paused-1' } }), {
          status: 201,
          headers: { 'Content-Type': 'application/json' }
        })
      }
      return new Response('{}', { status: 404 })
    })

    _setScreenshotServiceDepsForTest({
      getAuthStatus: () => ({
        authenticated: true,
        user: { id: EMP_ID, email: 'emp@example.com', name: 'Emp', role: 'user' },
        mustChangePassword: false,
        serverUrl: 'http://localhost:3000',
        sessionExpired: false,
        encryptionAvailable: true
      }),
      getServerUrl: () => 'http://localhost:3000',
      getAccessToken: async () => 'token-emp',
      getTimerState: () => pausedTimer,
      getEntryById: (id) =>
        id === ENTRY_ID
          ? {
              id: ENTRY_ID,
              project_id: null,
              started_at: entryStartedAtMs,
              ended_at: null,
              duration_ms: 0,
              accumulated_ms: 15 * 60_000,
              status: 'paused',
              pause_reason: 'manual',
              paused_at: nowMs - 5 * 60_000,
              last_heartbeat_at: nowMs,
              recovered: 0,
              created_at: entryStartedAtMs,
              updated_at: nowMs
            }
          : null,
      runSync: async () => {},
      fetchFn,
      now: () => nowMs,
      captureDisplay: async () => ({
        buffer: Buffer.from([0xff, 0xd8, 0xff]),
        width: 1280,
        height: 720,
        capturedAt: new Date(entryStartedAtMs - 5 * 60_000).toISOString()
      })
    })

    await pollPendingCaptureCommandsOnce()
    expect(uploadUrls).toHaveLength(1)
    expect(new URL(uploadUrls[0]).searchParams.get('captured_at')).toBe(
      new Date(entryStartedAtMs).toISOString()
    )
  })

  it('does not block or count manual admin captures against the 6/hr automatic cap', async () => {
    const nowMs = Date.parse('2026-12-08T10:00:00.000Z')
    const sixRecentAuto = [20, 18, 15, 10, 5, 1].map((minsAgo) => nowMs - minsAgo * 60_000)
    const store = new Map<string, string>([
      ['auto_capture_timestamps', JSON.stringify(sixRecentAuto)]
    ])
    const uploadUrls: string[] = []

    const fetchFn = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/api/screenshots/requests/pending')) {
        return new Response(
          JSON.stringify({
            requests: [
              {
                id: CMD_ID,
                user_id: EMP_ID,
                requested_by: ADMIN_ID,
                status: 'pending',
                expires_at: new Date(nowMs + 60_000).toISOString()
              }
            ]
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      }
      if (init?.method === 'POST' && url.includes('/api/screenshots/')) {
        uploadUrls.push(url)
        return new Response(JSON.stringify({ screenshot: { id: 'manual-shot-1' } }), {
          status: 201,
          headers: { 'Content-Type': 'application/json' }
        })
      }
      return new Response('{}', { status: 404 })
    })

    _setScreenshotServiceDepsForTest({
      getAuthStatus: () => ({
        authenticated: true,
        user: { id: EMP_ID, email: 'emp@example.com', name: 'Emp', role: 'user' },
        mustChangePassword: false,
        serverUrl: 'http://localhost:3000',
        sessionExpired: false,
        encryptionAvailable: true
      }),
      getServerUrl: () => 'http://localhost:3000',
      getAccessToken: async () => 'token-emp',
      getTimerState: () => ({
        entryId: ENTRY_ID,
        projectId: null,
        startedAt: nowMs - 60_000,
        accumulatedMs: 0,
        status: 'running',
        pauseReason: null,
        pausedAt: null,
        lastHeartbeatAt: nowMs,
        elapsedSeconds: 60
      }),
      getEntryById: () => ({
        id: ENTRY_ID,
        project_id: null,
        started_at: nowMs - 30 * 60_000,
        ended_at: null,
        duration_ms: 0,
        accumulated_ms: 0,
        status: 'running',
        pause_reason: null,
        paused_at: null,
        last_heartbeat_at: nowMs,
        recovered: 0,
        created_at: nowMs - 30 * 60_000,
        updated_at: nowMs
      }),
      getSetting: (k, d) => store.get(k) ?? d,
      setSetting: (k, v) => {
        store.set(k, v)
      },
      runSync: async () => {},
      fetchFn,
      now: () => nowMs,
      captureDisplay: async () => ({
        buffer: Buffer.from([0xff, 0xd8, 0xff]),
        width: 1280,
        height: 720,
        capturedAt: new Date(nowMs).toISOString()
      })
    })

    await pollPendingCaptureCommandsOnce()
    expect(uploadUrls).toHaveLength(1)
    expect(JSON.parse(store.get('auto_capture_timestamps') ?? '[]')).toHaveLength(6)
  })

  it('a slow runSync does not block capture beyond syncTimeoutMs, and pollInFlight is released during the slow sync', async () => {
    const nowMs = Date.parse('2026-12-08T10:00:00.000Z')
    const uploadUrls: string[] = []
    let pendingPollCount = 0
    let resolveSlowSync: (() => void) | null = null
    let inSlowSync = false
    let secondPollCompletedWhileInSlowSync = false

    const fetchFn = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/api/screenshots/requests/pending')) {
        pendingPollCount += 1
        return new Response(
          JSON.stringify({
            requests:
              pendingPollCount === 1
                ? [
                    {
                      id: CMD_ID,
                      user_id: EMP_ID,
                      requested_by: ADMIN_ID,
                      status: 'pending',
                      expires_at: new Date(nowMs + 60_000).toISOString()
                    }
                  ]
                : []
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      }
      if (init?.method === 'POST' && url.includes('/api/screenshots/')) {
        uploadUrls.push(url)
        return new Response(JSON.stringify({ screenshot: { id: 'shot-slow-sync' } }), {
          status: 201,
          headers: { 'Content-Type': 'application/json' }
        })
      }
      return new Response('{}', { status: 404 })
    })

    _setScreenshotServiceDepsForTest({
      getAuthStatus: () => ({
        authenticated: true,
        user: { id: EMP_ID, email: 'emp@example.com', name: 'Emp', role: 'user' },
        mustChangePassword: false,
        serverUrl: 'http://localhost:3000',
        sessionExpired: false,
        encryptionAvailable: true
      }),
      getServerUrl: () => 'http://localhost:3000',
      getAccessToken: async () => 'token-emp',
      getTimerState: () => ({
        entryId: ENTRY_ID,
        projectId: null,
        startedAt: nowMs - 60_000,
        accumulatedMs: 0,
        status: 'running',
        pauseReason: null,
        pausedAt: null,
        lastHeartbeatAt: nowMs,
        elapsedSeconds: 60
      }),
      syncTimeoutMs: 30,
      runSync: () => {
        inSlowSync = true
        return new Promise<void>((resolve) => {
          resolveSlowSync = resolve
        })
      },
      fetchFn,
      now: () => nowMs,
      captureDisplay: async () => ({
        buffer: Buffer.from([0xff, 0xd8, 0xff]),
        width: 1280,
        height: 720,
        capturedAt: new Date(nowMs).toISOString()
      })
    })

    const firstPoll = pollPendingCaptureCommandsOnce()
    // Yield microtasks so firstPoll enters runSync (with captureInFlight=true, pollInFlight=false)
    await new Promise((r) => setTimeout(r, 5))
    expect(inSlowSync).toBe(true)

    // Note: captureInFlight is true while processing cmd, so pollPendingCaptureCommandsOnce returns early on captureInFlight,
    // NOT pollInFlight; verify upload proceeds after 30ms syncTimeoutMs without waiting for resolveSlowSync!
    await firstPoll
    expect(uploadUrls).toHaveLength(1)

    // After firstPoll finishes, captureInFlight is reset and a second poll succeeds even if underlying sync only resolves now
    await pollPendingCaptureCommandsOnce()
    secondPollCompletedWhileInSlowSync = pendingPollCount >= 2
    expect(secondPollCompletedWhileInSlowSync).toBe(true)
    resolveSlowSync?.()
  })

  it('captureDisplay timeout reports /fail and resets captureInFlight', async () => {
    const nowMs = Date.parse('2026-12-08T10:00:00.000Z')
    const failCalls: Array<{ body: unknown }> = []

    const fetchFn = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/api/screenshots/requests/pending')) {
        return new Response(
          JSON.stringify({
            requests: [
              {
                id: CMD_ID,
                user_id: EMP_ID,
                requested_by: ADMIN_ID,
                status: 'pending',
                expires_at: new Date(nowMs + 60_000).toISOString()
              }
            ]
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      }
      if (url.endsWith(`/api/screenshots/requests/${CMD_ID}/fail`)) {
        failCalls.push({ body: JSON.parse(String(init?.body ?? '{}')) })
        return new Response(JSON.stringify({ request: { id: CMD_ID, status: 'failed' } }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        })
      }
      return new Response('{}', { status: 404 })
    })

    _setScreenshotServiceDepsForTest({
      getAuthStatus: () => ({
        authenticated: true,
        user: { id: EMP_ID, email: 'emp@example.com', name: 'Emp', role: 'user' },
        mustChangePassword: false,
        serverUrl: 'http://localhost:3000',
        sessionExpired: false,
        encryptionAvailable: true
      }),
      getServerUrl: () => 'http://localhost:3000',
      getAccessToken: async () => 'token-emp',
      getTimerState: () => ({
        entryId: ENTRY_ID,
        projectId: null,
        startedAt: nowMs - 60_000,
        accumulatedMs: 0,
        status: 'running',
        pauseReason: null,
        pausedAt: null,
        lastHeartbeatAt: nowMs,
        elapsedSeconds: 60
      }),
      captureDisplayTimeoutMs: 25,
      captureDisplay: () => new Promise<null>(() => {}), // never resolves
      fetchFn,
      now: () => nowMs
    })

    await pollPendingCaptureCommandsOnce()
    expect(failCalls).toEqual([{ body: { reason: 'capture_timeout' } }])
  })

  it('initScreenshotMonitor called a second time re-evaluates polling after login without double subscribing', async () => {
    const nowMs = Date.parse('2026-12-08T10:00:00.000Z')
    let authenticated = false
    let subscribeCount = 0
    let pendingPollCount = 0

    const fetchFn = vi.fn(async (url: string) => {
      if (url.endsWith('/api/screenshots/requests/pending')) {
        pendingPollCount += 1
        return new Response(JSON.stringify({ requests: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        })
      }
      return new Response(
        JSON.stringify({
          enabled: true,
          interval_minutes: 10,
          consent_accepted: true,
          stored_count: 0,
          max_per_user: 55
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    })

    _setScreenshotServiceDepsForTest({
      getAuthStatus: () => ({
        authenticated,
        user: authenticated
          ? { id: EMP_ID, email: 'emp@example.com', name: 'Emp', role: 'user' }
          : null,
        mustChangePassword: false,
        serverUrl: 'http://localhost:3000',
        sessionExpired: false,
        encryptionAvailable: true
      }),
      getServerUrl: () => 'http://localhost:3000',
      getAccessToken: async () => 'token-emp',
      getTimerState: () => ({
        entryId: ENTRY_ID,
        projectId: null,
        startedAt: null,
        accumulatedMs: 60_000,
        status: 'paused',
        pauseReason: 'manual',
        pausedAt: nowMs - 5000,
        lastHeartbeatAt: nowMs,
        elapsedSeconds: 60
      }),
      onTimerStateChange: () => {
        subscribeCount += 1
        return () => {}
      },
      warmupDisplayCapture: async () => {},
      fetchFn,
      now: () => nowMs
    })

    // 1st call at app launch while logged out: subscribes once, does not poll
    initScreenshotMonitor()
    expect(subscribeCount).toBe(1)
    expect(pendingPollCount).toBe(0)

    // 2nd call on login success: does NOT double-subscribe, re-evaluates polling and polls immediately
    authenticated = true
    initScreenshotMonitor()
    await new Promise((r) => setTimeout(r, 10))
    expect(subscribeCount).toBe(1)
    expect(pendingPollCount).toBeGreaterThanOrEqual(1)
  })

  it('two overlapping polls returning the same pending request produce exactly one capture and one upload', async () => {
    const nowMs = Date.parse('2026-12-08T10:00:00.000Z')
    let captureCalls = 0
    let uploadCalls = 0

    const fetchFn = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/api/screenshots/requests/pending')) {
        return new Response(
          JSON.stringify({
            requests: [
              {
                id: CMD_ID,
                user_id: EMP_ID,
                requested_by: ADMIN_ID,
                status: 'pending',
                expires_at: new Date(nowMs + 60_000).toISOString()
              }
            ]
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      }
      if (init?.method === 'POST' && url.includes('/api/screenshots/') && !url.includes('/fail')) {
        uploadCalls += 1
        await new Promise((r) => setTimeout(r, 20))
        return new Response(JSON.stringify({ screenshot: { id: 'shot-dedup-1' } }), {
          status: 201,
          headers: { 'Content-Type': 'application/json' }
        })
      }
      return new Response('{}', { status: 404 })
    })

    _setScreenshotServiceDepsForTest({
      getAuthStatus: () => ({
        authenticated: true,
        user: { id: EMP_ID, email: 'emp@example.com', name: 'Emp', role: 'user' },
        mustChangePassword: false,
        serverUrl: 'http://localhost:3000',
        sessionExpired: false,
        encryptionAvailable: true
      }),
      getServerUrl: () => 'http://localhost:3000',
      getAccessToken: async () => 'token-emp',
      getTimerState: () => ({
        entryId: ENTRY_ID,
        projectId: null,
        startedAt: nowMs - 60_000,
        accumulatedMs: 0,
        status: 'running',
        pauseReason: null,
        pausedAt: null,
        lastHeartbeatAt: nowMs,
        elapsedSeconds: 60
      }),
      runSync: async () => {},
      fetchFn,
      now: () => nowMs,
      captureDisplay: async () => {
        captureCalls += 1
        await new Promise((r) => setTimeout(r, 15))
        return {
          buffer: Buffer.from([0xff, 0xd8, 0xff]),
          width: 1280,
          height: 720,
          capturedAt: new Date(nowMs).toISOString()
        }
      }
    })

    await Promise.all([pollPendingCaptureCommandsOnce(), pollPendingCaptureCommandsOnce()])
    expect(captureCalls).toBe(1)
    expect(uploadCalls).toBe(1)
  })

  it('upload timeout aborts fetch signal, does not retry, reports /fail with upload_timeout, and resets captureInFlight', async () => {
    const nowMs = Date.parse('2026-12-08T10:00:00.000Z')
    const failCalls: Array<{ body: unknown }> = []
    let capturedSignal: AbortSignal | undefined
    let uploadPostCalls = 0

    const fetchFn = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/api/screenshots/requests/pending')) {
        return new Response(
          JSON.stringify({
            requests: [
              {
                id: CMD_ID,
                user_id: EMP_ID,
                requested_by: ADMIN_ID,
                status: 'pending',
                expires_at: new Date(nowMs + 60_000).toISOString()
              }
            ]
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      }
      if (init?.method === 'POST' && url.includes(`/api/screenshots/requests/${CMD_ID}/fail`)) {
        failCalls.push({ body: JSON.parse(String(init.body ?? '{}')) })
        return new Response(JSON.stringify({ request: { id: CMD_ID, status: 'failed' } }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        })
      }
      if (init?.method === 'POST' && url.includes('/api/screenshots/')) {
        uploadPostCalls += 1
        capturedSignal = init.signal ?? undefined
        return new Promise<Response>((_resolve, reject) => {
          init.signal?.addEventListener('abort', () => {
            reject(new DOMException('The operation was aborted', 'AbortError'))
          })
        })
      }
      return new Response('{}', { status: 404 })
    })

    _setScreenshotServiceDepsForTest({
      getAuthStatus: () => ({
        authenticated: true,
        user: { id: EMP_ID, email: 'emp@example.com', name: 'Emp', role: 'user' },
        mustChangePassword: false,
        serverUrl: 'http://localhost:3000',
        sessionExpired: false,
        encryptionAvailable: true
      }),
      getServerUrl: () => 'http://localhost:3000',
      getAccessToken: async () => 'token-emp',
      getTimerState: () => ({
        entryId: ENTRY_ID,
        projectId: null,
        startedAt: nowMs - 60_000,
        accumulatedMs: 0,
        status: 'running',
        pauseReason: null,
        pausedAt: null,
        lastHeartbeatAt: nowMs,
        elapsedSeconds: 60
      }),
      uploadTimeoutMs: 25,
      runSync: async () => {},
      fetchFn,
      now: () => nowMs,
      captureDisplay: async () => ({
        buffer: Buffer.from([0xff, 0xd8, 0xff]),
        width: 1280,
        height: 720,
        capturedAt: new Date(nowMs).toISOString()
      })
    })

    await pollPendingCaptureCommandsOnce()
    expect(uploadPostCalls).toBe(1)
    expect(capturedSignal).toBeDefined()
    expect(capturedSignal?.aborted).toBe(true)
    expect(failCalls).toEqual([{ body: { reason: 'upload_timeout' } }])
  })

  it('retries captureActiveDisplayJpeg when attempt 1 returns empty thumbnail and succeeds on attempt 2 with no /fail', async () => {
    const nowMs = Date.parse('2026-12-08T10:00:00.000Z')
    const uploadUrls: string[] = []
    const failCalls: unknown[] = []
    const jpegBuf = Buffer.from([0xff, 0xd8, 0xff, 0xe0])

    vi.mocked(desktopCapturer.getSources)
      .mockResolvedValueOnce([
        {
          id: 'screen:1',
          name: 'Entire Screen',
          display_id: '1',
          thumbnail: { isEmpty: () => true, getSize: () => ({ width: 0, height: 0 }) }
        } as never
      ])
      .mockResolvedValueOnce([
        {
          id: 'screen:1',
          name: 'Entire Screen',
          display_id: '1',
          thumbnail: {
            isEmpty: () => false,
            getSize: () => ({ width: 1280, height: 720 }),
            resize: () => ({ getSize: () => ({ width: 1280, height: 720 }), toJPEG: () => jpegBuf }),
            toJPEG: () => jpegBuf
          }
        } as never
      ])

    const fetchFn = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/api/screenshots/requests/pending')) {
        return new Response(
          JSON.stringify({
            requests: [
              {
                id: CMD_ID,
                user_id: EMP_ID,
                requested_by: ADMIN_ID,
                status: 'pending',
                expires_at: new Date(nowMs + 60_000).toISOString()
              }
            ]
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      }
      if (init?.method === 'POST' && url.includes('/fail')) {
        failCalls.push(url)
        return new Response('{}', { status: 200 })
      }
      if (init?.method === 'POST' && url.includes('/api/screenshots/')) {
        uploadUrls.push(url)
        return new Response(JSON.stringify({ screenshot: { id: 'shot-retry-thumb' } }), {
          status: 201,
          headers: { 'Content-Type': 'application/json' }
        })
      }
      return new Response('{}', { status: 404 })
    })

    _setScreenshotServiceDepsForTest({
      getAuthStatus: () => ({
        authenticated: true,
        user: { id: EMP_ID, email: 'emp@example.com', name: 'Emp', role: 'user' },
        mustChangePassword: false,
        serverUrl: 'http://localhost:3000',
        sessionExpired: false,
        encryptionAvailable: true
      }),
      getServerUrl: () => 'http://localhost:3000',
      getAccessToken: async () => 'token-emp',
      getTimerState: () => ({
        entryId: ENTRY_ID,
        projectId: null,
        startedAt: nowMs - 60_000,
        accumulatedMs: 0,
        status: 'running',
        pauseReason: null,
        pausedAt: null,
        lastHeartbeatAt: nowMs,
        elapsedSeconds: 60
      }),
      runSync: async () => {},
      sleep: async () => {},
      fetchFn,
      now: () => nowMs
    })

    await pollPendingCaptureCommandsOnce()
    expect(uploadUrls).toHaveLength(1)
    expect(failCalls).toHaveLength(0)
  })

  it('retries captureActiveDisplayJpeg when attempt 1 produces a zero-byte JPEG buffer', async () => {
    const nowMs = Date.parse('2026-12-08T10:00:00.000Z')
    const uploadUrls: string[] = []
    const validJpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0])

    vi.mocked(desktopCapturer.getSources)
      .mockResolvedValueOnce([
        {
          id: 'screen:1',
          name: 'Entire Screen',
          display_id: '1',
          thumbnail: {
            isEmpty: () => false,
            getSize: () => ({ width: 1280, height: 720 }),
            toJPEG: () => Buffer.alloc(0)
          }
        } as never
      ])
      .mockResolvedValueOnce([
        {
          id: 'screen:1',
          name: 'Entire Screen',
          display_id: '1',
          thumbnail: {
            isEmpty: () => false,
            getSize: () => ({ width: 1280, height: 720 }),
            toJPEG: () => validJpeg
          }
        } as never
      ])

    const fetchFn = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/api/screenshots/requests/pending')) {
        return new Response(
          JSON.stringify({
            requests: [
              {
                id: CMD_ID,
                user_id: EMP_ID,
                requested_by: ADMIN_ID,
                status: 'pending',
                expires_at: new Date(nowMs + 60_000).toISOString()
              }
            ]
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      }
      if (init?.method === 'POST' && url.includes('/api/screenshots/')) {
        uploadUrls.push(url)
        return new Response(JSON.stringify({ screenshot: { id: 'shot-retry-zero' } }), {
          status: 201,
          headers: { 'Content-Type': 'application/json' }
        })
      }
      return new Response('{}', { status: 404 })
    })

    _setScreenshotServiceDepsForTest({
      getAuthStatus: () => ({
        authenticated: true,
        user: { id: EMP_ID, email: 'emp@example.com', name: 'Emp', role: 'user' },
        mustChangePassword: false,
        serverUrl: 'http://localhost:3000',
        sessionExpired: false,
        encryptionAvailable: true
      }),
      getServerUrl: () => 'http://localhost:3000',
      getAccessToken: async () => 'token-emp',
      getTimerState: () => ({
        entryId: ENTRY_ID,
        projectId: null,
        startedAt: nowMs - 60_000,
        accumulatedMs: 0,
        status: 'running',
        pauseReason: null,
        pausedAt: null,
        lastHeartbeatAt: nowMs,
        elapsedSeconds: 60
      }),
      runSync: async () => {},
      sleep: async () => {},
      fetchFn,
      now: () => nowMs
    })

    await pollPendingCaptureCommandsOnce()
    expect(uploadUrls).toHaveLength(1)
  })

  it('on 404 Time entry not found, awaits shared sync and retries upload once to succeed', async () => {
    const nowMs = Date.parse('2026-12-08T10:00:00.000Z')
    let uploadAttempts = 0
    let syncCalls = 0
    const failCalls: unknown[] = []

    const fetchFn = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/api/screenshots/requests/pending')) {
        return new Response(
          JSON.stringify({
            requests: [
              {
                id: CMD_ID,
                user_id: EMP_ID,
                requested_by: ADMIN_ID,
                status: 'pending',
                expires_at: new Date(nowMs + 60_000).toISOString()
              }
            ]
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      }
      if (init?.method === 'POST' && url.includes('/fail')) {
        failCalls.push(url)
        return new Response('{}', { status: 200 })
      }
      if (init?.method === 'POST' && url.includes('/api/screenshots/')) {
        uploadAttempts += 1
        if (uploadAttempts === 1) {
          return new Response(JSON.stringify({ error: 'Time entry not found' }), {
            status: 404,
            headers: { 'Content-Type': 'application/json' }
          })
        }
        return new Response(JSON.stringify({ screenshot: { id: 'shot-after-404' } }), {
          status: 201,
          headers: { 'Content-Type': 'application/json' }
        })
      }
      return new Response('{}', { status: 404 })
    })

    _setScreenshotServiceDepsForTest({
      getAuthStatus: () => ({
        authenticated: true,
        user: { id: EMP_ID, email: 'emp@example.com', name: 'Emp', role: 'user' },
        mustChangePassword: false,
        serverUrl: 'http://localhost:3000',
        sessionExpired: false,
        encryptionAvailable: true
      }),
      getServerUrl: () => 'http://localhost:3000',
      getAccessToken: async () => 'token-emp',
      getTimerState: () => ({
        entryId: ENTRY_ID,
        projectId: null,
        startedAt: nowMs - 60_000,
        accumulatedMs: 0,
        status: 'running',
        pauseReason: null,
        pausedAt: null,
        lastHeartbeatAt: nowMs,
        elapsedSeconds: 60
      }),
      runSync: async () => {
        syncCalls += 1
      },
      fetchFn,
      now: () => nowMs,
      captureDisplay: async () => ({
        buffer: Buffer.from([0xff, 0xd8, 0xff]),
        width: 1280,
        height: 720,
        capturedAt: new Date(nowMs).toISOString()
      })
    })

    await pollPendingCaptureCommandsOnce()
    expect(uploadAttempts).toBe(2)
    expect(syncCalls).toBe(2)
    expect(failCalls).toHaveLength(0)
  })

  it('reports entry_not_synced when 404 Time entry not found persists after retry', async () => {
    const nowMs = Date.parse('2026-12-08T10:00:00.000Z')
    let uploadAttempts = 0
    const failCalls: Array<{ body: unknown }> = []

    const fetchFn = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/api/screenshots/requests/pending')) {
        return new Response(
          JSON.stringify({
            requests: [
              {
                id: CMD_ID,
                user_id: EMP_ID,
                requested_by: ADMIN_ID,
                status: 'pending',
                expires_at: new Date(nowMs + 60_000).toISOString()
              }
            ]
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      }
      if (init?.method === 'POST' && url.includes(`/api/screenshots/requests/${CMD_ID}/fail`)) {
        failCalls.push({ body: JSON.parse(String(init.body ?? '{}')) })
        return new Response(JSON.stringify({ request: { id: CMD_ID, status: 'failed' } }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        })
      }
      if (init?.method === 'POST' && url.includes('/api/screenshots/')) {
        uploadAttempts += 1
        return new Response(JSON.stringify({ error: 'Time entry not found' }), {
          status: 404,
          headers: { 'Content-Type': 'application/json' }
        })
      }
      return new Response('{}', { status: 404 })
    })

    _setScreenshotServiceDepsForTest({
      getAuthStatus: () => ({
        authenticated: true,
        user: { id: EMP_ID, email: 'emp@example.com', name: 'Emp', role: 'user' },
        mustChangePassword: false,
        serverUrl: 'http://localhost:3000',
        sessionExpired: false,
        encryptionAvailable: true
      }),
      getServerUrl: () => 'http://localhost:3000',
      getAccessToken: async () => 'token-emp',
      getTimerState: () => ({
        entryId: ENTRY_ID,
        projectId: null,
        startedAt: nowMs - 60_000,
        accumulatedMs: 0,
        status: 'running',
        pauseReason: null,
        pausedAt: null,
        lastHeartbeatAt: nowMs,
        elapsedSeconds: 60
      }),
      runSync: async () => {},
      fetchFn,
      now: () => nowMs,
      captureDisplay: async () => ({
        buffer: Buffer.from([0xff, 0xd8, 0xff]),
        width: 1280,
        height: 720,
        capturedAt: new Date(nowMs).toISOString()
      })
    })

    await pollPendingCaptureCommandsOnce()
    expect(uploadAttempts).toBe(2)
    expect(failCalls).toEqual([{ body: { reason: 'entry_not_synced' } }])
  })

  it('skips 404 retry when command deadline is exhausted and reports entry_not_synced', async () => {
    let nowMs = Date.parse('2026-12-08T10:00:00.000Z')
    let uploadAttempts = 0
    const failCalls: Array<{ body: unknown }> = []

    const fetchFn = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/api/screenshots/requests/pending')) {
        return new Response(
          JSON.stringify({
            requests: [
              {
                id: CMD_ID,
                user_id: EMP_ID,
                requested_by: ADMIN_ID,
                status: 'pending',
                expires_at: new Date(nowMs + 60_000).toISOString()
              }
            ]
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      }
      if (init?.method === 'POST' && url.includes(`/api/screenshots/requests/${CMD_ID}/fail`)) {
        failCalls.push({ body: JSON.parse(String(init.body ?? '{}')) })
        return new Response(JSON.stringify({ request: { id: CMD_ID, status: 'failed' } }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        })
      }
      if (init?.method === 'POST' && url.includes('/api/screenshots/')) {
        uploadAttempts += 1
        // Exhaust remaining budget during the first upload
        nowMs += 100
        return new Response(JSON.stringify({ error: 'Time entry not found' }), {
          status: 404,
          headers: { 'Content-Type': 'application/json' }
        })
      }
      return new Response('{}', { status: 404 })
    })

    _setScreenshotServiceDepsForTest({
      getAuthStatus: () => ({
        authenticated: true,
        user: { id: EMP_ID, email: 'emp@example.com', name: 'Emp', role: 'user' },
        mustChangePassword: false,
        serverUrl: 'http://localhost:3000',
        sessionExpired: false,
        encryptionAvailable: true
      }),
      getServerUrl: () => 'http://localhost:3000',
      getAccessToken: async () => 'token-emp',
      getTimerState: () => ({
        entryId: ENTRY_ID,
        projectId: null,
        startedAt: nowMs - 60_000,
        accumulatedMs: 0,
        status: 'running',
        pauseReason: null,
        pausedAt: null,
        lastHeartbeatAt: nowMs,
        elapsedSeconds: 60
      }),
      commandBudgetMs: 50,
      runSync: async () => {},
      fetchFn,
      now: () => nowMs,
      captureDisplay: async () => ({
        buffer: Buffer.from([0xff, 0xd8, 0xff]),
        width: 1280,
        height: 720,
        capturedAt: new Date(nowMs).toISOString()
      })
    })

    await pollPendingCaptureCommandsOnce()
    expect(uploadAttempts).toBe(1)
    expect(failCalls).toEqual([{ body: { reason: 'entry_not_synced' } }])
  })

  it('sends detail { status, code } on upload_rejected (including after 404 retry)', async () => {
    const nowMs = Date.parse('2026-12-08T10:00:00.000Z')
    let uploadAttempts = 0
    const failCalls: Array<{ body: unknown }> = []

    const fetchFn = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/api/screenshots/requests/pending')) {
        return new Response(
          JSON.stringify({
            requests: [
              {
                id: CMD_ID,
                user_id: EMP_ID,
                requested_by: ADMIN_ID,
                status: 'pending',
                expires_at: new Date(nowMs + 60_000).toISOString()
              }
            ]
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      }
      if (init?.method === 'POST' && url.includes(`/api/screenshots/requests/${CMD_ID}/fail`)) {
        failCalls.push({ body: JSON.parse(String(init.body ?? '{}')) })
        return new Response(JSON.stringify({ request: { id: CMD_ID, status: 'failed' } }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        })
      }
      if (init?.method === 'POST' && url.includes('/api/screenshots/')) {
        uploadAttempts += 1
        if (uploadAttempts === 1) {
          return new Response(JSON.stringify({ error: 'Time entry not found' }), {
            status: 404,
            headers: { 'Content-Type': 'application/json' }
          })
        }
        return new Response(JSON.stringify({ error: 'entry_not_open' }), {
          status: 409,
          headers: { 'Content-Type': 'application/json' }
        })
      }
      return new Response('{}', { status: 404 })
    })

    _setScreenshotServiceDepsForTest({
      getAuthStatus: () => ({
        authenticated: true,
        user: { id: EMP_ID, email: 'emp@example.com', name: 'Emp', role: 'user' },
        mustChangePassword: false,
        serverUrl: 'http://localhost:3000',
        sessionExpired: false,
        encryptionAvailable: true
      }),
      getServerUrl: () => 'http://localhost:3000',
      getAccessToken: async () => 'token-emp',
      getTimerState: () => ({
        entryId: ENTRY_ID,
        projectId: null,
        startedAt: nowMs - 20_000,
        accumulatedMs: 0,
        status: 'running',
        pauseReason: null,
        pausedAt: null,
        lastHeartbeatAt: nowMs,
        elapsedSeconds: 20
      }),
      runSync: async () => {},
      fetchFn,
      now: () => nowMs,
      captureDisplay: async () => ({
        buffer: Buffer.from([0xff, 0xd8, 0xff]),
        width: 1280,
        height: 720,
        capturedAt: new Date(nowMs).toISOString()
      })
    })

    await pollPendingCaptureCommandsOnce()
    expect(uploadAttempts).toBe(2)
    expect(failCalls).toEqual([
      { body: { reason: 'upload_rejected', detail: { status: 409, code: 'entry_not_open' } } }
    ])
  })

  it('capture 20s after timer start with an in-flight older sync waits for a fresh sync before upload', async () => {
    const nowMs = Date.parse('2026-12-08T10:00:20.000Z')
    let entrySyncedToServer = false
    let activeSyncInFlight = true
    let resolveOldSync: (() => void) | null = null
    let syncQueued = false
    const uploadUrls: string[] = []

    const oldSyncPromise = new Promise<void>((resolve) => {
      resolveOldSync = () => {
        activeSyncInFlight = false
        resolve()
      }
    })

    // Simulates syncWorker.runFreshSync: waits for old in-flight sync, then runs a fresh sync
    const simulatedRunFreshSync = async (): Promise<void> => {
      if (activeSyncInFlight) {
        syncQueued = true
        await oldSyncPromise
      }
      if (syncQueued) {
        syncQueued = false
        // Fresh sync pushes the newly started entry
        entrySyncedToServer = true
      }
    }

    const fetchFn = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/api/screenshots/requests/pending')) {
        return new Response(
          JSON.stringify({
            requests: [
              {
                id: CMD_ID,
                user_id: EMP_ID,
                requested_by: ADMIN_ID,
                status: 'pending',
                expires_at: new Date(nowMs + 60_000).toISOString()
              }
            ]
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      }
      if (init?.method === 'POST' && url.includes('/api/screenshots/')) {
        if (!entrySyncedToServer) {
          return new Response(JSON.stringify({ error: 'Time entry not found' }), {
            status: 404,
            headers: { 'Content-Type': 'application/json' }
          })
        }
        uploadUrls.push(url)
        return new Response(JSON.stringify({ screenshot: { id: 'shot-fresh-sync' } }), {
          status: 201,
          headers: { 'Content-Type': 'application/json' }
        })
      }
      return new Response('{}', { status: 404 })
    })

    _setScreenshotServiceDepsForTest({
      getAuthStatus: () => ({
        authenticated: true,
        user: { id: EMP_ID, email: 'emp@example.com', name: 'Emp', role: 'user' },
        mustChangePassword: false,
        serverUrl: 'http://localhost:3000',
        sessionExpired: false,
        encryptionAvailable: true
      }),
      getServerUrl: () => 'http://localhost:3000',
      getAccessToken: async () => 'token-emp',
      getTimerState: () => ({
        entryId: ENTRY_ID,
        projectId: null,
        startedAt: nowMs - 20_000,
        accumulatedMs: 0,
        status: 'running',
        pauseReason: null,
        pausedAt: null,
        lastHeartbeatAt: nowMs,
        elapsedSeconds: 20
      }),
      runSync: simulatedRunFreshSync,
      fetchFn,
      now: () => nowMs,
      captureDisplay: async () => ({
        buffer: Buffer.from([0xff, 0xd8, 0xff]),
        width: 1280,
        height: 720,
        capturedAt: new Date(nowMs).toISOString()
      })
    })

    const pollPromise = pollPendingCaptureCommandsOnce()
    await new Promise((r) => setTimeout(r, 10))
    expect(uploadUrls).toHaveLength(0)

    // Finish the older in-flight sync; fresh sync runs next and upload succeeds on first attempt
    resolveOldSync?.()
    await pollPromise
    expect(entrySyncedToServer).toBe(true)
    expect(uploadUrls).toHaveLength(1)
  })

  it('reports 400 invalid_captured_at once with no second upload request', async () => {
    const nowMs = Date.parse('2026-12-08T10:00:20.000Z')
    const entryStartedAtMs = nowMs - 10_000
    const uploadUrls: string[] = []
    const failCalls: Array<{ body: unknown }> = []

    const fetchFn = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/api/screenshots/requests/pending')) {
        return new Response(
          JSON.stringify({
            requests: [
              {
                id: CMD_ID,
                user_id: EMP_ID,
                requested_by: ADMIN_ID,
                status: 'pending',
                expires_at: new Date(nowMs + 60_000).toISOString()
              }
            ]
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      }
      if (init?.method === 'POST' && url.includes(`/api/screenshots/requests/${CMD_ID}/fail`)) {
        failCalls.push({ body: JSON.parse(String(init.body ?? '{}')) })
        return new Response(JSON.stringify({ request: { id: CMD_ID, status: 'failed' } }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        })
      }
      if (init?.method === 'POST' && url.includes('/api/screenshots/')) {
        uploadUrls.push(url)
        return new Response(JSON.stringify({ error: 'invalid_captured_at' }), {
          status: 400,
          headers: {
            'Content-Type': 'application/json',
            Date: new Date(nowMs - 80_000).toUTCString()
          }
        })
      }
      return new Response('{}', { status: 404 })
    })

    _setScreenshotServiceDepsForTest({
      getAuthStatus: () => ({
        authenticated: true,
        user: { id: EMP_ID, email: 'emp@example.com', name: 'Emp', role: 'user' },
        mustChangePassword: false,
        serverUrl: 'http://localhost:3000',
        sessionExpired: false,
        encryptionAvailable: true
      }),
      getServerUrl: () => 'http://localhost:3000',
      getAccessToken: async () => 'token-emp',
      getTimerState: () => ({
        entryId: ENTRY_ID,
        projectId: null,
        startedAt: entryStartedAtMs,
        accumulatedMs: 0,
        status: 'running',
        pauseReason: null,
        pausedAt: null,
        lastHeartbeatAt: nowMs,
        elapsedSeconds: 10
      }),
      getEntryById: () => ({
        id: ENTRY_ID,
        project_id: null,
        started_at: entryStartedAtMs,
        ended_at: null,
        duration_ms: 0,
        accumulated_ms: 0,
        status: 'running',
        pause_reason: null,
        paused_at: null,
        last_heartbeat_at: nowMs,
        recovered: 0,
        created_at: entryStartedAtMs,
        updated_at: nowMs
      }),
      runSync: async () => {},
      fetchFn,
      now: () => nowMs,
      captureDisplay: async () => ({
        buffer: Buffer.from([0xff, 0xd8, 0xff]),
        width: 1280,
        height: 720,
        capturedAt: new Date(nowMs).toISOString()
      })
    })

    await pollPendingCaptureCommandsOnce()
    expect(uploadUrls).toHaveLength(1)
    expect(failCalls).toEqual([
      { body: { reason: 'upload_rejected', detail: { status: 400, code: 'invalid_captured_at' } } }
    ])
  })

  it('polls, captures, and uploads manual screenshot requests when timer is stopped (no entry_id)', async () => {
    const nowMs = 1_700_000_000_000
    const uploadUrls: string[] = []
    const runSync = vi.fn(async () => {})
    const captureDisplay = vi.fn(async () => ({
      buffer: FAKE_JPEG,
      width: 1280,
      height: 720,
      capturedAt: new Date(nowMs).toISOString()
    }))

    const fetchFn = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/api/screenshots/settings')) {
        return new Response(
          JSON.stringify({
            enabled: false,
            interval_minutes: 10,
            consent_accepted: true,
            stored_count: 0,
            max_per_user: 10
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      }
      if (url.endsWith('/api/screenshots/requests/pending')) {
        return new Response(
          JSON.stringify({
            requests: [
              {
                id: CMD_ID,
                user_id: EMP_ID,
                requested_by: ADMIN_ID,
                status: 'pending',
                expires_at: new Date(nowMs + 60_000).toISOString()
              }
            ]
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      }
      if (init?.method === 'POST' && url.includes('/api/screenshots/')) {
        uploadUrls.push(url)
        return new Response(JSON.stringify({ screenshot: { id: 'stopped-shot-1', entry_id: null } }), {
          status: 201,
          headers: { 'Content-Type': 'application/json' }
        })
      }
      return new Response(JSON.stringify({ error: 'Unexpected call' }), { status: 500 })
    })

    _setScreenshotServiceDepsForTest({
      getAuthStatus: () => ({
        authenticated: true,
        user: { id: EMP_ID, email: 'emp@test.com', name: 'Emp', role: 'user' },
        mustChangePassword: false,
        serverUrl: 'http://localhost:3000',
        sessionExpired: false,
        encryptionAvailable: true
      }),
      getServerUrl: () => 'http://localhost:3000',
      getAccessToken: async () => 'token-emp',
      getTimerState: () => ({
        entryId: null,
        projectId: null,
        startedAt: null,
        accumulatedMs: 0,
        status: 'stopped',
        pauseReason: null,
        pausedAt: null,
        lastHeartbeatAt: null,
        elapsedSeconds: 0
      }),
      runSync,
      fetchFn,
      now: () => nowMs,
      captureDisplay
    })

    await pollPendingCaptureCommandsOnce()
    expect(captureDisplay).toHaveBeenCalledTimes(1)
    expect(runSync).not.toHaveBeenCalled()
    expect(uploadUrls).toHaveLength(1)
    expect(uploadUrls[0]).toContain(`request_id=${CMD_ID}`)
    expect(uploadUrls[0]).not.toContain('entry_id=')
  })
})
