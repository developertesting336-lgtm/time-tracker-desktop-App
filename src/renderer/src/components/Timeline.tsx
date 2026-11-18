// Timeline.tsx
// Displays a chronological list of today's active window changes (newest first).

import React from 'react'

interface ActivityItem {
  appName: string
  title: string
  timestamp: string
}

interface TimelineProps {
  activities: ActivityItem[]
}

/**
 * Timeline component displaying the chronological stream of window events.
 */
export const Timeline: React.FC<TimelineProps> = ({ activities }) => {
  return (
    <div className="card timeline-card">
      <div className="card-header">
        <h3 className="card-title">Activity Timeline</h3>
        <span className="activity-count">{activities.length} events</span>
      </div>

      <div className="timeline-list">
        {activities.length === 0 ? (
          <div className="timeline-empty">
            <p>No activity recorded yet.</p>
            <small>Active window switches will appear here in real time.</small>
          </div>
        ) : (
          activities.map((item, index) => (
            <div key={`${item.timestamp}-${index}`} className="timeline-item">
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
    </div>
  )
}
