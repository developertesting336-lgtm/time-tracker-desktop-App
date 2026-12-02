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

vi.mock('../src/main/syncWorker', () => ({
  runSync: vi.fn(async () => {})
}))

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
        user: { id: EMP_ID, email: 'emp@example.com', name: 'Emp', role: 'employee' },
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
})
