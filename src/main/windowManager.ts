// src/main/windowManager.ts
// Centralized window management for single instance and close-to-tray lifecycle.

import { app, BrowserWindow, shell, nativeTheme } from 'electron'
import { join } from 'path'
import { is } from '@electron-toolkit/utils'
import { resumePollingImmediate, broadcastActivityState } from './activityPoller'
import { broadcastTimerState } from './timerService'
import { getAuthStatus } from './auth'
import { canAccessReports } from './reportsService'

let mainWindow: BrowserWindow | null = null
let dashboardWindow: BrowserWindow | null = null
let isQuitting = false

/**
 * Returns current isQuitting flag.
 */
export function isAppQuitting(): boolean {
  return isQuitting
}

/**
 * Sets isQuitting flag (called on explicit tray quit or before-quit).
 */
export function setIsAppQuitting(val: boolean): void {
  isQuitting = val
}

/**
 * Returns reference to current mainWindow.
 */
export function getMainWindow(): BrowserWindow | null {
  return mainWindow
}

/**
 * Creates the primary browser window.
 * @param showInitially Whether the window should be shown upon ready-to-show.
 */
export function createMainWindow(showInitially: boolean = true): BrowserWindow {
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (showInitially) {
      showMainWindow()
    }
    return mainWindow
  }

  nativeTheme.themeSource = 'dark'

  mainWindow = new BrowserWindow({
    title: 'Time Tracker',
    width: 1200,
    height: 800,
    minWidth: 900,
    minHeight: 600,
    backgroundColor: '#090a0f',
    show: false,
    autoHideMenuBar: true,
    ...(process.platform === 'linux' ? { icon: join(__dirname, '../../resources/icon.png') } : {}),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false
    }
  })

  mainWindow.on('ready-to-show', () => {
    if (showInitially && mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.show()
      mainWindow.focus()
    }
  })

  // When our window gains or loses focus, resume normal polling immediately
  mainWindow.on('focus', () => {
    resumePollingImmediate()
  })

  mainWindow.on('blur', () => {
    resumePollingImmediate()
  })

  // Close-to-tray: prevent default and hide window unless app is quitting
  mainWindow.on('close', (event) => {
    if (!isQuitting) {
      event.preventDefault()
      hideMainWindow()
      console.log('[windowManager] Window closed to background tray. Timer continues running.')
    }
  })

  mainWindow.on('closed', () => {
    mainWindow = null
  })

  mainWindow.webContents.setWindowOpenHandler((details) => {
    shell.openExternal(details.url)
    return { action: 'deny' }
  })

  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }

  return mainWindow
}

/**
 * Shows and focuses the main window (restores if minimized, shows if hidden, creates if destroyed).
 */
export function showMainWindow(): void {
  try {
    if (!mainWindow || mainWindow.isDestroyed()) {
      createMainWindow(true)
      return
    }

    if (process.platform === 'win32' || process.platform === 'linux') {
      mainWindow.setSkipTaskbar(false)
    }

    if (process.platform === 'darwin' && app.dock) {
      app.dock.show()
    }

    if (mainWindow.isMinimized()) {
      mainWindow.restore()
    }

    if (!mainWindow.isVisible()) {
      mainWindow.show()
    }

    mainWindow.focus()

    // Immediately push latest state snapshots to renderer upon showing
    broadcastTimerState()
    broadcastActivityState()
  } catch (err) {
    console.error('[windowManager] Error showing main window:', err)
  }
}

/**
 * Hides main window to system tray.
 */
export function hideMainWindow(): void {
  try {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.hide()

      if (process.platform === 'win32' || process.platform === 'linux') {
        mainWindow.setSkipTaskbar(true)
      }

      if (process.platform === 'darwin' && app.dock) {
        app.dock.hide()
      }
    }
  } catch (err) {
    console.error('[windowManager] Error hiding main window:', err)
  }
}

/**
 * Opens the Admin/Manager Reports Dashboard in a separate BrowserWindow.
 * Enforces role gate in main process.
 */
export function openDashboardWindow(): { opened: boolean; error?: string } {
  const status = getAuthStatus()
  if (!canAccessReports(status)) {
    return {
      opened: false,
      error: 'Forbidden: dashboard access requires admin or manager role.'
    }
  }

  if (dashboardWindow && !dashboardWindow.isDestroyed()) {
    if (dashboardWindow.isMinimized()) {
      dashboardWindow.restore()
    }
    dashboardWindow.show()
    dashboardWindow.focus()
    return { opened: true }
  }

  nativeTheme.themeSource = 'dark'

  dashboardWindow = new BrowserWindow({
    title: 'Time Tracker — Dashboard',
    width: 1280,
    height: 860,
    minWidth: 960,
    minHeight: 640,
    backgroundColor: '#090a0f',
    show: false,
    autoHideMenuBar: true,
    ...(process.platform === 'linux' ? { icon: join(__dirname, '../../resources/icon.png') } : {}),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false
    }
  })

  dashboardWindow.on('ready-to-show', () => {
    if (dashboardWindow && !dashboardWindow.isDestroyed()) {
      dashboardWindow.show()
      dashboardWindow.focus()
    }
  })

  dashboardWindow.on('closed', () => {
    dashboardWindow = null
  })

  dashboardWindow.webContents.setWindowOpenHandler((details) => {
    shell.openExternal(details.url)
    return { action: 'deny' }
  })

  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    const baseUrl = process.env['ELECTRON_RENDERER_URL']
    const sep = baseUrl.includes('?') ? '&' : '?'
    dashboardWindow.loadURL(`${baseUrl}${sep}view=dashboard`)
  } else {
    dashboardWindow.loadFile(join(__dirname, '../renderer/index.html'), {
      query: { view: 'dashboard' }
    })
  }

  return { opened: true }
}

export function closeDashboardWindow(): void {
  if (dashboardWindow && !dashboardWindow.isDestroyed()) {
    dashboardWindow.close()
  }
  dashboardWindow = null
}
