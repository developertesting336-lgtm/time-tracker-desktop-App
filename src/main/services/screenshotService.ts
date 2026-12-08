import {
  app,
  BrowserWindow,
  desktopCapturer,
  dialog,
  net,
  Notification,
  safeStorage,
  screen
} from 'electron'
import { mkdir, readdir, readFile, stat, unlink, writeFile } from 'fs/promises'
import * as path from 'path'
import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'crypto'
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
import {
  deleteAllOfflineScreenshots,
  deleteOfflineScreenshotById,
  getEntryById,
  getSetting,
  insertOfflineScreenshot,
  listAllOfflineScreenshots,
  listOfflineScreenshotsForUser,
  OfflineScreenshotRecord,
  setSetting,
  updateOfflineScreenshotAttempt
} from '../db'
import { onSyncSuccess, runFreshSync } from '../syncWorker'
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
  getEntryById?: typeof getEntryById
  getSetting?: typeof getSetting
  setSetting?: typeof setSetting
  insertOfflineScreenshot?: typeof insertOfflineScreenshot
  listOfflineScreenshotsForUser?: typeof listOfflineScreenshotsForUser
  listAllOfflineScreenshots?: typeof listAllOfflineScreenshots
  updateOfflineScreenshotAttempt?: typeof updateOfflineScreenshotAttempt
  deleteOfflineScreenshotById?: typeof deleteOfflineScreenshotById
  deleteAllOfflineScreenshots?: typeof deleteAllOfflineScreenshots
  onSyncSuccess?: typeof onSyncSuccess
  getUserDataPath?: () => string
  safeStorageApi?: {
    isEncryptionAvailable: () => boolean
    encryptString: (plainText: string) => Buffer
    decryptString: (encrypted: Buffer) => string
  }
  runSync?: () => Promise<void>
  fetchFn?: (url: string, init?: RequestInit) => Promise<Response>
  captureDisplay?: () => Promise<CapturedScreenshot | null>
  warmupDisplayCapture?: () => Promise<void>
  now?: () => number
  sleep?: (ms: number) => Promise<void>
  captureTimeoutMs?: number
  captureDisplayTimeoutMs?: number
  syncTimeoutMs?: number
  uploadTimeoutMs?: number
  commandBudgetMs?: number
  randomFn?: () => number
  isPackaged?: () => boolean
  getEnv?: (key: string) => string | undefined
  notifyAutoCapture?: () => void
}

const COMMAND_POLL_INTERVAL_MS = 3000
const SETTINGS_REFRESH_INTERVAL_MS = 60_000
const CAPTURE_WAIT_TIMEOUT_MS = 60_000
const CAPTURE_STATUS_POLL_MS = 1000
const CAPTURE_DISPLAY_TIMEOUT_MS = 15_000
const CAPTURE_RETRY_DELAY_MS = 600
const CAPTURE_MAX_ATTEMPTS = 3
const SYNC_ENSURE_TIMEOUT_MS = 10_000
const UPLOAD_REQUEST_TIMEOUT_MS = 15_000
const COMMAND_EXECUTION_BUDGET_MS = 50_000
const TARGET_CAPTURE_WIDTH = 1280
const MAX_UPLOAD_BYTES = 500_000

export const AUTO_CAPTURE_PROD_MIN_MS = 5 * 60_000
export const AUTO_CAPTURE_PROD_MAX_MS = 10 * 60_000
export const AUTO_CAPTURE_TEST_MIN_MS = 1 * 60_000
export const AUTO_CAPTURE_TEST_MAX_MS = 5 * 60_000
export const AUTO_CAPTURE_MAX_PER_HOUR = 6
export const AUTO_CAPTURE_WINDOW_MS = 60 * 60_000
const AUTO_CAPTURE_TIMESTAMPS_KEY = 'auto_capture_timestamps'
const OFFLINE_SCREENSHOT_KEY_SETTING = 'offline_screenshot_key'
const OFFLINE_SCREENSHOTS_DIR = 'offline-screenshots'
export const OFFLINE_QUEUE_MAX_AGE_MS = 24 * 60 * 60_000
export const OFFLINE_QUEUE_MAX_BYTES = 10 * 1024 * 1024
export const OFFLINE_QUEUE_MAX_ITEMS_CAP = 20
export const OFFLINE_QUEUE_DEFAULT_MAX_ITEMS = 10
export const OFFLINE_QUEUE_MAX_ATTEMPTS = 5
const OFFLINE_QUEUE_BASE_BACKOFF_MS = 30_000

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

export function pruneAutoCaptureTimestamps(
  timestamps: readonly number[],
  nowMs: number,
  windowMs: number = AUTO_CAPTURE_WINDOW_MS
): number[] {
  const cutoff = nowMs - windowMs
  return timestamps
    .filter((ts) => Number.isFinite(ts) && ts > cutoff && ts <= nowMs)
    .sort((a, b) => a - b)
}

export interface AutoCaptureDelayResult {
  delayMs: number
  inWindowCount: number
  cappedUntilMs: number | null
  prunedTimestamps: number[]
}

export function computeNextAutoCaptureDelayMs(
  nowMs: number,
  timestamps: readonly number[],
  randomDelayMs: number,
  testMode: boolean = false
): AutoCaptureDelayResult {
  const prunedTimestamps = pruneAutoCaptureTimestamps(timestamps, nowMs)
  if (testMode || prunedTimestamps.length < AUTO_CAPTURE_MAX_PER_HOUR) {
    return {
      delayMs: Math.max(0, randomDelayMs),
      inWindowCount: prunedTimestamps.length,
      cappedUntilMs: null,
      prunedTimestamps
    }
  }

  const oldestInWindow = prunedTimestamps[prunedTimestamps.length - AUTO_CAPTURE_MAX_PER_HOUR]
  const earliestAllowed = oldestInWindow + AUTO_CAPTURE_WINDOW_MS + 1000
  const randomTarget = nowMs + Math.max(0, randomDelayMs)
  const targetMs = Math.max(randomTarget, earliestAllowed)
  return {
    delayMs: Math.max(0, targetMs - nowMs),
    inWindowCount: prunedTimestamps.length,
    cappedUntilMs: earliestAllowed > randomTarget ? earliestAllowed : null,
    prunedTimestamps
  }
}

