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
  synced: number
}

export interface ActivityLog {
  id: number
  app_name: string
  title: string
  started_at: number
  time_entry_id: string | null
}

export interface ActivityData {
  appName: string
  title: string
  timestamp: string
}

export interface IdlePausedData {
  pausedAt: number
  idleSeconds: number
  reason: 'inactivity' | 'lock-screen' | 'suspend'
}

export interface Api {
  startTimer: (projectId?: string | null) => Promise<TimeEntry>
  stopTimer: () => Promise<TimeEntry | null>
  getTimerState: () => Promise<TimeEntry | null>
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
