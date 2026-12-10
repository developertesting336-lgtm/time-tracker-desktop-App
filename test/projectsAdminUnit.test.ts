import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockNetFetch = vi.fn()
const mockRefreshProjects = vi.fn(async () => [])

vi.mock('electron', () => ({
  net: { fetch: (...args: unknown[]) => mockNetFetch(...args) }
}))
vi.mock('../src/main/auth', () => ({
  forceRefreshAccessToken: vi.fn(async () => true),
  getAccessToken: vi.fn(async () => 'tok-1'),
  getAuthStatus: vi.fn(() => ({ authenticated: true, user: { id: 'u-1', role: 'admin' } })),
  getServerUrl: vi.fn(() => 'http://localhost:3000')
}))
vi.mock('../src/main/projectsService', () => ({
  refreshProjects: () => mockRefreshProjects()
}))
vi.mock('../src/main/logger', () => ({
  logWarn: vi.fn()
}))

import {
  adminAddProjectMember,
  adminGetEmployeeProjectBreakdown,
  adminListAssignableUsers,
  adminListProjectMembers,
  adminRemoveProjectMember,
  getMyProjectSummary,
  mapProjectsAdminApiError,
  normalizeManagedProjectName,
  ProjectsAdminApiError
} from '../src/main/services/projectsAdminService'

function jsonResponse(status: number, body: unknown): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => JSON.stringify(body)
  } as unknown as Response
}

describe('projectsAdminService desktop pure helpers & API client', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('normalizes project names by trimming whitespace', () => {
    expect(normalizeManagedProjectName('  Alpha  ')).toBe('Alpha')
    expect(normalizeManagedProjectName('   ')).toBe('')
  })

  it('maps server errors to clear UI messages', () => {
    expect(mapProjectsAdminApiError(409, 'A project with this name already exists')).toBe(
      'A project with this name already exists.'
    )
    expect(mapProjectsAdminApiError(409, 'Has time entries or tasks. Archive it instead.')).toBe(
      'Has time entries or tasks. Archive it instead.'
    )
    expect(mapProjectsAdminApiError(409, 'Cannot add members to an archived project')).toBe(
      'Cannot add members to an archived project'
    )
    expect(mapProjectsAdminApiError(403, 'Forbidden: project is outside your admin scope')).toBe(
      'Forbidden: this project is outside your admin scope.'
    )
    expect(mapProjectsAdminApiError(403, 'Forbidden: target user is outside your admin scope')).toBe(
      'Forbidden: target user is outside your admin scope'
    )
    expect(mapProjectsAdminApiError(404, null)).toBe('Project not found.')
    expect(mapProjectsAdminApiError(503, null)).toBe('Project management requires PostgreSQL.')
  })

  it('builds and encodes query strings for summary, breakdown, and assignable-users', async () => {
    mockNetFetch.mockResolvedValue(jsonResponse(200, { items: [], users: [] }))

    await getMyProjectSummary({
      from: '2026-12-01',
      to: '2026-12-10',
      tz: 'Asia/Kolkata'
    })
    expect(mockNetFetch).toHaveBeenLastCalledWith(
      'http://localhost:3000/api/projects/my-summary?from=2026-12-01&to=2026-12-10&tz=Asia%2FKolkata',
      expect.objectContaining({ method: 'GET' })
    )

    await adminGetEmployeeProjectBreakdown({
      from: '2026-12-01',
      to: '2026-12-10',
      tz: 'UTC',
      user_id: 'u-1',
      project_id: 'proj_a b',
      limit: 10,
      offset: 20
    })
    expect(mockNetFetch).toHaveBeenLastCalledWith(
      'http://localhost:3000/api/projects/employee-breakdown?from=2026-12-01&to=2026-12-10&tz=UTC&user_id=u-1&project_id=proj_a+b&limit=10&offset=20',
      expect.objectContaining({ method: 'GET' })
    )

    await adminListAssignableUsers('proj/1', 'a b&c', 10, 0)
    expect(mockNetFetch).toHaveBeenLastCalledWith(
      'http://localhost:3000/api/projects/proj%2F1/assignable-users?q=a+b%26c&limit=10&offset=0',
      expect.objectContaining({ method: 'GET' })
    )
  })

  it('encodes path params and calls refreshProjects only on successful member add/remove', async () => {
    mockNetFetch.mockResolvedValueOnce(jsonResponse(200, { members: [] }))
    await adminListProjectMembers('proj/1')
    expect(mockNetFetch).toHaveBeenLastCalledWith(
      'http://localhost:3000/api/projects/proj%2F1/members',
      expect.objectContaining({ method: 'GET' })
    )

    mockNetFetch.mockResolvedValueOnce(jsonResponse(201, { member: { user_id: 'u-1' } }))
    await adminAddProjectMember('proj/1', 'u-1', 'member')
    expect(mockRefreshProjects).toHaveBeenCalledTimes(1)

    mockNetFetch.mockResolvedValueOnce(jsonResponse(200, { success: true }))
    await adminRemoveProjectMember('proj/1', 'u/1')
    expect(mockNetFetch).toHaveBeenLastCalledWith(
      'http://localhost:3000/api/projects/proj%2F1/members/u%2F1',
      expect.objectContaining({ method: 'DELETE' })
    )
    expect(mockRefreshProjects).toHaveBeenCalledTimes(2)

    // Failure -> refreshProjects must NOT be called, status & message preserved
    mockNetFetch.mockResolvedValueOnce(
      jsonResponse(409, { error: 'Cannot add members to an archived project' })
    )
    await expect(adminAddProjectMember('proj/1', 'u-1', 'member')).rejects.toMatchObject<
      Partial<ProjectsAdminApiError>
    >({
      status: 409,
      message: 'Cannot add members to an archived project'
    })
    expect(mockRefreshProjects).toHaveBeenCalledTimes(2)

    mockNetFetch.mockResolvedValueOnce(jsonResponse(400, { error: 'Invalid user ID' }))
    await expect(adminRemoveProjectMember('proj/1', 'bad')).rejects.toMatchObject<
      Partial<ProjectsAdminApiError>
    >({
      status: 400,
      message: 'Invalid user ID'
    })
    expect(mockRefreshProjects).toHaveBeenCalledTimes(2)
  })

  it('treats refreshProjects failure as best-effort after member add/remove succeeds', async () => {
    mockNetFetch.mockResolvedValueOnce(jsonResponse(201, { member: { user_id: 'u-1' } }))
    mockRefreshProjects.mockRejectedValueOnce(new Error('refresh offline'))
    await expect(adminAddProjectMember('proj-1', 'u-1', 'member')).resolves.toEqual({
      member: { user_id: 'u-1' }
    })

    mockNetFetch.mockResolvedValueOnce(jsonResponse(200, { success: true }))
    mockRefreshProjects.mockRejectedValueOnce(new Error('refresh offline'))
    await expect(adminRemoveProjectMember('proj-1', 'u-1')).resolves.toEqual({
      success: true
    })
  })
})
