import { describe, it, expect, vi, beforeEach } from 'vitest'

const mockSettings = new Map<string, string>()

vi.mock('electron', () => ({
  net: { fetch: vi.fn() },
  app: { isPackaged: false, getPath: () => '.' },
  BrowserWindow: { getAllWindows: () => [] },
  safeStorage: {
    isEncryptionAvailable: () => true,
    getSelectedStorageBackend: () => 'gnome_libsecret',
    encryptString: (s: string) => Buffer.from(`enc:${s}`),
    decryptString: (b: Buffer) => {
      const str = b.toString()
      if (!str.startsWith('enc:')) throw new Error('Decrypt failed')
      return str.slice(4)
    }
  }
}))

vi.mock('../src/main/db', () => ({
  claimLegacyEntriesForUser: vi.fn(),
  clearServerProjectCache: vi.fn(),
  getActiveOrPausedEntry: vi.fn(() => null),
  getSetting: vi.fn((k: string, def: string) => mockSettings.get(k) ?? def),
  setSetting: vi.fn((k: string, v: string) => {
    mockSettings.set(k, v)
  })
}))

import {
  _setTokenStorageDepsForTest,
  clearRefreshToken,
  getRefreshToken,
  isEncryptionAvailable,
  storeRefreshToken
} from '../src/main/tokenStorage'
import {
  _setAuthDepsForTest,
  fetchWithAuthAndRefresh,
  forceRefreshAccessToken,
  getAuthStatus,
  restoreSessionOnLaunch
} from '../src/main/auth'

