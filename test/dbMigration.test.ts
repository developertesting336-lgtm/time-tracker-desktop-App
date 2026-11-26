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

describe('Database migrations (db.ts)', () => {
  beforeEach(() => {
    mockUserDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tt-db-mig-'))
  })

  afterEach(async () => {
    const { closeDb } = await import('../src/main/db')
    closeDb()
    fs.rmSync(mockUserDataDir, { recursive: true, force: true })
  })

  it('migrates a brand-new empty DB to user_version = 5 and is idempotent on second launch', async () => {
    const { getDb, closeDb } = await import('../src/main/db')

    const db = getDb()
    const uv1 = (db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version
    expect(uv1).toBe(5)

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
        'input_buckets'
      ])
    )

    const bucketCols = (
      db.prepare('PRAGMA table_info(input_buckets)').all() as { name: string }[]
    ).map((c) => c.name)
    expect(bucketCols).toContain('mouse_active_seconds')

    closeDb()

    // Second launch against same DB: no throw, user_version remains 5
    const db2 = getDb()
    const uv2 = (db2.prepare('PRAGMA user_version').get() as { user_version: number }).user_version
    expect(uv2).toBe(5)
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
    expect(uv).toBe(5)

    const row = db
      .prepare('SELECT last_heartbeat_at FROM time_entries WHERE id = ?')
      .get('legacy-1') as { last_heartbeat_at: number }
    expect(row.last_heartbeat_at).toBe(123456)
  })
})
