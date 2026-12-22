// tm/src/main/ipcHelper.ts
// Wraps ipcMain.handle so every IPC error is logged consistently before rethrowing.

import { IpcMain, IpcMainInvokeEvent } from 'electron'
import { logError, logWarn } from './logger'
import { LeaveApiError } from './services/leaveService'
import { NotificationApiError } from './services/notificationService'
import { AnnouncementApiError } from './services/announcementService'
import { MeetingApiError } from './services/meetingService'

export function createIpcHandler(ipc: Pick<IpcMain, 'handle'>) {
  return function handleIpc<TArgs extends unknown[], TResult>(
    channel: string,
    handler: (event: IpcMainInvokeEvent, ...args: TArgs) => Promise<TResult> | TResult
  ): void {
    ipc.handle(channel, async (event, ...args) => {
      try {
        return await handler(event, ...(args as TArgs))
      } catch (err) {
        if (
          (err instanceof LeaveApiError ||
            err instanceof NotificationApiError ||
            err instanceof AnnouncementApiError ||
            err instanceof MeetingApiError) &&
          (err.status === 400 || err.status === 404 || err.status === 409)
        ) {
          logWarn('ipc', `IPC handler '${channel}' returned ${err.status}: ${err.message}`)
        } else {
          logError('ipc', `IPC handler '${channel}' failed`, err)
        }
        throw err
      }
    })
  }
}
