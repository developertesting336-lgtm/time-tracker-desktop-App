// src/main/db.ts
// Manages the local SQLite database for projects, time entries, activity logs, and settings.

import { app } from 'electron'
import path from 'path'
import fs from 'fs'
import Database from 'better-sqlite3'
import { randomUUID } from 'crypto'
import { sanitizeString, normalizeAppName, isSystemActivity } from '../shared/activityUtils'

export interface Project {
  id: string
  name: string
}

export interface TimeEntry {
  id: string
  project_id: string | null
  started_at: number
  ended_at: number | null
  idle_seconds: number
  last_seen_at: number | null
  synced: number
  updated_at: number | null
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
}

export interface UserSettings {
  idleThresholdSeconds: number
}

// Global database instance
let db: Database.Database | null = null

/**
 * Initializes and returns the SQLite database instance.
 * Ensures the database file is placed in app.getPath('userData').
 */
export function getDb(): Database.Database {
  if (db) {
    return db
  }

  const userDataPath = app.getPath('userData')
  if (!fs.existsSync(userDataPath)) {
    fs.mkdirSync(userDataPath, { recursive: true })
  }

  const dbPath = path.join(userDataPath, 'time-tracker.db')
  console.log('[Database] Opening SQLite database at:', dbPath)

  db = new Database(dbPath)

  // Enable WAL (Write-Ahead Logging) mode for performance and concurrent safety
  db.pragma('journal_mode = WAL')

  initSchema()
  migrateSchema()
  seedDefaultProjects()

  return db
}

/**
 * Creates the required database tables if they do not exist yet.
 */
