import { describe, expect, it } from 'vitest'
import {
  clampOffsetAfterRemoval,
  getPaginationRange,
  PAGE_SIZE,
  paginateArray
} from '../src/shared/paginationUtils'

describe('paginationUtils', () => {
  it('fixes PAGE_SIZE at 10', () => {
    expect(PAGE_SIZE).toBe(10)
  })
  it('computes Showing X-Y of Z ranges accurately', () => {
    expect(getPaginationRange(0, 10, 0)).toEqual({
      start: 0,
      end: 0,
      totalPages: 1,
      currentPage: 1
    })
    expect(getPaginationRange(42, 10, 0)).toEqual({
      start: 1,
      end: 10,
      totalPages: 5,
      currentPage: 1
    })
    expect(getPaginationRange(42, 10, 40)).toEqual({
      start: 41,
      end: 42,
      totalPages: 5,
      currentPage: 5
    })
  })

  it('keeps current page after removal or moves back one page if empty', () => {
    expect(clampOffsetAfterRemoval(21, 10, 20)).toBe(20)
    expect(clampOffsetAfterRemoval(20, 10, 20)).toBe(10)
    expect(clampOffsetAfterRemoval(0, 10, 10)).toBe(0)
  })

  it('slices arrays cleanly and clamps out-of-range offsets', () => {
    const items = [1, 2, 3, 4, 5]
    expect(paginateArray(items, 2, 0)).toEqual([1, 2])
    expect(paginateArray(items, 2, 4)).toEqual([5])
    expect(paginateArray(items, 2, 6)).toEqual([5])
  })
})
