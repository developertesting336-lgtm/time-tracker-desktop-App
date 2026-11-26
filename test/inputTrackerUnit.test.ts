import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import type { BrowserWindow } from 'electron'
import type { InputBucketRecord } from '../src/main/db'
import {
  _resetInputTrackerForTest,
  initInputTracker,
  setInputTrackingEnabled,
  safeOnTimerResume,
  safeOnTimerPause,
  shutdownInputTracker,
  getCurrentStats,
  getInputStatus,
  type UiohookLike
} from '../src/main/services/inputTracker'

class FakeUiohook implements UiohookLike {
  public started = false
  public stopped = false
  private handlers: Record<string, Array<() => void>> = {}

  on(event: 'keydown' | 'mousedown' | 'wheel' | 'mousemove', listener: () => void): this {
    if (!this.handlers[event]) this.handlers[event] = []
    this.handlers[event].push(listener)
    return this
  }

  start(): void {
    this.started = true
  }

  stop(): void {
    this.stopped = true
  }

  emit(event: 'keydown' | 'mousedown' | 'wheel' | 'mousemove'): void {
    for (const fn of this.handlers[event] ?? []) {
      fn()
    }
  }
}

describe('inputTracker service (fake hook)', () => {
  let fakeHook: FakeUiohook
  let settings: Map<string, string>
  let insertedBuckets: InputBucketRecord[]
  let currentNow: number
  let sentMessages: Array<{ channel: string; payload: unknown }>

  beforeEach(() => {
    vi.useFakeTimers()
    fakeHook = new FakeUiohook()
    settings = new Map<string, string>()
    insertedBuckets = []
    currentNow = 1_700_000_000_000
    sentMessages = []

    const fakeWin = {
      isDestroyed: () => false,
      webContents: {
        send: (channel: string, payload: unknown) => {
          sentMessages.push({ channel, payload })
        }
      }
    } as unknown as BrowserWindow

    _resetInputTrackerForTest({
      loadHook: () => fakeHook,
      getSetting: (k, def) => settings.get(k) ?? def,
      setSetting: (k, v) => {
        settings.set(k, v)
      },
      insertInputBucket: (b) => {
        insertedBuckets.push(b)
      },
      getPlatform: () => 'win32',
      getEnv: () => undefined,
      isTrustedAccessibility: () => true,
      getWindows: () => [fakeWin],
      now: () => currentNow
    })
  })

  afterEach(() => {
    shutdownInputTracker()
    vi.useRealTimers()
  })

  it('is disabled by default and does not load or start hook', () => {
    initInputTracker()
    expect(fakeHook.started).toBe(false)
    expect(getInputStatus()).toEqual({
      available: true,
      enabled: false,
      reason: 'disabled'
    })
  })

  it('counts events only while timer is running and tracking is enabled', () => {
    settings.set('inputTrackingEnabled', 'true')
    initInputTracker()
    expect(fakeHook.started).toBe(true)
    expect(getInputStatus()).toEqual({ available: true, enabled: true, reason: 'ok' })

    // Not running yet -> ignored
    fakeHook.emit('keydown')
    fakeHook.emit('mousedown')
    fakeHook.emit('wheel')
    fakeHook.emit('mousemove')
    expect(getCurrentStats()).toMatchObject({ keys: 0, clicks: 0, mouseActiveSeconds: 0 })

    // Start timer -> counts
    safeOnTimerResume('entry-1')
    fakeHook.emit('keydown')
    fakeHook.emit('keydown')
    fakeHook.emit('mousedown')
    fakeHook.emit('mousemove')
    currentNow += 1000
    fakeHook.emit('wheel')
    expect(getCurrentStats()).toMatchObject({
      keys: 2,
      clicks: 1,
      mouseActiveSeconds: 2,
      entryId: 'entry-1'
    })

    // Pause -> flushes and stops counting
    currentNow += 1000
    safeOnTimerPause()
    expect(insertedBuckets).toHaveLength(1)
    expect(insertedBuckets[0]).toMatchObject({
      entry_id: 'entry-1',
      key_count: 2,
      click_count: 1,
      mouse_active_seconds: 2
    })

    fakeHook.emit('keydown')
    fakeHook.emit('mousemove')
    expect(getCurrentStats().keys).toBe(0)
    expect(getCurrentStats().mouseActiveSeconds).toBe(0)
  })

  it('counts 1,000 mouse moves in the same second as mouseActiveSeconds = 1', () => {
    settings.set('inputTrackingEnabled', 'true')
    initInputTracker()
    safeOnTimerResume('entry-1')

    for (let i = 0; i < 1000; i++) {
      fakeHook.emit('mousemove')
    }
    expect(getCurrentStats().mouseActiveSeconds).toBe(1)
  })

  it('counts a move and a wheel in the same second as 1', () => {
    settings.set('inputTrackingEnabled', 'true')
    initInputTracker()
    safeOnTimerResume('entry-1')

    fakeHook.emit('mousemove')
    fakeHook.emit('wheel')
    expect(getCurrentStats().mouseActiveSeconds).toBe(1)
  })

  it('counts moves in 3 different seconds as 3', () => {
    settings.set('inputTrackingEnabled', 'true')
    initInputTracker()
    safeOnTimerResume('entry-1')

    fakeHook.emit('mousemove')
    currentNow += 1000
    fakeHook.emit('mousemove')
    currentNow += 1000
    fakeHook.emit('wheel')
    expect(getCurrentStats().mouseActiveSeconds).toBe(3)
  })

  it('ignores events while timer is stopped, paused, or idle (0)', () => {
    settings.set('inputTrackingEnabled', 'true')
    initInputTracker()

    // Stopped
    fakeHook.emit('keydown')
    fakeHook.emit('mousedown')
    fakeHook.emit('mousemove')
    fakeHook.emit('wheel')
    expect(getCurrentStats()).toMatchObject({ keys: 0, clicks: 0, mouseActiveSeconds: 0 })

    // Running then paused (including idle auto-pause path which calls safeOnTimerPause)
    safeOnTimerResume('entry-1')
    safeOnTimerPause()
    currentNow += 1000
    fakeHook.emit('keydown')
    fakeHook.emit('mousedown')
    fakeHook.emit('mousemove')
    fakeHook.emit('wheel')
    expect(getCurrentStats()).toMatchObject({ keys: 0, clicks: 0, mouseActiveSeconds: 0 })
    expect(insertedBuckets).toHaveLength(0)
  })

  it('resets lastMouseSec on bucket rollover so first event in new bucket counts even in same second', () => {
    settings.set('inputTrackingEnabled', 'true')
    initInputTracker()
    safeOnTimerResume('entry-1')

    fakeHook.emit('keydown')
    fakeHook.emit('mousemove')
    expect(getCurrentStats().mouseActiveSeconds).toBe(1)

    // Rollover after 60s without advancing currentNow second: keydown makes bucket non-empty so it flushes and resets lastMouseSec
    vi.advanceTimersByTime(60_000)
    expect(insertedBuckets).toHaveLength(1)
    expect(insertedBuckets[0].mouse_active_seconds).toBe(0) // clamped to 0s since currentNow didn't advance

    // First event in new bucket at the exact same currentNow second still counts
    fakeHook.emit('mousemove')
    expect(getCurrentStats().mouseActiveSeconds).toBe(1)
  })

  it('clamps mouseActiveSeconds to the bucket duration when flushing', () => {
    settings.set('inputTrackingEnabled', 'true')
    initInputTracker()
    safeOnTimerResume('entry-1')

    // Simulate 5 distinct seconds of activity in a 2-second bucket window
    fakeHook.emit('mousemove')
    currentNow += 1000
    fakeHook.emit('mousemove')
    currentNow += 1000
    fakeHook.emit('mousemove')
    // Rewind clock slightly so bucket duration is 2s while mouseActiveSeconds=3
    currentNow -= 500
    safeOnTimerPause()

    expect(insertedBuckets).toHaveLength(1)
    expect(insertedBuckets[0].mouse_active_seconds).toBe(2)
  })

  it('skips empty buckets on 60s flush and pause, and safeOnTimerPause is a no-op when not tracking', () => {
    settings.set('inputTrackingEnabled', 'true')
    initInputTracker()

    safeOnTimerPause()
    expect(insertedBuckets).toHaveLength(0)

    safeOnTimerResume('entry-1')
    vi.advanceTimersByTime(60_000)
    expect(insertedBuckets).toHaveLength(0)

    safeOnTimerPause()
    expect(insertedBuckets).toHaveLength(0)
  })

  it('flushes every 60s while tracking and throttles IPC broadcasts to max 1/sec', () => {
    settings.set('inputTrackingEnabled', 'true')
    initInputTracker()
    safeOnTimerResume('entry-1')

    fakeHook.emit('keydown')
    fakeHook.emit('keydown')
    expect(sentMessages).toHaveLength(1)

    currentNow += 1000
    fakeHook.emit('keydown')
    expect(sentMessages).toHaveLength(2)

    currentNow += 59_000
    vi.advanceTimersByTime(60_000)
    expect(insertedBuckets).toHaveLength(1)
    expect(insertedBuckets[0].key_count).toBe(3)
  })

  it('triggers crash guard if inputInitInProgress is true at startup and clears the flag', () => {
    settings.set('inputTrackingEnabled', 'true')
    settings.set('inputInitInProgress', 'true')

    initInputTracker()
    expect(fakeHook.started).toBe(false)
    expect(getInputStatus()).toEqual({
      available: false,
      enabled: false,
      reason: 'crash-guard'
    })
    expect(settings.get('inputInitInProgress')).toBe('false')
  })

  it('reports load-failed when require(uiohook-napi) throws', () => {
    _resetInputTrackerForTest({
      loadHook: () => {
        throw new Error('native binary missing')
      },
      getSetting: (k, def) => settings.get(k) ?? def,
      setSetting: (k, v) => {
        settings.set(k, v)
      },
      insertInputBucket: (b) => {
        insertedBuckets.push(b)
      },
      getPlatform: () => 'win32'
    })

    settings.set('inputTrackingEnabled', 'true')
    initInputTracker()
    expect(getInputStatus()).toEqual({
      available: false,
      enabled: false,
      reason: 'load-failed'
    })
    expect(settings.get('inputInitInProgress')).toBe('false')
  })

  it('starts counting immediately when enabled while timer is already running', () => {
    initInputTracker()
    safeOnTimerResume('entry-running')

    const status = setInputTrackingEnabled(true)
    expect(status).toEqual({ available: true, enabled: true, reason: 'ok' })
    expect(fakeHook.started).toBe(true)

    fakeHook.emit('keydown')
    expect(getCurrentStats()).toMatchObject({ keys: 1, entryId: 'entry-running' })

    currentNow += 1000
    safeOnTimerPause()
    expect(insertedBuckets).toHaveLength(1)
    expect(insertedBuckets[0]).toMatchObject({ entry_id: 'entry-running', key_count: 1 })
  })

  it('safeOnTimerResume and safeOnTimerPause never throw even when underlying deps throw', () => {
    _resetInputTrackerForTest({
      loadHook: () => fakeHook,
      getSetting: () => 'true',
      setSetting: () => {},
      insertInputBucket: () => {
        throw new Error('db write exploded')
      },
      now: () => {
        throw new Error('clock exploded')
      }
    })

    expect(() => safeOnTimerResume('entry-err')).not.toThrow()
    expect(() => safeOnTimerPause()).not.toThrow()
  })
})
