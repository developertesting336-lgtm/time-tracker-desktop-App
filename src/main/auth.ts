// src/main/auth.ts
// User authentication, JWT access token memory cache, single-flight refresh rotation,
// and offline session restoration. Never logs or exposes tokens or passwords.

import { app, net } from 'electron'
import { broadcastToWindows } from './safeSend'
import * as os from 'os'
import { logError, logWarn } from './logger'
import {
  claimLegacyEntriesForUser,
  clearServerProjectCache,
  getActiveOrPausedEntry,
  getDb,
  getSetting,
  setSetting
} from './db'
import {
  clearDeviceToken,
  clearRefreshToken,
  getRefreshToken,
  isEncryptionAvailable,
  storeRefreshToken
} from './tokenStorage'

function isPackagedBuild(): boolean {
  try {
    return Boolean(app?.isPackaged)
  } catch {
    return false
  }
}

function resolveConfiguredServerUrl(): string {
  const raw =
    (import.meta as unknown as { env?: Record<string, string | undefined> })?.env
      ?.MAIN_VITE_SERVER_URL?.trim() ||
    process.env.MAIN_VITE_SERVER_URL?.trim() ||
    process.env.TIME_TRACKER_SERVER_URL?.trim() ||
    ''
  if (raw) {
    return raw.replace(/\/+$/, '')
  }
  return isPackagedBuild() ? '' : 'http://localhost:3000'
}

export const DEFAULT_SERVER_URL = resolveConfiguredServerUrl()
const SERVER_URL_KEY = 'sync_server_url'
const AUTH_USER_KEY = 'auth_user'
const CURRENT_USER_ID_KEY = 'current_user_id'
const DEVICE_ID_KEY = 'device_id'

export type UserRole = 'super_admin' | 'admin' | 'manager' | 'user'

// TODO(remove-after-release): remove legacy 'employee' -> 'user' cached-session normalization
function normalizeUserRole(role: string): UserRole {
  return role === 'employee' ? 'user' : (role as UserRole)
}

export interface AuthUser {
  id: string
  email: string
  name: string
  role: UserRole
}

export interface AuthStatus {
  authenticated: boolean
  user: AuthUser | null
  mustChangePassword: boolean
  serverUrl: string
  sessionExpired: boolean
  blocked?: boolean
  encryptionAvailable: boolean
}

interface CachedUserProfile extends AuthUser {
  mustChangePassword: boolean
}

export interface AuthDeps {
  fetchFn?: (url: string, init?: RequestInit) => Promise<Response>
  now?: () => number
  getHostname?: () => string
  getPlatform?: () => string
  getSetting?: (key: string, defaultValue: string) => string
  setSetting?: (key: string, value: string) => void
  hasOpenTimer?: () => boolean
  claimLegacyEntries?: (userId: string) => void
  clearProjectCache?: () => void
  onProjectsRefresh?: () => Promise<void> | void
  onAccountBlocked?: () => void
  onLoginSuccess?: () => void
  emitEvent?: (
    channel: 'auth:changed' | 'auth:unauthorized' | 'auth:blocked',
    payload?: unknown
  ) => void
}

let accessToken: string | null = null
let accessTokenExpiresAt = 0
let sessionExpired = false
let accountBlocked = false
let refreshInFlight: Promise<string> | null = null
let restorePromise: Promise<void> | null = null
let restoreRetryTimer: ReturnType<typeof setTimeout> | null = null
let restoreRetryAttempt = 0

const REQUEST_TIMEOUT_MS = 15_000
const TERMINAL_REFRESH_CODES = new Set([
  'ACCOUNT_BLOCKED',
  'ACCOUNT_DEACTIVATED',
  'TOKEN_REVOKED',
  'TOKEN_EXPIRED',
  'REFRESH_TOKEN_REVOKED',
  'REFRESH_TOKEN_EXPIRED'
])

function clearRestoreRetryTimer(): void {
  if (restoreRetryTimer !== null) {
    clearTimeout(restoreRetryTimer)
    restoreRetryTimer = null
  }
  restoreRetryAttempt = 0
}

function getTimeoutSignal(existing?: AbortSignal | null): AbortSignal | undefined {
  if (existing) return existing
  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
    return AbortSignal.timeout(REQUEST_TIMEOUT_MS)
  }
  return undefined
}

