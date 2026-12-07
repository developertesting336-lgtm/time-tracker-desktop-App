import { app, BrowserWindow, desktopCapturer, dialog, net, Notification, screen } from 'electron'
import { writeFile } from 'fs/promises'
import { randomUUID } from 'crypto'
import {
  forceRefreshAccessToken,
  getAccessToken,
  getAuthStatus,
  getServerUrl,
  markSessionExpired
} from '../auth'
import * as authModule from '../auth'
import { broadcastToWindows } from '../safeSend'
import { getTimerState, onTimerStateChange, TimerState } from '../timerService'
import { runSync } from '../syncWorker'
import { logErrorThrottled, logInfo, logWarn } from '../logger'

export interface ScreenshotSettingsState {
  enabled: boolean
  interval_minutes: number
  consent_accepted: boolean
  stored_count: number
  max_per_user: number
  loaded: boolean
}

const DEFAULT_SETTINGS_STATE: ScreenshotSettingsState = {
  enabled: false,
  interval_minutes: 10,
  consent_accepted: false,
  stored_count: 0,
  max_per_user: 10,
  loaded: false
}

export interface PendingScreenshotCommand {
  id: string
  user_id: string
  requested_by: string | null
  status: string
  expires_at: string
  failure_reason?: string | null
  screenshot_id?: string | null
}

export interface CapturedScreenshot {
  buffer: Buffer
  width: number
  height: number
  capturedAt: string
}

export interface ScreenshotServiceDeps {
  getAuthStatus?: typeof getAuthStatus
  getServerUrl?: typeof getServerUrl
  getAccessToken?: typeof getAccessToken
  forceRefreshAccessToken?: typeof forceRefreshAccessToken
  markSessionExpired?: typeof markSessionExpired
  markAccountBlocked?: () => void
  getTimerState?: typeof getTimerState
  onTimerStateChange?: typeof onTimerStateChange
  runSync?: typeof runSync
  fetchFn?: (url: string, init?: RequestInit) => Promise<Response>
  captureDisplay?: () => Promise<CapturedScreenshot | null>
  now?: () => number
  sleep?: (ms: number) => Promise<void>
  captureTimeoutMs?: number
  randomFn?: () => number
  isPackaged?: () => boolean
  getEnv?: (key: string) => string | undefined
  notifyAutoCapture?: () => void
}

const COMMAND_POLL_INTERVAL_MS = 3000
const SETTINGS_REFRESH_INTERVAL_MS = 60_000
const CAPTURE_WAIT_TIMEOUT_MS = 45_000
const CAPTURE_STATUS_POLL_MS = 1000
const TARGET_CAPTURE_WIDTH = 1280
const MAX_UPLOAD_BYTES = 500_000

export const AUTO_CAPTURE_PROD_MIN_MS = 10 * 60_000
export const AUTO_CAPTURE_PROD_MAX_MS = 20 * 60_000
export const AUTO_CAPTURE_TEST_MIN_MS = 1 * 60_000
export const AUTO_CAPTURE_TEST_MAX_MS = 5 * 60_000

export function pickRandomAutoScreenshotDelayMs(
  isTestMode: boolean,
  randomFn: () => number = Math.random
): number {
  const min = isTestMode ? AUTO_CAPTURE_TEST_MIN_MS : AUTO_CAPTURE_PROD_MIN_MS
  const max = isTestMode ? AUTO_CAPTURE_TEST_MAX_MS : AUTO_CAPTURE_PROD_MAX_MS
  const raw = randomFn()
  const clamped = Number.isFinite(raw) ? Math.min(1, Math.max(0, raw)) : 0
  return Math.round(min + clamped * (max - min))
}

export function isAutoScreenshotTestMode(
  isPackaged: boolean = Boolean((app as { isPackaged?: boolean } | undefined)?.isPackaged),
  envValue: string | undefined = process.env.AUTO_SCREENSHOT_TEST_MODE
): boolean {
  if (isPackaged) return false
  return envValue === 'true'
}

const AUTO_CAPTURE_EXCLUDED_ROLES = new Set<string>()

export function shouldAutoCaptureRole(role?: string | null): boolean {
  return !role || !AUTO_CAPTURE_EXCLUDED_ROLES.has(role)
}

/**
 * Clamps a capture timestamp so it is never earlier than the entry's startedAt
 * and never in the future relative to referenceNowMs.
 */
export function clampCapturedAtToEntryWindow(
  capturedAtIso: string,
  entryStartedAtMs: number | null | undefined,
  referenceNowMs: number = Date.now()
): string {
  const parsed = Date.parse(capturedAtIso)
  let ms = Number.isFinite(parsed) ? parsed : referenceNowMs
  if (entryStartedAtMs != null && Number.isFinite(entryStartedAtMs) && ms < entryStartedAtMs) {
    ms = entryStartedAtMs
  }
  if (Number.isFinite(referenceNowMs) && ms > referenceNowMs) {
    ms = referenceNowMs
  }
  return new Date(ms).toISOString()
}

