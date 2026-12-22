// src/main/autoStart.ts
// Handles boot auto-start registration across Windows, macOS, and Linux.

import { app } from 'electron'
import { spawn } from 'node:child_process'
import * as path from 'path'
import * as fs from 'fs'
import * as os from 'os'
import { getSetting, setSetting } from './db'

const SETTINGS_KEY = 'start_on_login'
export const TRAY_QUIT_RELAUNCH_DELAY_SEC = 300

/**
 * Checks whether auto-start on boot is enabled by user preference (default true).
 */
export function isAutoStartEnabled(): boolean {
  try {
    return getSetting(SETTINGS_KEY, 'true') === 'true'
  } catch (err) {
    console.error('[autoStart] Error reading auto-start setting:', err)
    return true
  }
}

/**
 * Sets auto-start on boot and updates OS settings.
 * Only enables OS-level login item when app is packaged.
 */
export function setAutoStart(enabled: boolean): void {
  try {
    setSetting(SETTINGS_KEY, enabled ? 'true' : 'false')

    if (process.platform === 'win32' || process.platform === 'darwin') {
      if (app.isPackaged) {
        app.setLoginItemSettings({
          openAtLogin: enabled,
          args: ['--hidden']
        })
        console.log(`[autoStart] setLoginItemSettings openAtLogin: ${enabled}`)
      } else {
        console.log('[autoStart] Unpackaged dev build: skipping system setLoginItemSettings.')
      }
      return
    }

    if (process.platform === 'linux') {
      const autostartDir = path.join(os.homedir(), '.config', 'autostart')
      const desktopFile = path.join(autostartDir, `${app.getName() || 'time-tracker'}.desktop`)

      if (enabled) {
        fs.mkdirSync(autostartDir, { recursive: true })
        const desktopContent = [
          '[Desktop Entry]',
          'Type=Application',
          'Version=1.0',
          'Name=Time Tracker',
          'Comment=Time Tracker background service',
          `Exec="${process.execPath}" --hidden`,
          'StartupNotify=false',
          'Terminal=false',
          ''
        ].join('\n')
        fs.writeFileSync(desktopFile, desktopContent, 'utf8')
        console.log('[autoStart] Created Linux autostart desktop entry.')
      } else {
        if (fs.existsSync(desktopFile)) {
          fs.unlinkSync(desktopFile)
          console.log('[autoStart] Removed Linux autostart desktop entry.')
        }
      }
    }
  } catch (err) {
    console.error('[autoStart] Failed to update auto-start configuration:', err)
  }
}

/**
 * Initializes auto-start registration on app ready based on stored preference.
 */
export function initAutoStart(): void {
  try {
    const enabled = isAutoStartEnabled()
    setAutoStart(enabled)
  } catch (err) {
    console.error('[autoStart] Error initializing auto-start:', err)
  }
}

/**
 * Checks if the application was launched with --hidden or opened at login.
 */
export function shouldStartHidden(): boolean {
  try {
    if (process.argv.includes('--hidden')) {
      return true
    }
    const loginItem = app.getLoginItemSettings()
    return Boolean(loginItem.wasOpenedAtLogin)
  } catch (err) {
    console.error('[autoStart] Error checking hidden launch args:', err)
    return false
  }
}

/**
 * Schedules a detached, hidden relaunch of the packaged app after `delaySeconds`
 * (default 5 minutes) so background services like manual screenshots resume if
 * the user quits from the system tray.
 */
export function scheduleBackgroundRelaunch(
  delaySeconds: number = TRAY_QUIT_RELAUNCH_DELAY_SEC,
  options?: {
    isPackaged?: boolean
    platform?: NodeJS.Platform
    execPath?: string
    spawnFn?: typeof spawn
  }
): boolean {
  try {
    const packaged = options?.isPackaged ?? app.isPackaged
    if (!packaged) {
      return false
    }

    const platform = options?.platform ?? process.platform
    const execPath = options?.execPath ?? process.execPath
    const spawnFn = options?.spawnFn ?? spawn
    const safeDelay = Math.max(1, Math.min(3600, Math.floor(delaySeconds)))

    if (platform === 'win32') {
      const escapedExe = execPath.replace(/'/g, "''")
      const psCommand = `Start-Sleep -Seconds ${safeDelay}; if (Test-Path -LiteralPath '${escapedExe}') { Start-Process -FilePath '${escapedExe}' -ArgumentList '--hidden' }`
      const child = spawnFn(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', psCommand],
        {
          detached: true,
          windowsHide: true,
          stdio: 'ignore'
        }
      )
      child.unref()
      return true
    }

    const child = spawnFn(
      '/bin/sh',
      [
        '-c',
        'sleep "$1" && [ -x "$2" ] && "$2" --hidden >/dev/null 2>&1 &',
        '_',
        String(safeDelay),
        execPath
      ],
      {
        detached: true,
        stdio: 'ignore'
      }
    )
    child.unref()
    return true
  } catch (err) {
    console.error('[autoStart] Failed to schedule background relaunch:', err)
    return false
  }
}
