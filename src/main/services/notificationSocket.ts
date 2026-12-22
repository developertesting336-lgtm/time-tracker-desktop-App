// src/main/services/notificationSocket.ts
// Main-process Socket.IO client for real-time notifications, token refresh reconnect, and leave:changed bridging.

import { io, type Socket } from 'socket.io-client'
import { getAccessToken, getAuthStatus, getServerUrl } from '../auth'
import { logInfo, logWarn } from '../logger'
import { broadcastToWindows } from '../safeSend'
import { getNotificationUnreadCount, type NotificationItem } from './notificationService'

const LEAVE_CHANGE_TYPES = new Set([
  'leave_applied',
  'leave_approved',
  'leave_rejected',
  'leave_cancelled',
  'holiday_changed'
])

export type NotificationRendererEvent =
  | {
      type: 'notification:new'
      payload: NotificationItem & { unread_count: number }
    }
  | {
      type: 'notification:read_all'
      payload: { unread_count: number }
    }
  | {
      type: 'unread_count'
      payload: { unread_count: number }
    }
  | {
      type: 'socket_status'
      payload: { connected: boolean }
    }

let socket: Socket | null = null
let activeUserId: string | null = null

export function isNotificationSocketConnected(): boolean {
  return Boolean(socket?.connected)
}

export function stopNotificationSocket(): void {
  if (socket) {
    socket.removeAllListeners()
    socket.disconnect()
    socket = null
  }
  activeUserId = null
  broadcastToWindows('notifications:event', {
    type: 'socket_status',
    payload: { connected: false }
  } satisfies NotificationRendererEvent)
}

export async function startNotificationSocket(): Promise<void> {
  const auth = getAuthStatus()
  if (!auth.authenticated || !auth.user) {
    stopNotificationSocket()
    return
  }

  // If user switched, tear down the old socket first
  if (activeUserId && activeUserId !== auth.user.id) {
    stopNotificationSocket()
  }

  if (socket) {
    return
  }

  activeUserId = auth.user.id
  let token: string
  try {
    token = await getAccessToken()
  } catch {
    return
  }

  const client = io(getServerUrl(), {
    path: '/socket.io',
    auth: { token },
    reconnection: true,
    reconnectionDelay: 1000,
    reconnectionDelayMax: 30000,
    transports: ['websocket', 'polling']
  })

  client.on('connect', () => {
    logInfo('notifications', 'Socket connected')
    broadcastToWindows('notifications:event', {
      type: 'socket_status',
      payload: { connected: true }
    } satisfies NotificationRendererEvent)

    void getNotificationUnreadCount()
      .then((res) => {
        broadcastToWindows('notifications:event', {
          type: 'unread_count',
          payload: { unread_count: res.unread_count }
        } satisfies NotificationRendererEvent)
      })
      .catch(() => {})
  })

  client.on('disconnect', () => {
    broadcastToWindows('notifications:event', {
      type: 'socket_status',
      payload: { connected: false }
    } satisfies NotificationRendererEvent)
  })

  client.on('connect_error', (err) => {
    logWarn('notifications', `Socket connect_error: ${err.message}`)
  })

  client.on('notification:new', (payload: NotificationItem & { unread_count: number }) => {
    broadcastToWindows('notifications:event', {
      type: 'notification:new',
      payload
    } satisfies NotificationRendererEvent)

    if (payload && LEAVE_CHANGE_TYPES.has(payload.type)) {
      broadcastToWindows('leave:changed')
    }
    if (payload && payload.link === 'announcements') {
      broadcastToWindows('announcements:changed')
    }
    if (payload && payload.link === 'meetings') {
      broadcastToWindows('meetings:changed')
    }
  })

  client.on('notification:read_all', (payload: { unread_count: number }) => {
    broadcastToWindows('notifications:event', {
      type: 'notification:read_all',
      payload
    } satisfies NotificationRendererEvent)
  })

  socket = client
}

export async function reconnectNotificationSocketWithNewToken(): Promise<void> {
  const auth = getAuthStatus()
  if (!auth.authenticated || !auth.user) {
    stopNotificationSocket()
    return
  }
  stopNotificationSocket()
  await startNotificationSocket()
}
