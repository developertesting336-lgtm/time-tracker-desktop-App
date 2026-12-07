export const SCREENSHOT_AUTO_REFRESH_INTERVAL_MS = 15_000
export const SCREENSHOT_AUTO_REFRESH_MAX_BACKOFF_MS = 60_000

export function hasScreenshotListChanged(
  prevIds: readonly string[],
  prevTotal: number,
  nextIds: readonly string[],
  nextTotal: number
): boolean {
  if (prevTotal !== nextTotal || prevIds.length !== nextIds.length) {
    return true
  }
  for (let i = 0; i < prevIds.length; i++) {
    if (prevIds[i] !== nextIds[i]) {
      return true
    }
  }
  return false
}

export interface FollowLatestSelectionInput {
  prevIds: readonly string[]
  nextIds: readonly string[]
  prevSelectedId: string | null
  followingLatest: boolean
  fullscreenOpen: boolean
  isMutating: boolean
  isSilent: boolean
  preferredSelectedId?: string | null
}

export function resolveNextSelectedScreenshotId(input: FollowLatestSelectionInput): string | null {
  const {
    prevIds,
    nextIds,
    prevSelectedId,
    followingLatest,
    fullscreenOpen,
    isMutating,
    isSilent,
    preferredSelectedId
  } = input

  if (nextIds.length === 0) return null

  if (preferredSelectedId && nextIds.includes(preferredSelectedId)) {
    return preferredSelectedId
  }

  const prevNewestId = prevIds[0] ?? null
  const nextNewestId = nextIds[0] ?? null
  const hasNewNewest = nextNewestId !== null && nextNewestId !== prevNewestId

  if (isSilent && hasNewNewest && followingLatest && !fullscreenOpen && !isMutating) {
    return nextNewestId
  }

  if (prevSelectedId && nextIds.includes(prevSelectedId)) {
    return prevSelectedId
  }

  return nextIds[0] ?? null
}

export function shouldFollowAfterManualSelect(
  selectedId: string,
  newestId: string | null
): boolean {
  return newestId !== null && selectedId === newestId
}

export interface ScreenshotAutoRefreshOptions {
  onRefresh: () => Promise<boolean>
  isHidden?: () => boolean
  baseIntervalMs?: number
  maxBackoffMs?: number
}

export interface ScreenshotAutoRefreshController {
  start: () => void
  stop: () => void
  triggerNow: () => void
  getCurrentIntervalMs: () => number
}

/**
 * Single-timer background refresh controller with overlap protection,
 * visibility awareness, and exponential backoff up to maxBackoffMs on errors.
 */
export function createScreenshotAutoRefreshController(
  options: ScreenshotAutoRefreshOptions
): ScreenshotAutoRefreshController {
  const baseIntervalMs = options.baseIntervalMs ?? SCREENSHOT_AUTO_REFRESH_INTERVAL_MS
  const maxBackoffMs = options.maxBackoffMs ?? SCREENSHOT_AUTO_REFRESH_MAX_BACKOFF_MS
  const isHidden = options.isHidden ?? (() => false)

  let timer: ReturnType<typeof setTimeout> | null = null
  let active = false
  let inFlight = false
  let generation = 0
  let currentIntervalMs = baseIntervalMs

  const clearScheduledTimer = (): void => {
    if (timer !== null) {
      clearTimeout(timer)
      timer = null
    }
  }

  const scheduleNext = (expectedGen: number): void => {
    if (!active || expectedGen !== generation) return
    clearScheduledTimer()
    timer = setTimeout(() => {
      timer = null
      void runTick(expectedGen)
    }, currentIntervalMs)
  }

  const runTick = async (expectedGen: number): Promise<void> => {
    if (!active || expectedGen !== generation) return
    if (inFlight) return

    if (isHidden()) {
      scheduleNext(expectedGen)
      return
    }

    inFlight = true
    let ok: boolean
    try {
      ok = await options.onRefresh()
    } catch {
      ok = false
    } finally {
      inFlight = false
    }

    if (!active || expectedGen !== generation) return

    currentIntervalMs = ok
      ? baseIntervalMs
      : Math.min(maxBackoffMs, currentIntervalMs * 2)

    scheduleNext(expectedGen)
  }

  return {
    start: () => {
      if (active) return
      active = true
      generation += 1
      currentIntervalMs = baseIntervalMs
      scheduleNext(generation)
    },
    stop: () => {
      active = false
      generation += 1
      currentIntervalMs = baseIntervalMs
      clearScheduledTimer()
    },
    triggerNow: () => {
      if (!active || inFlight || isHidden()) return
      clearScheduledTimer()
      void runTick(generation)
    },
    getCurrentIntervalMs: () => currentIntervalMs
  }
}
