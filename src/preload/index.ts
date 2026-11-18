// src/preload/index.ts
// Preload script that bridges the Main process and Renderer process securely.

import { contextBridge, ipcRenderer, IpcRendererEvent } from 'electron'

// Shape of the activity data sent across the IPC bridge
export interface ActivityData {
  appName: string
  title: string
  timestamp: string
}

// Type for the listener callback in the renderer
export type ActivityCallback = (activity: ActivityData) => void

// Secure API object exposed to the renderer window
const api = {
  /**
   * Subscribes to active window changes from the main process.
   * Returns an unsubscribe function so the renderer can clean up on unmount.
   */
  onActivityChanged: (callback: ActivityCallback): (() => void) => {
    // IPC listener wrapper
    const subscription = (_event: IpcRendererEvent, data: ActivityData): void => {
      callback(data)
    }

    ipcRenderer.on('activity-changed', subscription)

    // Return clean unsubscribe function
    return () => {
      ipcRenderer.removeListener('activity-changed', subscription)
    }
  }
}

// Expose ONLY the secure 'api' object in the renderer's window
if (process.contextIsolated) {
  try {
    contextBridge.exposeInMainWorld('api', api)
  } catch (error) {
    console.error('Failed to expose api via contextBridge:', error)
  }
} else {
  // Fallback if context isolation is disabled
  // @ts-ignore
  window.api = api
}
