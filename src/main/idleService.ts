// src/main/idleService.ts
// Monitors system idle time and OS suspend/resume/lock events to automatically pause timers.

import { powerMonitor } from 'electron'
import { getCurrentTimerState, stopTimer } from './timerService'
import { getIdleThreshold } from './db'

export interface IdlePausedData {
  pausedAt: number
  idleSeconds: number
  reason: 'inactivity' | 'lock-screen' | 'suspend'
  entryId?: string
}

export type IdlePausedCallback = (data: IdlePausedData) => void

// Internal timer ID for the 10-second idle check loop
let idleIntervalId: NodeJS.Timeout | null = null

// Callback to notify renderer when timer is paused due to idle/lock/suspend
let idlePausedCallback: IdlePausedCallback | null = null

// Flag to avoid firing duplicate idle pause events during the same idle period
let hasPausedThisIdleSession = false

// Track suspend state across sleep/wake
let wasRunningOnSuspend = false
let suspendedEntryId: string | undefined = undefined

/**
 * Evaluates current system idle time against the dynamic threshold in SQLite.
 */
function checkIdleStatus(): void {
  const idleSeconds = powerMonitor.getSystemIdleTime()
  const threshold = getIdleThreshold()

  // If user resumed activity, reset the session flag
  if (idleSeconds < threshold) {
    hasPausedThisIdleSession = false
    return
  }

  // If already paused for this idle period, don't repeat
  if (hasPausedThisIdleSession) {
    return
  }

  const running = getCurrentTimerState()
  if (!running) {
    return
  }

  // Back-date ended_at to when idle began (Date.now() - idleSeconds).
  // Note: Since ended_at is already back-dated to exclude the idle interval, we pass 0 for
  // additional idle deduction to prevent double-subtraction.
  hasPausedThisIdleSession = true
  const backdatedEndedAt = Date.now() - idleSeconds * 1000

  stopTimer(backdatedEndedAt, 0)
  console.log(
    `[IdleService] Paused timer ${running.id} due to ${idleSeconds}s of inactivity. Back-dated to: ${new Date(backdatedEndedAt).toLocaleTimeString()}`
  )

  if (idlePausedCallback) {
    idlePausedCallback({
      pausedAt: backdatedEndedAt,
      idleSeconds,
      reason: 'inactivity',
      entryId: running.id
    })
  }
}

/**
 * Handles OS suspend (sleep) event.
 * Requirement D: A timer session must end at the suspend/lock event time, not later.
 */
function handleSuspend(): void {
  const suspendTime = Date.now()
  const running = getCurrentTimerState()
  if (!running) {
    wasRunningOnSuspend = false
    return
  }

  wasRunningOnSuspend = true
  suspendedEntryId = running.id

  stopTimer(suspendTime, 0)
  hasPausedThisIdleSession = true

  console.log(
    `[IdleService] System suspended (sleep). Paused timer ${running.id} at ${new Date(suspendTime).toLocaleTimeString()}`
  )
}

/**
 * Handles OS resume (wake from sleep) event.
 * Never counts sleep time as work. Shows the user that the timer was paused because the PC slept.
 */
function handleResume(): void {
  if (wasRunningOnSuspend) {
    console.log('[IdleService] System resumed from sleep. Notifying renderer of sleep pause.')
    if (idlePausedCallback) {
      idlePausedCallback({
        pausedAt: Date.now(),
        idleSeconds: 0,
        reason: 'suspend',
        entryId: suspendedEntryId
      })
    }
    wasRunningOnSuspend = false
    suspendedEntryId = undefined
  }
}

/**
 * Handles OS lock screen event.
 * Requirement D: A timer session must end at the lock event time, not later.
 */
function handleLockScreen(): void {
  const lockTime = Date.now()
  const running = getCurrentTimerState()
  if (!running) return

  stopTimer(lockTime, 0)
  hasPausedThisIdleSession = true

  console.log(`[IdleService] Screen locked. Paused timer ${running.id} at ${new Date(lockTime).toLocaleTimeString()}.`)

  if (idlePausedCallback) {
    idlePausedCallback({
      pausedAt: lockTime,
      idleSeconds: 0,
      reason: 'lock-screen',
      entryId: running.id
    })
  }
}

/**
 * Starts the idle monitoring loop and registers OS power events.
 */
export function startIdleService(onIdlePaused: IdlePausedCallback): void {
  idlePausedCallback = onIdlePaused

  if (idleIntervalId) return

  // Check system idle time every 10 seconds
  idleIntervalId = setInterval(checkIdleStatus, 10000)

  // Listen to OS sleep/wake and lock/unlock events
  powerMonitor.on('suspend', handleSuspend)
  powerMonitor.on('resume', handleResume)
  powerMonitor.on('lock-screen', handleLockScreen)

  console.log('[IdleService] Started idle detection service.')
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
  wasRunningOnSuspend = false
}
