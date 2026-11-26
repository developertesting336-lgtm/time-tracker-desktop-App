import React, { useState, useRef, useEffect, useMemo, useCallback } from 'react'
import { createPortal } from 'react-dom'
import { Project } from '../../../../../preload'
import { ChevronDown, Check, Search, RefreshCw } from 'lucide-react'
import { cn } from '../../../lib/utils'

interface ProjectComboboxProps {
  projects: Project[]
  selectedProjectId: string | null
  onSelectProject: (projectId: string | null) => void
  onRefreshProjects?: () => Promise<void> | void
  isLoadingProjects?: boolean
  disabled?: boolean
}

interface DropdownPosition {
  left: number
  width: number
  top?: number
  bottom?: number
  openUpward: boolean
}

const PROJECT_COLORS = [
  'bg-blue-500',
  'bg-indigo-500',
  'bg-emerald-500',
  'bg-amber-500',
  'bg-rose-500',
  'bg-purple-500',
  'bg-cyan-500',
  'bg-pink-500'
]

export function getProjectColor(id: string | null): string {
  if (!id) return 'bg-slate-500'
  let hash = 0
  for (let i = 0; i < id.length; i++) {
    hash = id.charCodeAt(i) + ((hash << 5) - hash)
  }
  const index = Math.abs(hash) % PROJECT_COLORS.length
  return PROJECT_COLORS[index]
}

const ESTIMATED_DROPDOWN_HEIGHT = 280
const DROPDOWN_GAP_PX = 8