function showSilentCaptureNotification(): void {
  try {
    if (typeof Notification?.isSupported === 'function' && Notification.isSupported()) {
      new Notification({
        title: 'Time Tracker',
        body: 'Screenshot captured',
        silent: true
      }).show()
    }
  } catch {
    // Never let notification errors affect capture or scheduler
  }
}

function createDefaultDeps(): Required<ScreenshotServiceDeps> {
  return {
    getAuthStatus,
    getServerUrl,
    getAccessToken,
    forceRefreshAccessToken,
    markSessionExpired,
    markAccountBlocked: () => authModule.markAccountBlocked?.(),
    getTimerState,
    onTimerStateChange,
    runSync,
    fetchFn: (url: string, init?: RequestInit) =>
      net.fetch(url, init) as unknown as Promise<Response>,
    captureDisplay: captureActiveDisplayJpeg,
    now: () => Date.now(),
    sleep: (ms: number) => new Promise((resolve) => setTimeout(resolve, ms)),
    captureTimeoutMs: CAPTURE_WAIT_TIMEOUT_MS,
    randomFn: () => Math.random(),
    isPackaged: () => Boolean((app as { isPackaged?: boolean } | undefined)?.isPackaged),
    getEnv: (key: string) => process.env[key],
    notifyAutoCapture: showSilentCaptureNotification
  }
}

let deps: Required<ScreenshotServiceDeps> = createDefaultDeps()

let cachedUserId: string | null = null
let cachedSettings: ScreenshotSettingsState = { ...DEFAULT_SETTINGS_STATE }
let limitReachedForUserId: string | null = null
let pollTimer: NodeJS.Timeout | null = null
let pollInFlight = false
let captureInFlight = false
let monitorGeneration = 0
let autoCaptureTimer: NodeJS.Timeout | null = null
let autoCaptureGeneration = 0
let autoCaptureActive = false
let lastSettingsRefreshAt = 0
let unsubscribeTimer: (() => void) | null = null
const handledCommandIds = new Set<string>()

export function _setScreenshotServiceDepsForTest(overrides?: ScreenshotServiceDeps): void {
  stopScreenshotMonitor()
  clearScreenshotState()
  handledCommandIds.clear()
  limitReachedForUserId = null
  lastSettingsRefreshAt = 0
  pollInFlight = false
  captureInFlight = false
  deps = { ...createDefaultDeps(), ...overrides }
}

function emitSettingsChanged(): void {
  try {
    broadcastToWindows('screenshots:settingsChanged', cachedSettings)
  } catch (err) {
    logWarn('screenshotService', 'Failed to broadcast screenshot settings change', err)
  }
}

async function fetchWithAuth(urlPath: string, init: RequestInit): Promise<Response> {
  const baseUrl = deps.getServerUrl()
  if (!baseUrl) {
    throw new Error('Server URL is not configured')
  }

  let token = await deps.getAccessToken()
  let res = await deps.fetchFn(`${baseUrl}${urlPath}`, {
    ...init,
    headers: {
      ...(init.headers || {}),
      Authorization: `Bearer ${token}`
    }
  })

  const checkBlocked = async (r: Response): Promise<boolean> => {
    if (r.status !== 403) return false
    try {
      const clone = typeof r.clone === 'function' ? r.clone() : r
      const body = (await clone.json()) as { code?: string } | null
      return body?.code === 'ACCOUNT_BLOCKED'
    } catch {
      return false
    }
  }

  if (await checkBlocked(res)) {
    deps.markAccountBlocked()
    stopPollingTimer()
    stopAutoCaptureScheduler()
    throw new Error('Account is blocked')
  }

  if (res.status === 401) {
    try {
      token = await deps.forceRefreshAccessToken()
    } catch (err) {
      if (err instanceof Error && err.message === 'Account is blocked') {
        stopPollingTimer()
        stopAutoCaptureScheduler()
        throw err
      }
      if (!deps.getAuthStatus().authenticated) {
        throw new Error('Session expired')
      }
      throw err
    }
    res = await deps.fetchFn(`${baseUrl}${urlPath}`, {
      ...init,
      headers: {
        ...(init.headers || {}),
        Authorization: `Bearer ${token}`
      }
    })
    if (await checkBlocked(res)) {
      deps.markAccountBlocked()
      stopPollingTimer()
      stopAutoCaptureScheduler()
      throw new Error('Account is blocked')
    }
    if (res.status === 401) {
      deps.markSessionExpired()
      throw new Error('Session expired')
    }
  }

  return res
}

