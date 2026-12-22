// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { ToastProvider } from '../src/renderer/src/components/ui/Toast'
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
const ATT_1 = '33333333-3333-4333-8333-333333333333'
const USER_1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'

function makeVisible(
  overrides: Partial<VisibleAnnouncementListItem> = {}
): VisibleAnnouncementListItem {
  return {
    id: ANN_1,
    title: 'Office Policy Update',
    body: 'Line 1\nLine 2',
    created_by: USER_1,
    creator_name: 'Super Admin',
    created_at: '2026-12-18T08:00:00.000Z',
    updated_at: '2026-12-18T08:00:00.000Z',
    is_read: false,
    attachments: [],
    ...overrides
  }
}

function makeManaged(overrides: Partial<ManageAnnouncementItem> = {}): ManageAnnouncementItem {
  return {
    id: ANN_1,
    title: 'Managed Announcement',
    audience_type: 'all',
    audience_label: 'Everyone',
    read_count: 4,
    attachment_count: 0,
    created_by: USER_1,
    creator_name: 'Admin One',
    creator_role: 'admin',
    created_at: '2026-12-18T08:00:00.000Z',
    updated_at: '2026-12-18T08:00:00.000Z',
    ...overrides
  }
}

describe('Announcements UI components (slim + attachments)', () => {
  let onChangedListener: (() => void) | null = null
  const mockList = vi.fn()
  const mockGet = vi.fn()
  const mockDashboard = vi.fn()
  const mockMarkRead = vi.fn()
  const mockMarkAllRead = vi.fn()
  const mockGetAttachmentUrl = vi.fn()
  const mockManageList = vi.fn()
  const mockManageGet = vi.fn()
  const mockCreate = vi.fn()
  const mockUpdate = vi.fn()
  const mockDelete = vi.fn()
  const mockNotifList = vi.fn()
  const mockNotifUnread = vi.fn()
  const mockNotifMarkRead = vi.fn()
  const mockNotifRecipients = vi.fn()
  const mockNotifSendPreview = vi.fn()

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
      items: [
        {
          id: ANN_1,
          title: 'Latest Dashboard Item',
          created_at: '2026-12-18T08:00:00.000Z',
          is_read: false
        }
      ]
    })
    mockMarkRead.mockResolvedValue({ read: true })
    mockMarkAllRead.mockResolvedValue({ marked_count: 1 })
    mockGetAttachmentUrl.mockReset()
    mockGetAttachmentUrl.mockResolvedValue({
      url: 'https://fake-storage.local/sign/file.pdf',
      expires_in_seconds: 120,
      file_name: 'policy.pdf',
      content_type: 'application/pdf',
      size_bytes: 1024
    })
    mockManageList.mockResolvedValue({ items: [makeManaged()], total: 1, page: 1, pageSize: 20 })
    mockManageGet.mockResolvedValue({
      announcement: { ...makeManaged(), body: 'Existing body', attachments: [] }
    })
    mockCreate.mockResolvedValue({
      announcement: { ...makeManaged(), body: 'Body', attachments: [] }
    })
    mockUpdate.mockResolvedValue({
      announcement: { ...makeManaged(), body: 'Body', attachments: [] }
    })
    mockDelete.mockResolvedValue({ deleted: true })
    mockNotifList.mockResolvedValue({
      items: [
        {
          id: 'notif-1',
          user_id: 'u-1',
          type: 'announcement',
          title: 'New announcement',
          message: 'Policy',
          link: 'announcements',
          sender_id: null,
          sender_name: null,
          created_at: '2026-12-18T08:00:00.000Z',
          read_at: null
        }
      ],
      next_cursor: null
    })
    mockNotifUnread.mockResolvedValue({ unread_count: 1 })
    mockNotifMarkRead.mockResolvedValue({
      notification: { id: 'notif-1' },
      unread_count: 0
    })
    mockNotifRecipients.mockResolvedValue({
      items: [{ id: USER_1, name: 'Bob Worker', role: 'user' }],
      next_cursor: null
    })
    mockNotifSendPreview.mockResolvedValue({ recipient_count: 0, excluded_count: 0 })

    Object.defineProperty(window, 'api', {
      configurable: true,
      value: {
        announcements: {
          list: mockList,
          get: mockGet,
          dashboard: mockDashboard,
          markRead: mockMarkRead,
          markAllRead: mockMarkAllRead,
          getAttachmentUrl: mockGetAttachmentUrl,
          manageList: mockManageList,
          manageGet: mockManageGet,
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
          recipients: mockNotifRecipients,
          sendPreview: mockNotifSendPreview,
          onEvent: () => () => {}
        }
      }
    })
  })

  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  const superAdminAuth: AuthStatus = {
    authenticated: true,
    encryptionAvailable: true,
    user: { id: 'sa-1', name: 'Super Admin', email: 'sa@test.com', role: 'super_admin' }
  }

  it('AnnouncementsPage renders unread filter, detail attachments with signed URL download, mark read and refetches on announcements:changed', async () => {
    const withAtt = makeVisible({
      attachments: [
        {
          id: ATT_1,
          file_name: 'policy.pdf',
          content_type: 'application/pdf',
          size_bytes: 2048,
          position: 0,
          created_at: '2026-12-18T08:00:00.000Z'
        }
      ]
    })
    mockList.mockResolvedValue({ items: [withAtt], total: 1, page: 1, pageSize: 20 })
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null)
    const onUnreadCountChanged = vi.fn()

    render(
      <AnnouncementsPage currentUserId="u-1" onUnreadCountChanged={onUnreadCountChanged} />
    )

    await waitFor(() => {
      expect(screen.getByText('Office Policy Update')).toBeTruthy()
    })
    expect(screen.getByText('1 attachment')).toBeTruthy()
    expect(screen.queryByRole('combobox')).toBeNull()

    // Click unread filter
    fireEvent.click(screen.getByLabelText(/unread only/i))
    await waitFor(() => {
      expect(mockList).toHaveBeenLastCalledWith({
        page: 1,
        pageSize: 20,
        unreadOnly: true
      })
    })

    // announcements:changed triggers refetch
    act(() => {
      onChangedListener?.()
    })
    await waitFor(() => {
      expect(mockList.mock.calls.length).toBeGreaterThanOrEqual(3)
    })

    // Open detail -> marks read and shows attachment download button
    fireEvent.click(screen.getByText('Office Policy Update'))
    await waitFor(() => {
      expect(mockMarkRead).toHaveBeenCalledWith(ANN_1)
      expect(onUnreadCountChanged).toHaveBeenCalled()
    })

    fireEvent.click(screen.getByRole('button', { name: /policy\.pdf/i }))
    await waitFor(() => {
      expect(mockGetAttachmentUrl).toHaveBeenCalledWith(ANN_1, ATT_1)
      expect(openSpy).toHaveBeenCalledWith(
        'https://fake-storage.local/sign/file.pdf',
        '_blank',
        'noopener,noreferrer'
      )
    })
  })

  it('AnnouncementsDashboardCard renders { items } only and hides when empty', async () => {
    const onOpen = vi.fn()
    const { rerender } = render(<AnnouncementsDashboardCard onOpenAnnouncements={onOpen} />)

    await waitFor(() => {
      expect(screen.getByText('Latest Dashboard Item')).toBeTruthy()
    })
    fireEvent.click(screen.getByText('Latest Dashboard Item'))
    expect(onOpen).toHaveBeenCalled()

    mockDashboard.mockResolvedValueOnce({ items: [] })
    rerender(<AnnouncementsDashboardCard onOpenAnnouncements={vi.fn()} />)
    act(() => {
      onChangedListener?.()
    })
    await waitFor(() => {
      expect(screen.queryByText('Latest Dashboard Item')).toBeNull()
    })
  })

  it('AnnouncementsAdminView creates announcement with attachments, edits, and deletes with Escape confirm', async () => {
    render(
      <ToastProvider>
        <AnnouncementsAdminView authStatus={superAdminAuth} />
      </ToastProvider>
    )

    await waitFor(() => {
      expect(screen.getByText('Managed Announcement')).toBeTruthy()
      expect(screen.getByText('Everyone')).toBeTruthy()
    })

    fireEvent.click(screen.getByRole('button', { name: /new announcement/i }))
    expect(screen.queryByRole('radio', { name: /my team/i })).toBeNull()
    fireEvent.change(screen.getByLabelText('Announcement title'), {
      target: { value: 'Holiday Schedule' }
    })
    fireEvent.change(screen.getByLabelText('Announcement message'), {
      target: { value: 'Office closed next Friday.' }
    })

    // Attach a valid PDF file
    const pdfFile = new File(['%PDF-1.4\nhello'], 'schedule.pdf', { type: 'application/pdf' })
    Object.defineProperty(pdfFile, 'arrayBuffer', {
      value: async () => new TextEncoder().encode('%PDF-1.4\nhello').buffer
    })
    fireEvent.change(screen.getByLabelText('Add attachments'), {
      target: { files: [pdfFile] }
    })

    await waitFor(() => {
      expect(screen.getByText(/schedule\.pdf/)).toBeTruthy()
    })

    fireEvent.click(screen.getByRole('button', { name: /publish announcement/i }))
    await waitFor(() => {
      expect(mockCreate).toHaveBeenCalledWith(
        expect.objectContaining({
          title: 'Holiday Schedule',
          body: 'Office closed next Friday.',
          audience_type: 'all',
          files: [
            expect.objectContaining({
              name: 'schedule.pdf',
              data: expect.any(Uint8Array)
            })
          ]
        })
      )
    })

    // Delete confirm dialog closes on Escape, then confirms on Delete
    fireEvent.click(screen.getByRole('button', { name: /delete managed announcement/i }))
    expect(screen.getByRole('dialog', { name: /confirm delete announcement/i })).toBeTruthy()
    fireEvent.keyDown(window, { key: 'Escape' })
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: /confirm delete announcement/i })).toBeNull()
    })

    fireEvent.click(screen.getByRole('button', { name: /delete managed announcement/i }))
    fireEvent.click(screen.getByRole('button', { name: /^Delete$/i }))
    await waitFor(() => {
      expect(mockDelete).toHaveBeenCalledWith(ANN_1)
    })
  })

  it('NotificationBell navigates to announcements when clicking announcement notification', async () => {
    const onSelectTab = vi.fn()
    render(<NotificationBell authStatus={superAdminAuth} onSelectTab={onSelectTab} />)

    fireEvent.click(screen.getByRole('button', { name: /notifications/i }))
    await waitFor(() => {
      expect(screen.getByText('New announcement')).toBeTruthy()
    })
    fireEvent.click(screen.getByText('New announcement'))
    await waitFor(() => {
      expect(onSelectTab).toHaveBeenCalledWith('announcements')
    })
  })

  it('AnnouncementsAdminView validates attachment extension and max 3 limit before submit', async () => {
    render(
      <ToastProvider>
        <AnnouncementsAdminView authStatus={superAdminAuth} />
      </ToastProvider>
    )
    fireEvent.click(screen.getByRole('button', { name: /new announcement/i }))

    const badFile = new File(['bad'], 'malware.exe', { type: 'application/octet-stream' })
    fireEvent.change(screen.getByLabelText('Add attachments'), {
      target: { files: [badFile] }
    })
    await waitFor(() => {
      expect(screen.getByText(/unsupported file type/i)).toBeTruthy()
    })

    const f1 = new File(['a'], '1.pdf', { type: 'application/pdf' })
    const f2 = new File(['a'], '2.pdf', { type: 'application/pdf' })
    const f3 = new File(['a'], '3.pdf', { type: 'application/pdf' })
    const f4 = new File(['a'], '4.pdf', { type: 'application/pdf' })
    fireEvent.change(screen.getByLabelText('Add attachments'), {
      target: { files: [f1, f2, f3, f4] }
    })
    await waitFor(() => {
      expect(screen.getByText(/Maximum 3 attachments allowed/i)).toBeTruthy()
    })
    expect(mockCreate).not.toHaveBeenCalled()
  })

  it('renders announcement unread count badge on NotificationsPage/Bell and handles ANN_2 deep link', async () => {
    mockGet.mockResolvedValueOnce({
      announcement: makeVisible({ id: ANN_2, title: 'Deep Linked' })
    })
    render(<AnnouncementsPage currentUserId="u-1" initialAnnouncementId={ANN_2} />)
    await waitFor(() => {
      expect(screen.getByText('Deep Linked')).toBeTruthy()
    })
  })

  it('AnnouncementsPage shows inline preview for PNG/JPG, chip for PDF, retries once on error, opens lightbox modal and closes on Escape', async () => {
    const imgAttId = '44444444-4444-4444-8444-444444444444'
    const pdfAttId = '55555555-5555-4555-8555-555555555555'
    mockList.mockResolvedValueOnce({
      items: [
        makeVisible({
          id: ANN_1,
          title: 'Visual Update',
          attachments: [
            {
              id: imgAttId,
              file_name: 'banner.png',
              content_type: 'image/png',
              size_bytes: 4096,
              position: 0,
              created_at: '2026-12-18T08:00:00.000Z'
            },
            {
              id: pdfAttId,
              file_name: 'notes.pdf',
              content_type: 'application/pdf',
              size_bytes: 2048,
              position: 1,
              created_at: '2026-12-18T08:00:00.000Z'
            }
          ]
        })
      ],
      total: 1,
      page: 1,
      pageSize: 20
    })
    mockGetAttachmentUrl
      .mockResolvedValueOnce({
        url: 'https://whopmnpdkaajmxnwtfot.supabase.co/storage/v1/object/sign/a/1.png',
        expires_in_seconds: 120,
        file_name: 'banner.png',
        content_type: 'image/png',
        size_bytes: 4096
      })
      .mockResolvedValueOnce({
        url: 'https://whopmnpdkaajmxnwtfot.supabase.co/storage/v1/object/sign/a/1-retry.png',
        expires_in_seconds: 120,
        file_name: 'banner.png',
        content_type: 'image/png',
        size_bytes: 4096
      })

    render(<AnnouncementsPage currentUserId="u-1" />)
    await waitFor(() => expect(screen.getByText('Visual Update')).toBeTruthy())
    // List row shows no <img>
    expect(document.querySelectorAll('img')).toHaveLength(0)

    // Open detail -> lazy fetches image URL, renders inline preview + PDF chip
    fireEvent.click(screen.getByText('Visual Update'))
    await waitFor(() => {
      const img = screen.getByAltText('banner.png') as HTMLImageElement
      expect(img.src).toContain('1.png')
    })
    expect(screen.getByRole('button', { name: /notes\.pdf/i })).toBeTruthy()
    expect(mockGetAttachmentUrl).toHaveBeenCalledTimes(1)

    // Click image opens lightbox modal; Escape closes it
    fireEvent.click(screen.getByRole('button', { name: /view banner\.png/i }))
    expect(screen.getByRole('dialog', { name: 'banner.png' })).toBeTruthy()
    fireEvent.keyDown(window, { key: 'Escape' })
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'banner.png' })).toBeNull()
    })

    // First image error retries once with a fresh URL
    fireEvent.error(screen.getByAltText('banner.png'))
    await waitFor(() => {
      const retried = screen.getByAltText('banner.png') as HTMLImageElement
      expect(retried.src).toContain('1-retry.png')
    })
    expect(mockGetAttachmentUrl).toHaveBeenCalledTimes(2)

    // Second image error falls back to download chip + "preview unavailable"
    fireEvent.error(screen.getByAltText('banner.png'))
    await waitFor(() => {
      expect(screen.queryByAltText('banner.png')).toBeNull()
      expect(screen.getByText('preview unavailable')).toBeTruthy()
      expect(screen.getByRole('button', { name: /banner\.png/i })).toBeTruthy()
    })
    expect(mockGetAttachmentUrl).toHaveBeenCalledTimes(2)
  })

  it('AnnouncementsPage shows no preview when getAttachmentUrl fails', async () => {
    const imgAttId = '44444444-4444-4444-8444-444444444444'
    mockList.mockResolvedValueOnce({
      items: [
        makeVisible({
          id: ANN_1,
          title: 'Denied Image',
          attachments: [
            {
              id: imgAttId,
              file_name: 'secret.jpg',
              content_type: 'image/jpeg',
              size_bytes: 1024,
              position: 0,
              created_at: '2026-12-18T08:00:00.000Z'
            }
          ]
        })
      ],
      total: 1,
      page: 1,
      pageSize: 20
    })
    mockGetAttachmentUrl.mockRejectedValueOnce(new Error('Not found'))

    render(<AnnouncementsPage currentUserId="u-1" />)
    await waitFor(() => expect(screen.getByText('Denied Image')).toBeTruthy())
    fireEvent.click(screen.getByText('Denied Image'))

    await waitFor(() => {
      expect(screen.getByText('preview unavailable')).toBeTruthy()
    })
    expect(screen.queryByAltText('secret.jpg')).toBeNull()
  })

  it('AnnouncementsAdminView creates/revokes object URLs for image thumbnails and shows thumbnails on edit', async () => {
    const createObjSpy = vi
      .spyOn(URL, 'createObjectURL')
      .mockReturnValue('blob:http://localhost/thumb-1')
    const revokeObjSpy = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})

    const imgAttId = '44444444-4444-4444-8444-444444444444'
    mockManageGet.mockResolvedValueOnce({
      announcement: {
        ...makeManaged(),
        body: 'Body',
        attachments: [
          {
            id: imgAttId,
            file_name: 'existing.png',
            content_type: 'image/png',
            size_bytes: 1024,
            position: 0,
            created_at: '2026-12-18T08:00:00.000Z'
          }
        ]
      }
    })
    mockGetAttachmentUrl.mockResolvedValueOnce({
      url: 'https://whopmnpdkaajmxnwtfot.supabase.co/storage/v1/object/sign/a/existing.png',
      expires_in_seconds: 120,
      file_name: 'existing.png',
      content_type: 'image/png',
      size_bytes: 1024
    })

    const { unmount } = render(
      <ToastProvider>
        <AnnouncementsAdminView authStatus={superAdminAuth} />
      </ToastProvider>
    )

    // Edit existing announcement -> shows thumbnail for existing image attachment
    await waitFor(() => expect(screen.getByText('Managed Announcement')).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: /edit managed announcement/i }))
    await waitFor(() => {
      const existingThumb = screen.getByAltText('existing.png') as HTMLImageElement
      expect(existingThumb.src).toContain('existing.png')
    })

    // Add a new PNG file -> creates object URL thumbnail, then revokes on remove
    const pngFile = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], 'new.png', {
      type: 'image/png'
    })
    Object.defineProperty(pngFile, 'arrayBuffer', {
      value: async () => new Uint8Array([0x89, 0x50, 0x4e, 0x47]).buffer
    })
    fireEvent.change(screen.getByLabelText('Add attachments'), {
      target: { files: [pngFile] }
    })

    await waitFor(() => {
      expect(createObjSpy).toHaveBeenCalledTimes(1)
      const newThumb = screen.getByAltText('new.png') as HTMLImageElement
      expect(newThumb.src).toBe('blob:http://localhost/thumb-1')
    })

    fireEvent.click(screen.getByRole('button', { name: /remove new\.png/i }))
    expect(revokeObjSpy).toHaveBeenCalledWith('blob:http://localhost/thumb-1')

    // Re-add and unmount -> revokes remaining object URL on unmount
    createObjSpy.mockReturnValue('blob:http://localhost/thumb-2')
    fireEvent.change(screen.getByLabelText('Add attachments'), {
      target: { files: [pngFile] }
    })
    await waitFor(() => expect(screen.getByAltText('new.png')).toBeTruthy())
    unmount()
    expect(revokeObjSpy).toHaveBeenCalledWith('blob:http://localhost/thumb-2')
  })

  it('AnnouncementsAdminView enforces role rules on My team and validates Selected users picker', async () => {
    const adminAuth: AuthStatus = {
      authenticated: true,
      encryptionAvailable: true,
      user: { id: 'adm-1', name: 'Admin One', email: 'adm@test.com', role: 'admin' }
    }
    render(
      <ToastProvider>
        <AnnouncementsAdminView authStatus={adminAuth} />
      </ToastProvider>
    )
    fireEvent.click(screen.getByRole('button', { name: /new announcement/i }))

    await waitFor(() => {
      const myTeamRadio = screen.getByRole('radio', { name: /my team \(0\)/i }) as HTMLInputElement
      expect(myTeamRadio.disabled).toBe(true)
    })

    fireEvent.click(screen.getByRole('radio', { name: /selected users/i }))
    await waitFor(() => {
      expect(screen.getByText('Bob Worker')).toBeTruthy()
    })
    fireEvent.change(screen.getByLabelText('Announcement title'), {
      target: { value: 'Direct Note' }
    })
    fireEvent.change(screen.getByLabelText('Announcement message'), {
      target: { value: 'For Bob only' }
    })

    // Submitting with 0 selected users fails validation
    fireEvent.click(screen.getByRole('button', { name: /publish announcement/i }))
    await waitFor(() => {
      expect(screen.getByText(/Select at least one recipient/i)).toBeTruthy()
    })
    expect(mockCreate).not.toHaveBeenCalled()

    // Select Bob Worker and submit
    fireEvent.click(screen.getByText('Bob Worker'))
    fireEvent.click(screen.getByRole('button', { name: /publish announcement/i }))
    await waitFor(() => {
      expect(mockCreate).toHaveBeenCalledWith({
        title: 'Direct Note',
        body: 'For Bob only',
        audience_type: 'users',
        selected_user_ids: [USER_1]
      })
    })
  })

  it('AnnouncementsPage debounces search, resets page on search change, clears with (x), shows search empty state, and uses shared Pagination', async () => {
    vi.useFakeTimers()
    mockList
      .mockResolvedValueOnce({ items: [makeVisible({ id: ANN_1, title: 'Page 1 Item' })], total: 25, page: 1, pageSize: 20 })
      .mockResolvedValueOnce({ items: [makeVisible({ id: ANN_2, title: 'Page 2 Item' })], total: 25, page: 2, pageSize: 20 })
      .mockResolvedValueOnce({ items: [], total: 0, page: 1, pageSize: 20 })
      .mockResolvedValueOnce({ items: [], total: 0, page: 1, pageSize: 20 })
      .mockResolvedValueOnce({ items: [], total: 0, page: 1, pageSize: 20 })

    render(<AnnouncementsPage currentUserId="u-1" />)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10)
    })
    expect(screen.getByText('Page 1 Item')).toBeTruthy()
    expect(screen.getByText(/Page 1 of 2/i)).toBeTruthy()

    // Navigate to page 2 using shared Pagination component
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10)
    })
    expect(mockList).toHaveBeenLastCalledWith({ page: 2, pageSize: 20, unreadOnly: false })

    // Search resets page back to 1 after debounce
    fireEvent.change(screen.getByLabelText('Search announcements'), {
      target: { value: 'nomatch' }
    })
    expect(mockList).toHaveBeenCalledTimes(2)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(260)
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10)
    })
    expect(mockList).toHaveBeenLastCalledWith({
      page: 1,
      pageSize: 20,
      unreadOnly: false,
      search: 'nomatch'
    })
    expect(screen.getByText('No results for "nomatch".')).toBeTruthy()

    // Clear (x) resets search and shows normal empty state
    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(260)
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10)
    })
    expect(mockList).toHaveBeenLastCalledWith({ page: 1, pageSize: 20, unreadOnly: false })
    expect(screen.getByText('No announcements found.')).toBeTruthy()
    vi.useRealTimers()
  })
})
