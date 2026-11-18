// src/shared/recoveryUtils.ts
// Pure utility for evaluating quit/reboot timer recovery decisions.

export interface RecoveryResult {
  shouldClose: boolean
  closeTimestamp: number | null
  reason: 'resumed_quickly' | 'app_closed' | 'no_running_timer'
  message?: string
}

export interface StoredRunningEntry {
  id: string
  started_at: number
  last_seen_at?: number | null
  idle_seconds?: number
}

/**
 * Evaluates whether an un-ended timer from a previous session should be closed or resumed.
 *
 * Rule:
 * If Date.now() - lastSeenAt > idleThresholdMs:
 *   Close the entry at lastSeenAt (not now) and return app_closed message.
 * If Date.now() - lastSeenAt <= idleThresholdMs:
 *   The app was restarted quickly, continue the timer.
 */
export function evaluateRecoveryState(
  runningEntry: StoredRunningEntry | null,
  idleThresholdSeconds: number,
  currentTimestamp: number = Date.now()
): RecoveryResult {
  if (!runningEntry) {
    return {
      shouldClose: false,
      closeTimestamp: null,
      reason: 'no_running_timer'
    }
  }

  const lastSeen = runningEntry.last_seen_at ?? runningEntry.started_at
  const gapMs = currentTimestamp - lastSeen
  const thresholdMs = idleThresholdSeconds * 1000

  if (gapMs > thresholdMs) {
    return {
      shouldClose: true,
      closeTimestamp: lastSeen,
      reason: 'app_closed',
      message: 'Timer was stopped because the app was closed'
    }
  }

  return {
    shouldClose: false,
    closeTimestamp: null,
    reason: 'resumed_quickly'
  }
}