export function isScreenshotLimitReachedForCurrentUser(): boolean {
  const userId = deps.getAuthStatus().user?.id
  if (!userId) return false
  return limitReachedForUserId === userId
}

export function getScreenshotSettingsState(): ScreenshotSettingsState {
  const userId = deps.getAuthStatus().user?.id ?? null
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
  monitorGeneration += 1
  lastSettingsRefreshAt = 0
  limitReachedForUserId = null
  handledCommandIds.clear()
  stopPollingTimer()
  stopAutoCaptureScheduler()
  cachedUserId = null
  cachedSettings = { ...DEFAULT_SETTINGS_STATE }
  emitSettingsChanged()
}

export async function refreshScreenshotSettings(): Promise<ScreenshotSettingsState> {
  const auth = deps.getAuthStatus()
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
      logWarn(
        'screenshotService',
        `Refresh screenshot settings failed: GET /api/screenshots/settings -> HTTP ${res.status}`
      )
      return getScreenshotSettingsState()
    }
    const data = (await res.json()) as {
      enabled?: boolean
      interval_minutes?: number
      consent_accepted?: boolean
      stored_count?: number
      max_per_user?: number
    }

    if (deps.getAuthStatus().user?.id !== userId) {
      return getScreenshotSettingsState()
    }

    const maxPerUser =
      typeof data.max_per_user === 'number' && data.max_per_user > 0 ? data.max_per_user : 10
    const storedCount =
      typeof data.stored_count === 'number' && data.stored_count >= 0 ? data.stored_count : 0

    cachedUserId = userId
    cachedSettings = {
      enabled: Boolean(data.enabled),
      interval_minutes:
        typeof data.interval_minutes === 'number' && data.interval_minutes > 0
          ? data.interval_minutes
          : 10,
      consent_accepted: Boolean(data.consent_accepted),
      stored_count: storedCount,
      max_per_user: maxPerUser,
      loaded: true
    }

    if (storedCount >= maxPerUser) {
      limitReachedForUserId = userId
    } else if (limitReachedForUserId === userId) {
      limitReachedForUserId = null
    }

    lastSettingsRefreshAt = deps.now()
    emitSettingsChanged()
    return { ...cachedSettings }
  } catch (err) {
    logErrorThrottled(
      'screenshot:settings',
      'screenshotService',
      'Refresh screenshot settings failed: GET /api/screenshots/settings',
      err
    )
    return getScreenshotSettingsState()
  }
}

async function captureActiveDisplayJpeg(): Promise<CapturedScreenshot | null> {
  const cursorPoint = screen.getCursorScreenPoint()
  const activeDisplay = screen.getDisplayNearestPoint(cursorPoint) ?? screen.getPrimaryDisplay()
  const aspectHeight =
    activeDisplay.size.width > 0
      ? Math.max(
          1,
          Math.round((activeDisplay.size.height / activeDisplay.size.width) * TARGET_CAPTURE_WIDTH)
        )
      : 720

  const sources = await desktopCapturer.getSources({
    types: ['screen'],
    thumbnailSize: { width: TARGET_CAPTURE_WIDTH, height: aspectHeight }
  })
  if (sources.length === 0) return null

  const activeId = String(activeDisplay.id)
  const source = sources.find((s) => s.display_id === activeId) ?? sources[0]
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
    capturedAt: new Date(deps.now()).toISOString()
  }
}

