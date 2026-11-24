import React from 'react'
import { TimelineActivityItem, computeDurationsAndFilterShortActivities } from '../../../shared/activityUtils'
import { formatDuration } from '../lib/utils'
import { Card, CardHeader, CardTitle, CardContent } from '../components/ui/Card'
import { Badge } from '../components/ui/Badge'
import { Clock, AppWindow, Monitor } from 'lucide-react'

interface TimelinePageProps {
  activities: TimelineActivityItem[]
}

export function TimelinePage({ activities }: TimelinePageProps): React.JSX.Element {
  // Apply the 2-second minimum focus filtering
  const validActivities = computeDurationsAndFilterShortActivities(activities)

  const todayFormatted = new Date().toLocaleDateString([], {
    weekday: 'short',
    month: 'short',
    day: 'numeric'
  })

  return (
    <Card className="border-[#1e2333] bg-[#131620] shadow-xl p-6">
      <CardHeader className="px-0 pt-0 pb-6 border-b border-[#1e2333]">
        <CardTitle className="text-lg font-semibold flex items-center justify-between text-[#f8fafc]">
          <span className="flex items-center gap-2.5">
            <Clock className="w-5 h-5 text-indigo-400" />
            Today&apos;s Activity Timeline ({todayFormatted})
          </span>
          <span className="text-sm font-normal text-[#94a3b8] font-mono bg-[#1e2330] px-3 py-1 rounded-lg border border-[#2e354a]">
            {validActivities.length} segments
          </span>
        </CardTitle>
      </CardHeader>

      <CardContent className="px-0 pb-0 pt-6">
        {validActivities.length === 0 ? (
          <div className="py-16 text-center text-[#94a3b8]">
            <AppWindow className="w-12 h-12 mx-auto mb-3 opacity-30 text-[#94a3b8]" />
            <p className="text-base font-medium text-[#f8fafc]">No activity segments recorded yet today.</p>
            <p className="text-sm text-[#64748b] mt-1">
              Active window focus segments will appear here in chronological order.
            </p>
          </div>
        ) : (
          <div className="relative pl-7 space-y-4 before:absolute before:left-3 before:top-3 before:bottom-3 before:w-0.5 before:bg-[#2e354a]">
            {validActivities.map((item, index) => {
              const isLive = item.endedAt === null
              const durationSeconds = Math.round(item.durationMs / 1000)
              const isSystem = item.category === 'system'

              return (
                <div key={`${item.id || item.startedAt}-${index}`} className="relative group">
                  {/* Node Dot */}
                  <span
                    className={`absolute -left-7 top-4 w-3.5 h-3.5 rounded-full border-2 transition-transform group-hover:scale-125 ${
                      isLive
                        ? 'bg-emerald-400 border-[#131620] ring-4 ring-emerald-500/20 animate-pulse'
                        : isSystem
                          ? 'bg-[#64748b] border-[#131620]'
                          : 'bg-indigo-500 border-[#131620]'
                    }`}
                  />

                  {/* Segment Content Card: more padding, 48-56px min row */}
                  <div className="p-4 rounded-xl border border-[#1e2333] bg-[#0f1118]/80 hover:bg-[#181c28] transition-colors min-h-[56px]">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      {/* Left: Icon, App Name (16px), Window Title (14px) */}
                      <div className="flex items-center gap-3.5 min-w-0">
                        <div className="p-2 rounded-xl bg-[#1e2330] border border-[#2e354a] shrink-0 text-[#94a3b8]">
                          {isSystem ? <Monitor className="w-4 h-4" /> : <AppWindow className="w-4 h-4 text-indigo-400" />}
                        </div>

                        <div className="min-w-0">
                          <div className="flex items-center gap-2.5">
                            <span className="font-semibold text-base text-[#f8fafc] truncate">
                              {item.appName || 'Unknown Application'}
                            </span>
                            {isLive && (
                              <Badge variant="success" dot className="text-xs py-0.5 px-2">
                                Live Focus
                              </Badge>
                            )}
                            {isSystem && (
                              <Badge variant="neutral" className="text-xs py-0.5 px-2">
                                System
                              </Badge>
                            )}
                          </div>

                          <p className="text-sm text-[#94a3b8] truncate mt-0.5 max-w-2xl">
                            {item.title || '(No title)'}
                          </p>
                        </div>
                      </div>

                      {/* Right: Timestamp and Duration badge (14px) */}
                      <div className="flex items-center gap-3 sm:self-center shrink-0">
                        <span className="text-sm text-[#64748b] font-mono">
                          {item.timestamp}
                        </span>
                        <span className="px-3 py-1 rounded-lg font-mono font-semibold text-sm bg-[#1e2330] text-[#f8fafc] border border-[#2e354a]">
                          {formatDuration(durationSeconds)}
                        </span>
                      </div>
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </CardContent>
    </Card>
  )
}
