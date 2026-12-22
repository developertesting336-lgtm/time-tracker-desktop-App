import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mockNetFetch = vi.fn()
const mockIsOnline = vi.fn(() => true)
const mockOpenExternal = vi.fn(async () => {})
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
  },
  shell: {
    openExternal: (...args: unknown[]) => mockOpenExternal(...args)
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

import {
  MEETINGS_CHANNEL_ROLES,
  type MeetingIpcChannel,
  registerMeetingIpcHandlers
} from '../src/main/services/meetingIpc'
import { isValidMeetUrl } from '../src/main/services/meetingService'
import {
  startNotificationSocket,
  stopNotificationSocket
} from '../src/main/services/notificationSocket'

type AuthRoleOrAnon = 'super_admin' | 'admin' | 'user' | 'unauthenticated'
const VALID_UUID = '11111111-1111-4111-8111-111111111111'
const FUTURE_START = new Date(Date.now() + 60 * 60 * 1000).toISOString()
const FUTURE_END = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString()

const CHANNEL_ARGS: Record<MeetingIpcChannel, unknown[]> = {
  'meetings:list': [{ tab: 'upcoming', page: 1, pageSize: 20 }],
  'meetings:get': [VALID_UUID],
  'meetings:join': [VALID_UUID],
  'meetings:manageGet': [VALID_UUID],
  'meetings:create': [
    {
      title: 'Weekly Sync',
      start_at: FUTURE_START,
      end_at: FUTURE_END,
      audience_type: 'all'
    }
  ],
  'meetings:update': [VALID_UUID, { title: 'Updated Sync' }],
  'meetings:cancel': [VALID_UUID],
  'meetings:delete': [VALID_UUID]
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' }
  })
}