async function processPendingCommands(
  userId: string,
  entryId: string,
  generation: number,
  commands: PendingScreenshotCommand[]
): Promise<void> {
  const nowMs = deps.now()
  for (const cmd of commands) {
    if (
      generation !== monitorGeneration ||
      deps.getAuthStatus().user?.id !== userId ||
      (deps.getTimerState().status !== 'running' && deps.getTimerState().status !== 'paused')
    ) {
      return
    }
    if (cmd.user_id !== userId) {
      logWarn(
        'screenshotService',
        `Ignoring command for another user: requestId=${cmd.id} targetUserId=${cmd.user_id} desktopUserId=${userId}`
      )
      continue
    }
    if (handledCommandIds.has(cmd.id)) continue
    if (captureInFlight) return

    const expiresMs = Date.parse(cmd.expires_at)
    if (!Number.isFinite(expiresMs) || expiresMs <= nowMs) {
      handledCommandIds.add(cmd.id)
      continue
    }

    const receivedAt = new Date(deps.now()).toISOString()
    logInfo(
      'screenshotService',
      `Command received: requestId=${cmd.id} targetUserId=${cmd.user_id} requestedBy=${cmd.requested_by ?? 'unknown'} desktopUserId=${userId} receivedAt=${receivedAt}`
    )

    handledCommandIds.add(cmd.id)
    captureInFlight = true
    try {
      const captureStartedAt = new Date(deps.now()).toISOString()
      logInfo(
        'screenshotService',
        `Capture started: requestId=${cmd.id} desktopUserId=${userId} captureStartedAt=${captureStartedAt}`
      )
      const capture = await deps.captureDisplay()
      if (!capture) {
        logWarn(
          'screenshotService',
          `Capture returned empty display: requestId=${cmd.id} desktopUserId=${userId} finalStatus=failed`
        )
        continue
      }

      const latestTimer = deps.getTimerState()
      const activeEntryId = latestTimer.entryId || entryId
      if (
        generation !== monitorGeneration ||
        deps.getAuthStatus().user?.id !== userId ||
        (latestTimer.status !== 'running' && latestTimer.status !== 'paused') ||
        !activeEntryId
      ) {
        return
      }

      try {
        await deps.runSync()
      } catch (syncErr) {
        logWarn('screenshotService', 'Sync before screenshot upload failed', syncErr)
      }

      const screenshotId = randomUUID()
      const params = new URLSearchParams({
        entry_id: activeEntryId,
        captured_at: capture.capturedAt,
        width: String(capture.width),
        height: String(capture.height),
        request_id: cmd.id
      })

      const res = await fetchWithAuth(`/api/screenshots/${screenshotId}?${params.toString()}`, {
        method: 'POST',
        headers: { 'Content-Type': 'image/jpeg' },
        body: new Uint8Array(capture.buffer)
      })

      if (res.status === 201 || res.status === 200) {
        const uploadCompletedAt = new Date(deps.now()).toISOString()
        logInfo(
          'screenshotService',
          `Upload completed: requestId=${cmd.id} screenshotId=${screenshotId} targetUserId=${cmd.user_id} requestedBy=${cmd.requested_by ?? 'unknown'} desktopUserId=${userId} receivedAt=${receivedAt} uploadCompletedAt=${uploadCompletedAt} finalStatus=${res.status === 200 ? 'deduplicated' : 'completed'}`
        )
        if (cachedUserId === userId) {
          cachedSettings = {
            ...cachedSettings,
            stored_count: Math.min(cachedSettings.max_per_user, cachedSettings.stored_count + 1)
          }
          emitSettingsChanged()
        }
        continue
      }

      const errBody = (await res.json().catch(() => ({}))) as {
        error?: string
        code?: string
        count?: number
        max?: number
        message?: string
      }
      const errText = errBody.message || errBody.error || errBody.code || res.statusText
      logWarn(
        'screenshotService',
        `Upload screenshot failed: POST /api/screenshots/${screenshotId} -> HTTP ${res.status}${errText ? ` (${errText})` : ''}`
      )

      if (res.status === 409 && errBody.code === 'LIMIT_REACHED') {
        limitReachedForUserId = userId
        if (cachedUserId === userId) {
          const max = typeof errBody.max === 'number' ? errBody.max : cachedSettings.max_per_user
          const count = typeof errBody.count === 'number' ? errBody.count : max
          cachedSettings = { ...cachedSettings, stored_count: count, max_per_user: max }
          emitSettingsChanged()
        }
      }
    } finally {
      captureInFlight = false
    }
  }
}

export async function pollPendingCaptureCommandsOnce(): Promise<void> {
  if (pollInFlight || captureInFlight) return

  const auth = deps.getAuthStatus()
  const userId = auth.user?.id ?? null
  const timer = deps.getTimerState()
  if (
    !auth.authenticated ||
    !userId ||
    (timer.status !== 'running' && timer.status !== 'paused') ||
    !timer.entryId
  ) {
    stopPollingTimer()
    return
  }

  const generation = monitorGeneration
  pollInFlight = true
  try {
    if (
      !cachedSettings.loaded ||
      cachedUserId !== userId ||
      deps.now() - lastSettingsRefreshAt >= SETTINGS_REFRESH_INTERVAL_MS
    ) {
      await refreshScreenshotSettings()
    }

    const res = await fetchWithAuth('/api/screenshots/requests/pending', { method: 'GET' })
    if (!res.ok) {
      logWarn(
        'screenshotService',
        `Poll pending screenshot commands failed: GET /api/screenshots/requests/pending -> HTTP ${res.status}`
      )
      return
    }

    const payload = (await res.json()) as { requests?: PendingScreenshotCommand[] }
    const latestTimer = deps.getTimerState()
    if (
      generation !== monitorGeneration ||
      deps.getAuthStatus().user?.id !== userId ||
      (latestTimer.status !== 'running' && latestTimer.status !== 'paused') ||
      !latestTimer.entryId
    ) {
      return
    }

    const commands = Array.isArray(payload.requests) ? payload.requests : []
    if (commands.length > 0) {
      await processPendingCommands(userId, latestTimer.entryId, generation, commands)
    }
  } catch (err) {
    logErrorThrottled(
      'screenshot:poll',
      'screenshotService',
      'Poll pending screenshot commands failed: GET /api/screenshots/requests/pending',
      err
    )
  } finally {
    pollInFlight = false
  }
}

