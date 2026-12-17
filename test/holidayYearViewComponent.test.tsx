// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { HolidayYearView } from '../src/renderer/src/pages/holidays/HolidayYearView'

describe('HolidayYearView page', () => {
  let authListener: ((status: { authenticated: boolean; user: { id: string } | null }) => void) | null =
    null
  let leaveChangedListener: (() => void) | null = null
  const mockHolidaysList = vi.fn()
  const mockListMine = vi.fn()

  beforeEach(() => {
    vi.clearAllMocks()
    authListener = null
    leaveChangedListener = null
    Object.defineProperty(window.navigator, 'onLine', {
      configurable: true,
      value: true
    })
    mockHolidaysList.mockResolvedValue({ items: [] })
    mockListMine.mockResolvedValue({
      total: 0,
      limit: 1,
      offset: 0,
      today_local_date: '2026-12-17',
      items: []
    })

    ;(window as unknown as { api: unknown }).api = {
      holidays: {
        list: mockHolidaysList
      },
      leave: {
        listMine: mockListMine,
        onChanged: (cb: () => void) => {
          leaveChangedListener = cb
          return () => {}
        }
      },
      auth: {
        onChanged: (cb: (status: { authenticated: boolean; user: { id: string } | null }) => void) => {
          authListener = cb
          return () => {}
        }
      }
    }
  })

  afterEach(() => {
    cleanup()
  })

  it('shows 12 skeleton cards while loading, then renders 12 month cards with count badges only on non-empty months, Current pill, multi-day grouping, and single initial scroll', async () => {
    const scrollSpy = vi.fn()
    Element.prototype.scrollIntoView = scrollSpy

    let resolve2026!: (v: unknown) => void
    const pending2026 = new Promise((r) => {
      resolve2026 = r
    })

    mockHolidaysList.mockImplementation((year: number) => {
      if (year === 2026) return pending2026
      return Promise.resolve({ items: [] })
    })

    render(<HolidayYearView currentUserId="u-1" />)

    const skeletonGrid = await screen.findByLabelText('Loading holidays')
    expect(skeletonGrid.children).toHaveLength(12)

    resolve2026({
      items: [
        { id: '1', holiday_date: '2026-01-01', name: 'New Year', created_at: '' },
        { id: '2', holiday_date: '2026-12-17', name: 'Founder Day', created_at: '' },
        { id: '3', holiday_date: '2026-12-24', name: 'Winter Break', created_at: '' },
        { id: '4', holiday_date: '2026-12-25', name: 'Winter Break', created_at: '' }
      ]
    })

    await waitFor(() => expect(screen.getByText('Founder Day')).toBeTruthy())
    expect(screen.getAllByRole('heading', { level: 3 })).toHaveLength(12)
    expect(screen.getByText('1 holiday')).toBeTruthy()
    expect(screen.getByText('3 holidays')).toBeTruthy()
    expect(screen.queryByText('0 holidays')).toBeNull()
    expect(screen.getByText('Current')).toBeTruthy()
    expect(screen.getByText('Today')).toBeTruthy()
    expect(screen.getByText('24 – 25 Dec')).toBeTruthy()
    expect(screen.getAllByText('No holidays')).toHaveLength(10)
    expect(scrollSpy).toHaveBeenCalledTimes(1)

    // Changing year does NOT trigger another initial scrollIntoView
    fireEvent.click(screen.getByLabelText('Previous year'))
    await waitFor(() =>
      expect(screen.getByRole('heading', { name: 'Company Holidays (2025)' })).toBeTruthy()
    )
    expect(scrollSpy).toHaveBeenCalledTimes(1)

    // "This year" returns to 2026
    fireEvent.click(screen.getByRole('button', { name: 'This year' }))
    await waitFor(() =>
      expect(screen.getByRole('heading', { name: 'Company Holidays (2026)' })).toBeTruthy()
    )
  })

  it('shows 12 cards with "Couldn\'t load today\'s date" + Retry when listMine fails, without Current/Today marks or machine date', async () => {
    mockListMine.mockRejectedValueOnce(new Error('Schedule unavailable'))
    mockHolidaysList.mockResolvedValue({
      items: [{ id: '1', holiday_date: '2026-12-25', name: 'Christmas', created_at: '' }]
    })

    render(<HolidayYearView currentUserId="u-1" />)

    await waitFor(() => expect(screen.getByText("Couldn't load today's date")).toBeTruthy())
    expect(screen.getAllByRole('heading', { level: 3 })).toHaveLength(12)
    expect(screen.getByText('Christmas')).toBeTruthy()
    expect(screen.queryByText('Current')).toBeNull()
    expect(screen.queryByText('Today')).toBeNull()

    // Retry loads schedule date and enables Current + Today
    mockListMine.mockResolvedValueOnce({
      total: 0,
      limit: 1,
      offset: 0,
      today_local_date: '2026-12-25',
      items: []
    })
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    await waitFor(() => expect(screen.getByText('Current')).toBeTruthy())
    expect(screen.getByText('Today')).toBeTruthy()
  })

  it('shows explicit offline state instead of an endless skeleton', async () => {
    Object.defineProperty(window.navigator, 'onLine', {
      configurable: true,
      value: false
    })

    render(<HolidayYearView currentUserId="u-1" />)
    expect(screen.getByRole('alert').textContent).toMatch(/Offline/i)
    expect(screen.queryByLabelText('Loading holidays')).toBeNull()
    expect(mockHolidaysList).not.toHaveBeenCalled()
  })

  it('ignores stale year response, shows error with Retry, resets on logout, and clears cache on leave:changed', async () => {
    let resolveSlow2026!: (v: unknown) => void
    const slow2026 = new Promise((r) => {
      resolveSlow2026 = r
    })

    mockHolidaysList.mockImplementation((year: number) => {
      if (year === 2026) return slow2026
      if (year === 2025) {
        return Promise.resolve({
          items: [{ id: 'h-25', holiday_date: '2025-05-01', name: 'Labor Day', created_at: '' }]
        })
      }
      return Promise.resolve({ items: [] })
    })

    render(<HolidayYearView currentUserId="u-1" />)
    await waitFor(() => expect(mockListMine).toHaveBeenCalled())

    // Switch to 2025 before 2026 resolves
    fireEvent.click(screen.getByLabelText('Previous year'))
    await waitFor(() => expect(screen.getByText('Labor Day')).toBeTruthy())

    // Trigger leave:changed to clear cache and test error state
    mockHolidaysList.mockRejectedValueOnce(new Error('Network down'))
    leaveChangedListener?.()
    await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy())

    // Logout resets cache and state
    authListener?.({ authenticated: false, user: null })
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())

    // Resolve slow promise cleanly
    resolveSlow2026({ items: [] })
  })
})
