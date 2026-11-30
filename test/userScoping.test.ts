import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'

let mockUserDataDir = ''

vi.mock('electron', () => ({
  app: {
    getPath: () => mockUserDataDir
  },
  BrowserWindow: {
    getAllWindows: () => []
  },
  net: {
    fetch: vi.fn()
  },
  safeStorage: {
    isEncryptionAvailable: () => false,
    encryptString: (s: string) => Buffer.from(s),
    decryptString: (b: Buffer) => b.toString()
  }
}))

vi.mock('../src/main/activityPoller', () => ({
  onTimerPause: vi.fn(),
  onTimerResume: vi.fn()
}))

vi.mock('../src/main/services/inputTracker', () => ({
  safeOnTimerPause: vi.fn(),
  safeOnTimerResume: vi.fn()
}))

import {
  getDb,
  closeDb,
  setSetting,
  getUserSetting,
  setUserSetting,
  saveTimeEntry,
  insertActivitySegment,
  logActivity,
  insertInputBucket,
  upsertServerProjects,
  getTodayEntries,
  getTodaySegments,
  getTodayActivity,
  getTodayInputTotals,
  getSelectableProjects,
  getSyncStats,
  getActiveOrPausedEntry,
  stopAllActiveEntries,
  getPendingEntriesForSync,
  getPendingInputBuckets
} from '../src/main/db'
import { runSync, _setSyncWorkerDepsForTest } from '../src/main/syncWorker'
import { logout, _setAuthDepsForTest } from '../src/main/auth'

const USER_A = '11111111-1111-4111-8111-111111111111'
const USER_B = '22222222-2222-4222-8222-222222222222'