function stopAutoCaptureScheduler(): void {
  autoCaptureGeneration += 1
  autoCaptureActive = false
  if (autoCaptureTimer) {
    clearTimeout(autoCaptureTimer)
    autoCaptureTimer = null
  }
}

async function readTruncatedErrorBody(res: Response): Promise<{
  snippet: string
  parsed: { error?: string; code?: string; message?: string }
}> {
  const raw = await res.text().catch(() => '')
  const snippet = raw.replace(/\s+/g, ' ').trim().slice(0, 200)
  let parsed: { error?: string; code?: string; message?: string } = {}
  if (raw) {
    try {
      parsed = JSON.parse(raw) as { error?: string; code?: string; message?: string }
    } catch {
      // non-JSON response body
    }
  }
  return { snippet, parsed }
}

async function uploadAutoScreenshotWithRotate(
  userId: string,
  screenshotId: string,
  params: URLSearchParams,
  imageBuffer: Buffer,
  entryStartedAtMs?: number | null
): Promise<boolean> {
  const postOnce = async (queryParams: URLSearchParams): Promise<Response> =>
    fetchWithAuth(`/api/screenshots/${screenshotId}?${queryParams.toString()}`, {
      method: 'POST',
      headers: { 'Content-Type': 'image/jpeg' },
      body: new Uint8Array(imageBuffer)
    })

  let res = await postOnce(params)
  if (res.status === 201 || res.status === 200) {
    return true
  }

  let { snippet, parsed } = await readTruncatedErrorBody(res)

  if (res.status === 400 && parsed.error === 'invalid_captured_at') {
    const serverDateHeader = res.headers?.get?.('date')
    const serverNowMs = serverDateHeader ? Date.parse(serverDateHeader) : Number.NaN
    if (Number.isFinite(serverNowMs)) {
      const adjustedParams = new URLSearchParams(params.toString())
      adjustedParams.set(
        'captured_at',
        clampCapturedAtToEntryWindow(
          adjustedParams.get('captured_at') ?? '',
          entryStartedAtMs,
          serverNowMs
        )
      )
      res = await postOnce(adjustedParams)
      if (res.status === 201 || res.status === 200) {
        return true
      }
      ;({ snippet, parsed } = await readTruncatedErrorBody(res))
    }
  }

  if (res.status === 409 && parsed.code === 'LIMIT_REACHED') {
    const delRes = await fetchWithAuth(
      `/api/screenshots?user_id=${encodeURIComponent(userId)}&oldest=1`,
      { method: 'DELETE' }
    )
    if (!delRes.ok) {
      const delErr = await readTruncatedErrorBody(delRes)
      logErrorThrottled(
        'screenshot:autoRotate',
        'screenshotService',
        `Auto-screenshot rotate failed: DELETE oldest -> HTTP ${delRes.status}${delErr.snippet ? ` (${delErr.snippet})` : ''}`
      )
      return false
    }
    res = await postOnce(params)
    if (res.status === 201 || res.status === 200) {
      return true
    }
    ;({ snippet } = await readTruncatedErrorBody(res))
  }

  logErrorThrottled(
    'screenshot:autoUpload',
    'screenshotService',
    `Auto-screenshot upload failed: HTTP ${res.status}${snippet ? ` (${snippet})` : ''}`
  )
  return false
}

