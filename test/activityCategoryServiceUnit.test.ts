import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockNetFetch = vi.fn()
const mockGetAccessToken = vi.fn(async () => 'token-1')
const mockForceRefresh = vi.fn(async () => true)
const mockGetAuthStatus = vi.fn(() => ({
  authenticated: true,
  user: { id: 'u-1', role: 'super_admin' }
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
  ActivityCategoryApiError,
  assertActivityCategoryRole,
  listAppCategories,
  upsertAppCategory
} from '../src/main/services/activityCategoryService'

describe('activityCategoryService unit (desktop main)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockGetAuthStatus.mockReturnValue({
      authenticated: true,
      user: { id: 'u-1', role: 'super_admin' }
    })
  })

  it('assertActivityCategoryRole enforces allowed roles including super_admin-only upsert', () => {
    expect(() =>
      assertActivityCategoryRole({ authenticated: true, user: { role: 'super_admin' } }, [
        'super_admin'
      ])
    ).not.toThrow()
    expect(() =>
      assertActivityCategoryRole({ authenticated: true, user: { role: 'admin' } }, ['super_admin'])
    ).toThrow(/Forbidden/)
    expect(() =>
      assertActivityCategoryRole({ authenticated: true, user: { role: 'admin' } }, [
        'super_admin',
        'admin'
      ])
    ).not.toThrow()
    expect(() =>
      assertActivityCategoryRole({ authenticated: true, user: { role: 'user' } })
    ).toThrow(/Forbidden/)
    expect(() =>
      assertActivityCategoryRole({ authenticated: false, user: null })
    ).toThrow(/Forbidden/)
  })

  it('listAppCategories throws Authentication required when unauthenticated and fetches GET /api/activity/categories', async () => {
    mockGetAuthStatus.mockReturnValueOnce({ authenticated: false, user: null as never })
    await expect(listAppCategories()).rejects.toThrow('Authentication required')
    expect(mockNetFetch).not.toHaveBeenCalled()

    const mockItems = {
      items: [
        {
          app_name: 'Code',
          normalized_app: 'code',
          category: 'productive',
          rule_exists: true,
          total_ms: 120000,
          updated_at: '2026-12-15T00:00:00.000Z'
        }
      ]
    }
    mockNetFetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      text: async () => JSON.stringify(mockItems)
    })

    const res = await listAppCategories()
    expect(res).toEqual(mockItems)
    expect(mockNetFetch).toHaveBeenCalledWith(
      'http://localhost:3001/api/activity/categories',
      expect.objectContaining({
        method: 'GET',
        headers: { Authorization: 'Bearer token-1' }
      })
    )
  })

  it('upsertAppCategory retries once on 401 and preserves server status/error on failure', async () => {
    mockGetAccessToken.mockResolvedValueOnce('expired').mockResolvedValueOnce('fresh')
    mockForceRefresh.mockResolvedValueOnce(true)
    const mockRule = {
      rule: {
        id: 'rule-1',
        target_type: 'app',
        target_value: 'code',
        category: 'productive',
        updated_at: '2026-12-15T00:00:00.000Z'
      }
    }
    mockNetFetch
      .mockResolvedValueOnce({ ok: false, status: 401, text: async () => '{}' })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        text: async () => JSON.stringify(mockRule)
      })

    const res = await upsertAppCategory({ target_value: 'code', category: 'productive' })
    expect(res).toEqual(mockRule)
    expect(mockForceRefresh).toHaveBeenCalledTimes(1)
    expect(mockNetFetch).toHaveBeenLastCalledWith(
      'http://localhost:3001/api/activity/categories',
      expect.objectContaining({
        method: 'PUT',
        headers: {
          Authorization: 'Bearer fresh',
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          target_type: 'app',
          target_value: 'code',
          category: 'productive'
        })
      })
    )

    mockNetFetch.mockResolvedValueOnce({
      ok: false,
      status: 403,
      text: async () => JSON.stringify({ error: 'Forbidden' })
    })
    const err = await upsertAppCategory({ target_value: 'code', category: 'neutral' }).catch(
      (e: unknown) => e
    )
    expect(err).toBeInstanceOf(ActivityCategoryApiError)
    expect(err).toMatchObject({ status: 403, message: 'Forbidden' })
  })
})
