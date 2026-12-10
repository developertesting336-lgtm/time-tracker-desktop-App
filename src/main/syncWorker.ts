// src/main/syncWorker.ts
// Background sync worker for batching and pushing closed entries to the backend.
// Enforces exponential backoff with jitter, concurrency locking, and atomic state updates.

import { net } from 'electron'
import { broadcastToWindows } from './safeSend'
import {
  getPendingEntriesForSync,
  markEntriesSynced,
  markEntriesFailed,
  getPendingInputBuckets,
  markInputBucketsSynced,
  markInputBucketsFailed,
  getPendingTaskSessionsForSync,
  markTaskSessionsSynced,
  markTaskSessionsRejected,
  getSyncStats
} from './db'
import {
  getServerUrl,
  getAuthStatus,
  getAccessToken,
  forceRefreshAccessToken,
  isAccountBlockedResponse,
  markAccountBlocked,
  markSessionExpired
} from './auth'
import { refreshProjects } from './projectsService'
import { onEntryFinalized, onTimerStateChange, getTimerState } from './timerService'
import { logErrorThrottled, logWarn, resetLogThrottle } from './logger'
import { shouldScheduleSessionFollowUp } from './services/taskSessionUtils'

export interface SyncWorkerDeps {
  getPendingClosedEntries?: typeof getPendingEntriesForSync
  markEntriesSynced?: typeof markEntriesSynced
  markEntriesFailed?: typeof markEntriesFailed
  getPendingInputBuckets?: typeof getPendingInputBuckets
  markInputBucketsSynced?: typeof markInputBucketsSynced
  markInputBucketsFailed?: typeof markInputBucketsFailed
  getSyncStats?: typeof getSyncStats
  getServerUrl?: typeof getServerUrl
  getAuthStatus?: () => { authenticated: boolean; user: { id: string } | null }
  getAccessToken?: typeof getAccessToken
  forceRefreshAccessToken?: typeof forceRefreshAccessToken
  markSessionExpired?: typeof markSessionExpired
  markAccountBlocked?: typeof markAccountBlocked
  refreshProjects?: () => Promise<unknown>
  fetchFn?: (url: string, init?: RequestInit) => Promise<Response>
  broadcastSyncState?: () => void
}

let deps: Required<SyncWorkerDeps> = createDefaultDeps()

function createDefaultDeps(): Required<SyncWorkerDeps> {
  return {
    getPendingClosedEntries: getPendingEntriesForSync,
    markEntriesSynced,
    markEntriesFailed,
    getPendingInputBuckets,
    markInputBucketsSynced,
    markInputBucketsFailed,
    getSyncStats,
    getServerUrl,
    getAuthStatus,
    getAccessToken,
    forceRefreshAccessToken,
    markSessionExpired,
    markAccountBlocked,
    refreshProjects,
    fetchFn: (url: string, init?: RequestInit) => net.fetch(url, init) as unknown as Promise<Response>,
    broadcastSyncState
  }
}

export function _setSyncWorkerDepsForTest(overrides?: SyncWorkerDeps): void {
  stopSyncWorker()
  inFlightSync = null
  syncQueuedWhileRunning = false
  consecutiveFailures = 0
  lastSyncError = null
  deps = { ...createDefaultDeps(), ...overrides }
}

// Concurrency lock & single-flight queue
let isSyncRunning = false
let inFlightSync: Promise<void> | null = null
let syncQueuedWhileRunning = false
const syncSuccessListeners = new Set<() => void>()

export function onSyncSuccess(callback: () => void): () => void {
  syncSuccessListeners.add(callback)
  return () => {
    syncSuccessListeners.delete(callback)
  }
}

function notifySyncSuccess(): void {
  for (const listener of Array.from(syncSuccessListeners)) {
    try {
      listener()
    } catch {
      // Never let a listener failure break syncWorker
    }
  }
}

