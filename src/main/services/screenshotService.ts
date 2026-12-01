import { desktopCapturer, net, screen } from 'electron'
import { randomUUID } from 'crypto'
import {
  forceRefreshAccessToken,
  getAccessToken,
  getAuthStatus,
  getServerUrl,
  markSessionExpired
} from '../auth'
import { getUserSetting, setUserSetting } from '../db'
import { broadcastToWindows } from '../safeSend'
import { getTimerState, onTimerStateChange, TimerState } from '../timerService'

export interface ScreenshotSettingsState {
  enabled: boolean
  interval_minutes: number
  consent_version_required: number
  consent_accepted: boolean
  local_declined: boolean
  loaded: boolean
}

interface StoredConsentChoice {
  version: number
  decision: 'accepted' | 'declined'
}

const CONSENT_SETTING_KEY = 'screenshotConsentChoice'

const DEFAULT_SETTINGS_STATE: ScreenshotSettingsState = {
  enabled: false,
  interval_minutes: 10,
  consent_version_required: 1,
  consent_accepted: false,
  local_declined: false,
  loaded: false
}

let cachedUserId: string | null = null
let cachedSettings: ScreenshotSettingsState = { ...DEFAULT_SETTINGS_STATE }

export interface PendingScreenshotRequest {
  id: string
  user_id: string
  requested_by: string | null
  status: string
  expires_at: string
}

const POLL_INTERVAL_MS = 15_000
const TARGET_CAPTURE_WIDTH = 1280
const MAX_UPLOAD_BYTES = 500_000
let pollTimer: NodeJS.Timeout | null = null
let pollInFlight = false
let pollGeneration = 0
let unsubscribeTimer: (() => void) | null = null
const handledRequestIds = new Set<string>()
const pendingScreenshotIds = new Map<string, string>()

function readStoredChoice(userId: string): StoredConsentChoice | null {
  try {
    const raw = getUserSetting(userId, CONSENT_SETTING_KEY, '')
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<StoredConsentChoice>
    if (
      typeof parsed.version === 'number' &&
      (parsed.decision === 'accepted' || parsed.decision === 'declined')
    ) {
      return { version: parsed.version, decision: parsed.decision }
    }
    return null
  } catch {
    return null
  }
}

function writeStoredChoice(userId: string, choice: StoredConsentChoice): void {
  setUserSetting(userId, CONSENT_SETTING_KEY, JSON.stringify(choice))
}

function emitSettingsChanged(): void {
  try {
    broadcastToWindows('screenshots:settingsChanged', cachedSettings)
  } catch {
    // ignore
  }
}

async function fetchWithAuth(path: string, init: RequestInit): Promise<Response> {
  const baseUrl = getServerUrl()
  if (!baseUrl) {
    throw new Error('Server URL is not configured')
  }

  let token = await getAccessToken()
  let res = await net.fetch(`${baseUrl}${path}`, {
    ...init,
    headers: {
      ...(init.headers || {}),
      Authorization: `Bearer ${token}`
    }
  })

  if (res.status === 401) {
    try {
      token = await forceRefreshAccessToken()
    } catch {
      markSessionExpired()
      throw new Error('Session expired')
    }
    res = await net.fetch(`${baseUrl}${path}`, {
      ...init,
      headers: {
        ...(init.headers || {}),
        Authorization: `Bearer ${token}`
      }
    })
    if (res.status === 401) {
      markSessionExpired()
      throw new Error('Session expired')
    }
  }

  return res
}

export function getScreenshotSettingsState(): ScreenshotSettingsState {
  const userId = getAuthStatus().user?.id ?? null
  if (!userId || userId !== cachedUserId) {
    return { ...DEFAULT_SETTINGS_STATE }
  }
  return { ...cachedSettings }
}

function stopPollingTimer(): void {
  if (pollTimer) {
    clearInterval(pollTimer)
    pollTimer = null
  }
}

export function clearScreenshotState(): void {
  pollGeneration += 1
  stopPollingTimer()
  handledRequestIds.clear()
  pendingScreenshotIds.clear()
  cachedUserId = null
  cachedSettings = { ...DEFAULT_SETTINGS_STATE }
  emitSettingsChanged()
}

