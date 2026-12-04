import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  _setTokenStorageDepsForTest,
  isEncryptionAvailable,
  storeRefreshToken,
  getRefreshToken,
  clearRefreshToken
} from '../src/main/tokenStorage'
import {
  _setAuthDepsForTest,
  validateServerUrl,
  login,
  getAccessToken,
  forceRefreshAccessToken,
  restoreSessionOnLaunch,
  logout,
  changePassword,
  getAuthStatus,
  registerProjectsRefreshHook
} from '../src/main/auth'

const SECRET_PASSWORD = 'super-secret-password-1234'
const SECRET_ACCESS_1 = 'access-jwt-secret-11111'
const SECRET_ACCESS_2 = 'access-jwt-secret-22222'
const SECRET_REFRESH_1 = 'refresh-token-secret-11111'
const SECRET_REFRESH_2 = 'refresh-token-secret-22222'
const SECRET_NEW_PASSWORD = 'brand-new-password-5678'

describe('auth & tokenStorage unit tests', () => {
  let settingsStore: Record<string, string>
  let encryptionAvailable: boolean
  let activeTimerEntry: { user_id?: string | null; status?: string } | null
  let claimedUserIds: string[]
  let clearedCaches: number
  let emittedEvents: Array<{ channel: string; payload?: unknown }>
  let fetchMock: ReturnType<typeof vi.fn>
  let refreshHookCalls: number

  let logSpy: ReturnType<typeof vi.spyOn>
  let warnSpy: ReturnType<typeof vi.spyOn>
  let errorSpy: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    settingsStore = {}
    encryptionAvailable = true
    activeTimerEntry = null
    claimedUserIds = []
    clearedCaches = 0
    emittedEvents = []
    refreshHookCalls = 0

    logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
    warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

    _setTokenStorageDepsForTest({
      getSetting: (k, def) => settingsStore[k] ?? def,
      setSetting: (k, v) => {
        if (v === '') delete settingsStore[k]
        else settingsStore[k] = v
      },
      isEncryptionAvailable: () => encryptionAvailable,
      encryptString: (plain) => Buffer.from(`ENC(${plain})`, 'utf8'),
      decryptString: (buf) => {
        const text = buf.toString('utf8')
        if (!text.startsWith('ENC(') || !text.endsWith(')')) {
          throw new Error('Decryption failed')
        }
        return text.slice(4, -1)
      }
    })

    fetchMock = vi.fn()

    _setAuthDepsForTest({
      getSetting: (k, def) => settingsStore[k] ?? def,
      setSetting: (k, v) => {
        if (v === '') delete settingsStore[k]
        else settingsStore[k] = v
      },
      hasOpenTimer: () => activeTimerEntry !== null,
      claimLegacyEntries: (uid) => {
        claimedUserIds.push(uid)
      },
      clearProjectCache: () => {
        clearedCaches += 1
      },
      fetchFn: fetchMock as unknown as typeof fetch,
      emitEvent: (channel, payload) => {
        emittedEvents.push({ channel, payload })
      },
      now: () => 1_700_000_000_000,
      getHostname: () => 'test-workstation',
      getPlatform: () => 'win32'
    })

    registerProjectsRefreshHook(async () => {
      refreshHookCalls += 1
    })
  })

  afterEach(() => {
    const allLogs = [
      ...logSpy.mock.calls.flat(),
      ...warnSpy.mock.calls.flat(),
      ...errorSpy.mock.calls.flat()
    ]
      .map((item) => String(item))
      .join('\n')

    for (const secret of [
      SECRET_PASSWORD,
      SECRET_ACCESS_1,
      SECRET_ACCESS_2,
      SECRET_REFRESH_1,
      SECRET_REFRESH_2,
      SECRET_NEW_PASSWORD
    ]) {
      expect(allLogs).not.toContain(secret)
    }

    vi.restoreAllMocks()
    _setAuthDepsForTest(undefined)
    _setTokenStorageDepsForTest(undefined)
  })

  it('encrypts refresh token with safeStorage and refuses when unavailable', () => {
    expect(isEncryptionAvailable()).toBe(true)
    storeRefreshToken(SECRET_REFRESH_1)
    expect(settingsStore['refresh_token_enc']).toBeTruthy()
    expect(settingsStore['refresh_token_enc']).not.toContain(SECRET_REFRESH_1)
    expect(settingsStore['refresh_token']).toBeUndefined()
    expect(getRefreshToken()).toBe(SECRET_REFRESH_1)

    clearRefreshToken()
    expect(getRefreshToken()).toBeNull()

    encryptionAvailable = false
    expect(isEncryptionAvailable()).toBe(false)
    const encFail = storeRefreshToken(SECRET_REFRESH_1)
    expect(encFail.success).toBe(false)
    expect(encFail.error).toMatch(/unavailable/i)
  })

  it('validates server URLs: HTTPS required for non-localhost, HTTP allowed for localhost/127.0.0.1', () => {
    expect(validateServerUrl('http://localhost:3000/').url).toBe('http://localhost:3000')
    expect(validateServerUrl('http://127.0.0.1:4000').url).toBe('http://127.0.0.1:4000')
    expect(validateServerUrl('https://sync.example.com/').url).toBe('https://sync.example.com')

    expect(validateServerUrl('http://sync.example.com').valid).toBe(false)
    expect(validateServerUrl('ftp://localhost:3000').valid).toBe(false)
    expect(validateServerUrl('not-a-url').valid).toBe(false)
  })

  it('login stores encrypted refresh token + user metadata, keeps access token in memory only, claims legacy entries, and refreshes projects', async () => {
    fetchMock.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
        access_token: SECRET_ACCESS_1,
        refresh_token: SECRET_REFRESH_1,
        expires_in: 900,
        user: {
          id: 'user-1',
          email: 'alice@example.com',
          name: 'Alice',
          role: 'user',
          must_change_password: false
        },
        device_id: 'dev-1'
      })
    })

    const res = await login('http://localhost:3000', 'Alice@Example.com', SECRET_PASSWORD)
    expect(res.success).toBe(true)
    expect(res.status?.authenticated).toBe(true)
    expect(res.status?.user).toEqual({
      id: 'user-1',
      email: 'alice@example.com',
      name: 'Alice',
      role: 'user'
    })

    // Access token never in settingsStore; refresh token only encrypted
    const allStoredValues = Object.values(settingsStore).join('|')
    expect(allStoredValues).not.toContain(SECRET_ACCESS_1)
    expect(allStoredValues).not.toContain(SECRET_REFRESH_1)
    expect(allStoredValues).not.toContain(SECRET_PASSWORD)
    expect(getRefreshToken()).toBe(SECRET_REFRESH_1)
    expect(settingsStore['current_user_id']).toBe('user-1')
    expect(claimedUserIds).toEqual(['user-1'])
    expect(refreshHookCalls).toBe(1)

    // Subsequent getAccessToken uses in-memory token without refresh
    expect(await getAccessToken()).toBe(SECRET_ACCESS_1)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('handles wrong password (401) and network error on login without saving session', async () => {
    fetchMock.mockResolvedValueOnce({
      ok: false,
      status: 401,
      json: async () => ({ error: 'Invalid email or password' })
    })

    const badRes = await login('http://localhost:3000', 'alice@example.com', SECRET_PASSWORD)
    expect(badRes.success).toBe(false)
    expect(badRes.error).toMatch(/invalid/i)
    expect(getAuthStatus().authenticated).toBe(false)
    expect(getRefreshToken()).toBeNull()

    fetchMock.mockRejectedValueOnce(new Error('ECONNREFUSED'))
    const netRes = await login('http://localhost:3000', 'alice@example.com', SECRET_PASSWORD)
    expect(netRes.success).toBe(false)
    expect(netRes.error).toMatch(/reach server/i)
    expect(getAuthStatus().authenticated).toBe(false)
  })

  it('single-flights 5 concurrent getAccessToken() calls and persists rotated refresh token before next use', async () => {
    // Seed a stored user + encrypted refresh token with no in-memory access token
    settingsStore['current_user_id'] = 'user-1'
    settingsStore['current_user_email'] = 'alice@example.com'
    settingsStore['current_user_name'] = 'Alice'
    settingsStore['current_user_role'] = 'user'
    storeRefreshToken(SECRET_REFRESH_1)

    let refreshCount = 0
    fetchMock.mockImplementation(async (_url: string, init?: RequestInit) => {
      refreshCount += 1
      const body = JSON.parse(String(init?.body || '{}'))
      if (refreshCount === 1) {
        expect(body.refresh_token).toBe(SECRET_REFRESH_1)
        await new Promise((r) => setTimeout(r, 15))
        return {
          ok: true,
          status: 200,
          json: async () => ({
            access_token: SECRET_ACCESS_1,
            refresh_token: SECRET_REFRESH_2,
            expires_in: 900
          })
        }
      }
      expect(body.refresh_token).toBe(SECRET_REFRESH_2)
      return {
        ok: true,
        status: 200,
        json: async () => ({
          access_token: SECRET_ACCESS_2,
          refresh_token: SECRET_REFRESH_1,
          expires_in: 900
        })
      }
    })

    const results = await Promise.all([
      getAccessToken(),
      getAccessToken(),
      getAccessToken(),
      getAccessToken(),
      getAccessToken()
    ])

    expect(results).toEqual([
      SECRET_ACCESS_1,
      SECRET_ACCESS_1,
      SECRET_ACCESS_1,
      SECRET_ACCESS_1,
      SECRET_ACCESS_1
    ])
    expect(refreshCount).toBe(1)
    expect(getRefreshToken()).toBe(SECRET_REFRESH_2)

    const forced = await forceRefreshAccessToken()
    expect(forced).toBe(SECRET_ACCESS_2)
    expect(refreshCount).toBe(2)
  })

  it('preserves cached session on refresh network error, and marks sessionExpired on 401 without clearing local user data', async () => {
    fetchMock.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
        access_token: SECRET_ACCESS_1,
        refresh_token: SECRET_REFRESH_1,
        expires_in: 900,
        user: {
          id: 'user-1',
          email: 'alice@example.com',
          name: 'Alice',
          role: 'user',
          must_change_password: false
        }
      })
    })
    await login('http://localhost:3000', 'alice@example.com', SECRET_PASSWORD)

    // Simulate app relaunch (clear in-memory accessToken by re-initializing deps while keeping settingsStore)
    _setAuthDepsForTest({
      getSetting: (k, def) => settingsStore[k] ?? def,
      setSetting: (k, v) => {
        if (v === '') delete settingsStore[k]
        else settingsStore[k] = v
      },
      hasOpenTimer: () => activeTimerEntry !== null,
      claimLegacyEntries: (uid) => {
        claimedUserIds.push(uid)
      },
      clearProjectCache: () => {
        clearedCaches += 1
      },
      fetchFn: fetchMock as unknown as typeof fetch,
      emitEvent: (channel, payload) => {
        emittedEvents.push({ channel, payload })
      },
      now: () => 1_700_000_000_000,
      getHostname: () => 'test-workstation',
      getPlatform: () => 'win32'
    })

    fetchMock.mockRejectedValueOnce(new Error('ETIMEDOUT'))
    await restoreSessionOnLaunch()
    expect(getAuthStatus().authenticated).toBe(true)
    expect(getAuthStatus().sessionExpired).toBe(false)
    expect(getRefreshToken()).toBe(SECRET_REFRESH_1)

    fetchMock.mockResolvedValueOnce({
      ok: false,
      status: 401,
      json: async () => ({ error: 'Token revoked' })
    })
    await expect(forceRefreshAccessToken()).rejects.toThrow(/401|expired/i)
    expect(getAuthStatus().authenticated).toBe(false)
    expect(getAuthStatus().sessionExpired).toBe(true)
    expect(getRefreshToken()).toBeNull()
    expect(settingsStore['current_user_id']).toBe('user-1')
    expect(emittedEvents.some((e) => e.channel === 'auth:unauthorized')).toBe(true)
  })

  it('blocks logout and different-user login while a timer is running or paused', async () => {
    fetchMock.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
        access_token: SECRET_ACCESS_1,
        refresh_token: SECRET_REFRESH_1,
        expires_in: 900,
        user: {
          id: 'user-1',
          email: 'alice@example.com',
          name: 'Alice',
          role: 'user',
          must_change_password: false
        }
      })
    })
    await login('http://localhost:3000', 'alice@example.com', SECRET_PASSWORD)

    activeTimerEntry = { user_id: 'user-1', status: 'running' }

    const blockedLogout = await logout()
    expect(blockedLogout.success).toBe(false)
    expect(blockedLogout.error).toMatch(/stop the timer/i)
    expect(getAuthStatus().authenticated).toBe(true)

    fetchMock.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
        access_token: SECRET_ACCESS_2,
        refresh_token: SECRET_REFRESH_2,
        expires_in: 900,
        user: {
          id: 'user-2',
          email: 'bob@example.com',
          name: 'Bob',
          role: 'user',
          must_change_password: false
        }
      })
    })
    const blockedSwitch = await login('http://localhost:3000', 'bob@example.com', SECRET_PASSWORD)
    expect(blockedSwitch.success).toBe(false)
    expect(blockedSwitch.error).toMatch(/stop the timer/i)
    expect(fetchMock).toHaveBeenCalledTimes(2)

    // When timer stops, logout succeeds and clears session + project cache
    activeTimerEntry = null
    fetchMock.mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({}) })
    const okLogout = await logout()
    expect(okLogout.success).toBe(true)
    expect(getAuthStatus().authenticated).toBe(false)
    expect(getAuthStatus().user).toBeNull()
    expect(getRefreshToken()).toBeNull()
    expect(clearedCaches).toBe(1)
  })

  it('changePassword updates must_change_password flag on success', async () => {
    fetchMock.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
        access_token: SECRET_ACCESS_1,
        refresh_token: SECRET_REFRESH_1,
        expires_in: 900,
        user: {
          id: 'user-1',
          email: 'alice@example.com',
          name: 'Alice',
          role: 'user',
          must_change_password: true
        }
      })
    })
    await login('http://localhost:3000', 'alice@example.com', SECRET_PASSWORD)
    expect(getAuthStatus().mustChangePassword).toBe(true)

    fetchMock.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({ success: true })
    })
    const res = await changePassword(SECRET_PASSWORD, SECRET_NEW_PASSWORD)
    expect(res.success).toBe(true)
    expect(getAuthStatus().mustChangePassword).toBe(false)
  })

  it('normalizes legacy cached "employee" role to "user" on read without logging out', async () => {
    storeRefreshToken(SECRET_REFRESH_1)
    settingsStore['auth_user'] = JSON.stringify({
      id: 'legacy-u-1',
      email: 'legacy@example.com',
      name: 'Legacy User',
      role: 'employee',
      mustChangePassword: false
    })

    const status = getAuthStatus()
    expect(status.authenticated).toBe(true)
    expect(status.user).toEqual({
      id: 'legacy-u-1',
      email: 'legacy@example.com',
      name: 'Legacy User',
      role: 'user'
    })
  })
})
