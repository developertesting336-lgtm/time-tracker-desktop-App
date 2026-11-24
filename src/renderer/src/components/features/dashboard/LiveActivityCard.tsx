import React, { useState, useEffect } from 'react'
import { ActivityState } from '../../../../../preload'
import { Card, CardHeader, CardTitle, CardContent } from '../../ui/Card'
import { Badge } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import { AppWindow, Monitor, Laptop, Lock, Moon, Pause, AlertCircle, ShieldAlert } from 'lucide-react'
import { formatDuration } from '../../../lib/utils'

interface LiveActivityCardProps {
  activityState: ActivityState
  onOpenSettings?: () => void
}

export function LiveActivityCard({
  activityState,
  onOpenSettings
}: LiveActivityCardProps): React.JSX.Element {
  const [activeDurationSecs, setActiveDurationSecs] = useState<number>(0)

  useEffect(() => {
    setActiveDurationSecs(Math.max(0, Math.floor((Date.now() - activityState.updatedAt) / 1000)))

    if (activityState.status !== 'tracking' && activityState.status !== 'self') {
      return
    }

    const intervalId = setInterval(() => {
      setActiveDurationSecs(Math.max(0, Math.floor((Date.now() - activityState.updatedAt) / 1000)))
    }, 1000)

    return () => clearInterval(intervalId)
  }, [activityState.updatedAt, activityState.status])

  const renderStatusDetails = (): {
    icon: React.ReactNode
    badge: React.ReactNode
    title: string
    description: string
  } => {
    switch (activityState.status) {
      case 'tracking':
        return {
          icon: <AppWindow className="w-6 h-6 text-indigo-400" />,
          badge: <Badge variant="success" dot className="text-[13px]">Active Focus</Badge>,
          title: activityState.appName || 'Active Window',
          description: activityState.windowTitle || '(No window title)'
        }
      case 'self':
        return {
          icon: <Laptop className="w-6 h-6 text-indigo-400" />,
          badge: <Badge variant="default" dot className="text-[13px]">Time Tracker</Badge>,
          title: 'Time Tracker Desktop',
          description: 'Focusing on our application'
        }
      case 'desktop':
        return {
          icon: <Monitor className="w-6 h-6 text-[#94a3b8]" />,
          badge: <Badge variant="neutral" className="text-[13px]">Desktop</Badge>,
          title: 'Desktop / Background',
          description: 'No active application window focused'
        }
      case 'idle':
        return {
          icon: <AlertCircle className="w-6 h-6 text-amber-400" />,
          badge: <Badge variant="warning" className="text-[13px]">Idle Pause</Badge>,
          title: 'System Inactivity',
          description: 'Timer paused after 30 seconds of no keyboard/mouse input'
        }
      case 'locked':
        return {
          icon: <Lock className="w-6 h-6 text-amber-400" />,
          badge: <Badge variant="warning" className="text-[13px]">Screen Locked</Badge>,
          title: 'Screen Locked',
          description: 'Timer automatically paused until user unlocks'
        }
      case 'sleeping':
        return {
          icon: <Moon className="w-6 h-6 text-amber-400" />,
          badge: <Badge variant="warning" className="text-[13px]">Sleeping</Badge>,
          title: 'System Suspend',
          description: 'Computer is sleeping or in standby mode'
        }
      case 'permission_denied':
        return {
          icon: <ShieldAlert className="w-6 h-6 text-rose-400" />,
          badge: <Badge variant="danger" className="text-[13px]">Permission Required</Badge>,
          title: 'Screen Capture Permission',
          description: 'macOS requires Screen Recording permissions to read window titles'
        }
      case 'paused':
      default:
        return {
          icon: <Pause className="w-6 h-6 text-[#94a3b8]" />,
          badge: <Badge variant="neutral" className="text-[13px]">Tracking Paused</Badge>,
          title: 'Tracker Inactive',
          description: 'Start or resume the timer to monitor active windows'
        }
    }
  }

  const { icon, badge, title, description } = renderStatusDetails()

  return (
    <Card className="border-[#1e2333] bg-[#131620] shadow-xl h-full flex flex-col justify-between">
      <CardHeader className="flex flex-row items-center justify-between pb-3 space-y-0 p-6">
        <CardTitle className="text-lg font-semibold text-[#f8fafc]">
          Current Activity
        </CardTitle>
        {badge}
      </CardHeader>

      <CardContent className="space-y-6 pt-0 p-6 flex-1 flex flex-col justify-between">
        <div className="flex items-start gap-4">
          <div className="w-12 h-12 rounded-xl bg-[#1e2330] border border-[#2e354a] flex items-center justify-center shrink-0">
            {icon}
          </div>

          <div className="min-w-0 flex-1">
            <h4 className="text-base font-semibold text-[#f8fafc] truncate" title={title}>
              {title}
            </h4>
            <p className="text-sm text-[#94a3b8] truncate mt-1 leading-normal" title={description}>
              {description}
            </p>
          </div>
        </div>

        {/* Duration active counter */}
        {(activityState.status === 'tracking' || activityState.status === 'self') && (
          <div className="flex items-center justify-between pt-4 border-t border-[#1e2333] text-sm">
            <span className="text-[#94a3b8]">Current window focus duration</span>
            <span className="font-mono font-semibold text-base text-[#f8fafc]">
              {formatDuration(activeDurationSecs)}
            </span>
          </div>
        )}

        {activityState.status === 'permission_denied' && onOpenSettings && (
          <div className="pt-2">
            <Button variant="outline" size="md" onClick={onOpenSettings} className="w-full text-[15px]">
              Open Settings
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  )
}
