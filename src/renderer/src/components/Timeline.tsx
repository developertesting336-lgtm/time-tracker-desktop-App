// src/renderer/src/components/Timeline.tsx
// Displays today's activity stream and saved sessions with same-app merging,
// 2s minimum focus filtering, system noise toggle, and matching total duration.

import React, { useState, useMemo } from 'react'
import { TimeEntry, Project } from '../../../preload'
import {
  TimelineActivityItem,
  computeDurationsAndFilterShortActivities,
  mergeConsecutiveAppActivities
} from '../../../shared/activityUtils'
import {
  calculateElapsedSeconds,
  formatDuration,
  formatEpochTime
} from '../../../shared/timeUtils'

interface TimelineProps {
  activities: TimelineActivityItem[]
  entries: TimeEntry[]
  projects: Project[]
}

export const Timeline: React.FC<TimelineProps> = ({ activities, entries, projects }) => {
  // Toggle for showing/hiding background system noise (Start, Search, Task Manager, Explorer without title)
  const [showSystem, setShowSystem] = useState<boolean>(false)

  // Helper to map project id to name
  const getProjectName = (projectId: string | null): string => {
    if (!projectId) return 'No project'
    const found = projects.find((p) => p.id === projectId)
    return found ? found.name : 'Unknown project'
  }

  // 1. Measure duration as: (next activity start OR now for current one) - this activity's start.
  // The 2s rule means windows focused for less than 2s are not saved/shown at all.
  const validFocusActivities = useMemo(() => {
    return computeDurationsAndFilterShortActivities(activities)
  }, [activities])

  // 2. Filter system noise according to user toggle (hidden by default)
  const filteredActivities = useMemo(() => {
    if (showSystem) return validFocusActivities
    return validFocusActivities.filter((item) => item.category !== 'system')
  }, [validFocusActivities, showSystem])

  // 3. Merge consecutive entries from the same app
  const visibleMergedActivities = useMemo(() => {
    return mergeConsecutiveAppActivities(filteredActivities)
  }, [filteredActivities])

  // 4. Timeline total equals strictly the sum of visible entries per specification
  const totalVisibleSeconds = useMemo(() => {
    return visibleMergedActivities.reduce((sum, item) => sum + Math.round(item.durationMs / 1000), 0)
  }, [visibleMergedActivities])

  return (
    <div className="card timeline-card">
      <div className="card-header">
        <div>
          <h3 className="card-title">Activity Timeline</h3>
          <span className="timeline-subtitle">Grouped by application</span>
        </div>

        <div className="timeline-header-controls">
          {/* Show System Activity Toggle */}
          <label className="toggle-label" title="Include Start Menu, Search, Desktop and Task Manager">
            <input
              type="checkbox"
              checked={showSystem}
              onChange={(e) => setShowSystem(e.target.checked)}
            />
            <span>Show system activity</span>
          </label>

          <span className="total-time-badge">
            Total: {formatDuration(totalVisibleSeconds)}
          </span>
        </div>
      </div>

      <div className="timeline-list">
        {visibleMergedActivities.length === 0 ? (
          <div className="timeline-empty">
            <p>No activity recorded yet today.</p>
            <small>Active window switches (focused &gt;= 2s) will appear here in real time.</small>
          </div>
        ) : (
          visibleMergedActivities.map((item, index) => {
            const itemSeconds = Math.round(item.durationMs / 1000)
            return (
              <div
                key={item.id ?? `${item.timestamp}-${item.appName}-${index}`}
                className={`timeline-item ${item.category === 'system' ? 'system-item' : ''}`}
              >
                <div className="timeline-time">{item.timestamp}</div>
                <div className="timeline-content">
                  <div className="timeline-header-line">
                    <span className="timeline-app">{item.appName}</span>
                    <span className="timeline-duration-tag">
                      {formatDuration(itemSeconds)}
                    </span>
                  </div>
                  <div className="timeline-title" title={item.title}>
                    {item.title}
                  </div>
                </div>
              </div>
            )
          })
        )}
      </div>

      {/* Completed Sessions Summary Footer - lists all saved sessions for today */}
      {entries.length > 0 && (
        <div className="timeline-sessions-footer">
          <div className="sessions-footer-title">
            Today's Saved Sessions ({entries.length})
          </div>
          <div className="sessions-list">
            {entries.map((entry) => {
              // Compute elapsed time using ONE shared timestamp function
              const durationSecs = calculateElapsedSeconds(
                entry.started_at,
                entry.ended_at,
                (entry.idle_seconds ?? 0) * 1000
              )
              return (
                <div key={entry.id} className="session-item">
                  <span className="session-project">{getProjectName(entry.project_id)}</span>
                  <span className="session-time">
                    {formatEpochTime(entry.started_at)} –{' '}
                    {entry.ended_at ? formatEpochTime(entry.ended_at) : 'Active'}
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