let deps: Required<AuthDeps> = createDefaultDeps()

function createDefaultDeps(): Required<AuthDeps> {
  return {
    fetchFn: (url: string, init?: RequestInit) => net.fetch(url, init),
    now: () => Date.now(),
    getHostname: () => os.hostname(),
    getPlatform: () => process.platform,
    getSetting,
    setSetting,
    hasOpenTimer: () => {
      const entry = getActiveOrPausedEntry()
      return entry !== null && (entry.status === 'running' || entry.status === 'paused')
    },
    claimLegacyEntries: claimLegacyEntriesForUser,
    clearProjectCache: clearServerProjectCache,
    onProjectsRefresh: () => {},
    onAccountBlocked: () => {},
    onLoginSuccess: () => {},
    emitEvent: (channel, payload) => {
      broadcastToWindows(channel, payload)
    }
  }
}

export function _setAuthDepsForTest(overrides?: AuthDeps): void {
  accessToken = null
  accessTokenExpiresAt = 0
  sessionExpired = false
  accountBlocked = false
  refreshInFlight = null
  restorePromise = null
  clearRestoreRetryTimer()
  deps = { ...createDefaultDeps(), ...overrides }
}

export function registerProjectsRefreshHook(fn: () => Promise<void> | void): void {
  deps.onProjectsRefresh = fn
}

export function registerAccountBlockedHook(fn: () => void): void {
  deps.onAccountBlocked = fn
}

export function registerLoginSuccessHook(fn: () => void): void {
  deps.onLoginSuccess = fn
}

/**
 * Returns true ONLY when HTTP status is 403 and parsed JSON body has code === 'ACCOUNT_BLOCKED'.
 */
export async function isAccountBlockedResponse(res: Response): Promise<boolean> {
  if (res.status !== 403) return false
  try {
    const clone = typeof res.clone === 'function' ? res.clone() : res
    const body = (await clone.json()) as { code?: string } | null
    return body?.code === 'ACCOUNT_BLOCKED'
  } catch {
    return false
  }
}

/**
 * Validates server URL: requires https unless host is localhost or 127.0.0.1.
 */
export function validateServerUrl(rawUrl: string): { valid: boolean; url?: string; error?: string } {
  const trimmed = rawUrl.trim()
  if (!trimmed) {
    return { valid: false, error: 'Server URL is required.' }
  }

  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    return { valid: false, error: 'Invalid server URL format.' }
  }

  const isHttps = parsed.protocol === 'https:'
  const isLocalHttp =
    !isPackagedBuild() &&
    parsed.protocol === 'http:' &&
    (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')

  if (!isHttps && !isLocalHttp) {
    return {
      valid: false,
      error: isPackagedBuild()
        ? 'HTTPS is required in production builds.'
        : 'HTTPS is required for non-local servers (HTTP is allowed only for localhost or 127.0.0.1).'
    }
  }

  const normalized = parsed.toString().replace(/\/+$/, '')
  return { valid: true, url: normalized }
}

let staleServerUrlCleaned = false

function cleanupStaleServerUrlSetting(): void {
  if (staleServerUrlCleaned) return
  staleServerUrlCleaned = true
  try {
    getDb().prepare('DELETE FROM settings WHERE key = ?').run(SERVER_URL_KEY)
  } catch {
    // Ignore if DB is unavailable or row does not exist
  }
}

export function getServerUrl(): string {
  try {
    const configured = resolveConfiguredServerUrl()
    const check = validateServerUrl(configured)
    return check.valid && check.url ? check.url : ''
  } catch {
    return DEFAULT_SERVER_URL
  }
}

export function setServerUrl(url: string): { success: boolean; error?: string } {
  const check = validateServerUrl(url)
  if (!check.valid || !check.url) {
    return { success: false, error: check.error }
  }
  emitAuthChanged()
  return { success: true }
}

function getCachedProfile(): CachedUserProfile | null {
  try {
    const raw = deps.getSetting(AUTH_USER_KEY, '')
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<CachedUserProfile>
    if (!parsed.id || !parsed.email || !parsed.name || !parsed.role) return null
    return {
      id: parsed.id,
      email: parsed.email,
      name: parsed.name,
      role: normalizeUserRole(parsed.role),
      mustChangePassword: Boolean(parsed.mustChangePassword)
    }
  } catch {
    return null
  }
}

