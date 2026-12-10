// src/main/db.ts
// Manages the local SQLite database for projects, time entries, activity segments, and settings.
// Uses a versioned schema migration system and strict main-process access.

import { app } from 'electron'
import path from 'path'
import fs from 'fs'
import { DatabaseSync } from 'node:sqlite'
import { randomUUID } from 'crypto'
import { sanitizeString, normalizeAppName, isSystemActivity } from '../shared/activityUtils'

export interface Project {
  id: string
  name: string
  user_id?: string | null
  source?: 'local' | 'server'
  is_personal?: number
  archived?: number
  my_role?: string | null
  active?: number
  server_updated_at?: string | null
}

export type SyncStatus = 'pending' | 'synced' | 'failed'

export interface OfflineScreenshotRecord {
  id: string
  user_id: string
  entry_id: string
  captured_at: string
  width: number | null
  height: number | null
  byte_size: number
  file_path: string
  created_at: number
  attempts: number
  next_attempt_at: number
}

export type TaskStatus = 'pending' | 'in_progress' | 'completed'

export type TaskSessionSyncStatus = 'pending' | 'synced' | 'rejected'

export interface TaskSessionRecord {
  id: string
  task_id: string
  user_id: string
  time_entry_id: string | null
  started_at: number
  ended_at: number | null
  active_seconds: number
  sync_status: TaskSessionSyncStatus
}

export interface TaskCacheRecord {
  id: string
  project_id: string
  project_name: string
  assignee_id: string
  title: string
  description: string
  estimated_seconds: number
  status: TaskStatus
  actual_seconds: number
  completed_at: string | null
  updated_at: string
}

export interface TimeEntryRecord {
  id: string
  project_id: string | null
  task_id?: string | null
  user_id?: string | null
  started_at: number
  ended_at: number | null
  duration_ms: number
  accumulated_ms: number
  status: 'running' | 'paused' | 'stopped'
  pause_reason: 'manual' | 'idle' | 'locked' | 'sleep' | null
  paused_at: number | null
  last_heartbeat_at: number | null
  recovered: number
  sync_status?: SyncStatus
  sync_attempts?: number
  last_error?: string | null
  synced?: number
  created_at: number
  updated_at: number
  idle_seconds?: number
  last_seen_at?: number | null
}

export interface ActivitySegment {
  id: string
  entry_id: string | null
  user_id?: string | null
  app_name: string
  window_title: string
  started_at: number
  ended_at: number
}

export interface ActivityLog {
  id: number
  app_name: string
  title: string
  started_at: number
  ended_at?: number | null
  duration_ms: number
  category: 'app' | 'system'
  time_entry_id: string | null
  user_id?: string | null
}

export interface InputBucketRecord {
  id: string
  entry_id: string
  user_id?: string | null
  bucket_start: number
  key_count: number
  click_count: number
  mouse_active_seconds: number
  sync_status?: SyncStatus
  sync_attempts?: number
  last_error?: string | null
}

export interface InputTotals {
  keys: number
  clicks: number
  mouseActiveSeconds: number
}

// Global database instance
let db: DatabaseSync | null = null

/**
 * Helper to run a synchronous block inside a database transaction (BEGIN ... COMMIT / ROLLBACK)
 */
function withTransaction<T>(database: DatabaseSync, fn: () => T): T {
  database.exec('BEGIN')
  try {
    const result = fn()
    database.exec('COMMIT')
    return result
  } catch (err) {
    try {
      database.exec('ROLLBACK')
    } catch {
      // ignore rollback failure if transaction already failed
    }
    throw err
  }
}

/**
 * Initializes and returns the SQLite database instance.
 * Ensures the database file is placed in app.getPath('userData').
 */
export function getDb(): DatabaseSync {
  if (db) {
    return db
  }

  const userDataPath = app.getPath('userData')
  if (!fs.existsSync(userDataPath)) {
    fs.mkdirSync(userDataPath, { recursive: true })
  }

  const dbPath = path.join(userDataPath, 'time-tracker.db')
  console.log('[Database] Opening SQLite database at:', dbPath)

  db = new DatabaseSync(dbPath)

  // Enable WAL mode for performance and concurrent safety
  db.exec('PRAGMA journal_mode = WAL;')
  db.exec('PRAGMA foreign_keys = ON;')

  runVersionedMigrations()
  seedDefaultProjects()

  return db
}

/**
 * Safely closes the database connection.
 * Safe to call multiple times (idempotent), wrapped in try/catch.
 */
export function closeDb(): void {
  try {
    if (db) {
      if (db.isOpen) {
        db.close()
        console.log('[Database] SQLite database connection closed.')
      }
      db = null
    }
  } catch (err) {
    console.error('[Database] Error closing SQLite database:', err)
  }
}

/**
 * Executes versioned migrations using PRAGMA user_version.
 */
