import { Link } from 'react-router-dom';

function formatDate(value) {
  return value
    ? new Date(value).toLocaleDateString(undefined, { timeZone: 'UTC' })
    : '';
}

export default function ProjectCard({ project, members = [] }) {
  const projectMembers = members.filter((member) => (
    member.user?.active
    && project.memberIds?.some((memberId) => String(memberId) === member.user.id)
  ));
  const manager = members.find((member) => member.user?.id === String(project.managerId));
  const visibleMembers = projectMembers.slice(0, 3);
  const remainingMembers = Math.max(0, (project.memberIds?.length ?? 0) - visibleMembers.length);

  return (
    <article className="project-card">
      <div className="project-card-topline">
        <span className={`project-status-badge project-status-${project.status}`}>
          {project.status?.replace(/_/g, ' ')}
        </span>
        {project.dueDate && <time dateTime={project.dueDate}>Due {formatDate(project.dueDate)}</time>}
      </div>
      <h3>{project.name}</h3>
      <p className="project-card-description">
        {project.description || 'No project description.'}
      </p>
      <div className="project-card-meta">
        <span>{manager ? `Managed by ${manager.user.name}` : 'Project manager assigned'}</span>
        <span>
          {visibleMembers.length
            ? `${visibleMembers.map((member) => member.user.name).join(', ')}${remainingMembers ? ` +${remainingMembers}` : ''}`
            : `${project.memberIds?.length ?? 0} members`}
        </span>
      </div>
      <div className="project-card-actions">
        <Link className="secondary-button" to={`/projects/${project._id}`}>Project details</Link>
        <Link className="text-button" to={`/tasks?project=${project._id}`}>View tasks</Link>
      </div>
    </article>
  );
}
