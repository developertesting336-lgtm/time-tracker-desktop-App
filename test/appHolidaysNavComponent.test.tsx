// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import App from '../src/renderer/src/App'
import type { AuthStatus } from '../src/preload/index'

describe('App Holidays top-level navigation', () => {
  const mockGetStatus = vi.fn()
  const mockLogout = vi.fn()
  const mockHolidaysList = vi.fn()
  const mockListMine = vi.fn()

  beforeEach(() => {
    vi.clearAllMocks()
    Object.defineProperty(window.navigator, 'onLine', {
      configurable: true,
      value: true
    })
    mockLogout.mockResolvedValue({ success: true })
    mockHolidaysList.mockResolvedValue({
      items: [{ id: 'h1', holiday_date: '2026-12-25', name: 'Christmas', created_at: '' }]
    })
    mockListMine.mockResolvedValue({
      total: 0,
      limit: 1,
      offset: 0,
      today_local_date: '2026-12-17',
      items: []
    })

    ;(window as unknown as { api: unknown }).api = {
      auth: {
        getStatus: mockGetStatus,
        logout: mockLogout,
        onChanged: () => () => {}
      },
      projects: {
        getAll: vi.fn().mockResolvedValue([]),
        list: vi.fn().mockResolvedValue([])
      },
      timer: {
        getState: vi.fn().mockResolvedValue({ status: 'stopped', entry: null, elapsed_ms: 0 }),
        getRecoveryNotice: vi.fn().mockResolvedValue(null),
        onStateChanged: () => () => {},
        onRecoveryNotice: () => () => {}
      },
      activity: {
        getState: vi.fn().mockResolvedValue({ isIdle: false, idleSeconds: 0 }),
        getToday: vi.fn().mockResolvedValue([]),
        onChanged: () => () => {}
      },
      entries: {
        getToday: vi.fn().mockResolvedValue([])
      },
      input: {
        getStatus: vi.fn().mockResolvedValue({ enabled: false, consented: false }),
        getLiveStats: vi.fn().mockResolvedValue(null),
        getTodayTotals: vi.fn().mockResolvedValue({ keys: 0, clicks: 0, mouseActiveSeconds: 0 }),
        onStatusChanged: () => () => {}
      },
      sync: {
        getState: vi.fn().mockResolvedValue({ status: 'idle', pendingCount: 0 }),
        onStateChanged: () => () => {},
        trigger: vi.fn().mockResolvedValue({})
      },
      leave: {
        listMine: mockListMine,
        onChanged: () => () => {}
      },
      holidays: {
        list: mockHolidaysList
      }
    }
  })

  afterEach(() => {
    cleanup()
  })

  it.each(['user', 'manager', 'admin', 'super_admin'] as const)(
    'shows Holidays nav tab for %s, mounts HolidayYearView on click, and leaves tab on logout',
    async (role) => {
      const auth: AuthStatus = {
        authenticated: true,
        sessionExpired: false,
        user: { id: `u-${role}`, email: `${role}@example.com`, name: role, role }
      }
      mockGetStatus.mockResolvedValue(auth)

      render(<App />)

      const holidaysBtn = await screen.findByRole('button', { name: 'Holidays' })
      fireEvent.click(holidaysBtn)

      await waitFor(() =>
        expect(screen.getByRole('heading', { name: /Company Holidays \(2026\)/i })).toBeTruthy()
      )
      await waitFor(() => expect(screen.getAllByText('Christmas').length).toBeGreaterThanOrEqual(1))

      // Logout resets tab away from Holidays
      mockGetStatus.mockResolvedValue({ authenticated: false, sessionExpired: false, user: null })
      fireEvent.click(screen.getByRole('button', { name: 'Sign out' }))
      await waitFor(() => expect(mockLogout).toHaveBeenCalledTimes(1))
      await waitFor(() =>
        expect(screen.queryByRole('heading', { name: /Company Holidays/i })).toBeNull()
      )
    }
  )
})
