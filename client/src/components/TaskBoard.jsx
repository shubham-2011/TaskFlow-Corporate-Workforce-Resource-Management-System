import { Link } from 'react-router-dom';

function formatDate(value) {
  return value
    ? new Date(value).toLocaleDateString(undefined, { timeZone: 'UTC' })
    : 'No due date';
}

function TaskCard({ task, membersById, projectsById, onOpen }) {
  const assignee = membersById.get(String(task.assigneeId));
  const project = projectsById.get(String(task.projectId));

  return (
    <article className="kanban-task-card">
      <div className="kanban-task-card-topline">
        <span className={`priority priority-${task.priority}`}>{task.priority}</span>
        {task.isBlocked && <span className="task-blocked-badge">Blocked</span>}
      </div>
      <button className="kanban-task-title" type="button" onClick={() => onOpen(task)}>
        {task.title}
      </button>
      {project && <Link className="kanban-task-project" to={`/projects/${project._id}`}>{project.name}</Link>}
      <div className="kanban-task-footer">
        <span>{assignee?.user?.name ?? (task.assigneeId ? 'Unavailable member' : 'Unassigned')}</span>
        <time dateTime={task.dueDate ?? undefined}>{formatDate(task.dueDate)}</time>
      </div>
      <button className="kanban-task-details" type="button" onClick={() => onOpen(task)}>
        Open task details
      </button>
    </article>
  );
}

export default function TaskBoard({
  tasks,
  statuses,
  members = [],
  projects = [],
  onOpenTask,
  isPartial,
}) {
  const membersById = new Map(members.map((member) => [String(member.user?.id), member]));
  const projectsById = new Map(projects.map((project) => [String(project._id), project]));

  return (
    <div className="kanban-board-region">
      {isPartial && (
        <p className="kanban-partial-notice">
          Showing this page of filtered task results. Use the task pagination to see additional tasks.
        </p>
      )}
      <div className="kanban-board" aria-label="Task board">
        {statuses.map((status) => {
          const columnTasks = tasks.filter((task) => task.status === status.value);
          return (
            <section className={`kanban-column kanban-column-${status.value}`} key={status.value}>
              <header className="kanban-column-header">
                <div>
                  <span className={`kanban-column-indicator kanban-indicator-${status.value}`} aria-hidden="true" />
                  <h3>{status.label}</h3>
                </div>
                <span className="kanban-column-count" aria-label={`${columnTasks.length} tasks`}>
                  {columnTasks.length}
                </span>
              </header>
              {columnTasks.length ? (
                <div className="kanban-column-cards">
                  {columnTasks.map((task) => (
                    <TaskCard
                      key={task._id}
                      task={task}
                      membersById={membersById}
                      projectsById={projectsById}
                      onOpen={onOpenTask}
                    />
                  ))}
                </div>
              ) : (
                <p className="kanban-column-empty">No tasks in this status.</p>
              )}
            </section>
          );
        })}
      </div>
    </div>
  );
}
