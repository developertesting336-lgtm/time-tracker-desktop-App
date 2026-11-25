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
  type UiohookLike,
  type UiohookMouseEvent
} from '../src/main/services/inputTracker'

class FakeUiohook implements UiohookLike {
  public started = false
  public stopped = false
  private handlers: Record<string, Array<(e?: UiohookMouseEvent) => void>> = {}

  on(event: 'keydown' | 'mousedown' | 'wheel' | 'mousemove', listener: (e?: UiohookMouseEvent) => void): this {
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

  emit(event: 'keydown' | 'mousedown' | 'wheel' | 'mousemove', payload?: UiohookMouseEvent): void {
    for (const fn of this.handlers[event] ?? []) {
      fn(payload)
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
    fakeHook.emit('mousemove', { x: 0, y: 0 })
    fakeHook.emit('mousemove', { x: 30, y: 40 })
    expect(getCurrentStats()).toMatchObject({ keys: 0, clicks: 0, scrolls: 0, distancePx: 0 })

    // Start timer -> counts
    safeOnTimerResume('entry-1')
    fakeHook.emit('keydown')
    fakeHook.emit('keydown')
    fakeHook.emit('mousedown')
    fakeHook.emit('wheel')
    fakeHook.emit('mousemove', { x: 0, y: 0 })
    fakeHook.emit('mousemove', { x: 3, y: 4 }) // hypot = 5
    expect(getCurrentStats()).toMatchObject({
      keys: 2,
      clicks: 1,
      scrolls: 1,
      distancePx: 5,
      entryId: 'entry-1'
    })

    // Pause -> flushes and stops counting
    safeOnTimerPause()
    expect(insertedBuckets).toHaveLength(1)
    expect(insertedBuckets[0]).toMatchObject({
      entry_id: 'entry-1',
      key_count: 2,
      click_count: 1,
      scroll_count: 1,
      mouse_distance_px: 5
    })

    fakeHook.emit('keydown')
    expect(getCurrentStats().keys).toBe(0)
  })

  it('resets last mouse position when tracking begins so jump across pause is not counted', () => {
    settings.set('inputTrackingEnabled', 'true')
    initInputTracker()

    safeOnTimerResume('entry-1')
    fakeHook.emit('mousemove', { x: 100, y: 100 })
    fakeHook.emit('mousemove', { x: 103, y: 104 }) // +5
    safeOnTimerPause()
    expect(insertedBuckets[0].mouse_distance_px).toBe(5)

    // Resume at a far away coordinate -> first move only sets baseline, distance stays 0
    safeOnTimerResume('entry-1')
    fakeHook.emit('mousemove', { x: 900, y: 900 })
    expect(getCurrentStats().distancePx).toBe(0)
    fakeHook.emit('mousemove', { x: 906, y: 908 }) // +10
    expect(getCurrentStats().distancePx).toBe(10)
  })

  it('skips empty buckets on 60s flush and pause, and safeOnTimerPause is a no-op when not tracking', () => {
    settings.set('inputTrackingEnabled', 'true')
    initInputTracker()

    // Pause when not tracking -> no-op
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
    expect(sentMessages).toHaveLength(1) // throttled within 1s

    currentNow += 1000
    fakeHook.emit('keydown')
    expect(sentMessages).toHaveLength(2)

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
    initInputTracker() // disabled by default
    safeOnTimerResume('entry-running') // recorded even while disabled

    const status = setInputTrackingEnabled(true)
    expect(status).toEqual({ available: true, enabled: true, reason: 'ok' })
    expect(fakeHook.started).toBe(true)

    fakeHook.emit('keydown')
    expect(getCurrentStats()).toMatchObject({ keys: 1, entryId: 'entry-running' })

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
