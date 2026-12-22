// src/main/windowManager.ts
// Centralized window management for single instance and close-to-tray lifecycle.

import { app, BrowserWindow, shell, nativeTheme } from 'electron'
import { existsSync } from 'fs'
import { join } from 'path'
import { is } from '@electron-toolkit/utils'
import { resumePollingImmediate, broadcastActivityState } from './activityPoller'
import { broadcastTimerState } from './timerService'
import { getAuthStatus } from './auth'

let mainWindow: BrowserWindow | null = null
let isQuitting = false

function getWindowDimensionsForRole(): {
  width: number
  height: number
  minWidth: number
  minHeight: number
} {
  const status = getAuthStatus()
  const isAdminOrManager =
    status.authenticated &&
    (status.user?.role === 'super_admin' ||
      status.user?.role === 'admin' ||
      status.user?.role === 'manager')

  if (isAdminOrManager) {
    return { width: 1200, height: 760, minWidth: 960, minHeight: 640 }
  }
  return { width: 1200, height: 800, minWidth: 900, minHeight: 600 }
}

export function syncMainWindowSizeForRole(): void {
  if (!mainWindow || mainWindow.isDestroyed()) return
  const dims = getWindowDimensionsForRole()
  mainWindow.setMinimumSize(dims.minWidth, dims.minHeight)
  if (!mainWindow.isMaximized() && !mainWindow.isFullScreen()) {
    mainWindow.setSize(dims.width, dims.height)
  }
}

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
function resolveWindowIconPath(): string | undefined {
  const candidates = [
    join(process.resourcesPath, 'app.asar.unpacked', 'resources', 'icon.png'),
    join(process.resourcesPath, 'resources', 'icon.png'),
    join(process.resourcesPath, 'icon.png'),
    join(app.getAppPath(), 'resources', 'icon.png'),
    join(__dirname, '../../resources/icon.png')
  ]
  return candidates.find((p) => existsSync(p))
}

export function createMainWindow(showInitially: boolean = true): BrowserWindow {
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (showInitially) {
      showMainWindow()
    }
    return mainWindow
  }

  nativeTheme.themeSource = 'dark'
  const dims = getWindowDimensionsForRole()

  const windowIcon = resolveWindowIconPath()

  mainWindow = new BrowserWindow({
    title: 'Time Tracker',
    width: dims.width,
    height: dims.height,
    minWidth: dims.minWidth,
    minHeight: dims.minHeight,
    backgroundColor: '#090a0f',
    show: false,
    skipTaskbar: !showInitially,
    autoHideMenuBar: true,
    ...(windowIcon ? { icon: windowIcon } : {}),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false
    }
  })

  mainWindow.on('ready-to-show', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return
    if (showInitially) {
      showMainWindow()
    } else if (process.platform === 'win32' || process.platform === 'linux') {
      mainWindow.setSkipTaskbar(true)
    }
  })

  if (!showInitially && process.platform === 'darwin' && app.dock) {
    app.dock.hide()
  }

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
