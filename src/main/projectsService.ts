import { broadcastToWindows } from './safeSend'
import {
  getSelectableProjects,
  upsertServerProjects,
  ServerProjectWire,
  Project
} from './db'
import {
  getAccessToken,
  forceRefreshAccessToken,
  getAuthStatus,
  registerProjectsRefreshHook
} from './auth'
import { logErrorThrottled, logWarn } from './logger'

const REFRESH_INTERVAL_MS = 5 * 60 * 1000
const FOCUS_THROTTLE_MS = 60 * 1000

export interface ProjectsServiceDeps {
  getAccessToken?: () => Promise<string>
  forceRefreshAccessToken?: () => Promise<string>
  getAuthStatus?: () => { authenticated: boolean; user: { id: string } | null; serverUrl: string }
  fetchFn?: (url: string, init?: RequestInit) => Promise<Response>
  upsertServerProjects?: (userId: string, projects: ServerProjectWire[]) => void
  getSelectableProjects?: () => Project[]
  emitProjectsChanged?: () => void
  now?: () => number
}

let deps: Required<ProjectsServiceDeps> = createDefaultDeps()
let refreshInFlight: Promise<Project[]> | null = null
let refreshTimer: ReturnType<typeof setInterval> | null = null
let lastFocusRefreshAt = 0

function createDefaultDeps(): Required<ProjectsServiceDeps> {
  return {
    getAccessToken,
    forceRefreshAccessToken,
    getAuthStatus,
    fetchFn: (url: string, init?: RequestInit) => fetch(url, init),
    upsertServerProjects,
    getSelectableProjects,
    emitProjectsChanged: () => {
      broadcastToWindows('projects:changed')
    },
    now: () => Date.now()
  }
}

export function _setProjectsServiceDepsForTest(overrides?: ProjectsServiceDeps): void {
  refreshInFlight = null
  lastFocusRefreshAt = 0
  deps = { ...createDefaultDeps(), ...overrides }
}

/**
 * Fetches assigned + personal projects from server and updates local cache.
 * Single-flight, silent on failure (keeps cached projects).
 */
export async function refreshProjects(): Promise<Project[]> {
  if (refreshInFlight) {
    return refreshInFlight
  }

  refreshInFlight = (async (): Promise<Project[]> => {
    try {
      const status = deps.getAuthStatus()
      if (!status.authenticated || !status.user) {
        return deps.getSelectableProjects()
      }

      let token = await deps.getAccessToken()
      const url = `${status.serverUrl}/api/projects/mine?include_archived=true`

      let res = await deps.fetchFn(url, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${token}`
        }
      })

      if (res.status === 401) {
        token = await deps.forceRefreshAccessToken()
        res = await deps.fetchFn(url, {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${token}`
          }
        })
      }

      if (!res.ok) {
        logWarn('projectsService', `Refresh projects failed: GET /api/projects/mine -> HTTP ${res.status}`)
        return deps.getSelectableProjects()
      }

      const data = (await res.json()) as { projects?: ServerProjectWire[] }
      if (!Array.isArray(data.projects)) {
        logWarn('projectsService', 'Refresh projects failed: unexpected response payload')
        return deps.getSelectableProjects()
      }

      deps.upsertServerProjects(status.user.id, data.projects)
      deps.emitProjectsChanged()
    } catch (err) {
      logErrorThrottled(
        'projects:refresh',
        'projectsService',
        'Refresh projects failed: GET /api/projects/mine',
        err
      )
    }
    return deps.getSelectableProjects()
  })().finally(() => {
    refreshInFlight = null
  })

  return refreshInFlight
}

/**
 * Focus-triggered refresh throttled to at most once every 60 seconds.
 */
export async function refreshProjectsOnFocus(): Promise<void> {
  const now = deps.now()
  if (now - lastFocusRefreshAt < FOCUS_THROTTLE_MS) {
    return
  }
  lastFocusRefreshAt = now
  await refreshProjects()
}

export function initProjectsService(): void {
  registerProjectsRefreshHook(() => {
    void refreshProjects()
  })

  if (!refreshTimer) {
    refreshTimer = setInterval(() => {
      void refreshProjects()
    }, REFRESH_INTERVAL_MS)
    if (typeof refreshTimer.unref === 'function') {
      refreshTimer.unref()
    }
  }
}

export function stopProjectsService(): void {
  if (refreshTimer) {
    clearInterval(refreshTimer)
    refreshTimer = null
  }
}
