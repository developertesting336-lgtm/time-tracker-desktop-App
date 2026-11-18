// src/renderer/src/components/TimerDisplay.tsx
// Displays the current session timer (HH:MM:SS) using the shared time utility, with clear Paused badge.

import React from 'react'
import { formatTime } from '../../../shared/timeUtils'

interface TimerDisplayProps {
  isRunning: boolean
  isPaused: boolean
  elapsedSeconds: number
  onToggleTimer: () => void
}

/**
 * Timer display with digital clock, status badge, and action button.
 */
export const TimerDisplay: React.FC<TimerDisplayProps> = ({
  isRunning,
  isPaused,
  elapsedSeconds,
  onToggleTimer
}) => {
  return (
    <div className="timer-display-container">
      {/* Status Badge */}
      <div className="timer-status-row">
        {isRunning && <span className="timer-badge active">● Recording</span>}
        {isPaused && <span className="timer-badge paused">⏸ Paused – idle</span>}
        {!isRunning && !isPaused && <span className="timer-badge idle">Ready</span>}
      </div>

      {/* Clock Display */}
      <div className={`timer-clock ${isPaused ? 'paused-clock' : ''}`}>
        {formatTime(elapsedSeconds)}
      </div>

      {/* Action Button */}
      <button
        type="button"
        className={`timer-button ${isRunning ? 'button-stop' : 'button-start'}`}
        onClick={onToggleTimer}
      >
        {isRunning ? 'Stop Timer' : isPaused ? 'Restart Timer' : 'Start Timer'}
      </button>
    </div>
  )
}
