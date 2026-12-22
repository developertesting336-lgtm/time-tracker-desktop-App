import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  app: {
    isPackaged: false,
    getName: () => 'time-tracker',
    getAppPath: () => 'C:\\app\\time-tracker',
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
  it('defaults to 120 seconds (2 minutes) and passes appPath + --hidden for unpackaged builds', () => {
    expect(TRAY_QUIT_RELAUNCH_DELAY_SEC).toBe(120)
    const unref = vi.fn()
    const spawnFn = vi.fn(() => ({ unref }))
    const scheduled = scheduleBackgroundRelaunch(TRAY_QUIT_RELAUNCH_DELAY_SEC, {
      isPackaged: false,
      execPath: 'C:\\app\\electron.exe',
      appPath: 'C:\\app\\time-tracker',
      spawnFn: spawnFn as never
    })
    expect(scheduled).toBe(true)
    expect(spawnFn).toHaveBeenCalledTimes(1)
    const [cmd, args, opts] = spawnFn.mock.calls[0]
    expect(cmd).toBe('C:\\app\\electron.exe')
    expect(args[0]).toBe('-e')
    expect(args[1]).toContain('120000')
    expect(args[1]).toContain('delete env.ELECTRON_RUN_AS_NODE')
    expect(opts.env.ELECTRON_RUN_AS_NODE).toBe('1')
    expect(opts.env.TT_RELAUNCH_EXE).toBe('C:\\app\\electron.exe')
    expect(opts.env.TT_RELAUNCH_ARGS).toBe(JSON.stringify(['C:\\app\\time-tracker', '--hidden']))
    expect(unref).toHaveBeenCalledTimes(1)
  })

  it('spawns a detached hidden ELECTRON_RUN_AS_NODE relauncher with --hidden for packaged builds', () => {
    const unref = vi.fn()
    const spawnFn = vi.fn(() => ({ unref }))
    const scheduled = scheduleBackgroundRelaunch(120, {
      isPackaged: true,
      execPath: 'C:\\Program Files\\Time Tracker\\time-tracker.exe',
      spawnFn: spawnFn as never
    })

    expect(scheduled).toBe(true)
    expect(spawnFn).toHaveBeenCalledTimes(1)
    const [cmd, args, opts] = spawnFn.mock.calls[0]
    expect(cmd).toBe('C:\\Program Files\\Time Tracker\\time-tracker.exe')
    expect(args[0]).toBe('-e')
    expect(args[1]).toContain('fs.existsSync(exe)')
    expect(args[1]).toContain('120000')
    expect(opts.detached).toBe(true)
    expect(opts.windowsHide).toBe(true)
    expect(opts.stdio).toBe('ignore')
    expect(opts.env.ELECTRON_RUN_AS_NODE).toBe('1')
    expect(opts.env.TT_RELAUNCH_ARGS).toBe(JSON.stringify(['--hidden']))
    expect(unref).toHaveBeenCalledTimes(1)
  })
})
