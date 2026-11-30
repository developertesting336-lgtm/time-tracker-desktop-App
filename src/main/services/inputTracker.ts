// src/main/services/inputTracker.ts
// Privacy-safe global input tracking service (Phase 6.5).
// Counts key presses, mouse clicks, and distinct mouse-active seconds only while timer is running.
// Never reads, stores, logs, or transmits key codes, key characters, positions, deltas, window contents, or per-event timestamps.

import { randomUUID } from 'crypto'
import { BrowserWindow, systemPreferences } from 'electron'
import { safeSendToWindow } from '../safeSend'
import { getSetting, insertInputBucket, setSetting } from '../db'

export type InputStatusReason =
  | 'ok'
  | 'disabled'
  | 'permission-denied'
  | 'unsupported-wayland'
  | 'load-failed'
  | 'crash-guard'

export interface InputStatus {
  available: boolean
  enabled: boolean
  reason: InputStatusReason
}

export interface InputStats {
  keys: number
  clicks: number
  mouseActiveSeconds: number
  bucketStart: number
  entryId: string | null
}

export interface UiohookLike {
  on(event: 'keydown' | 'mousedown' | 'wheel' | 'mousemove', listener: () => void): unknown
  start(): void
  stop(): void
}

export interface InputTrackerDeps {
  loadHook?: () => UiohookLike
  getSetting?: (key: string, defaultValue: string) => string
  setSetting?: (key: string, value: string) => void
  insertInputBucket?: typeof insertInputBucket
  getPlatform?: () => NodeJS.Platform
  getEnv?: (key: string) => string | undefined
  isTrustedAccessibility?: (prompt: boolean) => boolean
  getWindows?: () => BrowserWindow[]
  now?: () => number
}

const BUCKET_MS = 60_000
const BROADCAST_THROTTLE_MS = 1000
const SETTING_ENABLED_KEY = 'inputTrackingEnabled'
const SETTING_CRASH_GUARD_KEY = 'inputInitInProgress'

let tracking = false
let isTimerRunning = false
let currentEntryId: string | null = null
let featureEnabled = false
let hookStarted = false
let hookInstance: UiohookLike | null = null
let statusReason: InputStatusReason = 'disabled'

let bucketStart = 0
let keys = 0
let clicks = 0
let mouseActiveSeconds = 0
let lastMouseSec = 0
let flushTimer: NodeJS.Timeout | null = null
let lastBroadcastAt = 0

let deps: Required<InputTrackerDeps> = createDefaultDeps()

function createDefaultDeps(): Required<InputTrackerDeps> {
  return {
    loadHook: () => {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const mod = require('uiohook-napi') as { uIOhook: UiohookLike }
      return mod.uIOhook
    },
    getSetting,
    setSetting,
    insertInputBucket,
    getPlatform: () => process.platform,
    getEnv: (key: string) => process.env[key],
    isTrustedAccessibility: (prompt: boolean) => systemPreferences.isTrustedAccessibilityClient(prompt),
    getWindows: () => BrowserWindow.getAllWindows(),
    now: () => Date.now()
  }
}

function resetCounters(nowMs: number): void {
  keys = 0
  clicks = 0
  mouseActiveSeconds = 0
  lastMouseSec = 0
  bucketStart = nowMs
}

function scheduleBroadcast(): void {
  const nowMs = deps.now()
  if (nowMs - lastBroadcastAt < BROADCAST_THROTTLE_MS) return
  lastBroadcastAt = nowMs

  const snapshot = getCurrentStats()
  try {
    for (const win of deps.getWindows()) {
      safeSendToWindow(win, 'input:statsChanged', snapshot)
    }
  } catch (err) {
    console.error('[inputTracker] Failed to broadcast stats:', err)
  }
}

function markMouseActive(): void {
  if (!tracking) return
  const sec = Math.floor(deps.now() / 1000)
  if (sec !== lastMouseSec) {
    lastMouseSec = sec
    mouseActiveSeconds++
    scheduleBroadcast()
  }
}

