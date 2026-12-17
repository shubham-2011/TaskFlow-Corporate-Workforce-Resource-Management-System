# TaskFlow Feature Build Plan

## Product direction

TaskFlow organizes work as projects containing tasks assigned to workspace members. The dashboard should show progress and risk; project and task pages handle operational work. Keep role checks on the server and do not expose private leave reasons or unrelated employee details in analytics.

## Current feature status

### Implemented foundation

- Route-specific dashboard, tasks, projects, team, and leave pages.
- Project detail with task totals and assigned/completed counts by member.
- Workspace-scoped project/task APIs and project-member assignment validation.
- ETag/`If-Match` version checks for concurrent project, task, and leave updates.
- Task activity records for successful changes, including assignment changes.
- Admin-only project creation; super admins/owners manage existing projects.
- Manager hierarchy controls: add employees as direct reports, update direct-report job titles/reporting lines, and unlink reports without removing workspace access.
- Read-only reporting graph for quick reference; hierarchy editing remains in separate controls.
- Leave requests, assigned manager review, private reasons, and task-impact lookup.
- Super Admin review of any pending workspace leave request as an audited override; self-approval remains forbidden.
- Manager-confirmed task reassignment for active direct employee reports (project tasks require project membership), plus Super Admin/Owner take-back or reassignment; assignment does not happen automatically or change feedback ratings.
- User self-service name/email updates, password changes, and SMTP-delivered one-time password-reset links.
- Resource requests for hardware, software/licences, access, cloud, or other needs through manager review, IT review, decisions, and explicit fulfilment; no inventory or procurement automation.
- Basic current-state task indicators and evidence-based 1–5 feedback with average ratings; workload-fit candidate ranking and historical performance analytics are not implemented yet.

### Not implemented yet

- Full inventory, procurement, purchase-order, and licence allocation/return workflows.
- Work estimates, working schedules, holidays, skills, capacity calculations, formal assignment history, and handover acknowledgements.
- A unified at-risk queue for due-soon and overdue tasks.
- Explainable leave-cover recommendation factors and historical performance analytics.
- Notifications, escalation workers, approval delegation, and outbox delivery.

## Feature build list

### P0 — project and task workflow

- Create projects, select members, create project tasks, and assign each task to an eligible active project member.
- Track status, priority, due date, and activity; show progress by project and assignee.
- Provide filters for project, assignee, status, priority, and deadline.
- Keep server-side workspace authorization and ETag conflict handling for all mutable records.

### P0 — permissions and team

- Super admins create projects and manage workspace roles.
- Super admins and owners can update/archive existing projects and manage tasks.
- Employees can create their own tasks and update tasks they created or are assigned, subject to API rules.
- Managers can manage reporting lines for their direct reports, view analytics, review leave assigned to them, and reassign accessible project tasks only to active direct employee reports who belong to that project.
- Managers cannot create projects/tasks or change task details, status, or archive state. Reassignment is a narrow, explicitly authorized exception.
- Removing a report clears only `managerId`; it does not delete the account, remove workspace membership, or revoke access.
- Keep displayed job titles separate from permission roles. Do not let a manager promote employees to privileged roles.

### P1 — absence and missed-deadline continuity

1. Treat pending leave as a planning signal only. An approved leave request makes the employee unavailable for the approved date range.
2. Before leave approval, show the approver open tasks due during the absence. Do not expose the private reason beyond the requester and assigned approver.
3. Detect overdue tasks as active tasks whose due date is before the current UTC calendar date; show due-soon tasks separately. Never silently change due dates or status.
4. For each at-risk task, show its project, current owner, status, priority, deadline, and reason it was flagged (approved leave overlap or overdue).
5. Suggest only active workspace members who are members of that project. Exclude the current owner and anyone unavailable during the task's relevant period. The API rejects assignment to an employee with approved leave on the task date (or today when no due date is set).
6. Until schedules, effort estimates, and skills are implemented, present eligible candidates without claiming an accurate capacity/skill ranking. Counts of open tasks may be shown as context, not as capacity.
7. Require an authorized manager/owner to confirm reassignment. Preserve the current ETag, reject stale writes with `409`, and record the actor and old/new assignee in task activity.
8. For high-risk work, add a handover with blockers, remaining work, next action, and replacement acknowledgement before considering the transfer complete.
9. On return from leave, review remaining work; never automatically restore the previous assignee.

The candidate formula, tie-breaking, limitations, and acceptance tests are in [PERFORMANCE_AND_REASSIGNMENT_PLAN.md](./PERFORMANCE_AND_REASSIGNMENT_PLAN.md). The initial workload-fit value is only a recommendation heuristic, not an employee-performance score.

### P1 — performance indicators and feedback

