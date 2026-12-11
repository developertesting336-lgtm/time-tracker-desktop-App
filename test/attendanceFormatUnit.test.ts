import { describe, expect, it } from 'vitest'
import {
  formatAttendanceDuration,
  formatTimeInTimezone,
  getAlertReasonMeta,
  getAttendanceStatusMeta,
  getCurrentMonthInTimezone,
  getSupportedTimezones,
  getTodayInTimezone
} from '../src/shared/attendanceFormat'

describe('attendanceFormat helpers', () => {
  it('formats durations as 0m, <1m, minutes, and zero-padded hours', () => {
    expect(formatAttendanceDuration(0)).toBe('0m')
    expect(formatAttendanceDuration(null)).toBe('0m')
    expect(formatAttendanceDuration(-500)).toBe('0m')
    expect(formatAttendanceDuration(30_000)).toBe('<1m')
    expect(formatAttendanceDuration(59_999)).toBe('<1m')
    expect(formatAttendanceDuration(60_000)).toBe('1m')
    expect(formatAttendanceDuration(45 * 60_000)).toBe('45m')
    expect(formatAttendanceDuration(7 * 3600_000 + 5 * 60_000)).toBe('7h 05m')
    expect(formatAttendanceDuration(8 * 3600_000)).toBe('8h 00m')
  })

  it('formats ISO timestamps in the given schedule timezone, including DST transitions', () => {
    expect(formatTimeInTimezone(null, 'America/New_York')).toBe('—')
    expect(formatTimeInTimezone('not-a-date', 'America/New_York')).toBe('—')

    // 2026-03-08 is US spring-forward DST day (EST -05:00 -> EDT -04:00 at 02:00 local / 07:00Z)
    // 14:05:00Z is 10:05 AM EDT (-04:00)
    expect(formatTimeInTimezone('2026-03-08T14:05:00.000Z', 'America/New_York')).toBe('10:05 AM')
    // Before spring-forward: 06:30:00Z is 01:30 AM EST (-05:00)
    expect(formatTimeInTimezone('2026-03-08T06:30:00.000Z', 'America/New_York')).toBe('01:30 AM')

    // Same instant in Asia/Kolkata (+05:30): 14:05Z -> 07:35 PM
    expect(formatTimeInTimezone('2026-03-08T14:05:00.000Z', 'Asia/Kolkata')).toBe('07:35 PM')

    // Near-midnight IST: 2026-12-10T19:00:00.000Z is 2026-12-11 00:30 AM in Asia/Kolkata
    expect(formatTimeInTimezone('2026-12-10T19:00:00.000Z', 'Asia/Kolkata')).toBe('12:30 AM')
    expect(getTodayInTimezone('Asia/Kolkata', new Date('2026-12-10T19:00:00.000Z'))).toBe(
      '2026-12-11'
    )
  })

  it('computes today and current month in the schedule timezone', () => {
    // 2026-03-01T01:30:00Z is still 2026-02-28 in America/New_York (-05:00)
    const instant = new Date('2026-03-01T01:30:00.000Z')
    expect(getTodayInTimezone('America/New_York', instant)).toBe('2026-02-28')
    expect(getCurrentMonthInTimezone('America/New_York', instant)).toBe('2026-02')
    expect(getTodayInTimezone('UTC', instant)).toBe('2026-03-01')
    expect(getCurrentMonthInTimezone('UTC', instant)).toBe('2026-03')
  })

  it('maps status labels and alert reasons to expected labels and badge variants', () => {
    expect(getAttendanceStatusMeta('present')).toEqual({ label: 'Present', variant: 'success' })
    expect(getAttendanceStatusMeta('late')).toEqual({ label: 'Late', variant: 'warning' })
    expect(getAttendanceStatusMeta('early_departure')).toEqual({
      label: 'Early departure',
      variant: 'warning'
    })
    expect(getAttendanceStatusMeta('late_early')).toEqual({
      label: 'Late + early',
      variant: 'danger'
    })
    expect(getAttendanceStatusMeta('absent')).toEqual({ label: 'Absent', variant: 'danger' })
    expect(getAttendanceStatusMeta('not_checked_in')).toEqual({
      label: 'Not checked in',
      variant: 'neutral'
    })
    expect(getAttendanceStatusMeta('in_progress')).toEqual({
      label: 'In progress',
      variant: 'info'
    })
    expect(getAttendanceStatusMeta('incomplete')).toEqual({
      label: 'Incomplete',
      variant: 'warning'
    })
    expect(getAttendanceStatusMeta('off_day')).toEqual({
      label: 'Off day',
      variant: 'outline'
    })

    expect(getAlertReasonMeta('absent').label).toBe('Absent')
    expect(getAlertReasonMeta('incomplete').label).toBe('Incomplete')
    expect(getAlertReasonMeta('not_checked_in').label).toBe('Not checked in')
    expect(getSupportedTimezones().length).toBeGreaterThan(0)
  })
})
