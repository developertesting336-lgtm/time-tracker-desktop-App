// tm/src/main/ipcHelper.ts
// Wraps ipcMain.handle so every IPC error is logged consistently before rethrowing.

import { IpcMain, IpcMainInvokeEvent } from 'electron'
import { logError } from './logger'

export function createIpcHandler(ipc: Pick<IpcMain, 'handle'>) {
  return function handleIpc<TArgs extends unknown[], TResult>(
    channel: string,
    handler: (event: IpcMainInvokeEvent, ...args: TArgs) => Promise<TResult> | TResult
  ): void {
    ipc.handle(channel, async (event, ...args) => {
      try {
        return await handler(event, ...(args as TArgs))
      } catch (err) {
        logError('ipc', `IPC handler '${channel}' failed`, err)
        throw err
      }
    })
  }
}
