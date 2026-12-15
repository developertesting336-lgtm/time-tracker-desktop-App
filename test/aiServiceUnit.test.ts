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
  AiApiError,
  assertAiRole,
  getAiDailySummary,
  suggestAppCategories
} from '../src/main/services/aiService'

describe('aiService unit (desktop main)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockGetAuthStatus.mockReturnValue({
      authenticated: true,
      user: { id: 'u-1', role: 'admin' }
    })
  })

  it('assertAiRole allows super_admin and admin and rejects user, manager, and unauthenticated', () => {
    expect(() =>
      assertAiRole({ authenticated: true, user: { role: 'super_admin' } })
    ).not.toThrow()
    expect(() => assertAiRole({ authenticated: true, user: { role: 'admin' } })).not.toThrow()
    expect(() => assertAiRole({ authenticated: true, user: { role: 'user' } })).toThrow(
      /Forbidden/
    )
    expect(() => assertAiRole({ authenticated: true, user: { role: 'manager' } })).toThrow(
      /Forbidden/
    )
    expect(() => assertAiRole({ authenticated: false, user: null })).toThrow(/Forbidden/)
  })

  it('throws Authentication required when unauthenticated on getAiDailySummary', async () => {
    mockGetAuthStatus.mockReturnValueOnce({ authenticated: false, user: null as never })
    await expect(
      getAiDailySummary({ user_id: '11111111-1111-4111-8111-111111111111', date: '2026-04-10' })
    ).rejects.toThrow('Authentication required')
    expect(mockNetFetch).not.toHaveBeenCalled()
  })

  it('sends POST JSON body and headers to /api/ai/daily-summary', async () => {
    const mockResponse = {
      summary: 'Summary text.',
      label: 'AI-generated suggestion, not proof of productivity',
      model: 'gemini-2.5-flash',
      generated_at: '2026-04-10T12:00:00.000Z',
      cached: false
    }
    mockNetFetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      text: async () => JSON.stringify(mockResponse)
    })

    const res = await getAiDailySummary({
      user_id: '11111111-1111-4111-8111-111111111111',
      date: '2026-04-10'
    })

    expect(res).toEqual(mockResponse)
    expect(mockNetFetch).toHaveBeenCalledWith(
      'http://localhost:3001/api/ai/daily-summary',
      expect.objectContaining({
        method: 'POST',
        headers: {
          Authorization: 'Bearer token-1',
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          user_id: '11111111-1111-4111-8111-111111111111',
          date: '2026-04-10'
        })
      })
    )
  })

  it('refreshes token on 401 and retries once, and handles 503 JSON and invalid JSON error bodies', async () => {
    mockGetAccessToken.mockResolvedValueOnce('expired').mockResolvedValueOnce('fresh')
    mockForceRefresh.mockResolvedValueOnce(true)
    mockNetFetch
      .mockResolvedValueOnce({ ok: false, status: 401, text: async () => '{}' })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ summary: 'Retried ok' })
      })

    const res = await getAiDailySummary({
      user_id: '11111111-1111-4111-8111-111111111111',
      date: '2026-04-10'
    })
    expect(res).toEqual({ summary: 'Retried ok' })
    expect(mockForceRefresh).toHaveBeenCalledTimes(1)

    mockNetFetch.mockResolvedValueOnce({
      ok: false,
      status: 503,
      text: async () => JSON.stringify({ error: 'AI summary is unavailable' })
    })
    await expect(
      getAiDailySummary({ user_id: '11111111-1111-4111-8111-111111111111', date: '2026-04-10' })
    ).rejects.toMatchObject({
      status: 503,
      message: 'AI summary is unavailable'
    })

    mockNetFetch.mockResolvedValueOnce({
      ok: false,
      status: 502,
      text: async () => '<html>Bad Gateway</html>'
    })
    const err = await getAiDailySummary({
      user_id: '11111111-1111-4111-8111-111111111111',
      date: '2026-04-10'
    }).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(AiApiError)
    expect(err).toMatchObject({ status: 502, message: 'Request failed (502)' })
  })

  it('suggestAppCategories posts to /api/ai/app-category-suggestions, handles 401 retry and 503', async () => {
    mockGetAuthStatus.mockReturnValueOnce({ authenticated: false, user: null as never })
    await expect(suggestAppCategories()).rejects.toThrow('Authentication required')
    expect(mockNetFetch).not.toHaveBeenCalled()

    const mockSuggestionResponse = {
      saved: [
        { app_name: 'Code', category: 'productive', source: 'ai_auto', confidence: 0.95 }
      ],
      unclassified: [],
      skipped_existing_count: 1,
      counts: {
        discovered: 2,
        skipped_existing: 1,
        saved_browsers: 0,
        saved_ai: 1,
        unclassified: 0
      },
      cached: false,
      model: 'gemini-2.5-flash'
    }

    mockGetAccessToken.mockResolvedValueOnce('expired').mockResolvedValueOnce('fresh')
    mockForceRefresh.mockResolvedValueOnce(true)
    mockNetFetch
      .mockResolvedValueOnce({ ok: false, status: 401, text: async () => '{}' })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        text: async () => JSON.stringify(mockSuggestionResponse)
      })

    const res = await suggestAppCategories()
    expect(res).toEqual(mockSuggestionResponse)
    expect(mockForceRefresh).toHaveBeenCalledTimes(1)
    expect(mockNetFetch).toHaveBeenLastCalledWith(
      'http://localhost:3001/api/ai/app-category-suggestions',
      expect.objectContaining({
        method: 'POST',
        headers: {
          Authorization: 'Bearer fresh',
          'Content-Type': 'application/json'
        },
        body: '{}'
      })
    )

    mockNetFetch.mockResolvedValueOnce({
      ok: false,
      status: 503,
      text: async () => JSON.stringify({ error: 'Daily AI quota reached' })
    })
    await expect(suggestAppCategories()).rejects.toMatchObject({
      status: 503,
      message: 'Daily AI quota reached'
    })
  })
})
