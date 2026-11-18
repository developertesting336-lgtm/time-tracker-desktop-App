import { describe, it, expect } from 'vitest'
import {
  sanitizeString,
  normalizeAppName,
  isSystemActivity,
  filterShortFocusActivities,
  computeDurationsAndFilterShortActivities,
  mergeConsecutiveAppActivities,
  TimelineActivityItem
} from '../src/shared/activityUtils'

describe('activityUtils (Bug 3 & Bug 4)', () => {
  it('strips zero-width characters (U+200B-U+200D, U+FEFF) from strings', () => {
    // String containing zero-width space \u200B and BOM \uFEFF
    const dirty = 'Microsoft\u200B Edge\uFEFF'
    const cleaned = sanitizeString(dirty)
    expect(cleaned).toBe('Microsoft Edge')
    expect(cleaned).not.toContain('\u200B')
    expect(cleaned).not.toContain('\uFEFF')
  })

  it('normalizes common Windows process and executable names', () => {
    expect(normalizeAppName('WinStore.App.exe')).toBe('Microsoft Store')
    expect(normalizeAppName('SearchHost.exe')).toBe('Search')
    expect(normalizeAppName('Windows Start Experience Host')).toBe('Start Menu')
    expect(normalizeAppName('Windows Explorer')).toBe('File Explorer')
    expect(normalizeAppName('explorer.exe')).toBe('File Explorer')
    expect(normalizeAppName('Code.exe')).toBe('Code')
  })

  it('filters out activities with focus duration < 2 seconds (2s minimum focus rule)', () => {
    const list = [
      { id: 1, durationMs: 1200, appName: 'Teams Notification' }, // < 2s
      { id: 2, durationMs: 2000, appName: 'VS Code' }, // exactly 2s
      { id: 3, durationMs: 1800, appName: 'Popup' }, // < 2s
      { id: 4, durationMs: 45000, appName: 'Chrome' } // > 2s
    ]

    const filtered = filterShortFocusActivities(list, 2000)
    expect(filtered).toHaveLength(2)
    expect(filtered.map((item) => item.appName)).toEqual(['VS Code', 'Chrome'])
  })

  it('merges consecutive entries from the same app and keeps the longest-focused title', () => {
    const input: TimelineActivityItem[] = [
      {
        id: 1,
        appName: 'Google Chrome',
        title: 'New Tab',
        timestamp: '10:00:00',
        startedAt: 1000,
        durationMs: 5000, // 5s
        category: 'app'
      },
      {
        id: 2,
        appName: 'Google Chrome',
        title: 'GitHub - Pull Requests', // Longest focused window
        timestamp: '10:00:05',
        startedAt: 6000,
        durationMs: 45000, // 45s
        category: 'app'
      },
      {
        id: 3,
        appName: 'Google Chrome',
        title: 'Stack Overflow',
        timestamp: '10:00:50',
        startedAt: 51000,
        durationMs: 10000, // 10s
        category: 'app'
      },
      {
        id: 4,
        appName: 'VS Code',
        title: 'activityUtils.ts',
        timestamp: '10:01:00',
        startedAt: 61000,
        durationMs: 30000, // 30s
        category: 'app'
      },
      {
        id: 5,
        appName: 'Google Chrome', // Non-consecutive: starts separate block
        title: 'Documentation',
        timestamp: '10:01:30',
        startedAt: 91000,
        durationMs: 12000,
        category: 'app'
      }
    ]

    const merged = mergeConsecutiveAppActivities(input)
    expect(merged).toHaveLength(3)

    // First group: Google Chrome merged
    expect(merged[0].appName).toBe('Google Chrome')
    expect(merged[0].durationMs).toBe(5000 + 45000 + 10000) // 60,000 ms = 60s
    expect(merged[0].title).toBe('GitHub - Pull Requests') // title of longest-focused (45s)
    expect(merged[0].timestamp).toBe('10:00:00') // earliest timestamp

    // Second group: VS Code
    expect(merged[1].appName).toBe('VS Code')
    expect(merged[1].durationMs).toBe(30000)

    // Third group: Google Chrome (non-consecutive)
    expect(merged[2].appName).toBe('Google Chrome')
    expect(merged[2].title).toBe('Documentation')
    expect(merged[2].durationMs).toBe(12000)
  })

  it('retains earliest timestamp even when activities are in reverse-chronological order (newest first)', () => {
    const input: TimelineActivityItem[] = [
      {
        id: 2,
        appName: 'VS Code',
        title: 'index.ts',
        timestamp: '10:05:00',
        startedAt: 300000,
        durationMs: 15000,
        category: 'app'
      },
      {
        id: 1,
        appName: 'VS Code',
        title: 'db.ts',
        timestamp: '10:00:00',
        startedAt: 100000,
        durationMs: 25000,
        category: 'app'
      }
    ]

    const merged = mergeConsecutiveAppActivities(input)
    expect(merged).toHaveLength(1)
    expect(merged[0].appName).toBe('VS Code')
    expect(merged[0].durationMs).toBe(40000)
    expect(merged[0].timestamp).toBe('10:00:00') // Earliest timestamp
    expect(merged[0].startedAt).toBe(100000)
  })

  it('identifies all required system applications as Category "System"', () => {
    // Required: Program Manager, Task Switching, LockApp, Task Manager, Desktop, Start Menu, Search, Microsoft Store, and Explorer with empty or "(No title)"
    expect(isSystemActivity('Program Manager', '')).toBe(true)
    expect(isSystemActivity('Task Switching', '')).toBe(true)
    expect(isSystemActivity('LockApp', '')).toBe(true)
    expect(isSystemActivity('Task Manager', '')).toBe(true)
    expect(isSystemActivity('Desktop', '')).toBe(true)
    expect(isSystemActivity('Start Menu', '')).toBe(true)
    expect(isSystemActivity('Search', '')).toBe(true)
    expect(isSystemActivity('Microsoft Store', '')).toBe(true)
    expect(isSystemActivity('WinStore.App.exe', '')).toBe(true)
    expect(isSystemActivity('File Explorer', '')).toBe(true)
    expect(isSystemActivity('File Explorer', '(No title)')).toBe(true)
    expect(isSystemActivity('Explorer', '(No title)')).toBe(true)

    // Regular apps should not be Category "System"
    expect(isSystemActivity('Google Chrome', 'GitHub')).toBe(false)
    expect(isSystemActivity('Visual Studio Code', 'activityUtils.ts')).toBe(false)
    expect(isSystemActivity('File Explorer', 'C:\\Projects')).toBe(false) // Explorer with title is user folder browsing
  })

  it('measures duration as (next activity start OR now for current one) - this activity start, and drops < 2s windows', () => {
    const now = 200000
    const rawActivities: TimelineActivityItem[] = [
      {
        appName: 'Teams Notification',
        title: 'Popup',
        timestamp: '10:00:00',
        startedAt: 100000,
        durationMs: 0,
        category: 'app'
      }, // ends at 101200 (duration: 1200ms < 2s -> MUST BE DROPPED)
      {
        appName: 'VS Code',
        title: 'index.ts',
        timestamp: '10:00:01',
        startedAt: 101200,
        durationMs: 0,
        category: 'app'
      }, // ends at 150000 (duration: 48800ms -> KEPT)
      {
        appName: 'Google Chrome',
        title: 'Documentation',
        timestamp: '10:00:50',
        startedAt: 150000,
        durationMs: 0,
        category: 'app'
      } // current activity! ends at `now` (200000) (duration: 50000ms -> KEPT)
    ]

    const processed = computeDurationsAndFilterShortActivities(rawActivities, now)

    // Teams Notification (1.2s) dropped by the 2s rule!
    expect(processed).toHaveLength(2)

    // Returned in reverse-chronological order (newest first)
    const currentActivity = processed.find((a) => a.appName === 'Google Chrome')
    const prevActivity = processed.find((a) => a.appName === 'VS Code')

    expect(currentActivity).toBeDefined()
    expect(prevActivity).toBeDefined()

    // Chrome duration: now (200000) - startedAt (150000) = 50,000ms
    expect(currentActivity!.durationMs).toBe(50000)
    // VS Code duration: next activity start (150000) - startedAt (101200) = 48,800ms
    expect(prevActivity!.durationMs).toBe(48800)
  })

  it('gap capping: a 2-hour poll gap must NOT produce a 2-hour duration', () => {
    // Exact reproduction of the 10:43:43 -> 12:50:38 issue:
    // Started at 10:43:43 (timestamp 1794978823000)
    // Last poll heartbeat at 10:43:46 (timestamp 1794978826000)
    // Next activity at 12:50:38 (timestamp 1794986438000, > 2 hours later)
    const tStart = 1794978823000
    const tHeartbeat = 1794978826000 // 3 seconds later
    const tNext = 1794986438000 // 2h 6m 55s later

    const activities: TimelineActivityItem[] = [
      {
        appName: 'Antigravity IDE',
        title: 'Time Tracker Desktop App',
        timestamp: '10:43:43',
        startedAt: tStart,
        durationMs: 0,
        category: 'app'
      },
      {
        appName: 'Antigravity IDE',
        title: 'Time Tracker Desktop App - index.ts',
        timestamp: '12:50:38',
        startedAt: tNext,
        durationMs: 0,
        category: 'app'
      }
    ]

    // With lastPollHeartbeat = 10:43:46, duration is capped at (10:43:46 - 10:43:43) = 3000ms (3s)
    const processed = computeDurationsAndFilterShortActivities(activities, tNext + 5000, tHeartbeat)
    const row1043 = processed.find((a) => a.startedAt === tStart)

    expect(row1043).toBeDefined()
    expect(row1043!.durationMs).toBe(3000) // 3 seconds, NOT 2 hours!
    expect(Math.round(row1043!.durationMs / 1000)).toBe(3)
  })

  it('lock back-dating: activity end is capped at the lock event time', () => {
    // User active in Edge from 14:13:00 to 14:13:10
    // Screen locked at 14:13:10
    // User unlocked screen at 14:13:25
    const tStart = 100000 // 14:13:00
    const tLock = 110000 // 14:13:10 (lock event)
    const tUnlockNext = 125000 // 14:13:25 (unlock & next app)

    const activities: TimelineActivityItem[] = [
      {
        appName: 'Microsoft Edge',
        title: 'Docs',
        timestamp: '14:13:00',
        startedAt: tStart,
        durationMs: 0,
        category: 'app'
      },
      {
        appName: 'Microsoft Edge',
        title: 'Docs',
        timestamp: '14:13:25',
        startedAt: tUnlockNext,
        durationMs: 0,
        category: 'app'
      }
    ]

    // Activity duration must be capped at lock start (tLock = 110000): 110000 - 100000 = 10,000ms (10s)
    const processed = computeDurationsAndFilterShortActivities(activities, tUnlockNext + 5000, undefined, tLock)
    const edgeSession = processed.find((a) => a.startedAt === tStart)

    expect(edgeSession).toBeDefined()
    expect(edgeSession!.durationMs).toBe(10000) // 10s, NOT 25s!
  })
})
