import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mockNetFetch = vi.fn()
const mockIsOnline = vi.fn(() => true)
const mockGetAccessToken = vi.fn(async () => 'token-1')
const mockForceRefresh = vi.fn(async () => true)
const mockBroadcastToWindows = vi.fn()
const mockGetAuthStatus = vi.fn(() => ({
  authenticated: true,
  user: { id: 'u-1', role: 'super_admin' } as { id: string; role: string } | null
}))

type SocketHandler = (...args: unknown[]) => void
const mockSocketHandlers = new Map<string, SocketHandler[]>()
const mockSocket = {
  connected: false,
  on: vi.fn((event: string, fn: SocketHandler) => {
    const list = mockSocketHandlers.get(event) ?? []
    list.push(fn)
    mockSocketHandlers.set(event, list)
  }),
  removeAllListeners: vi.fn(() => {
    mockSocketHandlers.clear()
  }),
  disconnect: vi.fn(() => {
    mockSocket.connected = false
  })
}

vi.mock('electron', () => ({
  net: {
    fetch: (...args: unknown[]) => mockNetFetch(...args),
    isOnline: () => mockIsOnline()
  }
}))

vi.mock('../src/main/auth', () => ({
  getServerUrl: () => 'http://localhost:3001',
  getAccessToken: () => mockGetAccessToken(),
  forceRefreshAccessToken: () => mockForceRefresh(),
  getAuthStatus: () => mockGetAuthStatus()
}))

vi.mock('../src/main/safeSend', () => ({
  broadcastToWindows: (...args: unknown[]) => mockBroadcastToWindows(...args)
}))

vi.mock('socket.io-client', () => ({
  io: () => mockSocket
}))

import { redactSensitive } from '../src/main/logger'
import {
  ANNOUNCEMENTS_CHANNEL_ROLES,
  type AnnouncementIpcChannel,
  registerAnnouncementIpcHandlers
} from '../src/main/services/announcementIpc'
import { registerNotificationIpcHandlers } from '../src/main/services/notificationIpc'
import {
  startNotificationSocket,
  stopNotificationSocket
} from '../src/main/services/notificationSocket'

type AuthRoleOrAnon = 'super_admin' | 'admin' | 'user' | 'unauthenticated'
const VALID_UUID = '11111111-1111-4111-8111-111111111111'
const ATT_UUID = '22222222-2222-4222-8222-222222222222'
const PDF_BYTES = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34])

const CHANNEL_ARGS: Record<AnnouncementIpcChannel, unknown[]> = {
  'announcements:list': [{ page: 1, pageSize: 20 }],
  'announcements:get': [VALID_UUID],
  'announcements:unreadCount': [],
  'announcements:dashboard': [],
  'announcements:markRead': [VALID_UUID],
  'announcements:markAllRead': [],
  'announcements:attachmentUrl': [VALID_UUID, ATT_UUID],
  'announcements:manageList': [{ page: 1, pageSize: 20, scope: 'all' }],
  'announcements:manageGet': [VALID_UUID],
  'announcements:create': [
    {
      title: 'Town Hall',
      body: 'Friday at 4pm.',
      audience_type: 'all'
    }
  ],
  'announcements:update': [VALID_UUID, { title: 'Updated Town Hall' }],
  'announcements:delete': [VALID_UUID]
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' }
  })
}