async function executeAutoCaptureOnce(expectedGeneration: number): Promise<void> {
  if (expectedGeneration !== autoCaptureGeneration) return

  const auth = deps.getAuthStatus()
  const userId = auth.user?.id ?? null
  const timer = deps.getTimerState()
  if (
    !auth.authenticated ||
    !userId ||
    timer.status !== 'running' ||
    !timer.entryId ||
    !shouldAutoCaptureRole(auth.user?.role)
  ) {
    stopAutoCaptureScheduler()
    return
  }

  if (captureInFlight) {
    logInfo('screenshotService', 'Auto-screenshot skipped (capture already in flight); rescheduling')
    scheduleNextAutoCapture(expectedGeneration)
    return
  }

  captureInFlight = true
  try {
    const capture = await deps.captureDisplay()
    if (!capture || !Buffer.isBuffer(capture.buffer) || capture.buffer.length === 0) {
      logWarn('screenshotService', 'Auto-screenshot capture returned empty display')
      return
    }

    const postTimer = deps.getTimerState()
    if (
      expectedGeneration !== autoCaptureGeneration ||
      deps.getAuthStatus().user?.id !== userId ||
      postTimer.status !== 'running' ||
      !postTimer.entryId
    ) {
      return
    }

    try {
      await deps.runSync()
    } catch (syncErr) {
      logWarn('screenshotService', 'Sync before auto-screenshot upload failed', syncErr)
    }

    const syncedTimer = deps.getTimerState()
    if (
      expectedGeneration !== autoCaptureGeneration ||
      syncedTimer.status !== 'running' ||
      !syncedTimer.entryId
    ) {
      return
    }

    const screenshotId = randomUUID()
    const safeCapturedAt = clampCapturedAtToEntryWindow(
      capture.capturedAt,
      syncedTimer.startedAt,
      deps.now()
    )
    const params = new URLSearchParams({
      entry_id: syncedTimer.entryId,
      captured_at: safeCapturedAt
    })
    if (Number.isInteger(capture.width) && capture.width > 0) {
      params.set('width', String(capture.width))
    }
    if (Number.isInteger(capture.height) && capture.height > 0) {
      params.set('height', String(capture.height))
    }

    const uploaded = await uploadAutoScreenshotWithRotate(
      userId,
      screenshotId,
      params,
      capture.buffer,
      syncedTimer.startedAt
    )
    if (uploaded) {
      deps.notifyAutoCapture()
      if (cachedUserId === userId) {
        cachedSettings = {
          ...cachedSettings,
          stored_count: Math.min(cachedSettings.max_per_user, cachedSettings.stored_count + 1)
        }
        emitSettingsChanged()
      }
    }
  } catch (err) {
    logWarn(
      'screenshotService',
      `Auto-screenshot failed: ${err instanceof Error ? err.message : String(err)}`
    )
  } finally {
    captureInFlight = false
    if (
      expectedGeneration === autoCaptureGeneration &&
      deps.getAuthStatus().authenticated &&
      deps.getTimerState().status === 'running' &&
      deps.getTimerState().entryId
    ) {
      scheduleNextAutoCapture(expectedGeneration)
    }
  }
}

function scheduleNextAutoCapture(expectedGeneration: number): void {
  if (expectedGeneration !== autoCaptureGeneration) return
  if (autoCaptureTimer) {
    clearTimeout(autoCaptureTimer)
    autoCaptureTimer = null
  }

  const testMode = isAutoScreenshotTestMode(
    deps.isPackaged(),
    deps.getEnv('AUTO_SCREENSHOT_TEST_MODE')
  )
  const delayMs = pickRandomAutoScreenshotDelayMs(testMode, deps.randomFn)
  const delaySec = Math.round(delayMs / 1000)
  logInfo(
    'screenshotService',
    `Next auto-screenshot in ${delaySec}s (mode=${testMode ? 'test' : 'prod'})`
  )

  autoCaptureTimer = setTimeout(() => {
    autoCaptureTimer = null
    void executeAutoCaptureOnce(expectedGeneration)
  }, delayMs)
  if (typeof autoCaptureTimer.unref === 'function') {
    autoCaptureTimer.unref()
  }
}

function syncPollingWithTimer(state: TimerState): void {
  const auth = deps.getAuthStatus()
  if (
    (state.status === 'running' || state.status === 'paused') &&
    state.entryId &&
    auth.authenticated &&
    auth.user?.id
  ) {
    if (!pollTimer) {
      pollTimer = setInterval(() => {
        void pollPendingCaptureCommandsOnce()
      }, COMMAND_POLL_INTERVAL_MS)
      if (typeof pollTimer.unref === 'function') {
        pollTimer.unref()
      }
      void pollPendingCaptureCommandsOnce()
    }
  } else {
    stopPollingTimer()
  }

  if (
    state.status === 'running' &&
    state.entryId &&
    auth.authenticated &&
    auth.user?.id &&
    shouldAutoCaptureRole(auth.user?.role)
  ) {
    if (!autoCaptureActive) {
      autoCaptureActive = true
      scheduleNextAutoCapture(autoCaptureGeneration)
    }
  } else {
    stopAutoCaptureScheduler()
  }
}

export function initScreenshotMonitor(): void {
  if (unsubscribeTimer) return
  unsubscribeTimer = deps.onTimerStateChange((state) => {
    syncPollingWithTimer(state)
  })
  syncPollingWithTimer(deps.getTimerState())
}

export function stopScreenshotMonitor(): void {
  monitorGeneration += 1
  stopPollingTimer()
  stopAutoCaptureScheduler()
  if (unsubscribeTimer) {
    unsubscribeTimer()
    unsubscribeTimer = null
  }
}

