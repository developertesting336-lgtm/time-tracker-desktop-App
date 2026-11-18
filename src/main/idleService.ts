// src/main/idleService.ts
// Monitors system idle time and OS sleep/lock events to automatically pause running timers.

import { powerMonitor } from 'electron'
import { getCurrentTimerState, stopTimer } from './timerService'

export interface IdlePausedData {
  pausedAt: number
  idleSeconds: number
  reason: 'inactivity' | 'lock-screen' | 'suspend'
}

export type IdlePausedCallback = (data: IdlePausedData) => void

/**
 * Idle threshold in seconds.
 * NOTE: Set to 30 seconds for Phase 4 verification testing.
 * Change back to 300 (5 minutes) for production.
 */
export const IDLE_THRESHOLD_SECONDS = 30

// Internal timer ID for the 10-second idle check loop
let idleIntervalId: NodeJS.Timeout | null = null

// Callback to notify renderer when timer is paused due to idle/lock/suspend
let idlePausedCallback: IdlePausedCallback | null = null

// Flag to avoid firing duplicate idle pause events during the same idle session
let hasPausedThisIdleSession = false

/**
 * Evaluates current system idle time against the threshold.
 * If user has been idle longer than threshold and a timer is running, pauses and backdates it.
 */
function checkIdleStatus(): void {
  const idleSeconds = powerMonitor.getSystemIdleTime()

  // If the user resumed activity (idleSeconds is low), reset the session flag
  if (idleSeconds < IDLE_THRESHOLD_SECONDS) {
    hasPausedThisIdleSession = false
    return
  }

  // If already paused for this idle period, don't repeat
  if (hasPausedThisIdleSession) {
    return
  }

  const running = getCurrentTimerState()
  if (!running) {
    return // No timer running, nothing to pause
  }

  // User has been idle for >= IDLE_THRESHOLD_SECONDS while a timer is running:
  // Back-date ended_at to when idle began (Date.now() - idleSeconds)
  hasPausedThisIdleSession = true
  const backdatedEndedAt = Date.now() - idleSeconds * 1000

  stopTimer(backdatedEndedAt)
  console.log(
    `[IdleService] Paused active timer due to ${idleSeconds}s of inactivity. Back-dated to: ${new Date(backdatedEndedAt).toLocaleTimeString()}`
  )

  if (idlePausedCallback) {
    idlePausedCallback({
      pausedAt: backdatedEndedAt,
      idleSeconds,
      reason: 'inactivity'
    })
  }
}

/**
 * Handles OS lock screen or sleep events.
 */
function handleLockOrSuspend(reason: 'lock-screen' | 'suspend'): void {
  const running = getCurrentTimerState()
  if (!running) {
    return
  }

  const idleSeconds = powerMonitor.getSystemIdleTime()
  const backdatedEndedAt = Date.now() - idleSeconds * 1000

  stopTimer(backdatedEndedAt)
  hasPausedThisIdleSession = true

  console.log(
    `[IdleService] Paused active timer due to ${reason}. Back-dated to: ${new Date(backdatedEndedAt).toLocaleTimeString()}`
  )

  if (idlePausedCallback) {
    idlePausedCallback({
      pausedAt: backdatedEndedAt,
      idleSeconds,
      reason
    })
  }
}

/**
 * Starts the idle monitoring loop and attaches system power events.
 */
export function startIdleService(onIdlePaused: IdlePausedCallback): void {
  idlePausedCallback = onIdlePaused

  if (idleIntervalId) {
    return // Already running
  }

  // Check system idle time every 10 seconds
  idleIntervalId = setInterval(checkIdleStatus, 10000)

  // Listen to OS lock-screen and sleep/suspend events
  powerMonitor.on('lock-screen', () => handleLockOrSuspend('lock-screen'))
  powerMonitor.on('suspend', () => handleLockOrSuspend('suspend'))

  console.log(
    `[IdleService] Started idle detection (threshold: ${IDLE_THRESHOLD_SECONDS}s, check interval: 10s).`
  )
}

/**
 * Stops the idle detection loop.
 */
export function stopIdleService(): void {
  if (idleIntervalId) {
    clearInterval(idleIntervalId)
    idleIntervalId = null
  }
  idlePausedCallback = null
  hasPausedThisIdleSession = false
}