function saveCachedProfile(profile: CachedUserProfile | null): void {
  deps.setSetting(AUTH_USER_KEY, profile ? JSON.stringify(profile) : '')
}

function emitAuthChanged(): void {
  try {
    deps.emitEvent('auth:changed', getAuthStatus())
  } catch {
    // ignore
  }
}

/**
 * Returns authentication status without any tokens.
 */
export function getAuthStatus(): AuthStatus {
  const cached = getCachedProfile()
  const hasStoredRefresh = getRefreshToken() !== null
  const authenticated =
    !sessionExpired && cached !== null && (accessToken !== null || hasStoredRefresh)

  return {
    authenticated,
    user: cached
      ? {
          id: cached.id,
          email: cached.email,
          name: cached.name,
          role: cached.role
        }
      : null,
    mustChangePassword: false,
    serverUrl: getServerUrl(),
    sessionExpired,
    blocked: accountBlocked,
    encryptionAvailable: isEncryptionAvailable()
  }
}

/**
 * Signs in with email + password, binds device, persists encrypted refresh token,
 * claims legacy local entries, and triggers project cache refresh.
 */
export async function login(
  serverUrl: string | undefined,
  email: string,
  password: string
): Promise<{ success: boolean; status?: AuthStatus; warning?: string; error?: string }> {
  const targetUrl = serverUrl !== undefined ? serverUrl : getServerUrl()
  const urlCheck = validateServerUrl(targetUrl)
  if (!urlCheck.valid || !urlCheck.url) {
    return { success: false, error: urlCheck.error }
  }

  const normalizedEmail = email.trim().toLowerCase()
  if (!normalizedEmail || !password) {
    return { success: false, error: 'Email and password are required.' }
  }

  let res: Response
  try {
    res = await deps.fetchFn(`${urlCheck.url}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: normalizedEmail,
        password,
        device: {
          name: deps.getHostname(),
          platform: deps.getPlatform(),
          hostname: deps.getHostname()
        }
      })
    })
  } catch (err) {
    logError('auth', 'Sign-in failed: POST /api/auth/login -> network error', err)
    return { success: false, error: 'Cannot reach server' }
  }

  if (await isAccountBlockedResponse(res)) {
    logWarn('auth', 'Sign-in blocked: POST /api/auth/login -> HTTP 403 ACCOUNT_BLOCKED')
    markAccountBlocked()
    return { success: false, error: 'Your account is blocked. Contact your administrator.' }
  }

  if (await isAccountBlockedResponse(res)) {
    markAccountBlocked()
    throw new Error('Account is blocked')
  }

  if (res.status === 401) {
    logWarn('auth', 'Sign-in failed: POST /api/auth/login -> HTTP 401')
    return { success: false, error: 'Invalid email or password' }
  }

  if (!res.ok) {
    logWarn('auth', `Sign-in failed: POST /api/auth/login -> HTTP ${res.status}`)
    return { success: false, error: `Sign-in failed (HTTP ${res.status})` }
  }

  const data = (await res.json()) as {
    access_token?: string
    refresh_token?: string
    expires_in?: number
    device_id?: string
    user?: {
      id: string
      email: string
      name: string
      role: UserRole
      must_change_password: boolean
    }
  }

  if (!data.access_token || !data.refresh_token || !data.user) {
    return { success: false, error: 'Invalid server response during sign-in.' }
  }

  const prevUserId = deps.getSetting(CURRENT_USER_ID_KEY, '')
  if (prevUserId && prevUserId !== data.user.id && deps.hasOpenTimer()) {
    return {
      success: false,
      error: 'Stop the timer for the other account first.'
    }
  }

  if (prevUserId && prevUserId !== data.user.id) {
    deps.clearProjectCache()
  }

  const expiresInSec = typeof data.expires_in === 'number' ? data.expires_in : 900
  accessToken = data.access_token
  accessTokenExpiresAt = deps.now() + expiresInSec * 1000
  sessionExpired = false
  accountBlocked = false

  const storeRes = storeRefreshToken(data.refresh_token)
  clearDeviceToken()

  deps.setSetting(CURRENT_USER_ID_KEY, data.user.id)
  if (data.device_id) {
    deps.setSetting(DEVICE_ID_KEY, data.device_id)
  }

  saveCachedProfile({
    id: data.user.id,
    email: data.user.email,
    name: data.user.name,
    role: normalizeUserRole(data.user.role),
    mustChangePassword: Boolean(data.user.must_change_password)
  })

  deps.claimLegacyEntries(data.user.id)
  clearRestoreRetryTimer()
  emitAuthChanged()

  try {
    deps.onLoginSuccess()
  } catch {
    // non-blocking
  }

  try {
    await deps.onProjectsRefresh()
  } catch {
    // non-blocking
  }

  return {
    success: true,
    status: getAuthStatus(),
    warning: storeRes.success ? undefined : storeRes.error
  }
}

/**
 * Single-flight refresh rotation. Persists the new refresh token before returning.
 */
async function performRefresh(): Promise<string> {
  const storedRefresh = getRefreshToken()
  if (!storedRefresh) {
    if (getCachedProfile()) {
      sessionExpired = true
      emitAuthChanged()
    }
    throw new Error('No refresh token available')
  }

  let res: Response
  try {
    res = await deps.fetchFn(`${getServerUrl()}/api/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refresh_token: storedRefresh }),
      signal: getTimeoutSignal()
    })
  } catch {
    if (accessToken && deps.now() < accessTokenExpiresAt) {
      return accessToken
    }
    throw new Error('Cannot reach server to refresh session')
  }

  if (await isAccountBlockedResponse(res)) {
    markAccountBlocked()
    throw new Error('Account is blocked')
  }

  if (res.status === 401) {
    markSessionExpired()
    throw new Error('Session expired')
  }

  if (res.status === 403) {
    let isTerminal = false
    try {
      const clone = typeof res.clone === 'function' ? res.clone() : res
      const body = (await clone.json()) as { code?: string; error?: string } | null
      if (body?.code && TERMINAL_REFRESH_CODES.has(body.code)) {
        isTerminal = true
      }
    } catch {
      // Non-JSON 403 (e.g., proxy/captive portal/firewall) is treated as transient
      isTerminal = false
    }

    if (isTerminal) {
      markSessionExpired()
      throw new Error('Refresh failed with HTTP 403: Session expired')
    }

    if (accessToken && deps.now() < accessTokenExpiresAt) {
      return accessToken
    }
    throw new Error('Refresh failed with HTTP 403')
  }

  if (!res.ok) {
    if (accessToken && deps.now() < accessTokenExpiresAt) {
      return accessToken
    }
    throw new Error(`Refresh failed with HTTP ${res.status}`)
  }

  const data = (await res.json()) as {
    access_token?: string
    refresh_token?: string
    expires_in?: number
    user?: {
      id: string
      email: string
      name: string
      role: UserRole
      must_change_password: boolean
    }
  }

  if (!data.access_token || !data.refresh_token) {
    throw new Error('Invalid refresh response')
  }

  // Persist rotated refresh token BEFORE returning new access token
  storeRefreshToken(data.refresh_token)
  const expiresInSec = typeof data.expires_in === 'number' ? data.expires_in : 900
  accessToken = data.access_token
  accessTokenExpiresAt = deps.now() + expiresInSec * 1000
  sessionExpired = false
  accountBlocked = false
  clearRestoreRetryTimer()

  if (data.user) {
    saveCachedProfile({
      id: data.user.id,
      email: data.user.email,
      name: data.user.name,
      role: normalizeUserRole(data.user.role),
      mustChangePassword: Boolean(data.user.must_change_password)
    })
  }

  for (const cb of tokenRefreshListeners) {
    try {
      cb()
    } catch {
      // ignore listener errors
    }
  }

  return accessToken
}

