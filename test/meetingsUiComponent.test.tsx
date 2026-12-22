// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { ToastProvider } from '../src/renderer/src/components/ui/Toast'
import { MeetingsPage } from '../src/renderer/src/pages/meetings/MeetingsPage'
import { MeetingsAdminView } from '../src/renderer/src/pages/meetings/MeetingsAdminView'
import type { AuthStatus, MeetingListItem } from '../src/preload/index'

const MTG_1 = '11111111-1111-4111-8111-111111111111'
const MTG_2 = '22222222-2222-4222-8222-222222222222'
const USER_1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'

function makeMeeting(overrides: Partial<MeetingListItem> = {}): MeetingListItem {
  return {
    id: MTG_1,
    title: 'Weekly Standup',
    description: 'Team updates',
    start_at: '2026-12-21T10:05:00.000Z',
    end_at: '2026-12-21T11:00:00.000Z',
    audience_type: 'all',
    audience_label: 'Everyone',
    status: 'scheduled',
    created_by: USER_1,
    organizer_name: 'Admin One',
    can_join: false,
    created_at: '2026-12-21T09:00:00.000Z',
    updated_at: '2026-12-21T09:00:00.000Z',
    ...overrides
  }
}

describe('Meetings UI components', () => {
  const mockList = vi.fn()
  const mockGet = vi.fn()
  const mockManageGet = vi.fn()
  const mockCreate = vi.fn()
  const mockUpdate = vi.fn()
  const mockCancel = vi.fn()
  const mockDelete = vi.fn()
  const mockJoin = vi.fn()
  const mockRecipients = vi.fn()
  const mockSendPreview = vi.fn()

  beforeEach(() => {
    vi.clearAllMocks()
    Object.defineProperty(window.navigator, 'onLine', {
      configurable: true,
      value: true
    })

    mockList.mockResolvedValue({
      items: [makeMeeting()],
      total: 1,
      page: 1,
      pageSize: 20,
      server_now: '2026-12-21T10:00:00.000Z'
    })
    mockManageGet.mockResolvedValue({
      meeting: {
        ...makeMeeting(),
        meet_url: 'https://meet.google.com/abc-defg-hij',
        selected_user_ids: []
      },
      server_now: '2026-12-21T10:00:00.000Z'
    })
    mockCreate.mockResolvedValue({
      meeting: {
        ...makeMeeting(),
        meet_url: 'https://meet.google.com/abc-defg-hij',
        selected_user_ids: []
      },
      server_now: '2026-12-21T10:00:00.000Z'
    })
    mockUpdate.mockResolvedValue({
      meeting: {
        ...makeMeeting(),
        meet_url: 'https://meet.google.com/abc-defg-hij',
        selected_user_ids: []
      },
      server_now: '2026-12-21T10:00:00.000Z'
    })
    mockCancel.mockResolvedValue({ cancelled: true })
    mockDelete.mockResolvedValue({ deleted: true })
    mockJoin.mockResolvedValue({ opened: true })
    mockRecipients.mockResolvedValue({
      items: [{ id: USER_1, name: 'Bob Worker', role: 'user' }],
      next_cursor: null
    })
    mockSendPreview.mockResolvedValue({ recipient_count: 0, excluded_count: 0 })

    Object.defineProperty(window, 'api', {
      configurable: true,
      value: {
        meetings: {
          list: mockList,
          get: mockGet,
          manageGet: mockManageGet,
          create: mockCreate,
          update: mockUpdate,
          cancel: mockCancel,
          delete: mockDelete,
          join: mockJoin,
          onChanged: () => () => {}
        },
        notifications: {
          recipients: mockRecipients,
          sendPreview: mockSendPreview
        }
      }
    })
  })

  afterEach(() => {
    vi.useRealTimers()
    cleanup()
  })

  const superAdminAuth: AuthStatus = {
    authenticated: true,
    encryptionAvailable: true,
    user: { id: 'sa-1', name: 'Super Admin', email: 'sa@test.com', role: 'super_admin' }
  }

  it('MeetingsPage keeps Join disabled with skewed local clock before server_now reaches start, enables after, and never renders meet_url', async () => {
    vi.useFakeTimers()
    // Local PC clock is 10:10 (past 10:05 start!), but server_now is 10:04:50 (10s before 10:05 start)
    vi.setSystemTime(new Date('2026-12-21T10:10:00.000Z'))
    mockList
      .mockResolvedValueOnce({
        items: [
          makeMeeting({
            start_at: '2026-12-21T10:05:00.000Z',
            end_at: '2026-12-21T11:00:00.000Z'
          })
        ],
        total: 1,
        page: 1,
        pageSize: 20,
        server_now: '2026-12-21T10:04:50.000Z'
      })
      .mockResolvedValue({
        items: [
          makeMeeting({
            start_at: '2026-12-21T10:05:00.000Z',
            end_at: '2026-12-21T11:00:00.000Z',
            can_join: true
          })
        ],
        total: 1,
        page: 1,
        pageSize: 20,
        server_now: '2026-12-21T10:05:01.000Z'
      })

    const { unmount } = render(<MeetingsPage currentUserId="u-emp" userRole="user" />)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10)
    })

    const joinBtn = screen.getByRole('button', { name: /join/i }) as HTMLButtonElement
    expect(joinBtn.disabled).toBe(true)
    expect(screen.getByText(/Opens in 10s/i)).toBeTruthy()
    expect(document.body.textContent).not.toContain('meet.google.com')

    // Advance 11 seconds -> adjusted time reaches 10:05:01 -> Join enables!
    await act(async () => {
      await vi.advanceTimersByTimeAsync(11_000)
    })
    expect((screen.getByRole('button', { name: /join/i }) as HTMLButtonElement).disabled).toBe(false)

    // Click Join -> calls meetings.join; if server says not_open_yet, shows error & re-syncs
    mockJoin.mockResolvedValueOnce({
      opened: false,
      error: 'not_open_yet',
      opens_at: '2026-12-21T10:05:00.000Z',
      server_now: '2026-12-21T10:04:55.000Z'
    })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /join/i }))
    })
    expect(mockJoin).toHaveBeenCalledWith(MTG_1)
    expect(screen.getByText(/Meeting has not opened yet/i)).toBeTruthy()

    const clearIntervalSpy = vi.spyOn(globalThis, 'clearInterval')
    unmount()
    expect(clearIntervalSpy).toHaveBeenCalled()
  })

  it('MeetingsPage supports Upcoming/Past tabs, debounced search + reset, clear (x), and shared Pagination', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-21T10:00:00.000Z'))

    mockList
      .mockResolvedValueOnce({
        items: [makeMeeting({ id: MTG_1, title: 'Page 1 Meeting' })],
        total: 25,
        page: 1,
        pageSize: 20,
        server_now: '2026-12-21T10:00:00.000Z'
      })
      .mockResolvedValueOnce({
        items: [makeMeeting({ id: MTG_2, title: 'Page 2 Meeting' })],
        total: 25,
        page: 2,
        pageSize: 20,
        server_now: '2026-12-21T10:00:00.000Z'
      })
      .mockResolvedValueOnce({
        items: [],
        total: 0,
        page: 1,
        pageSize: 20,
        server_now: '2026-12-21T10:00:00.000Z'
      })
      .mockResolvedValueOnce({
        items: [],
        total: 0,
        page: 1,
        pageSize: 20,
        server_now: '2026-12-21T10:00:00.000Z'
      })
      .mockResolvedValueOnce({
        items: [],
        total: 0,
        page: 1,
        pageSize: 20,
        server_now: '2026-12-21T10:00:00.000Z'
      })

    render(<MeetingsPage currentUserId="u-emp" userRole="user" />)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10)
    })
    expect(screen.getByText('Page 1 Meeting')).toBeTruthy()
    expect(screen.getByText(/Page 1 of 2/i)).toBeTruthy()

    // Next page
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10)
    })
    expect(mockList).toHaveBeenLastCalledWith({
      tab: 'upcoming',
      page: 2,
      pageSize: 20
    })

    // Search resets page to 1 after debounce
    fireEvent.change(screen.getByLabelText('Search meetings'), { target: { value: 'missing' } })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(260)
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10)
    })
    expect(mockList).toHaveBeenLastCalledWith({
      tab: 'upcoming',
      page: 1,
      pageSize: 20,
      search: 'missing'
    })
    expect(screen.getByText('No results for "missing".')).toBeTruthy()

    // Clear (x)
    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(260)
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10)
    })
    expect(screen.getByText('No meetings found.')).toBeTruthy()
  })

  it('MeetingsAdminView omits Meet link input, validates role/time rules, creates without meet_url, and cancels with Escape dialog', async () => {
    vi.setSystemTime(new Date('2026-12-21T09:00:00.000Z'))
    render(
      <ToastProvider>
        <MeetingsAdminView authStatus={superAdminAuth} />
      </ToastProvider>
    )

    await waitFor(() => expect(screen.getByText('Weekly Standup')).toBeTruthy())
    expect(screen.getByText('Created by')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: /schedule meeting/i }))
    // super_admin does not see My team, and Meet link input is removed
    expect(screen.queryByRole('radio', { name: /my team/i })).toBeNull()
    expect(screen.queryByLabelText('Google Meet link')).toBeNull()

    fireEvent.change(screen.getByLabelText('Meeting title'), { target: { value: 'Sprint Demo' } })
    fireEvent.change(screen.getByLabelText('Meeting start time'), {
      target: { value: '2026-12-22T16:00' }
    })
    fireEvent.change(screen.getByLabelText('Meeting end time'), {
      target: { value: '2026-12-22T15:00' }
    })
    fireEvent.submit(screen.getByLabelText('Meeting title').closest('form')!)

    await waitFor(() => {
      expect(screen.getByText(/End time must be after start time/i)).toBeTruthy()
    })
    expect(mockCreate).not.toHaveBeenCalled()

    // Fix end time and submit
    fireEvent.change(screen.getByLabelText('Meeting end time'), {
      target: { value: '2026-12-22T17:00' }
    })
    fireEvent.submit(screen.getByLabelText('Meeting title').closest('form')!)

    await waitFor(() => {
      expect(mockCreate).toHaveBeenCalledWith(
        expect.objectContaining({
          title: 'Sprint Demo',
          audience_type: 'all'
        })
      )
      expect(mockCreate.mock.calls[0][0]).not.toHaveProperty('meet_url')
    })

    // Cancel dialog opens and closes on Escape, then confirms
    fireEvent.click(screen.getByRole('button', { name: /cancel weekly standup/i }))
    expect(screen.getByRole('dialog', { name: /confirm cancel meeting/i })).toBeTruthy()
    fireEvent.keyDown(window, { key: 'Escape' })
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: /confirm cancel meeting/i })).toBeNull()
    })
    fireEvent.click(screen.getByRole('button', { name: /cancel weekly standup/i }))
    fireEvent.click(screen.getByRole('button', { name: /confirm cancel/i }))
    await waitFor(() => {
      expect(mockCancel).toHaveBeenCalledWith(MTG_1)
    })
  })

  it('MeetingsAdminView shows Delete only for cancelled/ended meetings, confirms, and refreshes list', async () => {
    vi.setSystemTime(new Date('2026-12-21T10:00:00.000Z'))
    const endedMeeting = makeMeeting({
      id: MTG_2,
      title: 'Ended Retrospective',
      start_at: '2026-12-21T07:00:00.000Z',
      end_at: '2026-12-21T08:00:00.000Z'
    })
    const cancelledMeeting = makeMeeting({
      id: '33333333-3333-4333-8333-333333333333',
      title: 'Cancelled Sync',
      status: 'cancelled'
    })
    const upcomingMeeting = makeMeeting({
      id: MTG_1,
      title: 'Upcoming Standup',
      start_at: '2026-12-21T12:00:00.000Z',
      end_at: '2026-12-21T13:00:00.000Z'
    })

    mockList
      .mockResolvedValueOnce({
        items: [upcomingMeeting, endedMeeting, cancelledMeeting],
        total: 3,
        page: 1,
        pageSize: 20,
        server_now: '2026-12-21T10:00:00.000Z'
      })
      .mockResolvedValueOnce({
        items: [upcomingMeeting, cancelledMeeting],
        total: 2,
        page: 1,
        pageSize: 20,
        server_now: '2026-12-21T10:00:00.000Z'
      })

    render(
      <ToastProvider>
        <MeetingsAdminView authStatus={superAdminAuth} />
      </ToastProvider>
    )

    await waitFor(() => expect(screen.getByText('Ended Retrospective')).toBeTruthy())
    expect(screen.queryByRole('button', { name: /delete upcoming standup/i })).toBeNull()
    expect(screen.getByRole('button', { name: /delete ended retrospective/i })).toBeTruthy()
    expect(screen.getByRole('button', { name: /delete cancelled sync/i })).toBeTruthy()

    // Confirm delete
    fireEvent.click(screen.getByRole('button', { name: /delete ended retrospective/i }))
    expect(screen.getByRole('dialog', { name: /confirm delete meeting/i })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /confirm delete/i }))

    await waitFor(() => {
      expect(mockDelete).toHaveBeenCalledWith(MTG_2)
      expect(screen.queryByText('Ended Retrospective')).toBeNull()
    })
  })

  it('MeetingsAdminView supports auto/manual Meet link modes, keeps form on generation error, and defaults edit to Keep current link', async () => {
    vi.setSystemTime(new Date('2026-12-21T09:00:00.000Z'))
    mockCreate.mockRejectedValueOnce(
      new Error('Could not generate Google Meet link. Please try again.')
    )

    render(
      <ToastProvider>
        <MeetingsAdminView authStatus={superAdminAuth} />
      </ToastProvider>
    )

    await waitFor(() => expect(screen.getByText('Weekly Standup')).toBeTruthy())

    // 1. Open create form: Generate automatically is default, link input hidden
    fireEvent.click(screen.getByRole('button', { name: /schedule meeting/i }))
    expect(
      (screen.getByRole('radio', { name: /generate automatically/i }) as HTMLInputElement).checked
    ).toBe(true)
    expect(screen.queryByLabelText('Google Meet link')).toBeNull()

    fireEvent.change(screen.getByLabelText('Meeting title'), { target: { value: 'Fallback Sync' } })
    fireEvent.change(screen.getByLabelText('Meeting start time'), {
      target: { value: '2026-12-22T15:00' }
    })
    fireEvent.change(screen.getByLabelText('Meeting end time'), {
      target: { value: '2026-12-22T16:00' }
    })
    fireEvent.submit(screen.getByLabelText('Meeting title').closest('form')!)

    // Auto generation fails -> error shown, form data preserved
    await waitFor(() => {
      expect(screen.getByText(/Could not generate Google Meet link/i)).toBeTruthy()
    })
    expect((screen.getByLabelText('Meeting title') as HTMLInputElement).value).toBe('Fallback Sync')

    // 2. Switch to Enter manually -> input + host note appear; invalid URL rejected
    fireEvent.click(screen.getByRole('radio', { name: /enter manually/i }))
    expect(screen.getByLabelText('Google Meet link')).toBeTruthy()
    expect(
      screen.getByText(/Join Meet with the Gmail that created this link to be the host\./i)
    ).toBeTruthy()

    fireEvent.change(screen.getByLabelText('Google Meet link'), {
      target: { value: 'https://evil.com/abc-defg-hij' }
    })
    fireEvent.submit(screen.getByLabelText('Meeting title').closest('form')!)
    await waitFor(() => {
      expect(screen.getByText(/Meet URL must be https:\/\/meet\.google\.com\/xxx-xxxx-xxx/i)).toBeTruthy()
    })

    // Fix URL and resubmit -> creates with manual mode
    fireEvent.change(screen.getByLabelText('Google Meet link'), {
      target: { value: 'https://meet.google.com/xyz-abcd-efg' }
    })
    fireEvent.submit(screen.getByLabelText('Meeting title').closest('form')!)
    await waitFor(() => {
      expect(mockCreate).toHaveBeenLastCalledWith(
        expect.objectContaining({
          title: 'Fallback Sync',
          meet_link_mode: 'manual',
          meet_url: 'https://meet.google.com/xyz-abcd-efg'
        })
      )
    })

    // 3. Edit defaults to Keep current link and never exposes detail.meet_url
    fireEvent.click(screen.getByRole('button', { name: /edit weekly standup/i }))
    await waitFor(() => {
      expect(screen.getByRole('radio', { name: /keep current link/i })).toBeTruthy()
    })
    expect(
      (screen.getByRole('radio', { name: /keep current link/i }) as HTMLInputElement).checked
    ).toBe(true)
    expect(screen.getByRole('radio', { name: /generate a new one/i })).toBeTruthy()
    expect(screen.queryByLabelText('Google Meet link')).toBeNull()
    expect(document.body.textContent).not.toContain('https://meet.google.com/abc-defg-hij')
  })
})
