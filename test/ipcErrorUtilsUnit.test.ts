import { describe, expect, it } from 'vitest'
import { getIpcErrorMessage } from '../src/shared/ipcErrorUtils'

describe('getIpcErrorMessage', () => {
  it('strips Electron IPC remote method prefix', () => {
    const err = new Error(
      "Error invoking remote method 'projects:adminAddMember': Cannot add members to an archived project"
    )
    expect(getIpcErrorMessage(err, 'Fallback')).toBe(
      'Cannot add members to an archived project'
    )
  })

  it('strips Electron IPC prefix with nested Error:', () => {
    const err = new Error(
      "Error invoking remote method 'projects:adminList': Error: Forbidden: insufficient permissions"
    )
    expect(getIpcErrorMessage(err, 'Fallback')).toBe('Forbidden: insufficient permissions')
  })

  it('leaves unprefixed error messages unchanged', () => {
    const err = new Error('Project not found.')
    expect(getIpcErrorMessage(err, 'Fallback')).toBe('Project not found.')
  })

  it('returns fallback for empty or prefix-only messages', () => {
    expect(getIpcErrorMessage(new Error('   '), 'Fallback')).toBe('Fallback')
    expect(
      getIpcErrorMessage(new Error("Error invoking remote method 'x:y':   "), 'Fallback')
    ).toBe('Fallback')
  })

  it('returns fallback for non-Error values', () => {
    expect(getIpcErrorMessage('some string', 'Fallback')).toBe('Fallback')
    expect(getIpcErrorMessage(null, 'Fallback')).toBe('Fallback')
    expect(getIpcErrorMessage({ message: 'obj' }, 'Fallback')).toBe('Fallback')
  })
})
