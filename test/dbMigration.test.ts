import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'

let mockUserDataDir = ''

vi.mock('electron', () => ({
  app: {
    getPath: () => mockUserDataDir
  }
}))

describe('Database migrations & v6 layer (db.ts)', () => {
  beforeEach(() => {
    mockUserDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tt-db-mig-'))
  })

  afterEach(async () => {
    const { closeDb } = await import('../src/main/db')
    closeDb()
    fs.rmSync(mockUserDataDir, { recursive: true, force: true })
  })

  it('migrates a brand-new empty DB to user_version = 11 with no fake projects and is idempotent on second launch', async () => {
    const { getDb, closeDb, getSelectableProjects } = await import('../src/main/db')

    const db = getDb()
    const uv1 = (db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version
    expect(uv1).toBe(11)

    const bucketCols = (
      db.prepare('PRAGMA table_info(input_buckets)').all() as { name: string }[]
    ).map((c) => c.name)
    expect(bucketCols).toContain('sync_attempts')
    expect(bucketCols).toContain('last_error')

    const tables = (
      db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[]
    ).map((t) => t.name)
    expect(tables).toEqual(
      expect.arrayContaining([
        'projects',
        'settings',
        'time_entries',
        'activity_segments',
        'activity_logs',
        'input_buckets',
        'tasks',
        'task_sessions'
      ])
    )

    // Fresh DB seeds zero fake local projects
    const projCount = (db.prepare('SELECT COUNT(*) as c FROM projects').get() as { c: number }).c
    expect(projCount).toBe(0)
    expect(getSelectableProjects()).toEqual([])

    closeDb()

    // Second launch against same DB: no throw, user_version remains 11
    const db2 = getDb()
    const uv2 = (db2.prepare('PRAGMA user_version').get() as { user_version: number }).user_version
    expect(uv2).toBe(11)
  })

  it('preserves last_seen_at -> last_heartbeat_at backfill on legacy DBs', async () => {
    const dbPath = path.join(mockUserDataDir, 'time-tracker.db')
    const legacy = new DatabaseSync(dbPath)
    legacy.exec(`
      CREATE TABLE time_entries (
        id TEXT PRIMARY KEY,
        project_id TEXT,
        started_at INTEGER NOT NULL,
        ended_at INTEGER,
        synced INTEGER DEFAULT 0,
        last_seen_at INTEGER
      );
      INSERT INTO time_entries (id, project_id, started_at, ended_at, synced, last_seen_at)
      VALUES ('legacy-1', NULL, 100000, NULL, 0, 123456);
    `)
    legacy.close()

    const { getDb } = await import('../src/main/db')
    const db = getDb()
    const uv = (db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version
    expect(uv).toBe(11)

    const row = db
      .prepare('SELECT last_heartbeat_at FROM time_entries WHERE id = ?')
      .get('legacy-1') as { last_heartbeat_at: number }
    expect(row.last_heartbeat_at).toBe(123456)
  })

  it('migrates v5 -> v6 preserving rows, upserts server projects, claims/remaps legacy entries once, and guards user_id', async () => {
    const dbPath = path.join(mockUserDataDir, 'time-tracker.db')
    const v5db = new DatabaseSync(dbPath)
    v5db.exec(`
      PRAGMA user_version = 5;
      CREATE TABLE projects (id TEXT PRIMARY KEY, name TEXT NOT NULL);
      CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE time_entries (
        id TEXT PRIMARY KEY, project_id TEXT, started_at INTEGER NOT NULL, ended_at INTEGER,
        duration_ms INTEGER DEFAULT 0, accumulated_ms INTEGER DEFAULT 0, status TEXT DEFAULT 'stopped',
        pause_reason TEXT, paused_at INTEGER, last_heartbeat_at INTEGER, recovered INTEGER DEFAULT 0,
        sync_status TEXT DEFAULT 'pending', sync_attempts INTEGER DEFAULT 0, last_error TEXT,
        synced INTEGER DEFAULT 0, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
      );
      CREATE TABLE activity_segments (
        id TEXT PRIMARY KEY, entry_id TEXT, app_name TEXT NOT NULL, window_title TEXT NOT NULL,
        started_at INTEGER NOT NULL, ended_at INTEGER NOT NULL
      );
      CREATE TABLE activity_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT, app_name TEXT, title TEXT, started_at INTEGER NOT NULL,
        ended_at INTEGER, duration_ms INTEGER DEFAULT 0, category TEXT DEFAULT 'app', time_entry_id TEXT
      );
      CREATE TABLE input_buckets (
        id TEXT PRIMARY KEY, entry_id TEXT NOT NULL, bucket_start INTEGER NOT NULL,
        key_count INTEGER NOT NULL DEFAULT 0, click_count INTEGER NOT NULL DEFAULT 0,
        scroll_count INTEGER NOT NULL DEFAULT 0, mouse_distance_px INTEGER NOT NULL DEFAULT 0,
        mouse_active_seconds INTEGER NOT NULL DEFAULT 0, sync_status TEXT NOT NULL DEFAULT 'pending'
      );
      INSERT INTO projects (id, name) VALUES ('local-1', 'General');
      INSERT INTO time_entries (id, project_id, started_at, ended_at, status, sync_status, created_at, updated_at)
      VALUES
        ('e-stopped-pending', 'local-1', 1000, 2000, 'stopped', 'pending', 1000, 2000),
        ('e-stopped-synced', 'local-1', 1000, 2000, 'stopped', 'synced', 1000, 2000),
        ('e-running', 'local-1', 1000, NULL, 'running', 'pending', 1000, 2000);
    `)
    v5db.close()

    const {
      getDb,
      upsertServerProjects,
      getSelectableProjects,
      getProjectName,
      claimLegacyEntriesForUser,
      saveTimeEntry,
      setSetting,
      getPendingClosedEntries
    } = await import('../src/main/db')

    const db = getDb()
    expect((db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version).toBe(11)
    const bucketCols = (
      db.prepare('PRAGMA table_info(input_buckets)').all() as { name: string }[]
    ).map((c) => c.name)
    expect(bucketCols).toContain('sync_attempts')
    expect(bucketCols).toContain('last_error')
    expect(getProjectName('local-1')).toBe('General')
    expect(getSelectableProjects()).toEqual([]) // local projects hidden from selector

    // Upsert server projects: Personal sorts first, removed projects become active=0 (never deleted)
    setSetting('current_user_id', 'user-1')
    upsertServerProjects('user-1', [
      { id: 'proj_z', name: 'Zeta', is_personal: false, archived: false, my_role: 'member', updated_at: '2026-01-01T00:00:00Z' },
      { id: 'personal_user-1', name: 'Personal', is_personal: true, archived: false, my_role: 'owner', updated_at: '2026-01-01T00:00:00Z' },
      { id: 'proj_a', name: 'Alpha', is_personal: false, archived: false, my_role: 'manager', updated_at: '2026-01-01T00:00:00Z' },
      { id: 'proj_arch', name: 'Archived', is_personal: false, archived: true, my_role: 'member', updated_at: '2026-01-01T00:00:00Z' }
    ])

    expect(getSelectableProjects().map((p) => p.id)).toEqual(['personal_user-1', 'proj_a', 'proj_z'])

    // Remove proj_z in next sync -> active=0, still resolvable by getProjectName
    upsertServerProjects('user-1', [
      { id: 'personal_user-1', name: 'Personal', is_personal: true, archived: false, my_role: 'owner', updated_at: '2026-01-01T00:00:00Z' },
      { id: 'proj_a', name: 'Alpha', is_personal: false, archived: false, my_role: 'manager', updated_at: '2026-01-01T00:00:00Z' }
    ])
    expect(getSelectableProjects().map((p) => p.id)).toEqual(['personal_user-1', 'proj_a'])
    expect(getProjectName('proj_z')).toBe('Zeta')

    // Claim legacy entries once for user-1
    setSetting('current_user_id', 'user-1')
    claimLegacyEntriesForUser('user-1')

    const e1 = db.prepare('SELECT user_id, project_id FROM time_entries WHERE id = ?').get('e-stopped-pending') as {
      user_id: string
      project_id: string
    }
    const e2 = db.prepare('SELECT user_id, project_id FROM time_entries WHERE id = ?').get('e-stopped-synced') as {
      user_id: string
      project_id: string
    }
    const e3 = db.prepare('SELECT user_id, project_id FROM time_entries WHERE id = ?').get('e-running') as {
      user_id: string
      project_id: string
    }

    expect(e1).toEqual({ user_id: 'user-1', project_id: 'personal_user-1' }) // remapped
    expect(e2).toEqual({ user_id: 'user-1', project_id: 'local-1' }) // synced -> not remapped
    expect(e3).toEqual({ user_id: 'user-1', project_id: 'local-1' }) // running -> not remapped

    // Claim does NOT run a second time for new NULL entries
    saveTimeEntry({
      id: 'e-null-later',
      project_id: 'local-1',
      user_id: null,
      started_at: 3000,
      ended_at: 4000,
      duration_ms: 1000,
      accumulated_ms: 1000,
      status: 'stopped',
      pause_reason: null,
      paused_at: null,
      last_heartbeat_at: 4000,
      recovered: 0,
      sync_status: 'pending',
      created_at: 3000,
      updated_at: 4000
    })
    claimLegacyEntriesForUser('user-2')
    const laterRow = db.prepare('SELECT user_id FROM time_entries WHERE id = ?').get('e-null-later') as { user_id: string | null }
    expect(laterRow.user_id).toBeNull()

    // user_id on existing row is never overwritten by NULL
    saveTimeEntry({
      id: 'e-stopped-pending',
      project_id: 'personal_user-1',
      user_id: null,
      started_at: 1000,
      ended_at: 2000,
      duration_ms: 1000,
      accumulated_ms: 1000,
      status: 'stopped',
      pause_reason: null,
      paused_at: null,
      last_heartbeat_at: 2000,
      recovered: 0,
      sync_status: 'pending',
      created_at: 1000,
      updated_at: 5000
    })
    const stillOwned = db.prepare('SELECT user_id FROM time_entries WHERE id = ?').get('e-stopped-pending') as { user_id: string }
    expect(stillOwned.user_id).toBe('user-1')

    // getPendingClosedEntries returns only current_user_id's closed pending entries
    expect(getPendingClosedEntries(100).map((e) => e.id)).toEqual(['e-stopped-pending'])
  })
})
