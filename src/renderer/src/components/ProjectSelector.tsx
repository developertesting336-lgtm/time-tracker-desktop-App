// ProjectSelector.tsx
// Dropdown selector allowing the user to assign the current timer session to a project.

import React from 'react'

// Hardcoded projects list for Phase 3
const PROJECTS = ['No project', 'Project A', 'Project B', 'Project C']

interface ProjectSelectorProps {
  selectedProject: string
  onSelectProject: (project: string) => void
}

/**
 * Dropdown component to select an active project.
 */
export const ProjectSelector: React.FC<ProjectSelectorProps> = ({
  selectedProject,
  onSelectProject
}) => {
  return (
    <div className="project-selector">
      <label htmlFor="project-select" className="project-label">
        Project:
      </label>
      <select
        id="project-select"
        className="project-dropdown"
        value={selectedProject}
        onChange={(e) => onSelectProject(e.target.value)}
      >
        {PROJECTS.map((project) => (
          <option key={project} value={project}>
            {project}
          </option>
        ))}
      </select>
    </div>
  )
}
