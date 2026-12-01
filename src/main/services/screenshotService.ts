import { desktopCapturer, net, screen } from 'electron'
import { randomUUID } from 'crypto'
import {
  forceRefreshAccessToken,
  getAccessToken,
  getAuthStatus,
  getServerUrl,
  markSessionExpired
} from '../auth'
import { broadcastToWindows } from '../safeSend'
import { getTimerState, onTimerStateChange, TimerState } from '../timerService'

export interface ScreenshotSettingsState {
  interval_minutes: number
  loaded: boolean
}

const DEFAULT_SETTINGS_STATE: ScreenshotSettingsState = {
  interval_minutes: 10,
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
      interval_minutes?: number
    }

    // Re-check signed-in user after async fetch
    if (getAuthStatus().user?.id !== userId) {
      return getScreenshotSettingsState()
    }

    cachedUserId = userId
    cachedSettings = {
      interval_minutes: typeof data.interval_minutes === 'number' ? data.interval_minutes : 10,
      loaded: true
    }
    emitSettingsChanged()
    return { ...cachedSettings }
  } catch {
    return getScreenshotSettingsState()
  }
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
    await refreshScreenshotSettings()
    if (
      generation !== pollGeneration ||
      getAuthStatus().user?.id !== userId ||
      getTimerState().status !== 'running'
    ) {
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

export async function requestScreenshot(userId: string): Promise<{ request: { id: string } }> {
  const auth = getAuthStatus()
  const serverUrl = getServerUrl()
  if (!auth.authenticated || !serverUrl) {
    throw new Error('Not signed in or server not configured')
  }

  const res = await fetchWithAuth('/api/screenshots/requests', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ user_id: userId })
  })

  if (res.status === 401) throw new Error('Session expired. Sign in again.')
  if (res.status === 403) throw new Error('Admin only.')
  if (res.status === 404) throw new Error('User not found.')
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string }
    throw new Error(body.error || `Failed to request screenshot (HTTP ${res.status})`)
  }

  return await res.json()
}

export async function getScreenshots(params: {
  user_id?: string
  from?: string
  to?: string
  limit?: number
  offset?: number
}): Promise<{ screenshots: Array<{ id: string; captured_at: string; storage_path: string; size_bytes: number; width: number | null; height: number | null }> }> {
  const auth = getAuthStatus()
  const serverUrl = getServerUrl()
  if (!auth.authenticated || !serverUrl) {
    throw new Error('Not signed in or server not configured')
  }

  const qs = new URLSearchParams()
  if (params.user_id) qs.set('user_id', params.user_id)
  if (params.from) qs.set('from', params.from)
  if (params.to) qs.set('to', params.to)
  if (params.limit !== undefined) qs.set('limit', String(params.limit))
  if (params.offset !== undefined) qs.set('offset', String(params.offset))

  const res = await fetchWithAuth(`/api/screenshots?${qs.toString()}`, { method: 'GET' })

  if (res.status === 401) throw new Error('Session expired. Sign in again.')
  if (res.status === 403) throw new Error('Admin only.')
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string }
    throw new Error(body.error || `Failed to get screenshots (HTTP ${res.status})`)
  }

  return await res.json()
}

export async function getScreenshotUrl(screenshotId: string): Promise<{ url: string; filename: string; expires_in_seconds: number }> {
  const auth = getAuthStatus()
  const serverUrl = getServerUrl()
  if (!auth.authenticated || !serverUrl) {
    throw new Error('Not signed in or server not configured')
  }

  const res = await fetchWithAuth(`/api/screenshots/${screenshotId}/url`, { method: 'GET' })

  if (res.status === 401) throw new Error('Session expired. Sign in again.')
  if (res.status === 403) throw new Error('Admin only.')
  if (res.status === 404) throw new Error('Screenshot not found.')
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string }
    throw new Error(body.error || `Failed to get screenshot URL (HTTP ${res.status})`)
  }

  return await res.json()
}
