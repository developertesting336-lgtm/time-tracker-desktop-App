import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import {
  createScreenshotAutoRefreshController,
  hasScreenshotListChanged,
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
