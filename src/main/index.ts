import { app, shell, BrowserWindow, ipcMain } from 'electron'
import { join } from 'path'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'
import icon from '../../resources/icon.png?asset'
import { startActivityPoller, stopActivityPoller } from './activityPoller'
import {
  initTimerService,
  startTimer,
  stopTimer,
  getCurrentTimerState,
  handleActivityChange
} from './timerService'
import { startIdleService, stopIdleService } from './idleService'
import { getProjects, getTodayEntries, getTodayActivity } from './db'

// Reference to the main browser window
let mainWindow: BrowserWindow | null = null

function createWindow(): void {
  // Create the browser window.
  mainWindow = new BrowserWindow({
    title: 'Time Tracker',
    width: 900,
    height: 670,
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

  // HMR for renderer based on electron-vite cli.
  // Load the remote URL for development or the local html file for production.
  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

// This method will be called when Electron has finished
// initialization and is ready to create browser windows.
app.whenReady().then(async () => {
  // Set app user model id for windows
  electronApp.setAppUserModelId('com.electron')

  // Default open or close DevTools by F12 in development
  // and ignore CommandOrControl + R in production.
  app.on('browser-window-created', (_, window) => {
    optimizer.watchWindowShortcuts(window)
  })

  // Initialize SQLite database and resume previous timer if still open
  initTimerService()

  // Register IPC handlers (ipcMain.handle) with input validation
  ipcMain.handle('projects:getAll', async () => {
    return getProjects()
  })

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

  ipcMain.handle('entries:getToday', async () => {
    return getTodayEntries()
  })

  ipcMain.handle('activity:getToday', async () => {
    return getTodayActivity()
  })

  createWindow()

  // Start polling active window and save changes to DB + notify renderer
  startActivityPoller((data) => {
    // 1. Record activity to SQLite database linked to current timer
    handleActivityChange(data)

    // 2. Notify renderer window if alive
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('activity-changed', data)
    }
  })

  // Start system idle detection (every 10 seconds)
  startIdleService((idleData) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('idle-paused', idleData)
    }
  })

  app.on('activate', function () {
    // On macOS it's common to re-create a window in the app when the
    // dock icon is clicked and there are no other windows open.
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

// Quit when all windows are closed, except on macOS.
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})

// Clean up background timers and listeners on quit
app.on('will-quit', () => {
  stopActivityPoller()
  stopIdleService()
})
