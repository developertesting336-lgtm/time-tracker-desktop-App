// src/main/db.ts
// Manages the local SQLite database for projects, time entries, and activity logs.

import { app } from 'electron'
import path from 'path'
import fs from 'fs'
import Database from 'better-sqlite3'
import { randomUUID } from 'crypto'

export interface Project {
  id: string
  name: string
}

export interface TimeEntry {
  id: string
  project_id: string | null
  started_at: number
  ended_at: number | null
  synced: number
}

export interface ActivityLog {
  id: number
  app_name: string
  title: string
  started_at: number
  time_entry_id: string | null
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

  // Enable WAL (Write-Ahead Logging) mode for faster concurrent writes
  db.pragma('journal_mode = WAL')

  initSchema()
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
      synced INTEGER DEFAULT 0
    )
  `).run()

  // 3. Activity logs table
  db.prepare(`
    CREATE TABLE IF NOT EXISTS activity_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      app_name TEXT,
      title TEXT,
      started_at INTEGER NOT NULL,
      time_entry_id TEXT
    )
  `).run()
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

/**
 * Calculates midnight (00:00:00.000) of today in local time as a Unix epoch millisecond timestamp.
 */
function getStartOfToday(): number {
  const now = new Date()
  now.setHours(0, 0, 0, 0)
  return now.getTime()
}

/**
 * Retrieves all available projects.
 */
export function getProjects(): Project[] {
  const database = getDb()
  return database.prepare('SELECT id, name FROM projects ORDER BY name ASC').all() as Project[]
}

/**
 * Starts a new time entry. If an entry is currently running, stops it first.
 * Generates entry IDs with crypto.randomUUID() for later cloud sync support.
 */
export function startEntry(projectId?: string | null): TimeEntry {
  const database = getDb()

  // Stop any currently running entry first so only one timer runs at a time
  stopEntry()

  const id = randomUUID()
  const startedAt = Date.now()
  const cleanProjectId = projectId && projectId.trim() !== '' ? projectId : null

  database.prepare(`
    INSERT INTO time_entries (id, project_id, started_at, ended_at, synced)
    VALUES (?, ?, ?, NULL, 0)
  `).run(id, cleanProjectId, startedAt)

  return {
    id,
    project_id: cleanProjectId,
    started_at: startedAt,
    ended_at: null,
    synced: 0
  }
}

/**
 * Stops an active time entry.
 * If endedAt is not provided, defaults to Date.now().
 * If entryId is omitted, stops whichever entry is currently running (ended_at IS NULL).
 */
export function stopEntry(entryId?: string, endedAt?: number): TimeEntry | null {
  const database = getDb()
  const stopTimestamp = endedAt ?? Date.now()

  if (entryId) {
    database.prepare(`
      UPDATE time_entries
      SET ended_at = ?
      WHERE id = ? AND ended_at IS NULL
    `).run(stopTimestamp, entryId)

    return database.prepare('SELECT * FROM time_entries WHERE id = ?').get(entryId) as TimeEntry | null
  }

  // Find currently running entry
  const running = getRunningEntry()
  if (!running) {
    return null
  }

  database.prepare(`
    UPDATE time_entries
    SET ended_at = ?
    WHERE id = ?
  `).run(stopTimestamp, running.id)

  return {
    ...running,
    ended_at: stopTimestamp
  }
}

/**
 * Retrieves the currently running time entry (ended_at IS NULL), or null if none is running.
 */
export function getRunningEntry(): TimeEntry | null {
  const database = getDb()
  const row = database.prepare(`
    SELECT id, project_id, started_at, ended_at, synced
    FROM time_entries
    WHERE ended_at IS NULL
    LIMIT 1
  `).get()

  return (row as TimeEntry) ?? null
}

/**
 * Retrieves all time entries started or active today, newest first.
 */
export function getTodayEntries(): TimeEntry[] {
  const database = getDb()
  const startOfToday = getStartOfToday()

  return database.prepare(`
    SELECT id, project_id, started_at, ended_at, synced
    FROM time_entries
    WHERE started_at >= ? OR (ended_at IS NOT NULL AND ended_at >= ?)
    ORDER BY started_at DESC
  `).all(startOfToday, startOfToday) as TimeEntry[]
}

/**
 * Records an active window change into activity_logs, linked to the current time entry.
 */
export function logActivity(
  appName: string,
  title: string,
  startedAt: number,
  timeEntryId: string | null
): void {
  const database = getDb()
  database.prepare(`
    INSERT INTO activity_logs (app_name, title, started_at, time_entry_id)
    VALUES (?, ?, ?, ?)
  `).run(appName, title, startedAt, timeEntryId)
}

/**
 * Retrieves all activity log events recorded today, newest first.
 */
export function getTodayActivity(): ActivityLog[] {
  const database = getDb()
  const startOfToday = getStartOfToday()

  return database.prepare(`
    SELECT id, app_name, title, started_at, time_entry_id
    FROM activity_logs
    WHERE started_at >= ?
    ORDER BY started_at DESC
  `).all(startOfToday) as ActivityLog[]
}
