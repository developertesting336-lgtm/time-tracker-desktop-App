// src/preload/index.ts
// Preload script exposing ONLY specific, typed, named functions via contextBridge.

import { contextBridge, ipcRenderer, IpcRendererEvent } from 'electron'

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

// Named, strictly validated API bridge
const api = {
  // Timer Service
  timer: {
    start: (projectId?: string | null): Promise<TimerState> =>
      ipcRenderer.invoke('timer:start', projectId),
    pause: (reason: PauseReason = 'manual'): Promise<TimerState> =>
      ipcRenderer.invoke('timer:pause', reason),
    resume: (): Promise<TimerState> =>
      ipcRenderer.invoke('timer:resume'),
    stop: (): Promise<TimerState> => ipcRenderer.invoke('timer:stop'),
    getState: (): Promise<TimerState> => ipcRenderer.invoke('timer:getState'),
    getRecoveryNotice: (): Promise<string | null> =>
      ipcRenderer.invoke('timer:getRecoveryNotice'),
    onTimerUpdate: (callback: (state: TimerState) => void): (() => void) => {
      const listener = (_: IpcRendererEvent, state: TimerState): void => callback(state)
      ipcRenderer.on('timer:stateChanged', listener)
      return () => {
        ipcRenderer.removeListener('timer:stateChanged', listener)
      }
    }
  },

  // Activity Tracking & State Machine
  activity: {
    getState: (): Promise<ActivityState> => ipcRenderer.invoke('activity:getState'),
    getToday: (): Promise<ActivityLog[]> => ipcRenderer.invoke('activity:getToday'),
    getTodaySegments: (): Promise<ActivitySegment[]> =>
      ipcRenderer.invoke('activity:getTodaySegments'),
    onStateChange: (callback: (state: ActivityState) => void): (() => void) => {
      const listener = (_: IpcRendererEvent, state: ActivityState): void => callback(state)
      ipcRenderer.on('activity:stateChanged', listener)
      return () => {
        ipcRenderer.removeListener('activity:stateChanged', listener)
      }
    },
    onSegmentsChanged: (callback: () => void): (() => void) => {
      const listener = (): void => callback()
      ipcRenderer.on('activity:segmentsChanged', listener)
      return () => {
        ipcRenderer.removeListener('activity:segmentsChanged', listener)
      }
    }
  },

  // System actions
  system: {
    openSettings: (): Promise<void> => ipcRenderer.invoke('system:openSettings')
  },

  // Projects & Entries
  projects: {
    getAll: (): Promise<Project[]> => ipcRenderer.invoke('projects:getAll')
  },
  entries: {
    getToday: (): Promise<TimeEntry[]> => ipcRenderer.invoke('entries:getToday')
  },

  // Auth & Sync
  auth: {
    getStatus: (): Promise<AuthStatus> => ipcRenderer.invoke('auth:getStatus'),
    registerDevice: (
      serverUrl?: string,
      deviceName?: string
    ): Promise<{ success: boolean; deviceId?: string; error?: string }> =>
      ipcRenderer.invoke('auth:registerDevice', serverUrl, deviceName),
    loginWithToken: (
      token: string,
      serverUrl?: string
    ): Promise<{ success: boolean; error?: string }> =>
      ipcRenderer.invoke('auth:loginWithToken', token, serverUrl),
    logout: (): Promise<{ success: boolean }> => ipcRenderer.invoke('auth:logout'),
    setServerUrl: (url: string): Promise<void> => ipcRenderer.invoke('auth:setServerUrl', url),
    onUnauthorized: (callback: () => void): (() => void) => {
      const listener = (): void => callback()
      ipcRenderer.on('auth:unauthorized', listener)
      return () => {
        ipcRenderer.removeListener('auth:unauthorized', listener)
      }
    }
  },
  sync: {
    getState: (): Promise<SyncStateSnapshot> => ipcRenderer.invoke('sync:getState'),
    trigger: (): Promise<void> => ipcRenderer.invoke('sync:trigger'),
    onStateChange: (callback: (state: SyncStateSnapshot) => void): (() => void) => {
      const listener = (_: IpcRendererEvent, state: SyncStateSnapshot): void => callback(state)
      ipcRenderer.on('sync:stateChanged', listener)
      return () => {
        ipcRenderer.removeListener('sync:stateChanged', listener)
      }
    }
  },

  // Input Tracking (opt-in, privacy-safe counts only)
  input: {
    getTodayTotals: (): Promise<InputTotals> => ipcRenderer.invoke('input:getTodayTotals'),
    getStatus: (): Promise<InputStatus> => ipcRenderer.invoke('input:getStatus'),
    setEnabled: (enabled: boolean): Promise<InputStatus> =>
      ipcRenderer.invoke('input:setEnabled', enabled),
    onStatsChanged: (callback: (stats: InputStats) => void): (() => void) => {
      const listener = (_: IpcRendererEvent, stats: InputStats): void => callback(stats)
      ipcRenderer.on('input:statsChanged', listener)
      return () => {
        ipcRenderer.removeListener('input:statsChanged', listener)
      }
    }
  },

  // Backward compatibility flat functions
  startTimer: (projectId?: string | null): Promise<TimerState> =>
    ipcRenderer.invoke('timer:start', projectId),
  stopTimer: (): Promise<TimerState> => ipcRenderer.invoke('timer:stop'),
  getTimerState: (): Promise<TimerState> => ipcRenderer.invoke('timer:getState'),
  resumeTimer: (): Promise<TimerState> => ipcRenderer.invoke('timer:resume'),
  getRecoveryNotice: (): Promise<string | null> =>
    ipcRenderer.invoke('timer:getRecoveryNotice'),
  getProjects: (): Promise<Project[]> => ipcRenderer.invoke('projects:getAll'),
  getTodayEntries: (): Promise<TimeEntry[]> => ipcRenderer.invoke('entries:getToday'),
  getTodayActivity: (): Promise<ActivityLog[]> => ipcRenderer.invoke('activity:getToday'),
  onActivityChanged: (callback: (state: ActivityState) => void): (() => void) => {
    const listener = (_: IpcRendererEvent, state: ActivityState): void => callback(state)
    ipcRenderer.on('activity:stateChanged', listener)
    ipcRenderer.on('activity-changed', listener)
    return () => {
      ipcRenderer.removeListener('activity:stateChanged', listener)
      ipcRenderer.removeListener('activity-changed', listener)
    }
  }
}

// Expose in main world via contextBridge
if (process.contextIsolated) {
  try {
    contextBridge.exposeInMainWorld('api', api)
  } catch (error) {
    console.error('[Preload] Failed to expose api via contextBridge:', error)
  }
} else {
  // @ts-ignore
  window.api = api
}
