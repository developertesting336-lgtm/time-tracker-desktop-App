import React from 'react'
import { TaskStatus } from '../../../preload'
import { Badge } from './ui/Badge'

interface TaskStatusBadgeProps {
  status: TaskStatus
}

export function TaskStatusBadge({ status }: TaskStatusBadgeProps): React.JSX.Element {
  if (status === 'completed') {
    return (
      <Badge variant="success" className="whitespace-nowrap">
        Completed
      </Badge>
    )
  }
  if (status === 'in_progress') {
    return (
      <Badge variant="warning" className="whitespace-nowrap">
        In Progress
      </Badge>
    )
  }
  return (
    <Badge variant="neutral" className="whitespace-nowrap">
      Pending
    </Badge>
  )
}
