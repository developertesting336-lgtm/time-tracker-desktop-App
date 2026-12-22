// src/main/tray.ts
// System tray management, status tooltip, and tray context menu.

import { app, Tray, Menu, nativeImage, dialog, NativeImage } from 'electron'
import * as path from 'path'
import * as fs from 'fs'
import {
  TimerState,
  getTimerState,
  pauseTimer,
  resumeTimer,
  calculateElapsedSeconds,
  onTimerStateChange,
  flushTimerService
} from './timerService'
import { closeDb } from './db'
import { stopActivityPoller } from './activityPoller'
import { stopPresenceService } from './services/presence'
import { stopSyncWorker } from './syncWorker'
import { showMainWindow, getMainWindow, setIsAppQuitting } from './windowManager'
import { isAutoStartEnabled, scheduleBackgroundRelaunch, setAutoStart } from './autoStart'

// Module-level reference so the tray is never garbage collected
let tray: Tray | null = null
let unsubscribeTimerState: (() => void) | null = null
let elapsedRefreshInterval: NodeJS.Timeout | null = null

/**
 * Formats seconds as HH:MM:SS.
 */
export function formatDuration(seconds: number): string {
  const hrs = Math.floor(seconds / 3600)
  const mins = Math.floor((seconds % 3600) / 60)
  const secs = seconds % 60
  return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
}

/**
 * Returns formatted status line for tray menu and tooltip.
 */
export function getTrayStatusText(state: TimerState): string {
  if (state.status === 'running') {
    const elapsedSec = calculateElapsedSeconds(state)
    return `Running: ${formatDuration(elapsedSec)}`
  }

  if (state.status === 'paused') {
    let reason = 'manual'
    if (state.pauseReason === 'locked') reason = 'screen locked'
    else if (state.pauseReason === 'idle') reason = 'idle'
    else if (state.pauseReason === 'sleep') reason = 'sleep'
    else if (state.pauseReason === 'manual') reason = 'manual'
    return `Paused: ${reason}`
  }

  return 'No active timer'
}

/**
 * Resolves the platform-specific tray icon path across dev and packaged distributions.
 */
function resolveTrayIcon(): NativeImage {
  try {
    const candidates: string[] = []

    if (process.platform === 'darwin') {
      candidates.push(
        path.join(process.resourcesPath, 'app.asar.unpacked', 'resources', 'iconTemplate.png'),
        path.join(process.resourcesPath, 'resources', 'iconTemplate.png'),
        path.join(process.resourcesPath, 'iconTemplate.png'),
        path.join(app.getAppPath(), 'resources', 'iconTemplate.png'),
        path.join(__dirname, '../../resources/iconTemplate.png')
      )
    } else {
      candidates.push(
        path.join(process.resourcesPath, 'app.asar.unpacked', 'resources', 'icon.png'),
        path.join(process.resourcesPath, 'resources', 'icon.png'),
        path.join(process.resourcesPath, 'icon.png'),
        path.join(app.getAppPath(), 'resources', 'icon.png'),
        path.join(__dirname, '../../resources/icon.png')
      )
    }

    // Fallbacks
    candidates.push(
      path.join(app.getAppPath(), 'resources', 'icon.png'),
      path.join(__dirname, '../../resources/icon.png')
    )

    for (const filePath of candidates) {
      if (fs.existsSync(filePath)) {
        const image = nativeImage.createFromPath(filePath)
        if (!image.isEmpty()) {
          if (process.platform === 'darwin') {
            image.setTemplateImage(true)
          }
          return image
        }
      }
    }

    console.warn('[tray] Tray icon not found at expected paths, using empty fallback image.')
  } catch (err) {
    console.error('[tray] Error resolving tray icon:', err)
  }

  return nativeImage.createEmpty()
}

/**
 * Prompts user if timer is running before quitting, then performs atomic shutdown.
 */
