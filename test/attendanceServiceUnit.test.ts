import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockNetFetch = vi.fn()

vi.mock('electron', () => ({
  net: { fetch: (...args: unknown[]) => mockNetFetch(...args) }
}))
vi.mock('../src/main/auth', () => ({
  forceRefreshAccessToken: vi.fn(async () => true),
  getAccessToken: vi.fn(async () => 'tok-1'),
  getAuthStatus: vi.fn(() => ({ authenticated: true, user: { id: 'u-1', role: 'admin' } })),
  getServerUrl: vi.fn(() => 'http://localhost:3000')
}))

import {
  assertAttendanceRole,
  AttendanceApiError,
  getAttendanceAlerts,
  getAttendanceAlertsSummary,
  getAttendanceSchedule,
  getDailyAttendance,
  getMonthlyAttendance,
  updateAttendanceSchedule
} from '../src/main/services/attendanceService'

function jsonResponse(status: number, body: unknown): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => JSON.stringify(body)
  } as unknown as Response
}

describe('attendanceService desktop main client', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('builds and encodes query strings and skips undefined or empty values', async () => {
    mockNetFetch.mockResolvedValue(jsonResponse(200, { items: [] }))

    await getDailyAttendance({
      date: '2026-12-10',
      status: 'late',
      q: 'a b&c',
      limit: 10,
      offset: 20
    })
    expect(mockNetFetch).toHaveBeenLastCalledWith(
      'http://localhost:3000/api/attendance/daily?date=2026-12-10&status=late&q=a+b%26c&limit=10&offset=20',
      expect.objectContaining({ method: 'GET' })
    )

    await getDailyAttendance({ date: '', q: '   ', limit: undefined, offset: undefined })
    expect(mockNetFetch).toHaveBeenLastCalledWith(
      'http://localhost:3000/api/attendance/daily',
      expect.objectContaining({ method: 'GET' })
    )

    await getMonthlyAttendance({ month: '2026-12', q: 'alice', limit: 10, offset: 0 })
    expect(mockNetFetch).toHaveBeenLastCalledWith(
      'http://localhost:3000/api/attendance/monthly?month=2026-12&q=alice&limit=10&offset=0',
      expect.objectContaining({ method: 'GET' })
    )

    await getAttendanceAlerts({ date: '2026-12-10', limit: 10, offset: 0 })
    expect(mockNetFetch).toHaveBeenLastCalledWith(
      'http://localhost:3000/api/attendance/alerts?date=2026-12-10&limit=10&offset=0',
      expect.objectContaining({ method: 'GET' })
    )

    await getAttendanceAlertsSummary({ date: '' })
    expect(mockNetFetch).toHaveBeenLastCalledWith(
      'http://localhost:3000/api/attendance/alerts/summary',
      expect.objectContaining({ method: 'GET' })
    )
  })

  it('sends PUT /api/attendance/schedule with JSON body and GET /api/attendance/schedule', async () => {
    const payload = {
      start_time: '09:30',
      end_time: '18:30',
      grace_minutes: 10,
      working_days: [1, 2, 3, 4, 5],
      timezone: 'Asia/Kolkata',
      standard_daily_minutes: 480,
      min_entry_seconds: 60
    }
    mockNetFetch.mockResolvedValue(jsonResponse(200, { schedule: payload }))

    await getAttendanceSchedule()
    expect(mockNetFetch).toHaveBeenLastCalledWith(
      'http://localhost:3000/api/attendance/schedule',
      expect.objectContaining({ method: 'GET' })
    )

    await updateAttendanceSchedule(payload)
    expect(mockNetFetch).toHaveBeenLastCalledWith(
      'http://localhost:3000/api/attendance/schedule',
      expect.objectContaining({
        method: 'PUT',
        body: JSON.stringify(payload)
      })
    )
  })

  it('preserves server HTTP status and message for 400, 403, and 503', async () => {
    mockNetFetch.mockResolvedValueOnce(jsonResponse(400, { error: 'Date cannot be in the future' }))
    await expect(getDailyAttendance({ date: '2099-01-01' })).rejects.toMatchObject<
      Partial<AttendanceApiError>
    >({
      status: 400,
      message: 'Date cannot be in the future'
    })

    mockNetFetch.mockResolvedValueOnce(jsonResponse(403, { error: 'Forbidden: insufficient role' }))
    await expect(getAttendanceSchedule()).rejects.toMatchObject<Partial<AttendanceApiError>>({
      status: 403,
      message: 'Forbidden: insufficient role'
    })

    mockNetFetch.mockResolvedValueOnce(
      jsonResponse(503, { error: 'Attendance requires PostgreSQL' })
    )
    await expect(getMonthlyAttendance()).rejects.toMatchObject<Partial<AttendanceApiError>>({
      status: 503,
      message: 'Attendance requires PostgreSQL'
    })
  })

  it('rejects manager and user roles in assertAttendanceRole and allows admin and super_admin', () => {
    expect(() =>
      assertAttendanceRole({ authenticated: false, user: null }, ['super_admin', 'admin'])
    ).toThrow(/Forbidden/)
    expect(() =>
      assertAttendanceRole({ authenticated: true, user: { role: 'user' } }, ['super_admin', 'admin'])
    ).toThrow(/Forbidden/)
    expect(() =>
      assertAttendanceRole({ authenticated: true, user: { role: 'manager' } }, [
        'super_admin',
        'admin'
      ])
    ).toThrow(/Forbidden/)
    expect(() =>
      assertAttendanceRole({ authenticated: true, user: { role: 'admin' } }, [
        'super_admin',
        'admin'
      ])
    ).not.toThrow()
    expect(() =>
      assertAttendanceRole({ authenticated: true, user: { role: 'super_admin' } }, [
        'super_admin',
        'admin'
      ])
    ).not.toThrow()
  })
})
