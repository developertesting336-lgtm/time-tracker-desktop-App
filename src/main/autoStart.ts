// src/main/autoStart.ts
// Handles boot auto-start registration across Windows, macOS, and Linux.

import { app } from 'electron'
import * as path from 'path'
import * as fs from 'fs'
import * as os from 'os'
import { getSetting, setSetting } from './db'

const SETTINGS_KEY = 'start_on_login'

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