export function ProjectCombobox({
  projects,
  selectedProjectId,
  onSelectProject,
  onRefreshProjects,
  isLoadingProjects = false,
  disabled = false
}: ProjectComboboxProps): React.JSX.Element {
  const [isOpen, setIsOpen] = useState(false)
  const [search, setSearch] = useState('')
  const [isRefreshing, setIsRefreshing] = useState(false)
  const [highlightedIndex, setHighlightedIndex] = useState<number>(-1)
  const [position, setPosition] = useState<DropdownPosition>({
    left: 0,
    width: 240,
    top: 0,
    openUpward: false
  })

  const containerRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const searchInputRef = useRef<HTMLInputElement>(null)

  const sortedProjects = useMemo(() => {
    return [...projects].sort((a, b) => {
      const aPersonal = a.is_personal ? 1 : 0
      const bPersonal = b.is_personal ? 1 : 0
      if (aPersonal !== bPersonal) return bPersonal - aPersonal
      return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })
    })
  }, [projects])

  const showSearch = sortedProjects.length > 7

  const filteredProjects = useMemo(() => {
    const query = search.trim().toLowerCase()
    if (!query) return sortedProjects
    return sortedProjects.filter((p) => p.name.toLowerCase().includes(query))
  }, [sortedProjects, search])

  const selectedProject = sortedProjects.find((p) => p.id === selectedProjectId)
  const onlyPersonalExists =
    sortedProjects.length === 1 && Boolean(sortedProjects[0].is_personal)

  const updatePosition = useCallback((): void => {
    if (!triggerRef.current) return
    const rect = triggerRef.current.getBoundingClientRect()
    const spaceBelow = window.innerHeight - rect.bottom - DROPDOWN_GAP_PX
    const spaceAbove = rect.top - DROPDOWN_GAP_PX
    const openUpward = spaceBelow < ESTIMATED_DROPDOWN_HEIGHT && spaceAbove > spaceBelow

    const menuWidth = Math.max(rect.width, 240)
    const maxLeft = Math.max(8, window.innerWidth - menuWidth - 8)
    const left = Math.min(Math.max(8, rect.left), maxLeft)

    if (openUpward) {
      setPosition({
        left,
        width: menuWidth,
        bottom: window.innerHeight - rect.top + DROPDOWN_GAP_PX,
        openUpward: true
      })
    } else {
      setPosition({
        left,
        width: menuWidth,
        top: rect.bottom + DROPDOWN_GAP_PX,
        openUpward: false
      })
    }
  }, [])

  const closeMenu = useCallback((): void => {
    setIsOpen(false)
    setSearch('')
    setHighlightedIndex(-1)
  }, [])

  const openMenu = useCallback((): void => {
    if (disabled) return
    updatePosition()
    setIsOpen(true)
    const currentIdx = filteredProjects.findIndex((p) => p.id === selectedProjectId)
    setHighlightedIndex(currentIdx >= 0 ? currentIdx : filteredProjects.length > 0 ? 0 : -1)
  }, [disabled, filteredProjects, selectedProjectId, updatePosition])

  useEffect(() => {
    if (!isOpen) return

    const handleClickOutside = (e: MouseEvent): void => {
      const target = e.target as Node
      if (
        containerRef.current &&
        !containerRef.current.contains(target) &&
        (!menuRef.current || !menuRef.current.contains(target))
      ) {
        closeMenu()
      }
    }

    const handleReposition = (): void => {
      updatePosition()
    }

    document.addEventListener('mousedown', handleClickOutside)
    window.addEventListener('resize', handleReposition)
    window.addEventListener('scroll', handleReposition, true)

    return () => {
      document.removeEventListener('mousedown', handleClickOutside)
      window.removeEventListener('resize', handleReposition)
      window.removeEventListener('scroll', handleReposition, true)
    }
  }, [isOpen, closeMenu, updatePosition])

  useEffect(() => {
    if (isOpen && showSearch) {
      searchInputRef.current?.focus()
    }
  }, [isOpen, showSearch])

  const handleSelect = (projectId: string | null): void => {
    onSelectProject(projectId)
    closeMenu()
    triggerRef.current?.focus()
  }

  const handleRefresh = async (e: React.MouseEvent): Promise<void> => {
    e.stopPropagation()
    if (isRefreshing || isLoadingProjects) return
    setIsRefreshing(true)
    try {
      if (onRefreshProjects) {
        await onRefreshProjects()
      } else if (window.api?.projects?.refresh) {
        await window.api.projects.refresh()
      }
    } catch {
      // Silent fallback; existing cached projects remain visible
    } finally {
      setIsRefreshing(false)
    }
  }

  const handleKeyDown = (e: React.KeyboardEvent): void => {
    if (disabled) return

    if (!isOpen) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter' || e.key === ' ') {
        e.preventDefault()
        openMenu()
      }
      return
    }

    if (e.key === 'Escape') {
      e.preventDefault()
      closeMenu()
      triggerRef.current?.focus()
      return
    }

    if (filteredProjects.length === 0) return

    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setHighlightedIndex((prev) => (prev + 1) % filteredProjects.length)
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setHighlightedIndex((prev) => (prev <= 0 ? filteredProjects.length - 1 : prev - 1))
    } else if (e.key === 'Home') {
      e.preventDefault()
      setHighlightedIndex(0)
    } else if (e.key === 'End') {
      e.preventDefault()
      setHighlightedIndex(filteredProjects.length - 1)
    } else if (e.key === 'Enter') {
      e.preventDefault()
      const idx = highlightedIndex >= 0 && highlightedIndex < filteredProjects.length ? highlightedIndex : 0
      const target = filteredProjects[idx]
      if (target) {
        handleSelect(target.id)
      }
    }
  }

  const loading = isLoadingProjects || isRefreshing

  const dropdownContent =
    isOpen && typeof document !== 'undefined'
      ? createPortal(
          <div
            ref={menuRef}
            role="listbox"
            aria-label="Projects"
            onKeyDown={handleKeyDown}
            style={{
              position: 'fixed',
              left: `${position.left}px`,
              width: `${position.width}px`,
              ...(position.openUpward
                ? { bottom: `${position.bottom}px` }
                : { top: `${position.top}px` })
            }}
            className="z-[9999] rounded-xl border border-[#2e354a] bg-[#131620] text-[#f8fafc] shadow-2xl p-2"
          >
            {/* Header with Refresh */}
            <div className="flex items-center justify-between px-2 py-1.5 mb-1 border-b border-[#1e2333]">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-[#94a3b8]">
                {loading ? 'Refreshing projects...' : 'Select Project'}
              </span>
              <button
                type="button"
                onClick={handleRefresh}
                disabled={loading}
                title="Refresh projects"
                aria-label="Refresh projects"
                className="p-1 rounded-md text-[#94a3b8] hover:text-[#f8fafc] hover:bg-[#1e2330] disabled:opacity-50 cursor-pointer transition-colors"
              >
                <RefreshCw className={cn('w-3.5 h-3.5', loading && 'animate-spin')} />
              </button>
            </div>

            {/* Search Box (only when > 7 projects) */}
            {showSearch && (
              <div className="relative mb-2">
                <Search className="w-4 h-4 absolute left-3 top-2.5 text-[#64748b]" />
                <input
                  ref={searchInputRef}
                  type="text"
                  value={search}
                  onChange={(e) => {
                    setSearch(e.target.value)
                    setHighlightedIndex(0)
                  }}
                  placeholder="Filter projects..."
                  className="w-full pl-9 pr-3 py-1.5 text-sm rounded-lg border border-[#2e354a] bg-[#0f1118] text-[#f8fafc] placeholder:text-[#64748b] focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>
            )}

            {/* Project List */}
            <div className="max-h-60 overflow-y-auto py-1 space-y-1">
              {loading && filteredProjects.length === 0 ? (
                <div className="px-3 py-4 text-xs text-[#94a3b8] text-center">
                  Loading projects...
                </div>
              ) : filteredProjects.length === 0 ? (
                <p className="px-3 py-3 text-xs text-[#64748b] text-center">
                  {sortedProjects.length === 0 ? 'No projects available' : 'No projects found'}
                </p>
              ) : (
                filteredProjects.map((project, index) => {
                  const isSelected = selectedProjectId === project.id
                  const isHighlighted = highlightedIndex === index
                  return (
                    <button
                      key={project.id}
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      onMouseEnter={() => setHighlightedIndex(index)}
                      onClick={() => handleSelect(project.id)}
                      className={cn(
                        'w-full flex items-center justify-between px-3 py-2.5 rounded-lg text-sm transition-colors cursor-pointer text-left',
                        isSelected
                          ? 'bg-indigo-600/20 text-indigo-300 font-semibold'
                          : isHighlighted
                            ? 'bg-[#1e2330] text-[#f8fafc]'
                            : 'text-[#94a3b8] hover:text-[#f8fafc] hover:bg-[#1e2330]'
                      )}
                    >
                      <div className="flex items-center gap-2.5 truncate">
                        <span
                          className={cn(
                            'w-2.5 h-2.5 rounded-full shrink-0',
                            getProjectColor(project.id)
                          )}
                        />
                        <span className="truncate">{project.name}</span>
                        {Boolean(project.is_personal) && (
                          <span className="text-[10px] font-semibold uppercase tracking-wider px-1.5 py-0.5 rounded bg-indigo-500/15 text-indigo-300 border border-indigo-500/30 shrink-0">
                            Personal
                          </span>
                        )}
                      </div>
                      {isSelected && <Check className="w-4 h-4 text-indigo-400 shrink-0" />}
                    </button>
                  )
                })
              )}

              {onlyPersonalExists && !search.trim() && (
                <p className="px-3 pt-2 pb-1 text-xs text-[#64748b] border-t border-[#1e2333] mt-1">
                  No other projects assigned yet
                </p>
              )}
            </div>
          </div>,
          document.body
        )
      : null

  return (
    <div ref={containerRef} className="relative w-full" onKeyDown={handleKeyDown}>
      {/* Trigger Button: min-height 42px */}
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        title={disabled ? 'Stop the timer to change project' : undefined}
        onClick={() => (isOpen ? closeMenu() : openMenu())}
        className={cn(
          'w-full flex items-center justify-between gap-3 px-4 py-2.5 rounded-xl border text-[15px] font-medium transition-all cursor-pointer min-h-[42px]',
          'bg-[#0f1118] border-[#2e354a] text-[#f8fafc] hover:border-[#3e4763] shadow-sm',
          disabled && 'opacity-60 cursor-not-allowed'
        )}
      >
        <div className="flex items-center gap-2.5 truncate">
          <span
            className={cn(
              'w-2.5 h-2.5 rounded-full shrink-0',
              getProjectColor(selectedProjectId)
            )}
          />
          <span className="truncate">
            {selectedProject ? selectedProject.name : 'Select Project'}
          </span>
          {selectedProject && Boolean(selectedProject.is_personal) && (
            <span className="text-[10px] font-semibold uppercase tracking-wider px-1.5 py-0.5 rounded bg-indigo-500/15 text-indigo-300 border border-indigo-500/30 shrink-0">
              Personal
            </span>
          )}
        </div>
        <ChevronDown
          className={cn(
            'w-4 h-4 text-[#94a3b8] shrink-0 transition-transform',
            isOpen && 'rotate-180'
          )}
        />
      </button>

      {dropdownContent}
    </div>
  )
}