// Exponential backoff configuration (30s doubling, capped at 15 min = 900s)
const BASE_BACKOFF_MS = 30 * 1000
const MAX_BACKOFF_MS = 15 * 60 * 1000
const RUNNING_SYNC_INTERVAL_MS = 2 * 60 * 1000
let consecutiveFailures = 0
let retryTimer: NodeJS.Timeout | null = null
let fallbackPeriodicInterval: NodeJS.Timeout | null = null
let runningSyncInterval: NodeJS.Timeout | null = null

export interface SyncStateSnapshot {
  isSyncing: boolean
  pendingCount: number
  failedCount: number
  syncedCount: number
  lastSyncedAt: number | null
  lastError: string | null
}

let lastSyncError: string | null = null

/**
 * Returns current sync state snapshot.
 */
export function getSyncState(): SyncStateSnapshot {
  const stats = deps.getSyncStats()
  return {
    isSyncing: isSyncRunning,
    ...stats,
    lastError: lastSyncError
  }
}

/**
 * Broadcasts sync status changes to all open windows.
 */
export function broadcastSyncState(): void {
  const snapshot = getSyncState()
  broadcastToWindows('sync:stateChanged', snapshot)
}

/**
 * Computes delay with exponential backoff plus random jitter (0-5s).
 */
function getNextBackoffDelay(): number {
  const exponent = Math.min(consecutiveFailures, 8)
  const backoff = Math.min(BASE_BACKOFF_MS * Math.pow(2, exponent), MAX_BACKOFF_MS)
  const jitter = Math.floor(Math.random() * 5000)
  return backoff + jitter
}

/**
 * Resets backoff state (called on success and on powerMonitor resume).
 */
export function resetBackoffAndTrigger(): void {
  consecutiveFailures = 0
  if (retryTimer) {
    clearTimeout(retryTimer)
    retryTimer = null
  }
  runSync()
}

/**
 * Main sync execution routine with single-flight guard.
 * If a sync is already in progress, queues at most one follow-up run.
 */
export async function runSync(): Promise<void> {
  if (inFlightSync) {
    syncQueuedWhileRunning = true
    console.log('[syncWorker] Sync already in progress, queued single follow-up trigger.')
    return inFlightSync
  }

  inFlightSync = executeSyncCycle().finally(() => {
    inFlightSync = null
    if (syncQueuedWhileRunning) {
      syncQueuedWhileRunning = false
      void runSync()
    }
  })

  return inFlightSync
}

/**
 * Ensures a sync cycle that starts AFTER this call completes.
 * If a sync is already in flight, waits for it and then awaits the queued follow-up sync
 * without starting a second concurrent sync.
 */
export async function runFreshSync(): Promise<void> {
  if (!inFlightSync) {
    return runSync()
  }
  await runSync()
  if (inFlightSync) {
    return inFlightSync
  }
}