export async function captureScreenshotForUser(
  userId: string
): Promise<{ ok: true; screenshot_id: string | null }> {
  const auth = deps.getAuthStatus()
  const serverUrl = deps.getServerUrl()
  if (!auth.authenticated || !serverUrl) {
    throw new Error('Not signed in or server not configured')
  }

  const res = await fetchWithAuth('/api/screenshots/requests', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ user_id: userId })
  })

  if (res.status === 401) throw new Error('Session expired. Sign in again.')
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as {
      error?: string
      code?: string
      message?: string
    }
    const msg = body.message || body.error || `Failed to capture screenshot (HTTP ${res.status})`
    logWarn(
      'screenshotService',
      `Trigger screenshot failed: POST /api/screenshots/requests -> HTTP ${res.status} (${msg})`
    )
    throw new Error(msg)
  }

  const created = (await res.json()) as { request?: PendingScreenshotCommand }
  const requestId = created.request?.id
  if (!requestId) {
    throw new Error('Invalid server response when triggering screenshot.')
  }

  logInfo(
    'screenshotService',
    `Triggered capture command: requestId=${requestId} targetUserId=${userId} requestedBy=${auth.user?.id ?? 'unknown'} desktopUserId=${auth.user?.id ?? 'unknown'} status=${created.request?.status ?? 'pending'}`
  )

  // If admin is capturing their own screen, immediately process the pending command locally
  if (auth.user?.id === userId) {
    void pollPendingCaptureCommandsOnce()
  }

  const deadline = deps.now() + deps.captureTimeoutMs
  while (deps.now() < deadline) {
    await deps.sleep(CAPTURE_STATUS_POLL_MS)
    const statusRes = await fetchWithAuth(`/api/screenshots/requests/${requestId}`, {
      method: 'GET'
    })
    if (!statusRes.ok) continue

    const statusPayload = (await statusRes.json()) as { request?: PendingScreenshotCommand }
    const req = statusPayload.request
    if (!req) continue

    if (req.status === 'completed') {
      logInfo(
        'screenshotService',
        `Capture command completed: requestId=${requestId} targetUserId=${userId} screenshotId=${req.screenshot_id ?? 'unknown'} finalStatus=completed`
      )
      return { ok: true, screenshot_id: req.screenshot_id ?? null }
    }
    if (req.status === 'failed') {
      logWarn(
        'screenshotService',
        `Capture command failed: requestId=${requestId} targetUserId=${userId} reason=${req.failure_reason ?? 'unknown'} finalStatus=failed`
      )
      if (req.failure_reason === 'LIMIT_REACHED') {
        throw new Error('Screenshot limit reached (10/10). Delete existing screenshots first.')
      }
      throw new Error(req.failure_reason || 'Screenshot capture failed.')
    }
    if (req.status === 'expired') {
      logWarn(
        'screenshotService',
        `Capture command expired: requestId=${requestId} targetUserId=${userId} finalStatus=expired`
      )
      throw new Error('Screenshot capture timed out.')
    }
  }

  // Expire the still-pending command on the server so it cannot be captured/uploaded late
  try {
    await fetchWithAuth(`/api/screenshots/requests/${requestId}/expire`, { method: 'POST' })
  } catch {
    // Best-effort expire
  }
  logWarn(
    'screenshotService',
    `Capture command timed out: requestId=${requestId} targetUserId=${userId} requestedBy=${auth.user?.id ?? 'unknown'} finalStatus=expired`
  )
  throw new Error('User device did not respond in time (offline or not actively tracking).')
}

export async function getScreenshots(params: {
  user_id?: string
  from?: string
  to?: string
  limit?: number
  offset?: number
}): Promise<{
  items?: Array<{
    id: string
    captured_at: string
    storage_path: string
    size_bytes: number
    width: number | null
    height: number | null
  }>
  screenshots?: Array<{
    id: string
    captured_at: string
    storage_path: string
    size_bytes: number
    width: number | null
    height: number | null
  }>
  total?: number
  max_per_user?: number
}> {
  const auth = deps.getAuthStatus()
  const serverUrl = deps.getServerUrl()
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
    logWarn('screenshotService', `Get screenshots failed: GET /api/screenshots -> HTTP ${res.status}`)
    const body = (await res.json().catch(() => ({}))) as { error?: string }
    throw new Error(body.error || `Failed to get screenshots (HTTP ${res.status})`)
  }

  return await res.json()
}

export async function getScreenshotUrl(
  screenshotId: string
): Promise<{ url: string; filename: string; expires_in_seconds: number }> {
  const auth = deps.getAuthStatus()
  const serverUrl = deps.getServerUrl()
  if (!auth.authenticated || !serverUrl) {
    throw new Error('Not signed in or server not configured')
  }

  const res = await fetchWithAuth(`/api/screenshots/${screenshotId}/url`, { method: 'GET' })

  if (res.status === 401) throw new Error('Session expired. Sign in again.')
  if (res.status === 403) throw new Error('Admin only.')
  if (res.status === 404) throw new Error('Screenshot not found.')
  if (!res.ok) {
    logWarn(
      'screenshotService',
      `Get screenshot URL failed: GET /api/screenshots/${screenshotId}/url -> HTTP ${res.status}`
    )
    const body = (await res.json().catch(() => ({}))) as { error?: string }
    throw new Error(body.error || `Failed to get screenshot URL (HTTP ${res.status})`)
  }

  return await res.json()
}