function resolveEntryStartedAtMs(entryId: string, userId: string): number | null {
  try {
    const entry = deps.getEntryById(entryId, userId)
    if (entry && typeof entry.started_at === 'number' && Number.isFinite(entry.started_at)) {
      return entry.started_at
    }
  } catch {
    // Ignore DB lookup errors so capture still proceeds without lower-bound clamping
  }
  return null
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
    getEntryById,
    getSetting,
    setSetting,
    insertOfflineScreenshot,
    listOfflineScreenshotsForUser,
    listAllOfflineScreenshots,
    updateOfflineScreenshotAttempt,
    deleteOfflineScreenshotById,
    deleteAllOfflineScreenshots,
    onSyncSuccess,
    getUserDataPath: () => app.getPath('userData'),
    safeStorageApi: {
      isEncryptionAvailable: () => Boolean(safeStorage?.isEncryptionAvailable?.()),
      encryptString: (plainText: string) => safeStorage.encryptString(plainText),
      decryptString: (encrypted: Buffer) => safeStorage.decryptString(encrypted)
    },
    runSync: runFreshSync,
    fetchFn: (url: string, init?: RequestInit) =>
      net.fetch(url, init) as unknown as Promise<Response>,
    captureDisplay: captureActiveDisplayJpeg,
    warmupDisplayCapture: async () => {
      const cursorPoint = screen.getCursorScreenPoint()
      const activeDisplay = screen.getDisplayNearestPoint(cursorPoint) ?? screen.getPrimaryDisplay()
      const aspectHeight =
        activeDisplay.size.width > 0
          ? Math.max(
              1,
              Math.round((activeDisplay.size.height / activeDisplay.size.width) * TARGET_CAPTURE_WIDTH)
            )
          : 720
      await desktopCapturer.getSources({
        types: ['screen'],
        thumbnailSize: { width: TARGET_CAPTURE_WIDTH, height: aspectHeight }
      })
    },
    now: () => Date.now(),
    sleep: (ms: number) => new Promise((resolve) => setTimeout(resolve, ms)),
    captureTimeoutMs: CAPTURE_WAIT_TIMEOUT_MS,
    captureDisplayTimeoutMs: CAPTURE_DISPLAY_TIMEOUT_MS,
    syncTimeoutMs: SYNC_ENSURE_TIMEOUT_MS,
    uploadTimeoutMs: UPLOAD_REQUEST_TIMEOUT_MS,
    commandBudgetMs: COMMAND_EXECUTION_BUDGET_MS,
    randomFn: () => Math.random(),
    isPackaged: () => Boolean((app as { isPackaged?: boolean } | undefined)?.isPackaged),
    getEnv: (key: string) => process.env[key],
    notifyAutoCapture: showSilentCaptureNotification
  }
}

let deps: Required<ScreenshotServiceDeps> = createDefaultDeps()

function debugLog(message: string, err?: unknown): void {
  if (deps.isPackaged() && deps.getEnv('CAPTURE_DEBUG') !== '1') return
  if (err !== undefined) {
    logWarn('screenshotService', `[CAPTURE-DEBUG] ${message}`, err)
  } else {
    logInfo('screenshotService', `[CAPTURE-DEBUG] ${message}`)
  }
}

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
let autoCaptureTimestamps: number[] | null = null
let displayWarmedUpOnLogin = false
let displayWarmedUpOnTimerStart = false
let lastSettingsRefreshAt = 0
let unsubscribeTimer: (() => void) | null = null
let unsubscribeSyncSuccess: (() => void) | null = null
let drainInFlight: Promise<void> | null = null
let inMemoryOfflineKey: Buffer | null = null
const handledCommandIds = new Set<string>()
const inFlightCommandIds = new Set<string>()

export function _setScreenshotServiceDepsForTest(overrides?: ScreenshotServiceDeps): void {
  stopScreenshotMonitor()
  clearScreenshotState()
  handledCommandIds.clear()
  inFlightCommandIds.clear()
  limitReachedForUserId = null
  lastSettingsRefreshAt = 0
  pollInFlight = false
  captureInFlight = false
  autoCaptureTimestamps = null
  displayWarmedUpOnLogin = false
  displayWarmedUpOnTimerStart = false
  drainInFlight = null
  inMemoryOfflineKey = null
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
  inMemoryOfflineKey = null
  void purgeOfflineScreenshotQueue()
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
    if (cachedUserId && cachedUserId !== userId) {
      void purgeOfflineScreenshotQueue()
    }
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
  const activeId = String(activeDisplay.id)

  for (let attempt = 1; attempt <= CAPTURE_MAX_ATTEMPTS; attempt += 1) {
    const sources = await desktopCapturer.getSources({
      types: ['screen'],
      thumbnailSize: { width: TARGET_CAPTURE_WIDTH, height: aspectHeight }
    })
    if (sources.length === 0) {
      debugLog(`captureActiveDisplayJpeg attempt=${attempt}/${CAPTURE_MAX_ATTEMPTS} empty reason=no_sources`)
    } else {
      const source = sources.find((s) => s.display_id === activeId) ?? sources[0]
      if (!source || source.thumbnail.isEmpty()) {
        debugLog(
          `captureActiveDisplayJpeg attempt=${attempt}/${CAPTURE_MAX_ATTEMPTS} empty reason=empty_thumbnail`
        )
      } else {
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

        if (buffer.length === 0) {
          debugLog(
            `captureActiveDisplayJpeg attempt=${attempt}/${CAPTURE_MAX_ATTEMPTS} empty reason=zero_byte_jpeg`
          )
        } else {
          debugLog(
            `captureActiveDisplayJpeg attempt=${attempt}/${CAPTURE_MAX_ATTEMPTS} ok bytes=${buffer.length}`
          )
          return {
            buffer,
            width: finalSize.width,
            height: finalSize.height,
            capturedAt: new Date(deps.now()).toISOString()
          }
        }
      }
    }

    if (attempt < CAPTURE_MAX_ATTEMPTS) {
      await deps.sleep(CAPTURE_RETRY_DELAY_MS)
    }
  }

  return null
}