describe('Announcement Main IPC, attachment validation, logger redaction & socket event', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockSocketHandlers.clear()
    mockIsOnline.mockReturnValue(true)
    mockGetAccessToken.mockResolvedValue('token-1')
    mockGetAuthStatus.mockReturnValue({
      authenticated: true,
      user: { id: 'u-1', role: 'super_admin' }
    })
    mockNetFetch.mockResolvedValue(
      jsonResponse({ items: [], total: 0, unread_count: 0 })
    )
  })

  afterEach(() => {
    stopNotificationSocket()
  })

  describe('Role matrix across all 12 announcement channels', () => {
    const channels = Object.keys(ANNOUNCEMENTS_CHANNEL_ROLES) as AnnouncementIpcChannel[]
    const roles: AuthRoleOrAnon[] = ['super_admin', 'admin', 'user', 'unauthenticated']

    for (const channel of channels) {
      for (const role of roles) {
        const allowed =
          role !== 'unauthenticated' &&
          (ANNOUNCEMENTS_CHANNEL_ROLES[channel] as readonly string[]).includes(role)

        it(`${channel} -> ${role} (${allowed ? 'allow' : 'deny'})`, async () => {
          const handlers = new Map<string, (...args: unknown[]) => Promise<unknown>>()
          registerAnnouncementIpcHandlers((ch, fn) => {
            handlers.set(ch, (...args: unknown[]) =>
              fn({} as Electron.IpcMainInvokeEvent, ...args)
            )
          })
          const handler = handlers.get(channel)!
          mockGetAuthStatus.mockReturnValue(
            role === 'unauthenticated'
              ? { authenticated: false, user: null }
              : { authenticated: true, user: { id: 'u-1', role } }
          )

          if (allowed) {
            await expect(handler(...CHANNEL_ARGS[channel])).resolves.toBeDefined()
            expect(mockNetFetch).toHaveBeenCalledTimes(1)
          } else {
            await expect(handler(...CHANNEL_ARGS[channel])).rejects.toThrow()
            expect(mockNetFetch).not.toHaveBeenCalled()
          }
        })
      }
    }
  })

  it('validates UUIDs, page bounds, scope, title/body, and attachment count/size/type before HTTP', async () => {
    const handlers = new Map<string, (...args: unknown[]) => Promise<unknown>>()
    registerAnnouncementIpcHandlers((ch, fn) => {
      handlers.set(ch, (...args: unknown[]) =>
        fn({} as Electron.IpcMainInvokeEvent, ...args)
      )
    })

    await expect(handlers.get('announcements:get')!('bad-id')).rejects.toThrow(/expected UUID/)
    await expect(handlers.get('announcements:attachmentUrl')!(VALID_UUID, 'bad-id')).rejects.toThrow(
      /expected UUID/
    )
    await expect(handlers.get('announcements:list')!({ page: 0 })).rejects.toThrow(/Invalid page/)
    await expect(handlers.get('announcements:list')!({ pageSize: 51 })).rejects.toThrow(
      /Invalid pageSize/
    )
    await expect(handlers.get('announcements:manageList')!({ scope: 'other' })).rejects.toThrow(
      /Invalid scope/
    )
    await expect(
      handlers.get('announcements:list')!({ search: 'a'.repeat(101) })
    ).rejects.toThrow(/max 100/)
    await expect(
      handlers.get('announcements:create')!({
        title: '   ',
        body: 'Body'
      })
    ).rejects.toThrow(/Invalid title/)

    // > 3 files rejected before HTTP
    await expect(
      handlers.get('announcements:create')!({
        title: 'Hi',
        body: 'Body',
        files: [
          { name: '1.pdf', data: PDF_BYTES },
          { name: '2.pdf', data: PDF_BYTES },
          { name: '3.pdf', data: PDF_BYTES },
          { name: '4.pdf', data: PDF_BYTES }
        ]
      })
    ).rejects.toThrow(/Maximum 3/)

    // > 5 MB file rejected before HTTP
    await expect(
      handlers.get('announcements:create')!({
        title: 'Hi',
        body: 'Body',
        files: [{ name: 'big.pdf', data: new Uint8Array(5 * 1024 * 1024 + 1) }]
      })
    ).rejects.toThrow(/5 MB/)

    // Unsupported extension rejected before HTTP
    await expect(
      handlers.get('announcements:create')!({
        title: 'Hi',
        body: 'Body',
        files: [{ name: 'script.exe', data: PDF_BYTES }]
      })
    ).rejects.toThrow(/Unsupported file type/)

    // Spoofed magic bytes rejected before HTTP
    await expect(
      handlers.get('announcements:create')!({
        title: 'Hi',
        body: 'Body',
        audience_type: 'all',
        files: [{ name: 'fake.pdf', data: new Uint8Array([1, 2, 3, 4, 5]) }]
      })
    ).rejects.toThrow(/does not match/)

    // Audience rules: super_admin cannot use my_team; users requires non-empty selected_user_ids; update rejects audience
    mockGetAuthStatus.mockReturnValue({
      authenticated: true,
      user: { id: 'u-1', role: 'super_admin' }
    })
    await expect(
      handlers.get('announcements:create')!({
        title: 'Hi',
        body: 'Body',
        audience_type: 'my_team'
      })
    ).rejects.toThrow(/only available for admins/)

    await expect(
      handlers.get('announcements:create')!({
        title: 'Hi',
        body: 'Body',
        audience_type: 'users',
        selected_user_ids: []
      })
    ).rejects.toThrow(/Invalid selected_user_ids/)

    await expect(
      handlers.get('announcements:update')!(VALID_UUID, {
        title: 'Updated',
        audience_type: 'all'
      })
    ).rejects.toThrow(/cannot be modified/)

    expect(mockNetFetch).not.toHaveBeenCalled()

    // Valid multipart upload sends FormData
    await handlers.get('announcements:create')!({
      title: 'With PDF',
      body: 'See attached',
      audience_type: 'all',
      files: [{ name: 'policy.pdf', data: PDF_BYTES }]
    })
    expect(mockNetFetch).toHaveBeenCalledTimes(1)
    const fetchOpts = mockNetFetch.mock.calls[0][1] as RequestInit
    expect(fetchOpts.body).toBeInstanceOf(FormData)
  })

  it('broadcasts announcements:changed ONLY for link="announcements", not ordinary Announcement-type notifications', async () => {
    const notifHandlers = new Map<string, (...args: unknown[]) => Promise<unknown>>()
    registerNotificationIpcHandlers((ch, fn) => {
      notifHandlers.set(ch, (...args: unknown[]) =>
        fn({} as Electron.IpcMainInvokeEvent, ...args)
      )
    })

    await expect(
      notifHandlers.get('notifications:send')!({
        title: 'New Announcement',
        message: 'Policy',
        link: 'announcements',
        audience: 'all'
      })
    ).resolves.toBeDefined()

    await startNotificationSocket()
    const handlers = mockSocketHandlers.get('notification:new') ?? []
    expect(handlers.length).toBeGreaterThan(0)

    // Ordinary Announcement-type notification from Notifications form (no announcements link) -> NO announcements:changed
    handlers[0]({
      id: VALID_UUID,
      type: 'announcement',
      title: 'General Notice',
      message: 'Body',
      link: null,
      sender_id: null,
      sender_name: null,
      read_at: null,
      created_at: '2026-12-18T00:00:00Z',
      unread_count: 1
    })
    expect(mockBroadcastToWindows).not.toHaveBeenCalledWith('announcements:changed')

    // Announcement-link notification -> broadcasts announcements:changed
    handlers[0]({
      id: VALID_UUID,
      type: 'announcement',
      title: 'New announcement',
      message: 'Policy update',
      link: 'announcements',
      sender_id: null,
      sender_name: null,
      read_at: null,
      created_at: '2026-12-18T00:00:00Z',
      unread_count: 2
    })
    expect(mockBroadcastToWindows).toHaveBeenCalledWith('announcements:changed')
  })

  it('redacts body key in logger redactSensitive', () => {
    const redacted = redactSensitive({
      title: 'Confidential Title',
      body: 'Confidential Body'
    }) as Record<string, unknown>

    expect(redacted.body).toBe('[REDACTED]')
  })
})