function flushBucket(): void {
  if (!currentEntryId || bucketStart === 0) return

  const nowMs = deps.now()
  const maxBucketSeconds = Math.ceil(Math.max(0, nowMs - bucketStart) / 1000)
  const clampedMouseSeconds = Math.min(mouseActiveSeconds, maxBucketSeconds)
  const hasActivity = keys > 0 || clicks > 0 || clampedMouseSeconds > 0

  if (hasActivity) {
    try {
      deps.insertInputBucket({
        id: randomUUID(),
        entry_id: currentEntryId,
        bucket_start: bucketStart,
        key_count: keys,
        click_count: clicks,
        mouse_active_seconds: clampedMouseSeconds
      })
    } catch (err) {
      console.error('[inputTracker] Failed to flush input bucket:', err)
    }
  }

  resetCounters(nowMs)
}

function startCounting(): void {
  if (!hookStarted || !featureEnabled || !isTimerRunning || !currentEntryId) return
  tracking = true
  resetCounters(deps.now())
  if (!flushTimer) {
    flushTimer = setInterval(() => {
      flushBucket()
    }, BUCKET_MS)
  }
}

function stopCounting(): void {
  if (!tracking) return
  tracking = false
  flushBucket()
  if (flushTimer) {
    clearInterval(flushTimer)
    flushTimer = null
  }
  lastMouseSec = 0
}

function tryInitHook(): boolean {
  if (hookStarted) {
    statusReason = 'ok'
    return true
  }

  const platform = deps.getPlatform()
  if (platform === 'linux') {
    const sessionType = (deps.getEnv('XDG_SESSION_TYPE') || '').toLowerCase()
    if (sessionType === 'wayland') {
      statusReason = 'unsupported-wayland'
      return false
    }
  }

  if (platform === 'darwin') {
    if (!deps.isTrustedAccessibility(true)) {
      statusReason = 'permission-denied'
      return false
    }
  }

  try {
    deps.setSetting(SETTING_CRASH_GUARD_KEY, 'true')
  } catch (err) {
    console.error('[inputTracker] Failed to set crash guard flag:', err)
  }

  try {
    const hook = deps.loadHook()
    hook.on('keydown', () => {
      if (!tracking) return
      keys++
      scheduleBroadcast()
    })
    hook.on('mousedown', () => {
      if (!tracking) return
      clicks++
      scheduleBroadcast()
    })
    hook.on('wheel', () => {
      markMouseActive()
    })
    hook.on('mousemove', () => {
      markMouseActive()
    })

    hook.start()
    hookInstance = hook
    hookStarted = true
    statusReason = 'ok'
    return true
  } catch (err) {
    console.error('[inputTracker] Failed to initialize input hook:', err instanceof Error ? err.message : String(err))
    hookInstance = null
    hookStarted = false
    statusReason = 'load-failed'
    return false
  } finally {
    try {
      deps.setSetting(SETTING_CRASH_GUARD_KEY, 'false')
    } catch (err) {
      console.error('[inputTracker] Failed to clear crash guard flag:', err)
    }
  }
}

function getEnabledSettingKey(): string {
  const uid = deps.getSetting('current_user_id', '').trim()
  return uid ? `user:${uid}:${SETTING_ENABLED_KEY}` : SETTING_ENABLED_KEY
}

/**
 * Initializes the input tracker at app startup.
 * Respects opt-in setting and crash guard; never throws.
 */
export function initInputTracker(): void {
  try {
    const enabledSetting = deps.getSetting(getEnabledSettingKey(), 'false')
    if (enabledSetting !== 'true') {
      featureEnabled = false
      statusReason = 'disabled'
      return
    }

    const crashGuard = deps.getSetting(SETTING_CRASH_GUARD_KEY, 'false')
    if (crashGuard === 'true') {
      featureEnabled = false
      statusReason = 'crash-guard'
      deps.setSetting(SETTING_CRASH_GUARD_KEY, 'false')
      console.warn('[inputTracker] Previous init did not complete; crash-guard triggered.')
      return
    }

    featureEnabled = true
    if (tryInitHook() && isTimerRunning && currentEntryId) {
      startCounting()
    }
  } catch (err) {
    console.error('[inputTracker] Error during initInputTracker:', err instanceof Error ? err.message : String(err))
    featureEnabled = false
    statusReason = 'load-failed'
  }
}