function runVersionedMigrations(): void {
  if (!db) return

  const userVersionRow = db.prepare('PRAGMA user_version').get() as { user_version: number }
  const currentVersion = userVersionRow ? userVersionRow.user_version : 0

  console.log(`[Database] Current schema user_version: ${currentVersion}`)

  if (currentVersion < 1) {
    console.log('[Database] Applying migration v1 (schema upgrade)...')
    withTransaction(db, () => {
      // 1. Projects table
      db!.prepare(`
        CREATE TABLE IF NOT EXISTS projects (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL
        )
      `).run()

      // 2. Settings table
      db!.prepare(`
        CREATE TABLE IF NOT EXISTS settings (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL
        )
      `).run()

      // 3. Time entries table
      db!.prepare(`
        CREATE TABLE IF NOT EXISTS time_entries (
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
        )
      `).run()

      // Add missing columns if upgrading an existing time_entries table
      const cols = (db!.prepare('PRAGMA table_info(time_entries)').all() as { name: string }[]).map(
        (c) => c.name
      )
      if (!cols.includes('duration_ms')) {
        db!.prepare('ALTER TABLE time_entries ADD COLUMN duration_ms INTEGER DEFAULT 0').run()
      }
      if (!cols.includes('accumulated_ms')) {
        db!.prepare('ALTER TABLE time_entries ADD COLUMN accumulated_ms INTEGER DEFAULT 0').run()
      }
      if (!cols.includes('status')) {
        db!.prepare("ALTER TABLE time_entries ADD COLUMN status TEXT DEFAULT 'stopped'").run()
      }
      if (!cols.includes('pause_reason')) {
        db!.prepare('ALTER TABLE time_entries ADD COLUMN pause_reason TEXT').run()
      }
      if (!cols.includes('paused_at')) {
        db!.prepare('ALTER TABLE time_entries ADD COLUMN paused_at INTEGER').run()
      }
      if (!cols.includes('last_heartbeat_at')) {
        db!.prepare('ALTER TABLE time_entries ADD COLUMN last_heartbeat_at INTEGER').run()
      }
      if (!cols.includes('recovered')) {
        db!.prepare('ALTER TABLE time_entries ADD COLUMN recovered INTEGER DEFAULT 0').run()
      }
      if (!cols.includes('created_at')) {
        db!.prepare('ALTER TABLE time_entries ADD COLUMN created_at INTEGER DEFAULT 0').run()
      }
      if (!cols.includes('updated_at')) {
        db!.prepare('ALTER TABLE time_entries ADD COLUMN updated_at INTEGER DEFAULT 0').run()
      }

      // Backfill created_at / updated_at / last_heartbeat_at for older rows
      db!.prepare(`
        UPDATE time_entries
        SET created_at = started_at
        WHERE created_at = 0 OR created_at IS NULL
      `).run()
      db!.prepare(`
        UPDATE time_entries
        SET updated_at = COALESCE(ended_at, started_at)
        WHERE updated_at = 0 OR updated_at IS NULL
      `).run()
      if (cols.includes('last_seen_at')) {
        db!.prepare(`
          UPDATE time_entries
          SET last_heartbeat_at = COALESCE(last_seen_at, started_at)
          WHERE last_heartbeat_at IS NULL
        `).run()
      } else {
        db!.prepare(`
          UPDATE time_entries
          SET last_heartbeat_at = started_at
          WHERE last_heartbeat_at IS NULL
        `).run()
      }

      // 4. Activity segments table (Requirement D)
      db!.prepare(`
        CREATE TABLE IF NOT EXISTS activity_segments (
          id TEXT PRIMARY KEY,
          entry_id TEXT REFERENCES time_entries(id) ON DELETE CASCADE,
          app_name TEXT NOT NULL,
          window_title TEXT NOT NULL,
          started_at INTEGER NOT NULL,
          ended_at INTEGER NOT NULL
        )
      `).run()

      // 5. Activity logs table (retained for backward compatibility)
      db!.prepare(`
        CREATE TABLE IF NOT EXISTS activity_logs (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          app_name TEXT,
          title TEXT,
          started_at INTEGER NOT NULL,
          ended_at INTEGER,
          duration_ms INTEGER DEFAULT 0,
          category TEXT DEFAULT 'app',
          time_entry_id TEXT
        )
      `).run()

      // 6. Indexes (Requirement D)
      db!.prepare(`CREATE INDEX IF NOT EXISTS idx_time_entries_started_at ON time_entries(started_at)`).run()
      db!.prepare(`CREATE INDEX IF NOT EXISTS idx_time_entries_synced ON time_entries(synced)`).run()
      db!.prepare(`CREATE INDEX IF NOT EXISTS idx_time_entries_status ON time_entries(status)`).run()
      db!.prepare(`CREATE INDEX IF NOT EXISTS idx_activity_segments_entry ON activity_segments(entry_id)`).run()
      db!.prepare(`CREATE INDEX IF NOT EXISTS idx_activity_segments_started ON activity_segments(started_at)`).run()

      // Set user_version to 1
      db!.exec('PRAGMA user_version = 1;')
    })

    console.log('[Database] Migration v1 applied successfully.')
  }

  if (currentVersion < 2) {
    console.log('[Database] Applying migration v2 (sync_status, sync_attempts, last_error)...')
    withTransaction(db, () => {
      const cols = (db!.prepare('PRAGMA table_info(time_entries)').all() as { name: string }[]).map(
        (c) => c.name
      )
      if (!cols.includes('sync_status')) {
        db!.prepare("ALTER TABLE time_entries ADD COLUMN sync_status TEXT DEFAULT 'pending'").run()
      }
      if (!cols.includes('sync_attempts')) {
        db!.prepare('ALTER TABLE time_entries ADD COLUMN sync_attempts INTEGER DEFAULT 0').run()
      }
      if (!cols.includes('last_error')) {
        db!.prepare('ALTER TABLE time_entries ADD COLUMN last_error TEXT').run()
      }

      // Convert existing rows:
      // synced = 1 -> 'synced'
      // synced = 0 -> 'pending' (only for closed entries)
      if (cols.includes('synced')) {
        db!.prepare("UPDATE time_entries SET sync_status = 'synced' WHERE synced = 1").run()
        db!.prepare(
          "UPDATE time_entries SET sync_status = 'pending' WHERE (synced = 0 OR synced IS NULL) AND ended_at IS NOT NULL"
        ).run()
      } else {
        db!.prepare(
          "UPDATE time_entries SET sync_status = 'pending' WHERE sync_status IS NULL AND ended_at IS NOT NULL"
        ).run()
      }

      // Create index on sync_status
      db!.prepare('CREATE INDEX IF NOT EXISTS idx_time_entries_sync_status ON time_entries(sync_status)').run()

      // Set user_version to 2
      db!.exec('PRAGMA user_version = 2;')
    })

    console.log('[Database] Migration v2 applied successfully.')
  }

  if (currentVersion < 4) {
    console.log('[Database] Applying migration v4 (input_buckets)...')
    withTransaction(db, () => {
      db!.prepare(`
        CREATE TABLE IF NOT EXISTS input_buckets (
          id TEXT PRIMARY KEY,
          entry_id TEXT NOT NULL REFERENCES time_entries(id),
          bucket_start INTEGER NOT NULL,
          key_count INTEGER NOT NULL DEFAULT 0,
          click_count INTEGER NOT NULL DEFAULT 0,
          scroll_count INTEGER NOT NULL DEFAULT 0,
          mouse_distance_px INTEGER NOT NULL DEFAULT 0,
          sync_status TEXT NOT NULL DEFAULT 'pending'
        )
      `).run()

      db!.prepare('CREATE INDEX IF NOT EXISTS idx_input_buckets_entry_id ON input_buckets(entry_id)').run()
      db!.prepare('CREATE INDEX IF NOT EXISTS idx_input_buckets_bucket_start ON input_buckets(bucket_start)').run()
      db!.prepare('CREATE INDEX IF NOT EXISTS idx_input_buckets_sync_status ON input_buckets(sync_status)').run()

      db!.exec('PRAGMA user_version = 4;')
    })

    console.log('[Database] Migration v4 applied successfully.')
  }

  if (currentVersion < 5) {
    console.log('[Database] Applying migration v5 (mouse_active_seconds)...')
    withTransaction(db, () => {
      const cols = (db!.prepare('PRAGMA table_info(input_buckets)').all() as { name: string }[]).map(
        (c) => c.name
      )
      if (!cols.includes('mouse_active_seconds')) {
        db!.prepare(
          'ALTER TABLE input_buckets ADD COLUMN mouse_active_seconds INTEGER NOT NULL DEFAULT 0'
        ).run()
      }

      db!.exec('PRAGMA user_version = 5;')
    })

    console.log('[Database] Migration v5 applied successfully.')
  }

  if (currentVersion < 6) {
    console.log('[Database] Applying migration v6 (server projects & user_id)...')
    withTransaction(db, () => {
      const projCols = (db!.prepare('PRAGMA table_info(projects)').all() as { name: string }[]).map(
        (c) => c.name
      )
      if (!projCols.includes('source')) {
        db!.prepare("ALTER TABLE projects ADD COLUMN source TEXT NOT NULL DEFAULT 'local'").run()
      }
      if (!projCols.includes('is_personal')) {
        db!.prepare('ALTER TABLE projects ADD COLUMN is_personal INTEGER NOT NULL DEFAULT 0').run()
      }
      if (!projCols.includes('archived')) {
        db!.prepare('ALTER TABLE projects ADD COLUMN archived INTEGER NOT NULL DEFAULT 0').run()
      }
      if (!projCols.includes('my_role')) {
        db!.prepare('ALTER TABLE projects ADD COLUMN my_role TEXT').run()
      }
      if (!projCols.includes('active')) {
        db!.prepare('ALTER TABLE projects ADD COLUMN active INTEGER NOT NULL DEFAULT 1').run()
      }
      if (!projCols.includes('server_updated_at')) {
        db!.prepare('ALTER TABLE projects ADD COLUMN server_updated_at TEXT').run()
      }

      const entryCols = (db!.prepare('PRAGMA table_info(time_entries)').all() as { name: string }[]).map(
        (c) => c.name
      )
      if (!entryCols.includes('user_id')) {
        db!.prepare('ALTER TABLE time_entries ADD COLUMN user_id TEXT').run()
      }
      db!.prepare('CREATE INDEX IF NOT EXISTS idx_time_entries_user_id ON time_entries(user_id)').run()

      db!.exec('PRAGMA user_version = 6;')
    })

    console.log('[Database] Migration v6 applied successfully.')
  }

  if (currentVersion < 7) {
    console.log('[Database] Applying migration v7 (input_buckets sync_attempts, last_error)...')
    withTransaction(db, () => {
      const bucketCols = (
        db!.prepare('PRAGMA table_info(input_buckets)').all() as { name: string }[]
      ).map((c) => c.name)
      if (!bucketCols.includes('sync_attempts')) {
        db!.prepare(
          'ALTER TABLE input_buckets ADD COLUMN sync_attempts INTEGER NOT NULL DEFAULT 0'
        ).run()
      }
      if (!bucketCols.includes('last_error')) {
        db!.prepare('ALTER TABLE input_buckets ADD COLUMN last_error TEXT').run()
      }

      db!.exec('PRAGMA user_version = 7;')
    })

    console.log('[Database] Migration v7 applied successfully.')
  }

  if (currentVersion < 8) {
    console.log('[Database] Applying migration v8 (per-user scoping columns & backfill)...')
    withTransaction(db, () => {
      const addUserIdCol = (table: string): void => {
        const cols = (db!.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map(
          (c) => c.name
        )
        if (!cols.includes('user_id')) {
          db!.prepare(`ALTER TABLE ${table} ADD COLUMN user_id TEXT`).run()
        }
        db!.prepare(`CREATE INDEX IF NOT EXISTS idx_${table}_user_id ON ${table}(user_id)`).run()
      }

      addUserIdCol('projects')
      addUserIdCol('activity_segments')
      addUserIdCol('activity_logs')
      addUserIdCol('input_buckets')

      const countNull = (table: string): number => {
        const r = db!
          .prepare(`SELECT COUNT(*) AS cnt FROM ${table} WHERE user_id IS NULL`)
          .get() as { cnt: number }
        return r?.cnt ?? 0
      }

      const beforeCounts = {
        time_entries: countNull('time_entries'),
        projects: countNull('projects'),
        activity_segments: countNull('activity_segments'),
        activity_logs: countNull('activity_logs'),
        input_buckets: countNull('input_buckets')
      }

      // Backfill child rows from their parent time_entries row where linked; never guess or delete.
      db!
        .prepare(
          `UPDATE input_buckets
           SET user_id = (SELECT t.user_id FROM time_entries t WHERE t.id = input_buckets.entry_id)
           WHERE user_id IS NULL AND entry_id IS NOT NULL`
        )
        .run()

      db!
        .prepare(
          `UPDATE activity_segments
           SET user_id = (SELECT t.user_id FROM time_entries t WHERE t.id = activity_segments.entry_id)
           WHERE user_id IS NULL AND entry_id IS NOT NULL`
        )
        .run()

      db!
        .prepare(
          `UPDATE activity_logs
           SET user_id = (SELECT t.user_id FROM time_entries t WHERE t.id = activity_logs.time_entry_id)
           WHERE user_id IS NULL AND time_entry_id IS NOT NULL`
        )
        .run()

      const afterCounts = {
        time_entries: countNull('time_entries'),
        projects: countNull('projects'),
        activity_segments: countNull('activity_segments'),
        activity_logs: countNull('activity_logs'),
        input_buckets: countNull('input_buckets')
      }

      console.log(
        '[Database] Migration v8 NULL user_id counts before/after backfill:',
        JSON.stringify({ before: beforeCounts, after: afterCounts })
      )

      db!.exec('PRAGMA user_version = 8;')
    })

    console.log('[Database] Migration v8 applied successfully.')
  }

  // Migration v9: Offline automatic screenshot queue
  if (currentVersion < 9) {
    console.log('[Database] Applying migration v9 (offline_screenshots table)...')

    withTransaction(db, () => {
      db!.exec(`
        CREATE TABLE IF NOT EXISTS offline_screenshots (
          id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL,
          entry_id TEXT NOT NULL,
          captured_at TEXT NOT NULL,
          width INTEGER,
          height INTEGER,
          byte_size INTEGER NOT NULL,
          file_path TEXT NOT NULL,
          created_at INTEGER NOT NULL,
          attempts INTEGER NOT NULL DEFAULT 0,
          next_attempt_at INTEGER NOT NULL DEFAULT 0
        );

        CREATE INDEX IF NOT EXISTS idx_offline_screenshots_user_created
          ON offline_screenshots(user_id, created_at ASC);
      `)

      db!.exec('PRAGMA user_version = 9;')
    })

    console.log('[Database] Migration v9 applied successfully.')
  }

  // Migration v10: Task-based time tracking cache and time_entries.task_id
  if (currentVersion < 10) {
    console.log('[Database] Applying migration v10 (tasks cache table & time_entries.task_id)...')

    withTransaction(db, () => {
      db!.exec(`
        CREATE TABLE IF NOT EXISTS tasks (
          id TEXT PRIMARY KEY,
          project_id TEXT NOT NULL,
          project_name TEXT NOT NULL DEFAULT '',
          assignee_id TEXT NOT NULL,
          title TEXT NOT NULL,
          description TEXT NOT NULL DEFAULT '',
          estimated_seconds INTEGER NOT NULL DEFAULT 0,
          status TEXT NOT NULL DEFAULT 'pending',
          actual_seconds INTEGER NOT NULL DEFAULT 0,
          completed_at TEXT NULL,
          updated_at TEXT NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_tasks_assignee_status
          ON tasks(assignee_id, status);
      `)

      const entryCols = db!.prepare('PRAGMA table_info(time_entries)').all() as Array<{ name: string }>
      const hasTaskId = entryCols.some((c) => c.name === 'task_id')
      if (!hasTaskId) {
        db!.exec('ALTER TABLE time_entries ADD COLUMN task_id TEXT NULL;')
      }

      db!.exec(`
        CREATE INDEX IF NOT EXISTS idx_time_entries_task_id
          ON time_entries(task_id);
      `)

      db!.exec('PRAGMA user_version = 10;')
    })

    console.log('[Database] Migration v10 applied successfully.')
  }

  // Migration v11: Task sessions table for Project Timer + Task Sessions
  if (currentVersion < 11) {
    console.log('[Database] Applying migration v11 (task_sessions table)...')

    withTransaction(db, () => {
      db!.exec(`
        CREATE TABLE IF NOT EXISTS task_sessions (
          id TEXT PRIMARY KEY,
          task_id TEXT NOT NULL,
          user_id TEXT NOT NULL,
          time_entry_id TEXT NULL,
          started_at INTEGER NOT NULL,
          ended_at INTEGER NULL,
          active_seconds INTEGER NOT NULL DEFAULT 0,
          sync_status TEXT NOT NULL DEFAULT 'pending'
        );

        CREATE INDEX IF NOT EXISTS idx_task_sessions_user_sync
          ON task_sessions(user_id, sync_status);
        CREATE INDEX IF NOT EXISTS idx_task_sessions_task_id
          ON task_sessions(task_id);
        CREATE INDEX IF NOT EXISTS idx_task_sessions_ended_at
          ON task_sessions(ended_at);
      `)

      db!.exec('PRAGMA user_version = 11;')
    })

    console.log('[Database] Migration v11 applied successfully.')
  }
}

/**
 * Legacy seed hook retained as a no-op: new databases no longer seed fake local projects.
 */
function seedDefaultProjects(): void {
  // No-op: projects now come from the server cache; existing local rows are preserved as source='local'.
}

// -------------------------------------------------------------
// Settings Methods
// -------------------------------------------------------------

export function getSetting(key: string, defaultValue: string): string {
  const database = getDb()
  const row = database.prepare('SELECT value FROM settings WHERE key = ?').get(key) as
    | { value: string }
    | undefined
  return row ? row.value : defaultValue
}

export function setSetting(key: string, value: string): void {
  const database = getDb()
  database
    .prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = ?')
    .run(key, value, value)
}

export function getCurrentUserId(): string | null {
  const uid = getSetting('current_user_id', '').trim()
  return uid ? uid : null
}

export function getUserSetting(userId: string | null, key: string, defaultValue: string): string {
  if (!userId) return defaultValue
  return getSetting(`user:${userId}:${key}`, defaultValue)
}

export function setUserSetting(userId: string | null, key: string, value: string): void {
  if (!userId) return
  setSetting(`user:${userId}:${key}`, value)
}

// -------------------------------------------------------------
// Projects Methods
// -------------------------------------------------------------

export function getProjects(): Project[] {
  const database = getDb()
  return database.prepare('SELECT id, name FROM projects ORDER BY name ASC').all() as unknown as Project[]
}

// -------------------------------------------------------------
// Time Entries Methods
// -------------------------------------------------------------

function getStartOfToday(): number {
  const now = new Date()
  now.setHours(0, 0, 0, 0)
  return now.getTime()
}

/**
 * Saves or updates a full time entry record in SQLite.
 * Automatically marks sync_status = 'pending' and updates updated_at.
 */
export function saveTimeEntry(entry: TimeEntryRecord): void {
  const database = getDb()
  const syncStatus = entry.sync_status ?? 'pending'
  const syncAttempts = entry.sync_attempts ?? 0
  const lastError = entry.last_error ?? null
  const updatedAt = entry.updated_at ?? Date.now()
  const userId = entry.user_id !== undefined ? entry.user_id : getSetting('current_user_id', '') || null

  database
    .prepare(
      `
      INSERT INTO time_entries (
        id, project_id, user_id, started_at, ended_at, duration_ms, accumulated_ms,
        status, pause_reason, paused_at, last_heartbeat_at, recovered,
        sync_status, sync_attempts, last_error,
        created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        project_id = excluded.project_id,
        user_id = COALESCE(time_entries.user_id, excluded.user_id),
        started_at = excluded.started_at,
        ended_at = excluded.ended_at,
        duration_ms = excluded.duration_ms,
        accumulated_ms = excluded.accumulated_ms,
        status = excluded.status,
        pause_reason = excluded.pause_reason,
        paused_at = excluded.paused_at,
        last_heartbeat_at = excluded.last_heartbeat_at,
        recovered = excluded.recovered,
        sync_status = excluded.sync_status,
        sync_attempts = excluded.sync_attempts,
        last_error = excluded.last_error,
        updated_at = excluded.updated_at
    `
    )
    .run(
      entry.id,
      entry.project_id,
      userId,
      entry.started_at,
      entry.ended_at,
      entry.duration_ms,
      entry.accumulated_ms,
      entry.status,
      entry.pause_reason,
      entry.paused_at,
      entry.last_heartbeat_at,
      entry.recovered,
      syncStatus,
      syncAttempts,
      lastError,
      entry.created_at,
      updatedAt
    )
}

/**
 * Retrieves closed entries that are pending or failed to sync for the current user,
 * along with their child activity segments.
 * Only closed entries (ended_at IS NOT NULL) are ever returned.
 */
export function getPendingClosedEntries(
  limit: number = 100
): Array<TimeEntryRecord & { segments: ActivitySegment[] }> {
  const database = getDb()
  const currentUserId = getSetting('current_user_id', '')
  if (!currentUserId) {
    return []
  }
  const entries = database
    .prepare(
      `
      SELECT * FROM time_entries
      WHERE ended_at IS NOT NULL AND sync_status IN ('pending', 'failed') AND user_id = ?
      ORDER BY updated_at ASC
      LIMIT ?
    `
    )
    .all(currentUserId, limit) as unknown as TimeEntryRecord[]

  const getSegments = database.prepare(
    'SELECT * FROM activity_segments WHERE entry_id = ? ORDER BY started_at ASC'
  )

  return entries.map((entry) => ({
    ...entry,
    segments: getSegments.all(entry.id) as unknown as ActivitySegment[]
  }))
}

/**
 * Retrieves pending or failed time entries (both open and closed) for the current user,
 * along with their child activity segments.
 */
export function getPendingEntriesForSync(
  limit: number = 100,
  userIdOverride?: string | null
): Array<TimeEntryRecord & { segments: ActivitySegment[] }> {
  const database = getDb()
  const currentUserId = userIdOverride !== undefined ? userIdOverride : getCurrentUserId()
  if (!currentUserId) {
    return []
  }
  const entries = database
    .prepare(
      `
      SELECT * FROM time_entries
      WHERE sync_status IN ('pending', 'failed') AND user_id = ?
      ORDER BY updated_at ASC
      LIMIT ?
    `
    )
    .all(currentUserId, limit) as unknown as TimeEntryRecord[]

  const getSegments = database.prepare(
    'SELECT * FROM activity_segments WHERE entry_id = ? AND user_id = ? ORDER BY started_at ASC'
  )

  return entries.map((entry) => ({
    ...entry,
    segments: getSegments.all(entry.id, currentUserId) as unknown as ActivitySegment[]
  }))
}

/**
 * Marks time entries as successfully synced (scoped to userId if provided).
 */
export function markEntriesSynced(ids: string[], userIdOverride?: string | null): void {
  if (ids.length === 0) return
  const database = getDb()
  const placeholders = ids.map(() => '?').join(',')
  if (userIdOverride) {
    database
      .prepare(
        `
        UPDATE time_entries
        SET sync_status = 'synced', last_error = NULL
        WHERE id IN (${placeholders}) AND user_id = ?
      `
      )
      .run(...ids, userIdOverride)
    return
  }
  database
    .prepare(
      `
      UPDATE time_entries
      SET sync_status = 'synced', last_error = NULL
      WHERE id IN (${placeholders})
    `
    )
    .run(...ids)
}

/**
 * Marks time entries as failed with an error message and increments attempts.
 */
export function markEntriesFailed(failures: Array<{ id: string; error: string }>): void {
  if (failures.length === 0) return
  const database = getDb()
  const stmt = database.prepare(
    `
    UPDATE time_entries
    SET sync_status = 'failed',
        sync_attempts = sync_attempts + 1,
        last_error = ?
    WHERE id = ?
  `
  )
  withTransaction(database, () => {
    for (const item of failures) {
      stmt.run(item.error, item.id)
    }
  })
}

/**
 * Returns current sync status counts for the UI.
 */
export function getSyncStats(userIdOverride?: string | null): {
  pendingCount: number
  failedCount: number
  syncedCount: number
  lastSyncedAt: number | null
} {
  const userId = userIdOverride !== undefined ? userIdOverride : getCurrentUserId()
  if (!userId) {
    return { pendingCount: 0, failedCount: 0, syncedCount: 0, lastSyncedAt: null }
  }
  const database = getDb()
  const counts = database
    .prepare(
      `
      SELECT
        SUM(CASE WHEN sync_status = 'pending' AND ended_at IS NOT NULL THEN 1 ELSE 0 END) as pendingCount,
        SUM(CASE WHEN sync_status = 'failed' AND ended_at IS NOT NULL THEN 1 ELSE 0 END) as failedCount,
        SUM(CASE WHEN sync_status = 'synced' AND ended_at IS NOT NULL THEN 1 ELSE 0 END) as syncedCount
      FROM time_entries
      WHERE user_id = ?
    `
    )
    .get(userId) as { pendingCount: number | null; failedCount: number | null; syncedCount: number | null }

  const lastSyncedRow = database
    .prepare(
      `
      SELECT updated_at FROM time_entries
      WHERE user_id = ? AND sync_status = 'synced' AND ended_at IS NOT NULL
      ORDER BY updated_at DESC
      LIMIT 1
    `
    )
    .get(userId) as { updated_at: number } | undefined

  return {
    pendingCount: counts.pendingCount ?? 0,
    failedCount: counts.failedCount ?? 0,
    syncedCount: counts.syncedCount ?? 0,
    lastSyncedAt: lastSyncedRow ? lastSyncedRow.updated_at : null
  }
}

/**
 * Updates the last_heartbeat_at timestamp for a running entry.
 */
export function updateHeartbeat(entryId: string, timestamp?: number): void {
  const database = getDb()
  const now = timestamp ?? Date.now()
  database
    .prepare(
      `
      UPDATE time_entries
      SET last_heartbeat_at = ?, updated_at = ?, sync_status = 'pending'
      WHERE id = ? AND status = 'running'
    `
    )
    .run(now, now, entryId)
}

/**
 * Retrieves a single time entry by ID.
 */
export function getEntryById(
  entryId: string,
  userIdOverride?: string | null
): TimeEntryRecord | null {
  const userId = userIdOverride !== undefined ? userIdOverride : getCurrentUserId()
  if (!userId) return null
  const database = getDb()
  const row = database
    .prepare('SELECT * FROM time_entries WHERE id = ? AND user_id = ?')
    .get(entryId, userId)
  return (row as unknown as TimeEntryRecord) ?? null
}

/**
 * Retrieves the currently active or paused time entry for the signed-in user if one exists.
 */
export function getActiveOrPausedEntry(userIdOverride?: string | null): TimeEntryRecord | null {
  const userId = userIdOverride !== undefined ? userIdOverride : getCurrentUserId()
  if (!userId) return null
  const database = getDb()
  const row = database
    .prepare(
      `
      SELECT * FROM time_entries
      WHERE user_id = ? AND (status IN ('running', 'paused') OR ended_at IS NULL)
      ORDER BY updated_at DESC
      LIMIT 1
    `
    )
    .get(userId)
  return (row as unknown as TimeEntryRecord) ?? null
}

/**
 * Stops any active entry for the signed-in user in a transaction.
 */
export function stopAllActiveEntries(
  nowTimestamp?: number,
  userIdOverride?: string | null
): void {
  const userId = userIdOverride !== undefined ? userIdOverride : getCurrentUserId()
  if (!userId) return
  const database = getDb()
  const now = nowTimestamp ?? Date.now()
  database
    .prepare(
      `
      UPDATE time_entries
      SET status = 'stopped',
          ended_at = COALESCE(ended_at, ?),
          duration_ms = CASE WHEN duration_ms > 0 THEN duration_ms ELSE accumulated_ms + MAX(0, ? - started_at) END,
          sync_status = 'pending',
          updated_at = ?
      WHERE user_id = ? AND (status IN ('running', 'paused') OR ended_at IS NULL)
    `
    )
    .run(now, now, now, userId)
}

/**
 * Retrieves all time entries recorded today for the signed-in user, newest first.
 */
export function getTodayEntries(userIdOverride?: string | null): TimeEntryRecord[] {
  const userId = userIdOverride !== undefined ? userIdOverride : getCurrentUserId()
  if (!userId) return []
  const database = getDb()
  const startOfToday = getStartOfToday()

  return database
    .prepare(
      `
      SELECT * FROM time_entries
      WHERE user_id = ? AND (started_at >= ? OR (ended_at IS NOT NULL AND ended_at >= ?))
      ORDER BY started_at DESC
    `
    )
    .all(userId, startOfToday, startOfToday) as unknown as TimeEntryRecord[]
}

// -------------------------------------------------------------
// Activity Segments Methods (Requirement D & C)
// -------------------------------------------------------------

/**
 * Inserts a new contiguous activity segment.
 */
export function insertActivitySegment(segment: ActivitySegment): void {
  const database = getDb()
  const userId = segment.user_id !== undefined ? segment.user_id : getCurrentUserId()
  database
    .prepare(
      `
      INSERT INTO activity_segments (id, entry_id, user_id, app_name, window_title, started_at, ended_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `
    )
    .run(
      segment.id,
      segment.entry_id,
      userId,
      segment.app_name,
      segment.window_title,
      segment.started_at,
      segment.ended_at
    )
}

/**
 * Merges consecutive identical samples into the active segment by extending its ended_at.
 */
export function extendActivitySegment(segmentId: string, endedAt: number): void {
  const database = getDb()
  database
    .prepare('UPDATE activity_segments SET ended_at = ? WHERE id = ?')
    .run(endedAt, segmentId)
}

/**
 * Retrieves all activity segments recorded today, newest first.
 */
export function getTodaySegments(userIdOverride?: string | null): ActivitySegment[] {
  const userId = userIdOverride !== undefined ? userIdOverride : getCurrentUserId()
  if (!userId) return []
  const database = getDb()
  const startOfToday = getStartOfToday()

  return database
    .prepare(
      `
      SELECT * FROM activity_segments
      WHERE user_id = ? AND started_at >= ?
      ORDER BY started_at DESC
    `
    )
    .all(userId, startOfToday) as unknown as ActivitySegment[]
}

// -------------------------------------------------------------
// Backward compatibility functions for existing components & tests
// -------------------------------------------------------------

export function startEntry(projectId?: string | null): TimeEntryRecord {
  const database = getDb()
  const now = Date.now()
  const id = randomUUID()
  const cleanProjectId = projectId && projectId.trim() !== '' ? projectId : null

  return withTransaction(database, () => {
    stopAllActiveEntries(now)
    const record: TimeEntryRecord = {
      id,
      project_id: cleanProjectId,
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
      sync_attempts: 0,
      last_error: null,
      created_at: now,
      updated_at: now
    }
    saveTimeEntry(record)
    return record
  })
}

export function stopEntry(
  entryId?: string,
  endedAt?: number,
  idleSeconds: number = 0
): TimeEntryRecord | null {
  const now = endedAt ?? Date.now()

  const targetId = entryId ?? getActiveOrPausedEntry()?.id
  if (!targetId) return null

  const existing = getEntryById(targetId)
  if (!existing) return null

  const activeElapsed =
    existing.status === 'running'
      ? Math.max(0, now - existing.started_at)
      : 0
  const totalDuration = Math.max(0, existing.accumulated_ms + activeElapsed - idleSeconds * 1000)

  const updated: TimeEntryRecord = {
    ...existing,
    ended_at: now,
    duration_ms: totalDuration,
    status: 'stopped',
    sync_status: 'pending',
    updated_at: Date.now()
  }

  saveTimeEntry(updated)
  return updated
}

export function reopenEntry(entryId: string): TimeEntryRecord | null {
  const existing = getEntryById(entryId)
  if (!existing) return null

  const now = Date.now()
  const updated: TimeEntryRecord = {
    ...existing,
    ended_at: null,
    status: 'running',
    started_at: now,
    pause_reason: null,
    paused_at: null,
    last_heartbeat_at: now,
    sync_status: 'pending',
    updated_at: now
  }
  saveTimeEntry(updated)
  return updated
}

export function getRunningEntry(): TimeEntryRecord | null {
  return getActiveOrPausedEntry()
}

export function logActivity(
  rawAppName: string,
  rawTitle: string,
  startedAt: number,
  durationMs: number = 0,
  timeEntryId: string | null = null,
  userIdOverride?: string | null
): void {
  const database = getDb()
  const userId = userIdOverride !== undefined ? userIdOverride : getCurrentUserId()
  const cleanAppName = normalizeAppName(rawAppName)
  const cleanTitle = sanitizeString(rawTitle)
  const category: 'app' | 'system' = isSystemActivity(cleanAppName, cleanTitle)
    ? 'system'
    : 'app'

  if (cleanTitle.toLowerCase() === 'locked' || cleanAppName.toLowerCase() === 'lockapp') {
    return
  }

  database
    .prepare(
      `
      INSERT INTO activity_logs (app_name, title, started_at, ended_at, duration_ms, category, time_entry_id, user_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `
    )
    .run(
      cleanAppName,
      cleanTitle,
      startedAt,
      startedAt + durationMs,
      durationMs,
      category,
      timeEntryId,
      userId
    )
}

export function getTodayActivity(userIdOverride?: string | null): ActivityLog[] {
  const userId = userIdOverride !== undefined ? userIdOverride : getCurrentUserId()
  if (!userId) return []
  const database = getDb()
  const startOfToday = getStartOfToday()
  return database
    .prepare(
      `
      SELECT id, app_name, title, started_at, ended_at, duration_ms, category, time_entry_id, user_id
      FROM activity_logs
      WHERE user_id = ? AND started_at >= ?
      ORDER BY started_at DESC
    `
    )
    .all(userId, startOfToday) as unknown as ActivityLog[]
}

export function closeOpenActivitiesOnStartup(): void {
  const database = getDb()
  const lastPollAtStr = getSetting('last_poll_at', '')
  const lastPollAt = lastPollAtStr ? parseInt(lastPollAtStr, 10) : 0

  const openRows = database
    .prepare('SELECT id, started_at FROM activity_logs WHERE ended_at IS NULL')
    .all() as { id: number; started_at: number }[]

  if (openRows.length > 0) {
    for (const row of openRows) {
      const closedAt = lastPollAt > row.started_at ? lastPollAt : row.started_at
      const durationMs = Math.max(0, closedAt - row.started_at)
      database
        .prepare('UPDATE activity_logs SET ended_at = ?, duration_ms = ? WHERE id = ?')
        .run(closedAt, durationMs, row.id)
    }
  }
}

// -------------------------------------------------------------
// Input Buckets Methods (Phase 6.5)
// -------------------------------------------------------------

/**
 * Inserts a 1-minute aggregate input bucket linked to a time entry.
 */
export function insertInputBucket(bucket: InputBucketRecord): void {
  const database = getDb()
  const syncStatus = bucket.sync_status ?? 'pending'
  const userId = bucket.user_id !== undefined ? bucket.user_id : getCurrentUserId()
  database
    .prepare(
      `
      INSERT INTO input_buckets (
        id, entry_id, user_id, bucket_start, key_count, click_count, mouse_active_seconds, sync_status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `
    )
    .run(
      bucket.id,
      bucket.entry_id,
      userId,
      bucket.bucket_start,
      bucket.key_count,
      bucket.click_count,
      bucket.mouse_active_seconds,
      syncStatus
    )
}

/**
 * Returns aggregated input totals for today (local-time start of day).
 */
export function getTodayInputTotals(userIdOverride?: string | null): InputTotals {
  const userId = userIdOverride !== undefined ? userIdOverride : getCurrentUserId()
  if (!userId) {
    return { keys: 0, clicks: 0, mouseActiveSeconds: 0 }
  }
  const database = getDb()
  const startOfToday = getStartOfToday()
  const row = database
    .prepare(
      `
      SELECT
        COALESCE(SUM(key_count), 0) as keys,
        COALESCE(SUM(click_count), 0) as clicks,
        COALESCE(SUM(mouse_active_seconds), 0) as mouseActiveSeconds
      FROM input_buckets
      WHERE user_id = ? AND bucket_start >= ?
    `
    )
    .get(userId, startOfToday) as {
    keys: number
    clicks: number
    mouseActiveSeconds: number
  }

  return {
    keys: row?.keys ?? 0,
    clicks: row?.clicks ?? 0,
    mouseActiveSeconds: row?.mouseActiveSeconds ?? 0
  }
}

export const MAX_BUCKET_SYNC_ATTEMPTS = 5

/**
 * Returns pending (or retryable failed) input buckets for the current user's time entries.
 * Only buckets for open or closed entries belonging to the current user are returned.
 */
export function getPendingInputBuckets(
  limit: number = 500,
  userIdOverride?: string | null
): InputBucketRecord[] {
  const database = getDb()
  const currentUserId = userIdOverride !== undefined ? userIdOverride : getCurrentUserId()
  if (!currentUserId) {
    return []
  }
  return database
    .prepare(
      `
      SELECT b.id, b.entry_id, b.user_id, b.bucket_start, b.key_count, b.click_count,
             b.mouse_active_seconds, b.sync_status, b.sync_attempts, b.last_error
      FROM input_buckets b
      INNER JOIN time_entries t ON t.id = b.entry_id
      WHERE t.user_id = ?
        AND (b.user_id IS NULL OR b.user_id = ?)
        AND (b.sync_status = 'pending' OR (b.sync_status = 'failed' AND b.sync_attempts < ?))
      ORDER BY b.bucket_start ASC
      LIMIT ?
    `
    )
    .all(currentUserId, currentUserId, MAX_BUCKET_SYNC_ATTEMPTS, limit) as unknown as InputBucketRecord[]
}

/**
 * Marks input buckets as successfully synced (scoped to userId if provided).
 */
export function markInputBucketsSynced(ids: string[], userIdOverride?: string | null): void {
  if (ids.length === 0) return
  const database = getDb()
  const placeholders = ids.map(() => '?').join(',')
  if (userIdOverride) {
    database
      .prepare(
        `
        UPDATE input_buckets
        SET sync_status = 'synced', last_error = NULL
        WHERE id IN (${placeholders})
          AND (user_id = ? OR entry_id IN (SELECT id FROM time_entries WHERE user_id = ?))
      `
      )
      .run(...ids, userIdOverride, userIdOverride)
    return
  }
  database
    .prepare(
      `
      UPDATE input_buckets
      SET sync_status = 'synced', last_error = NULL
      WHERE id IN (${placeholders})
    `
    )
    .run(...ids)
}

/**
 * Marks rejected input buckets as failed, recording the reason and incrementing sync_attempts.
 */
export function markInputBucketsFailed(failures: Array<{ id: string; error: string }>): void {
  if (failures.length === 0) return
  const database = getDb()
  const stmt = database.prepare(
    `
    UPDATE input_buckets
    SET sync_status = 'failed',
        sync_attempts = sync_attempts + 1,
        last_error = ?
    WHERE id = ?
  `
  )
  withTransaction(database, () => {
    for (const item of failures) {
      stmt.run(item.error, item.id)
    }
  })
}

// -------------------------------------------------------------
// Server Project Cache & Legacy Claim Methods (Desktop Login)
// -------------------------------------------------------------

export interface ServerProjectWire {
  id: string
  name: string
  is_personal: boolean
  archived: boolean
  my_role: string | null
  updated_at: string
}

/**
 * Upserts server projects for the signed-in user.
 * Marks any previously cached server projects absent from the response as active=0 (never deletes).
 */
export function upsertServerProjects(userId: string, projects: ServerProjectWire[]): void {
  const database = getDb()
  withTransaction(database, () => {
    if (projects.length === 0) {
      database
        .prepare("UPDATE projects SET active = 0 WHERE source = 'server' AND user_id = ?")
        .run(userId)
    } else {
      const placeholders = projects.map(() => '?').join(',')
      database
        .prepare(
          `UPDATE projects SET active = 0 WHERE source = 'server' AND user_id = ? AND id NOT IN (${placeholders})`
        )
        .run(userId, ...projects.map((p) => p.id))
    }

    const stmt = database.prepare(`
      INSERT INTO projects (id, name, user_id, source, is_personal, archived, my_role, active, server_updated_at)
      VALUES (?, ?, ?, 'server', ?, ?, ?, 1, ?)
      ON CONFLICT(id) DO UPDATE SET
        name = excluded.name,
        user_id = excluded.user_id,
        source = 'server',
        is_personal = excluded.is_personal,
        archived = excluded.archived,
        my_role = excluded.my_role,
        active = 1,
        server_updated_at = excluded.server_updated_at
    `)

    for (const p of projects) {
      stmt.run(
        p.id,
        p.name,
        userId,
        p.is_personal ? 1 : 0,
        p.archived ? 1 : 0,
        p.my_role,
        p.updated_at
      )
    }
  })
}

/**
 * Returns selectable projects for the UI: active, non-archived server projects, Personal first then by name.
 */
export function getSelectableProjects(userIdOverride?: string | null): Project[] {
  const userId = userIdOverride !== undefined ? userIdOverride : getCurrentUserId()
  if (!userId) return []
  const database = getDb()
  return database
    .prepare(
      `
      SELECT id, name, user_id, source, is_personal, archived, my_role, active, server_updated_at
      FROM projects
      WHERE user_id = ? AND source = 'server' AND active = 1 AND archived = 0
      ORDER BY is_personal DESC, name COLLATE NOCASE ASC
    `
    )
    .all(userId) as unknown as Project[]
}

/**
 * Resolves a project's display name from any row (including local/archived/inactive) for history views.
 */
export function getProjectName(id: string | null | undefined): string | null {
  if (!id) return null
  const database = getDb()
  const row = database.prepare('SELECT name FROM projects WHERE id = ?').get(id) as
    | { name: string }
    | undefined
  return row ? row.name : null
}

/**
 * Deactivates all cached server projects (used on logout or user switch).
 */
export function clearServerProjectCache(): void {
  const database = getDb()
  database.prepare("UPDATE projects SET active = 0 WHERE source = 'server'").run()
}

/**
 * First-login claim rule:
 * Claims NULL-owner entries once (setting legacy_claimed=1) and remaps stopped+pending+local-project
 * entries to the user's Personal project.
 */
export function claimLegacyEntriesForUser(userId: string): void {
  const database = getDb()
  if (getSetting('legacy_claimed', '') === '1') {
    return
  }

  const now = Date.now()
  const personalProjectId = `personal_${userId}`

  withTransaction(database, () => {
    database.prepare('UPDATE time_entries SET user_id = ? WHERE user_id IS NULL').run(userId)

    database
      .prepare(
        `
        UPDATE time_entries
        SET project_id = ?, updated_at = ?
        WHERE user_id = ?
          AND status = 'stopped'
          AND sync_status = 'pending'
          AND project_id IN (SELECT id FROM projects WHERE source = 'local')
      `
      )
      .run(personalProjectId, now, userId)

    database
      .prepare("INSERT INTO settings (key, value) VALUES ('legacy_claimed', '1') ON CONFLICT(key) DO UPDATE SET value = '1'")
      .run()
  })
}

// -------------------------------------------------------------
// Offline Screenshots Queue Methods
// -------------------------------------------------------------

export function insertOfflineScreenshot(record: OfflineScreenshotRecord): void {
  const database = getDb()
  database
    .prepare(
      `INSERT OR REPLACE INTO offline_screenshots (
        id, user_id, entry_id, captured_at, width, height,
        byte_size, file_path, created_at, attempts, next_attempt_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      record.id,
      record.user_id,
      record.entry_id,
      record.captured_at,
      record.width,
      record.height,
      record.byte_size,
      record.file_path,
      record.created_at,
      record.attempts,
      record.next_attempt_at
    )
}

export function listOfflineScreenshotsForUser(userId: string): OfflineScreenshotRecord[] {
  const database = getDb()
  return database
    .prepare('SELECT * FROM offline_screenshots WHERE user_id = ? ORDER BY created_at ASC')
    .all(userId) as unknown as OfflineScreenshotRecord[]
}

export function listAllOfflineScreenshots(): OfflineScreenshotRecord[] {
  const database = getDb()
  return database
    .prepare('SELECT * FROM offline_screenshots ORDER BY created_at ASC')
    .all() as unknown as OfflineScreenshotRecord[]
}

export function updateOfflineScreenshotAttempt(
  id: string,
  attempts: number,
  nextAttemptAt: number
): void {
  const database = getDb()
  database
    .prepare('UPDATE offline_screenshots SET attempts = ?, next_attempt_at = ? WHERE id = ?')
    .run(attempts, nextAttemptAt, id)
}

export function deleteOfflineScreenshotById(id: string): void {
  const database = getDb()
  database.prepare('DELETE FROM offline_screenshots WHERE id = ?').run(id)
}

export function deleteAllOfflineScreenshots(): OfflineScreenshotRecord[] {
  const database = getDb()
  const rows = listAllOfflineScreenshots()
  database.prepare('DELETE FROM offline_screenshots').run()
  return rows
}

// -------------------------------------------------------------
// Tasks Cache & Entry Tagging Methods
// -------------------------------------------------------------

export function setEntryTaskId(entryId: string, taskId: string | null): void {
  const database = getDb()
  database.prepare('UPDATE time_entries SET task_id = ? WHERE id = ?').run(taskId, entryId)
}

export function getCachedTasksForUser(assigneeId: string): TaskCacheRecord[] {
  const database = getDb()
  return database
    .prepare(
      `SELECT id, project_id, project_name, assignee_id, title, description,
              estimated_seconds, status, actual_seconds, completed_at, updated_at
       FROM tasks
       WHERE assignee_id = ?
       ORDER BY
         CASE status WHEN 'in_progress' THEN 0 WHEN 'pending' THEN 1 ELSE 2 END,
         updated_at DESC`
    )
    .all(assigneeId) as unknown as TaskCacheRecord[]
}

export function replaceCachedTasksForUser(assigneeId: string, tasks: TaskCacheRecord[]): void {
  const database = getDb()
  withTransaction(database, () => {
    database.prepare('DELETE FROM tasks WHERE assignee_id = ?').run(assigneeId)
    const insertStmt = database.prepare(`
      INSERT INTO tasks (
        id, project_id, project_name, assignee_id, title, description,
        estimated_seconds, status, actual_seconds, completed_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    for (const t of tasks) {
      insertStmt.run(
        t.id,
        t.project_id,
        t.project_name ?? '',
        t.assignee_id,
        t.title,
        t.description ?? '',
        t.estimated_seconds ?? 0,
        t.status,
        t.actual_seconds ?? 0,
        t.completed_at ?? null,
        t.updated_at
      )
    }
  })
}

export function updateCachedTaskStatus(
  taskId: string,
  status: TaskStatus,
  completedAt: string | null
): void {
  const database = getDb()
  database
    .prepare('UPDATE tasks SET status = ?, completed_at = ?, updated_at = ? WHERE id = ?')
    .run(status, completedAt, new Date().toISOString(), taskId)
}

export function clearCachedTasks(): void {
  const database = getDb()
  database.prepare('DELETE FROM tasks').run()
}

export function getUnsyncedTaskSecondsMap(userId: string): Map<string, number> {
  const database = getDb()
  const rows = database
    .prepare(
      `SELECT task_id, status, started_at, duration_ms, accumulated_ms
       FROM time_entries
       WHERE task_id IS NOT NULL AND user_id = ? AND sync_status != 'synced'`
    )
    .all(userId) as Array<{
    task_id: string
    status: string
    started_at: number
    duration_ms: number
    accumulated_ms: number
  }>

  const now = Date.now()
  const msByTask = new Map<string, number>()
  for (const row of rows) {
    const entryMs =
      row.status === 'running'
        ? (row.accumulated_ms || 0) + Math.max(0, now - row.started_at)
        : Math.max(row.duration_ms || 0, row.accumulated_ms || 0)
    msByTask.set(row.task_id, (msByTask.get(row.task_id) ?? 0) + entryMs)
  }

  const secondsByTask = new Map<string, number>()
  for (const [taskId, ms] of msByTask.entries()) {
    secondsByTask.set(taskId, Math.floor(ms / 1000))
  }
  return secondsByTask
}

// -------------------------------------------------------------
// Task Sessions Methods
// -------------------------------------------------------------

export function insertTaskSession(session: TaskSessionRecord): void {
  const database = getDb()
  database
    .prepare(
      `INSERT INTO task_sessions (
        id, task_id, user_id, time_entry_id, started_at, ended_at, active_seconds, sync_status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      session.id,
      session.task_id,
      session.user_id,
      session.time_entry_id,
      session.started_at,
      session.ended_at,
      session.active_seconds,
      session.sync_status
    )
}

export function getOpenTaskSession(userId: string): TaskSessionRecord | null {
  const database = getDb()
  const row = database
    .prepare(
      `SELECT id, task_id, user_id, time_entry_id, started_at, ended_at, active_seconds, sync_status
       FROM task_sessions
       WHERE user_id = ? AND ended_at IS NULL
       ORDER BY started_at DESC
       LIMIT 1`
    )
    .get(userId) as unknown as TaskSessionRecord | undefined
  return row ?? null
}

export function listAllOpenTaskSessions(): TaskSessionRecord[] {
  const database = getDb()
  return database
    .prepare(
      `SELECT id, task_id, user_id, time_entry_id, started_at, ended_at, active_seconds, sync_status
       FROM task_sessions
       WHERE ended_at IS NULL
       ORDER BY started_at ASC`
    )
    .all() as unknown as TaskSessionRecord[]
}

export function closeTaskSession(id: string, endedAt: number, activeSeconds: number): void {
  const database = getDb()
  database
    .prepare(
      `UPDATE task_sessions
       SET ended_at = ?, active_seconds = ?, sync_status = 'pending'
       WHERE id = ? AND ended_at IS NULL`
    )
    .run(endedAt, Math.max(0, Math.floor(activeSeconds)), id)
}

export function getPendingTaskSessionsForSync(
  limit: number = 500,
  userIdOverride?: string | null
): TaskSessionRecord[] {
  const database = getDb()
  const currentUserId = userIdOverride !== undefined ? userIdOverride : getCurrentUserId()
  if (!currentUserId) {
    return []
  }
  return database
    .prepare(
      `SELECT id, task_id, user_id, time_entry_id, started_at, ended_at, active_seconds, sync_status
       FROM task_sessions
       WHERE user_id = ? AND ended_at IS NOT NULL AND sync_status = 'pending'
       ORDER BY started_at ASC
       LIMIT ?`
    )
    .all(currentUserId, limit) as unknown as TaskSessionRecord[]
}

export function markTaskSessionsSynced(ids: string[]): void {
  if (ids.length === 0) return
  const database = getDb()
  withTransaction(database, () => {
    const stmt = database.prepare(`UPDATE task_sessions SET sync_status = 'synced' WHERE id = ?`)
    for (const id of ids) {
      stmt.run(id)
    }
  })
}

export function markTaskSessionsRejected(ids: string[]): void {
  if (ids.length === 0) return
  const database = getDb()
  withTransaction(database, () => {
    const stmt = database.prepare(`UPDATE task_sessions SET sync_status = 'rejected' WHERE id = ?`)
    for (const id of ids) {
      stmt.run(id)
    }
  })
}

export function getPendingTaskSessionSecondsMap(userId: string): Map<string, number> {
  const database = getDb()
  const rows = database
    .prepare(
      `SELECT task_id, started_at, ended_at, active_seconds
       FROM task_sessions
       WHERE user_id = ? AND sync_status = 'pending'`
    )
    .all(userId) as Array<{
    task_id: string
    started_at: number
    ended_at: number | null
    active_seconds: number
  }>

  const now = Date.now()
  const secondsByTask = new Map<string, number>()
  for (const row of rows) {
    const sec =
      row.ended_at === null
        ? Math.max(0, Math.floor((now - row.started_at) / 1000))
        : Math.max(0, row.active_seconds || 0)
    secondsByTask.set(row.task_id, (secondsByTask.get(row.task_id) ?? 0) + sec)
  }
  return secondsByTask
}
