import { describe, it, expect, vi, beforeEach } from 'vitest'

// Mock electron and db/tokenStorage so tests run without better-sqlite3 or Electron runtime
vi.mock('electron', () => ({
  net: { fetch: vi.fn() },
  app: { isPackaged: false, getPath: () => '.' },
  BrowserWindow: { getAllWindows: () => [] },
  safeStorage: { isEncryptionAvailable: () => false, encryptString: (s: string) => Buffer.from(s), decryptString: (b: Buffer) => b.toString() },
  desktopCapturer: { getSources: vi.fn(async () => []) },
  screen: { getCursorScreenPoint: () => ({ x: 0, y: 0 }), getDisplayNearestPoint: () => null, getPrimaryDisplay: () => ({ id: 1, size: { width: 1280, height: 720 } }) },
  dialog: { showSaveDialog: vi.fn() }
}))

const mockSettings = new Map<string, string>()
let mockRefreshToken: string | null = null

vi.mock('../src/main/db', () => ({
  claimLegacyEntriesForUser: vi.fn(),
  clearServerProjectCache: vi.fn(),
  getActiveOrPausedEntry: vi.fn(() => null),
  getSetting: vi.fn((k: string, def: string) => mockSettings.get(k) ?? def),
  setSetting: vi.fn((k: string, v: string) => {
    mockSettings.set(k, v)
  }),
  getPendingEntriesForSync: vi.fn(() => []),
  markEntriesSynced: vi.fn(),
  markEntriesFailed: vi.fn(),
  getPendingInputBuckets: vi.fn(() => []),
  markInputBucketsSynced: vi.fn(),
  markInputBucketsFailed: vi.fn(),
  getSyncStats: vi.fn(() => ({ pendingCount: 0, failedCount: 0, syncedCount: 0, lastSyncedAt: null })),
  upsertServerProjects: vi.fn(),
  getSelectableProjects: vi.fn(() => [])
}))

vi.mock('../src/main/tokenStorage', () => ({
  clearDeviceToken: vi.fn(),
  clearRefreshToken: vi.fn(() => {
    mockRefreshToken = null
  }),
  getRefreshToken: vi.fn(() => mockRefreshToken),
  isEncryptionAvailable: vi.fn(() => true),
  storeRefreshToken: vi.fn((tok: string) => {
    mockRefreshToken = tok
    return { success: true }
  })
}))

vi.mock('../src/main/timerService', () => ({
  onEntryFinalized: vi.fn(() => () => {}),
  onTimerStateChange: vi.fn(() => () => {}),
  getTimerState: vi.fn(() => ({ status: 'stopped', entryId: null }))
}))

import {
  _setAuthDepsForTest,
  forceRefreshAccessToken,
  getAuthStatus,
  login,
  markAccountBlocked,
  registerAccountBlockedHook,
  registerLoginSuccessHook
} from '../src/main/auth'
import { _setSyncWorkerDepsForTest, runSync } from '../src/main/syncWorker'
import {
  _setSuperAdminServiceDepsForTest,
  fetchSuperAdminDashboard,
  fetchSuperAdminUsers
} from '../src/main/superAdminService'

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' }
  })
}

