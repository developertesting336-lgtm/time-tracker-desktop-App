import { describe, it, expect } from 'vitest'
import {
  calculateElapsedSeconds,
  computeLiveElapsedSeconds,
  formatTime,
  formatDuration
} from '../src/shared/timeUtils'

describe('calculateElapsedSeconds (Bug 1)', () => {
  it('calculates elapsed time strictly using timestamps and idle subtraction', () => {
    const startedAt = 1000000
    const endedAt = 1060000 // 60,000 ms = 60s
    const idleMs = 10000 // 10s idle

    const elapsed = calculateElapsedSeconds(startedAt, endedAt, idleMs)
    expect(elapsed).toBe(50)
  })

  it('uses Math.round(ms / 1000) so 10:06:55 to 10:10:58 gives exactly 4m 3s (243s)', () => {
    // 10:06:55 to 10:10:58 is exactly 4 minutes and 3 seconds = 243,000 ms
    const startedAt = new Date('2026-11-18T10:06:55.000Z').getTime()
    const endedAt = new Date('2026-11-18T10:10:58.000Z').getTime()

    const elapsed = calculateElapsedSeconds(startedAt, endedAt, 0)
    expect(elapsed).toBe(243)
    expect(formatDuration(elapsed)).toBe('4m 3s')
  })

  it('correctly rounds sub-second millisecond differences', () => {
    const start = 1000000
    // 242,600 ms -> should round to 243 seconds
    const end = start + 242600
    expect(calculateElapsedSeconds(start, end, 0)).toBe(243)

    // 242,400 ms -> should round to 242 seconds
    const endLower = start + 242400
    expect(calculateElapsedSeconds(start, endLower, 0)).toBe(242)

    // Specific test case per review: 13:43:21.600 -> 13:43:23.900 (2300ms -> rounds to 2s)
    const testStart = new Date('2026-11-18T13:43:21.600Z').getTime()
    const testEnd = new Date('2026-11-18T13:43:23.900Z').getTime()
    expect(calculateElapsedSeconds(testStart, testEnd, 0)).toBe(2)
  })

  it('returns 0 when diff is non-positive or idle exceeds duration', () => {
    const start = 1000000
    expect(calculateElapsedSeconds(start, start - 5000, 0)).toBe(0)
    expect(calculateElapsedSeconds(start, start + 5000, 10000)).toBe(0)
  })

  it('calculates back-dated idle pause session duration accurately without double-subtraction', () => {
    // Session started at 10:00:00, user worked actively for 10 minutes until 10:10:00
    // At 10:15:00, idle detection triggers (300s of inactivity)
    // EndedAt was backdated to 10:10:00 (when idle began)
    const startedAt = new Date('2026-11-18T10:00:00.000Z').getTime()
    const backdatedEndedAt = new Date('2026-11-18T10:10:00.000Z').getTime() // 10 minutes = 600s

    // With idle already excluded by backdating endedAt, idleMs deduction is 0
    const elapsed = calculateElapsedSeconds(startedAt, backdatedEndedAt, 0)
    expect(elapsed).toBe(600)
    expect(formatDuration(elapsed)).toBe('10m')
  })

  it('formats digital clock HH:MM:SS correctly', () => {
    expect(formatTime(0)).toBe('00:00:00')
    expect(formatTime(65)).toBe('00:01:05')
    expect(formatTime(3665)).toBe('01:01:05')
  })
})

describe('computeLiveElapsedSeconds', () => {
  it('computes live elapsed seconds for running entries and clamps clock skew to 0', () => {
    expect(
      computeLiveElapsedSeconds(
        { status: 'running', startedAt: 1_000_000, accumulatedMs: 0, durationMs: 0 },
        1_045_000
      )
    ).toBe(45)

    // Clock moved backwards -> clamped to 0
    expect(
      computeLiveElapsedSeconds(
        { status: 'running', startedAt: 1_000_000, accumulatedMs: 0, durationMs: 0 },
        990_000
      )
    ).toBe(0)
  })

  it('freezes paused entries at accumulatedMs regardless of nowMs', () => {
    expect(
      computeLiveElapsedSeconds(
        { status: 'paused', startedAt: 1_000_000, accumulatedMs: 120_000, durationMs: 0 },
        5_000_000
      )
    ).toBe(120)
  })

  it('returns stored durationMs for stopped entries', () => {
    expect(
      computeLiveElapsedSeconds(
        { status: 'stopped', startedAt: 1_000_000, accumulatedMs: 120_000, durationMs: 305_000 },
        5_000_000
      )
    ).toBe(305)
  })

  it('computes paused-then-resumed entries by adding accumulatedMs and current running delta', () => {
    expect(
      computeLiveElapsedSeconds(
        { status: 'running', startedAt: 2_000_000, accumulatedMs: 120_000, durationMs: 0 },
        2_015_000
      )
    ).toBe(135)
  })
})
