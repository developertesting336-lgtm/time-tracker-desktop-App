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
const mockIo = vi.fn(() => mockSocket)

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
  io: (...args: unknown[]) => mockIo(...args)
}))

import * as loggerModule from '../src/main/logger'
import { createIpcHandler } from '../src/main/ipcHelper'
import { NotificationApiError } from '../src/main/services/notificationService'
import {
  NOTIFICATIONS_CHANNEL_ROLES,
  type NotificationIpcChannel,
  registerNotificationIpcHandlers
} from '../src/main/services/notificationIpc'
import {
  reconnectNotificationSocketWithNewToken,
  startNotificationSocket,
  stopNotificationSocket
} from '../src/main/services/notificationSocket'

type AuthRoleOrAnon = 'super_admin' | 'admin' | 'user' | 'manager' | 'unauthenticated'

const VALID_UUID = '11111111-1111-4111-8111-111111111111'

const CHANNEL_ARGS: Record<NotificationIpcChannel, unknown[]> = {
  'notifications:list': [{ limit: 20 }],
  'notifications:unreadCount': [],
  'notifications:markRead': [VALID_UUID],
  'notifications:markAllRead': [],
  'notifications:send': [
    {
      title: 'Team Update',
      message: 'Please review your schedule.',
      link: 'leave',
      audience: 'all'
    }
  ],
  'notifications:sendPreview': [
    {
      title: 'Team Update',
      message: 'Please review your schedule.',
      link: 'leave',
      audience: 'all'
    }
  ],
  'notifications:recipients': [{ q: 'ali', limit: 20 }]
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' }
  })
}

function emitMockSocket(event: string, ...args: unknown[]): void {
  const list = mockSocketHandlers.get(event) ?? []
  for (const fn of list) {
    fn(...args)
  }
}