export async function refreshScreenshotSettings(): Promise<ScreenshotSettingsState> {
  const auth = getAuthStatus()
  const userId = auth.user?.id ?? null
  if (!auth.authenticated || !userId) {
    clearScreenshotState()
    return { ...DEFAULT_SETTINGS_STATE }
  }

  if (cachedUserId !== userId) {
    cachedUserId = userId
    cachedSettings = { ...DEFAULT_SETTINGS_STATE }
  }

  try {
    const res = await fetchWithAuth('/api/screenshots/settings', { method: 'GET' })
    if (!res.ok) {
      return getScreenshotSettingsState()
    }
    const data = (await res.json()) as {
      enabled?: boolean
      interval_minutes?: number
      consent_version_required?: number
      consent_accepted?: boolean
    }

    const versionRequired =
      typeof data.consent_version_required === 'number' ? data.consent_version_required : 1
    const serverAccepted = Boolean(data.consent_accepted)
    const stored = readStoredChoice(userId)

    if (serverAccepted) {
      writeStoredChoice(userId, { version: versionRequired, decision: 'accepted' })
    }

    const localDeclined =
      !serverAccepted && stored?.decision === 'declined' && stored.version === versionRequired

    // Re-check signed-in user after async fetch
    if (getAuthStatus().user?.id !== userId) {
      return getScreenshotSettingsState()
    }

    cachedUserId = userId
    cachedSettings = {
      enabled: Boolean(data.enabled),
      interval_minutes: typeof data.interval_minutes === 'number' ? data.interval_minutes : 10,
      consent_version_required: versionRequired,
      consent_accepted: serverAccepted,
      local_declined: localDeclined,
      loaded: true
    }
    emitSettingsChanged()
    return { ...cachedSettings }
  } catch {
    return getScreenshotSettingsState()
  }
}

export async function acceptScreenshotConsent(): Promise<{
  success: boolean
  settings: ScreenshotSettingsState
  error?: string
}> {
  const auth = getAuthStatus()
  const userId = auth.user?.id ?? null
  if (!auth.authenticated || !userId) {
    return {
      success: false,
      settings: { ...DEFAULT_SETTINGS_STATE },
      error: 'Not signed in'
    }
  }

  try {
    const res = await fetchWithAuth('/api/screenshots/consent', { method: 'POST' })
    if (!res.ok) {
      return {
        success: false,
        settings: getScreenshotSettingsState(),
        error: `Failed to save consent (HTTP ${res.status})`
      }
    }

    const payload = (await res.json()) as { consent_version?: number }
    const version =
      typeof payload.consent_version === 'number'
        ? payload.consent_version
        : cachedSettings.consent_version_required
    writeStoredChoice(userId, { version, decision: 'accepted' })

    const updated = await refreshScreenshotSettings()
    return { success: true, settings: updated }
  } catch (err) {
    return {
      success: false,
      settings: getScreenshotSettingsState(),
      error: err instanceof Error ? err.message : 'Failed to save consent'
    }
  }
}

export function declineScreenshotConsent(): ScreenshotSettingsState {
  const userId = getAuthStatus().user?.id ?? null
  if (!userId) {
    return { ...DEFAULT_SETTINGS_STATE }
  }

  const version = cachedSettings.consent_version_required || 1
  writeStoredChoice(userId, { version, decision: 'declined' })
  cachedUserId = userId
  cachedSettings = {
    ...cachedSettings,
    consent_accepted: false,
    local_declined: true,
    loaded: true
  }
  emitSettingsChanged()
  return { ...cachedSettings }
}

