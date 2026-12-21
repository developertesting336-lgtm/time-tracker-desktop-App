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

const CHANNEL_ARGS: Record<AnnouncementIpcChannel, unknown[]> = {
  'announcements:list': [{ page: 1, pageSize: 20 }],
  'announcements:get': [VALID_UUID],
  'announcements:unreadCount': [],
  'announcements:dashboard': [],
  'announcements:markRead': [VALID_UUID],
  'announcements:markAllRead': [],
  'announcements:manageList': [{ page: 1, pageSize: 20, scope: 'all' }],
  'announcements:manageGet': [VALID_UUID],
  'announcements:preview': [{ audience_type: 'everyone' }],
  'announcements:create': [
    {
      title: 'Town Hall',
      body: 'Friday at 4pm.',
      category: 'event',
      audience_type: 'everyone'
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

describe('Announcement Main IPC, validation, logger redaction & socket event', () => {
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
      jsonResponse({ items: [], total: 0, unread_count: 0, audience_size: 1 })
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

  it('validates UUIDs, page bounds, categories, scope, and title/body limits before HTTP', async () => {
    const handlers = new Map<string, (...args: unknown[]) => Promise<unknown>>()
    registerAnnouncementIpcHandlers((ch, fn) => {
      handlers.set(ch, (...args: unknown[]) =>
        fn({} as Electron.IpcMainInvokeEvent, ...args)
      )
    })

    await expect(handlers.get('announcements:get')!('bad-id')).rejects.toThrow(/expected UUID/)
    await expect(handlers.get('announcements:list')!({ page: 0 })).rejects.toThrow(/Invalid page/)
    await expect(handlers.get('announcements:list')!({ pageSize: 51 })).rejects.toThrow(
      /Invalid pageSize/
    )
    await expect(handlers.get('announcements:manageList')!({ scope: 'other' })).rejects.toThrow(
      /Invalid scope/
    )
    await expect(
      handlers.get('announcements:create')!({
        title: '   ',
        body: 'Body',
        category: 'general',
        audience_type: 'everyone'
      })
    ).rejects.toThrow(/Invalid title/)
    await expect(
      handlers.get('announcements:create')!({
        title: 'Hi',
        body: 'Body',
        category: 'bad',
        audience_type: 'everyone'
      })
    ).rejects.toThrow(/Invalid category/)

    expect(mockNetFetch).not.toHaveBeenCalled()
  })

  it('allows link="announcements" in notificationIpc and broadcasts announcements:changed on announcement_published socket event', async () => {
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
    handlers[0]({
      id: VALID_UUID,
      type: 'announcement_published',
      title: 'Policy update',
      message: 'Policy',
      link: 'announcements',
      sender_id: null,
      sender_name: null,
      read_at: null,
      created_at: '2026-12-18T00:00:00Z',
      unread_count: 1
    })
    expect(mockBroadcastToWindows).toHaveBeenCalledWith('announcements:changed')
  })

  it('redacts title and body keys in logger redactSensitive', () => {
    const redacted = redactSensitive({
      title: 'Confidential Title',
      body: 'Confidential Body',
      category: 'policy'
    }) as Record<string, unknown>

    expect(redacted.title).toBe('[REDACTED]')
    expect(redacted.body).toBe('[REDACTED]')
    expect(redacted.category).toBe('policy')
  })
})
