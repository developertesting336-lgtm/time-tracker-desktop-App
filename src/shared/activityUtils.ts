// src/shared/activityUtils.ts
// Utilities for sanitizing window titles, mapping app names, filtering flicker, and merging consecutive events.

export interface TimelineActivityItem {
  id?: number
  appName: string
  title: string
  timestamp: string
  startedAt: number
  endedAt?: number | null
  durationMs: number
  category: 'app' | 'system'
}

/**
 * Strips invisible zero-width spaces, joiners, and BOM marks from strings.
 * Example: \u200B, \u200C, \u200D, \uFEFF.
 */
export function sanitizeString(s: string | null | undefined): string {
  if (!s) return ''
  return s.replace(/[\u200B-\u200D\uFEFF]/g, '').trim()
}

/**
 * Normalizes Windows process and executable names into clean, readable display names.
 */
export function normalizeAppName(rawAppName: string | null | undefined): string {
  const name = sanitizeString(rawAppName)
  if (!name) return 'Unknown App'

  const lower = name.toLowerCase()

  // App-name mappings per spec
  if (lower === 'winstore.app.exe' || lower.includes('winstore.app')) {
    return 'Microsoft Store'
  }
  if (lower === 'searchhost.exe' || lower === 'searchapp.exe') {
    return 'Search'
  }
  if (
    lower === 'windows start experience host' ||
    lower === 'startmenuexperiencehost.exe' ||
    lower === 'start'
  ) {
    return 'Start Menu'
  }
  if (lower === 'windows explorer' || lower === 'explorer.exe' || lower === 'explorer') {
    return 'File Explorer'
  }
  if (lower === 'lockapp.exe' || lower === 'lockapp') {
    return 'LockApp'
  }
  if (lower === 'task switching') {
    return 'Task Switching'
  }
  if (lower === 'program manager') {
    return 'Program Manager'
  }
  if (lower === 'taskmgr.exe' || lower === 'taskmgr') {
    return 'Task Manager'
  }

  // Strip trailing .exe if present for common Windows binaries
  if (name.endsWith('.exe')) {
    return name.slice(0, -4)
  }

  return name
}

/**
 * Determines if an activity event belongs to Category "System".
 * System activities: Program Manager, Task Switching, LockApp, Task Manager, Desktop,
 * Start Menu, Search, Microsoft Store, and Explorer / File Explorer with an empty title or "(No title)".
 */
export function isSystemActivity(appName: string, title: string): boolean {
  const normApp = normalizeAppName(appName).toLowerCase()
  const normTitle = sanitizeString(title).toLowerCase()

  if (
    normApp === 'program manager' ||
    normApp === 'task switching' ||
    normApp === 'lockapp' ||
    normApp === 'task manager' ||
    normApp === 'desktop' ||
    normApp === 'start menu' ||
    normApp === 'search' ||
    normApp === 'microsoft store' ||
    normTitle === 'desktop' ||
    normTitle === 'program manager' ||
    normTitle === 'task switching' ||
    normTitle === 'locked' ||
    normTitle.includes('lockapp')
  ) {
    return true
  }

  if (normApp === 'file explorer' || normApp === 'explorer') {
    if (!normTitle || normTitle === '(no title)' || normTitle === 'file explorer' || normTitle === 'explorer') {
      return true
    }
  }

  return false
}

/**
 * Calculates duration in milliseconds for an activity:
 * (next activity start OR now for the current one) minus this activity's start.
 */
export function calculateActivityDurationMs(
  thisActivityStart: number,
  nextActivityStartOrNow?: number | null,
  currentNow: number = Date.now()
): number {
  const end = nextActivityStartOrNow ?? currentNow
  return Math.max(0, end - thisActivityStart)
}

/**
 * Calculates duration in whole seconds rounded from milliseconds:
 * Math.round(durationMs / 1000).
 */
export function calculateActivityDurationSeconds(
  thisActivityStart: number,
  nextActivityStartOrNow?: number | null,
  currentNow: number = Date.now()
): number {
  const durationMs = calculateActivityDurationMs(thisActivityStart, nextActivityStartOrNow, currentNow)
  return Math.round(durationMs / 1000)
}

/**
 * Measures activity durations strictly as:
 * min(next activity start, last poll heartbeat, lock/suspend/idle start) minus this activity's start.
 * The 2s rule means windows focused for less than 2s are not saved or shown at all.
 */