export async function updateUserScreenshotSettings(
  userId: string,
  enabled: boolean
): Promise<{ settings: ScreenshotSettingsState }> {
  const auth = getAuthStatus()
  const serverUrl = getServerUrl()
  if (!auth.authenticated || !serverUrl) {
    throw new Error('Not signed in or server not configured')
  }

  const res = await authenticatedFetchWithRetry(
    `${serverUrl}/api/admin/users/${userId}/screenshot-settings`,
    {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ enabled })
    }
  )

  if (res.status === 401) {
    throw new Error('Session expired. Sign in again.')
  }
  if (res.status === 403) {
    throw new Error('Admin only.')
  }
  if (res.status === 404) {
    throw new Error('Server does not support this yet.')
  }
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string }
    throw new Error(body.error || `Failed to update screenshot settings (HTTP ${res.status})`)
  }

  const data = (await res.json()) as { settings: ScreenshotSettingsState }
  return { settings: data.settings }
}

export async function getUserScreenshotSettings(
  userId: string
): Promise<{ settings: ScreenshotSettingsState }> {
  const auth = getAuthStatus()
  const serverUrl = getServerUrl()
  if (!auth.authenticated || !serverUrl) {
    throw new Error('Not signed in or server not configured')
  }

  const res = await authenticatedFetchWithRetry(
    `${serverUrl}/api/admin/users/${userId}/screenshot-settings`,
    {
      method: 'GET',
      headers: {}
    }
  )

  if (res.status === 401) {
    throw new Error('Session expired. Sign in again.')
  }
  if (res.status === 403) {
    throw new Error('Admin only.')
  }
  if (res.status === 404) {
    throw new Error('Server does not support this yet.')
  }
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string }
    throw new Error(body.error || `Failed to get screenshot settings (HTTP ${res.status})`)
  }

  const data = (await res.json()) as { settings: ScreenshotSettingsState }
  return { settings: data.settings }
}

async function authenticatedFetchWithRetry(
  url: string,
  init: RequestInit
): Promise<Response> {
  const token = await getAccessToken()
  let res = await fetch(url, {
    ...init,
    headers: {
      ...init.headers,
      Authorization: `Bearer ${token}`
    }
  })

  if (res.status === 401) {
    let refreshed = ''
    let refreshError: Error | null = null
    try {
      refreshed = await forceRefreshAccessToken()
    } catch (err) {
      refreshError = err instanceof Error ? err : new Error(String(err))
    }

    if (refreshError !== null) {
      if (!getAuthStatus().authenticated) {
        throw new Error('Session expired. Sign in again.')
      }
      throw refreshError
    }
    res = await fetch(url, {
      ...init,
      headers: {
        ...init.headers,
        Authorization: `Bearer ${refreshed}`
      }
    })
  }

  return res
}

async function capturePrimaryDisplayJpeg(): Promise<{
  buffer: Buffer
  width: number
  height: number
  capturedAt: string
} | null> {
  const primary = screen.getPrimaryDisplay()
  const aspectHeight =
    primary.size.width > 0
      ? Math.max(1, Math.round((primary.size.height / primary.size.width) * TARGET_CAPTURE_WIDTH))
      : 720

  const sources = await desktopCapturer.getSources({
    types: ['screen'],
    thumbnailSize: { width: TARGET_CAPTURE_WIDTH, height: aspectHeight }
  })
  if (sources.length === 0) return null

  const primaryId = String(primary.id)
  const source = sources.find((s) => s.display_id === primaryId) ?? sources[0]
  if (!source || source.thumbnail.isEmpty()) return null

  let image = source.thumbnail
  const size = image.getSize()
  if (size.width > TARGET_CAPTURE_WIDTH) {
    image = image.resize({ width: TARGET_CAPTURE_WIDTH, quality: 'good' })
  }
  const finalSize = image.getSize()

  let buffer = image.toJPEG(80)
  for (const quality of [65, 50, 35]) {
    if (buffer.length <= MAX_UPLOAD_BYTES) break
    buffer = image.toJPEG(quality)
  }

  return {
    buffer,
    width: finalSize.width,
    height: finalSize.height,
    capturedAt: new Date().toISOString()
  }
}