/**
 * Enables or disables input tracking at runtime and persists the preference.
 */
export function setInputTrackingEnabled(enabled: boolean): InputStatus {
  try {
    deps.setSetting(getEnabledSettingKey(), enabled ? 'true' : 'false')
  } catch (err) {
    console.error('[inputTracker] Failed to persist enabled setting:', err)
  }

  if (!enabled) {
    featureEnabled = false
    stopCounting()
    statusReason = 'disabled'
    return getInputStatus()
  }

  featureEnabled = true
  if (tryInitHook() && isTimerRunning && currentEntryId) {
    startCounting()
  }
  return getInputStatus()
}

/**
 * Records active timer entry and starts counting if input tracking is enabled and ready.
 */
export function onTimerResume(entryId: string): void {
  if (tracking && currentEntryId && currentEntryId !== entryId) {
    stopCounting()
  }
  currentEntryId = entryId
  isTimerRunning = true

  if (hookStarted && featureEnabled) {
    startCounting()
  }
}

/**
 * Marks timer as paused/stopped and flushes any pending bucket if currently tracking.
 * No-op when not tracking.
 */
export function onTimerPause(): void {
  isTimerRunning = false
  if (tracking) {
    stopCounting()
  }
  currentEntryId = null
}

/**
 * Safe wrapper for timerService: never throws.
 */
export function safeOnTimerResume(entryId: string): void {
  try {
    onTimerResume(entryId)
  } catch (err) {
    console.error('[inputTracker] safeOnTimerResume error:', err instanceof Error ? err.message : String(err))
  }
}

/**
 * Safe wrapper for timerService: never throws and is a no-op when not tracking.
 */
export function safeOnTimerPause(): void {
  try {
    onTimerPause()
  } catch (err) {
    console.error('[inputTracker] safeOnTimerPause error:', err instanceof Error ? err.message : String(err))
  }
}

/**
 * Flushes remaining counts and stops the global hook on app quit.
 */
export function shutdownInputTracker(): void {
  try {
    onTimerPause()
    if (hookInstance && hookStarted) {
      hookInstance.stop()
    }
  } catch (err) {
    console.error('[inputTracker] Error during shutdownInputTracker:', err instanceof Error ? err.message : String(err))
  } finally {
    hookInstance = null
    hookStarted = false
    tracking = false
  }
}

/**
 * Returns the live in-memory counters for the current bucket.
 */
export function getCurrentStats(): InputStats {
  return {
    keys,
    clicks,
    mouseActiveSeconds,
    bucketStart,
    entryId: currentEntryId
  }
}

/**
 * Returns availability and opt-in status for the UI.
 */
export function getInputStatus(): InputStatus {
  const available = statusReason === 'ok' || statusReason === 'disabled'
  return {
    available,
    enabled: featureEnabled && statusReason === 'ok',
    reason: statusReason
  }
}

/**
 * Test-only helper to inject fake hook/dependencies and reset module state.
 */
export function _resetInputTrackerForTest(overrides?: InputTrackerDeps): void {
  if (flushTimer) {
    clearInterval(flushTimer)
    flushTimer = null
  }
  tracking = false
  isTimerRunning = false
  currentEntryId = null
  featureEnabled = false
  hookStarted = false
  hookInstance = null
  statusReason = 'disabled'
  bucketStart = 0
  keys = 0
  clicks = 0
  mouseActiveSeconds = 0
  lastMouseSec = 0
  lastBroadcastAt = 0
  deps = { ...createDefaultDeps(), ...overrides }
}
