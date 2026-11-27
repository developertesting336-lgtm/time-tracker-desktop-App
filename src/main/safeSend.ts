import { BrowserWindow } from 'electron'

/**
 * Safely sends an IPC message to a BrowserWindow, returning early if the window
 * or its webContents is null or destroyed, and catching disposed-frame errors.
 */
export function safeSendToWindow(
  win: BrowserWindow | null | undefined,
  channel: string,
  ...args: unknown[]
): void {
  if (!win || (typeof win.isDestroyed === 'function' && win.isDestroyed())) return
  const wc = win.webContents
  if (!wc || (typeof wc.isDestroyed === 'function' && wc.isDestroyed())) return
  try {
    wc.send(channel, ...args)
  } catch {
    // Ignore errors when render frame is disposed during close/reload/navigation
  }
}

/**
 * Broadcasts an IPC message to all open, non-destroyed BrowserWindows.
 */
export function broadcastToWindows(channel: string, ...args: unknown[]): void {
  for (const win of BrowserWindow.getAllWindows()) {
    safeSendToWindow(win, channel, ...args)
  }
}
