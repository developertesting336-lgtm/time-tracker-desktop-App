// src/preload/index.d.ts
// TypeScript definitions for the secure window.api bridge.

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

export interface ActivityData {
  appName: string
  title: string
  timestamp: string
  startedAt: number
  durationMs: number
  category: 'app' | 'system'
}

export interface IdlePausedData {
  pausedAt: number
  idleSeconds: number
  reason: 'inactivity' | 'lock-screen' | 'suspend'
  entryId?: string
}

export interface UserSettings {
  idleThresholdSeconds: number
}

export interface Api {
  startTimer: (projectId?: string | null) => Promise<TimeEntry>
  stopTimer: () => Promise<TimeEntry | null>
  getTimerState: () => Promise<TimeEntry | null>
  resumeTimer: (
    lastEntryId: string,
    keepIdle: boolean,
    idleSeconds?: number
  ) => Promise<TimeEntry>
  getRecoveryNotice: () => Promise<string | null>
  getSettings: () => Promise<UserSettings>
  setIdleThreshold: (seconds: number) => Promise<number>
  getProjects: () => Promise<Project[]>
  getTodayEntries: () => Promise<TimeEntry[]>
  getTodayActivity: () => Promise<ActivityLog[]>
  onActivityChanged: (callback: (activity: ActivityData) => void) => () => void
  onIdlePaused: (callback: (data: IdlePausedData) => void) => () => void
}

declare global {
  interface Window {
    api: Api
  }
}
