// src/renderer/src/components/ProjectSelector.tsx
// Dropdown to select a project loaded dynamically from the SQLite database.

import React from 'react'
import { Project } from '../../../preload'

interface ProjectSelectorProps {
  projects: Project[]
  selectedProjectId: string | null
  onSelectProject: (projectId: string | null) => void
  disabled?: boolean
}

/**
 * Dropdown selector for assigning time sessions to a database-backed project.
 */
export const ProjectSelector: React.FC<ProjectSelectorProps> = ({
  projects,
  selectedProjectId,
  onSelectProject,
  disabled = false
}) => {
  return (
    <div className="project-selector">
      <label htmlFor="project-select" className="project-label">
        Project:
      </label>
      <select
        id="project-select"
        className="project-dropdown"
        value={selectedProjectId ?? ''}
        onChange={(e) => onSelectProject(e.target.value === '' ? null : e.target.value)}
        disabled={disabled}
      >
        <option value="">No project</option>
        {projects.map((project) => (
          <option key={project.id} value={project.id}>
            {project.name}
          </option>
        ))}
      </select>
    </div>
  )
}