function initSchema(): void {
  if (!db) return

  // 1. Projects table
  db.prepare(`
    CREATE TABLE IF NOT EXISTS projects (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL
    )
  `).run()

  // 2. Time entries table
  db.prepare(`
    CREATE TABLE IF NOT EXISTS time_entries (
      id TEXT PRIMARY KEY,
      project_id TEXT,
      started_at INTEGER NOT NULL,
      ended_at INTEGER,
      idle_seconds INTEGER DEFAULT 0,
      last_seen_at INTEGER,
      synced INTEGER DEFAULT 0,
      updated_at INTEGER
    )
  `).run()

  // 3. Activity logs table
  db.prepare(`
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

  // 4. Settings table
  db.prepare(`
    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    )
  `).run()
}

/**
 * Performs non-destructive schema migrations for existing databases.
 */
function migrateSchema(): void {
  if (!db) return

  // Check columns of time_entries
  const timeEntriesCols = (
    db.prepare('PRAGMA table_info(time_entries)').all() as { name: string }[]
  ).map((c) => c.name)

  if (!timeEntriesCols.includes('idle_seconds')) {
    db.prepare('ALTER TABLE time_entries ADD COLUMN idle_seconds INTEGER DEFAULT 0').run()
  }
  if (!timeEntriesCols.includes('last_seen_at')) {
    db.prepare('ALTER TABLE time_entries ADD COLUMN last_seen_at INTEGER').run()
  }
  if (!timeEntriesCols.includes('updated_at')) {
    db.prepare('ALTER TABLE time_entries ADD COLUMN updated_at INTEGER').run()
  }

  // Check columns of activity_logs
  const activityCols = (
    db.prepare('PRAGMA table_info(activity_logs)').all() as { name: string }[]
  ).map((c) => c.name)

  if (!activityCols.includes('ended_at')) {
    db.prepare('ALTER TABLE activity_logs ADD COLUMN ended_at INTEGER').run()
  }
  if (!activityCols.includes('duration_ms')) {
    db.prepare('ALTER TABLE activity_logs ADD COLUMN duration_ms INTEGER DEFAULT 0').run()
  }
  if (!activityCols.includes('category')) {
    db.prepare("ALTER TABLE activity_logs ADD COLUMN category TEXT DEFAULT 'app'").run()
  }

  // One-time migration for existing activity rows:
  // Strip U+200B-U+200D and U+FEFF, apply app-name mapping, set category,
  // and delete old activity rows from before this fix (backing up the DB file first).
  const migrationRow = db
    .prepare("SELECT value FROM settings WHERE key = 'migration_activity_cleanup_v3'")
    .get() as { value: string } | undefined

  if (!migrationRow || migrationRow.value !== 'true') {
    try {
      const userDataPath = app.getPath('userData')
      const dbPath = path.join(userDataPath, 'time-tracker.db')
      const backupPath = path.join(userDataPath, `time-tracker.backup-${Date.now()}.db`)

      if (fs.existsSync(dbPath)) {
        try {
          db.prepare('VACUUM INTO ?').run(backupPath)
          console.log(`[Database Migration] Database backed up to: ${backupPath}`)
        } catch {
          fs.copyFileSync(dbPath, backupPath)
          console.log(`[Database Migration] Direct file backup created at: ${backupPath}`)
        }
      }

      // Delete old activity rows with inaccurate durations
      db.prepare('DELETE FROM activity_logs').run()
      console.log('[Database Migration] Deleted legacy activity rows from before duration fix.')

      db.prepare(
        "INSERT INTO settings (key, value) VALUES ('migration_activity_cleanup_v3', 'true') ON CONFLICT(key) DO UPDATE SET value = 'true'"
      ).run()
    } catch (err) {
      console.error('[Database Migration] Error during activity rows migration:', err)
    }
  }
}

/**
 * Seeds default projects on first run if the table is empty.
 */
function seedDefaultProjects(): void {
  if (!db) return

  const row = db.prepare('SELECT COUNT(*) as count FROM projects').get() as { count: number }
  if (row.count === 0) {
    const defaultProjects = [
      { id: randomUUID(), name: 'General' },
      { id: randomUUID(), name: 'Project A' },
      { id: randomUUID(), name: 'Project B' },
      { id: randomUUID(), name: 'Client Work' }
    ]

    const insert = db.prepare('INSERT INTO projects (id, name) VALUES (?, ?)')
    const insertMany = db.transaction((projects) => {
      for (const p of projects) {
        insert.run(p.id, p.name)
      }
    })

    insertMany(defaultProjects)
    console.log('[Database] Seeded initial default projects.')
  }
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

/**
 * Returns the configured idle threshold in seconds.
 * Defaults to 300 (5 minutes). Clamped between 30 and 3600.
 */
export function getIdleThreshold(): number {
  const val = parseInt(getSetting('idle_threshold_seconds', '300'), 10)
  if (isNaN(val) || val < 30) return 30
  if (val > 3600) return 3600
  return val
}

export function setIdleThreshold(seconds: number): number {
  const clamped = Math.min(3600, Math.max(30, seconds))
  setSetting('idle_threshold_seconds', String(clamped))
  return clamped
}

export function getUserSettings(): UserSettings {
  return {
    idleThresholdSeconds: getIdleThreshold()
  }
}

// -------------------------------------------------------------
// Projects Methods
// -------------------------------------------------------------

export function getProjects(): Project[] {
  const database = getDb()
  return database.prepare('SELECT id, name FROM projects ORDER BY name ASC').all() as Project[]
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
 * Starts a new time entry. Enforces single running entry rule inside an atomic transaction.
 */
export function startEntry(projectId?: string | null): TimeEntry {
  const database = getDb()

  const runAtomicStart = database.transaction(() => {
    // 1. Atomically stop any currently running timer
    stopEntry()

    const id = randomUUID()
    const now = Date.now()
    const cleanProjectId = projectId && projectId.trim() !== '' ? projectId : null

    database
      .prepare(
        `
        INSERT INTO time_entries (id, project_id, started_at, ended_at, idle_seconds, last_seen_at, synced, updated_at)
        VALUES (?, ?, ?, NULL, 0, ?, 0, ?)
      `
      )
      .run(id, cleanProjectId, now, now, now)

    return {
      id,
      project_id: cleanProjectId,
      started_at: now,
      ended_at: null,
      idle_seconds: 0,
      last_seen_at: now,
      synced: 0,
      updated_at: now
    }
  })

  return runAtomicStart()
}

/**
 * Updates the last_seen_at heartbeat timestamp for a running entry.
 */
export function updateHeartbeat(entryId: string, timestamp?: number): void {
  const database = getDb()
  const now = timestamp ?? Date.now()
  database
    .prepare(
      `
      UPDATE time_entries
      SET last_seen_at = ?, updated_at = ?
      WHERE id = ? AND ended_at IS NULL
    `
    )
    .run(now, now, entryId)
}

/**
 * Stops an active time entry.
 * If endedAt is not provided, defaults to Date.now().
 */
export function stopEntry(
  entryId?: string,
  endedAt?: number,
  idleSeconds: number = 0
): TimeEntry | null {
  const database = getDb()
  const stopTimestamp = endedAt ?? Date.now()
  const now = Date.now()

  if (entryId) {
    database
      .prepare(
        `
        UPDATE time_entries
        SET ended_at = ?, idle_seconds = COALESCE(idle_seconds, 0) + ?, updated_at = ?
        WHERE id = ? AND ended_at IS NULL
      `
      )
      .run(stopTimestamp, idleSeconds, now, entryId)

    return database
      .prepare('SELECT * FROM time_entries WHERE id = ?')
      .get(entryId) as TimeEntry | null
  }

  // Find currently running entry
  const running = getRunningEntry()
  if (!running) {
    return null
  }

  database
    .prepare(
      `
      UPDATE time_entries
      SET ended_at = ?, idle_seconds = COALESCE(idle_seconds, 0) + ?, updated_at = ?
      WHERE id = ?
    `
    )
    .run(stopTimestamp, idleSeconds, now, running.id)

  return {
    ...running,
    ended_at: stopTimestamp,
    idle_seconds: (running.idle_seconds ?? 0) + idleSeconds,
    updated_at: now
  }
}

/**
 * Re-opens a stopped entry if the user chooses to "Keep idle time" upon returning from inactivity.
 * Resets idle_seconds to 0 so the idle interval is treated as billable worked time.
 */
export function reopenEntry(entryId: string): TimeEntry | null {
  const database = getDb()
  const now = Date.now()

  database
    .prepare(
      `
      UPDATE time_entries
      SET ended_at = NULL, idle_seconds = 0, last_seen_at = ?, updated_at = ?
      WHERE id = ?
    `
    )
    .run(now, now, entryId)

  return getEntryById(entryId)
}

/**
 * Retrieves a single time entry by ID.
 */
export function getEntryById(entryId: string): TimeEntry | null {
  const database = getDb()
  const row = database.prepare('SELECT * FROM time_entries WHERE id = ?').get(entryId)
  return (row as TimeEntry) ?? null
}

/**
 * Retrieves the currently running time entry (ended_at IS NULL).
 */
export function getRunningEntry(): TimeEntry | null {
  const database = getDb()
  const row = database
    .prepare(
      `
      SELECT id, project_id, started_at, ended_at, idle_seconds, last_seen_at, synced, updated_at
      FROM time_entries
      WHERE ended_at IS NULL
      LIMIT 1
    `
    )
    .get()

  return (row as TimeEntry) ?? null
}

/**
 * Retrieves all time entries started or active today, newest first.
 */
export function getTodayEntries(): TimeEntry[] {
  const database = getDb()
  const startOfToday = getStartOfToday()

  return database
    .prepare(
      `
      SELECT id, project_id, started_at, ended_at, idle_seconds, last_seen_at, synced, updated_at
      FROM time_entries
      WHERE started_at >= ? OR (ended_at IS NOT NULL AND ended_at >= ?)
      ORDER BY started_at DESC
    `
    )
    .all(startOfToday, startOfToday) as TimeEntry[]
}

// -------------------------------------------------------------
// Activity Log Methods
// -------------------------------------------------------------

/**
 * Records an activity log event. Sanitizes titles and categorizes shell noise.
 */
export function logActivity(
  rawAppName: string,
  rawTitle: string,
  startedAt: number,
  durationMs: number = 0,
  timeEntryId: string | null = null
): void {
  const database = getDb()

  const cleanAppName = normalizeAppName(rawAppName)
  const cleanTitle = sanitizeString(rawTitle)
  const category: 'app' | 'system' = isSystemActivity(cleanAppName, cleanTitle)
    ? 'system'
    : 'app'

  // Problem 4: When the screen is locked or PC suspended, don't log activity at all.
  if (cleanTitle.toLowerCase() === 'locked' || cleanAppName.toLowerCase() === 'lockapp') {
    return
  }

  // Problem 1: The 2s rule means windows focused for less than 2s are not saved at all.
  if (durationMs > 0 && durationMs < 2000) {
    return
  }

  // Check if an entry with this startedAt and appName already exists; if so, update duration
  const existing = database
    .prepare('SELECT id, duration_ms FROM activity_logs WHERE started_at = ? AND app_name = ?')
    .get(startedAt, cleanAppName) as { id: number; duration_ms: number } | undefined

  if (existing) {
    database
      .prepare(
        `
        UPDATE activity_logs
        SET duration_ms = ?, ended_at = ?, title = ?, category = ?
        WHERE id = ?
      `
      )
      .run(
        Math.max(existing.duration_ms, durationMs),
        startedAt + durationMs,
        cleanTitle,
        category,
        existing.id
      )
    return
  }

  database
    .prepare(
      `
      INSERT INTO activity_logs (app_name, title, started_at, ended_at, duration_ms, category, time_entry_id)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `
    )
    .run(
      cleanAppName,
      cleanTitle,
      startedAt,
      startedAt + durationMs,
      durationMs,
      category,
      timeEntryId
    )
}

/**
 * Retrieves all activity log events recorded today, newest first.
 */
export function getTodayActivity(): ActivityLog[] {
  const database = getDb()
  const startOfToday = getStartOfToday()

  return database
    .prepare(
      `
      SELECT id, app_name, title, started_at, ended_at, duration_ms, category, time_entry_id
      FROM activity_logs
      WHERE started_at >= ?
      ORDER BY started_at DESC
    `
    )
    .all(startOfToday) as ActivityLog[]
}
