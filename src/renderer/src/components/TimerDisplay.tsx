// TimerDisplay.tsx
// Displays the current session timer (HH:MM:SS) and the Start/Stop toggle button.

import React from 'react'

interface TimerDisplayProps {
  isRunning: boolean
  elapsedSeconds: number
  onToggleTimer: () => void
}

/**
 * Helper to convert total elapsed seconds into formatted "HH:MM:SS".
 */
function formatTime(totalSeconds: number): string {
  const hours = Math.floor(totalSeconds / 3600)
  const minutes = Math.floor((totalSeconds % 3600) / 60)
  const seconds = totalSeconds % 60

  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`
}

/**
 * Timer display with large digital clock and action button.
 */
export const TimerDisplay: React.FC<TimerDisplayProps> = ({
  isRunning,
  elapsedSeconds,
  onToggleTimer
}) => {
  return (
    <div className="timer-display-container">
      <div className="timer-clock">{formatTime(elapsedSeconds)}</div>
      <button
        type="button"
        className={`timer-button ${isRunning ? 'button-stop' : 'button-start'}`}
        onClick={onToggleTimer}
      >
        {isRunning ? 'Stop Timer' : 'Start Timer'}
      </button>
    </div>
  )
}
