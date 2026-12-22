// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { NotificationBell } from '../src/renderer/src/pages/notifications/NotificationBell'
import { NotificationsPage } from '../src/renderer/src/pages/notifications/NotificationsPage'
import type {
  AuthStatus,
  NotificationItem,
  NotificationRendererEvent
} from '../src/preload/index'

const ID_1 = '11111111-1111-4111-8111-111111111111'
const ID_2 = '22222222-2222-4222-8222-222222222222'
const ID_3 = '33333333-3333-4333-8333-333333333333'
const USER_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'

function makeItem(overrides: Partial<NotificationItem> = {}): NotificationItem {
  return {
    id: ID_1,
    type: 'custom_message',
    title: 'Schedule update',
    message: 'Please check holiday dates.',
    link: 'holidays',
    sender_id: USER_A,
    sender_name: 'Alice Admin',
    read_at: null,
    created_at: new Date().toISOString(),
    ...overrides
  }
}

describe('Notifications UI components', () => {
  let eventListener: ((ev: NotificationRendererEvent) => void) | null = null
  const mockList = vi.fn()
  const mockUnreadCount = vi.fn()
  const mockMarkRead = vi.fn()
  const mockMarkAllRead = vi.fn()
  const mockSendPreview = vi.fn()
  const mockSend = vi.fn()
  const mockRecipients = vi.fn()
  const mockOnAuthChanged = vi.fn()

  beforeEach(() => {
    vi.clearAllMocks()
    eventListener = null
    Object.defineProperty(window.navigator, 'onLine', {
      configurable: true,
      value: true
    })

    mockUnreadCount.mockResolvedValue({ unread_count: 3 })
    mockList.mockResolvedValue({
      items: [makeItem()],
      next_cursor: null
    })
    mockMarkRead.mockResolvedValue({ read: true })
    mockMarkAllRead.mockResolvedValue({ marked_count: 1 })
    mockSendPreview.mockImplementation(async (input: { audience: string }) =>
      input.audience === 'my_team' ? { recipient_count: 0 } : { recipient_count: 27 }
    )
    mockSend.mockResolvedValue({ sent_count: 27 })
    mockRecipients.mockResolvedValue({
      items: [{ id: USER_A, name: 'Bob Worker', role: 'user' }],
      next_cursor: null,
      my_team_count: 0
    })
    mockOnAuthChanged.mockReturnValue(() => {})

    Object.defineProperty(window, 'api', {
      configurable: true,
      value: {
        auth: {
          onChanged: mockOnAuthChanged
        },
        notifications: {
          list: mockList,
          unreadCount: mockUnreadCount,
          markRead: mockMarkRead,
          markAllRead: mockMarkAllRead,
          sendPreview: mockSendPreview,
          send: mockSend,
          recipients: mockRecipients,
          onEvent: (cb: (ev: NotificationRendererEvent) => void) => {
            eventListener = cb
            return () => {
              eventListener = null
            }
          }
        }
      }
    })
  })

  afterEach(() => {
    vi.useRealTimers()
    cleanup()
  })

  const adminAuth: AuthStatus = {
    authenticated: true,
    encryptionAvailable: true,
    user: { id: 'admin-1', name: 'Admin One', email: 'admin@test.com', role: 'admin' }
  }

  const superAdminAuth: AuthStatus = {
    authenticated: true,
    encryptionAvailable: true,
    user: { id: 'sa-1', name: 'Super Admin', email: 'sa@test.com', role: 'super_admin' }
  }

  it('NotificationBell displays badge capped at 99+, loads dropdown with Sent by, marks read and navigates', async () => {
    mockUnreadCount.mockResolvedValue({ unread_count: 120 })
    const onSelectTab = vi.fn()

    const { rerender } = render(
      <NotificationBell authStatus={adminAuth} onSelectTab={onSelectTab} />
    )

    await waitFor(() => {
      expect(screen.getByText('99+')).toBeTruthy()
    })

    fireEvent.click(screen.getByRole('button', { name: /notifications/i }))

    await waitFor(() => {
      expect(screen.getByText('Schedule update')).toBeTruthy()
      expect(screen.getByText('Sent by Alice Admin')).toBeTruthy()
    })

    fireEvent.click(screen.getByText('Schedule update'))
    await waitFor(() => {
      expect(mockMarkRead).toHaveBeenCalledWith(ID_1)
      expect(onSelectTab).toHaveBeenCalledWith('holidays')
    })

    // Logout clears state and hides bell
    rerender(
      <NotificationBell
        authStatus={{ authenticated: false, encryptionAvailable: true, user: null }}
        onSelectTab={onSelectTab}
      />
    )
    expect(screen.queryByRole('button', { name: /notifications/i })).toBeNull()
  })

  it('NotificationBell dedupes socket notification:new with polled list by id and marks all read', async () => {
    mockUnreadCount.mockResolvedValue({ unread_count: 1 })
    const onSelectTab = vi.fn()

    render(<NotificationBell authStatus={adminAuth} onSelectTab={onSelectTab} />)

    await waitFor(() => {
      expect(eventListener).not.toBeNull()
    })

    // Open dropdown so items are loaded
    fireEvent.click(screen.getByRole('button', { name: /notifications/i }))
    await waitFor(() => {
      expect(screen.getAllByText('Schedule update')).toHaveLength(1)
    })

    // Receive duplicate ID_1 via socket
    act(() => {
      eventListener!({
        type: 'notification:new',
        payload: { ...makeItem({ id: ID_1 }), unread_count: 2 }
      })
    })
    expect(screen.getAllByText('Schedule update')).toHaveLength(1)

    // Mark all read
    fireEvent.click(screen.getByRole('button', { name: /mark all read/i }))
    await waitFor(() => {
      expect(mockMarkAllRead).toHaveBeenCalledTimes(1)
    })
  })

  it('NotificationBell polls every 60s when disconnected and backs off to 5m when connected', async () => {
    vi.useFakeTimers()
    mockUnreadCount.mockResolvedValue({ unread_count: 0 })

    render(<NotificationBell authStatus={adminAuth} onSelectTab={vi.fn()} />)

    // Flush initial 0ms timeout
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10)
    })
    expect(mockUnreadCount).toHaveBeenCalledTimes(1)

    // Disconnected: 60s triggers another poll
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000)
    })
    expect(mockUnreadCount).toHaveBeenCalledTimes(2)

    // Socket connects -> switches to 5m interval
    act(() => {
      eventListener!({ type: 'socket_status', payload: { connected: true } })
    })

    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000)
    })
    // Still 2 (did not poll at 60s while connected)
    expect(mockUnreadCount).toHaveBeenCalledTimes(2)

    await act(async () => {
      await vi.advanceTimersByTimeAsync(240_000)
    })
    expect(mockUnreadCount).toHaveBeenCalledTimes(3)
  })

  it('NotificationsPage supports unread filter, keyset Load more, My team (0) disabled for admin, hidden for super_admin, and preview confirmation', async () => {
    mockList
      .mockResolvedValueOnce({
        items: [makeItem({ id: ID_1, title: 'First Item' })],
        next_cursor: { created_at: '2026-12-17T09:00:00Z', id: ID_1 }
      })
      .mockResolvedValueOnce({
        items: [makeItem({ id: ID_2, title: 'Second Item' })],
        next_cursor: null
      })
      .mockResolvedValueOnce({
        items: [makeItem({ id: ID_3, title: 'Unread Only Item' })],
        next_cursor: null
      })

    const { rerender } = render(
      <NotificationsPage
        authStatus={adminAuth}
        currentUserId="admin-1"
        onSelectTab={vi.fn()}
      />
    )

    await waitFor(() => {
      expect(screen.getByText('First Item')).toBeTruthy()
    })

    // Admin sees My team (0) disabled once recipients count loads
    await waitFor(() => {
      const myTeamOption = screen.getByRole('option', {
        name: 'My team (0)'
      }) as HTMLOptionElement
      expect(myTeamOption.disabled).toBe(true)
    })

    // Load more
    fireEvent.click(screen.getByRole('button', { name: /load more/i }))
    await waitFor(() => {
      expect(screen.getByText('Second Item')).toBeTruthy()
    })
    expect(mockList).toHaveBeenLastCalledWith({
      limit: 20,
      cursor: { created_at: '2026-12-17T09:00:00Z', id: ID_1 },
      unread_only: false
    })

    // Unread-only toggle
    fireEvent.click(screen.getByLabelText(/unread only/i))
    await waitFor(() => {
      expect(screen.getByText('Unread Only Item')).toBeTruthy()
    })

    // Send form preview confirmation ("This will notify 27 people.")
    fireEvent.change(screen.getByPlaceholderText(/Title/i), {
      target: { value: 'Holiday Notice' }
    })
    fireEvent.change(screen.getByLabelText('Notification message'), {
      target: { value: 'Office closed Friday.' }
    })
    fireEvent.click(screen.getByRole('button', { name: /send notification/i }))

    await waitFor(() => {
      expect(screen.getByText(/This will notify 27 people\./i)).toBeTruthy()
    })
    fireEvent.click(screen.getByRole('button', { name: /^Confirm$/i }))
    await waitFor(() => {
      expect(mockSend).toHaveBeenCalledWith({
        title: 'Holiday Notice',
        message: 'Office closed Friday.',
        link: null,
        audience: 'all'
      })
    })

    // Selected users picker adds & removes chip
    fireEvent.change(screen.getByLabelText('Notification audience'), {
      target: { value: 'users' }
    })
    await waitFor(() => {
      expect(screen.getByText('Bob Worker')).toBeTruthy()
    })
    fireEvent.click(screen.getByText('Bob Worker'))
    expect(screen.getByRole('button', { name: /remove bob worker/i })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /remove bob worker/i }))
    expect(screen.queryByRole('button', { name: /remove bob worker/i })).toBeNull()

    // Super admin does NOT see My team option
    rerender(
      <NotificationsPage
        authStatus={superAdminAuth}
        currentUserId="sa-1"
        onSelectTab={vi.fn()}
      />
    )
    expect(screen.queryByRole('option', { name: /my team/i })).toBeNull()
  })

  it('renders Meeting and Announcement badges, hides badge for General and unknown types, and sends selected type', async () => {
    mockList.mockResolvedValue({
      items: [
        makeItem({ id: ID_1, title: 'Standup', type: 'meeting' }),
        makeItem({ id: ID_2, title: 'Policy', type: 'announcement' }),
        makeItem({ id: ID_3, title: 'Ping', type: 'custom_message' }),
        makeItem({
          id: '44444444-4444-4444-8444-444444444444',
          title: 'Future Item',
          type: 'future_unknown_type'
        })
      ],
      next_cursor: null
    })

    // Bell dropdown badges
    const bell = render(<NotificationBell authStatus={adminAuth} onSelectTab={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: /notifications/i }))
    await waitFor(() => expect(screen.getByText('Standup')).toBeTruthy())
    expect(screen.getByText('Meeting')).toBeTruthy()
    expect(screen.getByText('Announcement')).toBeTruthy()
    expect(screen.getByText('Ping')).toBeTruthy()
    expect(screen.getByText('Future Item')).toBeTruthy()
    expect(screen.queryByText('General')).toBeNull()
    bell.unmount()

    // NotificationsPage badges + Type selector defaults to general and sends meeting
    render(
      <NotificationsPage authStatus={adminAuth} currentUserId="admin-1" onSelectTab={vi.fn()} />
    )
    await waitFor(() => expect(screen.getByText('Standup')).toBeTruthy())
    const typeSelect = screen.getByLabelText('Notification type') as HTMLSelectElement
    expect(typeSelect.value).toBe('general')

    fireEvent.change(typeSelect, { target: { value: 'meeting' } })
    fireEvent.change(screen.getByPlaceholderText(/Title/i), { target: { value: 'Sync' } })
    fireEvent.change(screen.getByLabelText('Notification message'), {
      target: { value: 'Join at 3pm.' }
    })
    fireEvent.click(screen.getByRole('button', { name: /send notification/i }))
    await waitFor(() => expect(screen.getByText(/This will notify 27 people\./i)).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: /^Confirm$/i }))
    await waitFor(() => {
      expect(mockSend).toHaveBeenCalledWith({
        title: 'Sync',
        message: 'Join at 3pm.',
        link: null,
        audience: 'all',
        type: 'meeting'
      })
    })
  })

  it('shows "Sent by you" label when item.sender_id matches current user and has no Sent tab', async () => {
    mockList.mockResolvedValue({
      items: [
        makeItem({
          id: ID_1,
          title: 'My Broadcast',
          sender_id: 'admin-1',
          sender_name: 'Admin One',
          read_at: new Date().toISOString()
        }),
        makeItem({
          id: ID_2,
          title: 'Other Broadcast',
          sender_id: USER_A,
          sender_name: 'Alice Admin',
          read_at: null
        })
      ],
      next_cursor: null
    })

    const bell = render(<NotificationBell authStatus={adminAuth} onSelectTab={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: /notifications/i }))
    await waitFor(() => expect(screen.getByText('My Broadcast')).toBeTruthy())
    expect(screen.getByText('Sent by you')).toBeTruthy()
    expect(screen.getByText('Sent by Alice Admin')).toBeTruthy()
    bell.unmount()

    render(
      <NotificationsPage authStatus={adminAuth} currentUserId="admin-1" onSelectTab={vi.fn()} />
    )
    await waitFor(() => expect(screen.getByText('My Broadcast')).toBeTruthy())
    expect(screen.queryByRole('button', { name: 'Sent' })).toBeNull()
    expect(screen.getByText('Sent by you')).toBeTruthy()
    expect(screen.getByText('Sent by Alice Admin')).toBeTruthy()
  })

  it('NotificationsPage debounces search, combines with unread filter, clears with (x), and distinguishes search empty state', async () => {
    vi.useFakeTimers()
    mockList
      .mockResolvedValueOnce({ items: [makeItem({ id: ID_1, title: 'Policy' })], next_cursor: null })
      .mockResolvedValueOnce({ items: [], next_cursor: null })
      .mockResolvedValueOnce({ items: [], next_cursor: null })

    render(
      <NotificationsPage authStatus={adminAuth} currentUserId="admin-1" onSelectTab={vi.fn()} />
    )
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10)
    })
    expect(mockList).toHaveBeenCalledTimes(1)

    fireEvent.change(screen.getByLabelText('Search notifications'), {
      target: { value: 'missingterm' }
    })
    // Debounce: not called immediately
    expect(mockList).toHaveBeenCalledTimes(1)

    await act(async () => {
      await vi.advanceTimersByTimeAsync(260)
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10)
    })
    expect(mockList).toHaveBeenLastCalledWith({
      limit: 20,
      unread_only: false,
      search: 'missingterm'
    })
    expect(screen.getByText('No results for "missingterm".')).toBeTruthy()

    // Clear (x) button resets search and shows normal empty state
    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(260)
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10)
    })
    expect(mockList).toHaveBeenLastCalledWith({
      limit: 20,
      unread_only: false
    })
    expect(screen.getByText('No notifications found.')).toBeTruthy()
  })
})