const tokenRefreshListeners = new Set<() => void>()

export function onAccessTokenRefreshed(cb: () => void): () => void {
  tokenRefreshListeners.add(cb)
  return () => {
    tokenRefreshListeners.delete(cb)
  }
}

/**
 * Returns a valid access token, refreshing single-flight if missing or expiring within 60s.
 */
export async function getAccessToken(): Promise<string> {
  if (accessToken && deps.now() < accessTokenExpiresAt - 60_000) {
    return accessToken
  }

  if (!refreshInFlight) {
    refreshInFlight = performRefresh().finally(() => {
      refreshInFlight = null
    })
  }
  return refreshInFlight
}

/**
 * Forces a single-flight refresh (used on HTTP 401 retry in syncWorker).
 */
export async function forceRefreshAccessToken(): Promise<string> {
  if (!refreshInFlight) {
    refreshInFlight = performRefresh().finally(() => {
      refreshInFlight = null
    })
  }
  return refreshInFlight
}

/**
 * Marks the current session as expired without deleting local entries.
 */
export function markSessionExpired(): void {
  clearRestoreRetryTimer()
  accessToken = null
  accessTokenExpiresAt = 0
  clearRefreshToken()
  clearDeviceToken()
  sessionExpired = true
  deps.emitEvent('auth:unauthorized')
  emitAuthChanged()
}

