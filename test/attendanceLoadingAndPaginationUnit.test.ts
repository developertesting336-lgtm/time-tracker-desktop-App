import { describe, expect, it } from 'vitest'
import { runTrackedLoad } from '../src/shared/attendanceFormat'
import { getPaginationButtonStates, PAGE_SIZE } from '../src/shared/paginationUtils'

describe('Attendance loading and pagination helpers', () => {
  it('resets loading to false after a successful load', async () => {
    const reqIdRef = { current: 0 }
    const states: boolean[] = []
    let loading = false
    const setLoading = (val: boolean): void => {
      loading = val
      states.push(val)
    }

    await runTrackedLoad(reqIdRef, setLoading, async (isLatest) => {
      expect(isLatest()).toBe(true)
      expect(loading).toBe(true)
    })

    expect(loading).toBe(false)
    expect(states).toEqual([true, false])
  })

  it('resets loading to false after an error', async () => {
    const reqIdRef = { current: 0 }
    const states: boolean[] = []
    let loading = false
    const setLoading = (val: boolean): void => {
      loading = val
      states.push(val)
    }

    await expect(
      runTrackedLoad(reqIdRef, setLoading, async () => {
        throw new Error('Network failure')
      })
    ).rejects.toThrow('Network failure')

    expect(loading).toBe(false)
    expect(states).toEqual([true, false])
  })

  it('enables Next when total > page size and disables Next on the last page or when loading', () => {
    // Page 1 of 3 (total 25, page size 10): Next enabled, Previous disabled
    expect(getPaginationButtonStates(25, PAGE_SIZE, 0, false)).toEqual({
      canPrev: false,
      canNext: true
    })

    // Page 3 of 3 (offset 20, total 25): Next disabled, Previous enabled
    expect(getPaginationButtonStates(25, PAGE_SIZE, 20, false)).toEqual({
      canPrev: true,
      canNext: false
    })

    // While loading (disabled=true), Next is disabled even with more pages
    expect(getPaginationButtonStates(25, PAGE_SIZE, 0, true)).toEqual({
      canPrev: false,
      canNext: false
    })
  })
})