- Show the average of explicit 1–5 evidence-based feedback ratings with the selected period and entry count; do not automate ratings or rank employees.
- Managers can append coaching/recognition/concern feedback for direct reports; super admins/owners can provide workspace feedback with a recorded reason.
- Employees can read and respond to their own feedback; privileged workspace reads and writes are audited. This workflow is implemented.
- Do not claim historical on-time performance until completion timestamps and assignment history support accurate attribution.
- Follow the role matrix, API plan, privacy rules, and tests in [PERFORMANCE_AND_REASSIGNMENT_PLAN.md](./PERFORMANCE_AND_REASSIGNMENT_PLAN.md).

### P1 — resource requests (MVP implemented)

- Let an employee submit a request for hardware, software/licences, access, or cloud resources, optionally linked to a project/task.
- Capture only operational details: category, description, quantity, business justification, needed-by date, and related work. Reject credentials, API keys, passwords, and secrets.
- Use a staged workflow: employee submission → manager decision → IT feasibility/availability review → finance/procurement only when a purchase is needed → explicit fulfilment.
- Keep approval separate from ordering and fulfilment. Record each decision with actor, role/stage, timestamp, and reason; never allow a client to patch the status directly.
- Keep full inventory, procurement integrations, budgets, licence-seat management, and returns out of the first resource-request slice.

### P2 — capacity and continuity

- Add work schedules, holidays, task effort/remaining estimates, and skills only after the simple leave/deadline flow is reliable.
- Calculate workload from remaining effort and available working hours; handle zero availability and missing estimates explicitly.
- Add formal assignment-history and handover records, lifecycle queues for deactivated/transferred staff, and authorized manager confirmation.
- Add approval delegation and overdue escalation only with scoped policies, audit history, and repeat-safe commands.

### P2 — reliability and notifications

- Use MongoDB transactions for coupled state/history writes where the deployment supports replica sets.
- Use conditional database updates for concurrent edits and asset/licence allocation; use unique indexes to prevent duplicate active assignments.
- Add persistent idempotency keys for retryable commands and a transactional outbox before delivering email/notifications asynchronously.
- Keep Redis locks out of the design. Redis is not authoritative for task ownership, approvals, leave, or resource availability.

## Communication and API decisions

```text
React + Axios -- HTTPS/JSON REST (/api/v1) --> Express
  -> authentication, CSRF, workspace/role authorization, validation
  -> domain controller/service
  -> Mongoose --> MongoDB
```

- REST is the source of truth for reads and commands. The browser never connects directly to MongoDB.
- Use `GET` for reads, `POST` for resource workflow commands such as submit/approve/fulfil, and allowlisted `PATCH` for field changes. Task reassignment uses its dedicated `PATCH /tasks/:taskId/assignee` endpoint with `If-Match`.
- Keep workspace IDs in the route and scope every database query by authorized workspace.
- Use one API process (modular monolith); do not add GraphQL, microservices, or a separately deployed gateway for the current product.
- If live updates become necessary, use authenticated, workspace-scoped SSE for one-way notifications; use WebSockets only for a demonstrated two-way feature. Clients still fetch authoritative state through REST.

## Concurrency and locking

- Return a strong ETag for each mutable task/project/leave request; require the matching `If-Match` on edits and actions.
- Update with one atomic predicate containing resource ID, workspace ID, and expected version, then increment the version. A stale write returns `409` without partial history.
- Use MongoDB transactions for a business update plus its history/audit/outbox record when transaction guarantees are required.
- For future asset/licence allocation, atomically claim only an available item/seat in MongoDB; never check availability in application memory and then write unconditionally.
- Do not use Redis/distributed locks for correctness. Do not automatically replay stale client payloads.

## Implementation sequence

1. Finish and verify role boundaries, hierarchy, project/task permissions, and manager reassignment.
2. Extend leave impact with eligible replacement candidates and the documented workload-fit factors; keep manager confirmation mandatory.
3. Implement evidence-based feedback, employee responses, and an audited, role-scoped average rating. Broader task indicators remain future work.
4. Add formal assignment history and completion timestamps before publishing historical completion/on-time metrics.
5. Build the minimum resource-request lifecycle with role-separated decisions and explicit fulfilment.
6. Add workload estimates/schedules and skill-aware recommendations; validate with real data before tuning the formula.
7. Add outbox-backed notifications, escalation, procurement, inventory, licences, and reporting as separate later increments.

## Acceptance checks

- A manager cannot create projects/tasks or edit task details/status/archive, but can reassign an accessible task only to an active direct employee report who is a project member.
- A reassignment rejects inactive or non-project members and requires the current ETag; successful changes identify the actor and assignment change in task activity.
- A reassignment or due-date change rejects an assignee whose approved leave overlaps the task date.
- Leave impact and overdue views never reassign automatically or disclose private leave details broadly.
- Candidate suggestions display the documented factors and never imply capacity/skill certainty when schedule/estimate/skill data is missing.
- Feedback ratings show the average, entry count, and period; no automated score or employee ranking is produced.
- Taking back or reassigning a task does not change a feedback rating; any rating update is a separate evidence-based feedback action.
- Resource approvals and fulfilment are distinct transitions with role checks and an auditable history.
- Dashboard and project totals are derived from authorized live data, not mock values.
