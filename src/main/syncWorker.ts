// src/main/syncWorker.ts
// Background sync worker for batching and pushing closed entries to the backend.
// Enforces exponential backoff with jitter, concurrency locking, and atomic state updates.

import { net, BrowserWindow } from 'electron'
import {
  getPendingEntriesForSync,
  markEntriesSynced,
  markEntriesFailed,
  getSyncStats
} from './db'
import {
  getServerUrl,
  getAuthStatus,
  getAccessToken,
  forceRefreshAccessToken,
  markSessionExpired
} from './auth'
import { refreshProjects } from './projectsService'
import { onEntryFinalized } from './timerService'

export interface SyncWorkerDeps {
  getPendingClosedEntries?: typeof getPendingEntriesForSync
  markEntriesSynced?: typeof markEntriesSynced
  markEntriesFailed?: typeof markEntriesFailed
  getSyncStats?: typeof getSyncStats
  getServerUrl?: typeof getServerUrl
  getAuthStatus?: () => { authenticated: boolean; user: { id: string } | null }
  getAccessToken?: typeof getAccessToken
  forceRefreshAccessToken?: typeof forceRefreshAccessToken
  markSessionExpired?: typeof markSessionExpired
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
    getSyncStats,
    getServerUrl,
    getAuthStatus,
    getAccessToken,
    forceRefreshAccessToken,
    markSessionExpired,
    refreshProjects,
    fetchFn: (url: string, init?: RequestInit) => net.fetch(url, init) as unknown as Promise<Response>,
    broadcastSyncState
  }
}

export function _setSyncWorkerDepsForTest(overrides?: SyncWorkerDeps): void {
  stopSyncWorker()
  consecutiveFailures = 0
  lastSyncError = null
  deps = { ...createDefaultDeps(), ...overrides }
}

// Concurrency lock
let isSyncRunning = false

// Exponential backoff configuration (30s doubling, capped at 15 min = 900s)
const BASE_BACKOFF_MS = 30 * 1000
const MAX_BACKOFF_MS = 15 * 60 * 1000
let consecutiveFailures = 0
let retryTimer: NodeJS.Timeout | null = null
let fallbackPeriodicInterval: NodeJS.Timeout | null = null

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
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) {
      win.webContents.send('sync:stateChanged', snapshot)
    }
  }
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
 * Main sync execution routine.
 * Pushes closed pending entries in batches of up to 100.
 */
export async function runSync(): Promise<void> {
  // Prevent concurrent executions
  if (isSyncRunning) {
    console.log('[syncWorker] Sync already in progress, skipping duplicate trigger.')
    return
  }

  // Check if authenticated (silent no-op when signed out)
  const authStatus = deps.getAuthStatus()
  if (!authStatus.authenticated || !authStatus.user) {
    return
  }

  isSyncRunning = true
  deps.broadcastSyncState()

  try {
    // 1. Fetch pending/failed closed entries (max 100) for current user
    // Only closed entries (ended_at IS NOT NULL) are ever queried.
    const pendingBatch = deps.getPendingClosedEntries(100)
    if (pendingBatch.length === 0) {
      console.log('[syncWorker] No closed pending entries to sync.')
      lastSyncError = null
      consecutiveFailures = 0
      return
    }

    console.log(`[syncWorker] Syncing ${pendingBatch.length} closed entries to backend...`)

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

    const endpoint = `${deps.getServerUrl()}/api/sync/push`
    const payloadBody = JSON.stringify({ entries: wireEntries })

    let response = await deps.fetchFn(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`
      },
      body: payloadBody
    })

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

      response = await deps.fetchFn(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: payloadBody
      })

      if (response.status === 401) {
        console.warn('[syncWorker] Received 401 Unauthorized after token refresh. Marking session expired.')
        deps.markSessionExpired()
        lastSyncError = 'Session expired. Sign in again to sync.'
        return
      }
    }

    if (!response.ok) {
      const errText = await response.text()
      throw new Error(`Server returned HTTP ${response.status}: ${errText || response.statusText}`)
    }

    const result = (await response.json()) as {
      accepted_ids?: string[]
      rejected?: Array<{ id: string; error: string }>
    }

    const acceptedIds = result.accepted_ids || []
    const rejectedItems = result.rejected || []

    // 4. Mark accepted rows 'synced' in SQLite
    if (acceptedIds.length > 0) {
      deps.markEntriesSynced(acceptedIds)
      console.log(`[syncWorker] Successfully synced ${acceptedIds.length} entries.`)
    }

    // 5. Mark rejected rows 'failed' with last_error in SQLite
    if (rejectedItems.length > 0) {
      deps.markEntriesFailed(rejectedItems)
      console.warn(`[syncWorker] ${rejectedItems.length} entries rejected by server.`)
    }

    lastSyncError = null
    consecutiveFailures = 0

    // Refresh project cache after sync
    void deps.refreshProjects()

    // If there are more pending entries beyond the current batch of 100, schedule next batch immediately
    const remaining = deps.getPendingClosedEntries(1)
    if (remaining.length > 0) {
      setTimeout(() => runSync(), 500)
    }
  } catch (err) {
    const errorMsg = err instanceof Error ? err.message : String(err)
    lastSyncError = errorMsg
    consecutiveFailures++

    const delayMs = getNextBackoffDelay()
    console.error(
      `[syncWorker] Sync attempt failed (${errorMsg}). Retrying in Math.round(${delayMs / 1000})s (attempt #${consecutiveFailures}).`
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

/**
 * Initializes sync worker event hooks and periodic fallback interval.
 */
export function initSyncWorker(): void {
  // Hook 1: Whenever a timer entry is stopped or recovered
  onEntryFinalized((_entryId) => {
    console.log('[syncWorker] Timer entry finalized. Triggering sync.')
    runSync()
  })

  // Hook 2: Periodic fallback interval (every 5 minutes)
  fallbackPeriodicInterval = setInterval(() => {
    runSync()
  }, 5 * 60 * 1000)

  // Run initial sync on startup
  setTimeout(() => {
    runSync()
  }, 3000)

  console.log('[syncWorker] Sync worker initialized.')
}

/**
 * Cleans up intervals and timers upon shutdown.
 */
export function stopSyncWorker(): void {
  if (retryTimer) {
    clearTimeout(retryTimer)
    retryTimer = null
  }
  if (fallbackPeriodicInterval) {
    clearInterval(fallbackPeriodicInterval)
    fallbackPeriodicInterval = null
  }
  isSyncRunning = false
}
