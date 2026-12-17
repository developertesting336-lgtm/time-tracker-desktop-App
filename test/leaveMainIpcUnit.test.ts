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

import * as loggerModule from '../src/main/logger'
import { redactSensitive } from '../src/main/logger'
import { createIpcHandler } from '../src/main/ipcHelper'
import { LeaveApiError } from '../src/main/services/leaveService'
import {
  LEAVE_CHANNEL_ROLES,
  LeaveIpcChannel,
  registerLeaveIpcHandlers
} from '../src/main/services/leaveIpc'
import {
  startLeaveRefreshScheduler,
  stopLeaveRefreshScheduler
} from '../src/main/services/leaveService'

type AuthRoleOrAnon = 'super_admin' | 'admin' | 'manager' | 'user' | 'unauthenticated'

const TYPE_UUID = '11111111-1111-4111-8111-111111111111'
const USER_UUID = '22222222-2222-4222-8222-222222222222'
const REQ_UUID = '33333333-3333-4333-8333-333333333333'
const HOL_UUID = '44444444-4444-4444-8444-444444444444'

const CHANNEL_ARGS: Record<LeaveIpcChannel, unknown[]> = {
  'leave:getTypes': [],
  'leave:updatePolicy': [
    TYPE_UUID,
    {
      yearly_quota: 12,
      allow_half_day: true,
      max_consecutive_days: null,
      min_notice_days: 0,
      carry_forward_max: 5,
      reason_required: true
    }
  ],
  'leave:getMyBalances': [2026],
  'leave:listTeamBalances': [{ year: 2026 }],
  'leave:teamBalances': [{ year: 2026, page: 1, page_size: 10 }],
  'leave:allocatePreview': [{ year: 2026 }],
  'leave:allocate': [{ year: 2026 }],
  'leave:adjustBalance': [
    { user_id: USER_UUID, leave_type_id: TYPE_UUID, year: 2026, adjustment_delta: 1 }
  ],
  'leave:rollover': [{ from_year: 2026, to_year: 2027 }],
  'leave:listMine': [{ year: 2026 }],
  'leave:preview': [
    {
      leave_type_id: TYPE_UUID,
      start_date: '2026-12-20',
      end_date: '2026-12-20'
    }
  ],
  'leave:apply': [
    {
      leave_type_id: TYPE_UUID,
      start_date: '2026-12-20',
      end_date: '2026-12-20',
      reason: 'Family event'
    }
  ],
  'leave:listTeamRequests': [{ year: 2026 }],
  'leave:approve': [REQ_UUID, 'Approved'],
  'leave:reject': [REQ_UUID, 'Rejected'],
  'leave:cancel': [REQ_UUID],
  'leave:getCalendar': [{ from: '2026-12-01', to: '2026-12-31' }],
  'holidays:list': [2026],
  'holidays:create': [{ holiday_date: '2026-12-25', name: 'Christmas' }],
  'holidays:update': [HOL_UUID, { holiday_date: '2026-12-25', name: 'Christmas' }],
  'holidays:delete': [HOL_UUID],
  'holidays:bulkDelete': [{ holiday_ids: [HOL_UUID] }]
}

const MUTATING_CHANNELS = new Set<LeaveIpcChannel>([
  'leave:updatePolicy',
  'leave:allocate',
  'leave:adjustBalance',
  'leave:rollover',
  'leave:apply',
  'leave:approve',
  'leave:reject',
  'leave:cancel',
  'holidays:create',
  'holidays:update',
  'holidays:delete',
  'holidays:bulkDelete'
])

