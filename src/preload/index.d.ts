// src/preload/index.d.ts
// Global TypeScript definitions for the typed window.api bridge.

export type TimerStatus = 'running' | 'paused' | 'stopped'
export type PauseReason = 'manual' | 'idle' | 'locked' | 'sleep' | null

export interface TimerState {
  entryId: string | null
  projectId: string | null
  startedAt: number | null
  accumulatedMs: number
  status: TimerStatus
  pauseReason: PauseReason
  pausedAt: number | null
  lastHeartbeatAt: number | null
  elapsedSeconds: number
}

export type ActivityStatus =
  | 'tracking'
  | 'desktop'
  | 'self'
  | 'locked'
  | 'idle'
  | 'sleeping'
  | 'paused'
  | 'permission_denied'

export interface ActivityState {
  status: ActivityStatus
  appName: string | null
  windowTitle: string | null
  updatedAt: number
}

export interface ActivitySegment {
  id: string
  entry_id: string | null
  app_name: string
  window_title: string
  started_at: number
  ended_at: number
}

export type SyncStatus = 'pending' | 'synced' | 'failed'

export interface AuthStatus {
  isAuthenticated: boolean
  encryptionAvailable: boolean
  serverUrl: string
  deviceId: string | null
  deviceName: string
  error?: string | null
}

export interface SyncStateSnapshot {
  isSyncing: boolean
  pendingCount: number
  failedCount: number
  syncedCount: number
  lastSyncedAt: number | null
  lastError: string | null
}

export interface TimeEntry {
  id: string
  project_id: string | null
  started_at: number
  ended_at: number | null
  duration_ms?: number
  accumulated_ms?: number
  status?: string
  pause_reason?: string | null
  idle_seconds?: number
  last_seen_at?: number | null
  sync_status?: SyncStatus
  sync_attempts?: number
  last_error?: string | null
  synced?: number
  created_at?: number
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

export interface Project {
  id: string
  name: string
}

export type InputStatusReason =
  | 'ok'
  | 'disabled'
  | 'permission-denied'
  | 'unsupported-wayland'
  | 'load-failed'
  | 'crash-guard'

export interface InputStatus {
  available: boolean
  enabled: boolean
  reason: InputStatusReason
}

export interface InputStats {
  keys: number
  clicks: number
  scrolls: number
  distancePx: number
  bucketStart: number
  entryId: string | null
}

export interface InputTotals {
  keys: number
  clicks: number
  scrolls: number
  distancePx: number
}

export interface Api {
  timer: {
    start: (projectId?: string | null) => Promise<TimerState>
    pause: (reason?: PauseReason) => Promise<TimerState>
    resume: () => Promise<TimerState>
    stop: () => Promise<TimerState>
    getState: () => Promise<TimerState>
    getRecoveryNotice: () => Promise<string | null>
    onTimerUpdate: (callback: (state: TimerState) => void) => () => void
  }
  activity: {
    getState: () => Promise<ActivityState>
    getToday: () => Promise<ActivityLog[]>
    getTodaySegments: () => Promise<ActivitySegment[]>
    onStateChange: (callback: (state: ActivityState) => void) => () => void
    onSegmentsChanged: (callback: () => void) => () => void
  }
  system: {
    openSettings: () => Promise<void>
  }
  projects: {
    getAll: () => Promise<Project[]>
  }
  entries: {
    getToday: () => Promise<TimeEntry[]>
  }
  auth: {
    getStatus: () => Promise<AuthStatus>
    registerDevice: (
      serverUrl?: string,
      deviceName?: string
    ) => Promise<{ success: boolean; deviceId?: string; error?: string }>
    loginWithToken: (
      token: string,
      serverUrl?: string
    ) => Promise<{ success: boolean; error?: string }>
    logout: () => Promise<{ success: boolean }>
    setServerUrl: (url: string) => Promise<void>
    onUnauthorized: (callback: () => void) => () => void
  }
  sync: {
    getState: () => Promise<SyncStateSnapshot>
    trigger: () => Promise<void>
    onStateChange: (callback: (state: SyncStateSnapshot) => void) => () => void
  }
  input: {
    getTodayTotals: () => Promise<InputTotals>
    getStatus: () => Promise<InputStatus>
    setEnabled: (enabled: boolean) => Promise<InputStatus>
    onStatsChanged: (callback: (stats: InputStats) => void) => () => void
  }

  // Compatibility methods
  startTimer: (projectId?: string | null) => Promise<TimerState>
  stopTimer: () => Promise<TimerState>
  getTimerState: () => Promise<TimerState>
  resumeTimer: () => Promise<TimerState>
  getRecoveryNotice: () => Promise<string | null>
  getProjects: () => Promise<Project[]>
  getTodayEntries: () => Promise<TimeEntry[]>
  getTodayActivity: () => Promise<ActivityLog[]>
  onActivityChanged: (callback: (state: ActivityState) => void) => () => void
}

declare global {
  interface Window {
    api: Api
  }
}
