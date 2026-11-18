import { app, shell, BrowserWindow, ipcMain } from 'electron'
import { join } from 'path'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'
import icon from '../../resources/icon.png?asset'
import { startActivityPoller, stopActivityPoller } from './activityPoller'
import {
  initTimerService,
  startTimer,
  stopTimer,
  resumeTimer,
  getCurrentTimerState,
  getRecoveryNotice,
  handleActivityChange
} from './timerService'
import { startIdleService, stopIdleService } from './idleService'
import {
  getProjects,
  getTodayEntries,
  getTodayActivity,
  getUserSettings,
  setIdleThreshold
} from './db'

// Reference to the main browser window
let mainWindow: BrowserWindow | null = null

function createWindow(): void {
  mainWindow = new BrowserWindow({
    title: 'Time Tracker',
    width: 960,
    height: 720,
    show: false,
    autoHideMenuBar: true,
    ...(process.platform === 'linux' ? { icon } : {}),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false,
      contextIsolation: true,
      nodeIntegration: false
    }
  })

  mainWindow.on('ready-to-show', () => {
    mainWindow?.show()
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
}

app.whenReady().then(async () => {
  electronApp.setAppUserModelId('com.electron')

  app.on('browser-window-created', (_, window) => {
    optimizer.watchWindowShortcuts(window)
  })

  // Initialize SQLite database and evaluate quit/reboot recovery
  initTimerService()

  // -----------------------------------------------------------
  // Register IPC handlers with strict main-process validation
  // -----------------------------------------------------------

  // Projects
  ipcMain.handle('projects:getAll', async () => {
    return getProjects()
  })

  // Timer Actions
  ipcMain.handle('timer:start', async (_event, projectId?: unknown) => {
    if (projectId !== undefined && projectId !== null && typeof projectId !== 'string') {
      throw new Error('Invalid projectId: expected string or null/undefined')
    }
    return startTimer((projectId as string | null) ?? null)
  })

  ipcMain.handle('timer:stop', async () => {
    return stopTimer()
  })

  ipcMain.handle('timer:getState', async () => {
    return getCurrentTimerState()
  })

  ipcMain.handle(
    'timer:resume',
    async (_event, args: { lastEntryId: string; keepIdle: boolean; idleSeconds?: number }) => {
      if (!args || typeof args.lastEntryId !== 'string') {
        throw new Error('Invalid resume arguments')
      }
      return resumeTimer(args.lastEntryId, Boolean(args.keepIdle), args.idleSeconds ?? 0)
    }
  )

  ipcMain.handle('timer:getRecoveryNotice', async () => {
    return getRecoveryNotice()
  })

  // Settings
  ipcMain.handle('settings:get', async () => {
    return getUserSettings()
  })

  ipcMain.handle('settings:setIdleThreshold', async (_event, seconds: unknown) => {
    if (typeof seconds !== 'number' || isNaN(seconds)) {
      throw new Error('Invalid idle threshold: expected a valid number')
    }
    return setIdleThreshold(seconds)
  })

  // Entries & Activities
  ipcMain.handle('entries:getToday', async () => {
    return getTodayEntries()
  })

  ipcMain.handle('activity:getToday', async () => {
    return getTodayActivity()
  })

  createWindow()

  // Start polling active window: saves to SQLite + pushes changes to renderer
  startActivityPoller((data) => {
    handleActivityChange(data)

    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('activity-changed', data)
    }
  })

  // Start idle detection service
  startIdleService((idleData) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('idle-paused', idleData)
    }
  })

  app.on('activate', function () {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})

app.on('will-quit', () => {
  stopActivityPoller()
  stopIdleService()
})
