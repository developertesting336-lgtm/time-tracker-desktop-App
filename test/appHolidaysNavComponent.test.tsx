// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import App from '../src/renderer/src/App'
import { ToastProvider } from '../src/renderer/src/components/ui/Toast'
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
        getTypes: vi.fn().mockResolvedValue({ items: [] }),
        listTeamRequests: vi.fn().mockResolvedValue({ total: 0, limit: 10, offset: 0, items: [] }),
        getCalendar: vi.fn().mockResolvedValue({ items: [] }),
        teamBalances: vi.fn().mockResolvedValue({ year: 2026, page: 1, page_size: 10, total: 0, items: [] }),
        onChanged: () => () => {}
      },
      analytics: {
        getDashboard: vi.fn().mockResolvedValue({ employees: [], summary: {} }),
        getOverview: vi.fn().mockResolvedValue({ employees: [], summary: {} })
      },
      reports: {
        getOverview: vi.fn().mockResolvedValue({ employees: [], total_ms: 0 })
      },
      superAdmin: {
        dashboard: vi.fn().mockResolvedValue({
          total_users: 0,
          active_users: 0,
          total_admins: 0,
          active_timers: 0,
          today_tracked_ms: 0
        }),
        listAdmins: vi.fn().mockResolvedValue([]),
        listUsers: vi.fn().mockResolvedValue({ users: [], total: 0, page: 1, limit: 10 })
      },
      holidays: {
        list: mockHolidaysList
      },
      announcements: {
        list: vi.fn().mockResolvedValue({ items: [], total: 0, page: 1, pageSize: 20 }),
        unreadCount: vi.fn().mockResolvedValue({ unread_count: 2 }),
        dashboard: vi.fn().mockResolvedValue({ pinned: [], unread: [] }),
        manageList: vi.fn().mockResolvedValue({ items: [], total: 0, page: 1, pageSize: 20 }),
        onChanged: () => () => {}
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

  it('super_admin sees Superadmin Console with admin tabs (no Admin Panel, no Overview & Activity); admin sees Admin Panel with Overview & Activity (no Console); user sees neither', async () => {
    // 1. super_admin
    mockGetStatus.mockResolvedValue({
      authenticated: true,
      sessionExpired: false,
      user: { id: 'u-sa', email: 'sa@example.com', name: 'Super Admin', role: 'super_admin' }
    })

    const saRender = render(
      <ToastProvider>
        <App />
      </ToastProvider>
    )

    const consoleBtn = await screen.findByRole('button', { name: 'Superadmin Console' })
    expect(screen.queryByRole('button', { name: 'Admin Panel' })).toBeNull()
    fireEvent.click(consoleBtn)

    await screen.findByRole('button', { name: 'Console' })
    expect(screen.queryByRole('button', { name: 'Overview & Activity' })).toBeNull()
    for (const label of [
      'Projects',
      'Tasks',
      'Leave & Holidays',
      'Announcements',
      'Attendance',
      'Analytics',
      'Ask AI',
      'Reports'
    ]) {
      expect(screen.getByRole('button', { name: label })).toBeTruthy()
    }

    fireEvent.click(screen.getByRole('button', { name: 'Announcements' }))
    expect(await screen.findByText('Manage Announcements')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Leave & Holidays' }))
    expect(await screen.findByRole('button', { name: 'Team Balances' })).toBeTruthy()
    saRender.unmount()

    // 2. admin
    mockGetStatus.mockResolvedValue({
      authenticated: true,
      sessionExpired: false,
      user: { id: 'u-admin', email: 'admin@example.com', name: 'Admin', role: 'admin' }
    })
    const adminRender = render(
      <ToastProvider>
        <App />
      </ToastProvider>
    )
    expect(await screen.findByRole('button', { name: /Announcements/i })).toBeTruthy()
    const adminBtn = await screen.findByRole('button', { name: 'Admin Panel' })
    expect(screen.queryByRole('button', { name: 'Superadmin Console' })).toBeNull()
    fireEvent.click(adminBtn)
    expect(await screen.findByRole('button', { name: 'Overview & Activity' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Announcements' }))
    expect(await screen.findByText('Manage Announcements')).toBeTruthy()
    adminRender.unmount()

    // 3. user
    mockGetStatus.mockResolvedValue({
      authenticated: true,
      sessionExpired: false,
      user: { id: 'u-emp', email: 'emp@example.com', name: 'Employee', role: 'user' }
    })
    render(<App />)
    await screen.findByRole('button', { name: 'Holidays' })
    expect(await screen.findByRole('button', { name: /Announcements/i })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Admin Panel' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Superadmin Console' })).toBeNull()
  })
})
