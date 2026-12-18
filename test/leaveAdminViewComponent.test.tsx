// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { AuthStatus } from '../src/preload/index'
import { LeaveAdminView } from '../src/renderer/src/pages/leave/LeaveAdminView'

const REQ_ID = '33333333-3333-4333-8333-333333333333'
const TYPE_ID = '11111111-1111-4111-8111-111111111111'

describe('LeaveAdminView component', () => {
  const mockListTeamRequests = vi.fn()
  const mockGetTypes = vi.fn()
  const mockTeamBalances = vi.fn()
  const mockAdjustBalance = vi.fn()
  const mockHolidaysList = vi.fn()
  const mockGetCalendar = vi.fn()
  const mockApprove = vi.fn()
  const mockReject = vi.fn()
  const mockUpdatePolicy = vi.fn()
  const mockAllocatePreview = vi.fn()
  const mockAllocate = vi.fn()
  const mockRollover = vi.fn()
  const mockCreateHoliday = vi.fn()
  const mockUpdateHoliday = vi.fn()
  const mockDeleteHoliday = vi.fn()
  const mockBulkDeleteHolidays = vi.fn()

  beforeEach(() => {
    vi.clearAllMocks()
    Object.defineProperty(window.navigator, 'onLine', {
      configurable: true,
      value: true
    })

    mockListTeamRequests.mockResolvedValue({
      total: 1,
      limit: 10,
      offset: 0,
      items: [
        {
          id: REQ_ID,
          user_id: '22222222-2222-4222-8222-222222222222',
          user_name: 'Worker One',
          user_email: 'worker1@example.com',
          user_role: 'user',
          canReview: true,
          leave_type_id: TYPE_ID,
          leave_code: 'casual',
          leave_name: 'Casual Leave',
          start_date: '2026-12-20',
          end_date: '2026-12-20',
          start_half: 'full',
          end_half: 'full',
          total_days: 1,
          reason: 'Private doctor visit',
          status: 'pending',
          reviewed_by: null,
          reviewed_at: null,
          review_note: null,
          created_at: '2026-12-16T00:00:00.000Z'
        }
      ]
    })
    mockGetTypes.mockResolvedValue({
      items: [
        {
          id: TYPE_ID,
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
    mockTeamBalances.mockResolvedValue({
      year: 2026,
      page: 1,
      page_size: 10,
      total: 0,
      items: []
    })
    mockAdjustBalance.mockResolvedValue({ balance: {} })
    mockHolidaysList.mockResolvedValue({ items: [] })
    mockGetCalendar.mockResolvedValue({
      from: '2026-12-01',
      to: '2026-12-31',
      holidays: [],
      leaves: []
    })

    ;(window as unknown as { api: unknown }).api = {
      leave: {
        listTeamRequests: mockListTeamRequests,
        getTypes: mockGetTypes,
        teamBalances: mockTeamBalances,
        getCalendar: mockGetCalendar,
        approve: mockApprove,
        reject: mockReject,
        cancel: vi.fn(),
        updatePolicy: mockUpdatePolicy,
        allocatePreview: mockAllocatePreview,
        allocate: mockAllocate,
        adjustBalance: mockAdjustBalance,
        rollover: mockRollover,
        onChanged: () => () => {}
      },
      holidays: {
        list: mockHolidaysList,
        create: mockCreateHoliday,
        update: mockUpdateHoliday,
        delete: mockDeleteHoliday,
        bulkDelete: mockBulkDeleteHolidays
      },
      auth: {
        onChanged: () => () => {}
      }
    }
  })

  afterEach(() => {
    cleanup()
  })

  it('enforces read-only mode for manager: hides approve/reject actions and never renders reasons', async () => {
    const managerAuth: AuthStatus = {
      authenticated: true,
      sessionExpired: false,
      user: {
        id: 'mgr-1',
        email: 'mgr@example.com',
        name: 'Manager',
        role: 'manager'
      }
    }

    render(<LeaveAdminView authStatus={managerAuth} />)

    await waitFor(() => {
      expect(screen.getByText('Worker One')).toBeTruthy()
    })

    expect(screen.getByText('Read-only (Manager)')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Reject' })).toBeNull()
    expect(screen.queryByText('Private doctor visit')).toBeNull()

    // Also check Holidays sub-tab has no Add/Delete controls
    fireEvent.click(screen.getByRole('button', { name: 'Holidays' }))
    expect(screen.queryByRole('button', { name: 'Add Holiday' })).toBeNull()
  })

  it('allows admin to approve and reject requests with optional note', async () => {
    const adminAuth: AuthStatus = {
      authenticated: true,
      sessionExpired: false,
      user: {
        id: 'adm-1',
        email: 'admin@example.com',
        name: 'Admin',
        role: 'admin'
      }
    }
    mockApprove.mockResolvedValueOnce({ request: { id: REQ_ID, status: 'approved' } })

    render(<LeaveAdminView authStatus={adminAuth} />)

    await waitFor(() => {
      expect(screen.getByText('Private doctor visit')).toBeTruthy()
    })

    fireEvent.change(screen.getByLabelText('Review note for Worker One'), {
      target: { value: 'Approved for clinic' }
    })
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }))

    await waitFor(() => {
      expect(mockApprove).toHaveBeenCalledWith(REQ_ID, 'Approved for clinic')
    })
    expect(screen.getByText('Leave request approved.')).toBeTruthy()
  })

  it('displays server 409 conflict message and refetches queue on conflict', async () => {
    const adminAuth: AuthStatus = {
      authenticated: true,
      sessionExpired: false,
      user: {
        id: 'adm-1',
        email: 'admin@example.com',
        name: 'Admin',
        role: 'admin'
      }
    }
    mockApprove.mockRejectedValueOnce(new Error("Cannot approve request with status 'cancelled'"))

    render(<LeaveAdminView authStatus={adminAuth} />)

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Approve' })).toBeTruthy()
    })

    const initialCalls = mockListTeamRequests.mock.calls.length
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }))

    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toMatch(
        /Cannot approve request with status 'cancelled'/
      )
    })
    expect(mockListTeamRequests.mock.calls.length).toBeGreaterThan(initialCalls)
  })

  it('runs server-computed allocation preview then commit', async () => {
    const adminAuth: AuthStatus = {
      authenticated: true,
      sessionExpired: false,
      user: { id: 'adm-1', email: 'admin@example.com', name: 'Admin', role: 'admin' }
    }
    mockAllocatePreview.mockResolvedValueOnce({
      dry_run: true,
      user_count: 5,
      leave_types_count: 3,
      estimated_rows: 15,
      skipped_out_of_scope_count: 0,
      updated_count: 0
    })
    mockAllocate.mockResolvedValueOnce({
      dry_run: false,
      user_count: 5,
      leave_types_count: 3,
      estimated_rows: 15,
      skipped_out_of_scope_count: 0,
      updated_count: 15
    })

    render(<LeaveAdminView authStatus={adminAuth} />)
    await waitFor(() => expect(screen.getByRole('button', { name: 'Policies & Balances' })).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: 'Policies & Balances' }))

    fireEvent.click(screen.getByRole('button', { name: 'Preview Allocation' }))
    await waitFor(() => expect(mockAllocatePreview).toHaveBeenCalledTimes(1))
    expect(screen.getByRole('button', { name: 'Confirm Allocation' })).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Confirm Allocation' }))
    await waitFor(() => expect(mockAllocate).toHaveBeenCalledTimes(1))
    expect(screen.getByText(/Allocated leave balances \(15 row\(s\) updated/i)).toBeTruthy()
  })

  it('confirms rollover and shows result summary', async () => {
    const adminAuth: AuthStatus = {
      authenticated: true,
      sessionExpired: false,
      user: { id: 'adm-1', email: 'admin@example.com', name: 'Admin', role: 'admin' }
    }
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true)
    mockRollover.mockResolvedValueOnce({ rolled_over_count: 7 })

    render(<LeaveAdminView authStatus={adminAuth} />)
    await waitFor(() => expect(screen.getByRole('button', { name: 'Policies & Balances' })).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: 'Policies & Balances' }))

    fireEvent.click(screen.getByRole('button', { name: 'Roll Over Year' }))
    await waitFor(() => expect(mockRollover).toHaveBeenCalledTimes(1))
    expect(confirmSpy).toHaveBeenCalled()
    expect(screen.getByText(/Rolled over 7 balance record\(s\)/i)).toBeTruthy()
    confirmSpy.mockRestore()
  })

  it('prompts confirmation before saving reduced yearly_quota', async () => {
    const adminAuth: AuthStatus = {
      authenticated: true,
      sessionExpired: false,
      user: { id: 'adm-1', email: 'admin@example.com', name: 'Admin', role: 'admin' }
    }
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false)

    render(<LeaveAdminView authStatus={adminAuth} />)
    await waitFor(() => expect(screen.getByRole('button', { name: 'Policies & Balances' })).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: 'Policies & Balances' }))

    fireEvent.change(screen.getByLabelText('Casual Leave yearly quota'), {
      target: { value: '8' }
    })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    expect(confirmSpy).toHaveBeenCalledWith(expect.stringMatching(/reducing yearly quota/i))
    expect(mockUpdatePolicy).not.toHaveBeenCalled()

    confirmSpy.mockReturnValue(true)
    mockUpdatePolicy.mockResolvedValueOnce({ policy: {} })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(mockUpdatePolicy).toHaveBeenCalledTimes(1))
    confirmSpy.mockRestore()
  })

  it('creates and deletes holidays with in-app dry_run confirmation dialog', async () => {
    const adminAuth: AuthStatus = {
      authenticated: true,
      sessionExpired: false,
      user: { id: 'adm-1', email: 'admin@example.com', name: 'Admin', role: 'admin' }
    }
    mockHolidaysList.mockResolvedValue({
      items: [{ id: 'hol-1', holiday_date: '2026-12-25', name: 'Christmas', created_at: '' }]
    })
    mockCreateHoliday.mockResolvedValueOnce({ holiday: { id: 'hol-2' } })
    mockDeleteHoliday
      .mockResolvedValueOnce({
        dry_run: true,
        id: 'hol-1',
        affected_leave_requests: 2,
        affected_users: 2
      })
      .mockResolvedValueOnce({
        deleted: true,
        id: 'hol-1',
        affected_leave_requests: 2,
        affected_users: 2
      })

    render(<LeaveAdminView authStatus={adminAuth} />)
    await waitFor(() => expect(screen.getByRole('button', { name: 'Holidays' })).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: 'Holidays' }))

    fireEvent.change(screen.getByLabelText('New holiday date'), { target: { value: '2026-01-26' } })
    fireEvent.change(screen.getByLabelText('New holiday name'), { target: { value: 'Republic Day' } })
    fireEvent.click(screen.getByRole('button', { name: 'Add Holiday' }))
    await waitFor(() => expect(mockCreateHoliday).toHaveBeenCalledTimes(1))

    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(mockDeleteHoliday).toHaveBeenCalledWith('hol-1', { dry_run: true }))
    expect(screen.getByRole('dialog')).toBeTruthy()
    expect(screen.getByText(/2 leave request\(s\) across 2 user\(s\) span this date/i)).toBeTruthy()
    expect(screen.getByText(/normal working days/i)).toBeTruthy()
    expect(screen.getByText(/Attendance for this date will be recalculated for all users\./i)).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }))
    await waitFor(() => expect(mockDeleteHoliday).toHaveBeenCalledWith('hol-1', { dry_run: false }))
  })

  it('edits a holiday with dry_run affected-leave warning and in-app confirmation', async () => {
    const adminAuth: AuthStatus = {
      authenticated: true,
      sessionExpired: false,
      user: { id: 'adm-1', email: 'admin@example.com', name: 'Admin', role: 'admin' }
    }
    mockHolidaysList.mockResolvedValue({
      items: [{ id: 'hol-1', holiday_date: '2026-12-25', name: 'Christmas', created_at: '' }]
    })
    mockUpdateHoliday
      .mockResolvedValueOnce({
        dry_run: true,
        id: 'hol-1',
        affected_leave_requests: 1,
        affected_users: 1,
        old_date_affected_leave_requests: 1,
        old_date_affected_users: 1,
        new_date_affected_leave_requests: 0,
        new_date_affected_users: 0
      })
      .mockResolvedValueOnce({
        holiday: { id: 'hol-1', holiday_date: '2026-12-26', name: 'Boxing Day', created_at: '' },
        affected_leave_requests: 1,
        affected_users: 1,
        old_date_affected_leave_requests: 1,
        old_date_affected_users: 1,
        new_date_affected_leave_requests: 0,
        new_date_affected_users: 0
      })

    render(<LeaveAdminView authStatus={adminAuth} />)
    await waitFor(() => expect(screen.getByRole('button', { name: 'Holidays' })).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: 'Holidays' }))

    fireEvent.click(screen.getByRole('button', { name: 'Edit' }))
    fireEvent.change(screen.getByLabelText('Edit holiday date'), { target: { value: '2026-12-26' } })
    fireEvent.change(screen.getByLabelText('Edit holiday name'), { target: { value: 'Boxing Day' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() =>
      expect(mockUpdateHoliday).toHaveBeenCalledWith('hol-1', {
        holiday_date: '2026-12-26',
        name: 'Boxing Day',
        dry_run: true
      })
    )
    expect(screen.getByRole('dialog')).toBeTruthy()
    expect(screen.getByText(/normal working days/i)).toBeTruthy()
    expect(screen.getByText(/Attendance for this date will be recalculated for all users\./i)).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }))
    await waitFor(() =>
      expect(mockUpdateHoliday).toHaveBeenCalledWith('hol-1', {
        holiday_date: '2026-12-26',
        name: 'Boxing Day',
        dry_run: false
      })
    )
  })

  it('supports multi-day range skip_existing checkbox and shows created/skipped summary', async () => {
    const adminAuth: AuthStatus = {
      authenticated: true,
      sessionExpired: false,
      user: { id: 'adm-1', email: 'admin@example.com', name: 'Admin', role: 'admin' }
    }
    mockCreateHoliday.mockResolvedValueOnce({
      holidays: [{ id: 'h1' }, { id: 'h2' }],
      skipped_dates: [{ date: '2026-09-02', name: 'Existing Day' }]
    })

    render(<LeaveAdminView authStatus={adminAuth} />)
    await waitFor(() => expect(screen.getByRole('button', { name: 'Holidays' })).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: 'Holidays' }))

    fireEvent.click(screen.getByLabelText('Date range mode'))
    const skipCheckbox = screen.getByLabelText(
      'Skip dates that already have a holiday'
    ) as HTMLInputElement
    expect(skipCheckbox.checked).toBe(false)
    fireEvent.click(skipCheckbox)
    expect(skipCheckbox.checked).toBe(true)

    fireEvent.change(screen.getByLabelText('New holiday start date'), {
      target: { value: '2026-09-01' }
    })
    fireEvent.change(screen.getByLabelText('New holiday end date'), {
      target: { value: '2026-09-03' }
    })
    fireEvent.change(screen.getByLabelText('New holiday name'), {
      target: { value: 'Festival' }
    })
    fireEvent.click(screen.getByRole('button', { name: 'Add Holiday' }))

    await waitFor(() =>
      expect(mockCreateHoliday).toHaveBeenCalledWith({
        start_date: '2026-09-01',
        end_date: '2026-09-03',
        skip_existing: true,
        name: 'Festival'
      })
    )
    expect(screen.getByText('Created 2 holidays, skipped 1 (already existed).')).toBeTruthy()
  })

  it('disables mutating controls when offline', async () => {
    const adminAuth: AuthStatus = {
      authenticated: true,
      sessionExpired: false,
      user: { id: 'adm-1', email: 'admin@example.com', name: 'Admin', role: 'admin' }
    }

    render(<LeaveAdminView authStatus={adminAuth} />)
    await waitFor(() => expect(screen.getByRole('button', { name: 'Approve' })).toBeTruthy())

    fireEvent(window, new Event('offline'))

    await waitFor(() => {
      expect((screen.getByRole('button', { name: 'Approve' }) as HTMLButtonElement).disabled).toBe(true)
      expect((screen.getByRole('button', { name: 'Reject' }) as HTMLButtonElement).disabled).toBe(true)
    })
  })

  it('shows force checkbox only to super_admin and confirms overwrite_existing before allocate commit', async () => {
    const adminAuth: AuthStatus = {
      authenticated: true,
      sessionExpired: false,
      user: { id: 'adm-1', email: 'admin@example.com', name: 'Admin', role: 'admin' }
    }
    const { unmount } = render(<LeaveAdminView authStatus={adminAuth} />)
    await waitFor(() => expect(screen.getByRole('button', { name: 'Policies & Balances' })).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: 'Policies & Balances' }))
    expect(screen.queryByLabelText('Force negative balance')).toBeNull()
    unmount()

    const superAuth: AuthStatus = {
      authenticated: true,
      sessionExpired: false,
      user: { id: 'sa-1', email: 'sa@example.com', name: 'Super', role: 'super_admin' }
    }
    mockAllocatePreview.mockResolvedValueOnce({
      dry_run: true,
      user_count: 2,
      leave_types_count: 1,
      estimated_rows: 2,
      skipped_out_of_scope_count: 0,
      updated_count: 0
    })
    mockAllocate.mockResolvedValueOnce({
      dry_run: false,
      user_count: 2,
      leave_types_count: 1,
      estimated_rows: 2,
      skipped_out_of_scope_count: 0,
      skipped_below_committed: [],
      updated_count: 2
    })
    mockTeamBalances.mockResolvedValue({
      year: 2026,
      page: 1,
      page_size: 10,
      total: 1,
      items: [
        {
          id: 'u-1',
          name: 'Alice',
          role: 'user',
          balances: [
            {
              leave_type_id: TYPE_ID,
              type: 'casual',
              name: 'Casual Leave',
              is_paid: true,
              allocated: 12,
              carried_forward: 0,
              adjustment: 0,
              used: 2,
              pending: 0,
              remaining: 10
            }
          ]
        }
      ]
    })
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true)

    render(<LeaveAdminView authStatus={superAuth} />)
    await waitFor(() => expect(screen.getByRole('button', { name: 'Policies & Balances' })).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: 'Policies & Balances' }))

    fireEvent.click(screen.getByLabelText('Overwrite existing allocations'))
    fireEvent.click(screen.getByRole('button', { name: 'Preview Allocation' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Confirm Allocation' })).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: 'Confirm Allocation' }))

    await waitFor(() => expect(mockAllocate).toHaveBeenCalledWith(expect.objectContaining({ overwrite_existing: true })))
    expect(confirmSpy).toHaveBeenCalledWith(expect.stringMatching(/Overwrite existing allocated quotas/i))

    fireEvent.click(screen.getByRole('button', { name: 'Team Balances' }))
    await waitFor(() => expect(screen.getByText('Alice')).toBeTruthy())
    fireEvent.click(screen.getByText('Alice'))
    expect(screen.getByLabelText('Force negative balance')).toBeTruthy()
    confirmSpy.mockRestore()
  })

  it('Team Balances: renders 1 row per user with compact chips and "—" when allocated is null', async () => {
    const adminAuth: AuthStatus = {
      authenticated: true,
      sessionExpired: false,
      user: { id: 'adm-1', email: 'admin@example.com', name: 'Admin', role: 'admin' }
    }
    mockTeamBalances.mockResolvedValueOnce({
      year: 2026,
      page: 1,
      page_size: 10,
      total: 1,
      items: [
        {
          id: 'u-1',
          name: 'Alice',
          role: 'user',
          balances: [
            {
              leave_type_id: TYPE_ID,
              type: 'casual',
              name: 'Casual',
              is_paid: true,
              allocated: null,
              carried_forward: 0,
              adjustment: 0,
              used: 0,
              pending: 0,
              remaining: null
            },
            {
              leave_type_id: '44444444-4444-4444-8444-444444444444',
              type: 'unpaid',
              name: 'Unpaid',
              is_paid: false,
              allocated: null,
              carried_forward: 0,
              adjustment: 0,
              used: 1.5,
              pending: 0,
              remaining: null
            }
          ]
        }
      ]
    })

    render(<LeaveAdminView authStatus={adminAuth} />)
    fireEvent.click(screen.getByRole('button', { name: 'Team Balances' }))

    await waitFor(() => expect(screen.getByText('Alice')).toBeTruthy())
    expect(screen.getByText('Casual: —')).toBeTruthy()
    expect(screen.getByText('Unpaid used 1.5')).toBeTruthy()
  })

  it('Team Balances: debounced search resets to page 1', async () => {
    const adminAuth: AuthStatus = {
      authenticated: true,
      sessionExpired: false,
      user: { id: 'adm-1', email: 'admin@example.com', name: 'Admin', role: 'admin' }
    }
    mockTeamBalances.mockResolvedValue({
      year: 2026,
      page: 1,
      page_size: 10,
      total: 25,
      items: [
        { id: 'u-1', name: 'Alice', role: 'user', balances: [] }
      ]
    })

    render(<LeaveAdminView authStatus={adminAuth} />)
    fireEvent.click(screen.getByRole('button', { name: 'Team Balances' }))
    await waitFor(() => expect(mockTeamBalances).toHaveBeenCalledWith(expect.objectContaining({ page: 1 })))

    // Advance to page 2
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }))
    await waitFor(() => expect(mockTeamBalances).toHaveBeenCalledWith(expect.objectContaining({ page: 2 })))

    vi.useFakeTimers()
    fireEvent.change(screen.getByLabelText('Search team balances'), { target: { value: 'bob' } })
    vi.advanceTimersByTime(310)
    vi.useRealTimers()

    await waitFor(() =>
      expect(mockTeamBalances).toHaveBeenCalledWith(
        expect.objectContaining({ page: 1, search: 'bob' })
      )
    )
  })

  it('Team Balances: ignores stale response when a newer search request resolves first', async () => {
    const adminAuth: AuthStatus = {
      authenticated: true,
      sessionExpired: false,
      user: { id: 'adm-1', email: 'admin@example.com', name: 'Admin', role: 'admin' }
    }

    let resolveFirst!: (v: unknown) => void
    let resolveSecond!: (v: unknown) => void
    const firstPromise = new Promise((r) => {
      resolveFirst = r
    })
    const secondPromise = new Promise((r) => {
      resolveSecond = r
    })

    mockTeamBalances
      .mockReturnValueOnce(firstPromise)
      .mockReturnValueOnce(secondPromise)

    render(<LeaveAdminView authStatus={adminAuth} />)
    fireEvent.click(screen.getByRole('button', { name: 'Team Balances' }))
    await waitFor(() => expect(mockTeamBalances).toHaveBeenCalledTimes(1))

    vi.useFakeTimers()
    fireEvent.change(screen.getByLabelText('Search team balances'), { target: { value: 'fresh' } })
    vi.advanceTimersByTime(310)
    vi.useRealTimers()

    await waitFor(() => expect(mockTeamBalances).toHaveBeenCalledTimes(2))

    // Newer resolves first
    resolveSecond({
      year: 2026,
      page: 1,
      page_size: 10,
      total: 1,
      items: [{ id: 'u-2', name: 'Fresh User', role: 'user', balances: [] }]
    })
    await waitFor(() => expect(screen.getByText('Fresh User')).toBeTruthy())

    // Stale first resolves later — must NOT overwrite Fresh User
    resolveFirst({
      year: 2026,
      page: 1,
      page_size: 10,
      total: 1,
      items: [{ id: 'u-1', name: 'Stale User', role: 'user', balances: [] }]
    })
    await new Promise((r) => setTimeout(r, 20))
    expect(screen.getByText('Fresh User')).toBeTruthy()
    expect(screen.queryByText('Stale User')).toBeNull()
  })

  it('Team Balances: user detail adjusts balance, refreshes, and Back preserves page & search', async () => {
    const adminAuth: AuthStatus = {
      authenticated: true,
      sessionExpired: false,
      user: { id: 'adm-1', email: 'admin@example.com', name: 'Admin', role: 'admin' }
    }
    mockTeamBalances.mockResolvedValue({
      year: 2026,
      page: 1,
      page_size: 10,
      total: 1,
      items: [
        {
          id: 'u-1',
          name: 'Alice',
          role: 'user',
          balances: [
            {
              leave_type_id: TYPE_ID,
              type: 'casual',
              name: 'Casual Leave',
              is_paid: true,
              allocated: null,
              carried_forward: 0,
              adjustment: 0,
              used: 0,
              pending: 0,
              remaining: null
            }
          ]
        }
      ]
    })

    render(<LeaveAdminView authStatus={adminAuth} />)
    fireEvent.click(screen.getByRole('button', { name: 'Team Balances' }))
    await waitFor(() => expect(screen.getByText('Alice')).toBeTruthy())

    vi.useFakeTimers()
    fireEvent.change(screen.getByLabelText('Search team balances'), { target: { value: 'ali' } })
    vi.advanceTimersByTime(310)
    vi.useRealTimers()
    await waitFor(() => expect(mockTeamBalances).toHaveBeenCalledWith(expect.objectContaining({ search: 'ali' })))

    fireEvent.click(screen.getByText('Alice'))
    expect(screen.getByText('Leave Balances (2026)')).toBeTruthy()
    expect(screen.getAllByText('—').length).toBeGreaterThanOrEqual(2)

    fireEvent.change(screen.getByLabelText('Adjustment leave type'), { target: { value: TYPE_ID } })
    fireEvent.change(screen.getByLabelText('Adjustment delta'), { target: { value: '2' } })
    fireEvent.change(screen.getByLabelText('Adjustment audit note'), { target: { value: 'Comp off' } })
    fireEvent.click(screen.getByRole('button', { name: 'Apply Adjustment' }))

    await waitFor(() =>
      expect(mockAdjustBalance).toHaveBeenCalledWith(
        expect.objectContaining({
          user_id: 'u-1',
          leave_type_id: TYPE_ID,
          adjustment_delta: 2,
          adjustment_note: 'Comp off'
        })
      )
    )

    fireEvent.click(screen.getByRole('button', { name: 'Back' }))
    expect((screen.getByLabelText('Search team balances') as HTMLInputElement).value).toBe('ali')
  })

  it('Team Balances: hides adjust balance form for manager in user detail view', async () => {
    const managerAuth: AuthStatus = {
      authenticated: true,
      sessionExpired: false,
      user: { id: 'mgr-1', email: 'mgr@example.com', name: 'Manager', role: 'manager' }
    }
    mockTeamBalances.mockResolvedValue({
      year: 2026,
      page: 1,
      page_size: 10,
      total: 1,
      items: [{ id: 'u-1', name: 'Alice', role: 'user', balances: [] }]
    })

    render(<LeaveAdminView authStatus={managerAuth} />)
    fireEvent.click(screen.getByRole('button', { name: 'Team Balances' }))
    await waitFor(() => expect(screen.getByText('Alice')).toBeTruthy())
    fireEvent.click(screen.getByText('Alice'))

    expect(screen.queryByRole('button', { name: 'Apply Adjustment' })).toBeNull()
    expect(screen.queryByLabelText('Adjustment audit note')).toBeNull()
  })

  it('Team Balances: clamps to last page when page > 1 returns empty items with total > 0', async () => {
    const adminAuth: AuthStatus = {
      authenticated: true,
      sessionExpired: false,
      user: { id: 'adm-1', email: 'admin@example.com', name: 'Admin', role: 'admin' }
    }
    mockTeamBalances
      .mockResolvedValueOnce({
        year: 2026,
        page: 1,
        page_size: 10,
        total: 25,
        items: [{ id: 'u-1', name: 'Alice', role: 'user', balances: [] }]
      })
      .mockResolvedValueOnce({
        year: 2026,
        page: 2,
        page_size: 10,
        total: 10,
        items: []
      })
      .mockResolvedValueOnce({
        year: 2026,
        page: 1,
        page_size: 10,
        total: 10,
        items: [{ id: 'u-1', name: 'Alice', role: 'user', balances: [] }]
      })

    render(<LeaveAdminView authStatus={adminAuth} />)
    fireEvent.click(screen.getByRole('button', { name: 'Team Balances' }))
    await waitFor(() => expect(screen.getByText('Alice')).toBeTruthy())

    fireEvent.click(screen.getByRole('button', { name: 'Next page' }))
    await waitFor(() =>
      expect(mockTeamBalances).toHaveBeenLastCalledWith(expect.objectContaining({ page: 1 }))
    )
  })

  it('supports multi-select checkboxes and bulk delete with dry_run confirmation dialog', async () => {
    const adminAuth: AuthStatus = {
      authenticated: true,
      sessionExpired: false,
      user: { id: 'adm-1', email: 'admin@example.com', name: 'Admin', role: 'admin' }
    }
    mockHolidaysList.mockResolvedValue({
      items: [
        { id: 'hol-1', holiday_date: '2026-12-25', name: 'Christmas', created_at: '' },
        { id: 'hol-2', holiday_date: '2026-12-26', name: 'Boxing Day', created_at: '' }
      ]
    })
    mockBulkDeleteHolidays
      .mockResolvedValueOnce({
        dry_run: true,
        count: 2,
        affected_leave_requests: 1,
        affected_users: 1
      })
      .mockResolvedValueOnce({
        deleted: true,
        deleted_count: 2,
        affected_leave_requests: 1,
        affected_users: 1
      })

    render(<LeaveAdminView authStatus={adminAuth} />)
    await waitFor(() => expect(screen.getByRole('button', { name: 'Holidays' })).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: 'Holidays' }))

    fireEvent.click(screen.getByLabelText('Select all holidays'))
    fireEvent.click(screen.getByRole('button', { name: 'Delete Selected (2)' }))

    await waitFor(() =>
      expect(mockBulkDeleteHolidays).toHaveBeenCalledWith({
        holiday_ids: ['hol-1', 'hol-2'],
        dry_run: true
      })
    )
    expect(screen.getByRole('dialog')).toBeTruthy()
    expect(screen.getByText(/Delete 2 selected holiday\(s\)\?/i)).toBeTruthy()
    expect(screen.getByText(/normal working days/i)).toBeTruthy()
    expect(screen.getByText(/Attendance for these dates will be recalculated for all users\./i)).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }))
    await waitFor(() =>
      expect(mockBulkDeleteHolidays).toHaveBeenCalledWith({
        holiday_ids: ['hol-1', 'hol-2'],
        dry_run: false
      })
    )
    expect(screen.getByText('Deleted 2 holiday(s).')).toBeTruthy()
  })

  it('shows admin role badge and Approve/Reject for super_admin when canReview=true, and hides buttons when canReview=false', async () => {
    mockListTeamRequests.mockResolvedValue({
      total: 2,
      limit: 10,
      offset: 0,
      items: [
        {
          id: REQ_ID,
          user_id: 'admin-applicant-1',
          user_name: 'Admin Applicant',
          user_email: 'admin1@example.com',
          user_role: 'admin',
          canReview: true,
          leave_type_id: TYPE_ID,
          leave_code: 'casual',
          leave_name: 'Casual Leave',
          start_date: '2026-12-20',
          end_date: '2026-12-20',
          start_half: 'full',
          end_half: 'full',
          total_days: 1,
          reason: 'Travel',
          status: 'pending',
          reviewed_by: null,
          reviewed_at: null,
          review_note: null,
          created_at: '2026-12-16T00:00:00.000Z'
        },
        {
          id: '55555555-5555-4555-8555-555555555555',
          user_id: 'user-2',
          user_name: 'No Review User',
          user_email: 'user2@example.com',
          user_role: 'user',
          canReview: false,
          leave_type_id: TYPE_ID,
          leave_code: 'casual',
          leave_name: 'Casual Leave',
          start_date: '2026-12-21',
          end_date: '2026-12-21',
          start_half: 'full',
          end_half: 'full',
          total_days: 1,
          reason: 'Rest',
          status: 'pending',
          reviewed_by: null,
          reviewed_at: null,
          review_note: null,
          created_at: '2026-12-16T00:00:00.000Z'
        }
      ]
    })

    render(
      <LeaveAdminView
        authStatus={{
          authenticated: true,
          encryptionAvailable: true,
          user: { id: 'sa-1', name: 'Super Admin', email: 'sa@test.com', role: 'super_admin' }
        }}
      />
    )

    await waitFor(() => expect(screen.getByText('Admin Applicant')).toBeTruthy())
    expect(screen.getByText('admin')).toBeTruthy()
    // Only 1 Approve button and 1 Reject button (for the canReview=true row, not the canReview=false row)
    expect(screen.getAllByRole('button', { name: 'Approve' })).toHaveLength(1)
    expect(screen.getAllByRole('button', { name: 'Reject' })).toHaveLength(1)
  })
})