describe('Persistent session & cross-platform tokenStorage', () => {
  beforeEach(() => {
    mockSettings.clear()
    _setTokenStorageDepsForTest()
    _setAuthDepsForTest({
      getSetting: (k, d) => mockSettings.get(k) ?? d,
      setSetting: (k, v) => {
        mockSettings.set(k, v)
      },
      emitEvent: vi.fn()
    })
  })

  it('treats Linux basic_text backend as unavailable, uses memory-only, and preserves existing encrypted setting', () => {
    mockSettings.set('refresh_token_enc', Buffer.from('enc:persisted-before-lock').toString('base64'))

    _setTokenStorageDepsForTest({
      getPlatform: () => 'linux',
      isEncryptionAvailable: () => true,
      getSelectedStorageBackend: () => 'basic_text',
      getSetting: (k, d) => mockSettings.get(k) ?? d,
      setSetting: (k, v) => mockSettings.set(k, v)
    })

    expect(isEncryptionAvailable()).toBe(false)
    // Keyring not unlocked yet -> returns null without deleting persisted encrypted value
    expect(getRefreshToken()).toBeNull()
    expect(mockSettings.get('refresh_token_enc')).toBeTruthy()

    // Login during this run uses memory-only without writing plaintext to disk
    const res = storeRefreshToken('mem-only-token')
    expect(res.success).toBe(false)
    expect(getRefreshToken()).toBe('mem-only-token')
    expect(mockSettings.get('refresh_token_enc')).not.toContain('mem-only-token')
  })

  it('deletes corrupt token when decryption throws while encryption is available', () => {
    mockSettings.set('refresh_token_enc', Buffer.from('corrupt-bytes').toString('base64'))
    _setTokenStorageDepsForTest({
      getPlatform: () => 'win32',
      isEncryptionAvailable: () => true,
      decryptString: () => {
        throw new Error('DPAPI decrypt error')
      },
      getSetting: (k, d) => mockSettings.get(k) ?? d,
      setSetting: (k, v) => mockSettings.set(k, v)
    })

    expect(getRefreshToken()).toBeNull()
    expect(mockSettings.get('refresh_token_enc')).toBe('')
  })

  it('preserves refresh token and keeps sessionExpired=false on transient network/proxy errors', async () => {
    mockSettings.set(
      'auth_user',
      JSON.stringify({
        id: 'u-1',
        email: 'user@example.com',
        name: 'Test User',
        role: 'employee',
        mustChangePassword: false
      })
    )
    storeRefreshToken('rt-initial')

    const fetchFn = vi.fn().mockRejectedValueOnce(new Error('ETIMEDOUT'))
    _setAuthDepsForTest({
      getSetting: (k, d) => mockSettings.get(k) ?? d,
      setSetting: (k, v) => mockSettings.set(k, v),
      emitEvent: vi.fn(),
      fetchFn
    })

    await expect(forceRefreshAccessToken()).rejects.toThrow('Cannot reach server to refresh session')
    expect(getRefreshToken()).toBe('rt-initial')
    expect(getAuthStatus().sessionExpired).toBe(false)
    expect(getAuthStatus().authenticated).toBe(true)

    // Non-JSON 403 (captive portal / proxy) is also transient
    fetchFn.mockResolvedValueOnce(
      new Response('<html>Proxy Blocked</html>', { status: 403, headers: { 'Content-Type': 'text/html' } })
    )
    await expect(forceRefreshAccessToken()).rejects.toThrow('Refresh failed with HTTP 403')
    expect(getRefreshToken()).toBe('rt-initial')
    expect(getAuthStatus().sessionExpired).toBe(false)
  })

  it('clears refresh token on terminal 401 or server 403 rejection', async () => {
    mockSettings.set(
      'auth_user',
      JSON.stringify({
        id: 'u-1',
        email: 'user@example.com',
        name: 'Test User',
        role: 'super_admin',
        mustChangePassword: false
      })
    )
    storeRefreshToken('rt-initial')

    const fetchFn = vi.fn().mockResolvedValueOnce(
      new Response(JSON.stringify({ code: 'ACCOUNT_DEACTIVATED', error: 'Account deactivated' }), {
        status: 403,
        headers: { 'Content-Type': 'application/json' }
      })
    )
    _setAuthDepsForTest({
      getSetting: (k, d) => mockSettings.get(k) ?? d,
      setSetting: (k, v) => mockSettings.set(k, v),
      emitEvent: vi.fn(),
      fetchFn
    })

    await expect(forceRefreshAccessToken()).rejects.toThrow('Session expired')
    expect(getRefreshToken()).toBeNull()
    expect(getAuthStatus().sessionExpired).toBe(true)
  })

  it('uses single-flight refresh rotation and fetchWithAuthAndRefresh never marks expired on transient failure', async () => {
    mockSettings.set(
      'auth_user',
      JSON.stringify({
        id: 'u-1',
        email: 'user@example.com',
        name: 'Test User',
        role: 'employee',
        mustChangePassword: false
      })
    )
    storeRefreshToken('rt-1')

    const fetchFn = vi.fn(async (url: string) => {
      if (url.endsWith('/api/auth/refresh')) {
        return new Response(
          JSON.stringify({
            access_token: 'at-2',
            refresh_token: 'rt-2',
            expires_in: 900
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 })
    })

    _setAuthDepsForTest({
      getSetting: (k, d) => mockSettings.get(k) ?? d,
      setSetting: (k, v) => mockSettings.set(k, v),
      emitEvent: vi.fn(),
      fetchFn
    })

    await restoreSessionOnLaunch()
    const [t1, t2] = await Promise.all([forceRefreshAccessToken(), forceRefreshAccessToken()])
    expect(t1).toBe('at-2')
    expect(t2).toBe('at-2')
    expect(getRefreshToken()).toBe('rt-2')

    // Verify fetchWithAuthAndRefresh does NOT call markSessionExpired when refresh hits a network error
    const markExpiredSpy = vi.fn()
    await expect(
      fetchWithAuthAndRefresh(
        'http://localhost:3000/api/reports/summary',
        { method: 'GET' },
        {
          getAccessToken: async () => 'at-stale',
          forceRefreshAccessToken: async () => {
            throw new Error('Cannot reach server to refresh session')
          },
          getAuthStatus: () => ({
            authenticated: true,
            user: { id: 'u-1', email: 'u@e.com', name: 'U', role: 'employee' },
            mustChangePassword: false,
            serverUrl: 'http://localhost:3000',
            sessionExpired: false,
            encryptionAvailable: true
          }),
          markSessionExpired: markExpiredSpy,
          fetchFn: async () => new Response(null, { status: 401 })
        }
      )
    ).rejects.toThrow('Cannot reach server')
    expect(markExpiredSpy).not.toHaveBeenCalled()

    clearRefreshToken()
  })
})
