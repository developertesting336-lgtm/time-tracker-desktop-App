import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'

vi.mock('electron', () => ({
  net: {
    fetch: vi.fn()
  }
}))

vi.mock('../src/main/auth', () => ({
  getAuthStatus: vi.fn(),
  getAccessToken: vi.fn(),
  forceRefreshAccessToken: vi.fn(),
  markSessionExpired: vi.fn()
}))

import {
  _setReportsServiceDepsForTest,
  canAccessReports,
  validateReportParams,
  fetchReportSummary,
  fetchReportByUser
} from '../src/main/reportsService'
import { formatDurationHhMm } from '../src/shared/timeUtils'

describe('formatDurationHhMm', () => {
  it('formats zero, negative, non-finite, sub-minute, standard, and >100h durations', () => {
    expect(formatDurationHhMm(0)).toBe('00:00')
    expect(formatDurationHhMm(-5000)).toBe('00:00')
    expect(formatDurationHhMm(Number.NaN)).toBe('00:00')
    expect(formatDurationHhMm(Number.POSITIVE_INFINITY)).toBe('00:00')
    expect(formatDurationHhMm(59_000)).toBe('00:00')
    expect(formatDurationHhMm(60_000)).toBe('00:01')
    expect(formatDurationHhMm(90 * 60_000)).toBe('01:30')
    expect(formatDurationHhMm((125 * 60 + 5) * 60_000)).toBe('125:05')
  })
})

describe('validateReportParams', () => {
  it('accepts up to 366 days and rejects 367 days or inverted range', () => {
    const ok366 = validateReportParams({ from: '2026-01-01', to: '2027-01-01' })
    expect(ok366.valid).toBe(true)

    const tooLong = validateReportParams({ from: '2026-01-01', to: '2027-01-02' })
    expect(tooLong.valid).toBe(false)
    if (!tooLong.valid) {
      expect(tooLong.error.status).toBe(400)
    }

    const inverted = validateReportParams({ from: '2026-05-10', to: '2026-05-01' })
    expect(inverted.valid).toBe(false)
    if (!inverted.valid) {
      expect(inverted.error.status).toBe(400)
    }
  })

  it('enforces limit (1..200) and non-negative integer offset', () => {
    expect(validateReportParams({ from: '2026-05-01', to: '2026-05-02', limit: 1 }).valid).toBe(true)
    expect(validateReportParams({ from: '2026-05-01', to: '2026-05-02', limit: 200 }).valid).toBe(true)
    expect(validateReportParams({ from: '2026-05-01', to: '2026-05-02', limit: 0 }).valid).toBe(false)
    expect(validateReportParams({ from: '2026-05-01', to: '2026-05-02', limit: 201 }).valid).toBe(false)
    expect(validateReportParams({ from: '2026-05-01', to: '2026-05-02', limit: 1.5 }).valid).toBe(false)
    expect(validateReportParams({ from: '2026-05-01', to: '2026-05-02', offset: -1 }).valid).toBe(false)
  })
})

