import { describe, it, expect, vi } from 'vitest'

vi.mock('electron', () => ({
  net: {
    fetch: vi.fn()
  }
}))

vi.mock('../src/main/auth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/main/auth')>()
  return {
    ...actual,
    getAuthStatus: vi.fn(),
    getAccessToken: vi.fn(),
    forceRefreshAccessToken: vi.fn(),
    markSessionExpired: vi.fn()
  }
})

import { _setReportsServiceDepsForTest, fetchUserDetails } from '../src/main/reportsService'

describe('fetchUserDetails session & segment mapping', () => {
  it('preserves accumulated_ms, updated_at, entry_id, and per-session segments without slicing session.segments', async () => {
    const targetUserId = '11111111-1111-4111-8111-111111111111'
    const manySegments = Array.from({ length: 60 }, (_, idx) => ({
      id: `seg-old-${idx}`,
      entry_id: 'entry-old',
      app_name: 'Code.exe',
      window_title: `File ${idx}.ts`,
      started_at: new Date(Date.UTC(2026, 11, 6, 10, 0, idx)).toISOString(),
      ended_at: new Date(Date.UTC(2026, 11, 6, 10, 0, idx + 1)).toISOString()
    }))

    const fetchFn = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          entries: [
            {
              id: 'entry-paused',
              user_id: targetUserId,
              started_at: '2026-12-07T08:00:00.000Z',
              ended_at: null,
              duration_ms: 0,
              accumulated_ms: 294_000,
              updated_at: '2026-12-07T08:05:00.000Z',
              status: 'paused',
              input_totals: { click_count: 5, key_count: 20, mouse_active_seconds: 12 },
              activity_segments: [
                {
                  id: 'seg-p1',
                  app_name: 'chrome.exe',
                  window_title: 'Docs',
                  started_at: '2026-12-07T08:01:00.000Z',
                  ended_at: '2026-12-07T08:02:30.000Z'
                }
              ]
            },
            {
              id: 'entry-old',
              user_id: targetUserId,
              started_at: '2026-12-06T10:00:00.000Z',
              ended_at: '2026-12-06T11:00:00.000Z',
              duration_ms: 3_600_000,
              accumulated_ms: 3_600_000,
              updated_at: '2026-12-06T11:00:00.000Z',
              status: 'stopped',
              input_totals: { click_count: 10, key_count: 40, mouse_active_seconds: 30 },
              activity_segments: manySegments
            }
          ]
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    )

    _setReportsServiceDepsForTest({
      getAuthStatus: () => ({
        authenticated: true,
        serverUrl: 'http://localhost:3001',
        user: { id: 'admin-1', email: 'a@example.com', name: 'Adm', role: 'admin' }
      }),
      getAccessToken: vi.fn().mockResolvedValue('valid-token'),
      fetchFn
    })

    const res = await fetchUserDetails(targetUserId)
    expect(res.ok).toBe(true)
    if (!res.ok) return

    expect(res.data.supported).toBe(true)
    expect(res.data.sessions).toHaveLength(2)

    const paused = res.data.sessions[0]
    expect(paused.id).toBe('entry-paused')
    expect(paused.accumulated_ms).toBe(294_000)
    expect(paused.updated_at).toBe('2026-12-07T08:05:00.000Z')
    expect(paused.segments).toHaveLength(1)
    expect(paused.segments?.[0].entry_id).toBe('entry-paused')

    const oldSession = res.data.sessions[1]
    expect(oldSession.segments).toHaveLength(60)
    expect(res.data.segments).toHaveLength(50)
    expect(res.data.segments[0].entry_id).toBe('entry-paused')
  })
})
