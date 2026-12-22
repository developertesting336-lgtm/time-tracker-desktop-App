import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  app: {
    isPackaged: false,
    getName: () => 'time-tracker',
    setLoginItemSettings: vi.fn(),
    getLoginItemSettings: () => ({ wasOpenedAtLogin: false })
  }
}))

vi.mock('../src/main/db', () => ({
  getSetting: vi.fn(() => 'true'),
  setSetting: vi.fn()
}))

import {
  TRAY_QUIT_RELAUNCH_DELAY_SEC,
  scheduleBackgroundRelaunch
} from '../src/main/autoStart'

describe('scheduleBackgroundRelaunch', () => {
  it('defaults to 300 seconds (5 minutes) and skips unpackaged dev builds', () => {
    expect(TRAY_QUIT_RELAUNCH_DELAY_SEC).toBe(300)
    const spawnFn = vi.fn()
    const scheduled = scheduleBackgroundRelaunch(TRAY_QUIT_RELAUNCH_DELAY_SEC, {
      isPackaged: false,
      platform: 'win32',
      execPath: 'C:\\Program Files\\time-tracker\\time-tracker.exe',
      spawnFn: spawnFn as never
    })
    expect(scheduled).toBe(false)
    expect(spawnFn).not.toHaveBeenCalled()
  })

  it('spawns a detached hidden Windows relauncher with --hidden for packaged builds', () => {
    const unref = vi.fn()
    const spawnFn = vi.fn(() => ({ unref }))
    const scheduled = scheduleBackgroundRelaunch(300, {
      isPackaged: true,
      platform: 'win32',
      execPath: "C:\\Program Files\\Time Tracker\\time-tracker.exe",
      spawnFn: spawnFn as never
    })

    expect(scheduled).toBe(true)
    expect(spawnFn).toHaveBeenCalledTimes(1)
    const [cmd, args, opts] = spawnFn.mock.calls[0]
    expect(cmd).toBe('powershell.exe')
    expect(args).toContain('-WindowStyle')
    expect(args).toContain('Hidden')
    const script = args[args.length - 1]
    expect(script).toContain('Start-Sleep -Seconds 300')
    expect(script).toContain('Test-Path -LiteralPath')
    expect(script).toContain("C:\\Program Files\\Time Tracker\\time-tracker.exe")
    expect(script).toContain("ArgumentList '--hidden'")
    expect(opts).toEqual({
      detached: true,
      windowsHide: true,
      stdio: 'ignore'
    })
    expect(unref).toHaveBeenCalledTimes(1)
  })
})
