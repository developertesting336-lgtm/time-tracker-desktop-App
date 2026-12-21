// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { ToastProvider } from '../src/renderer/src/components/ui/Toast'
import { toLocalDateTimeInputValue } from '../src/renderer/src/pages/announcements/announcementUtils'
import { AnnouncementsPage } from '../src/renderer/src/pages/announcements/AnnouncementsPage'
import { AnnouncementsDashboardCard } from '../src/renderer/src/pages/announcements/AnnouncementsDashboardCard'
import { AnnouncementsAdminView } from '../src/renderer/src/pages/announcements/AnnouncementsAdminView'
import { NotificationBell } from '../src/renderer/src/pages/notifications/NotificationBell'
import type {
  AuthStatus,
  ManageAnnouncementItem,
  VisibleAnnouncementListItem
} from '../src/preload/index'

const ANN_1 = '11111111-1111-4111-8111-111111111111'
const ANN_2 = '22222222-2222-4222-8222-222222222222'
const USER_1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'

function makeVisible(
  overrides: Partial<VisibleAnnouncementListItem> = {}
): VisibleAnnouncementListItem {
  return {
    id: ANN_1,
    title: 'Office Policy Update',
    body: 'Line 1\nLine 2',
    category: 'policy',
    is_pinned: true,
    is_important: true,
    audience_type: 'everyone',
    publish_at: '2026-12-18T08:00:00.000Z',
    created_by: USER_1,
    creator_name: 'Super Admin',
    is_read: false,
    ...overrides
  }
}

function makeManaged(overrides: Partial<ManageAnnouncementItem> = {}): ManageAnnouncementItem {
  return {
    id: ANN_1,
    title: 'Managed Announcement',
    category: 'general',
    is_pinned: false,
    is_important: true,
    audience_type: 'everyone',
    audience_label: 'Everyone',
    audience_size: 10,
    read_count: 4,
    status: 'published',
    publish_at: '2026-12-18T08:00:00.000Z',
    created_by: USER_1,
    creator_name: 'Admin One',
    creator_role: 'admin',
    created_at: '2026-12-18T08:00:00.000Z',
    updated_at: '2026-12-18T08:00:00.000Z',
    ...overrides
  }
}