async function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  label: string
): Promise<T> {
  let timer: NodeJS.Timeout | null = null
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(new Error(`${label} timed out after ${timeoutMs}ms`))
        }, timeoutMs)
        if (typeof timer.unref === 'function') {
          timer.unref()
        }
      })
    ])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

async function withAbortableTimeout<T>(
  fn: (signal: AbortSignal) => Promise<T>,
  timeoutMs: number,
  label: string
): Promise<T> {
  const controller = new AbortController()
  let timer: NodeJS.Timeout | null = null
  try {
    return await Promise.race([
      fn(controller.signal),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          controller.abort()
          reject(new Error(`${label} timed out after ${timeoutMs}ms`))
        }, timeoutMs)
        if (typeof timer.unref === 'function') {
          timer.unref()
        }
      })
    ])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

function warmupDisplayCaptureOnce(trigger: 'login' | 'timer_start'): void {
  if (trigger === 'login') {
    if (displayWarmedUpOnLogin) return
    displayWarmedUpOnLogin = true
  } else {
    if (displayWarmedUpOnTimerStart) return
    displayWarmedUpOnTimerStart = true
  }
  // Warm up desktopCapturer.getSources with a real-size thumbnail;
  // result is discarded and never stored or uploaded.
  const warmupTimer = setTimeout(() => {
    void Promise.resolve(deps.warmupDisplayCapture()).catch(() => {
      // Non-blocking warmup
    })
  }, 250)
  if (typeof warmupTimer.unref === 'function') {
    warmupTimer.unref()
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
    if (handledCommandIds.has(cmd.id) || inFlightCommandIds.has(cmd.id)) continue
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
    inFlightCommandIds.add(cmd.id)
    captureInFlight = true
    const commandDeadline = deps.now() + deps.commandBudgetMs
    const remainingBudgetMs = (): number => Math.max(0, commandDeadline - deps.now())
    try {
      const capBudget = Math.min(deps.captureDisplayTimeoutMs, remainingBudgetMs())
      if (capBudget <= 0) {
        debugLog(`Skipping capture (deadline exhausted): requestId=${cmd.id}`)
        await reportCaptureFailure(cmd.id, deps.getTimerState().pauseReason, 'capture_timeout')
        continue
      }

      debugLog(`captureDisplay() starting: requestId=${cmd.id} desktopUserId=${userId}`)
      let capture: CapturedScreenshot | null = null
      try {
        capture = await withTimeout(deps.captureDisplay(), capBudget, 'captureDisplay')
      } catch (captureErr) {
        const isTimeout =
          captureErr instanceof Error && captureErr.message.includes('timed out')
        logWarn(
          'screenshotService',
          `Capture ${isTimeout ? 'timed out (capture_timeout)' : 'threw error (capture_failed)'}: requestId=${cmd.id} desktopUserId=${userId} finalStatus=failed`,
          captureErr
        )
        await reportCaptureFailure(
          cmd.id,
          deps.getTimerState().pauseReason,
          isTimeout ? 'capture_timeout' : 'capture_failed'
        )
        continue
      }
      debugLog(
        `captureDisplay() returned: requestId=${cmd.id} result=${capture ? `${capture.buffer.length}bytes ${capture.width}x${capture.height} capturedAt=${capture.capturedAt}` : 'null'}`
      )
      if (!capture) {
        logWarn(
          'screenshotService',
          `Capture returned empty display: requestId=${cmd.id} desktopUserId=${userId} finalStatus=failed`
        )
        const pauseReason = deps.getTimerState().pauseReason
        await reportCaptureFailure(
          cmd.id,
          pauseReason,
          pauseReason === 'locked' || pauseReason === 'sleep' ? 'locked_or_asleep' : 'capture_empty'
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

      const syncBudget = Math.min(deps.syncTimeoutMs, remainingBudgetMs())
      if (syncBudget > 0) {
        debugLog(`runSync() starting: requestId=${cmd.id}`)
        try {
          // Race against bounded timeout; do not cancel underlying shared inFlightSync on timeout
          await withTimeout(deps.runSync(), syncBudget, 'runSync')
          debugLog(`runSync() finished: requestId=${cmd.id}`)
        } catch (syncErr) {
          debugLog(`runSync() did not complete before timeout/error: requestId=${cmd.id}`, syncErr)
        }
      } else {
        debugLog(`Skipping runSync (deadline exhausted): requestId=${cmd.id}`)
      }

      const syncedTimer = deps.getTimerState()
      const targetEntryId = syncedTimer.entryId || activeEntryId
      const entryStartedAtMs = resolveEntryStartedAtMs(targetEntryId, userId)
      const safeCapturedAt = clampCapturedAtToEntryWindow(
        capture.capturedAt,
        entryStartedAtMs,
        deps.now()
      )

      const screenshotId = randomUUID()
      const params = new URLSearchParams({
        entry_id: activeEntryId,
        captured_at: safeCapturedAt,
        request_id: cmd.id
      })
      if (Number.isInteger(capture.width) && capture.width > 0) {
        params.set('width', String(capture.width))
      }
      if (Number.isInteger(capture.height) && capture.height > 0) {
        params.set('height', String(capture.height))
      }

      const uploadBudget = Math.min(deps.uploadTimeoutMs, remainingBudgetMs())
      if (uploadBudget <= 0) {
        debugLog(`Skipping upload (deadline exhausted): requestId=${cmd.id}`)
        await reportCaptureFailure(cmd.id, syncedTimer.pauseReason, 'upload_timeout')
        continue
      }

      let uploadOutcome: {
        res: Response
        snippet: string
        parsed: { error?: string; code?: string; message?: string }
      }
      try {
        uploadOutcome = await withAbortableTimeout(
          (signal) =>
            postScreenshotWithDateRetry(
              screenshotId,
              params,
              capture.buffer,
              entryStartedAtMs,
              signal
            ),
          uploadBudget,
          'uploadScreenshot'
        )
      } catch (uploadErr) {
        const isTimeout =
          uploadErr instanceof Error && uploadErr.message.includes('timed out')
        logWarn(
          'screenshotService',
          `Upload screenshot ${isTimeout ? 'timed out (upload_timeout)' : 'threw error (upload_rejected)'}: POST /api/screenshots/${screenshotId} requestId=${cmd.id}`,
          uploadErr
        )
        await reportCaptureFailure(
          cmd.id,
          syncedTimer.pauseReason,
          isTimeout ? 'upload_timeout' : 'upload_rejected'
        )
        continue
      }
      let { res, snippet, parsed } = uploadOutcome
      const uploadDateHdr = res.headers?.get?.('date')
      const uploadServerMs = uploadDateHdr ? Date.parse(uploadDateHdr) : Number.NaN
      const uploadClockDiffMs = Number.isFinite(uploadServerMs) ? deps.now() - uploadServerMs : null
      debugLog(
        `Upload response: requestId=${cmd.id} screenshotId=${screenshotId} status=${res.status} clockDiffMs=${uploadClockDiffMs ?? 'unknown'}`
      )

      // On 404 "Time entry not found", await shared inFlightSync and retry upload once within budget
      const isEntryNotFound =
        res.status === 404 &&
        (parsed.error === 'Time entry not found' || snippet.includes('Time entry not found'))
      if (isEntryNotFound) {
        const retrySyncBudget = Math.min(deps.syncTimeoutMs, remainingBudgetMs())
        if (retrySyncBudget > 0) {
          debugLog(`404 entry not found; awaiting runSync before upload retry: requestId=${cmd.id}`)
          try {
            await withTimeout(deps.runSync(), retrySyncBudget, 'runSyncRetry')
          } catch (syncRetryErr) {
            debugLog(`runSync retry failed/timed out: requestId=${cmd.id}`, syncRetryErr)
          }
        }
        const retryUploadBudget = Math.min(deps.uploadTimeoutMs, remainingBudgetMs())
        if (retryUploadBudget > 0) {
          try {
            const retryOutcome = await withAbortableTimeout(
              (signal) =>
                postScreenshotWithDateRetry(
                  screenshotId,
                  params,
                  capture.buffer,
                  entryStartedAtMs,
                  signal
                ),
              retryUploadBudget,
              'uploadScreenshotRetry'
            )
            res = retryOutcome.res
            snippet = retryOutcome.snippet
            parsed = retryOutcome.parsed
            debugLog(
              `Upload retry response: requestId=${cmd.id} screenshotId=${screenshotId} status=${res.status}`
            )
          } catch (retryErr) {
            const isRetryTimeout =
              retryErr instanceof Error && retryErr.message.includes('timed out')
            logWarn(
              'screenshotService',
              `Upload retry ${isRetryTimeout ? 'timed out' : 'errored'}: requestId=${cmd.id}`,
              retryErr
            )
            await reportCaptureFailure(
              cmd.id,
              syncedTimer.pauseReason,
              isRetryTimeout ? 'upload_timeout' : 'entry_not_synced'
            )
            continue
          }
        } else {
          debugLog(`Skipping 404 upload retry (deadline exhausted): requestId=${cmd.id}`)
          await reportCaptureFailure(cmd.id, syncedTimer.pauseReason, 'entry_not_synced')
          continue
        }
      }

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

      logWarn(
        'screenshotService',
        `Upload screenshot failed: POST /api/screenshots/${screenshotId} -> HTTP ${res.status}${snippet ? ` (${snippet})` : ''}`
      )

      if (res.status === 409 && parsed.code === 'LIMIT_REACHED') {
        limitReachedForUserId = userId
        if (cachedUserId === userId) {
          const max = cachedSettings.max_per_user
          cachedSettings = { ...cachedSettings, stored_count: max, max_per_user: max }
          emitSettingsChanged()
        }
        continue
      }

      const stillEntryNotFound =
        res.status === 404 &&
        (parsed.error === 'Time entry not found' || snippet.includes('Time entry not found'))
      await reportCaptureFailure(
        cmd.id,
        syncedTimer.pauseReason,
        stillEntryNotFound ? 'entry_not_synced' : 'upload_rejected',
        stillEntryNotFound ? undefined : buildUploadFailureDetail(res.status, parsed)
      )
    } finally {
      inFlightCommandIds.delete(cmd.id)
      captureInFlight = false
    }
  }
}

export async function pollPendingCaptureCommandsOnce(): Promise<void> {
  if (pollInFlight || captureInFlight) {
    debugLog(`Poll skipped: pollInFlight=${pollInFlight} captureInFlight=${captureInFlight}`)
    return
  }

  const auth = deps.getAuthStatus()
  const userId = auth.user?.id ?? null
  const timer = deps.getTimerState()
  if (
    !auth.authenticated ||
    !userId ||
    (timer.status !== 'running' && timer.status !== 'paused') ||
    !timer.entryId
  ) {
    debugLog(
      `Poll skipped: authenticated=${auth.authenticated} userId=${userId ?? 'null'} timerStatus=${timer.status} entryId=${timer.entryId ?? 'null'}`
    )
    stopPollingTimer()
    return
  }

  const generation = monitorGeneration
  let commandsToProcess: PendingScreenshotCommand[] = []
  let activeEntryIdForCommands: string | null = null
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

    const pollDateHdr = res.headers?.get?.('date')
    const pollServerMs = pollDateHdr ? Date.parse(pollDateHdr) : Number.NaN
    const pollClockDiffMs = Number.isFinite(pollServerMs) ? deps.now() - pollServerMs : null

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
      debugLog(
        `Commands arrived: count=${commands.length} ids=${commands.map((c) => c.id).join(',')} clockDiffMs=${pollClockDiffMs ?? 'unknown'}`
      )
      commandsToProcess = commands
      activeEntryIdForCommands = latestTimer.entryId
    } else if (pollClockDiffMs !== null) {
      debugLog(`Poll ok (0 commands): userId=${userId} timerStatus=${latestTimer.status} clockDiffMs=${pollClockDiffMs}`)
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

  if (commandsToProcess.length > 0 && activeEntryIdForCommands) {
    await processPendingCommands(userId, activeEntryIdForCommands, generation, commandsToProcess)
  }
}

function saveAutoCaptureTimestamps(timestamps: number[]): void {
  try {
    deps.setSetting(AUTO_CAPTURE_TIMESTAMPS_KEY, JSON.stringify(timestamps))
  } catch {
    // Ignore settings store errors in unit tests / uninitialized DB
  }
}

function loadAutoCaptureTimestamps(nowMs: number): number[] {
  if (autoCaptureTimestamps === null) {
    try {
      const raw = deps.getSetting(AUTO_CAPTURE_TIMESTAMPS_KEY, '[]')
      const parsed = JSON.parse(raw)
      autoCaptureTimestamps = Array.isArray(parsed)
        ? parsed.filter((v): v is number => typeof v === 'number' && Number.isFinite(v))
        : []
    } catch {
      autoCaptureTimestamps = []
    }
  }
  const pruned = pruneAutoCaptureTimestamps(autoCaptureTimestamps, nowMs)
  if (pruned.length !== autoCaptureTimestamps.length) {
    autoCaptureTimestamps = pruned
    saveAutoCaptureTimestamps(pruned)
  }
  return pruned
}

function recordAutoCaptureSuccess(nowMs: number): void {
  const current = loadAutoCaptureTimestamps(nowMs)
  const next = pruneAutoCaptureTimestamps([...current, nowMs], nowMs)
  autoCaptureTimestamps = next
  saveAutoCaptureTimestamps(next)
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

interface ScreenshotFailureDetail {
  status: number
  code: string
}

function buildUploadFailureDetail(
  status: number,
  parsed: { error?: string; code?: string }
): ScreenshotFailureDetail {
  const rawCode = parsed.error || parsed.code || 'unknown'
  const code = rawCode.replace(/\s+/g, ' ').trim().slice(0, 60) || 'unknown'
  return { status, code }
}

async function reportCaptureFailure(
  requestId: string,
  pauseReason: TimerState['pauseReason'],
  reasonOverride?: string,
  detail?: ScreenshotFailureDetail
): Promise<void> {
  const reason =
    reasonOverride ??
    (pauseReason === 'locked' || pauseReason === 'sleep' ? 'locked_or_asleep' : 'capture_failed')
  try {
    const res = await fetchWithAuth(`/api/screenshots/requests/${requestId}/fail`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(detail ? { reason, detail } : { reason })
    })
    if (!res.ok) {
      const { snippet } = await readTruncatedErrorBody(res)
      logWarn(
        'screenshotService',
        `Report capture failure failed: POST /api/screenshots/requests/${requestId}/fail -> HTTP ${res.status}${snippet ? ` (${snippet})` : ''}`
      )
    }
  } catch (err) {
    logWarn(
      'screenshotService',
      `Report capture failure error: requestId=${requestId} reason=${reason}`,
      err
    )
  }
}

async function postScreenshotWithDateRetry(
  screenshotId: string,
  params: URLSearchParams,
  imageBuffer: Buffer,
  _entryStartedAtMs?: number | null,
  signal?: AbortSignal
): Promise<{
  res: Response
  snippet: string
  parsed: { error?: string; code?: string; message?: string }
}> {
  const res = await fetchWithAuth(`/api/screenshots/${screenshotId}?${params.toString()}`, {
    method: 'POST',
    headers: { 'Content-Type': 'image/jpeg' },
    body: new Uint8Array(imageBuffer),
    ...(signal ? { signal } : {})
  })
  if (res.status === 201 || res.status === 200) {
    return { res, snippet: '', parsed: {} }
  }

  const { snippet, parsed } = await readTruncatedErrorBody(res)
  if (signal?.aborted) {
    throw new Error('uploadScreenshot aborted')
  }

  return { res, snippet, parsed }
}

function getOfflineScreenshotsDir(): string {
  return path.join(deps.getUserDataPath(), OFFLINE_SCREENSHOTS_DIR)
}

function getOfflineQueueMaxItems(): number {
  if (cachedSettings.loaded && cachedSettings.max_per_user > 0) {
    return Math.min(OFFLINE_QUEUE_MAX_ITEMS_CAP, cachedSettings.max_per_user)
  }
  return OFFLINE_QUEUE_DEFAULT_MAX_ITEMS
}

async function safeUnlink(filePath: string): Promise<void> {
  try {
    await unlink(filePath)
  } catch {
    // Ignore missing or already-removed files
  }
}

function getOrCreateOfflineKey(): Buffer {
  if (inMemoryOfflineKey) return inMemoryOfflineKey

  const ss = deps.safeStorageApi
  if (ss.isEncryptionAvailable()) {
    try {
      const storedB64 = deps.getSetting(OFFLINE_SCREENSHOT_KEY_SETTING, '')
      if (storedB64) {
        const hex = ss.decryptString(Buffer.from(storedB64, 'base64'))
        const buf = Buffer.from(hex, 'hex')
        if (buf.length === 32) {
          inMemoryOfflineKey = buf
          return buf
        }
      }
    } catch {
      // Regenerate key if unreadable
    }
  }

  const freshKey = randomBytes(32)
  inMemoryOfflineKey = freshKey
  if (ss.isEncryptionAvailable()) {
    try {
      const encrypted = ss.encryptString(freshKey.toString('hex'))
      deps.setSetting(OFFLINE_SCREENSHOT_KEY_SETTING, encrypted.toString('base64'))
    } catch {
      // Keep in-memory key only if persisting fails
    }
  }
  return freshKey
}

function encryptOfflineBuffer(plain: Buffer): Buffer {
  const key = getOrCreateOfflineKey()
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  const ciphertext = Buffer.concat([cipher.update(plain), cipher.final()])
  const authTag = cipher.getAuthTag()
  return Buffer.concat([iv, authTag, ciphertext])
}

function decryptOfflineBuffer(encrypted: Buffer): Buffer | null {
  if (encrypted.length <= 28) return null
  try {
    const key = getOrCreateOfflineKey()
    const iv = encrypted.subarray(0, 12)
    const authTag = encrypted.subarray(12, 28)
    const ciphertext = encrypted.subarray(28)
    const decipher = createDecipheriv('aes-256-gcm', key, iv)
    decipher.setAuthTag(authTag)
    return Buffer.concat([decipher.update(ciphertext), decipher.final()])
  } catch {
    return null
  }
}

function isQueueableStatus(status: number): boolean {
  return status >= 500 || status === 401 || status === 408 || status === 429
}

function isEntryNotFoundResponse(status: number, parsed: { error?: string }, snippet: string): boolean {
  return (
    status === 404 &&
    (parsed.error === 'Time entry not found' || snippet.includes('Time entry not found'))
  )
}

async function enforceOfflineQueueLimits(nowMs: number): Promise<void> {
  let rows: OfflineScreenshotRecord[]
  try {
    rows = deps.listAllOfflineScreenshots()
  } catch {
    return
  }

  const surviving: OfflineScreenshotRecord[] = []
  for (const row of rows) {
    if (nowMs - row.created_at > OFFLINE_QUEUE_MAX_AGE_MS) {
      try {
        deps.deleteOfflineScreenshotById(row.id)
      } catch {
        // ignore
      }
      await safeUnlink(row.file_path)
    } else {
      surviving.push(row)
    }
  }

  const maxItems = getOfflineQueueMaxItems()
  let totalBytes = surviving.reduce((sum, r) => sum + Math.max(0, r.byte_size), 0)
  while (
    surviving.length > 0 &&
    (surviving.length > maxItems || totalBytes > OFFLINE_QUEUE_MAX_BYTES)
  ) {
    const oldest = surviving.shift()!
    totalBytes -= Math.max(0, oldest.byte_size)
    try {
      deps.deleteOfflineScreenshotById(oldest.id)
    } catch {
      // ignore
    }
    await safeUnlink(oldest.file_path)
  }
}

export async function cleanupOfflineScreenshotOrphans(): Promise<void> {
  let rows: OfflineScreenshotRecord[] = []
  try {
    rows = deps.listAllOfflineScreenshots()
  } catch {
    return
  }

  const validPaths = new Set<string>()
  for (const row of rows) {
    try {
      await stat(row.file_path)
      validPaths.add(path.resolve(row.file_path))
    } catch {
      try {
        deps.deleteOfflineScreenshotById(row.id)
      } catch {
        // ignore
      }
    }
  }

  const dir = getOfflineScreenshotsDir()
  try {
    const entries = await readdir(dir)
    for (const name of entries) {
      const fullPath = path.resolve(path.join(dir, name))
      if (!validPaths.has(fullPath)) {
        await safeUnlink(fullPath)
      }
    }
  } catch {
    // Directory may not exist yet
  }
}

export async function purgeOfflineScreenshotQueue(): Promise<void> {
  try {
    const rows = deps.deleteAllOfflineScreenshots()
    for (const row of rows) {
      await safeUnlink(row.file_path)
    }
  } catch {
    // Ignore DB errors during shutdown/test reset
  }
}

async function enqueueOfflineScreenshot(params: {
  id: string
  userId: string
  entryId: string
  capturedAt: string
  width: number | null
  height: number | null
  buffer: Buffer
  nowMs: number
}): Promise<boolean> {
  try {
    const dir = getOfflineScreenshotsDir()
    await mkdir(dir, { recursive: true })
    const filePath = path.join(dir, `${params.id}.enc`)
    const encrypted = encryptOfflineBuffer(params.buffer)
    await writeFile(filePath, encrypted)
    deps.insertOfflineScreenshot({
      id: params.id,
      user_id: params.userId,
      entry_id: params.entryId,
      captured_at: params.capturedAt,
      width: params.width,
      height: params.height,
      byte_size: encrypted.length,
      file_path: filePath,
      created_at: params.nowMs,
      attempts: 0,
      next_attempt_at: 0
    })
    await enforceOfflineQueueLimits(params.nowMs)
    logInfo('screenshotService', `Queued automatic screenshot offline: id=${params.id}`)
    return true
  } catch (err) {
    logWarn(
      'screenshotService',
      `Failed to queue automatic screenshot offline: ${err instanceof Error ? err.message : String(err)}`
    )
    return false
  }
}

export async function drainOfflineScreenshotQueue(): Promise<void> {
  if (drainInFlight) {
    return drainInFlight
  }

  const auth = deps.getAuthStatus()
  const userId = auth.user?.id ?? null
  if (!auth.authenticated || !userId) {
    return
  }

  drainInFlight = (async () => {
    const nowMs = deps.now()
    await enforceOfflineQueueLimits(nowMs)

    let rows: OfflineScreenshotRecord[] = []
    try {
      rows = deps.listOfflineScreenshotsForUser(userId)
    } catch {
      return
    }

    for (const item of rows) {
      const latestAuth = deps.getAuthStatus()
      if (!latestAuth.authenticated || latestAuth.user?.id !== userId) {
        return
      }
      if (item.next_attempt_at > deps.now()) {
        continue
      }

      let plainBuffer: Buffer | null = null
      try {
        const enc = await readFile(item.file_path)
        plainBuffer = decryptOfflineBuffer(enc)
      } catch {
        plainBuffer = null
      }
      if (!plainBuffer || plainBuffer.length === 0) {
        logWarn('screenshotService', `Dropping unreadable queued screenshot: id=${item.id}`)
        deps.deleteOfflineScreenshotById(item.id)
        await safeUnlink(item.file_path)
        continue
      }

      const params = new URLSearchParams({
        entry_id: item.entry_id,
        captured_at: item.captured_at
      })
      if (item.width && item.width > 0) params.set('width', String(item.width))
      if (item.height && item.height > 0) params.set('height', String(item.height))

      const uploadOnce = async (): Promise<{
        ok: boolean
        status: number
        snippet: string
        parsed: { error?: string; code?: string; message?: string }
        networkError: boolean
      }> => {
        try {
          const outcome = await withAbortableTimeout(
            (signal) => postScreenshotWithDateRetry(item.id, params, plainBuffer!, null, signal),
            deps.uploadTimeoutMs,
            'offlineDrainUpload'
          )
          return {
            ok: outcome.res.status === 201 || outcome.res.status === 200,
            status: outcome.res.status,
            snippet: outcome.snippet,
            parsed: outcome.parsed,
            networkError: false
          }
        } catch {
          return { ok: false, status: 0, snippet: '', parsed: {}, networkError: true }
        }
      }

      let result = await uploadOnce()

      if (!result.ok && !result.networkError && isEntryNotFoundResponse(result.status, result.parsed, result.snippet)) {
        try {
          await withTimeout(deps.runSync(), deps.syncTimeoutMs, 'offlineDrainSync')
        } catch {
          // Best-effort sync before retry
        }
        result = await uploadOnce()
      }

      if (!result.ok && !result.networkError && result.status === 409 && result.parsed.code === 'LIMIT_REACHED') {
        try {
          const delRes = await fetchWithAuth(
            `/api/screenshots?user_id=${encodeURIComponent(userId)}&oldest=1`,
            { method: 'DELETE' }
          )
          if (delRes.ok) {
            result = await uploadOnce()
          }
        } catch {
          result = { ...result, networkError: true }
        }
      }

      if (result.ok) {
        deps.deleteOfflineScreenshotById(item.id)
        await safeUnlink(item.file_path)
        logInfo('screenshotService', `Uploaded queued screenshot: id=${item.id} status=${result.status}`)
        if (cachedUserId === userId) {
          cachedSettings = {
            ...cachedSettings,
            stored_count: Math.min(cachedSettings.max_per_user, cachedSettings.stored_count + 1)
          }
          emitSettingsChanged()
        }
        continue
      }

      const shouldRetry =
        result.networkError ||
        isQueueableStatus(result.status) ||
        isEntryNotFoundResponse(result.status, result.parsed, result.snippet)

      if (!shouldRetry) {
        logWarn(
          'screenshotService',
          `Dropping queued screenshot on HTTP ${result.status}: id=${item.id}${result.snippet ? ` (${result.snippet})` : ''}`
        )
        deps.deleteOfflineScreenshotById(item.id)
        await safeUnlink(item.file_path)
        continue
      }

      const nextAttempts = item.attempts + 1
      if (nextAttempts >= OFFLINE_QUEUE_MAX_ATTEMPTS) {
        logWarn(
          'screenshotService',
          `Dropping queued screenshot after ${nextAttempts} failed attempts: id=${item.id}`
        )
        deps.deleteOfflineScreenshotById(item.id)
        await safeUnlink(item.file_path)
        continue
      }

      const backoffMs = OFFLINE_QUEUE_BASE_BACKOFF_MS * Math.pow(2, nextAttempts - 1)
      deps.updateOfflineScreenshotAttempt(item.id, nextAttempts, deps.now() + backoffMs)
    }
  })().finally(() => {
    drainInFlight = null
  })

  return drainInFlight
}

async function uploadAutoScreenshotWithRotate(
  userId: string,
  screenshotId: string,
  params: URLSearchParams,
  imageBuffer: Buffer,
  entryStartedAtMs?: number | null
): Promise<'uploaded' | 'queueable' | 'failed'> {
  let res: Response
  let snippet = ''
  let parsed: { error?: string; code?: string; message?: string } = {}
  try {
    const outcome = await postScreenshotWithDateRetry(
      screenshotId,
      params,
      imageBuffer,
      entryStartedAtMs
    )
    res = outcome.res
    snippet = outcome.snippet
    parsed = outcome.parsed
  } catch (err) {
    logWarn(
      'screenshotService',
      `Auto-screenshot upload network/timeout error (will queue): ${err instanceof Error ? err.message : String(err)}`
    )
    return 'queueable'
  }

  if (res.status === 201 || res.status === 200) {
    return 'uploaded'
  }

  if (isEntryNotFoundResponse(res.status, parsed, snippet)) {
    try {
      await withTimeout(deps.runSync(), deps.syncTimeoutMs, 'autoUploadSyncRetry')
      const retryOutcome = await postScreenshotWithDateRetry(
        screenshotId,
        params,
        imageBuffer,
        entryStartedAtMs
      )
      res = retryOutcome.res
      snippet = retryOutcome.snippet
      parsed = retryOutcome.parsed
      if (res.status === 201 || res.status === 200) {
        return 'uploaded'
      }
    } catch {
      return 'queueable'
    }
    if (isEntryNotFoundResponse(res.status, parsed, snippet)) {
      return 'queueable'
    }
  }

  if (res.status === 409 && parsed.code === 'LIMIT_REACHED') {
    try {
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
        return isQueueableStatus(delRes.status) ? 'queueable' : 'failed'
      }
      res = await fetchWithAuth(`/api/screenshots/${screenshotId}?${params.toString()}`, {
        method: 'POST',
        headers: { 'Content-Type': 'image/jpeg' },
        body: new Uint8Array(imageBuffer)
      })
      if (res.status === 201 || res.status === 200) {
        return 'uploaded'
      }
      ; ({ snippet, parsed } = await readTruncatedErrorBody(res))
    } catch {
      return 'queueable'
    }
  }

  if (isQueueableStatus(res.status)) {
    logWarn(
      'screenshotService',
      `Auto-screenshot upload deferred to offline queue: HTTP ${res.status}${snippet ? ` (${snippet})` : ''}`
    )
    return 'queueable'
  }

  logErrorThrottled(
    'screenshot:autoUpload',
    'screenshotService',
    `Auto-screenshot upload failed: HTTP ${res.status}${snippet ? ` (${snippet})` : ''}`
  )
  return 'failed'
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

    const captureTimeMs = deps.now()
    const screenshotId = randomUUID()
    const safeCapturedAt = clampCapturedAtToEntryWindow(
      capture.capturedAt,
      syncedTimer.startedAt,
      captureTimeMs
    )
    const params = new URLSearchParams({
      entry_id: syncedTimer.entryId,
      captured_at: safeCapturedAt
    })
    const validWidth = Number.isInteger(capture.width) && capture.width > 0 ? capture.width : null
    const validHeight = Number.isInteger(capture.height) && capture.height > 0 ? capture.height : null
    if (validWidth) {
      params.set('width', String(validWidth))
    }
    if (validHeight) {
      params.set('height', String(validHeight))
    }

    const testMode = isAutoScreenshotTestMode(
      deps.isPackaged(),
      deps.getEnv('AUTO_SCREENSHOT_TEST_MODE')
    )
    if (!testMode) {
      const currentWindow = loadAutoCaptureTimestamps(captureTimeMs)
      if (currentWindow.length >= AUTO_CAPTURE_MAX_PER_HOUR) {
        logInfo(
          'screenshotService',
          `Auto-screenshot skipped (hourly cap reached: inWindow=${currentWindow.length}/${AUTO_CAPTURE_MAX_PER_HOUR})`
        )
        return
      }
    }

    const outcome = await uploadAutoScreenshotWithRotate(
      userId,
      screenshotId,
      params,
      capture.buffer,
      syncedTimer.startedAt
    )
    if (outcome === 'uploaded') {
      recordAutoCaptureSuccess(captureTimeMs)
      deps.notifyAutoCapture()
      if (cachedUserId === userId) {
        cachedSettings = {
          ...cachedSettings,
          stored_count: Math.min(cachedSettings.max_per_user, cachedSettings.stored_count + 1)
        }
        emitSettingsChanged()
      }
    } else if (outcome === 'queueable') {
      const queued = await enqueueOfflineScreenshot({
        id: screenshotId,
        userId,
        entryId: syncedTimer.entryId,
        capturedAt: safeCapturedAt,
        width: validWidth,
        height: validHeight,
        buffer: capture.buffer,
        nowMs: captureTimeMs
      })
      if (queued) {
        // Count toward the 6/hr rolling cap at capture time
        recordAutoCaptureSuccess(captureTimeMs)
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
  const randomDelayMs = pickRandomAutoScreenshotDelayMs(testMode, deps.randomFn)
  const nowMs = deps.now()
  const currentWindow = loadAutoCaptureTimestamps(nowMs)
  const { delayMs, inWindowCount, cappedUntilMs } = computeNextAutoCaptureDelayMs(
    nowMs,
    currentWindow,
    randomDelayMs,
    testMode
  )
  const delaySec = Math.round(delayMs / 1000)
  const cappedText = cappedUntilMs
    ? `, cappedUntil=${new Date(cappedUntilMs).toISOString()}`
    : ''
  logInfo(
    'screenshotService',
    `Next auto-screenshot in ${delaySec}s (mode=${testMode ? 'test' : 'prod'}, inWindow=${inWindowCount}/${AUTO_CAPTURE_MAX_PER_HOUR}${cappedText})`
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
    warmupDisplayCaptureOnce('timer_start')
  } else {
    stopAutoCaptureScheduler()
  }
}

export function initScreenshotMonitor(): void {
  debugLog(`initScreenshotMonitor apiBaseUrl=${deps.getServerUrl() || 'unset'}`)
  if (!unsubscribeTimer) {
    unsubscribeTimer = deps.onTimerStateChange((state) => {
      syncPollingWithTimer(state)
    })
  }
  if (!unsubscribeSyncSuccess) {
    unsubscribeSyncSuccess = deps.onSyncSuccess(() => {
      void drainOfflineScreenshotQueue()
    })
  }
  syncPollingWithTimer(deps.getTimerState())
  void pollPendingCaptureCommandsOnce()
  if (deps.getAuthStatus().authenticated) {
    warmupDisplayCaptureOnce('login')
    void cleanupOfflineScreenshotOrphans().then(() => drainOfflineScreenshotQueue())
  }
}

export function stopScreenshotMonitor(): void {
  monitorGeneration += 1
  stopPollingTimer()
  stopAutoCaptureScheduler()
  if (unsubscribeTimer) {
    unsubscribeTimer()
    unsubscribeTimer = null
  }
  if (unsubscribeSyncSuccess) {
    unsubscribeSyncSuccess()
    unsubscribeSyncSuccess = null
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
