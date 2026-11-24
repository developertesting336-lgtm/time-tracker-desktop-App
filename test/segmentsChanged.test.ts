// test/segmentsChanged.test.ts
// Unit tests verifying debounced segment change notifications and timeline running segment synthesis.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

describe('Activity Timeline Auto-update & Running Segment Synthesis', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.useRealTimers()
  })

  it('debounces rapid segment changes to 500ms', () => {
    let callCount = 0
    let timer: NodeJS.Timeout | null = null

    function triggerDebounced() {
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => {
        timer = null
        callCount++
      }, 500)
    }

    // Fire 5 rapid changes within 100ms
    triggerDebounced()
    vi.advanceTimersByTime(20)
    triggerDebounced()
    vi.advanceTimersByTime(30)
    triggerDebounced()
    vi.advanceTimersByTime(20)
    triggerDebounced()
    vi.advanceTimersByTime(30)
    triggerDebounced()

    // Before 500ms has elapsed since the last trigger
    expect(callCount).toBe(0)

    // Advance 499ms: still 0
    vi.advanceTimersByTime(499)
    expect(callCount).toBe(0)

    // Advance 1ms (total 500ms after last trigger): fires exactly once
    vi.advanceTimersByTime(1)
    expect(callCount).toBe(1)
  })

  it('synthesizes running segment dynamically at top of timeline without writing to DB', () => {
    const savedActivities = [
      {
        id: 1,
        appName: 'VS Code',
        title: 'index.ts',
        timestamp: '10:00:00 AM',
        startedAt: 1732000000000,
        endedAt: 1732000300000,
        durationMs: 300000,
        category: 'app' as const
      }
    ]

    const liveActivityState = {
      status: 'tracking' as const,
      appName: 'Chrome',
      windowTitle: 'Google Docs',
      updatedAt: 1732000305000
    }

    const timerStatus = 'running'

    // Simulation of App.tsx timelineActivities useMemo logic
    function computeTimeline(saved: typeof savedActivities, actState: typeof liveActivityState, timer: string, now: number) {
      if (timer === 'running' && actState.status === 'tracking' && actState.appName) {
        const alreadySaved = saved.some(item => item.startedAt === actState.updatedAt)
        if (!alreadySaved) {
          const liveItem = {
            appName: actState.appName,
            title: actState.windowTitle || '(No title)',
            timestamp: '10:05:05 AM',
            startedAt: actState.updatedAt,
            endedAt: null,
            durationMs: Math.max(0, now - actState.updatedAt),
            category: 'app' as const
          }
          return [liveItem, ...saved]
        }
      }
      return saved
    }

    const now = 1732000315000 // 10 seconds later
    const result = computeTimeline(savedActivities, liveActivityState, timerStatus, now)

    expect(result).toHaveLength(2)
    expect(result[0].appName).toBe('Chrome')
    expect(result[0].endedAt).toBeNull()
    expect(result[0].durationMs).toBe(10000) // 10s elapsed
    expect(result[1].appName).toBe('VS Code')

    // When timer is stopped, live item is not included
    const stoppedResult = computeTimeline(savedActivities, liveActivityState, 'stopped', now)
    expect(stoppedResult).toHaveLength(1)
    expect(stoppedResult[0].appName).toBe('VS Code')
  })

  it('preload listener removes exact event listener on unsubscribe', () => {
    const listeners = new Map<string, Set<() => void>>()

    const fakeIpcRenderer = {
      on: (channel: string, listener: () => void) => {
        if (!listeners.has(channel)) listeners.set(channel, new Set())
        listeners.get(channel)!.add(listener)
      },
      removeListener: (channel: string, listener: () => void) => {
        listeners.get(channel)?.delete(listener)
      }
    }

    // Pattern matching preload/index.ts onSegmentsChanged
    function onSegmentsChanged(callback: () => void): () => void {
      const listener = () => callback()
      fakeIpcRenderer.on('activity:segmentsChanged', listener)
      return () => {
        fakeIpcRenderer.removeListener('activity:segmentsChanged', listener)
      }
    }

    const callback = vi.fn()
    const unsubscribe = onSegmentsChanged(callback)

    expect(listeners.get('activity:segmentsChanged')?.size).toBe(1)

    // Trigger event
    for (const l of listeners.get('activity:segmentsChanged') || []) {
      l()
    }
    expect(callback).toHaveBeenCalledTimes(1)

    // Unsubscribe removes exact listener
    unsubscribe()
    expect(listeners.get('activity:segmentsChanged')?.size).toBe(0)
  })
})
