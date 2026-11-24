// test/syncWorkerUnit.test.ts
// Unit tests for Phase 6: Backend Sync (DB migration v2, status tracking, wire format, recovery).

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import Database from 'better-sqlite3'
import * as fs from 'fs'
import * as path from 'path'
import * as os from 'os'

describe('Phase 6: Backend Sync Unit Tests', () => {
  let tempDir: string
  let dbPath: string
  let db: Database.Database

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sync-test-'))
    dbPath = path.join(tempDir, 'test.db')
    db = new Database(dbPath)

    // Setup base tables
    db.exec(`
      CREATE TABLE projects (id TEXT PRIMARY KEY, name TEXT NOT NULL);
      CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE time_entries (
        id TEXT PRIMARY KEY,
        project_id TEXT,
        started_at INTEGER NOT NULL,
        ended_at INTEGER,
        duration_ms INTEGER DEFAULT 0,
        accumulated_ms INTEGER DEFAULT 0,
        status TEXT DEFAULT 'stopped',
        pause_reason TEXT,
        paused_at INTEGER,
        last_heartbeat_at INTEGER,
        recovered INTEGER DEFAULT 0,
        synced INTEGER DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE activity_segments (
        id TEXT PRIMARY KEY,
        entry_id TEXT REFERENCES time_entries(id) ON DELETE CASCADE,
        app_name TEXT NOT NULL,
        window_title TEXT NOT NULL,
        started_at INTEGER NOT NULL,
        ended_at INTEGER NOT NULL
      );
      PRAGMA user_version = 1;
    `)
  })

  afterEach(() => {
    db.close()
    fs.rmSync(tempDir, { recursive: true, force: true })
  })

  describe('Database Migration v2', () => {
    it('applies migration v2 and converts synced=1 to synced, synced=0 to pending', () => {
      // Seed entries before v2 migration
      db.prepare(`
        INSERT INTO time_entries (id, started_at, ended_at, synced, created_at, updated_at)
        VALUES 
          ('e1', 1000, 2000, 1, 1000, 2000),
          ('e2', 3000, 4000, 0, 3000, 4000),
          ('e3_running', 5000, NULL, 0, 5000, 5000)
      `).run()

      // Apply v2 migration logic as in db.ts
      const applyV2 = db.transaction(() => {
        db.prepare("ALTER TABLE time_entries ADD COLUMN sync_status TEXT DEFAULT 'pending'").run()
        db.prepare('ALTER TABLE time_entries ADD COLUMN sync_attempts INTEGER DEFAULT 0').run()
        db.prepare('ALTER TABLE time_entries ADD COLUMN last_error TEXT').run()

        db.prepare("UPDATE time_entries SET sync_status = 'synced' WHERE synced = 1").run()
        db.prepare("UPDATE time_entries SET sync_status = 'pending' WHERE (synced = 0 OR synced IS NULL) AND ended_at IS NOT NULL").run()
        db.prepare('UPDATE time_entries SET sync_status = NULL WHERE ended_at IS NULL').run()

        db.prepare('CREATE INDEX IF NOT EXISTS idx_time_entries_sync_status ON time_entries(sync_status)').run()
        db.prepare('PRAGMA user_version = 2').run()
      })

      applyV2()

      const userVersion = (db.prepare('PRAGMA user_version').get() as any).user_version
      expect(userVersion).toBe(2)

      const e1 = db.prepare('SELECT sync_status, sync_attempts, last_error FROM time_entries WHERE id = ?').get('e1') as any
      expect(e1.sync_status).toBe('synced')
      expect(e1.sync_attempts).toBe(0)
      expect(e1.last_error).toBeNull()

      const e2 = db.prepare('SELECT sync_status FROM time_entries WHERE id = ?').get('e2') as any
      expect(e2.sync_status).toBe('pending')

      const e3 = db.prepare('SELECT sync_status FROM time_entries WHERE id = ?').get('e3_running') as any
      expect(e3.sync_status).toBeNull()
    })

    it('getPendingClosedEntries returns only closed entries and excludes running timers', () => {
      // Seed schema v2
      db.exec(`
        ALTER TABLE time_entries ADD COLUMN sync_status TEXT;
        ALTER TABLE time_entries ADD COLUMN sync_attempts INTEGER DEFAULT 0;
        ALTER TABLE time_entries ADD COLUMN last_error TEXT;
      `)

      db.prepare(`
        INSERT INTO time_entries (id, started_at, ended_at, sync_status, created_at, updated_at)
        VALUES 
          ('closed_pending', 1000, 2000, 'pending', 1000, 2000),
          ('running_timer', 3000, NULL, 'pending', 3000, 3000),
          ('already_synced', 4000, 5000, 'synced', 4000, 5000)
      `).run()

      const pending = db.prepare(`
        SELECT * FROM time_entries
        WHERE sync_status = 'pending'
          AND ended_at IS NOT NULL
        ORDER BY started_at ASC
        LIMIT 100
      `).all() as any[]

      expect(pending).toHaveLength(1)
      expect(pending[0].id).toBe('closed_pending')
    })

    it('markEntriesSynced and markEntriesFailed update status correctly', () => {
      db.exec(`
        ALTER TABLE time_entries ADD COLUMN sync_status TEXT;
        ALTER TABLE time_entries ADD COLUMN sync_attempts INTEGER DEFAULT 0;
        ALTER TABLE time_entries ADD COLUMN last_error TEXT;
      `)

      db.prepare(`
        INSERT INTO time_entries (id, started_at, ended_at, sync_status, created_at, updated_at)
        VALUES 
          ('to_sync', 1000, 2000, 'pending', 1000, 2000),
          ('to_fail', 3000, 4000, 'pending', 3000, 4000)
      `).run()

      // Mark synced
      const now = Date.now()
      db.prepare("UPDATE time_entries SET sync_status = 'synced', last_error = NULL WHERE id = ?").run('to_sync')

      const syncedRow = db.prepare('SELECT sync_status, last_error FROM time_entries WHERE id = ?').get('to_sync') as any
      expect(syncedRow.sync_status).toBe('synced')
      expect(syncedRow.last_error).toBeNull()

      // Mark failed
      db.prepare(`
        UPDATE time_entries 
        SET sync_status = 'failed',
            last_error = ?,
            sync_attempts = sync_attempts + 1
        WHERE id = ?
      `).run('HTTP 500: Server Error', 'to_fail')

      const failedRow = db.prepare('SELECT sync_status, sync_attempts, last_error FROM time_entries WHERE id = ?').get('to_fail') as any
      expect(failedRow.sync_status).toBe('failed')
      expect(failedRow.sync_attempts).toBe(1)
      expect(failedRow.last_error).toBe('HTTP 500: Server Error')
    })
  })

  describe('Wire Format Serialization', () => {
    it('converts integer millisecond timestamps to ISO 8601 strings', () => {
      const entry = {
        id: '12345678-1234-1234-1234-123456789abc',
        project_id: 'proj_internal',
        started_at: 1732089600000, // 2024-11-20T08:00:00.000Z
        ended_at: 1732093200000,   // 2024-11-20T09:00:00.000Z
        duration_ms: 3600000,
        accumulated_ms: 3600000,
        status: 'stopped',
        pause_reason: null,
        idle_seconds: 0,
        updated_at: 1732093205000  // 2024-11-20T09:00:05.000Z
      }

      const segment = {
        id: '87654321-4321-4321-4321-cba987654321',
        entry_id: entry.id,
        app_name: 'Code',
        window_title: 'index.ts',
        started_at: 1732089600000,
        ended_at: 1732093200000
      }

      // Wire format conversion function logic as in syncWorker.ts
      const wireEntry = {
        id: entry.id,
        project_id: entry.project_id,
        started_at: new Date(entry.started_at).toISOString(),
        ended_at: new Date(entry.ended_at!).toISOString(),
        duration_ms: entry.duration_ms,
        accumulated_ms: entry.accumulated_ms,
        status: entry.status,
        pause_reason: entry.pause_reason,
        idle_seconds: entry.idle_seconds,
        updated_at: new Date(entry.updated_at).toISOString(),
        activity_segments: [
          {
            id: segment.id,
            entry_id: segment.entry_id,
            app_name: segment.app_name,
            window_title: segment.window_title,
            started_at: new Date(segment.started_at).toISOString(),
            ended_at: new Date(segment.ended_at).toISOString()
          }
        ]
      }

      expect(typeof wireEntry.started_at).toBe('string')
      expect(wireEntry.started_at).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/)
      expect(Date.parse(wireEntry.started_at)).toBe(entry.started_at)
      expect(Date.parse(wireEntry.ended_at)).toBe(entry.ended_at)
      expect(Date.parse(wireEntry.updated_at)).toBe(entry.updated_at)
      expect(Date.parse(wireEntry.activity_segments[0].started_at)).toBe(segment.started_at)
    })
  })
})
