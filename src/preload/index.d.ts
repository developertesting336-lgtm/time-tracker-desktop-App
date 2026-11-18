// src/preload/index.d.ts
// Type definitions for the secure window.api exposed via preload.

export interface ActivityData {
  appName: string
  title: string
  timestamp: string
}

export interface Api {
  onActivityChanged: (callback: (activity: ActivityData) => void) => () => void
}

declare global {
  interface Window {
    api: Api
  }
}
