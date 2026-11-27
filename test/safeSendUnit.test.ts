import { describe, it, expect, vi, beforeEach } from 'vitest'

const mockWindows: unknown[] = []

vi.mock('electron', () => ({
  BrowserWindow: {
    getAllWindows: () => mockWindows
  }
}))

import type { BrowserWindow } from 'electron'
import { safeSendToWindow, broadcastToWindows } from '../src/main/safeSend'

describe('safeSend helper', () => {
  beforeEach(() => {
    mockWindows.length = 0
  })

  it('returns early when window or webContents is null or destroyed', () => {
    expect(() => safeSendToWindow(null, 'ch', { a: 1 })).not.toThrow()
    expect(() => safeSendToWindow(undefined, 'ch', { a: 1 })).not.toThrow()

    const sendDestroyedWin = vi.fn()
    const destroyedWin = {
      isDestroyed: () => true,
      webContents: { isDestroyed: () => false, send: sendDestroyedWin }
    } as unknown as BrowserWindow
    safeSendToWindow(destroyedWin, 'ch')
    expect(sendDestroyedWin).not.toHaveBeenCalled()

    const nullWcWin = {
      isDestroyed: () => false,
      webContents: null
    } as unknown as BrowserWindow
    expect(() => safeSendToWindow(nullWcWin, 'ch')).not.toThrow()

    const sendDestroyedWc = vi.fn()
    const destroyedWcWin = {
      isDestroyed: () => false,
      webContents: { isDestroyed: () => true, send: sendDestroyedWc }
    } as unknown as BrowserWindow
    safeSendToWindow(destroyedWcWin, 'ch')
    expect(sendDestroyedWc).not.toHaveBeenCalled()
  })

  it('catches disposed render frame errors without throwing and continues broadcasting', () => {
    const throwingWin = {
      isDestroyed: () => false,
      webContents: {
        isDestroyed: () => false,
        send: () => {
          throw new Error('Render frame was disposed before WebFrameMain could be accessed')
        }
      }
    }
    const okSend = vi.fn()
    const okWin = {
      isDestroyed: () => false,
      webContents: { isDestroyed: () => false, send: okSend }
    }

    mockWindows.push(throwingWin, okWin)
    expect(() => broadcastToWindows('activity:stateChanged', { status: 'tracking' })).not.toThrow()
    expect(okSend).toHaveBeenCalledWith('activity:stateChanged', { status: 'tracking' })
  })
})