/**
 * Idempotently handles 403 ACCOUNT_BLOCKED:
 * 1. Stops any running timer + sync/screenshot polling (wrapped in try/catch).
 * 2. Clears session tokens while keeping all local SQLite data intact.
 * 3. Broadcasts 'auth:blocked' and 'auth:changed' exactly once.
 */
export function markAccountBlocked(): void {
  if (accountBlocked) return
  accountBlocked = true
  clearRestoreRetryTimer()

  try {
    deps.onAccountBlocked()
  } catch (err) {
    logWarn('auth', 'onAccountBlocked hook failed', err)
  }

  accessToken = null
  accessTokenExpiresAt = 0
  clearRefreshToken()
  clearDeviceToken()
  sessionExpired = true
  deps.emitEvent('auth:blocked')
  emitAuthChanged()
}

function scheduleRestoreRetry(): void {
  if (restoreRetryTimer !== null || sessionExpired || accountBlocked || !getRefreshToken()) {
    return
  }
  const delayMs = Math.min(15_000 * Math.pow(2, restoreRetryAttempt), 300_000)
  restoreRetryAttempt = Math.min(restoreRetryAttempt + 1, 5)
  restoreRetryTimer = setTimeout(() => {
    restoreRetryTimer = null
    if (sessionExpired || accountBlocked || !getRefreshToken()) return
    void getAccessToken()
      .then(() => {
        emitAuthChanged()
      })
      .catch((err) => {
        logWarn('auth', 'Background session restore retry failed', err)
        scheduleRestoreRetry()
      })
  }, delayMs)
}

/**
 * Restores session on app launch using stored refresh token.
 * Offline/timeout failures keep the cached session active and retry in background.
 */
export function restoreSessionOnLaunch(): Promise<void> {
  cleanupStaleServerUrlSetting()
  if (restorePromise) return restorePromise
  restorePromise = (async () => {
    const stored = getRefreshToken()
    if (!stored) {
      return
    }

    try {
      await getAccessToken()
      emitAuthChanged()
    } catch (err) {
      logWarn('auth', 'Session restore token refresh did not complete', err)
      scheduleRestoreRetry()
    }
  })()
  return restorePromise
}

/**
 * Awaits the initial session restore if it is currently in flight.
 */
export async function waitForInitialSessionRestore(): Promise<void> {
  if (restorePromise) {
    await restorePromise
  }
}

export interface AuthFetchDeps {
  getAccessToken: () => Promise<string>
  forceRefreshAccessToken: () => Promise<string>
  getAuthStatus: () => AuthStatus
  markSessionExpired: () => void
  markAccountBlocked?: () => void
  fetchFn: (url: string, init?: RequestInit) => Promise<Response>
}

/**
 * Shared authorized fetch helper:
 * attaches Bearer token + 15s timeout, retries once on 401 via single-flight
 * forceRefreshAccessToken, and NEVER marks session expired on transient network errors.
 */
