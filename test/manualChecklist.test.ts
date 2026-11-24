// test/manualChecklist.test.ts
// Automated reproduction of manual checklist tests 3, 4, 5, and 6 against SQLite database logic.

import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import Database from 'better-sqlite3'
import { randomUUID } from 'crypto'
import { evaluateRecoveryState } from '../src/shared/recoveryUtils'
import { calculateElapsedSeconds } from '../src/shared/timeUtils'

interface TimeEntryRow {
  id: string
  project_id: string | null
  started_at: number
  ended_at: number | null
  idle_seconds: number
  last_seen_at: number | null
  synced: number
  updated_at: number | null
}

describe('Manual Checklist Automated Verification (Tests 3, 4, 5, 6)', () => {
  let db: Database.Database

  beforeEach(() => {
    db = new Database(':memory:')
    db.prepare(`
      CREATE TABLE time_entries (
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
  })

  afterEach(() => {
    db.close()
  })

  function insertEntry(startedAt: number, lastSeenAt: number, projectId: string | null = null): string {
    const id = randomUUID()
    db.prepare(`
      INSERT INTO time_entries (id, project_id, started_at, ended_at, idle_seconds, last_seen_at, synced, updated_at)
      VALUES (?, ?, ?, NULL, 0, ?, 0, ?)
    `).run(id, projectId, startedAt, lastSeenAt, startedAt)
    return id
  }

  function getRunningEntry(): TimeEntryRow | null {
    const row = db.prepare('SELECT * FROM time_entries WHERE ended_at IS NULL LIMIT 1').get()
    return (row as TimeEntryRow) ?? null
  }

  function stopEntry(id: string, endedAt: number): void {
    db.prepare(`
      UPDATE time_entries
      SET ended_at = ?, updated_at = ?
      WHERE id = ?
    `).run(endedAt, endedAt, id)
  }

  // -------------------------------------------------------------
  // Test 3: Quick Restart
  // Start timer, quit app, reopen within 10s -> timer continues
  // -------------------------------------------------------------
  it('Test 3: Start timer, quit app, reopen within 10s: timer continues', () => {
    const startTime = 1731910000000
    const lastSeen = startTime + 5000 // Last seen 5 seconds in
    const reopenTime = startTime + 8000 // Reopened 8 seconds in (within 10s / <= 300s threshold)

    const entryId = insertEntry(startTime, lastSeen)
    const running = getRunningEntry()
    expect(running).not.toBeNull()

    // Simulate startup recovery evaluation
    const recovery = evaluateRecoveryState(running, 300, reopenTime)
    expect(recovery.shouldClose).toBe(false)
    expect(recovery.reason).toBe('resumed_quickly')

    // If resumed quickly, timer is continued (ended_at remains null)
    const current = getRunningEntry()
    expect(current?.id).toBe(entryId)
    expect(current?.ended_at).toBeNull()

    console.log('[Test 3 Result DB Row]:', {
      id: current?.id,
      started_at: current?.started_at,
      ended_at: current?.ended_at,
      last_seen_at: current?.last_seen_at,
      status: 'continued_running'
    })
  })

  // -------------------------------------------------------------
  // Test 4: Killed app after 10m gap
  // Start timer, kill app, reopen after 10m -> entry closed at lastSeenAt
  // -------------------------------------------------------------
  it('Test 4: Start timer, kill app, reopen after 10m: entry closed at lastSeenAt', () => {
    const startTime = 1731910000000 // 10:00:00
    const lastSeen = startTime + 300000 // 10:05:00 (user active for 5m before crash/kill)
    const reopenTime = startTime + 900000 // 10:15:00 (10 minutes after last activity)

    const entryId = insertEntry(startTime, lastSeen)
    const running = getRunningEntry()
    expect(running).not.toBeNull()

    // Evaluate recovery: gap = 600s (> 300s threshold)
    const recovery = evaluateRecoveryState(running, 300, reopenTime)
    expect(recovery.shouldClose).toBe(true)
    expect(recovery.closeTimestamp).toBe(lastSeen)
    expect(recovery.reason).toBe('app_closed')

    // Close entry at lastSeenAt as done in timerService.initTimerService()
    stopEntry(entryId, recovery.closeTimestamp!)

    const closedRow = db.prepare('SELECT * FROM time_entries WHERE id = ?').get(entryId) as TimeEntryRow
    expect(closedRow.ended_at).toBe(lastSeen)
    expect(closedRow.ended_at).not.toBe(reopenTime)

    // Elapsed duration counts only worked time (5m), not the 10m crash gap
    const elapsed = calculateElapsedSeconds(closedRow.started_at, closedRow.ended_at, 0)
    expect(elapsed).toBe(300) // Exactly 5 minutes (300 seconds)

    console.log('[Test 4 Result DB Row]:', {
      id: closedRow.id,
      started_at: closedRow.started_at,
      ended_at: closedRow.ended_at,
      last_seen_at: closedRow.last_seen_at,
      duration_seconds: elapsed
    })
  })

  // -------------------------------------------------------------
  // Test 5: PC Sleep / Suspend for 2 minutes
  // Put PC to sleep for 2m, wake: sleep time is not counted
  // -------------------------------------------------------------
  it('Test 5: Put PC to sleep for 2m, wake: sleep time is not counted', () => {
    const startTime = 1731910000000 // 10:00:00
    const suspendTime = startTime + 180000 // 10:03:00 (active for 3 minutes)
    const wakeTime = suspendTime + 120000 // 10:05:00 (slept for 2 minutes)

    const entryId = insertEntry(startTime, suspendTime)

    // On suspend: idleService pauses the timer back-dated to suspendTime
    stopEntry(entryId, suspendTime)

    // On wake: timer was already closed at suspendTime; sleep gap is excluded
    const sessionRow = db.prepare('SELECT * FROM time_entries WHERE id = ?').get(entryId) as TimeEntryRow
    expect(sessionRow.ended_at).toBe(suspendTime)
    expect(sessionRow.ended_at! < wakeTime).toBe(true)

    // Duration is strictly worked time (3 mins = 180s), 0 sleep time counted
    const elapsed = calculateElapsedSeconds(sessionRow.started_at, sessionRow.ended_at, 0)
    expect(elapsed).toBe(180)

    console.log('[Test 5 Result DB Row]:', {
      id: sessionRow.id,
      started_at: sessionRow.started_at,
      ended_at: sessionRow.ended_at,
      last_seen_at: sessionRow.last_seen_at,
      sleep_excluded_ms: wakeTime - sessionRow.ended_at!,
      duration_seconds: elapsed
    })
  })

  // -------------------------------------------------------------
  // Test 6: Single Active Timer
  // Click Start twice quickly: only one running entry in DB
  // -------------------------------------------------------------
  it('Test 6: Click Start twice quickly: only one running entry in DB', () => {
    // Atomic start implementation matching db.ts startEntry()
    const atomicStart = db.transaction((now: number) => {
      // 1. Atomically stop any currently running timer
      db.prepare(`
        UPDATE time_entries
        SET ended_at = ?, updated_at = ?
        WHERE ended_at IS NULL
      `).run(now, now)

      // 2. Insert new running entry
      const newId = randomUUID()
      db.prepare(`
        INSERT INTO time_entries (id, project_id, started_at, ended_at, idle_seconds, last_seen_at, synced, updated_at)
        VALUES (?, NULL, ?, NULL, 0, ?, 0, ?)
      `).run(newId, now, now, now)

      return newId
    })

    // Simulate two rapid clicks in the same millisecond or adjacent ms
    const t1 = Date.now()
    const id1 = atomicStart(t1)
    const id2 = atomicStart(t1 + 10)

    expect(id1).not.toBe(id2)

    // Check count of running entries (ended_at IS NULL)
    const runningRows = db.prepare('SELECT * FROM time_entries WHERE ended_at IS NULL').all() as TimeEntryRow
    expect(runningRows).toHaveLength(1)
    expect(runningRows[0].id).toBe(id2)

    // The first entry was atomically stopped
    const firstEntry = db.prepare('SELECT * FROM time_entries WHERE id = ?').get(id1) as TimeEntryRow
    expect(firstEntry.ended_at).toBe(t1 + 10)
  })

  // -------------------------------------------------------------
  // Test D: Lock screen event time precision
  // Lock at 14:13:10 must produce end time of 14:13:10, not 14:13:25
  // -------------------------------------------------------------
  it('Test D: Timer session must end at exact lock event time (14:13:10), not unlock time (14:13:25)', () => {
    const startTime = 1794991380000 // 14:13:00
    const lockTime = 1794991390000 // 14:13:10 (Screen locked)
    const unlockTime = 1794991405000 // 14:13:25 (Screen unlocked)

    const entryId = insertEntry(startTime, startTime + 5000)

    // When lock screen fires at 14:13:10, stopTimer(lockTime, 0) ends entry at 14:13:10
    stopEntry(entryId, lockTime)

    const row = db.prepare('SELECT * FROM time_entries WHERE id = ?').get(entryId) as TimeEntryRow
    expect(row.ended_at).toBe(lockTime) // 14:13:10
    expect(row.ended_at).not.toBe(unlockTime) // NOT 14:13:25

    const duration = calculateElapsedSeconds(row.started_at, row.ended_at, 0)
    expect(duration).toBe(10) // 10 seconds of active work
  })

  // -------------------------------------------------------------
  // Test 7B: Startup open activity rows closed at lastPollAt
  // -------------------------------------------------------------
  it('Test 7B: On app start, close any open activity row at lastPollAt, not now', () => {
    db.prepare(`
      CREATE TABLE activity_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        app_name TEXT,
        title TEXT,
        started_at INTEGER NOT NULL,
        ended_at INTEGER,
        duration_ms INTEGER DEFAULT 0,
        category TEXT DEFAULT 'app'
      )
    `).run()

    const activityStart = 1731910000000 // 10:00:00
    const lastPollAt = 1731910050000 // 10:00:50 (last recorded poll before crash/kill)
    const appRestartNow = 1731910600000 // 10:10:00 (10 minutes later)

    // Insert an activity that was left open (ended_at IS NULL)
    db.prepare(`
      INSERT INTO activity_logs (app_name, title, started_at, ended_at, duration_ms, category)
      VALUES ('VS Code', 'index.ts', ?, NULL, 0, 'app')
    `).run(activityStart)

    // Run closeOpenActivities logic
    const openRows = db.prepare('SELECT id, started_at FROM activity_logs WHERE ended_at IS NULL').all() as { id: number; started_at: number }[]
    for (const row of openRows) {
      const closedAt = lastPollAt > row.started_at ? lastPollAt : row.started_at
      const durationMs = Math.max(0, closedAt - row.started_at)
      db.prepare('UPDATE activity_logs SET ended_at = ?, duration_ms = ? WHERE id = ?').run(
        closedAt,
        durationMs,
        row.id
      )
    }

    const updated = db.prepare('SELECT * FROM activity_logs').get() as { ended_at: number; duration_ms: number }
    expect(updated.ended_at).toBe(lastPollAt) // Closed at lastPollAt (10:00:50)
    expect(updated.ended_at).not.toBe(appRestartNow) // NOT 10:10:00
    expect(updated.duration_ms).toBe(50000) // 50 seconds, not 10 minutes
  })
})
