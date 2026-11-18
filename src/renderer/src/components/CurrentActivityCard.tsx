// CurrentActivityCard.tsx
// Displays the currently focused application and window title in real time.

import React from 'react'

interface CurrentActivityCardProps {
  activity: {
    appName: string
    title: string
    timestamp: string
  } | null
}

/**
 * Card component highlighting the active foreground window.
 */
export const CurrentActivityCard: React.FC<CurrentActivityCardProps> = ({ activity }) => {
  return (
    <div className="card current-activity-card">
      <div className="card-header">
        <span className="live-indicator">● LIVE</span>
        <h3 className="card-title">Current Activity</h3>
      </div>
      {activity ? (
        <div className="activity-details">
          <div className="activity-row">
            <span className="activity-label">Application:</span>
            <span className="activity-app-name">{activity.appName}</span>
          </div>
          <div className="activity-row">
            <span className="activity-label">Window Title:</span>
            <span className="activity-window-title" title={activity.title}>
              {activity.title}
            </span>
          </div>
          <div className="activity-footer">
            <span className="activity-time">Detected at {activity.timestamp}</span>
          </div>
        </div>
      ) : (
        <div className="activity-empty">
          <p>No external activity detected yet.</p>
          <small>Switch to another app (Chrome, VS Code, etc.) to see live tracking.</small>
        </div>
      )}
    </div>
  )
}