describe('Notification Main IPC, role matrix & Socket.IO client', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockSocketHandlers.clear()
    mockSocket.connected = false
    mockIsOnline.mockReturnValue(true)
    mockGetAccessToken.mockResolvedValue('token-1')
    mockGetAuthStatus.mockReturnValue({
      authenticated: true,
      user: { id: 'u-1', role: 'super_admin' }
    })
    mockNetFetch.mockResolvedValue(jsonResponse({ items: [], unread_count: 2, total_recipients: 5 }))
  })

  afterEach(() => {
    stopNotificationSocket()
    vi.restoreAllMocks()
  })

  it('excludes manager from all NOTIFICATIONS_CHANNEL_ROLES entries', () => {
    for (const roles of Object.values(NOTIFICATIONS_CHANNEL_ROLES)) {
      expect(roles).not.toContain('manager')
    }
  })

  describe('Role matrix across all notification channels', () => {
    const channels = Object.keys(NOTIFICATIONS_CHANNEL_ROLES) as NotificationIpcChannel[]
    const roles: AuthRoleOrAnon[] = ['super_admin', 'admin', 'user', 'manager', 'unauthenticated']

    for (const channel of channels) {
      for (const role of roles) {
        const allowed =
          role !== 'unauthenticated' &&
          role !== 'manager' &&
          (NOTIFICATIONS_CHANNEL_ROLES[channel] as readonly string[]).includes(role)

        it(`${channel} -> ${role} (${allowed ? 'allow' : 'deny'})`, async () => {
          const handlers = new Map<string, (...args: unknown[]) => Promise<unknown>>()
          registerNotificationIpcHandlers((ch, fn) => {
            handlers.set(ch, (...args: unknown[]) =>
              fn({} as Electron.IpcMainInvokeEvent, ...args)
            )
          })
          const handler = handlers.get(channel)
          expect(handler).toBeDefined()

          if (role === 'unauthenticated') {
            mockGetAuthStatus.mockReturnValue({ authenticated: false, user: null })
          } else {
            mockGetAuthStatus.mockReturnValue({
              authenticated: true,
              user: { id: 'u-test', role }
            })
          }

          if (allowed) {
            await expect(handler!(...CHANNEL_ARGS[channel])).resolves.toBeDefined()
            expect(mockNetFetch).toHaveBeenCalledTimes(1)
          } else {
            await expect(handler!(...CHANNEL_ARGS[channel])).rejects.toThrow()
            expect(mockNetFetch).not.toHaveBeenCalled()
          }
        })
      }
    }
  })

  it('validates UUIDs, link allowlist, and recipient cap before HTTP calls', async () => {
    const handlers = new Map<string, (...args: unknown[]) => Promise<unknown>>()
    registerNotificationIpcHandlers((ch, fn) => {
      handlers.set(ch, (...args: unknown[]) =>
        fn({} as Electron.IpcMainInvokeEvent, ...args)
      )
    })

    await expect(handlers.get('notifications:markRead')!('not-a-uuid')).rejects.toThrow(
      /Invalid notification ID/
    )
    await expect(
      handlers.get('notifications:send')!({
        title: 'Hi',
        message: 'Body',
        link: 'admin',
        audience: 'all'
      })
    ).rejects.toThrow(/Invalid link/)

    const tooManyIds = Array.from({ length: 201 }, () => VALID_UUID)
    await expect(
      handlers.get('notifications:send')!({
        title: 'Hi',
        message: 'Body',
        audience: 'users',
        user_ids: tooManyIds
      })
    ).rejects.toThrow(/1..200/)

    await expect(
      handlers.get('notifications:send')!({
        title: 'Hi',
        message: 'Body',
        audience: 'all',
        type: 'unknown_type'
      })
    ).rejects.toThrow(/Invalid type/)

    expect(mockNetFetch).not.toHaveBeenCalled()

    mockNetFetch.mockImplementation(async () => jsonResponse({ sent_count: 1, excluded_count: 0 }))
    for (const validType of ['general', 'meeting', 'announcement']) {
      await expect(
        handlers.get('notifications:send')!({
          title: 'Hi',
          message: 'Body',
          audience: 'all',
          type: validType
        })
      ).resolves.toBeDefined()
    }
    expect(mockNetFetch).toHaveBeenCalledTimes(3)
  })

  it('downgrades NotificationApiError 400/404/409 to logWarn without stack and logs 401/500 with logError', async () => {
    const warnSpy = vi.spyOn(loggerModule, 'logWarn').mockImplementation(() => {})
    const errSpy = vi.spyOn(loggerModule, 'logError').mockImplementation(() => {})

    const registered = new Map<string, (event: Electron.IpcMainInvokeEvent, ...args: unknown[]) => Promise<unknown>>()
    const handleIpc = createIpcHandler({
      handle: (ch, fn) => {
        registered.set(ch, fn as (event: Electron.IpcMainInvokeEvent, ...args: unknown[]) => Promise<unknown>)
      }
    })

    for (const status of [400, 404, 409]) {
      handleIpc(`notifications:send:${status}`, async () => {
        throw new NotificationApiError(status, 'Expected validation error')
      })
      const fn = registered.get(`notifications:send:${status}`)!
      await expect(fn({} as Electron.IpcMainInvokeEvent)).rejects.toThrow(
        'Expected validation error'
      )
    }
    expect(warnSpy).toHaveBeenCalledTimes(3)
    expect(errSpy).not.toHaveBeenCalled()

    for (const status of [401, 500]) {
      handleIpc(`notifications:send:${status}`, async () => {
        throw new NotificationApiError(status, 'Server failure')
      })
      const fn = registered.get(`notifications:send:${status}`)!
      await expect(fn({} as Electron.IpcMainInvokeEvent)).rejects.toThrow('Server failure')
    }
    expect(errSpy).toHaveBeenCalledTimes(2)
  })

  it('Socket.IO client fetches unreadCount on connect, handles leave:changed vs custom_message, and reconnects on token refresh', async () => {
    mockNetFetch.mockResolvedValue(jsonResponse({ unread_count: 4 }))
    await startNotificationSocket()

    expect(mockIo).toHaveBeenCalledWith(
      'http://localhost:3001',
      expect.objectContaining({
        path: '/socket.io',
        auth: { token: 'token-1' }
      })
    )

    mockSocket.connected = true
    emitMockSocket('connect')
    await vi.waitFor(() => {
      expect(mockBroadcastToWindows).toHaveBeenCalledWith('notifications:event', {
        type: 'unread_count',
        payload: { unread_count: 4 }
      })
    })
    expect(mockBroadcastToWindows).toHaveBeenCalledWith('notifications:event', {
      type: 'socket_status',
      payload: { connected: true }
    })

    // Leave/holiday notifications trigger leave:changed
    for (const leaveType of [
      'leave_applied',
      'leave_approved',
      'leave_rejected',
      'leave_cancelled',
      'holiday_changed'
    ]) {
      mockBroadcastToWindows.mockClear()
      emitMockSocket('notification:new', {
        id: VALID_UUID,
        type: leaveType,
        title: 'Leave update',
        message: 'Status updated',
        link: 'leave',
        sender_id: null,
        sender_name: null,
        read_at: null,
        created_at: '2026-12-17T10:00:00Z',
        unread_count: 5
      })
      expect(mockBroadcastToWindows).toHaveBeenCalledWith('leave:changed')
    }

    // custom_message must NOT emit leave:changed
    mockBroadcastToWindows.mockClear()
    emitMockSocket('notification:new', {
      id: VALID_UUID,
      type: 'custom_message',
      title: 'Announcement',
      message: 'All hands at 3pm',
      link: 'notifications',
      sender_id: 'u-admin',
      sender_name: 'Admin User',
      read_at: null,
      created_at: '2026-12-17T10:01:00Z',
      unread_count: 6
    })
    expect(mockBroadcastToWindows).toHaveBeenCalledWith(
      'notifications:event',
      expect.objectContaining({ type: 'notification:new' })
    )
    expect(mockBroadcastToWindows).not.toHaveBeenCalledWith('leave:changed')

    // Token refresh reconnects socket with new token
    mockGetAccessToken.mockResolvedValue('token-2')
    await reconnectNotificationSocketWithNewToken()
    expect(mockSocket.disconnect).toHaveBeenCalled()
    expect(mockIo).toHaveBeenLastCalledWith(
      'http://localhost:3001',
      expect.objectContaining({
        auth: { token: 'token-2' }
      })
    )

    // Logout / stop disconnects socket and emits connected: false
    mockBroadcastToWindows.mockClear()
    stopNotificationSocket()
    expect(mockBroadcastToWindows).toHaveBeenCalledWith('notifications:event', {
      type: 'socket_status',
      payload: { connected: false }
    })
  })

  it('validates search length <= 100 on notifications:list before HTTP and passes trimmed search query', async () => {
    const handlers = new Map<string, (...args: unknown[]) => Promise<unknown>>()
    registerNotificationIpcHandlers((ch, fn) => {
      handlers.set(ch, (...args: unknown[]) =>
        fn({} as Electron.IpcMainInvokeEvent, ...args)
      )
    })

    await expect(
      handlers.get('notifications:list')!({ search: 'a'.repeat(101) })
    ).rejects.toThrow(/max 100/)
    expect(mockNetFetch).not.toHaveBeenCalled()

    await handlers.get('notifications:list')!({ limit: 20, search: '  bonus  ' })
    expect(mockNetFetch).toHaveBeenCalledWith(
      'http://localhost:3001/api/notifications?limit=20&search=bonus',
      expect.any(Object)
    )
  })
})