describe('Announcements UI components', () => {
  let onChangedListener: (() => void) | null = null
  const mockList = vi.fn()
  const mockGet = vi.fn()
  const mockDashboard = vi.fn()
  const mockMarkRead = vi.fn()
  const mockMarkAllRead = vi.fn()
  const mockManageList = vi.fn()
  const mockManageGet = vi.fn()
  const mockPreview = vi.fn()
  const mockCreate = vi.fn()
  const mockUpdate = vi.fn()
  const mockDelete = vi.fn()
  const mockRecipients = vi.fn()
  const mockNotifList = vi.fn()
  const mockNotifUnread = vi.fn()
  const mockNotifMarkRead = vi.fn()

  beforeEach(() => {
    vi.clearAllMocks()
    onChangedListener = null
    Object.defineProperty(window.navigator, 'onLine', {
      configurable: true,
      value: true
    })

    mockList.mockResolvedValue({ items: [makeVisible()], total: 1, page: 1, pageSize: 20 })
    mockGet.mockResolvedValue({ announcement: makeVisible() })
    mockDashboard.mockResolvedValue({
      pinned: [makeVisible({ id: ANN_1, title: 'Pinned Dashboard Item' })],
      unread: []
    })
    mockMarkRead.mockResolvedValue({ read: true })
    mockMarkAllRead.mockResolvedValue({ marked_count: 1 })
    mockManageList.mockResolvedValue({ items: [makeManaged()], total: 1, page: 1, pageSize: 20 })
    mockManageGet.mockResolvedValue({
      announcement: { ...makeManaged(), body: 'Existing body', selected_user_ids: [] }
    })
    mockPreview.mockResolvedValue({ audience_size: 12 })
    mockCreate.mockResolvedValue({
      announcement: { ...makeManaged(), body: 'Body', selected_user_ids: [] }
    })
    mockUpdate.mockResolvedValue({
      announcement: { ...makeManaged(), body: 'Body', selected_user_ids: [] }
    })
    mockDelete.mockResolvedValue({ deleted: true })
    mockRecipients.mockResolvedValue({
      items: [{ id: USER_1, name: 'Bob Worker', role: 'user' }],
      next_cursor: null
    })
    mockNotifList.mockResolvedValue({
      items: [
        {
          id: 'notif-1',
          user_id: 'u-1',
          type: 'announcement_published',
          title: 'Policy Update',
          message: 'Policy',
          link: 'announcements',
          sender_id: null,
          sender_name: null,
          created_at: new Date().toISOString(),
          read_at: null
        }
      ],
      next_cursor: null
    })
    mockNotifUnread.mockResolvedValue({ unread_count: 1 })
    mockNotifMarkRead.mockResolvedValue({ read: true })

    Object.defineProperty(window, 'api', {
      configurable: true,
      value: {
        announcements: {
          list: mockList,
          get: mockGet,
          unreadCount: vi.fn().mockResolvedValue({ unread_count: 1 }),
          dashboard: mockDashboard,
          markRead: mockMarkRead,
          markAllRead: mockMarkAllRead,
          manageList: mockManageList,
          manageGet: mockManageGet,
          preview: mockPreview,
          create: mockCreate,
          update: mockUpdate,
          delete: mockDelete,
          onChanged: (cb: () => void) => {
            onChangedListener = cb
            return () => {
              onChangedListener = null
            }
          }
        },
        notifications: {
          list: mockNotifList,
          unreadCount: mockNotifUnread,
          markRead: mockNotifMarkRead,
          markAllRead: vi.fn(),
          recipients: mockRecipients,
          onEvent: () => () => {}
        }
      }
    })
  })

  afterEach(() => {
    vi.useRealTimers()
    cleanup()
  })

  it('AnnouncementsPage supports list, category filter, unread toggle, detail markRead, back preserving filter, mark all, pagination, empty & error retry', async () => {
    mockList
      .mockRejectedValueOnce(new Error('Network down'))
      .mockResolvedValueOnce({
        items: [makeVisible({ id: ANN_1, title: 'Page 1 Item' })],
        total: 25,
        page: 1,
        pageSize: 20
      })
      .mockResolvedValueOnce({
        items: [makeVisible({ id: ANN_2, title: 'Page 2 Item', is_pinned: false })],
        total: 25,
        page: 2,
        pageSize: 20
      })
      .mockResolvedValueOnce({
        items: [],
        total: 0,
        page: 1,
        pageSize: 20
      })

    const onUnreadCountChanged = vi.fn()
    render(
      <AnnouncementsPage currentUserId="u-1" onUnreadCountChanged={onUnreadCountChanged} />
    )

    // Error + Retry
    await waitFor(() => expect(screen.getByText('Network down')).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))

    await waitFor(() => expect(screen.getByText('Page 1 Item')).toBeTruthy())

    // Pagination Next -> Page 2
    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    await waitFor(() => expect(screen.getByText('Page 2 Item')).toBeTruthy())

    // Click opens detail and calls markRead once
    fireEvent.click(screen.getByText('Page 2 Item'))
    await waitFor(() => expect(mockMarkRead).toHaveBeenCalledWith(ANN_2))
    expect(onUnreadCountChanged).toHaveBeenCalledTimes(1)

    // Back preserves page 2
    fireEvent.click(screen.getByRole('button', { name: /back to announcements/i }))
    await waitFor(() => expect(screen.getByText('Page 2 Item')).toBeTruthy())

    // Filter category -> resets to page 1 and shows empty state
    fireEvent.click(screen.getByRole('button', { name: 'HR' }))
    await waitFor(() => expect(screen.getByText(/No announcements in this category/i)).toBeTruthy())

    // Mark all read
    fireEvent.click(screen.getByRole('button', { name: /mark all as read/i }))
    await waitFor(() => expect(mockMarkAllRead).toHaveBeenCalledTimes(1))
  })

  it('AnnouncementsPage shows neutral "This announcement is no longer available." when deep-linked announcement returns 404', async () => {
    mockGet.mockRejectedValueOnce(new Error('Announcement not found'))
    render(
      <AnnouncementsPage currentUserId="u-1" initialAnnouncementId={ANN_1} />
    )
    await waitFor(() =>
      expect(screen.getByText('This announcement is no longer available.')).toBeTruthy()
    )
  })

  it('AnnouncementsDashboardCard renders pinned/unread items with View all and hides cleanly when empty', async () => {
    const onOpen = vi.fn()
    const { unmount } = render(
      <AnnouncementsDashboardCard onOpenAnnouncements={onOpen} />
    )
    await waitFor(() => expect(screen.getByText('Pinned Dashboard Item')).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: 'View all' }))
    expect(onOpen).toHaveBeenCalledTimes(1)
    unmount()

    mockDashboard.mockResolvedValueOnce({ pinned: [], unread: [] })
    const emptyRender = render(<AnnouncementsDashboardCard onOpenAnnouncements={onOpen} />)
    await waitFor(() => {
      expect(mockDashboard).toHaveBeenCalledTimes(2)
    })
    expect(emptyRender.container.querySelector('.lucide-megaphone')).toBeNull()
  })

  it('AnnouncementsAdminView enforces validation, role audience rules, Mine/All & Created by only for super_admin, confirm dialog & double-submit guard', async () => {
    const adminAuth: AuthStatus = {
      authenticated: true,
      encryptionAvailable: true,
      user: { id: 'admin-1', name: 'Admin One', email: 'a@test.com', role: 'admin' }
    }
    const saAuth: AuthStatus = {
      authenticated: true,
      encryptionAvailable: true,
      user: { id: 'sa-1', name: 'Super Admin', email: 'sa@test.com', role: 'super_admin' }
    }

    const adminRender = render(
      <ToastProvider>
        <AnnouncementsAdminView authStatus={adminAuth} />
      </ToastProvider>
    )
    await waitFor(() => expect(screen.getByText('Managed Announcement')).toBeTruthy())
    // Admin does NOT see Mine/All toggle or Created by column
    expect(screen.queryByRole('button', { name: 'Mine' })).toBeNull()
    expect(screen.queryByText('Created by')).toBeNull()

    // Open form: admin sees My team radio
    fireEvent.click(screen.getByRole('button', { name: /new announcement/i }))
    expect(screen.getByLabelText('My team')).toBeTruthy()

    // Empty title validation
    fireEvent.click(screen.getByRole('button', { name: /create announcement/i }))
    expect(screen.getByText('Title is required.')).toBeTruthy()

    // Past schedule blocked
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Valid Title' } })
    fireEvent.change(screen.getByLabelText('Body'), { target: { value: 'Valid Body' } })
    fireEvent.click(screen.getByLabelText('Schedule'))
    fireEvent.change(screen.getByLabelText('Scheduled publish date and time'), {
      target: { value: '2020-01-01T10:00' }
    })
    fireEvent.click(screen.getByRole('button', { name: /create announcement/i }))
    expect(screen.getByText(/cannot be in the past/i)).toBeTruthy()

    // Selected requires >= 1 user
    fireEvent.click(screen.getByLabelText('Publish now'))
    fireEvent.click(screen.getByLabelText('Selected users'))
    fireEvent.click(screen.getByRole('button', { name: /create announcement/i }))
    expect(screen.getByText(/Select at least one recipient user/i)).toBeTruthy()

    // Important + Everyone -> confirm dialog with "This will notify 12 people." & double-submit disabled
    fireEvent.click(screen.getByLabelText('Everyone'))
    fireEvent.click(screen.getByLabelText(/Important/i))
    fireEvent.click(screen.getByRole('button', { name: /create announcement/i }))
    await waitFor(() =>
      expect(screen.getByText('This will notify 12 people.')).toBeTruthy()
    )

    let resolveCreate: (() => void) | null = null
    mockCreate.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveCreate = () =>
            resolve({ announcement: { ...makeManaged(), body: 'Valid Body', selected_user_ids: [] } })
        })
    )
    const confirmBtn = screen.getByRole('button', { name: 'Confirm' }) as HTMLButtonElement
    fireEvent.click(confirmBtn)
    expect(confirmBtn.disabled).toBe(true)
    resolveCreate!()
    await waitFor(() => expect(mockCreate).toHaveBeenCalledTimes(1))
    adminRender.unmount()

    // Super admin sees Mine/All toggle, Created by column, and NO My team radio
    render(
      <ToastProvider>
        <AnnouncementsAdminView authStatus={saAuth} />
      </ToastProvider>
    )
    await waitFor(() => expect(screen.getByText('Created by')).toBeTruthy())
    expect(screen.getByRole('button', { name: 'Mine' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'All' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /new announcement/i }))
    expect(screen.queryByLabelText('My team')).toBeNull()
  })

  it('clicking an announcement_published notification navigates to the announcements tab', async () => {
    const onSelectTab = vi.fn()
    render(
      <NotificationBell
        authStatus={{
          authenticated: true,
          encryptionAvailable: true,
          user: { id: 'u-1', name: 'Employee', email: 'e@test.com', role: 'user' }
        }}
        onSelectTab={onSelectTab}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: /notifications/i }))
    await waitFor(() => expect(screen.getByText('Policy Update')).toBeTruthy())
    fireEvent.click(screen.getByText('Policy Update'))
    await waitFor(() => expect(onSelectTab).toHaveBeenCalledWith('announcements'))
  })

  it('AnnouncementsPage refetches on announcements:changed, window focus, and 60s interval, and clears timers on unmount', async () => {
    vi.useFakeTimers()
    const { unmount } = render(<AnnouncementsPage currentUserId="u-1" />)

    // Initial 0ms timeout
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10)
    })
    expect(mockList).toHaveBeenCalledTimes(1)

    // Socket / Main announcements:changed event
    act(() => {
      onChangedListener?.()
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10)
    })
    expect(mockList).toHaveBeenCalledTimes(2)

    // Window focus event
    act(() => {
      window.dispatchEvent(new Event('focus'))
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10)
    })
    expect(mockList).toHaveBeenCalledTimes(3)

    // 60s polling interval
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000)
    })
    expect(mockList).toHaveBeenCalledTimes(4)

    // Unmount clears interval and unsubscribes onChanged
    unmount()
    expect(onChangedListener).toBeNull()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(120_000)
    })
    expect(mockList).toHaveBeenCalledTimes(4)
  })

  it('AnnouncementsAdminView closes save confirm and delete confirm dialogs on Escape', async () => {
    const adminAuth: AuthStatus = {
      authenticated: true,
      encryptionAvailable: true,
      user: { id: 'admin-1', name: 'Admin One', email: 'a@test.com', role: 'admin' }
    }
    render(
      <ToastProvider>
        <AnnouncementsAdminView authStatus={adminAuth} />
      </ToastProvider>
    )
    await waitFor(() => expect(screen.getByText('Managed Announcement')).toBeTruthy())

    // Delete confirm dialog closes on Escape
    fireEvent.click(screen.getByRole('button', { name: /delete managed announcement/i }))
    expect(screen.getByRole('dialog', { name: 'Confirm announcement delete' })).toBeTruthy()
    fireEvent.keyDown(window, { key: 'Escape' })
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Confirm announcement delete' })).toBeNull()
    )

    // Save confirm dialog closes on Escape
    fireEvent.click(screen.getByRole('button', { name: /new announcement/i }))
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Escape Test' } })
    fireEvent.change(screen.getByLabelText('Body'), { target: { value: 'Escape Body' } })
    fireEvent.click(screen.getByRole('button', { name: /create announcement/i }))
    await waitFor(() =>
      expect(screen.getByRole('dialog', { name: 'Confirm announcement save' })).toBeTruthy()
    )
    fireEvent.keyDown(window, { key: 'Escape' })
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Confirm announcement save' })).toBeNull()
    )
  })

  it('converts datetime-local value to ISO UTC correctly in Asia/Kolkata (+05:30)', () => {
    const localInput = '2026-12-25T10:30'
    const iso = new Date(localInput).toISOString()
    expect(iso).toBe('2026-12-25T05:00:00.000Z')
    expect(toLocalDateTimeInputValue(iso)).toBe(localInput)
  })
})
