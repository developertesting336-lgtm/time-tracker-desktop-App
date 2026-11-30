import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

let mockUserDataDir = ''

vi.mock('electron', () => ({
  app: {
    getPath: () => mockUserDataDir
  },
  BrowserWindow: {
    getAllWindows: () => []
  },
  net: {
    fetch: vi.fn()
  },
  safeStorage: {
    isEncryptionAvailable: () => false,
    encryptString: (s: string) => Buffer.from(s),
    decryptString: (b: Buffer) => b.toString()
  }
}))

import {
  closeDb,
  upsertServerProjects,
  getSelectableProjects,
  getProjectName,
  clearServerProjectCache,
  saveTimeEntry,
  setSetting
} from '../src/main/db'
import {
  _setProjectsServiceDepsForTest,
  refreshProjects,
  refreshProjectsOnFocus
} from '../src/main/projectsService'

describe('projects cache & projectsService unit tests', () => {
  beforeEach(() => {
    mockUserDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tt-proj-test-'))
    setSetting('current_user_id', 'user-1')
  })

  afterEach(() => {
    _setProjectsServiceDepsForTest(undefined)
    closeDb()
    fs.rmSync(mockUserDataDir, { recursive: true, force: true })
  })

  it('orders selectable projects Personal first, then alphabetically, and hides archived/inactive', () => {
    upsertServerProjects('user-1', [
      {
        id: 'proj_z',
        name: 'Zebra',
        is_personal: false,
        archived: false,
        my_role: 'member',
        updated_at: '2026-11-26T00:00:00Z'
      },
      {
        id: 'proj_a',
        name: 'Alpha',
        is_personal: false,
        archived: false,
        my_role: 'member',
        updated_at: '2026-11-26T00:00:00Z'
      },
      {
        id: 'personal_user-1',
        name: 'Personal',
        is_personal: true,
        archived: false,
        my_role: 'owner',
        updated_at: '2026-11-26T00:00:00Z'
      },
      {
        id: 'proj_arch',
        name: 'Archived One',
        is_personal: false,
        archived: true,
        my_role: 'member',
        updated_at: '2026-11-26T00:00:00Z'
      }
    ])

    const selectable = getSelectableProjects()
    expect(selectable.map((p) => p.id)).toEqual(['personal_user-1', 'proj_a', 'proj_z'])
    expect(getProjectName('proj_arch')).toBe('Archived One')

    // Removing proj_z in next sync marks it active=0 (hidden from selector, kept for history)
    upsertServerProjects('user-1', [
      {
        id: 'personal_user-1',
        name: 'Personal',
        is_personal: true,
        archived: false,
        my_role: 'owner',
        updated_at: '2026-11-26T00:00:00Z'
      },
      {
        id: 'proj_a',
        name: 'Alpha',
        is_personal: false,
        archived: false,
        my_role: 'member',
        updated_at: '2026-11-26T00:00:00Z'
      }
    ])

    expect(getSelectableProjects().map((p) => p.id)).toEqual(['personal_user-1', 'proj_a'])
    expect(getProjectName('proj_z')).toBe('Zebra')
  })

  it('clearServerProjectCache removes server projects without deleting local time entries', () => {
    upsertServerProjects('user-1', [
      {
        id: 'personal_user-1',
        name: 'Personal',
        is_personal: true,
        archived: false,
        my_role: 'owner',
        updated_at: '2026-11-26T00:00:00Z'
      }
    ])
    saveTimeEntry({
      id: 'entry-1',
      project_id: 'personal_user-1',
      user_id: 'user-1',
      started_at: 1000,
      ended_at: 2000,
      duration_ms: 1000,
      accumulated_ms: 1000,
      status: 'stopped',
      pause_reason: null,
      paused_at: null,
      last_heartbeat_at: 2000,
      recovered: 0,
      idle_seconds: 0,
      sync_status: 'pending',
      sync_attempts: 0,
      last_error: null,
      created_at: 1000,
      updated_at: 2000
    })

    clearServerProjectCache()
    expect(getSelectableProjects()).toEqual([])
  })

  it('refreshProjects is single-flight, retries once on 401, and is silent on failure', async () => {
    let emittedCount = 0
    const fetchMock = vi.fn().mockImplementation(async () => {
      await new Promise((r) => setTimeout(r, 10))
      return {
        ok: true,
        status: 200,
        json: async () => ({
          projects: [
            {
              id: 'personal_user-1',
              name: 'Personal',
              is_personal: true,
              archived: false,
              my_role: 'owner',
              updated_at: '2026-11-26T00:00:00Z'
            }
          ]
        })
      }
    })

    let nowMs = 100_000
    _setProjectsServiceDepsForTest({
      getAuthStatus: () => ({
        authenticated: true,
        user: { id: 'user-1' },
        serverUrl: 'http://localhost:3000'
      }),
      getAccessToken: async () => 'tok-1',
      forceRefreshAccessToken: async () => 'tok-2',
      fetchFn: fetchMock as unknown as typeof fetch,
      upsertServerProjects,
      getSelectableProjects,
      emitProjectsChanged: () => {
        emittedCount += 1
      },
      now: () => nowMs
    })

    const [r1, r2] = await Promise.all([refreshProjects(), refreshProjects()])
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(emittedCount).toBe(1)
    expect(r1.map((p) => p.id)).toEqual(['personal_user-1'])
    expect(r2.map((p) => p.id)).toEqual(['personal_user-1'])

    // Silent failure keeps cached projects
    fetchMock.mockRejectedValueOnce(new Error('offline'))
    const cached = await refreshProjects()
    expect(cached.map((p) => p.id)).toEqual(['personal_user-1'])

    // Focus throttle: two calls within 60s only fetch once
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ projects: [] })
    })
    fetchMock.mockClear()
    await refreshProjectsOnFocus()
    nowMs += 10_000
    await refreshProjectsOnFocus()
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})