async function executeSyncCycle(): Promise<void> {
  // Check if authenticated (silent no-op when signed out)
  const authStatus = deps.getAuthStatus()
  if (!authStatus.authenticated || !authStatus.user) {
    return
  }

  const syncUserId = authStatus.user.id
  const hasUserSwitched = (): boolean => {
    const latest = deps.getAuthStatus()
    return !latest.authenticated || latest.user?.id !== syncUserId
  }

  isSyncRunning = true
  deps.broadcastSyncState()

  try {
    // 1. Fetch pending/failed entries (max 100) and pending input buckets (max 500) for syncUserId
    const pendingBatch = deps.getPendingClosedEntries(100, syncUserId)
    const pendingBuckets = deps.getPendingInputBuckets(500, syncUserId)
    let pendingSessions: ReturnType<typeof getPendingTaskSessionsForSync> = []
    try {
      pendingSessions = getPendingTaskSessionsForSync(500, syncUserId)
    } catch (sessErr) {
      logWarn('syncWorker', 'Failed reading pending task sessions (continuing entry sync)', sessErr)
      pendingSessions = []
    }
    if (pendingBatch.length === 0 && pendingBuckets.length === 0 && pendingSessions.length === 0) {
      console.log('[syncWorker] No pending entries, buckets, or task sessions to sync.')
      lastSyncError = null
      consecutiveFailures = 0
      notifySyncSuccess()
      return
    }

    console.log(
      `[syncWorker] Syncing ${pendingBatch.length} entries and ${pendingBuckets.length} input buckets to backend...`
    )

    let token: string
    try {
      token = await deps.getAccessToken()
    } catch (tokenErr) {
      if (!deps.getAuthStatus().authenticated) {
        lastSyncError = 'Session expired. Sign in again to sync.'
        return
      }
      throw tokenErr
    }

    // 2. Convert integer ms timestamps to ISO strings for wire format (Requirement 4)
    const wireEntries = pendingBatch.map((entry) => {
      const mappedSegments = (entry.segments || []).map((seg) => ({
        id: seg.id,
        entry_id: seg.entry_id || entry.id,
        app_name: seg.app_name,
        window_title: seg.window_title,
        started_at: new Date(seg.started_at).toISOString(),
        ended_at: new Date(seg.ended_at).toISOString()
      }))

      return {
        id: entry.id,
        project_id: entry.project_id,
        started_at: new Date(entry.started_at).toISOString(),
        ended_at: entry.ended_at ? new Date(entry.ended_at).toISOString() : null,
        duration_ms: entry.ended_at ? entry.duration_ms : null,
        accumulated_ms: entry.accumulated_ms,
        status: entry.status,
        pause_reason: entry.pause_reason,
        idle_seconds: entry.idle_seconds || 0,
        created_at: new Date(entry.created_at).toISOString(),
        updated_at: new Date(entry.updated_at).toISOString(),
        activity_segments: mappedSegments,
        segments: mappedSegments
      }
    })

    const wireBuckets = pendingBuckets.map((b) => ({
      id: b.id,
      entry_id: b.entry_id,
      bucket_start: new Date(b.bucket_start).toISOString(),
      key_count: Math.max(0, Math.trunc(b.key_count)),
      click_count: Math.max(0, Math.trunc(b.click_count)),
      mouse_active_seconds: Math.min(3600, Math.max(0, Math.trunc(b.mouse_active_seconds)))
    }))

    const endpoint = `${deps.getServerUrl()}/api/sync/push`
    const payload: Record<string, unknown> = { entries: wireEntries }
    if (wireBuckets.length > 0) {
      payload.input_buckets = wireBuckets
    }
    if (pendingSessions.length > 0) {
      try {
        payload.task_sessions = pendingSessions
          .filter((s) => s.ended_at !== null)
          .map((s) => ({
            id: s.id,
            task_id: s.task_id,
            time_entry_id: s.time_entry_id ?? null,
            started_at: new Date(s.started_at).toISOString(),
            ended_at: new Date(s.ended_at as number).toISOString(),
            active_seconds: Math.max(0, Math.floor(s.active_seconds || 0))
          }))
      } catch (sessBuildErr) {
        logWarn('syncWorker', 'Failed serializing task_sessions (continuing entry sync)', sessBuildErr)
      }
    }
    const payloadBody = JSON.stringify(payload)

    if (hasUserSwitched()) {
      console.warn('[syncWorker] Signed-in user changed before push; aborting sync cycle.')
      return
    }

    let response = await deps.fetchFn(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`
      },
      body: payloadBody
    })

    if (hasUserSwitched()) {
      console.warn('[syncWorker] Signed-in user changed during push; aborting sync cycle.')
      return
    }

    // 3. Handle 401 Unauthorized: force refresh once and retry; if still 401, mark session expired
    if (response.status === 401) {
      try {
        token = await deps.forceRefreshAccessToken()
      } catch (refreshErr) {
        if (!deps.getAuthStatus().authenticated) {
          lastSyncError = 'Session expired. Sign in again to sync.'
          return
        }
        throw refreshErr
      }

      if (hasUserSwitched()) {
        console.warn('[syncWorker] Signed-in user changed during token refresh; aborting sync cycle.')
        return
      }

      response = await deps.fetchFn(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: payloadBody
      })

      if (hasUserSwitched()) {
        console.warn('[syncWorker] Signed-in user changed during retry push; aborting sync cycle.')
        return
      }

      if (response.status === 401) {
        console.warn('[syncWorker] Received 401 Unauthorized after token refresh. Marking session expired.')
        deps.markSessionExpired()
        lastSyncError = 'Session expired. Sign in again to sync.'
        return
      }
    }

    if (await isAccountBlockedResponse(response)) {
      deps.markAccountBlocked()
      lastSyncError = 'Your account is blocked. Contact your administrator.'
      return
    }

    if (!response.ok) {
      const errText = await response.text()
      logWarn('syncWorker', `Sync push failed: POST /api/sync/push -> HTTP ${response.status}`)
      throw new Error(`Server returned HTTP ${response.status}: ${errText || response.statusText}`)
    }

    const result = (await response.json()) as {
      accepted_ids?: string[]
      rejected?: Array<{ id: string; error: string }>
      accepted_input_bucket_ids?: string[]
      rejected_input_buckets?: Array<{ id: string; error: string }>
      accepted_session_ids?: string[]
      rejected_session_ids?: string[]
    }

    if (hasUserSwitched()) {
      console.warn('[syncWorker] Signed-in user changed before marking synced; aborting sync cycle.')
      return
    }

    const acceptedIds = result.accepted_ids || []
    const rejectedItems = result.rejected || []
    const acceptedBucketIds = result.accepted_input_bucket_ids || []
    const rejectedBucketItems = result.rejected_input_buckets || []

    // 4. Mark accepted rows 'synced' in SQLite (scoped to syncUserId)
    if (acceptedIds.length > 0) {
      deps.markEntriesSynced(acceptedIds, syncUserId)
      console.log(`[syncWorker] Successfully synced ${acceptedIds.length} entries.`)
    }

    // 5. Mark rejected rows 'failed' with last_error in SQLite
    if (rejectedItems.length > 0) {
      deps.markEntriesFailed(rejectedItems)
      console.warn(`[syncWorker] ${rejectedItems.length} entries rejected by server.`)
    }

    // 6. Mark accepted/rejected input_buckets in SQLite (scoped to syncUserId)
    if (acceptedBucketIds.length > 0) {
      deps.markInputBucketsSynced(acceptedBucketIds, syncUserId)
      console.log(`[syncWorker] Successfully synced ${acceptedBucketIds.length} input buckets.`)
    }

    if (rejectedBucketItems.length > 0) {
      deps.markInputBucketsFailed(rejectedBucketItems)
      for (const item of rejectedBucketItems) {
        console.warn(`[syncWorker] Input bucket ${item.id} rejected: ${item.error}`)
      }
    }

    // 7. Mark accepted/rejected task_sessions in SQLite (isolated)
    let acceptedSessionIds: string[] = []
    let rejectedSessionIds: string[] = []
    try {
      acceptedSessionIds = result.accepted_session_ids || []
      rejectedSessionIds = result.rejected_session_ids || []
      if (acceptedSessionIds.length > 0) {
        markTaskSessionsSynced(acceptedSessionIds)
      }
      if (rejectedSessionIds.length > 0) {
        markTaskSessionsRejected(rejectedSessionIds)
      }
    } catch (sessMarkErr) {
      logWarn('syncWorker', 'Failed updating task_sessions sync status (entries unaffected)', sessMarkErr)
    }

    lastSyncError = null
    consecutiveFailures = 0
    resetLogThrottle('sync:push')
    notifySyncSuccess()

    // Refresh project cache after sync
    void deps.refreshProjects()

    // If there are more pending entries or buckets, or session follow-up is warranted, schedule next batch
    const remainingEntries = deps.getPendingClosedEntries(1)
    const remainingBuckets = deps.getPendingInputBuckets(1)
    let hasRemainingSessions = false
    try {
      hasRemainingSessions = getPendingTaskSessionsForSync(1, syncUserId).length > 0
    } catch {
      hasRemainingSessions = false
    }
    const sessionFollowUp = shouldScheduleSessionFollowUp(
      acceptedSessionIds,
      rejectedSessionIds,
      hasRemainingSessions
    )
    if (remainingEntries.length > 0 || remainingBuckets.length > 0 || sessionFollowUp) {
      setTimeout(() => runSync(), 500)
    }
  } catch (err) {
    const errorMsg = err instanceof Error ? err.message : String(err)
    lastSyncError = errorMsg
    consecutiveFailures++

    const delayMs = getNextBackoffDelay()
    logErrorThrottled(
      'sync:push',
      'syncWorker',
      `Sync attempt failed (${errorMsg}). Retrying in ${Math.round(delayMs / 1000)}s (attempt #${consecutiveFailures}).`,
      err
    )

    if (retryTimer) clearTimeout(retryTimer)
    retryTimer = setTimeout(() => {
      retryTimer = null
      runSync()
    }, delayMs)
  } finally {
    isSyncRunning = false
    deps.broadcastSyncState()
  }
}

function startRunningSyncInterval(): void {
  if (runningSyncInterval) return
  runningSyncInterval = setInterval(() => {
    void runSync()
  }, RUNNING_SYNC_INTERVAL_MS)
  if (typeof runningSyncInterval.unref === 'function') {
    runningSyncInterval.unref()
  }
}

function stopRunningSyncInterval(): void {
  if (runningSyncInterval) {
    clearInterval(runningSyncInterval)
    runningSyncInterval = null
  }
}

/**
 * Bounded sync flush for app quit: runs sync through the single-flight guard
 * and resolves within timeoutMs so quit never hangs.
 */
export async function flushSyncOnQuit(timeoutMs: number = 2000): Promise<void> {
  let timer: NodeJS.Timeout | null = null
  try {
    await Promise.race([
      runSync().catch(() => {}),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, timeoutMs)
      })
    ])
  } finally {
    if (timer) {
      clearTimeout(timer)
    }
  }
}

