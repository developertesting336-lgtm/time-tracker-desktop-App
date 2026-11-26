import React, { useState, useRef, useEffect } from 'react'
import { Project } from '../../../../../preload'
import { ChevronDown, Check, Search } from 'lucide-react'
import { cn } from '../../../lib/utils'

interface ProjectComboboxProps {
  projects: Project[]
  selectedProjectId: string | null
  onSelectProject: (projectId: string | null) => void
  disabled?: boolean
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

export function ProjectCombobox({
  projects,
  selectedProjectId,
  onSelectProject,
  disabled = false
}: ProjectComboboxProps): React.JSX.Element {
  const [isOpen, setIsOpen] = useState(false)
  const [search, setSearch] = useState('')
  const containerRef = useRef<HTMLDivElement>(null)

  const selectedProject = projects.find((p) => p.id === selectedProjectId)

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent): void => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false)
      }
    }
    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [])

  const filteredProjects = projects.filter((p) =>
    p.name.toLowerCase().includes(search.trim().toLowerCase())
  )

  return (
    <div ref={containerRef} className="relative w-full">
      {/* Trigger Button: min-height 42px */}
      <button
        type="button"
        disabled={disabled}
        onClick={() => !disabled && setIsOpen(!isOpen)}
        className={cn(
          'w-full flex items-center justify-between gap-3 px-4 py-2.5 rounded-xl border text-[15px] font-medium transition-all cursor-pointer min-h-[42px]',
          'bg-[#0f1118] border-[#2e354a] text-[#f8fafc] hover:border-[#3e4763] shadow-sm',
          disabled && 'opacity-60 cursor-not-allowed'
        )}
      >
        <div className="flex items-center gap-2.5 truncate">
          <span className={cn('w-2.5 h-2.5 rounded-full shrink-0', getProjectColor(selectedProjectId))} />
          <span className="truncate">{selectedProject ? selectedProject.name : 'Select Project'}</span>
        </div>
        <ChevronDown className="w-4 h-4 text-[#94a3b8] shrink-0" />
      </button>

      {/* Dropdown Menu */}
      {isOpen && (
        <div className="absolute top-full left-0 mt-2 w-full min-w-[240px] rounded-xl border border-[#2e354a] bg-[#131620] shadow-2xl z-50 p-2 animate-in fade-in-50 zoom-in-95">
          {/* Search Box */}
          <div className="relative mb-2">
            <Search className="w-4 h-4 absolute left-3 top-3 text-[#64748b]" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter projects..."
              className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-[#2e354a] bg-[#0f1118] text-[#f8fafc] placeholder:text-[#64748b] focus:outline-none focus:ring-2 focus:ring-indigo-500"
              autoFocus
            />
          </div>

          {/* Project List */}
          <div className="max-h-56 overflow-y-auto py-1 space-y-1">
            <button
              type="button"
              onClick={() => {
                onSelectProject(null)
                setIsOpen(false)
              }}
              className={cn(
                'w-full flex items-center justify-between px-3 py-2.5 rounded-lg text-sm transition-colors cursor-pointer text-left',
                selectedProjectId === null
                  ? 'bg-indigo-600/20 text-indigo-300 font-semibold'
                  : 'text-[#94a3b8] hover:text-[#f8fafc] hover:bg-[#1e2330]'
              )}
            >
              <div className="flex items-center gap-2.5 truncate">
                <span className="w-2.5 h-2.5 rounded-full bg-slate-500 shrink-0" />
                <span>No Project</span>
              </div>
              {selectedProjectId === null && <Check className="w-4 h-4 text-indigo-400 shrink-0" />}
            </button>

            {filteredProjects.map((project) => {
              const isSelected = selectedProjectId === project.id
              return (
                <button
                  key={project.id}
                  type="button"
                  onClick={() => {
                    onSelectProject(project.id)
                    setIsOpen(false)
                  }}
                  className={cn(
                    'w-full flex items-center justify-between px-3 py-2.5 rounded-lg text-sm transition-colors cursor-pointer text-left',
                    isSelected
                      ? 'bg-indigo-600/20 text-indigo-300 font-semibold'
                      : 'text-[#94a3b8] hover:text-[#f8fafc] hover:bg-[#1e2330]'
                  )}
                >
                  <div className="flex items-center gap-2.5 truncate">
                    <span className={cn('w-2.5 h-2.5 rounded-full shrink-0', getProjectColor(project.id))} />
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
            })}

            {filteredProjects.length === 0 && (
              <p className="px-3 py-3 text-xs text-[#64748b] text-center">No projects found</p>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
