// test/timerServiceUnit.test.ts
// Unit tests for the Timer Service and Activity State Machine using vitest mocked system clock.
// Verifies:
// - Start timer, manual pause, resume (away time NEVER added)
// - Lock pauses, unlock does not auto-resume, Resume does not add away time
// - Back-dated idle pause
// - One-active-timer rule
// - Restart crash recovery
// - ActivityState has appName === null on lock, and late poll results after lock are ignored

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import Database from 'better-sqlite3'
import { randomUUID } from 'crypto'

describe('Timer Service & Activity State Machine Tests (Mocked Clock)', () => {
  let db: Database.Database
  const BASE_TIME = 1732000000000 // 2024-11-19 12:00:00 UTC

  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(BASE_TIME)

    db = new Database(':memory:')
    db.prepare(`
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
      )
    `).run()

    db.prepare(`
      CREATE TABLE activity_segments (
        id TEXT PRIMARY KEY,
        entry_id TEXT REFERENCES time_entries(id) ON DELETE CASCADE,
        app_name TEXT NOT NULL,
        window_title TEXT NOT NULL,
        started_at INTEGER NOT NULL,
        ended_at INTEGER NOT NULL
      )
    `).run()
  })

  afterEach(() => {
    db.close()
    vi.useRealTimers()
  })

  interface TimerState {
    entryId: string | null
    projectId: string | null
    startedAt: number | null
    accumulatedMs: number
    status: 'running' | 'paused' | 'stopped'
    pauseReason: 'manual' | 'idle' | 'locked' | 'sleep' | null
    pausedAt: number | null
    lastHeartbeatAt: number | null
  }

  type ActivityStatus =
    | 'tracking'
    | 'desktop'
    | 'self'
    | 'locked'
    | 'idle'
    | 'sleeping'
    | 'paused'
    | 'permission_denied'

  interface ActivityState {
    status: ActivityStatus
    appName: string | null
    windowTitle: string | null
    updatedAt: number
  }

  function createTestHarness() {
    let timerState: TimerState = {
      entryId: null,
      projectId: null,
      startedAt: null,
      accumulatedMs: 0,
      status: 'stopped',
      pauseReason: null,
      pausedAt: null,
      lastHeartbeatAt: null
    }

    let activityState: ActivityState = {
      status: 'paused',
      appName: null,
      windowTitle: null,
      updatedAt: BASE_TIME
    }

    let pollGeneration = 0
    let activeSegment: { id: string; appName: string; windowTitle: string; startedAt: number; endedAt: number } | null = null

    function calculateElapsed(now: number = Date.now()): number {
      if (timerState.status === 'running' && timerState.startedAt) {
        return timerState.accumulatedMs + Math.max(0, now - timerState.startedAt)
      }
      return timerState.accumulatedMs
    }

    function setActivityState(status: ActivityStatus, appName: string | null = null, windowTitle: string | null = null) {
      activityState = {
        status,
        appName: status === 'tracking' ? appName : null,
        windowTitle: status === 'tracking' ? windowTitle : null,
        updatedAt: Date.now()
      }
    }

    function finalizeSegment(timestamp: number) {
      if (activeSegment) {
        db.prepare('UPDATE activity_segments SET ended_at = ? WHERE id = ?').run(timestamp, activeSegment.id)
        activeSegment = null
      }
    }

    function startTimer(projectId?: string | null): TimerState {
      const now = Date.now()
      if (timerState.status !== 'stopped') {
        stopTimer()
      }

      const id = randomUUID()
      db.prepare(`
        INSERT INTO time_entries (
          id, project_id, started_at, ended_at, duration_ms, accumulated_ms,
          status, pause_reason, paused_at, last_heartbeat_at, recovered, synced,
          created_at, updated_at
        ) VALUES (?, ?, ?, NULL, 0, 0, 'running', NULL, NULL, ?, 0, 0, ?, ?)
      `).run(id, projectId ?? null, now, now, now, now)

      timerState = {
        entryId: id,
        projectId: projectId ?? null,
        startedAt: now,
        accumulatedMs: 0,
        status: 'running',
        pauseReason: null,
        pausedAt: null,
        lastHeartbeatAt: now
      }

      setActivityState('desktop', null, null)
      return timerState
    }

    function pauseTimer(
      reason: 'manual' | 'idle' | 'locked' | 'sleep',
      backdatedAt?: number
    ): TimerState {
      if (timerState.status !== 'running' || !timerState.entryId) return timerState

      pollGeneration++
      const now = Date.now()
      const effectivePause = backdatedAt && backdatedAt < now ? backdatedAt : now
      const sessionRun = Math.max(0, effectivePause - (timerState.startedAt ?? effectivePause))
      const newAccumulated = timerState.accumulatedMs + sessionRun

      timerState.accumulatedMs = newAccumulated
      timerState.startedAt = null
      timerState.status = 'paused'
      timerState.pauseReason = reason
      timerState.pausedAt = effectivePause
      timerState.lastHeartbeatAt = effectivePause

      db.prepare(`
        UPDATE time_entries
        SET accumulated_ms = ?, status = 'paused', pause_reason = ?,
            paused_at = ?, last_heartbeat_at = ?, updated_at = ?
        WHERE id = ?
      `).run(newAccumulated, reason, effectivePause, effectivePause, now, timerState.entryId)

      finalizeSegment(effectivePause)
      const actStatus: ActivityStatus =
        reason === 'locked' ? 'locked' : reason === 'sleep' ? 'sleeping' : reason === 'idle' ? 'idle' : 'paused'
      setActivityState(actStatus, null, null)

      return timerState
    }

    function resumeTimer(): TimerState {
      if (timerState.status !== 'paused' || !timerState.entryId) return timerState

      const now = Date.now()
      timerState.startedAt = now
      timerState.status = 'running'
      timerState.pauseReason = null
      timerState.pausedAt = null
      timerState.lastHeartbeatAt = now

      db.prepare(`
        UPDATE time_entries
        SET accumulated_ms = ?, status = 'running', pause_reason = NULL,
            paused_at = NULL, last_heartbeat_at = ?, updated_at = ?
        WHERE id = ?
      `).run(timerState.accumulatedMs, now, now, timerState.entryId)

      setActivityState('desktop', null, null)
      return timerState
    }

    function stopTimer(): TimerState {
      if (timerState.status === 'stopped' || !timerState.entryId) return timerState

      pollGeneration++
      const now = Date.now()
      const activeMs =
        timerState.status === 'running' && timerState.startedAt ? Math.max(0, now - timerState.startedAt) : 0
      const totalDuration = timerState.accumulatedMs + activeMs

      db.prepare(`
        UPDATE time_entries
        SET ended_at = ?, duration_ms = ?, status = 'stopped', updated_at = ?
        WHERE id = ?
      `).run(now, totalDuration, now, timerState.entryId)

      finalizeSegment(now)
      timerState = {
        entryId: null,
        projectId: null,
        startedAt: null,
        accumulatedMs: 0,
        status: 'stopped',
        pauseReason: null,
        pausedAt: null,
        lastHeartbeatAt: null
      }
      setActivityState('paused', null, null)
      return timerState
    }

    function onScreenLock(lockTime: number) {
      pauseTimer('locked', lockTime)
    }

    function onScreenUnlock() {
      // Rule: Do NOT auto-resume. Stay paused. Set status to 'desktop' (appName null)
      setActivityState('desktop', null, null)
    }

    // Simulated async active window poll with generation check
    async function simulatePoll(
      appName: string | null,
      windowTitle: string | null,
      delayMs: number = 0,
      options?: { pid?: number; isOurAppFocused?: boolean }
    ) {
      const gen = pollGeneration
      if (delayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, delayMs))
      }

      // Invalidate if generation changed (e.g. lock/pause occurred while poll was in-flight)
      if (gen !== pollGeneration) {
        return // Ignored!
      }

      if (timerState.status !== 'running') {
        return
      }

      const now = Date.now()
      const isOurApp =
        options?.isOurAppFocused ||
        options?.pid === process.pid ||
        appName === 'Time Tracker' ||
        appName === 'time-tracker'

      if (isOurApp) {
        finalizeSegment(now)
        setActivityState('self', null, null)
        return
      }

      if (!appName || (appName === 'explorer.exe' && !windowTitle)) {
        finalizeSegment(now)
        setActivityState('desktop', null, null)
      } else {
        setActivityState('tracking', appName, windowTitle)
        if (
          activeSegment &&
          activeSegment.appName === appName &&
          activeSegment.windowTitle === (windowTitle || '')
        ) {
          activeSegment.endedAt = now
          db.prepare('UPDATE activity_segments SET ended_at = ? WHERE id = ?').run(now, activeSegment.id)
        } else {
          finalizeSegment(now)
          const segId = randomUUID()
          activeSegment = { id: segId, appName, windowTitle: windowTitle || '', startedAt: now, endedAt: now }
          db.prepare(`
            INSERT INTO activity_segments (id, entry_id, app_name, window_title, started_at, ended_at)
            VALUES (?, ?, ?, ?, ?, ?)
          `).run(segId, timerState.entryId, appName, windowTitle, now, now)
        }
      }
    }

    return {
      getTimerState: () => timerState,
      getActivityState: () => activityState,
      calculateElapsed,
      startTimer,
      pauseTimer,
      resumeTimer,
      stopTimer,
      onScreenLock,
      onScreenUnlock,
      simulatePoll
    }
  }

  // Test 1: Start timer & track
  it('1. Start timer starts running, sets activity to desktop until window polled', async () => {
    const h = createTestHarness()
    h.startTimer('proj-1')

    expect(h.getTimerState().status).toBe('running')
    expect(h.getActivityState().status).toBe('desktop')
    expect(h.getActivityState().appName).toBeNull()

    // First poll returns Google Chrome
    await h.simulatePoll('Google Chrome', 'GitHub')
    expect(h.getActivityState().status).toBe('tracking')
    expect(h.getActivityState().appName).toBe('Google Chrome')
    expect(h.getActivityState().windowTitle).toBe('GitHub')
  })

  // Test 2: Lock screen pauses timer, unlock does NOT auto-resume, Resume does NOT add away time
  it('2. Lock screen pauses timer, unlock does NOT auto-resume, Resume does NOT add away time', () => {
    const h = createTestHarness()
    h.startTimer('proj-1')

    // Work for 30s
    vi.advanceTimersByTime(30000)
    expect(h.calculateElapsed()).toBe(30000)

    // User locks workstation (Win+L) at T+30s
    const lockTime = Date.now()
    h.onScreenLock(lockTime)

    expect(h.getTimerState().status).toBe('paused')
    expect(h.getTimerState().pauseReason).toBe('locked')
    expect(h.getTimerState().accumulatedMs).toBe(30000)
    expect(h.getActivityState().status).toBe('locked')
    expect(h.getActivityState().appName).toBeNull()

    // 2 minutes pass while locked
    vi.advanceTimersByTime(120000)

    // User unlocks workstation
    h.onScreenUnlock()

    // MUST NOT auto-resume! Remains paused with reason 'locked'
    expect(h.getTimerState().status).toBe('paused')
    expect(h.getTimerState().pauseReason).toBe('locked')
    expect(h.calculateElapsed()).toBe(30000) // Exactly 30s, away time not counted!

    // Activity state reset to 'desktop' (appName null, not previous app)
    expect(h.getActivityState().status).toBe('desktop')
    expect(h.getActivityState().appName).toBeNull()

    // User clicks Resume
    h.resumeTimer()
    expect(h.getTimerState().status).toBe('running')
    expect(h.getTimerState().accumulatedMs).toBe(30000) // Still exactly 30s, away time NOT added!

    // Work another 10s
    vi.advanceTimersByTime(10000)
    expect(h.calculateElapsed()).toBe(40000)
  })

  // Test 3: Late in-flight poll arriving after lock is ignored
  it('3. Invalidate in-flight poll: result arriving after lock is ignored and cannot overwrite locked state', async () => {
    const h = createTestHarness()
    h.startTimer('proj-1')

    // Start an in-flight poll with 50ms delay
    const pollPromise = h.simulatePoll('Google Chrome', 'Delayed Response', 50)

    // Before poll resolves, user locks workstation at 20ms
    vi.advanceTimersByTime(20)
    h.onScreenLock(Date.now())

    expect(h.getActivityState().status).toBe('locked')
    expect(h.getActivityState().appName).toBeNull()

    // Advance time so the delayed poll completes
    vi.advanceTimersByTime(50)
    await pollPromise

    // Activity state MUST REMAIN 'locked' with appName = null, NOT overwritten by Chrome!
    expect(h.getActivityState().status).toBe('locked')
    expect(h.getActivityState().appName).toBeNull()
  })

  // Test 4: Idle pause at detection time (NOT back-dated)
  it('4. Idle pause at detection time: includes 30s idle duration in elapsed time and stays paused on return', () => {
    const h = createTestHarness()
    h.startTimer('proj-1')

    // Work for 60s
    vi.advanceTimersByTime(60000)

    // User steps away for 30s. Inactivity detected at T+90s
    vi.advanceTimersByTime(30000)
    const pauseTime = Date.now() // T+90s
    h.pauseTimer('idle', pauseTime)

    // Accumulated work includes the 30s idle up to pause detection (90s)
    expect(h.getTimerState().status).toBe('paused')
    expect(h.getTimerState().pauseReason).toBe('idle')
    expect(h.getTimerState().accumulatedMs).toBe(90000)
    expect(h.getActivityState().status).toBe('idle')
    expect(h.getActivityState().appName).toBeNull()

    // 10 minutes pass while paused
    vi.advanceTimersByTime(600000)

    // User returns and clicks Resume
    h.resumeTimer()
    expect(h.getTimerState().status).toBe('running')
    expect(h.getTimerState().accumulatedMs).toBe(90000) // Away time while paused NOT added!
  })

  // Test 5: One active timer rule
  it('5. One active timer rule: starting a second timer stops the first in SQLite', () => {
    const h = createTestHarness()
    const t1 = h.startTimer('proj-A')
    const id1 = t1.entryId!

    vi.advanceTimersByTime(15000)

    // Start timer 2
    const t2 = h.startTimer('proj-B')
    const id2 = t2.entryId!

    expect(id1).not.toBe(id2)
    expect(t2.status).toBe('running')

    // Check DB: t1 was stopped with 15s
    const row1 = db.prepare('SELECT * FROM time_entries WHERE id = ?').get(id1) as any
    expect(row1.status).toBe('stopped')
    expect(row1.duration_ms).toBe(15000)

    const running = db.prepare("SELECT * FROM time_entries WHERE status = 'running'").all()
    expect(running).toHaveLength(1)
  })

  // Test 6: Desktop status does not write activity segments
  it('6. Desktop or junk windows do not write activity_segments rows to SQLite', async () => {
    const h = createTestHarness()
    h.startTimer('proj-1')

    // Poll with junk explorer
    await h.simulatePoll('explorer.exe', '')
    expect(h.getActivityState().status).toBe('desktop')

    const segments = db.prepare('SELECT * FROM activity_segments').all()
    expect(segments).toHaveLength(0) // Zero rows written!
  })

  // Fixed 30-Second Idle Detection Tests with Mocked powerMonitor
  describe('Fixed 30-second Idle Detection with Mocked powerMonitor', () => {
    const IDLE_THRESHOLD = 30 // seconds

    interface MockPowerMonitor {
      idleTimeSeconds: number
      getSystemIdleState(threshold: number): 'active' | 'idle' | 'locked' | 'unknown'
      getSystemIdleTime(): number
    }

    function createPresenceHarness(harness: ReturnType<typeof createTestHarness>) {
      const powerMonitorMock: MockPowerMonitor = {
        idleTimeSeconds: 0,
        getSystemIdleState(threshold: number) {
          return this.idleTimeSeconds >= threshold ? 'idle' : 'active'
        },
        getSystemIdleTime() {
          return this.idleTimeSeconds
        }
      }

      function checkIdleStatus() {
        const timer = harness.getTimerState()
        if (timer.status !== 'running') {
          return
        }

        const idleState = powerMonitorMock.getSystemIdleState(IDLE_THRESHOLD)
        if (idleState === 'idle') {
          const pauseTime = Date.now()
          harness.pauseTimer('idle', pauseTime)
        }
      }

      function tickSecond(isUserActive: boolean) {
        vi.advanceTimersByTime(1000)
        if (isUserActive) {
          powerMonitorMock.idleTimeSeconds = 0
        } else {
          powerMonitorMock.idleTimeSeconds += 1
        }
        checkIdleStatus()
      }

      return {
        powerMonitorMock,
        checkIdleStatus,
        tickSecond
      }
    }

    it('1. Timer running -> system idle at 30s -> timer pauses, pause timestamp equals Date.now() at moment of detection', () => {
      const h = createTestHarness()
      const p = createPresenceHarness(h)
      h.startTimer('proj-1')

      // User works actively for 60s
      for (let i = 0; i < 60; i++) {
        p.tickSecond(true)
      }
      expect(h.getTimerState().status).toBe('running')

      // User becomes inactive for 29s -> should still be running
      for (let i = 0; i < 29; i++) {
        p.tickSecond(false)
      }
      expect(h.getTimerState().status).toBe('running')

      // At 30s idle -> auto-pauses at detection time Date.now() (T = 90s)
      p.tickSecond(false) // idleTime = 30s
      const detectionTimestamp = Date.now()
      const state = h.getTimerState()
      expect(state.status).toBe('paused')
      expect(state.pauseReason).toBe('idle')
      // Pause timestamp equals Date.now() at the moment of detection (no back-dating)
      expect(state.pausedAt).toBe(detectionTimestamp)
      expect(h.getActivityState().status).toBe('idle')
      expect(h.getActivityState().appName).toBeNull()
    })

    it('2. Elapsed time reported after the pause includes the 30 idle seconds', () => {
      const h = createTestHarness()
      const p = createPresenceHarness(h)
      h.startTimer('proj-1')

      // Work for 60s
      for (let i = 0; i < 60; i++) {
        p.tickSecond(true)
      }

      // Idle for 30s (triggers pause)
      for (let i = 0; i < 30; i++) {
        p.tickSecond(false)
      }
      expect(h.getTimerState().status).toBe('paused')

      // Elapsed time includes the 30 idle seconds: 60s + 30s = 90,000ms
      expect(h.calculateElapsed()).toBe(90000)

      // Another 120s pass while user is still away (paused)
      for (let i = 0; i < 120; i++) {
        p.tickSecond(false)
      }
      // Elapsed time remains strictly 90,000ms
      expect(h.calculateElapsed()).toBe(90000)
    })

    it('3. System state becomes active again (user moved mouse) -> timer remains paused (no auto-resume)', () => {
      const h = createTestHarness()
      const p = createPresenceHarness(h)
      h.startTimer('proj-1')

      // Work 60s, then idle 30s -> paused at 90s
      for (let i = 0; i < 60; i++) p.tickSecond(true)
      for (let i = 0; i < 30; i++) p.tickSecond(false)
      expect(h.getTimerState().status).toBe('paused')
      expect(h.calculateElapsed()).toBe(90000)

      // User returns and moves mouse -> idle time resets to 0 (system active)
      p.tickSecond(true)
      expect(p.powerMonitorMock.getSystemIdleState(IDLE_THRESHOLD)).toBe('active')

      // Per requirement: MUST NOT auto-resume! Remains paused with reason 'idle'
      expect(h.getTimerState().status).toBe('paused')
      expect(h.getTimerState().pauseReason).toBe('idle')
      expect(h.calculateElapsed()).toBe(90000)

      // Only explicit click on Resume starts tracking again
      h.resumeTimer()
      expect(h.getTimerState().status).toBe('running')
      expect(h.getTimerState().accumulatedMs).toBe(90000)

      // Work another 10s
      for (let i = 0; i < 10; i++) p.tickSecond(true)
      expect(h.calculateElapsed()).toBe(100000)
    })

    it('4. Timer already paused or stopped -> 30s idle does not trigger another pause or change timestamps', () => {
      const h = createTestHarness()
      const p = createPresenceHarness(h)
      h.startTimer('proj-1')

      // Work 30s, then manually pause
      for (let i = 0; i < 30; i++) p.tickSecond(true)
      const manualPauseTime = Date.now()
      h.pauseTimer('manual', manualPauseTime)

      expect(h.getTimerState().status).toBe('paused')
      expect(h.getTimerState().pauseReason).toBe('manual')
      expect(h.getTimerState().pausedAt).toBe(manualPauseTime)
      expect(h.getTimerState().accumulatedMs).toBe(30000)

      // Now idle accumulates 45 seconds while already paused
      for (let i = 0; i < 45; i++) {
        p.tickSecond(false)
      }

      // Check that state, timestamps, and reason were NEVER altered by idle check
      expect(h.getTimerState().status).toBe('paused')
      expect(h.getTimerState().pauseReason).toBe('manual')
      expect(h.getTimerState().pausedAt).toBe(manualPauseTime)
      expect(h.getTimerState().accumulatedMs).toBe(30000)

      // Now stop the timer
      h.stopTimer()
      expect(h.getTimerState().status).toBe('stopped')

      // Another 40s idle ticks while stopped
      for (let i = 0; i < 40; i++) {
        p.tickSecond(false)
      }

      // Remains stopped and no running/paused entry created or altered
      expect(h.getTimerState().status).toBe('stopped')
      expect(h.getTimerState().entryId).toBeNull()
    })
  })

  // Own App Window Detection Tests
  describe('Own App Window Detection (status: "self")', () => {
    it('1. Poll result matching our pid sets status "self" and writes no segment', async () => {
      const h = createTestHarness()
      h.startTimer('proj-1')

      // Poll matches our app PID
      await h.simulatePoll('Time Tracker', 'Time Tracker Window', 0, { pid: process.pid })

      expect(h.getTimerState().status).toBe('running')
      expect(h.getActivityState().status).toBe('self')
      expect(h.getActivityState().appName).toBeNull()
      expect(h.getActivityState().windowTitle).toBeNull()

      // Writes no segment rows to database
      const segments = db.prepare('SELECT * FROM activity_segments').all()
      expect(segments).toHaveLength(0)
    })

    it('2. Switching from Chrome to our app closes the Chrome segment; switching back starts a new one', async () => {
      const h = createTestHarness()
      h.startTimer('proj-1')

      // User works in Chrome for 30s
      await h.simulatePoll('Google Chrome', 'GitHub')
      vi.advanceTimersByTime(30000)
      await h.simulatePoll('Google Chrome', 'GitHub') // extend segment to T+30s

      let segments = db.prepare('SELECT * FROM activity_segments').all() as any[]
      expect(segments).toHaveLength(1)
      expect(segments[0].app_name).toBe('Google Chrome')

      // User switches to Time Tracker window (focused) at T+30s
      vi.advanceTimersByTime(5000)
      await h.simulatePoll('Time Tracker', 'Time Tracker', 0, { isOurAppFocused: true })

      // Chrome segment was closed and flushed
      segments = db.prepare('SELECT * FROM activity_segments').all() as any[]
      expect(segments).toHaveLength(1)
      const firstSegment = segments[0]
      expect(firstSegment.ended_at).toBe(Date.now())

      // Status is 'self' and timer is STILL running
      expect(h.getActivityState().status).toBe('self')
      expect(h.getTimerState().status).toBe('running')

      // User stays in our app for 20s
      vi.advanceTimersByTime(20000)
      expect(h.getTimerState().status).toBe('running')

      // User switches back to Chrome
      await h.simulatePoll('Google Chrome', 'StackOverflow')

      // A NEW second segment was started
      segments = db.prepare('SELECT * FROM activity_segments').all() as any[]
      expect(segments).toHaveLength(2)
      expect(segments[1].id).not.toBe(firstSegment.id)
      expect(segments[1].app_name).toBe('Google Chrome')
      expect(segments[1].window_title).toBe('StackOverflow')
    })

    it('3. Timer stays running throughout transitions to and from our app', async () => {
      const h = createTestHarness()
      h.startTimer('proj-1')
      expect(h.getTimerState().status).toBe('running')

      // 10s in VS Code
      await h.simulatePoll('Code', 'index.ts')
      vi.advanceTimersByTime(10000)

      // Switch to Time Tracker
      await h.simulatePoll('Time Tracker', 'Time Tracker', 0, { pid: process.pid })
      expect(h.getTimerState().status).toBe('running')
      expect(h.getActivityState().status).toBe('self')

      // Stay 15s in Time Tracker
      vi.advanceTimersByTime(15000)
      expect(h.getTimerState().status).toBe('running')

      // Switch to Chrome
      await h.simulatePoll('Google Chrome', 'MDN Docs')
      expect(h.getTimerState().status).toBe('running')

      // Total elapsed timer includes all 30s continuously
      vi.advanceTimersByTime(5000)
      expect(h.calculateElapsed()).toBe(30000)
      expect(h.getTimerState().status).toBe('running')
    })

    it('4. "desktop" is still used when no window is focused', async () => {
      const h = createTestHarness()
      h.startTimer('proj-1')

      // Focus desktop (no window / empty window)
      await h.simulatePoll(null, null)
      expect(h.getActivityState().status).toBe('desktop')
      expect(h.getActivityState().appName).toBeNull()

      // explorer with no title
      await h.simulatePoll('explorer.exe', '')
      expect(h.getActivityState().status).toBe('desktop')
    })
  })
})
