import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import * as os from 'os'

vi.mock('electron', () => ({
  app: { getPath: vi.fn(() => os.tmpdir()), isPackaged: false },
  net: { fetch: vi.fn() },
  Notification: { isSupported: vi.fn(() => false) },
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
  AUTO_CAPTURE_PROD_MAX_MS,
  AUTO_CAPTURE_PROD_MIN_MS,
  AUTO_CAPTURE_TEST_MAX_MS,
  AUTO_CAPTURE_TEST_MIN_MS,
  clampCapturedAtToEntryWindow,
  initScreenshotMonitor,
  isAutoScreenshotTestMode,
  pickRandomAutoScreenshotDelayMs,
  stopScreenshotMonitor
} from '../src/main/services/screenshotService'
import type { TimerState } from '../src/main/timerService'

const USER_ID = '22222222-2222-4222-8222-222222222222'
const ENTRY_ID = '33333333-3333-4333-8333-333333333333'

function makeTimer(status: TimerState['status'], entryId: string | null = ENTRY_ID): TimerState {
  return {
    status,
    entryId,
    projectId: 'proj-1',
    startedAt: status === 'running' ? Date.now() - 5000 : null,
    accumulatedMs: 0,
    elapsedSeconds: 5,
    pauseReason: status === 'paused' ? 'manual' : null,
    pausedAt: status === 'paused' ? Date.now() : null
  }
}

describe('auto-screenshot scheduler & delay picker', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    stopScreenshotMonitor()
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('picks uniform random delays within production (10-20m) and test (1-5m) bounds', () => {
    expect(pickRandomAutoScreenshotDelayMs(false, () => 0)).toBe(AUTO_CAPTURE_PROD_MIN_MS)
    expect(pickRandomAutoScreenshotDelayMs(false, () => 1)).toBe(AUTO_CAPTURE_PROD_MAX_MS)
    expect(pickRandomAutoScreenshotDelayMs(false, () => 0.5)).toBe(15 * 60_000)

    expect(pickRandomAutoScreenshotDelayMs(true, () => 0)).toBe(AUTO_CAPTURE_TEST_MIN_MS)
    expect(pickRandomAutoScreenshotDelayMs(true, () => 1)).toBe(AUTO_CAPTURE_TEST_MAX_MS)
    expect(pickRandomAutoScreenshotDelayMs(true, () => 0.5)).toBe(3 * 60_000)
  })

  it('ignores AUTO_SCREENSHOT_TEST_MODE when app is packaged', () => {
    expect(isAutoScreenshotTestMode(false, 'true')).toBe(true)
    expect(isAutoScreenshotTestMode(false, 'false')).toBe(false)
    expect(isAutoScreenshotTestMode(true, 'true')).toBe(false)
  })

  it('keeps only one timer chain after repeated running events, stops on pause/stop, and restarts on resume', async () => {
    let listener: ((s: TimerState) => void) | null = null
    let currentTimer = makeTimer('running')
    const captureDisplay = vi.fn(async () => ({
      buffer: Buffer.from([0xff, 0xd8, 0xff, 0xe0]),
      width: 1280,
      height: 720,
      capturedAt: new Date().toISOString()
    }))
    const fetchFn = vi.fn(async (url: string) => {
      if (url.includes('/api/screenshots/requests/pending')) {
        return new Response(JSON.stringify({ requests: [] }), { status: 200 })
      }
      return new Response(JSON.stringify({ screenshot: { id: 's1' } }), { status: 201 })
    })
    const notifyAutoCapture = vi.fn()

    _setScreenshotServiceDepsForTest({
      getAuthStatus: () => ({
        authenticated: true,
        user: { id: USER_ID, email: 'u@example.com', name: 'User', role: 'user' }
      }),
      getServerUrl: () => 'http://localhost:3000',
      getAccessToken: vi.fn(async () => 'tok'),
      getTimerState: () => currentTimer,
      onTimerStateChange: (cb) => {
        listener = cb
        return () => {
          listener = null
        }
      },
      fetchFn,
      captureDisplay,
      runSync: vi.fn(async () => {}),
      randomFn: () => 0, // 10 min in prod mode
      isPackaged: () => false,
      getEnv: () => undefined,
      notifyAutoCapture
    })

    initScreenshotMonitor()

    // Emit repeated 'running' events -> must NOT spawn duplicate chains
    listener!(makeTimer('running'))
    listener!(makeTimer('running'))

    await vi.advanceTimersByTimeAsync(AUTO_CAPTURE_PROD_MIN_MS)
    expect(captureDisplay).toHaveBeenCalledTimes(1)
    expect(notifyAutoCapture).toHaveBeenCalledTimes(1)

    // Pause -> stops chain; advancing 10m should NOT capture
    currentTimer = makeTimer('paused')
    listener!(currentTimer)
    await vi.advanceTimersByTimeAsync(AUTO_CAPTURE_PROD_MAX_MS)
    expect(captureDisplay).toHaveBeenCalledTimes(1)

    // Stop -> still stopped
    currentTimer = makeTimer('stopped', null)
    listener!(currentTimer)
    await vi.advanceTimersByTimeAsync(AUTO_CAPTURE_PROD_MAX_MS)
    expect(captureDisplay).toHaveBeenCalledTimes(1)

    // Resume -> starts a fresh chain
    currentTimer = makeTimer('running')
    listener!(currentTimer)
    await vi.advanceTimersByTimeAsync(AUTO_CAPTURE_PROD_MIN_MS)
    expect(captureDisplay).toHaveBeenCalledTimes(2)
  })

  it('does not upload if timer is paused mid-capture', async () => {
    let listener: ((s: TimerState) => void) | null = null
    let currentTimer = makeTimer('running')
    let resolveCapture!: (v: { buffer: Buffer; width: number; height: number; capturedAt: string } | null) => void

    const captureDisplay = vi.fn(
      () =>
        new Promise<{ buffer: Buffer; width: number; height: number; capturedAt: string } | null>(
          (resolve) => {
            resolveCapture = resolve
          }
        )
    )
    const postCalls: string[] = []
    const fetchFn = vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'POST') postCalls.push(url)
      return new Response(JSON.stringify({ requests: [] }), { status: 200 })
    })

    _setScreenshotServiceDepsForTest({
      getAuthStatus: () => ({
        authenticated: true,
        user: { id: USER_ID, email: 'u@example.com', name: 'User', role: 'user' }
      }),
      getServerUrl: () => 'http://localhost:3000',
      getAccessToken: vi.fn(async () => 'tok'),
      getTimerState: () => currentTimer,
      onTimerStateChange: (cb) => {
        listener = cb
        return () => {}
      },
      fetchFn,
      captureDisplay,
      runSync: vi.fn(async () => {}),
      randomFn: () => 0,
      isPackaged: () => false,
      getEnv: () => 'true' // 1m in test mode
    })

    initScreenshotMonitor()
    await vi.advanceTimersByTimeAsync(AUTO_CAPTURE_TEST_MIN_MS)
    expect(captureDisplay).toHaveBeenCalledTimes(1)

    // Pause mid-capture before capture resolves
    currentTimer = makeTimer('paused')
    listener!(currentTimer)
    resolveCapture({
      buffer: Buffer.from([0xff, 0xd8, 0xff, 0xe0]),
      width: 1280,
      height: 720,
      capturedAt: new Date().toISOString()
    })
    await Promise.resolve()
    await Promise.resolve()

    expect(postCalls).toHaveLength(0)
  })

  it('rotates oldest=1 once on 409 LIMIT_REACHED, drops if retry still fails, and keeps chain alive on errors', async () => {
    const currentTimer = makeTimer('running')
    let postCount = 0
    let deleteCount = 0
    const notifyAutoCapture = vi.fn()

    const fetchFn = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes('/api/screenshots/requests/pending')) {
        return new Response(JSON.stringify({ requests: [] }), { status: 200 })
      }
      if (init?.method === 'DELETE') {
        deleteCount += 1
        expect(url).toContain(`user_id=${USER_ID}&oldest=1`)
        return new Response(JSON.stringify({ success: true, deleted_count: 1 }), { status: 200 })
      }
      if (init?.method === 'POST') {
        postCount += 1
        // Cycle 1: first POST -> 409 LIMIT_REACHED, retry POST -> 201
        if (postCount === 1) {
          return new Response(JSON.stringify({ code: 'LIMIT_REACHED', count: 10, max: 10 }), {
            status: 409
          })
        }
        if (postCount === 2) {
          return new Response(JSON.stringify({ screenshot: { id: 's1' } }), { status: 201 })
        }
        // Cycle 2: both initial POST and retry POST return 409 -> drops without extra retries
        return new Response(JSON.stringify({ code: 'LIMIT_REACHED', count: 10, max: 10 }), {
          status: 409
        })
      }
      return new Response('{}', { status: 500 })
    })

    _setScreenshotServiceDepsForTest({
      getAuthStatus: () => ({
        authenticated: true,
        user: { id: USER_ID, email: 'u@example.com', name: 'User', role: 'user' }
      }),
      getServerUrl: () => 'http://localhost:3000',
      getAccessToken: vi.fn(async () => 'tok'),
      getTimerState: () => currentTimer,
      onTimerStateChange: () => () => {},
      fetchFn,
      captureDisplay: vi.fn(async () => ({
        buffer: Buffer.from([0xff, 0xd8, 0xff, 0xe0]),
        width: 1280,
        height: 720,
        capturedAt: new Date().toISOString()
      })),
      runSync: vi.fn(async () => {}),
      randomFn: () => 0,
      isPackaged: () => false,
      getEnv: () => 'true',
      notifyAutoCapture
    })

    initScreenshotMonitor()

    // Cycle 1: 409 -> DELETE oldest=1 -> retry succeeds (201) -> 1 notification
    await vi.advanceTimersByTimeAsync(AUTO_CAPTURE_TEST_MIN_MS)
    expect(deleteCount).toBe(1)
    expect(postCount).toBe(2)
    expect(notifyAutoCapture).toHaveBeenCalledTimes(1)

    // Cycle 2: 409 -> DELETE oldest=1 -> retry still 409 -> drops (no infinite retry, chain keeps going)
    await vi.advanceTimersByTimeAsync(AUTO_CAPTURE_TEST_MIN_MS)
    expect(deleteCount).toBe(2)
    expect(postCount).toBe(4)
    expect(notifyAutoCapture).toHaveBeenCalledTimes(1)
  })

  it('clamps captured_at inside the entry window and retries once with server Date on 400 invalid_captured_at', async () => {
    const nowMs = new Date('2026-12-07T10:10:00.000Z').getTime()
    const startedAtMs = new Date('2026-12-07T10:00:00.000Z').getTime()

    expect(
      clampCapturedAtToEntryWindow('2026-12-07T09:50:00.000Z', startedAtMs, nowMs)
    ).toBe('2026-12-07T10:00:00.000Z')
    expect(
      clampCapturedAtToEntryWindow('2026-12-07T10:20:00.000Z', startedAtMs, nowMs)
    ).toBe('2026-12-07T10:10:00.000Z')

    const uploadedUrls: string[] = []
    const fetchFn = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes('/api/screenshots/requests/pending')) {
        return new Response(JSON.stringify({ requests: [] }), { status: 200 })
      }
      if (init?.method === 'POST') {
        uploadedUrls.push(url)
        if (uploadedUrls.length === 1) {
          return new Response(
            JSON.stringify({
              error: 'invalid_captured_at',
              message: 'captured_at must be within the active entry window and not in the future'
            }),
            {
              status: 400,
              headers: {
                'Content-Type': 'application/json',
                Date: 'Mon, 07 Dec 2026 10:05:00 GMT'
              }
            }
          )
        }
        return new Response(JSON.stringify({ screenshot: { id: 's-ok' } }), { status: 201 })
      }
      return new Response('{}', { status: 500 })
    })

    const notifyAutoCapture = vi.fn()
    _setScreenshotServiceDepsForTest({
      getAuthStatus: () => ({
        authenticated: true,
        user: { id: USER_ID, email: 'u@example.com', name: 'User', role: 'user' }
      }),
      getServerUrl: () => 'http://localhost:3000',
      getAccessToken: vi.fn(async () => 'tok'),
      getTimerState: () => ({
        ...makeTimer('running'),
        startedAt: startedAtMs
      }),
      onTimerStateChange: () => () => {},
      fetchFn,
      captureDisplay: vi.fn(async () => ({
        buffer: Buffer.from([0xff, 0xd8, 0xff, 0xe0]),
        width: 1280,
        height: 720,
        capturedAt: new Date(nowMs).toISOString()
      })),
      runSync: vi.fn(async () => {}),
      now: () => nowMs,
      randomFn: () => 0,
      isPackaged: () => false,
      getEnv: () => 'true',
      notifyAutoCapture
    })

    initScreenshotMonitor()
    await vi.advanceTimersByTimeAsync(AUTO_CAPTURE_TEST_MIN_MS)

    expect(uploadedUrls).toHaveLength(2)
    expect(uploadedUrls[1]).toContain(encodeURIComponent('2026-12-07T10:05:00.000Z'))
    expect(notifyAutoCapture).toHaveBeenCalledTimes(1)
  })
})