function handleTrayQuit(): void {
  try {
    const state = getTimerState()
    if (state.status === 'running') {
      const win = getMainWindow()
      const boxOptions = {
        type: 'question' as const,
        buttons: ['Quit and Stop Tracking', 'Cancel'],
        defaultId: 1,
        cancelId: 1,
        title: 'Quit Time Tracker',
        message: 'A timer is running. Quit and stop tracking?'
      }
      const choice = win && !win.isDestroyed()
        ? dialog.showMessageBoxSync(win, boxOptions)
        : dialog.showMessageBoxSync(boxOptions)

      if (choice !== 0) {
        return
      }
    }

    setIsAppQuitting(true)
    stopSyncWorker()
    flushTimerService()
    stopActivityPoller()
    stopPresenceService()
    destroyTray()
    try {
      closeDb()
    } catch (err) {
      console.error('[tray] Error closing SQLite database on tray quit:', err)
    }
    scheduleBackgroundRelaunch()
    app.quit()
  } catch (err) {
    console.error('[tray] Error during tray quit:', err)
    setIsAppQuitting(true)
    scheduleBackgroundRelaunch()
    app.quit()
  }
}

/**
 * Constructs and sets the Tray context menu based on current TimerState.
 */
function updateTrayMenu(state: TimerState): void {
  if (!tray || tray.isDestroyed()) return

  try {
    const statusText = getTrayStatusText(state)
    tray.setToolTip(`Time Tracker - Running in background (${statusText})`)

    const isRunning = state.status === 'running'
    const isPaused = state.status === 'paused'
    const hasActiveSession = isRunning || isPaused

    const contextMenu = Menu.buildFromTemplate([
      {
        label: 'Running in background',
        enabled: false
      },
      {
        label: statusText,
        enabled: false
      },
      { type: 'separator' },
      {
        label: 'Show App',
        click: () => {
          showMainWindow()
        }
      },
      {
        label: isPaused ? 'Resume' : 'Pause',
        enabled: hasActiveSession,
        click: () => {
          if (isRunning) {
            pauseTimer('manual')
          } else if (isPaused) {
            resumeTimer()
          }
        }
      },
      { type: 'separator' },
      {
        label: 'Start on login',
        type: 'checkbox',
        checked: isAutoStartEnabled(),
        click: (menuItem) => {
          setAutoStart(menuItem.checked)
        }
      },
      { type: 'separator' },
      {
        label: 'Quit',
        click: () => {
          handleTrayQuit()
        }
      }
    ])

    tray.setContextMenu(contextMenu)
  } catch (err) {
    console.error('[tray] Error updating tray menu:', err)
  }
}

/**
 * Creates and initializes the system tray.
 */
export function initTray(): Tray | null {
  if (tray) return tray

  try {
    const iconImage = resolveTrayIcon()
    tray = new Tray(iconImage)

    // Left click on Windows / Linux focuses or shows main window
    tray.on('click', () => {
      if (process.platform !== 'darwin') {
        showMainWindow()
      }
    })

    const initialState = getTimerState()
    updateTrayMenu(initialState)

    // Listen for state transitions (rebuild menu on status or reason change)
    let lastStatus = initialState.status
    let lastReason = initialState.pauseReason

    unsubscribeTimerState = onTimerStateChange((newState) => {
      if (newState.status !== lastStatus || newState.pauseReason !== lastReason) {
        lastStatus = newState.status
        lastReason = newState.pauseReason
        updateTrayMenu(newState)

        // Manage 30-second elapsed refresher while running
        if (newState.status === 'running') {
          if (!elapsedRefreshInterval) {
            elapsedRefreshInterval = setInterval(() => {
              updateTrayMenu(getTimerState())
            }, 30000)
          }
        } else {
          if (elapsedRefreshInterval) {
            clearInterval(elapsedRefreshInterval)
            elapsedRefreshInterval = null
          }
        }
      }
    })

    // If initial state was running, start the 30-second interval
    if (initialState.status === 'running' && !elapsedRefreshInterval) {
      elapsedRefreshInterval = setInterval(() => {
        updateTrayMenu(getTimerState())
      }, 30000)
    }

    console.log('[tray] System tray initialized.')
    return tray
  } catch (err) {
    console.error('[tray] Failed to initialize system tray:', err)
    return null
  }
}

/**
 * Cleans up and destroys the tray instance.
 */
export function destroyTray(): void {
  if (elapsedRefreshInterval) {
    clearInterval(elapsedRefreshInterval)
    elapsedRefreshInterval = null
  }

  if (unsubscribeTimerState) {
    unsubscribeTimerState()
    unsubscribeTimerState = null
  }

  if (tray) {
    try {
      tray.destroy()
    } catch (err) {
      console.error('[tray] Error destroying tray:', err)
    }
    tray = null
  }
}
