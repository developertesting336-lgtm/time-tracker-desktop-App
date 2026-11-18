// activityPoller.ts
// Handles background polling to detect the currently active (focused) window on the desktop.

// Variable to store the interval timer ID so we can stop it later
let pollTimer: NodeJS.Timeout | null = null

// Concurrency guard: prevents a new poll from starting if the previous one is still in progress
let isPolling = false

// Store the last detected window details to avoid duplicate logging
let lastAppName = ''
let lastTitle = ''

// Flag to make sure macOS permission warnings only log once rather than spamming every 2 seconds
let hasWarnedMacPermission = false

/**
 * Formats a Date object into a 24-hour [HH:mm:ss] timestamp string.
 * Example: "[12:03:41]"
 */
function getTimestamp(): string {
  const now = new Date()
  const hours = String(now.getHours()).padStart(2, '0')
  const minutes = String(now.getMinutes()).padStart(2, '0')
  const seconds = String(now.getSeconds()).padStart(2, '0')
  return `[${hours}:${minutes}:${seconds}]`
}

/**
 * Checks the OS and logs relevant warnings about permissions or display server compatibility.
 */
function checkPlatformCompatibility(): void {
  // Linux: Wayland display server restricts apps from inspecting other windows
  if (process.platform === 'linux' && process.env.XDG_SESSION_TYPE === 'wayland') {
    console.warn(
      '[activityPoller] Warning: Wayland session detected (XDG_SESSION_TYPE=wayland). Active window tracking may not work without X11 or a desktop-specific extension.'
    )
  }
}

/**
 * Performs a single check of the currently active window.
 * Compares with the previous result and logs only when there is a change.
 */
async function pollActiveWindow(): Promise<void> {
  // Guard against overlapping runs: if the previous poll is still executing, skip this tick
  if (isPolling) {
    return
  }

  isPolling = true

  try {
    // get-windows is an ESM-only package, so we use dynamic import()
    const { activeWindow } = await import('get-windows')
    const win = await activeWindow()

    // Case 1: No active window found (e.g. user minimized everything or showed desktop)
    if (!win) {
      // Reset last known window so switching back to the previous window triggers a log entry
      lastAppName = ''
      lastTitle = ''
      return
    }

    const currentAppName = win.owner?.name ?? 'Unknown App'
    const currentTitle = win.title ?? ''

    // macOS permission handling: macOS requires "Screen Recording" permission to access window titles
    if (process.platform === 'darwin' && !currentTitle && !hasWarnedMacPermission) {
      console.warn(
        '[activityPoller] Warning: Window title is empty. On macOS, window titles require Screen Recording permission. Enable it in: System Settings > Privacy & Security > Screen Recording.'
      )
      hasWarnedMacPermission = true
    }

    // Only log if the window (app name or title) has changed
    const hasChanged = currentAppName !== lastAppName || currentTitle !== lastTitle
    if (hasChanged) {
      lastAppName = currentAppName
      lastTitle = currentTitle

      // Format: [12:03:41] Google Chrome | GitHub - Pull requests
      const displayTitle = currentTitle.trim() ? currentTitle : '(No title)'
      console.log(`${getTimestamp()} ${currentAppName} | ${displayTitle}`)
    }
  } catch (error) {
    // Handle specific macOS permission errors if thrown by get-windows
    if (process.platform === 'darwin' && error instanceof Error && error.message.includes('permission')) {
      if (!hasWarnedMacPermission) {
        console.warn(
          '[activityPoller] Permission error on macOS: Please grant Screen Recording permission in System Settings > Privacy & Security > Screen Recording.'
        )
        hasWarnedMacPermission = true
      }
    } else {
      // General error logging - never let a polling error crash the application
      console.error('[activityPoller] Error polling active window:', error)
    }
  } finally {
    // Release the concurrency guard so the next poll can run
    isPolling = false
  }
}

/**
 * Starts polling the active window every 2 seconds.
 */
export function startActivityPoller(): void {
  if (pollTimer) {
    return // Already running
  }

  // Check platform requirements (e.g. Linux Wayland)
  checkPlatformCompatibility()

  // Run an immediate check on startup
  pollActiveWindow()

  // Poll every 2 seconds (2000 milliseconds)
  pollTimer = setInterval(pollActiveWindow, 2000)
}

/**
 * Stops the active window polling loop and cleans up the timer.
 */
export function stopActivityPoller(): void {
  if (pollTimer) {
    clearInterval(pollTimer)
    pollTimer = null
  }
  isPolling = false
}