describe('Phase 3 desktop blocked handling, re-login, syncWorker & superAdminService', () => {
  beforeEach(() => {
    mockSettings.clear()
    mockRefreshToken = null
    _setAuthDepsForTest()
    _setSyncWorkerDepsForTest()
    _setSuperAdminServiceDepsForTest()
  })

  it('handles login 403 ACCOUNT_BLOCKED: clears tokens, fires auth:blocked once, returns blocked message', async () => {
    const events: string[] = []
    const onBlockedHook = vi.fn()
    mockRefreshToken = 'old-refresh'

    _setAuthDepsForTest({
      fetchFn: vi.fn(async () =>
        jsonResponse(403, { code: 'ACCOUNT_BLOCKED', error: 'Account is blocked' })
      ),
      emitEvent: (ch) => events.push(ch)
    })
    registerAccountBlockedHook(onBlockedHook)

    const res = await login('http://localhost:3000', 'emp@test.local', 'password123456')
    expect(res).toEqual({
      success: false,
      error: 'Your account is blocked. Contact your administrator.'
    })
    expect(mockRefreshToken).toBeNull()
    expect(getAuthStatus().blocked).toBe(true)
    expect(events).toContain('auth:blocked')
    expect(onBlockedHook).toHaveBeenCalledTimes(1)
  })

  it('clears blocked flag and triggers onLoginSuccess on subsequent successful login', async () => {
    const onLoginSuccess = vi.fn()
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResponse(403, { code: 'ACCOUNT_BLOCKED', error: 'Account is blocked' })
      )
      .mockResolvedValueOnce(
        jsonResponse(200, {
          access_token: 'acc-1',
          refresh_token: 'ref-1',
          expires_in: 900,
          device_id: 'dev-1',
          user: {
            id: 'u-1',
            email: 'emp@test.local',
            name: 'Emp',
            role: 'employee',
            must_change_password: false
          }
        })
      )

    _setAuthDepsForTest({
      fetchFn: fetchMock,
      emitEvent: () => {}
    })
    registerLoginSuccessHook(onLoginSuccess)

    const blockedRes = await login('http://localhost:3000', 'emp@test.local', 'password123456')
    expect(blockedRes.success).toBe(false)
    expect(getAuthStatus().blocked).toBe(true)

    const okRes = await login('http://localhost:3000', 'emp@test.local', 'password123456')
    expect(okRes.success).toBe(true)
    expect(getAuthStatus().blocked).toBe(false)
    expect(onLoginSuccess).toHaveBeenCalledTimes(1)
  })

  it('handles refresh 403 ACCOUNT_BLOCKED without loop and treats other 403s as normal failure', async () => {
    const events: string[] = []
    mockRefreshToken = 'ref-token'
    _setAuthDepsForTest({
      fetchFn: vi.fn(async () =>
        jsonResponse(403, { code: 'ACCOUNT_BLOCKED', error: 'Account is blocked' })
      ),
      emitEvent: (ch) => events.push(ch)
    })

    await expect(forceRefreshAccessToken()).rejects.toThrow('Account is blocked')
    expect(events).toContain('auth:blocked')
    expect(mockRefreshToken).toBeNull()

    // Different 403 (no ACCOUNT_BLOCKED code) must NOT trigger blocked handling
    const eventsOther: string[] = []
    mockRefreshToken = 'ref-token-2'
    _setAuthDepsForTest({
      fetchFn: vi.fn(async () =>
        jsonResponse(403, { error: 'Super admin feature is disabled' })
      ),
      emitEvent: (ch) => eventsOther.push(ch)
    })

    await expect(forceRefreshAccessToken()).rejects.toThrow('Refresh failed with HTTP 403')
    expect(eventsOther).not.toContain('auth:blocked')
    expect(getAuthStatus().blocked).toBe(false)
    expect(mockRefreshToken).toBe('ref-token-2')
  })

  it('markAccountBlocked is idempotent (fires hook and auth:blocked exactly once)', () => {
    const events: string[] = []
    const onBlockedHook = vi.fn()
    _setAuthDepsForTest({ emitEvent: (ch) => events.push(ch) })
    registerAccountBlockedHook(onBlockedHook)

    markAccountBlocked()
    markAccountBlocked()
    markAccountBlocked()

    expect(onBlockedHook).toHaveBeenCalledTimes(1)
    expect(events.filter((e) => e === 'auth:blocked')).toHaveLength(1)
  })

  it('syncWorker stops on 403 ACCOUNT_BLOCKED without scheduling retries, while other 403s behave as before', async () => {
    const markBlocked = vi.fn()
    const pendingEntry = [
      {
        id: 'e-1',
        project_id: null,
        started_at: 1000,
        ended_at: 2000,
        duration_ms: 1000,
        accumulated_ms: 1000,
        status: 'stopped',
        pause_reason: null,
        idle_seconds: 0,
        created_at: 1000,
        updated_at: 2000,
        segments: []
      }
    ]

    _setSyncWorkerDepsForTest({
      getAuthStatus: () => ({ authenticated: true, user: { id: 'u-1' } }),
      getServerUrl: () => 'http://localhost:3000',
      getAccessToken: async () => 'tok',
      getPendingClosedEntries: () => pendingEntry as any,
      getPendingInputBuckets: () => [],
      markAccountBlocked: markBlocked,
      fetchFn: vi.fn(async () =>
        jsonResponse(403, { code: 'ACCOUNT_BLOCKED', error: 'Account is blocked' })
      ),
      broadcastSyncState: () => {}
    })

    await runSync()
    expect(markBlocked).toHaveBeenCalledTimes(1)

    // Other 403 keeps old behavior (does not call markAccountBlocked)
    const markBlockedOther = vi.fn()
    _setSyncWorkerDepsForTest({
      getAuthStatus: () => ({ authenticated: true, user: { id: 'u-1' } }),
      getServerUrl: () => 'http://localhost:3000',
      getAccessToken: async () => 'tok',
      getPendingClosedEntries: () => pendingEntry as any,
      getPendingInputBuckets: () => [],
      markAccountBlocked: markBlockedOther,
      fetchFn: vi.fn(async () => jsonResponse(403, { error: 'Forbidden' })),
      broadcastSyncState: () => {}
    })

    await runSync()
    expect(markBlockedOther).not.toHaveBeenCalled()
  })

  it('superAdminService refuses non-super_admin roles and validates UUIDs / limit', async () => {
    for (const role of ['admin', 'manager', 'employee'] as const) {
      _setSuperAdminServiceDepsForTest({
        getAuthStatus: () => ({
          authenticated: true,
          user: { id: 'u-1', email: 'u@test.local', name: 'U', role },
          mustChangePassword: false,
          serverUrl: 'http://localhost:3000',
          sessionExpired: false,
          encryptionAvailable: true
        })
      })
      const res = await fetchSuperAdminDashboard()
      expect(res.ok).toBe(false)
      if (!res.ok) {
        expect(res.error.status).toBe(403)
      }
    }

    _setSuperAdminServiceDepsForTest({
      getAuthStatus: () => ({
        authenticated: true,
        user: { id: 'u-1', email: 'sa@test.local', name: 'SA', role: 'super_admin' },
        mustChangePassword: false,
        serverUrl: 'http://localhost:3000',
        sessionExpired: false,
        encryptionAvailable: true
      })
    })
    await expect(fetchSuperAdminUsers({ limit: 101 })).rejects.toThrow('Invalid limit')
    await expect(fetchSuperAdminUsers({ admin_id: 'not-a-uuid' })).rejects.toThrow('Invalid admin_id')
  })
})