/**
 * Initializes sync worker event hooks and periodic intervals.
 */
let syncHooksRegistered = false

export function initSyncWorker(): void {
  if (!syncHooksRegistered) {
    syncHooksRegistered = true
    // Hook 1: Whenever a timer entry is stopped or recovered
    onEntryFinalized((_entryId) => {
      console.log('[syncWorker] Timer entry finalized. Triggering sync.')
      void runSync()
    })

    // Hook 2: Sync every 2 minutes while a timer is running, and sync on pause
    let lastStatus = getTimerState().status
    onTimerStateChange((state) => {
      if (state.status === 'running') {
        startRunningSyncInterval()
        if (lastStatus !== 'running') {
          void runSync()
        }
      } else {
        stopRunningSyncInterval()
      }
      if (state.status === 'paused' && lastStatus !== 'paused') {
        console.log('[syncWorker] Timer paused. Triggering sync.')
        void runSync()
      }
      lastStatus = state.status
    })
  }
  if (getTimerState().status === 'running') {
    startRunningSyncInterval()
  }

  // Hook 3: Periodic fallback interval (every 5 minutes)
  if (!fallbackPeriodicInterval) {
    fallbackPeriodicInterval = setInterval(() => {
      void runSync()
    }, 5 * 60 * 1000)
  }

  // Run initial sync on startup
  setTimeout(() => {
    void runSync()
  }, 3000)

  console.log('[syncWorker] Sync worker initialized.')
}

/**
 * Cleans up intervals and timers upon shutdown.
 */
export function stopSyncWorker(): void {
  stopRunningSyncInterval()
  if (retryTimer) {
    clearTimeout(retryTimer)
    retryTimer = null
  }
  if (fallbackPeriodicInterval) {
    clearInterval(fallbackPeriodicInterval)
    fallbackPeriodicInterval = null
  }
  isSyncRunning = false
  syncQueuedWhileRunning = false
}