async function processPendingRequests(
  userId: string,
  entryId: string,
  generation: number,
  requests: PendingScreenshotRequest[]
): Promise<void> {
  const now = Date.now()
  for (const req of requests) {
    if (
      generation !== pollGeneration ||
      getAuthStatus().user?.id !== userId ||
      getTimerState().status !== 'running'
    ) {
      return
    }
    if (handledRequestIds.has(req.id)) continue

    const expiresMs = Date.parse(req.expires_at)
    if (!Number.isFinite(expiresMs) || expiresMs <= now) {
      handledRequestIds.add(req.id)
      pendingScreenshotIds.delete(req.id)
      continue
    }

    const capture = await capturePrimaryDisplayJpeg()
    if (!capture) continue

    if (
      generation !== pollGeneration ||
      getAuthStatus().user?.id !== userId ||
      getTimerState().status !== 'running'
    ) {
      return
    }

    let screenshotId = pendingScreenshotIds.get(req.id)
    if (!screenshotId) {
      screenshotId = randomUUID()
      pendingScreenshotIds.set(req.id, screenshotId)
    }

    const params = new URLSearchParams({
      entry_id: entryId,
      captured_at: capture.capturedAt,
      width: String(capture.width),
      height: String(capture.height),
      request_id: req.id
    })

    const res = await fetchWithAuth(`/api/screenshots/${screenshotId}?${params.toString()}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'image/jpeg'
      },
      body: new Uint8Array(capture.buffer)
    })

    if (
      res.status === 201 ||
      res.status === 200 ||
      res.status === 409 ||
      res.status === 400 ||
      res.status === 403 ||
      res.status === 404
    ) {
      handledRequestIds.add(req.id)
      pendingScreenshotIds.delete(req.id)
    }
  }
}

export async function pollPendingScreenshotRequestsOnce(): Promise<void> {
  if (pollInFlight) return

  const auth = getAuthStatus()
  const userId = auth.user?.id ?? null
  const timer = getTimerState()
  if (!auth.authenticated || !userId || timer.status !== 'running' || !timer.entryId) {
    stopPollingTimer()
    return
  }

  const generation = pollGeneration
  pollInFlight = true
  try {
    let settings = getScreenshotSettingsState()
    if (!settings.loaded) {
      settings = await refreshScreenshotSettings()
    }
    if (
      generation !== pollGeneration ||
      getAuthStatus().user?.id !== userId ||
      getTimerState().status !== 'running'
    ) {
      return
    }
    if (!settings.enabled || !settings.consent_accepted) {
      return
    }

    const res = await fetchWithAuth('/api/screenshots/requests/pending', { method: 'GET' })
    if (!res.ok) return

    const payload = (await res.json()) as { requests?: PendingScreenshotRequest[] }
    if (
      generation !== pollGeneration ||
      getAuthStatus().user?.id !== userId ||
      getTimerState().status !== 'running'
    ) {
      // User switched, signed out, or timer stopped/paused mid-poll: discard.
      return
    }

    const currentEntryId = getTimerState().entryId
    if (!currentEntryId) return

    const requests = Array.isArray(payload.requests) ? payload.requests : []
    if (requests.length > 0) {
      await processPendingRequests(userId, currentEntryId, generation, requests)
    }
  } catch {
    // Silent on network/offline errors; next poll will retry if still unexpired.
  } finally {
    pollInFlight = false
  }
}

function syncPollingWithTimer(state: TimerState): void {
  const auth = getAuthStatus()
  if (state.status === 'running' && state.entryId && auth.authenticated && auth.user?.id) {
    if (!pollTimer) {
      pollTimer = setInterval(() => {
        void pollPendingScreenshotRequestsOnce()
      }, POLL_INTERVAL_MS)
      void pollPendingScreenshotRequestsOnce()
    }
  } else {
    stopPollingTimer()
  }
}

export function initScreenshotMonitor(): void {
  if (unsubscribeTimer) return
  unsubscribeTimer = onTimerStateChange((state) => {
    syncPollingWithTimer(state)
  })
  syncPollingWithTimer(getTimerState())
}

export function stopScreenshotMonitor(): void {
  pollGeneration += 1
  stopPollingTimer()
  if (unsubscribeTimer) {
    unsubscribeTimer()
    unsubscribeTimer = null
  }
}
