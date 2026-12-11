export const PAGE_SIZE = 10

export interface PaginationRange {
  start: number
  end: number
  totalPages: number
  currentPage: number
}

export function getPaginationRange(
  total: number,
  limit: number = PAGE_SIZE,
  offset: number = 0
): PaginationRange {
  const safeTotal = Math.max(0, Math.floor(total))
  const safeLimit = Math.max(1, Math.floor(limit))
  const safeOffset = Math.max(0, Math.floor(offset))
  const totalPages = Math.max(1, Math.ceil(safeTotal / safeLimit))
  if (safeTotal === 0) {
    return { start: 0, end: 0, totalPages: 1, currentPage: 1 }
  }
  const clampedOffset = Math.min(safeOffset, (totalPages - 1) * safeLimit)
  const start = clampedOffset + 1
  const end = Math.min(clampedOffset + safeLimit, safeTotal)
  const currentPage = Math.floor(clampedOffset / safeLimit) + 1
  return { start, end, totalPages, currentPage }
}

/**
 * Keeps the current offset after an item removal/edit unless the current page
 * became empty, in which case it steps back one page.
 */
export function clampOffsetAfterRemoval(
  totalAfterRemoval: number,
  limit: number = PAGE_SIZE,
  currentOffset: number = 0
): number {
  const safeTotal = Math.max(0, Math.floor(totalAfterRemoval))
  const safeLimit = Math.max(1, Math.floor(limit))
  const safeOffset = Math.max(0, Math.floor(currentOffset))
  if (safeTotal === 0) return 0
  if (safeOffset < safeTotal) return safeOffset
  return Math.max(0, Math.floor((safeTotal - 1) / safeLimit) * safeLimit)
}

export function getPaginationButtonStates(
  total: number,
  limit: number = PAGE_SIZE,
  offset: number = 0,
  disabled: boolean = false
): { canPrev: boolean; canNext: boolean } {
  return {
    canPrev: !disabled && offset > 0,
    canNext: !disabled && offset + limit < total
  }
}

export function paginateArray<T>(
  items: readonly T[],
  limit: number = PAGE_SIZE,
  offset: number = 0
): T[] {
  const safeLimit = Math.max(1, Math.floor(limit))
  const safeOffset = clampOffsetAfterRemoval(items.length, safeLimit, offset)
  return items.slice(safeOffset, safeOffset + safeLimit)
}
