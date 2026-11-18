// src/preload/index.ts
// Preload script exposing a secure, typed IPC bridge to the renderer.

import { contextBridge, ipcRenderer, IpcRendererEvent } from 'electron'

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

// Custom API object strictly wrapping specific ipcRenderer calls
const api = {
  // Timer Actions
  startTimer: (projectId?: string | null): Promise<TimeEntry> => {
    return ipcRenderer.invoke('timer:start', projectId)
  },

  stopTimer: (): Promise<TimeEntry | null> => {
    return ipcRenderer.invoke('timer:stop')
  },

  getTimerState: (): Promise<TimeEntry | null> => {
    return ipcRenderer.invoke('timer:getState')
  },

  resumeTimer: (
    lastEntryId: string,
    keepIdle: boolean,
    idleSeconds: number = 0
  ): Promise<TimeEntry> => {
    return ipcRenderer.invoke('timer:resume', { lastEntryId, keepIdle, idleSeconds })
  },

  getRecoveryNotice: (): Promise<string | null> => {
    return ipcRenderer.invoke('timer:getRecoveryNotice')
  },

  // Settings
  getSettings: (): Promise<UserSettings> => {
    return ipcRenderer.invoke('settings:get')
  },

  setIdleThreshold: (seconds: number): Promise<number> => {
    return ipcRenderer.invoke('settings:setIdleThreshold', seconds)
  },

  // Database Queries
  getProjects: (): Promise<Project[]> => {
    return ipcRenderer.invoke('projects:getAll')
  },

  getTodayEntries: (): Promise<TimeEntry[]> => {
    return ipcRenderer.invoke('entries:getToday')
  },

  getTodayActivity: (): Promise<ActivityLog[]> => {
    return ipcRenderer.invoke('activity:getToday')
  },

  // Event Subscriptions with clean unmount functions
  onActivityChanged: (callback: (activity: ActivityData) => void): (() => void) => {
    const subscription = (_event: IpcRendererEvent, data: ActivityData): void => {
      callback(data)
    }
    ipcRenderer.on('activity-changed', subscription)
    return () => {
      ipcRenderer.removeListener('activity-changed', subscription)
    }
  },

  onIdlePaused: (callback: (data: IdlePausedData) => void): (() => void) => {
    const subscription = (_event: IpcRendererEvent, data: IdlePausedData): void => {
      callback(data)
    }
    ipcRenderer.on('idle-paused', subscription)
    return () => {
      ipcRenderer.removeListener('idle-paused', subscription)
    }
  }
}

// Expose ONLY the secure api object in main world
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