export async function fetchWithAuthAndRefresh(
  url: string,
  init: RequestInit = {},
  customDeps?: Partial<AuthFetchDeps>
): Promise<Response> {
  const activeDeps: AuthFetchDeps = {
    getAccessToken,
    forceRefreshAccessToken,
    getAuthStatus,
    markSessionExpired,
    markAccountBlocked,
    fetchFn: (u, i) => deps.fetchFn(u, i),
    ...customDeps
  }

  let token = await activeDeps.getAccessToken()
  const doFetch = (bearer: string): Promise<Response> =>
    activeDeps.fetchFn(url, {
      ...init,
      headers: {
        ...(init.headers || {}),
        Authorization: `Bearer ${bearer}`
      },
      signal: getTimeoutSignal(init.signal)
    })

  let res = await doFetch(token)

  if (await isAccountBlockedResponse(res)) {
    activeDeps.markAccountBlocked?.()
    throw new Error('Account is blocked')
  }

  if (res.status === 401) {
    try {
      token = await activeDeps.forceRefreshAccessToken()
    } catch (refreshErr) {
      if (refreshErr instanceof Error && refreshErr.message === 'Account is blocked') {
        throw refreshErr
      }
      if (!activeDeps.getAuthStatus().authenticated) {
        throw new Error('Session expired')
      }
      throw refreshErr
    }

    res = await doFetch(token)

    if (await isAccountBlockedResponse(res)) {
      activeDeps.markAccountBlocked?.()
      throw new Error('Account is blocked')
    }

    if (res.status === 401) {
      activeDeps.markSessionExpired()
      throw new Error('Session expired')
    }
  }

  return res
}

/**
 * Signs out the current user. Refuses if a timer is running or paused.
 * Never deletes local time entries.
 */
export async function logout(): Promise<{ success: boolean; error?: string }> {
  if (deps.hasOpenTimer()) {
    return { success: false, error: 'Stop the timer first before signing out.' }
  }

  clearRestoreRetryTimer()
  const refreshToken = getRefreshToken()
  if (refreshToken) {
    try {
      await deps.fetchFn(`${getServerUrl()}/api/auth/logout`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refresh_token: refreshToken })
      })
    } catch (err) {
      logWarn('auth', 'Logout server notification failed: POST /api/auth/logout', err)
    }
  }

  accessToken = null
  accessTokenExpiresAt = 0
  sessionExpired = false
  accountBlocked = false
  clearRefreshToken()
  clearDeviceToken()
  saveCachedProfile(null)
  deps.setSetting(CURRENT_USER_ID_KEY, '')
  deps.setSetting(DEVICE_ID_KEY, '')
  deps.clearProjectCache()
  emitAuthChanged()

  return { success: true }
}

/**
 * Changes the current user's password and clears mustChangePassword on success.
 */
export async function changePassword(
  currentPassword: string,
  newPassword: string
): Promise<{ success: boolean; error?: string }> {
  if (!currentPassword || !newPassword || newPassword.length < 12) {
    return { success: false, error: 'New password must be at least 12 characters.' }
  }

  let token: string
  try {
    token = await getAccessToken()
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : 'Not authenticated' }
  }

  let res: Response
  try {
    res = await deps.fetchFn(`${getServerUrl()}/api/auth/change-password`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`
      },
      body: JSON.stringify({
        current_password: currentPassword,
        new_password: newPassword
      })
    })
  } catch (err) {
    logError('auth', 'Change password failed: POST /api/auth/change-password -> network error', err)
    return { success: false, error: 'Cannot reach server' }
  }

  if (!res.ok) {
    logWarn('auth', `Change password failed: POST /api/auth/change-password -> HTTP ${res.status}`)
    if (await isAccountBlockedResponse(res)) {
    markAccountBlocked()
    throw new Error('Account is blocked')
  }

  if (res.status === 401) {
      return { success: false, error: 'Current password is incorrect.' }
    }
    return { success: false, error: `Password change failed (HTTP ${res.status})` }
  }

  const cached = getCachedProfile()
  if (cached) {
    saveCachedProfile({ ...cached, mustChangePassword: false })
  }
  emitAuthChanged()
  return { success: true }
}

/**
 * Updates only name and/or email in the cached profile and emits auth:changed.
 */
export function updateCachedProfile(updates: { name?: string; email?: string }): void {
  const cached = getCachedProfile()
  if (!cached) return
  const nextName =
    typeof updates.name === 'string' && updates.name.trim().length > 0
      ? updates.name.trim()
      : cached.name
  const nextEmail =
    typeof updates.email === 'string' && updates.email.trim().length > 0
      ? updates.email.trim().toLowerCase()
      : cached.email
  if (nextName === cached.name && nextEmail === cached.email) return
  saveCachedProfile({ ...cached, name: nextName, email: nextEmail })
  emitAuthChanged()
}