describe('Meetings Main IPC, URL validation, shell.openExternal & socket event', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockSocketHandlers.clear()
    mockIsOnline.mockReturnValue(true)
    mockGetAccessToken.mockResolvedValue('token-1')
    mockGetAuthStatus.mockReturnValue({
      authenticated: true,
      user: { id: 'u-1', role: 'super_admin' }
    })
    mockNetFetch.mockImplementation(async (url: string) => {
      if (String(url).endsWith('/join')) {
        return jsonResponse({ meet_url: 'https://meet.google.com/abc-defg-hij' })
      }
      return jsonResponse({ items: [], total: 0, server_now: new Date().toISOString() })
    })
  })

  afterEach(() => {
    stopNotificationSocket()
  })

  describe('Role matrix across all 7 meeting channels', () => {
    const channels = Object.keys(MEETINGS_CHANNEL_ROLES) as MeetingIpcChannel[]
    const roles: AuthRoleOrAnon[] = ['super_admin', 'admin', 'user', 'unauthenticated']

    for (const channel of channels) {
      for (const role of roles) {
        const allowed =
          role !== 'unauthenticated' &&
          (MEETINGS_CHANNEL_ROLES[channel] as readonly string[]).includes(role)

        it(`${channel} -> ${role} (${allowed ? 'allow' : 'deny'})`, async () => {
          const handlers = new Map<string, (...args: unknown[]) => Promise<unknown>>()
          registerMeetingIpcHandlers((ch, fn) => {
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

  it('validates Meet URLs strictly and rejects bad inputs before HTTP', async () => {
    expect(isValidMeetUrl('https://meet.google.com/abc-defg-hij')).toBe(true)
    expect(isValidMeetUrl('https://meet.google.com/abc-defg-hij?authuser=0')).toBe(true)

    for (const bad of [
      'http://meet.google.com/abc-defg-hij',
      'https://meet.google.com.evil.com/abc-defg-hij',
      'https://user:pass@meet.google.com/abc-defg-hij',
      'https://meet.google.com/ABC-defg-hij',
      'https://meet.google.com/abc-defg-hij?redirect=https://evil.com',
      'javascript:alert(1)',
      'data:text/html,<script>alert(1)</script>'
    ]) {
      expect(isValidMeetUrl(bad)).toBe(false)
    }

    const handlers = new Map<string, (...args: unknown[]) => Promise<unknown>>()
    registerMeetingIpcHandlers((ch, fn) => {
      handlers.set(ch, (...args: unknown[]) => fn({} as Electron.IpcMainInvokeEvent, ...args))
    })

    await expect(
      handlers.get('meetings:create')!({
        title: 'Past',
        start_at: '2020-01-01T00:00:00.000Z',
        end_at: '2020-01-01T01:00:00.000Z',
        audience_type: 'all'
      })
    ).rejects.toThrow(/future/)

    await expect(
      handlers.get('meetings:create')!({
        title: 'Too Long',
        start_at: FUTURE_START,
        end_at: new Date(Date.parse(FUTURE_START) + 13 * 60 * 60 * 1000).toISOString(),
        audience_type: 'all'
      })
    ).rejects.toThrow(/12 hours/)

    await expect(
      handlers.get('meetings:create')!({
        title: 'SuperAdmin Team',
        start_at: FUTURE_START,
        end_at: FUTURE_END,
        audience_type: 'my_team'
      })
    ).rejects.toThrow(/only available for admins/)

    await expect(
      handlers.get('meetings:update')!(VALID_UUID, { audience_type: 'all' })
    ).rejects.toThrow(/cannot be modified/)

    await expect(
      handlers.get('meetings:create')!({
        title: 'Manual Missing URL',
        meet_link_mode: 'manual',
        start_at: FUTURE_START,
        end_at: FUTURE_END,
        audience_type: 'all'
      })
    ).rejects.toThrow(/https:\/\/meet\.google\.com/)

    await expect(
      handlers.get('meetings:create')!({
        title: 'Auto With URL',
        meet_link_mode: 'auto',
        meet_url: 'https://meet.google.com/abc-defg-hij',
        start_at: FUTURE_START,
        end_at: FUTURE_END,
        audience_type: 'all'
      })
    ).rejects.toThrow(/cannot be provided/)

    await expect(
      handlers.get('meetings:update')!(VALID_UUID, {
        meet_link_mode: 'manual',
        meet_url: 'https://evil.com/abc-defg-hij'
      })
    ).rejects.toThrow(/https:\/\/meet\.google\.com/)

    expect(mockNetFetch).not.toHaveBeenCalled()

    await expect(
      handlers.get('meetings:create')!({
        title: 'Manual Valid',
        meet_link_mode: 'manual',
        meet_url: 'https://meet.google.com/abc-defg-hij',
        start_at: FUTURE_START,
        end_at: FUTURE_END,
        audience_type: 'all'
      })
    ).resolves.toBeDefined()
    expect(mockNetFetch).toHaveBeenCalledTimes(1)
  })

  it('meetings:join opens only validated Meet URL via shell.openExternal, never returns URL, and handles not_open_yet', async () => {
    const handlers = new Map<string, (...args: unknown[]) => Promise<unknown>>()
    registerMeetingIpcHandlers((ch, fn) => {
      handlers.set(ch, (...args: unknown[]) => fn({} as Electron.IpcMainInvokeEvent, ...args))
    })

    // 1. Valid join -> shell.openExternal called, returns { opened: true } without meet_url
    const ok = (await handlers.get('meetings:join')!(VALID_UUID)) as Record<string, unknown>
    expect(ok).toEqual({ opened: true })
    expect('meet_url' in ok).toBe(false)
    expect(mockOpenExternal).toHaveBeenCalledWith('https://meet.google.com/abc-defg-hij')

    // 2. Server returns unsafe URL -> rejected, shell.openExternal NOT called
    mockOpenExternal.mockClear()
    mockNetFetch.mockResolvedValueOnce(jsonResponse({ meet_url: 'https://evil.com/phish' }))
    await expect(handlers.get('meetings:join')!(VALID_UUID)).rejects.toThrow(/Invalid meeting link/)
    expect(mockOpenExternal).not.toHaveBeenCalled()

    // 3. Server returns 403 not_open_yet -> returns { opened: false, error: 'not_open_yet', opens_at, server_now }
    const nowIso = new Date().toISOString()
    mockNetFetch.mockResolvedValueOnce(
      jsonResponse({ error: 'not_open_yet', opens_at: FUTURE_START, server_now: nowIso }, 403)
    )
    const early = await handlers.get('meetings:join')!(VALID_UUID)
    expect(early).toEqual({
      opened: false,
      error: 'not_open_yet',
      opens_at: FUTURE_START,
      server_now: nowIso
    })
    expect(mockOpenExternal).not.toHaveBeenCalled()
  })

  it('broadcasts meetings:changed when notification socket receives link="meetings"', async () => {
    await startNotificationSocket()
    const handlers = mockSocketHandlers.get('notification:new') ?? []
    expect(handlers.length).toBeGreaterThan(0)
    handlers[0]({
      id: VALID_UUID,
      type: 'meeting',
      title: 'Standup',
      message: 'Open Meetings to join',
      link: 'meetings',
      sender_id: null,
      sender_name: null,
      read_at: null,
      created_at: '2026-12-21T10:00:00Z',
      unread_count: 1
    })
    expect(mockBroadcastToWindows).toHaveBeenCalledWith('meetings:changed')
  })
})
