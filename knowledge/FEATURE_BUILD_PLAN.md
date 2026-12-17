# TaskFlow Feature Build Plan

## Product direction

TaskFlow organizes work as projects containing tasks assigned to workspace members. The dashboard should show progress and risk; project and task pages handle operational work. Keep role checks on the server and do not expose private leave reasons or unrelated employee details in analytics.

## Current feature status

### Implemented foundation

- Route-specific dashboard, tasks, projects, team, and leave pages.
- Project detail with task totals and assigned/completed counts by member.
- Task and project detail editing and archiving in the UI, with role-gated controls, task filters, and a visible task activity timeline.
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
- Resource requests for hardware, software/licences, access, cloud, or other needs through manager review, IT review, decisions, and explicit fulfilment.
- Workspace-scoped, privacy-safe at-risk queue API and dashboard view for overdue, due-soon, and visible leave-overlap task flags, with project filters and pagination.
- Basic current-state task indicators, evidence-based 1–5 feedback with average ratings, and explainable leave-cover workload-fit recommendations are implemented; historical performance analytics are not.

### Not implemented yet

- Full inventory, procurement, purchase-order, and licence allocation/return workflows.
- Work estimates, working schedules, holidays, skills, capacity calculations, formal assignment history, and handover acknowledgements.
- Historical performance analytics.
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
- Task handoff has no separate accept/decline state: after a manager assigns an eligible task, the employee sees it in Tasks and updates its status as work progresses; the server validates assignment/creator/admin authority and the task ETag.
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
6. Until schedules, effort estimates, and skills are implemented, label the open/overdue/due-soon task-count formula as a workload-fit estimate, not capacity or skill ranking.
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

Deliver these phases in order. Keep each phase small enough to validate independently; do not start a later phase while its data or authorization prerequisites are incomplete.

### Phase 0 — reconcile scope and contracts

- Correct stale status statements in the README and Markdown docs before using them as acceptance criteria. In particular, keep the implemented task reassignment, feedback, and resource-request behavior consistent across documents.
- Agree API request/response shapes, workspace-role matrix, privacy rules, and the owner for each workflow before adding UI.
- Keep REST as the source of truth; do not add GraphQL, Redis locks, or realtime infrastructure without a demonstrated requirement.

**Exit checks:** documents distinguish implemented, partial, and planned behavior; each planned feature has an API contract, authorization rule, and testable acceptance criteria.

### Phase 1 — at-risk work queue (implemented)

- Add a workspace task view for overdue tasks, tasks due within seven UTC calendar days, and open tasks overlapping pending/approved leave review.
- Show task title, project, owner, status, priority, due date, and an explicit flag reason. Never expose leave reasons in the team queue.
- Reuse existing task and leave data; do not change ownership, status, or due dates automatically.
- Add role-scoped filters and an empty state that distinguishes “no at-risk work” from “no access.”

**Exit checks:** API tests cover UTC date boundaries and access; archived/completed tasks are excluded; leave reasons are not returned; opening the dashboard queue is read-only. Dashboard supports risk/project filters, pagination, loading/error/empty states, and a dedicated `/at-risk` route.

### Phase 2 — explainable leave-cover recommendations (implemented)

- Return eligible candidates with each affected task in the leave-impact response.
- Exclude inactive users, the current assignee, non-project members, direct reports not eligible under hierarchy policy, and employees with approved leave on the task’s relevant date.
- Initially sort eligible candidates with the documented open/overdue/due-soon workload-count heuristic. Return factor counts and label the result “Workload fit (estimate)”; if no candidate qualifies, show that explicitly.
- Require a manager or authorized admin to confirm assignment using the existing task ETag. Preserve status and due date and record the actor and old/new assignee.
- Do not use feedback ratings in workload-fit calculations.

**Exit checks:** candidate eligibility, approved-versus-pending leave, workload factors, deterministic ordering, and empty-candidate tests pass; assignment requires an explicit ETag-protected action; recommendations never mutate assignment; task assignment still enforces leave and project membership.

### Phase 3 — assignment history and handovers

- Add append-only assignment records with prior/new assignee, actor, reason, task version, and timestamp. Write them transactionally with task changes and activity.
- Add a completion timestamp and set/clear it consistently as task status changes; ensure edits, retries, and stale writes cannot create duplicate history.
- Add a handover record for work transfers: completed work, remaining work, blockers, next action, and replacement acknowledgement.
- Decide and document whether handover is optional or mandatory by task risk before making it a reassignment gate. Do not silently block existing task transfers without a clear UI explanation.
- Do not fabricate historical ownership or completion data for existing tasks. Start trustworthy historical metrics from the rollout date unless reliable source records exist.

**Exit checks:** transaction rollback leaves task and history consistent; concurrent updates create one valid ownership transition; handover visibility is role-scoped; completion attribution uses the assignee at completion time.

