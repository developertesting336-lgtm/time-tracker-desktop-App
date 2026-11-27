import React from 'react'
import { LayoutDashboard, Users, FolderKanban, BarChart3, Clock, LogOut } from 'lucide-react'
import { AuthStatus, TimerStatus } from '../../../../preload'

export type SidebarSection = 'overview' | 'team' | 'projects' | 'reports' | 'timer'

interface SidebarShellProps {
  activeSection: SidebarSection
  onSelectSection: (section: SidebarSection) => void
  authStatus: AuthStatus
  timerStatus: TimerStatus
  onSignOut: () => void
  children: React.ReactNode
}

export function SidebarShell({
  activeSection,
  onSelectSection,
  authStatus,
  timerStatus,
  onSignOut,
  children
}: SidebarShellProps): React.JSX.Element {
  const role = authStatus.user?.role
  const isAdmin = role === 'admin'
  const timerActive = timerStatus === 'running' || timerStatus === 'paused'

  const navItems: Array<{
    id: SidebarSection
    label: string
    icon: React.ReactNode
    visible: boolean
  }> = [
    {
      id: 'overview',
      label: 'Overview',
      icon: <LayoutDashboard className="w-4 h-4" />,
      visible: true
    },
    {
      id: 'team',
      label: 'Team',
      icon: <Users className="w-4 h-4" />,
      visible: isAdmin
    },
    {
      id: 'projects',
      label: 'Projects',
      icon: <FolderKanban className="w-4 h-4" />,
      visible: true
    },
    {
      id: 'reports',
      label: 'Reports',
      icon: <BarChart3 className="w-4 h-4" />,
      visible: true
    }
  ]

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-[#090a0f] text-[#f8fafc]">
      <aside className="w-56 shrink-0 border-r border-[#1e2333] bg-[#0f1118] flex flex-col justify-between p-4 select-none">
        <div className="space-y-6">
          <div className="px-2 pt-1">
            <div className="text-sm font-bold tracking-tight text-[#f8fafc]">Time Tracker</div>
            {authStatus.user && (
              <div className="mt-1.5 flex items-center gap-2">
                <span className="text-[11px] font-semibold uppercase tracking-wider px-2 py-0.5 rounded-full bg-indigo-500/15 text-indigo-300 border border-indigo-500/30">
                  {authStatus.user.role}
                </span>
              </div>
            )}
          </div>

          <nav className="space-y-1">
            {navItems
              .filter((item) => item.visible)
              .map((item) => {
                const isActive = activeSection === item.id
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onSelectSection(item.id)}
                    className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-sm font-medium cursor-pointer transition-colors ${
                      isActive
                        ? 'bg-indigo-600 text-white shadow-sm'
                        : 'text-[#94a3b8] hover:text-[#f8fafc] hover:bg-[#181c28]'
                    }`}
                  >
                    {item.icon}
                    <span>{item.label}</span>
                  </button>
                )
              })}

            <div className="my-3 border-t border-[#1e2333]" />

            <button
              type="button"
              onClick={() => onSelectSection('timer')}
              className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-sm font-medium cursor-pointer transition-colors ${
                activeSection === 'timer'
                  ? 'bg-indigo-600 text-white shadow-sm'
                  : 'text-[#94a3b8] hover:text-[#f8fafc] hover:bg-[#181c28]'
              }`}
            >
              <Clock className="w-4 h-4" />
              <span>Timer</span>
            </button>
          </nav>
        </div>

        <div className="border-t border-[#1e2333] pt-3 space-y-2">
          {authStatus.user && (
            <div className="px-2">
              <div className="text-xs font-medium text-[#e2e8f0] truncate">
                {authStatus.user.name}
              </div>
              <div className="text-[11px] text-[#64748b] truncate">{authStatus.user.email}</div>
            </div>
          )}
          <button
            type="button"
            onClick={onSignOut}
            disabled={timerActive}
            title={timerActive ? 'Stop the timer before signing out' : 'Sign out'}
            className="w-full flex items-center gap-2 px-3 py-2 rounded-xl text-xs font-medium text-[#94a3b8] hover:text-[#f8fafc] hover:bg-[#181c28] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer transition-colors"
          >
            <LogOut className="w-4 h-4" />
            <span>Sign out</span>
          </button>
        </div>
      </aside>

      <div className="flex-1 min-w-0 flex flex-col overflow-hidden">{children}</div>
    </div>
  )
}
