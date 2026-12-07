import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import {
  createScreenshotAutoRefreshController,
  hasScreenshotListChanged,
  resolveNextSelectedScreenshotId,
  shouldFollowAfterManualSelect,
  SCREENSHOT_AUTO_REFRESH_INTERVAL_MS,
  SCREENSHOT_AUTO_REFRESH_MAX_BACKOFF_MS
} from '../src/renderer/src/pages/dashboard/screenshotAutoRefresh'

describe('screenshotAutoRefresh', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('detects unchanged vs changed screenshot lists by IDs and total count', () => {
    expect(hasScreenshotListChanged(['a', 'b'], 2, ['a', 'b'], 2)).toBe(false)
    expect(hasScreenshotListChanged(['a', 'b'], 2, ['a', 'b'], 3)).toBe(true)
    expect(hasScreenshotListChanged(['a', 'b'], 2, ['c', 'a'], 2)).toBe(true)
    expect(hasScreenshotListChanged(['a'], 1, ['a', 'b'], 2)).toBe(true)
  })

  it('detects 10-per-user rotation (same length and total, oldest removed and newest added) and selects newest', () => {
    const prevTen = ['s10', 's9', 's8', 's7', 's6', 's5', 's4', 's3', 's2', 's1']
    const nextTen = ['s11', 's10', 's9', 's8', 's7', 's6', 's5', 's4', 's3', 's2']
    expect(hasScreenshotListChanged(prevTen, 10, nextTen, 10)).toBe(true)
    expect(
      resolveNextSelectedScreenshotId({
        prevIds: prevTen,
        nextIds: nextTen,
        prevSelectedId: 's10',
        followingLatest: true,
        fullscreenOpen: false,
        isMutating: false,
        isSilent: true
      })
    ).toBe('s11')
  })

  it('runs a single timer, clears on stop, and skips polling while hidden', async () => {
    let hidden = false
    const onRefresh = vi.fn(async () => true)
    const controller = createScreenshotAutoRefreshController({
      onRefresh,
      isHidden: () => hidden
    })

    controller.start()
    controller.start() // idempotent, must not create a second timer

    await vi.advanceTimersByTimeAsync(SCREENSHOT_AUTO_REFRESH_INTERVAL_MS)
    expect(onRefresh).toHaveBeenCalledTimes(1)

    // Hidden -> tick skips onRefresh
    hidden = true
    await vi.advanceTimersByTimeAsync(SCREENSHOT_AUTO_REFRESH_INTERVAL_MS)
    expect(onRefresh).toHaveBeenCalledTimes(1)

    // Visible again + triggerNow -> runs immediately
    hidden = false
    controller.triggerNow()
    await Promise.resolve()
    expect(onRefresh).toHaveBeenCalledTimes(2)

    // Stop -> clears timer so advancing does not fire again
    controller.stop()
    await vi.advanceTimersByTimeAsync(SCREENSHOT_AUTO_REFRESH_INTERVAL_MS * 3)
    expect(onRefresh).toHaveBeenCalledTimes(2)
  })

  it('prevents overlapping refreshes when a previous request is still in flight', async () => {
    let resolveFirst!: (ok: boolean) => void
    const onRefresh = vi.fn(
      () =>
        new Promise<boolean>((resolve) => {
          resolveFirst = resolve
        })
    )
    const controller = createScreenshotAutoRefreshController({ onRefresh })
    controller.start()

    await vi.advanceTimersByTimeAsync(SCREENSHOT_AUTO_REFRESH_INTERVAL_MS)
    expect(onRefresh).toHaveBeenCalledTimes(1)

    // triggerNow while still in flight must be ignored
    controller.triggerNow()
    expect(onRefresh).toHaveBeenCalledTimes(1)

    resolveFirst(true)
    await Promise.resolve()
    controller.stop()
  })

  it('backs off exponentially up to 60s on errors and resets to 15s on success', async () => {
    let shouldSucceed = false
    const onRefresh = vi.fn(async () => shouldSucceed)
    const controller = createScreenshotAutoRefreshController({ onRefresh })
    controller.start()

    expect(controller.getCurrentIntervalMs()).toBe(15_000)

    // Fail #1 -> 30s
    await vi.advanceTimersByTimeAsync(15_000)
    expect(onRefresh).toHaveBeenCalledTimes(1)
    expect(controller.getCurrentIntervalMs()).toBe(30_000)

    // Fail #2 -> 60s (capped)
    await vi.advanceTimersByTimeAsync(30_000)
    expect(onRefresh).toHaveBeenCalledTimes(2)
    expect(controller.getCurrentIntervalMs()).toBe(SCREENSHOT_AUTO_REFRESH_MAX_BACKOFF_MS)

    // Fail #3 -> stays at 60s
    await vi.advanceTimersByTimeAsync(60_000)
    expect(onRefresh).toHaveBeenCalledTimes(3)
    expect(controller.getCurrentIntervalMs()).toBe(60_000)

    // Succeed -> resets to 15s
    shouldSucceed = true
    await vi.advanceTimersByTimeAsync(60_000)
    expect(onRefresh).toHaveBeenCalledTimes(4)
    expect(controller.getCurrentIntervalMs()).toBe(15_000)

    controller.stop()
  })
})

describe('follow-latest selection logic', () => {
  it('selects new newest id when following is on and fullscreen/mutating are false', () => {
    expect(
      resolveNextSelectedScreenshotId({
        prevIds: ['s2', 's1'],
        nextIds: ['s3', 's2', 's1'],
        prevSelectedId: 's2',
        followingLatest: true,
        fullscreenOpen: false,
        isMutating: false,
        isSilent: true
      })
    ).toBe('s3')
  })

  it('keeps previous selection when following is off, fullscreen is open, mutating, or list has no new newest id', () => {
    expect(
      resolveNextSelectedScreenshotId({
        prevIds: ['s2', 's1'],
        nextIds: ['s3', 's2', 's1'],
        prevSelectedId: 's1',
        followingLatest: false,
        fullscreenOpen: false,
        isMutating: false,
        isSilent: true
      })
    ).toBe('s1')

    expect(
      resolveNextSelectedScreenshotId({
        prevIds: ['s2', 's1'],
        nextIds: ['s3', 's2', 's1'],
        prevSelectedId: 's2',
        followingLatest: true,
        fullscreenOpen: true,
        isMutating: false,
        isSilent: true
      })
    ).toBe('s2')

    expect(
      resolveNextSelectedScreenshotId({
        prevIds: ['s2', 's1'],
        nextIds: ['s3', 's2', 's1'],
        prevSelectedId: 's2',
        followingLatest: true,
        fullscreenOpen: false,
        isMutating: true,
        isSilent: true
      })
    ).toBe('s2')

    expect(
      resolveNextSelectedScreenshotId({
        prevIds: ['s2', 's1'],
        nextIds: ['s2', 's1'],
        prevSelectedId: 's1',
        followingLatest: true,
        fullscreenOpen: false,
        isMutating: false,
        isSilent: true
      })
    ).toBe('s1')
  })

  it('updates following flag on manual pick and falls back to newest when deleted', () => {
    expect(shouldFollowAfterManualSelect('s1', 's3')).toBe(false)
    expect(shouldFollowAfterManualSelect('s3', 's3')).toBe(true)

    expect(
      resolveNextSelectedScreenshotId({
        prevIds: ['s3', 's2', 's1'],
        nextIds: ['s3', 's2'],
        prevSelectedId: 's1',
        followingLatest: false,
        fullscreenOpen: false,
        isMutating: false,
        isSilent: true
      })
    ).toBe('s3')
  })
})