export function computeDurationsAndFilterShortActivities(
  activities: TimelineActivityItem[],
  currentNow: number = Date.now(),
  lastPollHeartbeat?: number | null,
  lockOrIdleStart?: number | null
): TimelineActivityItem[] {
  if (activities.length === 0) return []

  // Ensure chronological order (oldest first) so each item's next activity is adjacent
  const chronological = [...activities].sort((a, b) => a.startedAt - b.startedAt)

  const result: TimelineActivityItem[] = []

  for (let i = 0; i < chronological.length; i++) {
    const item = chronological[i]
    const nextItem = i + 1 < chronological.length ? chronological[i + 1] : null

    // Determine the capped end for this activity:
    // Activity duration = min(next activity start, last poll heartbeat, lock/suspend/idle start) - this start
    let end: number
    if (item.endedAt && item.endedAt > item.startedAt) {
      end = item.endedAt
      if (lastPollHeartbeat && lastPollHeartbeat > item.startedAt) {
        end = Math.min(end, lastPollHeartbeat)
      }
      if (lockOrIdleStart && lockOrIdleStart > item.startedAt) {
        end = Math.min(end, lockOrIdleStart)
      }
    } else if (nextItem) {
      const candidates = [nextItem.startedAt]
      if (lastPollHeartbeat && lastPollHeartbeat > item.startedAt) {
        candidates.push(lastPollHeartbeat)
      }
      if (lockOrIdleStart && lockOrIdleStart > item.startedAt) {
        candidates.push(lockOrIdleStart)
      }
      end = Math.min(...candidates)
    } else {
      const candidates = [currentNow]
      if (lastPollHeartbeat && lastPollHeartbeat >= item.startedAt) {
        candidates.push(lastPollHeartbeat)
      }
      if (lockOrIdleStart && lockOrIdleStart >= item.startedAt) {
        candidates.push(lockOrIdleStart)
      }
      end = Math.min(...candidates)
    }

    const durationMs = Math.max(0, end - item.startedAt)

    // The 2s rule: windows focused for less than 2s (2000ms) are not saved or shown at all
    if (durationMs >= 2000) {
      result.push({
        ...item,
        endedAt: end,
        durationMs
      })
    }
  }

  // Return in reverse chronological order (newest first) for UI timeline display
  return result.sort((a, b) => b.startedAt - a.startedAt)
}

/**
 * Filters out activities whose focused duration is strictly less than minDurationMs (default 2000ms = 2s).
 * Prevents transient popups, flicker, and quick notifications from polluting the timeline.
 */
export function filterShortFocusActivities<T extends { durationMs: number }>(
  activities: T[],
  minDurationMs: number = 2000
): T[] {
  return activities.filter((item) => item.durationMs >= minDurationMs)
}

/**
 * Merges consecutive timeline entries from the same application.
 * - Sums their durations.
 * - Keeps the window title that had the longest focused duration.
 * - Retains the earliest startedAt and timestamp.
 */
export function mergeConsecutiveAppActivities(
  activities: TimelineActivityItem[]
): TimelineActivityItem[] {
  if (activities.length === 0) return []

  const merged: TimelineActivityItem[] = []

  // Track the window titles and individual durations within the current consecutive block
  let currentGroup: {
    baseItem: TimelineActivityItem
    totalDurationMs: number
    titleDurations: Map<string, number>
  } | null = null

  for (const item of activities) {
    if (!currentGroup) {
      currentGroup = {
        baseItem: { ...item },
        totalDurationMs: item.durationMs,
        titleDurations: new Map([[item.title, item.durationMs]])
      }
    } else if (currentGroup.baseItem.appName === item.appName) {
      // Same app: accumulate duration
      currentGroup.totalDurationMs += item.durationMs
      // Keep earliest startedAt and timestamp for the block
      if (item.startedAt < currentGroup.baseItem.startedAt) {
        currentGroup.baseItem.startedAt = item.startedAt
        currentGroup.baseItem.timestamp = item.timestamp
      }
      const prevTitleDuration = currentGroup.titleDurations.get(item.title) ?? 0
      currentGroup.titleDurations.set(item.title, prevTitleDuration + item.durationMs)
    } else {
      // App changed: commit the completed group
      merged.push(finalizeGroup(currentGroup))

      // Start new group
      currentGroup = {
        baseItem: { ...item },
        totalDurationMs: item.durationMs,
        titleDurations: new Map([[item.title, item.durationMs]])
      }
    }
  }

  if (currentGroup) {
    merged.push(finalizeGroup(currentGroup))
  }

  return merged
}

/**
 * Helper to finalize a grouped app block by choosing the title with the maximum duration.
 */
function finalizeGroup(group: {
  baseItem: TimelineActivityItem
  totalDurationMs: number
  titleDurations: Map<string, number>
}): TimelineActivityItem {
  let longestTitle = group.baseItem.title
  let maxDuration = -1

  for (const [title, duration] of group.titleDurations.entries()) {
    if (duration > maxDuration) {
      maxDuration = duration
      longestTitle = title
    }
  }

  return {
    ...group.baseItem,
    title: longestTitle,
    durationMs: group.totalDurationMs
  }
}
