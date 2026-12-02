import { describe, it, expect, vi, afterEach } from 'vitest'
import type { IpcMainInvokeEvent } from 'electron'
import { createIpcHandler } from '../src/main/ipcHelper'

describe('createIpcHandler', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('registers channel on ipc.handle without recursion and returns result', async () => {
    const handlers = new Map<string, (...args: unknown[]) => unknown>()
    const fakeIpc = {
      handle: vi.fn((channel: string, listener: (...args: unknown[]) => unknown) => {
        handlers.set(channel, listener)
      })
    }

    const handleIpc = createIpcHandler(fakeIpc)
    handleIpc('test:ping', async (_event, name: string) => `pong:${name}`)

    expect(fakeIpc.handle).toHaveBeenCalledTimes(1)
    expect(fakeIpc.handle).toHaveBeenCalledWith('test:ping', expect.any(Function))

    const registered = handlers.get('test:ping')!
    const result = await registered({} as IpcMainInvokeEvent, 'alice')
    expect(result).toBe('pong:alice')
  })

  it('logs and rethrows when an IPC handler throws', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const handlers = new Map<string, (...args: unknown[]) => unknown>()
    const fakeIpc = {
      handle: vi.fn((channel: string, listener: (...args: unknown[]) => unknown) => {
        handlers.set(channel, listener)
      })
    }

    const handleIpc = createIpcHandler(fakeIpc)
    handleIpc('test:fail', async () => {
      throw new Error('boom')
    })

    const registered = handlers.get('test:fail')!
    await expect(registered({} as IpcMainInvokeEvent)).rejects.toThrow('boom')
    expect(errSpy).toHaveBeenCalledTimes(1)
    expect(errSpy.mock.calls[0][0]).toContain("[ERROR] [ipc] IPC handler 'test:fail' failed")
  })
})
