import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockNetFetch = vi.fn()
const mockGetAccessToken = vi.fn(async () => 'token-1')
const mockForceRefresh = vi.fn(async () => true)
const mockGetAuthStatus = vi.fn(() => ({
  authenticated: true,
  user: { id: 'u-1', role: 'admin' }
}))

vi.mock('electron', () => ({
  net: {
    fetch: (...args: unknown[]) => mockNetFetch(...args)
  }
}))

vi.mock('../src/main/auth', () => ({
  getServerUrl: () => 'http://localhost:3001',
  getAccessToken: () => mockGetAccessToken(),
  forceRefreshAccessToken: () => mockForceRefresh(),
  getAuthStatus: () => mockGetAuthStatus()
}))

import {
  AnalyticsApiError,
  assertAnalyticsRole,
  getAnalyticsAnomalies,
  getAnalyticsApps,
  getAnalyticsCompare,
  getAnalyticsMonthly,
  getAnalyticsOvertime,
  getAnalyticsProductivity,
  getAnalyticsWeekly,
  getAnalyticsWorkload
} from '../src/main/services/analyticsService'

describe('analyticsService unit (desktop main)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockGetAuthStatus.mockReturnValue({
      authenticated: true,
      user: { id: 'u-1', role: 'admin' }
    })
  })

  it('assertAnalyticsRole allows super_admin and admin and blocks user/manager/unauthenticated', () => {
    expect(() =>
      assertAnalyticsRole({ authenticated: true, user: { role: 'super_admin' } })
    ).not.toThrow()
    expect(() =>
      assertAnalyticsRole({ authenticated: true, user: { role: 'admin' } })
    ).not.toThrow()
    expect(() =>
      assertAnalyticsRole({ authenticated: true, user: { role: 'user' } })
    ).toThrow(/Forbidden/)
    expect(() =>
      assertAnalyticsRole({ authenticated: true, user: { role: 'manager' } })
    ).toThrow(/Forbidden/)
    expect(() =>
      assertAnalyticsRole({ authenticated: false, user: null })
    ).toThrow(/Forbidden/)
  })

  it('builds URLs and query parameters for all 6 endpoints', async () => {
    mockNetFetch.mockImplementation(async () => ({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ ok: true })
    }))

    await getAnalyticsProductivity({
      from: '2026-04-01',
      to: '2026-04-10',
      q: 'alice',
      sort: 'name_asc',
      limit: 10,
      offset: 20
    })
    expect(mockNetFetch.mock.calls[0][0]).toBe(
      'http://localhost:3001/api/analytics/productivity?from=2026-04-01&to=2026-04-10&q=alice&sort=name_asc&limit=10&offset=20'
    )

    await getAnalyticsCompare({
      user_ids: ['u1', 'u2'],
      from: '2026-04-01',
      to: '2026-04-10'
    })
    expect(mockNetFetch.mock.calls[1][0]).toBe(
      'http://localhost:3001/api/analytics/compare?user_ids=u1%2Cu2&from=2026-04-01&to=2026-04-10'
    )

    await getAnalyticsWorkload({ from: '2026-04-01', to: '2026-04-10' })
    expect(mockNetFetch.mock.calls[2][0]).toBe(
      'http://localhost:3001/api/analytics/workload?from=2026-04-01&to=2026-04-10'
    )

    await getAnalyticsOvertime({ from: '2026-04-01', to: '2026-04-10' })
    expect(mockNetFetch.mock.calls[3][0]).toBe(
      'http://localhost:3001/api/analytics/overtime?from=2026-04-01&to=2026-04-10'
    )

    await getAnalyticsWeekly({ user_id: 'u1', limit: 10, offset: 0 })
    expect(mockNetFetch.mock.calls[4][0]).toBe(
      'http://localhost:3001/api/analytics/weekly?user_id=u1&limit=10&offset=0'
    )

    await getAnalyticsMonthly({ q: 'bob' })
    expect(mockNetFetch.mock.calls[5][0]).toBe(
      'http://localhost:3001/api/analytics/monthly?q=bob'
    )

    await getAnalyticsApps({
      from: '2026-04-01',
      to: '2026-04-10',
      q: 'carol',
      limit: 10,
      offset: 0
    })
    expect(mockNetFetch.mock.calls[6][0]).toBe(
      'http://localhost:3001/api/analytics/apps?from=2026-04-01&to=2026-04-10&q=carol&limit=10&offset=0'
    )

    await getAnalyticsAnomalies({
      from: '2026-04-01',
      to: '2026-04-10',
      q: 'dave',
      limit: 10,
      offset: 0
    })
    expect(mockNetFetch.mock.calls[7][0]).toBe(
      'http://localhost:3001/api/analytics/anomalies?from=2026-04-01&to=2026-04-10&q=dave&limit=10&offset=0'
    )
  })

  it('refreshes token on 401 and propagates AnalyticsApiError on non-ok', async () => {
    mockGetAccessToken.mockResolvedValueOnce('expired').mockResolvedValueOnce('fresh')
    mockForceRefresh.mockResolvedValueOnce(true)
    mockNetFetch
      .mockResolvedValueOnce({ ok: false, status: 401, text: async () => '{}' })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ items: [] })
      })

    const res = await getAnalyticsProductivity()
    expect(res).toEqual({ items: [] })
    expect(mockForceRefresh).toHaveBeenCalledTimes(1)

    mockNetFetch.mockResolvedValueOnce({
      ok: false,
      status: 403,
      text: async () => JSON.stringify({ error: 'Forbidden: user is outside your admin scope' })
    })
    await expect(getAnalyticsCompare({ user_ids: ['u1', 'u2'] })).rejects.toThrow(AnalyticsApiError)
  })
})