describe('reportsService', () => {
  afterEach(() => {
    _setReportsServiceDepsForTest()
    vi.restoreAllMocks()
  })

  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('enforces admin/manager role gate and refuses employee without fetching', async () => {
    expect(canAccessReports({ authenticated: false, user: null })).toBe(false)
    expect(
      canAccessReports({
        authenticated: true,
        user: { id: 'u1', email: 'e@example.com', name: 'Emp', role: 'employee' }
      })
    ).toBe(false)
    expect(
      canAccessReports({
        authenticated: true,
        user: { id: 'u2', email: 'm@example.com', name: 'Mgr', role: 'manager' }
      })
    ).toBe(true)
    expect(
      canAccessReports({
        authenticated: true,
        user: { id: 'u3', email: 'a@example.com', name: 'Adm', role: 'admin' }
      })
    ).toBe(true)

    const fetchFn = vi.fn()
    const getAccessToken = vi.fn()
    _setReportsServiceDepsForTest({
      getAuthStatus: () => ({
        authenticated: true,
        user: { id: 'u1', email: 'e@example.com', name: 'Emp', role: 'employee' }
      }),
      getAccessToken,
      fetchFn
    })

    const res = await fetchReportSummary({ from: '2026-05-01', to: '2026-05-07' })
    expect(res).toEqual({
      ok: false,
      error: {
        status: 403,
        message: 'Forbidden: dashboard access requires admin or manager role.'
      }
    })
    expect(fetchFn).not.toHaveBeenCalled()
    expect(getAccessToken).not.toHaveBeenCalled()
  })

  it('refreshes once and retries on 401, and never leaks tokens in result or logs', async () => {
    const initialToken = 'super-secret-access-token-xyz'
    const refreshedToken = 'fresh-secret-token-xyz'

    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

    const fetchFn = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: 'Expired' }), {
          status: 401,
          headers: { 'Content-Type': 'application/json' }
        })
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            from: '2026-05-01',
            to: '2026-05-07',
            totals: {
              entry_count: 2,
              total_duration_ms: 5_400_000,
              flagged_entries_count: 0,
              input_totals: { key_count: 100, click_count: 20, mouse_active_seconds: 50 }
            },
            open_entries: { count: 0, entries: [] }
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      )

    const forceRefreshAccessToken = vi.fn().mockResolvedValue(refreshedToken)
    const markSessionExpired = vi.fn()

    _setReportsServiceDepsForTest({
      getAuthStatus: () => ({
        authenticated: true,
        user: { id: 'u3', email: 'a@example.com', name: 'Adm', role: 'admin' }
      }),
      getAccessToken: vi.fn().mockResolvedValue(initialToken),
      forceRefreshAccessToken,
      markSessionExpired,
      fetchFn
    })

    const res = await fetchReportSummary({ from: '2026-05-01', to: '2026-05-07' })
    expect(res.ok).toBe(true)
    expect(forceRefreshAccessToken).toHaveBeenCalledTimes(1)
    expect(markSessionExpired).not.toHaveBeenCalled()
    expect(fetchFn).toHaveBeenCalledTimes(2)

    const serialized = JSON.stringify(res)
    expect(serialized).not.toContain(initialToken)
    expect(serialized).not.toContain(refreshedToken)

    for (const spy of [logSpy, warnSpy, errorSpy]) {
      const output = spy.mock.calls.flat().join(' ')
      expect(output).not.toContain(initialToken)
      expect(output).not.toContain(refreshedToken)
    }
  })

  it('marks session expired when retry after 401 also returns 401 and never leaks token on error', async () => {
    const initialToken = 'secret-token-before-expiry'
    const refreshedToken = 'secret-token-still-rejected'

    const fetchFn = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ error: 'Unauthorized' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' }
      })
    )
    const forceRefreshAccessToken = vi.fn().mockResolvedValue(refreshedToken)
    const markSessionExpired = vi.fn()

    _setReportsServiceDepsForTest({
      getAuthStatus: () => ({
        authenticated: true,
        user: { id: 'u2', email: 'm@example.com', name: 'Mgr', role: 'manager' }
      }),
      getAccessToken: vi.fn().mockResolvedValue(initialToken),
      forceRefreshAccessToken,
      markSessionExpired,
      fetchFn
    })

    const res = await fetchReportByUser({ from: '2026-05-01', to: '2026-05-07', limit: 20, offset: 0 })
    expect(res.ok).toBe(false)
    if (!res.ok) {
      expect(res.error.status).toBe(401)
    }
    expect(forceRefreshAccessToken).toHaveBeenCalledTimes(1)
    expect(markSessionExpired).toHaveBeenCalledTimes(1)
    expect(fetchFn).toHaveBeenCalledTimes(2)

    const serialized = JSON.stringify(res)
    expect(serialized).not.toContain(initialToken)
    expect(serialized).not.toContain(refreshedToken)
  })

  it('includes the action name and friendly 404 guidance instead of generic Request failed', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const fetchFn = vi.fn().mockResolvedValue(
      new Response('<!DOCTYPE html><html><body>Cannot GET /api/reports/summary</body></html>', {
        status: 404,
        headers: { 'Content-Type': 'text/html' }
      })
    )

    _setReportsServiceDepsForTest({
      getAuthStatus: () => ({
        authenticated: true,
        serverUrl: 'http://localhost:3001',
        user: { id: 'u3', email: 'a@example.com', name: 'Adm', role: 'admin' }
      }),
      getAccessToken: vi.fn().mockResolvedValue('valid-token'),
      fetchFn
    })

    const res = await fetchReportSummary({ from: '2026-05-01', to: '2026-05-07' })
    expect(res.ok).toBe(false)
    if (!res.ok) {
      expect(res.error.status).toBe(404)
      expect(res.error.message).toContain('Load report summary failed')
      expect(res.error.message).toContain('404')
      expect(res.error.message).not.toContain('Request failed')
    }

    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining('GET /api/reports/summary -> HTTP 404')
    )
  })
})
