// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { LeavePage } from '../src/renderer/src/pages/leave/LeavePage'

const TYPE_CASUAL = '11111111-1111-4111-8111-111111111111'
const TYPE_NO_HALF = '22222222-2222-4222-8222-222222222222'

describe('LeavePage component', () => {
  let authListener: ((status: { authenticated: boolean; user: { id: string } | null }) => void) | null =
    null
  const mockGetTypes = vi.fn()
  const mockGetMyBalances = vi.fn()
  const mockListMine = vi.fn()
  const mockPreview = vi.fn()
  const mockApply = vi.fn()
  const mockCancel = vi.fn()
  const mockHolidaysList = vi.fn()

  beforeEach(() => {
    vi.clearAllMocks()
    authListener = null
    Object.defineProperty(window.navigator, 'onLine', {
      configurable: true,
      value: true
    })

    mockGetTypes.mockResolvedValue({
      items: [
        {
          id: TYPE_CASUAL,
          code: 'casual',
          name: 'Casual Leave',
          is_paid: true,
          yearly_quota: 12,
          allow_half_day: true,
          max_consecutive_days: null,
          min_notice_days: 0,
          carry_forward_max: 0,
          reason_required: true,
          updated_at: null
        },
        {
          id: TYPE_NO_HALF,
          code: 'paid',
          name: 'Earned Leave',
          is_paid: true,
          yearly_quota: 15,
          allow_half_day: false,
          max_consecutive_days: null,
          min_notice_days: 0,
          carry_forward_max: 5,
          reason_required: false,
          updated_at: null
        }
      ]
    })
    mockGetMyBalances.mockResolvedValue({
      year: 2026,
      items: [
        {
          leave_type_id: TYPE_CASUAL,
          code: 'casual',
          name: 'Casual Leave',
          is_paid: true,
          year: 2026,
          allocated: 12,
          carried_forward: 0,
          adjustment: 0,
          used: 1,
          pending: 0,
          remaining: 11
        }
      ]
    })
    mockListMine.mockResolvedValue({
      total: 0,
      limit: 10,
      offset: 0,
      today_local_date: '2026-12-16',
      items: []
    })
    mockHolidaysList.mockResolvedValue({ items: [] })
    mockPreview.mockResolvedValue({
      days: [{ date: '2026-12-18', fraction: 1 }],
      total_days: 1,
      per_year_balance_impact: [
        { year: 2026, requested_days: 1, remaining_before: 11, remaining_after: 10 }
      ],
      errors: []
    })

    ;(window as unknown as { api: unknown }).api = {
      leave: {
        getTypes: mockGetTypes,
        getMyBalances: mockGetMyBalances,
        listMine: mockListMine,
        preview: mockPreview,
        apply: mockApply,
        cancel: mockCancel,
        onChanged: () => () => {}
      },
      holidays: {
        list: mockHolidaysList
      },
      auth: {
        onChanged: (cb: (status: { authenticated: boolean; user: { id: string } | null }) => void) => {
          authListener = cb
          return () => {
            authListener = null
          }
        }
      }
    }
  })

  afterEach(() => {
    cleanup()
  })

  it('hides half-day selectors when selected leave type disallows half-day', async () => {
    render(<LeavePage currentUserId="user-1" />)

    await waitFor(() => {
      expect(screen.getByLabelText('Start Day Slot')).toBeTruthy()
    })

    fireEvent.change(screen.getByLabelText('Leave Type'), {
      target: { value: TYPE_NO_HALF }
    })

    await waitFor(() => {
      expect(screen.queryByLabelText('Start Day Slot')).toBeNull()
      expect(screen.queryByLabelText('End Day Slot')).toBeNull()
    })
  })

  it('disables submit button and shows offline banner when offline', async () => {
    render(<LeavePage currentUserId="user-1" />)
    await waitFor(() => {
      expect(screen.getByText('11 d')).toBeTruthy()
    })

    fireEvent(window, new Event('offline'))

    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toMatch(/You are offline/i)
    })
    const submitBtn = screen.getByRole('button', { name: /Submit Leave Request/i }) as HTMLButtonElement
    expect(submitBtn.disabled).toBe(true)
  })

  it('shows server error message after a failed submit', async () => {
    mockApply.mockRejectedValueOnce(new Error('Overlapping leave request exists on 2026-12-18'))
    render(<LeavePage currentUserId="user-1" />)

    await waitFor(() => {
      expect(screen.getByText('11 d')).toBeTruthy()
    })

    fireEvent.change(screen.getByLabelText('Reason'), {
      target: { value: 'Personal errand' }
    })

    await waitFor(
      () => {
        const submitBtn = screen.getByRole('button', {
          name: /Submit Leave Request/i
        }) as HTMLButtonElement
        expect(submitBtn.disabled).toBe(false)
      },
      { timeout: 1500 }
    )

    fireEvent.click(screen.getByRole('button', { name: /Submit Leave Request/i }))

    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toMatch(/Overlapping leave request exists/i)
    })
  })

  it('resets leave state when auth:changed fires for logout or user switch', async () => {
    render(<LeavePage currentUserId="user-1" />)

    await waitFor(() => {
      expect(screen.getByText('11 d')).toBeTruthy()
    })

    fireEvent.change(screen.getByLabelText('Reason'), {
      target: { value: 'Temporary typed reason' }
    })
    expect((screen.getByLabelText('Reason') as HTMLTextAreaElement).value).toBe(
      'Temporary typed reason'
    )

    authListener?.({ authenticated: false, user: null })

    await waitFor(() => {
      expect(screen.queryByText('11 d')).toBeNull()
      expect((screen.getByLabelText('Reason') as HTMLTextAreaElement).value).toBe('')
    })
  })

  it('does not call leave:preview when leaveTypeId is empty or malformed, calls once valid, and cancels pending debounce when invalidated', async () => {
    // 1. Malformed / non-UUID leave_type_id returned from server -> never calls leave:preview
    mockGetTypes.mockResolvedValueOnce({
      items: [
        {
          id: 'not-a-uuid',
          code: 'casual',
          name: 'Casual Leave',
          is_paid: true,
          yearly_quota: 12,
          allow_half_day: true,
          max_consecutive_days: null,
          min_notice_days: 0,
          carry_forward_max: 0,
          reason_required: true,
          updated_at: null
        }
      ]
    })

    const { unmount } = render(<LeavePage currentUserId="user-1" />)
    await waitFor(() => expect(screen.getByText('11 d')).toBeTruthy())
    await new Promise((r) => setTimeout(r, 400))
    expect(mockPreview).not.toHaveBeenCalled()
    unmount()

    // 2. Valid UUID calls preview after debounce, and invalidating dates cancels pending debounce
    render(<LeavePage currentUserId="user-1" />)
    await waitFor(() => expect(screen.getByText('11 d')).toBeTruthy())

    await waitFor(() => expect(mockPreview).toHaveBeenCalledTimes(1), { timeout: 1000 })

    // Trigger a valid change, then immediately invalidate endDate < startDate before 300ms debounce fires
    fireEvent.change(screen.getByLabelText('Start Date'), { target: { value: '2026-12-20' } })
    fireEvent.change(screen.getByLabelText('End Date'), { target: { value: '2026-12-18' } })
    await new Promise((r) => setTimeout(r, 400))
    expect(mockPreview).toHaveBeenCalledTimes(1)
  })

  it('shows "Awaiting super admin approval" on pending leave requests when user is an admin', async () => {
    mockListMine.mockResolvedValue({
      total: 1,
      limit: 10,
      offset: 0,
      today_local_date: '2026-12-18',
      items: [
        {
          id: 'req-admin-1',
          user_id: 'admin-1',
          user_name: 'Admin One',
          user_email: 'admin@test.com',
          user_role: 'admin',
          leave_type_id: TYPE_CASUAL,
          leave_code: 'casual',
          leave_name: 'Casual Leave',
          start_date: '2026-12-22',
          end_date: '2026-12-22',
          start_half: 'full',
          end_half: 'full',
          total_days: 1,
          reason: 'Personal',
          status: 'pending',
          reviewed_by: null,
          reviewed_at: null,
          review_note: null,
          created_at: '2026-12-18T00:00:00.000Z'
        }
      ]
    })

    render(<LeavePage currentUserId="admin-1" userRole="admin" />)

    await waitFor(() => {
      expect(screen.getByText('Awaiting super admin approval')).toBeTruthy()
    })
  })
})
