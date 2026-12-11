import React from 'react'
import {
  getPaginationButtonStates,
  getPaginationRange,
  PAGE_SIZE
} from '../../../../shared/paginationUtils'
import { Button } from './Button'

interface PaginationProps {
  total: number
  limit?: number
  offset: number
  onPageChange: (nextOffset: number) => void
  disabled?: boolean
}

export function Pagination({
  total,
  limit = PAGE_SIZE,
  offset,
  onPageChange,
  disabled = false
}: PaginationProps): React.JSX.Element | null {
  if (total <= limit) return null

  const { start, end, currentPage, totalPages } = getPaginationRange(total, limit, offset)
  const { canPrev, canNext } = getPaginationButtonStates(total, limit, offset, disabled)

  return (
    <div className="border-t border-[var(--border-subtle)] px-4 py-3 flex flex-wrap items-center justify-between gap-3">
      <span className="text-xs text-[var(--text-secondary)] tabular-nums">
        Showing{' '}
        <strong className="text-[var(--text-primary)]">
          {start}–{end}
        </strong>{' '}
        of {total}
      </span>

      <div className="flex items-center gap-1.5">
        <Button
          variant="outline"
          size="sm"
          aria-label="Previous page"
          disabled={!canPrev}
          onClick={() => onPageChange(Math.max(0, offset - limit))}
          className="min-w-[88px] disabled:pointer-events-auto disabled:cursor-not-allowed"
        >
          Previous
        </Button>
        <span className="min-w-[5.5rem] text-center text-xs text-[var(--text-secondary)] tabular-nums whitespace-nowrap px-1">
          Page {currentPage} of {totalPages}
        </span>
        <Button
          variant="outline"
          size="sm"
          aria-label="Next page"
          disabled={!canNext}
          onClick={() => onPageChange(offset + limit)}
          className="min-w-[88px] disabled:pointer-events-auto disabled:cursor-not-allowed"
        >
          Next
        </Button>
      </div>
    </div>
  )
}