describe('leave Main IPC role matrix & service behavior', () => {
  const handlers = new Map<string, (_event: unknown, ...args: unknown[]) => Promise<unknown>>()

  beforeEach(() => {
    vi.clearAllMocks()
    handlers.clear()
    mockIsOnline.mockReturnValue(true)
    mockNetFetch.mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ items: [], ok: true })
    })
    registerLeaveIpcHandlers((channel, handler) => {
      handlers.set(channel, handler as (_event: unknown, ...args: unknown[]) => Promise<unknown>)
    })
  })

  afterEach(() => {
    stopLeaveRefreshScheduler()
    vi.useRealTimers()
  })

  const roles: AuthRoleOrAnon[] = ['super_admin', 'admin', 'manager', 'user', 'unauthenticated']
  const allChannels = Object.keys(LEAVE_CHANNEL_ROLES) as LeaveIpcChannel[]
  const matrixCases = allChannels.flatMap((channel) =>
    roles.map((role) => ({
      channel,
      role,
      allowed:
        role !== 'unauthenticated' &&
        (LEAVE_CHANNEL_ROLES[channel] as readonly string[]).includes(role)
    }))
  )

  it.each(matrixCases)(
    '$channel with role=$role -> allowed=$allowed (zero HTTP calls when denied)',
    async ({ channel, role, allowed }) => {
      if (role === 'unauthenticated') {
        mockGetAuthStatus.mockReturnValue({ authenticated: false, user: null })
      } else {
        mockGetAuthStatus.mockReturnValue({ authenticated: true, user: { id: 'u-1', role } })
      }

      const handler = handlers.get(channel)
      expect(handler).toBeDefined()
      const args = CHANNEL_ARGS[channel]

      if (!allowed) {
        await expect(handler!({}, ...args)).rejects.toThrow(/Forbidden/)
        expect(mockNetFetch).not.toHaveBeenCalled()
        expect(mockBroadcastToWindows).not.toHaveBeenCalled()
      } else {
        await expect(handler!({}, ...args)).resolves.toBeDefined()
        expect(mockNetFetch).toHaveBeenCalledTimes(1)
        if (MUTATING_CHANNELS.has(channel)) {
          expect(mockBroadcastToWindows).toHaveBeenCalledWith('leave:changed')
        } else {
          expect(mockBroadcastToWindows).not.toHaveBeenCalled()
        }
      }
    }
  )

  it('surfaces a clear offline error without queueing when net.fetch fails', async () => {
    mockGetAuthStatus.mockReturnValue({ authenticated: true, user: { id: 'u-1', role: 'user' } })
    mockNetFetch.mockRejectedValueOnce(new Error('net::ERR_INTERNET_DISCONNECTED'))

    const handler = handlers.get('leave:apply')!
    await expect(handler({}, ...CHANNEL_ARGS['leave:apply'])).rejects.toThrow(
      /Unable to reach server/
    )
    expect(mockBroadcastToWindows).not.toHaveBeenCalled()
  })

  it('rejects invalid UUID, year, and date inputs in Main before any HTTP call', async () => {
    mockGetAuthStatus.mockReturnValue({ authenticated: true, user: { id: 'u-1', role: 'super_admin' } })

    await expect(handlers.get('leave:cancel')!({}, 'not-a-uuid')).rejects.toThrow(/Invalid leave request ID/)
    await expect(handlers.get('leave:getMyBalances')!({}, 1999)).rejects.toThrow(/Invalid year/)
    await expect(
      handlers.get('leave:getCalendar')!({}, { from: '2026/12/01', to: '2026-12-31' })
    ).rejects.toThrow(/Invalid from/)
    expect(mockNetFetch).not.toHaveBeenCalled()
  })

  it('redacts exact reason, review_note, and adjustment_note keys in logger.redactSensitive without redacting pauseReason', () => {
    const out = redactSensitive({
      request_id: 'req-1',
      pauseReason: 'idle',
      reason: 'Private medical detail',
      review_note: 'Private manager note',
      adjustment_note: 'Private adjustment note',
      search: 'alice@example.com'
    }) as Record<string, unknown>

    expect(out.request_id).toBe('req-1')
    expect(out.pauseReason).toBe('idle')
    expect(out.reason).toBe('[REDACTED]')
    expect(out.review_note).toBe('[REDACTED]')
    expect(out.adjustment_note).toBe('[REDACTED]')
    expect(out.search).toBe('[REDACTED]')
  })

  it('broadcasts leave:changed on startup and every 5 minutes while authenticated & online, and stops on logout', () => {
    vi.useFakeTimers()
    mockGetAuthStatus.mockReturnValue({ authenticated: true, user: { id: 'u-1', role: 'user' } })
    mockIsOnline.mockReturnValue(true)

    startLeaveRefreshScheduler()
    expect(mockBroadcastToWindows).toHaveBeenCalledTimes(1)
    expect(mockBroadcastToWindows).toHaveBeenCalledWith('leave:changed')

    vi.advanceTimersByTime(5 * 60 * 1000)
    expect(mockBroadcastToWindows).toHaveBeenCalledTimes(2)

    // Offline skips broadcast
    mockIsOnline.mockReturnValue(false)
    vi.advanceTimersByTime(5 * 60 * 1000)
    expect(mockBroadcastToWindows).toHaveBeenCalledTimes(2)

    // Logout / stop clears interval
    mockIsOnline.mockReturnValue(true)
    stopLeaveRefreshScheduler()
    vi.advanceTimersByTime(10 * 60 * 1000)
    expect(mockBroadcastToWindows).toHaveBeenCalledTimes(2)
  })

  it('hard-codes dry_run=true on leave:allocatePreview and dry_run=false on leave:allocate regardless of renderer input', async () => {
    mockGetAuthStatus.mockReturnValue({ authenticated: true, user: { id: 'u-1', role: 'admin' } })

    await handlers.get('leave:allocatePreview')!({}, { year: 2026, dry_run: false })
    const previewCall = mockNetFetch.mock.calls[0]
    expect(JSON.parse(String((previewCall[1] as RequestInit).body)).dry_run).toBe(true)

    await handlers.get('leave:allocate')!({}, { year: 2026, dry_run: true })
    const commitCall = mockNetFetch.mock.calls[1]
    expect(JSON.parse(String((commitCall[1] as RequestInit).body)).dry_run).toBe(false)
  })

  it('rejects force=true on leave:adjustBalance for admin in Main before any HTTP call, and allows for super_admin', async () => {
    mockGetAuthStatus.mockReturnValue({ authenticated: true, user: { id: 'u-1', role: 'admin' } })
    await expect(
      handlers.get('leave:adjustBalance')!(
        {},
        {
          user_id: USER_UUID,
          leave_type_id: TYPE_UUID,
          year: 2026,
          adjustment_delta: -5,
          force: true
        }
      )
    ).rejects.toThrow(/Forbidden: only super_admin/)
    expect(mockNetFetch).not.toHaveBeenCalled()

    mockGetAuthStatus.mockReturnValue({
      authenticated: true,
      user: { id: 'u-1', role: 'super_admin' }
    })
    await expect(
      handlers.get('leave:adjustBalance')!(
        {},
        {
          user_id: USER_UUID,
          leave_type_id: TYPE_UUID,
          year: 2026,
          adjustment_delta: -5,
          force: true
        }
      )
    ).resolves.toBeDefined()
    expect(mockNetFetch).toHaveBeenCalledTimes(1)
  })

  it('rejects invalid page_size, page, and search length on leave:teamBalances before HTTP call', async () => {
    mockGetAuthStatus.mockReturnValue({ authenticated: true, user: { id: 'u-1', role: 'admin' } })
    await expect(
      handlers.get('leave:teamBalances')!({}, { year: 2026, page_size: 51 })
    ).rejects.toThrow(/Invalid page_size/)
    await expect(
      handlers.get('leave:teamBalances')!({}, { year: 2026, page: 0 })
    ).rejects.toThrow(/Invalid page/)
    await expect(
      handlers.get('leave:teamBalances')!({}, { year: 2026, search: 'a'.repeat(101) })
    ).rejects.toThrow(/Invalid search/)
    expect(mockNetFetch).not.toHaveBeenCalled()
  })

  it('validates holidays:create range, holidays:update, and holidays:delete before HTTP call', async () => {
    mockGetAuthStatus.mockReturnValue({ authenticated: true, user: { id: 'u-1', role: 'admin' } })

    await expect(
      handlers.get('holidays:create')!({}, {
        holiday_date: '2026-12-25',
        start_date: '2026-12-25',
        end_date: '2026-12-26',
        name: 'Both'
      })
    ).rejects.toThrow(/not both/)
    await expect(
      handlers.get('holidays:create')!({}, { name: 'Neither' })
    ).rejects.toThrow(/Provide holiday_date/)
    await expect(
      handlers.get('holidays:create')!({}, {
        start_date: '2026-12-26',
        end_date: '2026-12-25',
        name: 'Inverted'
      })
    ).rejects.toThrow(/on or after start_date/)
    await expect(
      handlers.get('holidays:create')!({}, {
        start_date: '2026-01-01',
        end_date: '2026-02-05',
        name: 'Too long'
      })
    ).rejects.toThrow(/exceed 31 days/)
    await expect(
      handlers.get('holidays:update')!({}, 'not-a-uuid', {
        holiday_date: '2026-12-25',
        name: 'Holiday'
      })
    ).rejects.toThrow(/Invalid holiday ID/)
    await expect(
      handlers.get('holidays:delete')!({}, HOL_UUID, { dry_run: 'yes' })
    ).rejects.toThrow(/Invalid dry_run/)
    await expect(
      handlers.get('holidays:create')!({}, {
        holiday_date: '2026-12-25',
        skip_existing: true,
        name: 'Single with skip'
      })
    ).rejects.toThrow(/date range creation/)
    await expect(
      handlers.get('holidays:create')!({}, {
        start_date: '2026-12-25',
        end_date: '2026-12-26',
        skip_existing: 'yes',
        name: 'Bad skip type'
      })
    ).rejects.toThrow(/Invalid skip_existing/)
    await expect(
      handlers.get('holidays:bulkDelete')!({}, { holiday_ids: [] })
    ).rejects.toThrow(/Invalid holiday_ids/)
    await expect(
      handlers.get('holidays:bulkDelete')!({}, { holiday_ids: ['not-a-uuid'] })
    ).rejects.toThrow(/Invalid holiday ID/)
    expect(mockNetFetch).not.toHaveBeenCalled()
  })

  it('createIpcHandler downgrades LeaveApiError 409 to warn without stack, keeps logError for 500 and 401, and rethrows', async () => {
    const warnSpy = vi.spyOn(loggerModule, 'logWarn').mockImplementation(() => {})
    const errSpy = vi.spyOn(loggerModule, 'logError').mockImplementation(() => {})

    const registered = new Map<string, (...args: unknown[]) => Promise<unknown>>()
    const handleIpc = createIpcHandler({
      handle: (channel, listener) => {
        registered.set(channel, (_event: unknown, ...a: unknown[]) =>
          Promise.resolve(listener({} as never, ...a))
        )
      }
    })

    handleIpc('test:409', () => {
      throw new LeaveApiError(409, 'Conflict')
    })
    handleIpc('test:500', () => {
      throw new LeaveApiError(500, 'Server down')
    })
    handleIpc('test:401', () => {
      throw new LeaveApiError(401, 'Unauthorized')
    })

    await expect(registered.get('test:409')!({})).rejects.toThrow('Conflict')
    expect(warnSpy).toHaveBeenCalledTimes(1)
    expect(errSpy).not.toHaveBeenCalled()

    await expect(registered.get('test:500')!({})).rejects.toThrow('Server down')
    expect(errSpy).toHaveBeenCalledTimes(1)

    await expect(registered.get('test:401')!({})).rejects.toThrow('Unauthorized')
    expect(errSpy).toHaveBeenCalledTimes(2)

    warnSpy.mockRestore()
    errSpy.mockRestore()
  })
})