describe('Per-user local data scoping (node:sqlite)', () => {
  beforeEach(() => {
    mockUserDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tt-user-scope-'))
    _setSyncWorkerDepsForTest()
    _setAuthDepsForTest()
  })

  afterEach(() => {
    _setSyncWorkerDepsForTest()
    _setAuthDepsForTest()
    closeDb()
    if (mockUserDataDir && fs.existsSync(mockUserDataDir)) {
      fs.rmSync(mockUserDataDir, { recursive: true, force: true })
    }
  })

  it('migration v8 backfills child rows from parent time_entries and keeps unowned rows NULL', () => {
    const dbPath = path.join(mockUserDataDir, 'time-tracker.db')
    const raw = new DatabaseSync(dbPath)
    raw.exec(`
      CREATE TABLE projects (id TEXT PRIMARY KEY, name TEXT NOT NULL, source TEXT NOT NULL DEFAULT 'local', is_personal INTEGER NOT NULL DEFAULT 0, archived INTEGER NOT NULL DEFAULT 0, my_role TEXT, active INTEGER NOT NULL DEFAULT 1, server_updated_at TEXT);
      CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE time_entries (id TEXT PRIMARY KEY, project_id TEXT, user_id TEXT, started_at INTEGER NOT NULL, ended_at INTEGER, duration_ms INTEGER DEFAULT 0, accumulated_ms INTEGER DEFAULT 0, status TEXT DEFAULT 'stopped', pause_reason TEXT, paused_at INTEGER, last_heartbeat_at INTEGER, recovered INTEGER DEFAULT 0, sync_status TEXT DEFAULT 'pending', sync_attempts INTEGER DEFAULT 0, last_error TEXT, synced INTEGER DEFAULT 0, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
      CREATE TABLE activity_segments (id TEXT PRIMARY KEY, entry_id TEXT, app_name TEXT NOT NULL, window_title TEXT NOT NULL, started_at INTEGER NOT NULL, ended_at INTEGER NOT NULL);
      CREATE TABLE activity_logs (id INTEGER PRIMARY KEY AUTOINCREMENT, app_name TEXT NOT NULL, title TEXT NOT NULL, started_at INTEGER NOT NULL, ended_at INTEGER, duration_ms INTEGER DEFAULT 0, category TEXT NOT NULL, time_entry_id TEXT);
      CREATE TABLE input_buckets (id TEXT PRIMARY KEY, entry_id TEXT NOT NULL, bucket_start INTEGER NOT NULL, key_count INTEGER NOT NULL DEFAULT 0, click_count INTEGER NOT NULL DEFAULT 0, mouse_active_seconds INTEGER NOT NULL DEFAULT 0, sync_status TEXT NOT NULL DEFAULT 'pending', sync_attempts INTEGER NOT NULL DEFAULT 0, last_error TEXT);
      PRAGMA user_version = 7;
    `)
    const now = Date.now()
    raw.prepare(`INSERT INTO time_entries (id, project_id, user_id, started_at, ended_at, duration_ms, status, created_at, updated_at) VALUES ('e-a', NULL, ?, ?, ?, 1000, 'stopped', ?, ?)`).run(USER_A, now, now + 1000, now, now)
    raw.prepare(`INSERT INTO time_entries (id, project_id, user_id, started_at, ended_at, duration_ms, status, created_at, updated_at) VALUES ('e-null', NULL, NULL, ?, ?, 1000, 'stopped', ?, ?)`).run(now, now + 1000, now, now)
    raw.prepare(`INSERT INTO input_buckets (id, entry_id, bucket_start, key_count, click_count, mouse_active_seconds) VALUES ('b-a', 'e-a', ?, 10, 5, 3)`).run(now)
    raw.prepare(`INSERT INTO input_buckets (id, entry_id, bucket_start, key_count, click_count, mouse_active_seconds) VALUES ('b-null', 'e-null', ?, 99, 99, 99)`).run(now)
    raw.prepare(`INSERT INTO activity_segments (id, entry_id, app_name, window_title, started_at, ended_at) VALUES ('s-a', 'e-a', 'Code', 'Work', ?, ?)`).run(now, now + 1000)
    raw.prepare(`INSERT INTO activity_segments (id, entry_id, app_name, window_title, started_at, ended_at) VALUES ('s-orphan', NULL, 'Chrome', 'Orphan', ?, ?)`).run(now, now + 1000)
    raw.prepare(`INSERT INTO activity_logs (app_name, title, started_at, ended_at, duration_ms, category, time_entry_id) VALUES ('Code', 'Work', ?, ?, 1000, 'app', 'e-a')`).run(now, now + 1000)
    raw.prepare(`INSERT INTO activity_logs (app_name, title, started_at, ended_at, duration_ms, category, time_entry_id) VALUES ('Chrome', 'Unlinked', ?, ?, 1000, 'app', NULL)`).run(now, now + 1000)
    raw.close()

    const migrated = getDb()
    expect((migrated.prepare(`SELECT user_id FROM input_buckets WHERE id = 'b-a'`).get() as { user_id: string | null }).user_id).toBe(USER_A)
    expect((migrated.prepare(`SELECT user_id FROM input_buckets WHERE id = 'b-null'`).get() as { user_id: string | null }).user_id).toBeNull()
    expect((migrated.prepare(`SELECT user_id FROM activity_segments WHERE id = 's-a'`).get() as { user_id: string | null }).user_id).toBe(USER_A)
    expect((migrated.prepare(`SELECT user_id FROM activity_segments WHERE id = 's-orphan'`).get() as { user_id: string | null }).user_id).toBeNull()
    expect((migrated.prepare(`SELECT user_id FROM activity_logs WHERE title = 'Work'`).get() as { user_id: string | null }).user_id).toBe(USER_A)
    expect((migrated.prepare(`SELECT user_id FROM activity_logs WHERE title = 'Unlinked'`).get() as { user_id: string | null }).user_id).toBeNull()
  })

  it('isolates entries, segments, logs, input buckets, projects, and per-user settings across sign-out and user switch', () => {
    getDb()
    const now = Date.now()

    // Insert an unowned NULL entry + bucket that must never be visible or synced
    saveTimeEntry({
      id: 'null-entry',
      project_id: null,
      user_id: null,
      started_at: now,
      ended_at: now + 5000,
      duration_ms: 5000,
      accumulated_ms: 5000,
      status: 'stopped',
      pause_reason: null,
      paused_at: null,
      last_heartbeat_at: now,
      recovered: 0,
      sync_status: 'pending',
      created_at: now,
      updated_at: now
    })
    insertInputBucket({
      id: 'null-bucket',
      entry_id: 'null-entry',
      user_id: null,
      bucket_start: now,
      key_count: 500,
      click_count: 500,
      mouse_active_seconds: 500
    })

    // User A signs in and creates local data
    setSetting('current_user_id', USER_A)
    setUserSetting(USER_A, 'inputTrackingEnabled', 'true')
    upsertServerProjects(USER_A, [
      { id: 'proj-a', name: 'Alpha', is_personal: false, archived: false, my_role: 'member', updated_at: new Date(now).toISOString() }
    ])
    saveTimeEntry({
      id: 'entry-a',
      project_id: 'proj-a',
      started_at: now,
      ended_at: now + 60_000,
      duration_ms: 60_000,
      accumulated_ms: 60_000,
      status: 'stopped',
      pause_reason: null,
      paused_at: null,
      last_heartbeat_at: now,
      recovered: 0,
      sync_status: 'pending',
      created_at: now,
      updated_at: now
    })
    insertActivitySegment({
      id: 'seg-a',
      entry_id: 'entry-a',
      app_name: 'VS Code',
      window_title: 'Secret A',
      started_at: now,
      ended_at: now + 60_000
    })
    logActivity('VS Code', 'Secret A', now, 60_000, 'entry-a')
    insertInputBucket({
      id: 'bucket-a',
      entry_id: 'entry-a',
      bucket_start: now,
      key_count: 42,
      click_count: 15,
      mouse_active_seconds: 20
    })

    expect(getTodayEntries().map((e) => e.id)).toEqual(['entry-a'])
    expect(getTodaySegments().map((s) => s.id)).toEqual(['seg-a'])
    expect(getTodayActivity().map((a) => a.title)).toEqual(['Secret A'])
    expect(getTodayInputTotals()).toEqual({ keys: 42, clicks: 15, mouseActiveSeconds: 20 })
    expect(getSelectableProjects().map((p) => p.id)).toEqual(['proj-a'])
    expect(getSyncStats().pendingCount).toBe(1)

    // Sign out -> all reads return empty/zero
    setSetting('current_user_id', '')
    expect(getTodayEntries()).toEqual([])
    expect(getTodaySegments()).toEqual([])
    expect(getTodayActivity()).toEqual([])
    expect(getTodayInputTotals()).toEqual({ keys: 0, clicks: 0, mouseActiveSeconds: 0 })
    expect(getSelectableProjects()).toEqual([])
    expect(getSyncStats().pendingCount).toBe(0)

    // User B signs in -> sees none of User A's or NULL-owner data
    setSetting('current_user_id', USER_B)
    expect(getTodayEntries()).toEqual([])
    expect(getTodaySegments()).toEqual([])
    expect(getTodayActivity()).toEqual([])
    expect(getTodayInputTotals()).toEqual({ keys: 0, clicks: 0, mouseActiveSeconds: 0 })
    expect(getSelectableProjects()).toEqual([])
    expect(getSyncStats().pendingCount).toBe(0)
    expect(getUserSetting(USER_B, 'inputTrackingEnabled', 'false')).toBe('false')
    expect(getPendingEntriesForSync(100, USER_B)).toEqual([])
    expect(getPendingInputBuckets(500, USER_B)).toEqual([])

    // Switch back to User A -> User A's data is intact and visible again
    setSetting('current_user_id', USER_A)
    expect(getTodayEntries().map((e) => e.id)).toEqual(['entry-a'])
    expect(getTodayInputTotals()).toEqual({ keys: 42, clicks: 15, mouseActiveSeconds: 20 })
    expect(getSelectableProjects().map((p) => p.id)).toEqual(['proj-a'])
    expect(getUserSetting(USER_A, 'inputTrackingEnabled', 'false')).toBe('true')
  })

  it('blocks sign-out while timer is running and prevents User B from accessing User A open entry', async () => {
    getDb()
    const now = Date.now()

    setSetting('current_user_id', USER_A)
    saveTimeEntry({
      id: 'open-a',
      project_id: null,
      started_at: now,
      ended_at: null,
      duration_ms: 0,
      accumulated_ms: 0,
      status: 'running',
      pause_reason: null,
      paused_at: null,
      last_heartbeat_at: now,
      recovered: 0,
      sync_status: 'pending',
      created_at: now,
      updated_at: now
    })

    expect(getActiveOrPausedEntry()?.id).toBe('open-a')

    // Sign-out is blocked when User A has an open timer
    _setAuthDepsForTest({
      hasOpenTimer: () => Boolean(getActiveOrPausedEntry())
    })
    const logoutBlocked = await logout()
    expect(logoutBlocked).toEqual({
      success: false,
      error: 'Stop the timer first before signing out.'
    })

    // Even if User B becomes current_user_id (e.g. after crash/restart), User B cannot see or stop User A's open entry
    setSetting('current_user_id', USER_B)
    expect(getActiveOrPausedEntry()).toBeNull()
    stopAllActiveEntries(now + 5000)

    setSetting('current_user_id', USER_A)
    expect(getActiveOrPausedEntry()?.id).toBe('open-a')
    expect(getActiveOrPausedEntry()?.status).toBe('running')
  })

  it('pushes only current user rows and aborts marking synced if user switches mid-push', async () => {
    getDb()
    const now = Date.now()

    setSetting('current_user_id', USER_A)
    saveTimeEntry({
      id: 'entry-a-sync',
      project_id: null,
      started_at: now,
      ended_at: now + 1000,
      duration_ms: 1000,
      accumulated_ms: 1000,
      status: 'stopped',
      pause_reason: null,
      paused_at: null,
      last_heartbeat_at: now,
      recovered: 0,
      sync_status: 'pending',
      created_at: now,
      updated_at: now
    })

    setSetting('current_user_id', USER_B)
    saveTimeEntry({
      id: 'entry-b-sync',
      project_id: null,
      started_at: now,
      ended_at: now + 1000,
      duration_ms: 1000,
      accumulated_ms: 1000,
      status: 'stopped',
      pause_reason: null,
      paused_at: null,
      last_heartbeat_at: now,
      recovered: 0,
      sync_status: 'pending',
      created_at: now,
      updated_at: now
    })

    // 1. User B syncs only User B's entry
    const pushedBodies: Array<{ entries: Array<{ id: string }> }> = []
    _setSyncWorkerDepsForTest({
      getAuthStatus: () => ({ authenticated: true, user: { id: USER_B } }),
      getAccessToken: async () => 'token-b',
      getServerUrl: () => 'http://localhost:4000',
      refreshProjects: async () => [],
      broadcastSyncState: vi.fn(),
      fetchFn: async (_url, init) => {
        const body = JSON.parse(String(init?.body)) as { entries: Array<{ id: string }> }
        pushedBodies.push(body)
        return new Response(
          JSON.stringify({ accepted_ids: body.entries.map((e) => e.id), rejected: [] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      }
    })

    await runSync()
    expect(pushedBodies).toHaveLength(1)
    expect(pushedBodies[0].entries.map((e) => e.id)).toEqual(['entry-b-sync'])
    expect(getPendingEntriesForSync(100, USER_A).map((e) => e.id)).toEqual(['entry-a-sync'])

    // 2. Mid-run user switch: starts as User A, switches to User B during fetch -> aborts without marking entry-a-sync synced
    let activeId = USER_A
    const markSyncedSpy = vi.fn()
    _setSyncWorkerDepsForTest({
      getAuthStatus: () => ({ authenticated: true, user: { id: activeId } }),
      getAccessToken: async () => 'token-a',
      getServerUrl: () => 'http://localhost:4000',
      refreshProjects: async () => [],
      broadcastSyncState: vi.fn(),
      markEntriesSynced: markSyncedSpy,
      fetchFn: async () => {
        activeId = USER_B // Simulate user switch mid-request
        return new Response(
          JSON.stringify({ accepted_ids: ['entry-a-sync'], rejected: [] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      }
    })

    await runSync()
    expect(markSyncedSpy).not.toHaveBeenCalled()
    expect(getPendingEntriesForSync(100, USER_A).map((e) => e.id)).toEqual(['entry-a-sync'])
  })
})
