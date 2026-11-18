import { describe, it, expect } from 'vitest'
import {
  sanitizeString,
  normalizeAppName,
  filterShortFocusActivities,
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
})