### Phase 4 — contextual performance reporting

- Add a bounded-period performance endpoint and employee-facing/team views using current task counts, assignment history, completion timestamps, and approved leave availability where appropriate.
- Display each metric’s date range, numerator/denominator, and limitations. Add historical on-time rates only when assignment attribution is reliable.
- Keep the implemented feedback workflow separate: ratings are explicit human-entered feedback averages with entry count/date range, never an automated score or employee ranking.
- Audit privileged workspace-wide feedback reads and writes; document retention, correction, and employee-response procedures.

**Exit checks:** managers see only direct reports; employees see/respond only to their own feedback; privileged access is audited; no metric uses private leave reasons or protected characteristics; historical metrics exclude unreconstructable data.

### Phase 5 — capacity-aware planning

- Add work schedules, holidays, task effort/remaining estimates, skills, and blocker context with explicit ownership and update rules.
- Replace the simple workload heuristic only after inputs are populated and validated; keep skill match, capacity, deadline fit, and project familiarity visible as separate factors.
- Handle zero availability and missing estimates as “insufficient data.” Treat all recommendations as advisory and require manager confirmation.

**Exit checks:** tests cover zero/missing data, leave/schedule overlap, project eligibility, and deterministic ranking; no unverified factor is presented as fact or used as an employment score.

### Phase 6 — resource inventory and procurement

- Implemented tracked assets, assignment/return, append-only maintenance transitions, licence-seat allocation/revocation, finance/procurement review, purchase-order recording, receipt, and explicit fulfilment.
- Asset and licence availability are claimed atomically with conditional MongoDB writes in transactions. Maintenance, assignment, request, purchase-order, and audit history are persisted.
- Approval, order, receipt, and fulfilment remain separate transitions with ETag/state checks. Purchase recording is manual; no payment processor, procurement vendor, or API key is used.
- Authorization is role-based (IT Admin for inventory, Finance/Procurement for purchase review/order, Procurement/IT for receipt); order amounts are schema-bounded and are not an external payment authorization.

**Exit checks:** passed focused integration tests for concurrent asset/seat allocation, maintenance history, finance/procurement review, order, receipt, duplicate ordering, and fulfilment. Client lint and production build pass.

### Phase 7 — reliable notifications and delegated approvals

- Implemented a transactional outbox and retrying worker for generic in-app resource/leave notifications. Outbox and workflow events commit together; notification creation and delivery state are transactional and deduplicated.
- Implemented persistent idempotency keys for leave, resource-request, inventory, and delegation POST commands. Request-hash mismatch conflicts; response snapshots expire after 24 hours.
- Implemented scoped, time-limited delegation for manager leave and resource-manager approvals. Only active workspace managers are eligible; periods cannot overlap, expire within 90 days, and can be revoked. Event history preserves original approver, delegate actor, and delegation ID.
- Finance/Procurement approvals are intentionally not individually delegated because the current workflow has a shared role queue, not a designated finance approver. Email and SSE remain disabled; the UI polls and REST remains authoritative. No Redis lock or external key is used.

**Exit checks:** passed focused tests for same-key replay/hash conflict, outbox retry without duplicate notification, recipient-scoped reads, delegation eligibility/overlap/expiry/revocation, and actual-actor auditing.

### Release gate for every phase

- Add focused API authorization, validation, concurrency, privacy, and regression tests before UI release.
- Run the smallest relevant test suite, client lint, production build, and `git diff --check`.
- Update the relevant API, database, security, roadmap, and testing Markdown in the same change.
- Demonstrate the user workflow end-to-end and state known limitations; do not mark a feature implemented because only its screen or endpoint exists.

## Acceptance checks

- A manager cannot create projects/tasks or edit task details/status/archive, but can reassign an accessible task only to an active direct employee report who is a project member.
- A reassignment rejects inactive or non-project members and requires the current ETag; successful changes identify the actor and assignment change in task activity.
- A reassignment or due-date change rejects an assignee whose approved leave overlaps the task date.
- Leave impact and overdue views never reassign automatically or disclose private leave details broadly.
- Candidate suggestions display the documented factors and never imply capacity/skill certainty when schedule/estimate/skill data is missing.
- Feedback ratings show the average, entry count, and period; no automated score or employee ranking is produced.
- Taking back or reassigning a task does not change a feedback rating; any rating update is a separate evidence-based feedback action.
- Historical completion and ownership metrics use assignment history and completion timestamps, not the current assignee alone.
- Handovers preserve blockers, remaining work, next action, and replacement acknowledgement according to the agreed risk policy.
- Inventory allocation is atomic, and procurement approval remains distinct from order, receipt, and fulfilment.
- Notifications and approval delegation are repeat-safe, scoped, and audited.
- Resource approvals and fulfilment are distinct transitions with role checks and an auditable history.
- Dashboard and project totals are derived from authorized live data, not mock values.