export async function deleteAllScreenshotsForUser(
  userId: string
): Promise<{ success: boolean; deleted_count: number; failed_count: number }> {
  const auth = deps.getAuthStatus()
  const serverUrl = deps.getServerUrl()
  if (!auth.authenticated || !serverUrl) {
    throw new Error('Not signed in or server not configured')
  }

  const res = await fetchWithAuth(
    `/api/screenshots?user_id=${encodeURIComponent(userId)}&all=true`,
    { method: 'DELETE' }
  )

  if (res.status === 401) throw new Error('Session expired. Sign in again.')
  if (res.status === 403) throw new Error('Admin only.')
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string }
    const msg = body.error || `Failed to delete screenshots (HTTP ${res.status})`
    logWarn(
      'screenshotService',
      `Delete all screenshots failed: DELETE /api/screenshots?user_id=${userId}&all=true -> HTTP ${res.status} (${msg})`
    )
    throw new Error(msg)
  }

  const data = (await res.json()) as {
    success?: boolean
    deleted_count?: number
    failed_count?: number
  }

  if (auth.user?.id === userId) {
    limitReachedForUserId = null
    void refreshScreenshotSettings()
  }

  return {
    success: Boolean(data.success ?? true),
    deleted_count: Number(data.deleted_count ?? 0),
    failed_count: Number(data.failed_count ?? 0)
  }
}

export async function deleteScreenshot(
  screenshotId: string
): Promise<{ success: boolean }> {
  const auth = deps.getAuthStatus()
  const serverUrl = deps.getServerUrl()
  if (!auth.authenticated || !serverUrl) {
    throw new Error('Not signed in or server not configured')
  }

  const res = await fetchWithAuth(`/api/screenshots/${encodeURIComponent(screenshotId)}`, {
    method: 'DELETE'
  })

  if (res.status === 401) throw new Error('Session expired. Sign in again.')
  if (res.status === 403) throw new Error('Admin or owner only.')
  if (res.status === 404) throw new Error('Screenshot not found.')
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string }
    const msg = body.error || `Failed to delete screenshot (HTTP ${res.status})`
    logWarn(
      'screenshotService',
      `Delete screenshot failed: DELETE /api/screenshots/${screenshotId} -> HTTP ${res.status} (${msg})`
    )
    throw new Error(msg)
  }

  const data = (await res.json().catch(() => ({}))) as { success?: boolean }
  if (auth.user?.id) {
    void refreshScreenshotSettings()
  }

  return {
    success: Boolean(data.success ?? true)
  }
}

export async function downloadScreenshot(
  screenshotId: string
): Promise<{ ok: boolean; canceled?: boolean; filePath?: string }> {
  const auth = deps.getAuthStatus()
  const serverUrl = deps.getServerUrl()
  if (!auth.authenticated || !serverUrl) {
    throw new Error('Not signed in or server not configured')
  }

  const res = await fetchWithAuth(
    `/api/screenshots/${encodeURIComponent(screenshotId)}/download`,
    { method: 'GET' }
  )

  if (res.status === 401) throw new Error('Session expired. Sign in again.')
  if (res.status === 403) throw new Error('Admin only.')
  if (res.status === 404) throw new Error('Screenshot not found.')
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string }
    const msg = body.error || `Failed to prepare download (HTTP ${res.status})`
    logWarn(
      'screenshotService',
      `Download screenshot failed: GET /api/screenshots/${screenshotId}/download -> HTTP ${res.status} (${msg})`
    )
    throw new Error(msg)
  }

  const { url, filename } = (await res.json()) as { url?: string; filename?: string }
  if (!url) {
    throw new Error('Server did not return a download URL.')
  }

  const imgRes = await deps.fetchFn(url)
  if (!imgRes.ok) {
    throw new Error(`Failed to fetch screenshot file (HTTP ${imgRes.status})`)
  }
  const buffer = Buffer.from(await imgRes.arrayBuffer())

  const defaultName = filename || `screenshot-${screenshotId}.jpg`
  const focusedWindow = BrowserWindow.getFocusedWindow()
  const saveOptions: Electron.SaveDialogOptions = {
    title: 'Save Screenshot',
    defaultPath: defaultName,
    filters: [{ name: 'JPEG Image', extensions: ['jpg', 'jpeg'] }]
  }
  const result = focusedWindow
    ? await dialog.showSaveDialog(focusedWindow, saveOptions)
    : await dialog.showSaveDialog(saveOptions)

  if (result.canceled || !result.filePath) {
    return { ok: false, canceled: true }
  }

  await writeFile(result.filePath, buffer)
  return { ok: true, filePath: result.filePath }
}
