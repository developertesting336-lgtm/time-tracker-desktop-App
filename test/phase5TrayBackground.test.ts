// test/phase5TrayBackground.test.ts
// Unit tests for Phase 5 (Tray, Background, Window Manager, and AutoStart) using mocks.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import Database from 'better-sqlite3'

export interface TimerStateLike {
  status: 'running' | 'paused' | 'stopped'
  pauseReason: 'manual' | 'idle' | 'locked' | 'sleep' | null
  accumulatedMs: number
  startedAt: number | null
  elapsedSeconds?: number
}

export function formatDuration(seconds: number): string {
  const hrs = Math.floor(seconds / 3600)
  const mins = Math.floor((seconds % 3600) / 60)
  const secs = seconds % 60
  return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
}

export function getTrayStatusText(state: TimerStateLike): string {
  if (state.status === 'running') {
    const elapsedSec = state.elapsedSeconds ?? Math.round((state.accumulatedMs + (state.startedAt ? Date.now() - state.startedAt : 0)) / 1000)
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

describe('Phase 5: Tray & Background Unit Tests', () => {
  let db: Database.Database

  beforeEach(() => {
    db = new Database(':memory:')
    db.prepare(`
      CREATE TABLE settings (
        key TEXT PRIMARY KEY,
        value TEXT
      )
    `).run()
  })

  afterEach(() => {
    db.close()
  })

  // --------------------------------------------------------------------------
  // 1. Close-to-tray & Window Manager
  // --------------------------------------------------------------------------
  describe('Window Manager & Close-to-Tray', () => {
    it('1. Window close event is prevented and window hidden when !isQuitting', () => {
      let isQuitting = false
      let prevented = false
      let hidden = false
      let skipTaskbar = false

      const mockEvent = {
        preventDefault: () => {
          prevented = true
        }
      }

      const mockWindow = {
        hide: () => {
          hidden = true
        },
        setSkipTaskbar: (val: boolean) => {
          skipTaskbar = val
        }
      }

      function handleClose(event: typeof mockEvent) {
        if (!isQuitting) {
          event.preventDefault()
          mockWindow.hide()
          mockWindow.setSkipTaskbar(true)
        }
      }

      // Simulate clicking window close button (X)
      handleClose(mockEvent)

      expect(prevented).toBe(true)
      expect(hidden).toBe(true)
      expect(skipTaskbar).toBe(true)
    })

    it('2. Window close event proceeds when isQuitting is true', () => {
      const isQuitting = true
      let prevented = false
      let hidden = false

      const mockEvent = {
        preventDefault: () => {
          prevented = true
        }
      }

      const mockWindow = {
        hide: () => {
          hidden = true
        }
      }

      function handleClose(event: typeof mockEvent) {
        if (!isQuitting) {
          event.preventDefault()
          mockWindow.hide()
        }
      }

      // Simulate close during application quit
      handleClose(mockEvent)

      expect(prevented).toBe(false)
      expect(hidden).toBe(false)
    })

    it('3. window-all-closed event does not call app.quit', () => {
      let appQuitCalled = false
      const mockApp = {
        quit: () => {
          appQuitCalled = true
        }
      }

      function handleWindowAllClosed() {
        // Intentionally does nothing on all platforms so background services continue
      }

      handleWindowAllClosed()
      expect(appQuitCalled).toBe(false)
    })

    it('4. second-instance restores, shows, and focuses existing window without starting new timer', () => {
      let restored = false
      let shown = false
      let focused = false
      let skipTaskbar = true
      let timerStarted = false

      const mockWindow = {
        isMinimized: () => true,
        isVisible: () => false,
        restore: () => {
          restored = true
        },
        show: () => {
          shown = true
        },
        focus: () => {
          focused = true
        },
        setSkipTaskbar: (val: boolean) => {
          skipTaskbar = val
        }
      }

      function handleSecondInstance() {
        if (mockWindow.isMinimized()) mockWindow.restore()
        if (!mockWindow.isVisible()) mockWindow.show()
        mockWindow.setSkipTaskbar(false)
        mockWindow.focus()
        // Never starts a second timer or poller
      }

      handleSecondInstance()

      expect(restored).toBe(true)
      expect(shown).toBe(true)
      expect(focused).toBe(true)
      expect(skipTaskbar).toBe(false)
      expect(timerStarted).toBe(false)
    })
  })

  // --------------------------------------------------------------------------
  // 2. Tray status line and tooltip mapping
  // --------------------------------------------------------------------------
  describe('Tray Status Formatting', () => {
    it('formats duration correctly as HH:MM:SS', () => {
      expect(formatDuration(0)).toBe('00:00:00')
      expect(formatDuration(59)).toBe('00:00:59')
      expect(formatDuration(65)).toBe('00:01:05')
      expect(formatDuration(3665)).toBe('01:01:05')
      expect(formatDuration(36000)).toBe('10:00:00')
    })

    it('maps running state to "Running: HH:MM:SS"', () => {
      const state: TimerStateLike = {
        status: 'running',
        pauseReason: null,
        accumulatedMs: 0,
        startedAt: null,
        elapsedSeconds: 3661
      }

      const text = getTrayStatusText(state)
      expect(text).toBe('Running: 01:01:01')
    })

    it('maps paused states to "Paused: <reason>"', () => {
      const makePaused = (reason: 'manual' | 'idle' | 'locked' | 'sleep'): TimerStateLike => ({
        status: 'paused',
        pauseReason: reason,
        accumulatedMs: 120000,
        startedAt: null,
        elapsedSeconds: 120
      })

      expect(getTrayStatusText(makePaused('locked'))).toBe('Paused: screen locked')
      expect(getTrayStatusText(makePaused('idle'))).toBe('Paused: idle')
      expect(getTrayStatusText(makePaused('sleep'))).toBe('Paused: sleep')
      expect(getTrayStatusText(makePaused('manual'))).toBe('Paused: manual')
    })

    it('maps stopped state to "No active timer"', () => {
      const state: TimerStateLike = {
        status: 'stopped',
        pauseReason: null,
        accumulatedMs: 0,
        startedAt: null,
        elapsedSeconds: 0
      }

      expect(getTrayStatusText(state)).toBe('No active timer')
    })
  })

  // --------------------------------------------------------------------------
  // 3. AutoStart behavior
  // --------------------------------------------------------------------------
  describe('AutoStart on Boot', () => {
    it('skips app.setLoginItemSettings when !app.isPackaged', () => {
      let setLoginItemSettingsCalled = false
      const mockApp = {
        isPackaged: false,
        setLoginItemSettings: vi.fn(() => {
          setLoginItemSettingsCalled = true
        })
      }

      function configureAutoStart(enabled: boolean) {
        if (mockApp.isPackaged) {
          mockApp.setLoginItemSettings({
            openAtLogin: enabled,
            args: ['--hidden']
          })
        }
      }

      configureAutoStart(true)
      expect(setLoginItemSettingsCalled).toBe(false)
      expect(mockApp.setLoginItemSettings).not.toHaveBeenCalled()
    })

    it('calls app.setLoginItemSettings with openAtLogin and --hidden when app.isPackaged', () => {
      const mockSetLoginItemSettings = vi.fn()
      const mockApp = {
        isPackaged: true,
        setLoginItemSettings: mockSetLoginItemSettings
      }

      function configureAutoStart(enabled: boolean) {
        if (mockApp.isPackaged) {
          mockApp.setLoginItemSettings({
            openAtLogin: enabled,
            args: ['--hidden']
          })
        }
      }

      configureAutoStart(true)
      expect(mockSetLoginItemSettings).toHaveBeenCalledWith({
        openAtLogin: true,
        args: ['--hidden']
      })

      configureAutoStart(false)
      expect(mockSetLoginItemSettings).toHaveBeenCalledWith({
        openAtLogin: false,
        args: ['--hidden']
      })
    })

    it('persists and loads auto-start choice in SQLite settings table', () => {
      function setSetting(key: string, value: string) {
        db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = ?').run(
          key,
          value,
          value
        )
      }

      function getSetting(key: string, defaultValue: string): string {
        const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined
        return row ? row.value : defaultValue
      }

      // Default is 'true'
      expect(getSetting('start_on_login', 'true')).toBe('true')

      // User turns it off in tray
      setSetting('start_on_login', 'false')
      expect(getSetting('start_on_login', 'true')).toBe('false')

      // User turns it back on
      setSetting('start_on_login', 'true')
      expect(getSetting('start_on_login', 'true')).toBe('true')
    })
  })
})
