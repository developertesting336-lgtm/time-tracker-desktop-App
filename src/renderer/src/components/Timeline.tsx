// src/renderer/src/components/Timeline.tsx
// Displays today's recorded activities and time entries loaded from the SQLite database.

import React from 'react'
import { TimeEntry, Project } from '../../../preload'

export interface TimelineActivity {
  id?: number
  appName: string
  title: string
  timestamp: string
}

interface TimelineProps {
  activities: TimelineActivity[]
  entries: TimeEntry[]
  projects: Project[]
}

/**
 * Converts a total seconds integer into a formatted "Xh Ym Zs" or "HH:MM:SS" string.
 */
function formatDuration(seconds: number): string {
  if (seconds < 60) return `${seconds}s`
  const mins = Math.floor(seconds / 60)
  const remainingSecs = seconds % 60
  if (mins < 60) return `${mins}m ${remainingSecs}s`
  const hours = Math.floor(mins / 60)
  const remainingMins = mins % 60
  return `${hours}h ${remainingMins}m`
}

/**
 * Formats a millisecond epoch timestamp into "HH:mm:ss".
 */
function formatEpoch(ms: number): string {
  const d = new Date(ms)
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

export const Timeline: React.FC<TimelineProps> = ({ activities, entries, projects }) => {
  // Helper to find project name by ID
  const getProjectName = (projectId: string | null): string => {
    if (!projectId) return 'No project'
    const found = projects.find((p) => p.id === projectId)
    return found ? found.name : 'Unknown project'
  }

  // Calculate total tracked time today in seconds
  const totalTrackedSeconds = entries.reduce((total, entry) => {
    if (!entry.ended_at) return total
    const duration = Math.floor((entry.ended_at - entry.started_at) / 1000)
    return total + (duration > 0 ? duration : 0)
  }, 0)

  return (
    <div className="card timeline-card">
      <div className="card-header">
        <h3 className="card-title">Today's Timeline</h3>
        <div className="timeline-header-badges">
          <span className="activity-count">{activities.length} activities</span>
          <span className="total-time-badge">Total: {formatDuration(totalTrackedSeconds)}</span>
        </div>
      </div>

      <div className="timeline-list">
        {activities.length === 0 ? (
          <div className="timeline-empty">
            <p>No activity recorded yet today.</p>
            <small>Active window switches and timer events will appear here in real time.</small>
          </div>
        ) : (
          activities.map((item, index) => (
            <div key={item.id ?? `${item.timestamp}-${index}`} className="timeline-item">
              <div className="timeline-time">{item.timestamp}</div>
              <div className="timeline-content">
                <div className="timeline-app">{item.appName}</div>
                <div className="timeline-title" title={item.title}>
                  {item.title}
                </div>
              </div>
            </div>
          ))
        )}
      </div>

      {/* Completed Sessions Summary Footer */}
      {entries.length > 0 && (
        <div className="timeline-sessions-footer">
          <div className="sessions-footer-title">Today's Saved Sessions ({entries.length})</div>
          <div className="sessions-list">
            {entries.slice(0, 5).map((entry) => {
              const durationSecs = entry.ended_at
                ? Math.floor((entry.ended_at - entry.started_at) / 1000)
                : 0
              return (
                <div key={entry.id} className="session-item">
                  <span className="session-project">{getProjectName(entry.project_id)}</span>
                  <span className="session-time">
                    {formatEpoch(entry.started_at)} –{' '}
                    {entry.ended_at ? formatEpoch(entry.ended_at) : 'Active'}
                  </span>
                  <span className="session-duration">
                    {entry.ended_at ? formatDuration(durationSecs) : 'Running...'}
                  </span>
                </div>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
}
