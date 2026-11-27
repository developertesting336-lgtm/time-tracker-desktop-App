// src/main/services/presence.ts
// Presence and power monitoring service utilizing Electron's powerMonitor.
// Uses a fixed 30-second idle threshold (IDLE_THRESHOLD_SECONDS = 30) polled every 1 second.
// Enforces: Stay paused on activity/unlock/resume; never auto-resume.

import { powerMonitor } from 'electron'
import { IDLE_THRESHOLD_SECONDS } from '../constants'
import { getTimerState, pauseTimer } from '../timerService'
import {
  onSystemLock,
  onSystemUnlock,
  onSystemSuspend,
  onSystemIdle,
  startActivityPoller
} from '../activityPoller'
import { resetBackoffAndTrigger, runSync } from '../syncWorker'

let idleCheckInterval: NodeJS.Timeout | null = null
let isPresenceRunning = false

/**
 * Handles OS lock screen event (Windows / macOS only).
 */
function handleLockScreen(): void {
  const lockTime = Date.now()
  console.log('[PresenceService] Screen locked event detected.')
  onSystemLock(lockTime)

  const timer = getTimerState()
  if (timer.status === 'running') {
    pauseTimer('locked', lockTime)
  }
}

/**
 * Handles OS unlock screen event (Windows / macOS only).
 * Per Requirement 1 & 2:
 * - Do NOT auto-resume on unlock. Stay paused with the reason shown until user clicks Resume.
 * - On unlock: set status to 'desktop' (appName null) until a fresh poll returns a real window.
 */
function handleUnlockScreen(): void {
  console.log('[PresenceService] Screen unlocked event detected. Staying paused with reason shown.')
  onSystemUnlock()

  // Only restart activity poller if timer was actually running
  if (getTimerState().status === 'running') {
    startActivityPoller()
  }
}

/**
 * Handles OS suspend (sleep) event.
 */
function handleSuspend(): void {
  const suspendTime = Date.now()
  console.log('[PresenceService] System suspend (sleep) detected.')
  onSystemSuspend(suspendTime)

  const timer = getTimerState()
  if (timer.status === 'running') {
    pauseTimer('sleep', suspendTime)
  }

  void runSync()
}

/**
 * Handles OS resume (wake from sleep) event.
 * Per Requirement 1 & 2:
 * - Do NOT auto-resume on wake. Stay paused with the reason shown until user clicks Resume.
 * - On resume: set status to 'desktop' (appName null).
 */
function handleResume(): void {
  console.log('[PresenceService] System resumed from sleep. Staying paused with reason shown.')
  onSystemUnlock()

  if (getTimerState().status === 'running') {
    startActivityPoller()
  }

  // Phase 6: Reset sync backoff and trigger sync on wake from sleep
  resetBackoffAndTrigger()
}

/**
 * Handles OS shutdown event.
 */
function handleShutdown(): void {
  console.log('[PresenceService] System shutdown detected. Persisting state immediately.')
  onSystemSuspend()

  const timer = getTimerState()
  if (timer.status === 'running') {
    pauseTimer('sleep')
  }
}

/**
 * Polls powerMonitor.getSystemIdleState every 1 second with the fixed 30s threshold.
 * On 'idle', auto-pauses the timer at detection time Date.now() (NOT back-dated).
 * Ignores the check if the timer is already paused or stopped (no duplicate pauses).
 */
function checkIdleStatus(): void {
  const timer = getTimerState()

  // Ignore check if timer is already paused or stopped
  if (timer.status !== 'running') {
    return
  }

  const idleState = powerMonitor.getSystemIdleState(IDLE_THRESHOLD_SECONDS)

  if (idleState === 'idle') {
    const idleTimeSeconds = powerMonitor.getSystemIdleTime()
    const pauseTime = Date.now()

    console.log(
      `[PresenceService] User is idle (${idleTimeSeconds}s >= ${IDLE_THRESHOLD_SECONDS}s). Auto-pausing timer at detection time ${new Date(pauseTime).toLocaleTimeString()} (no back-dating).`
    )
    onSystemIdle(pauseTime)
    pauseTimer('idle', pauseTime)
  }
}

/**
 * Starts the presence service and registers powerMonitor listeners.
 */
export function startPresenceService(): void {
  if (isPresenceRunning) return
  isPresenceRunning = true

  const isDesktopOsWithLockSupport = process.platform === 'win32' || process.platform === 'darwin'

  if (isDesktopOsWithLockSupport) {
    powerMonitor.on('lock-screen', handleLockScreen)
    powerMonitor.on('unlock-screen', handleUnlockScreen)
  }

  powerMonitor.on('suspend', handleSuspend)
  powerMonitor.on('resume', handleResume)
  powerMonitor.on('shutdown', handleShutdown)

  // Poll system idle state every 1 second per Requirement 2
  idleCheckInterval = setInterval(checkIdleStatus, 1000)

  console.log(`[PresenceService] Started presence monitoring with fixed ${IDLE_THRESHOLD_SECONDS}s idle threshold (1s polling).`)
}

/**
 * Stops the presence service and cleans up timers and listeners.
 */
export function stopPresenceService(): void {
  if (idleCheckInterval) {
    clearInterval(idleCheckInterval)
    idleCheckInterval = null
  }

  const isDesktopOsWithLockSupport = process.platform === 'win32' || process.platform === 'darwin'
  if (isDesktopOsWithLockSupport) {
    powerMonitor.removeListener('lock-screen', handleLockScreen)
    powerMonitor.removeListener('unlock-screen', handleUnlockScreen)
  }

  powerMonitor.removeListener('suspend', handleSuspend)
  powerMonitor.removeListener('resume', handleResume)
  powerMonitor.removeListener('shutdown', handleShutdown)

  isPresenceRunning = false
  console.log('[PresenceService] Stopped presence service.')
}
