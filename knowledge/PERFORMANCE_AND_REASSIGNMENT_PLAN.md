# Performance and Reassignment Plan

## Purpose and guardrails

Provide managers with explainable help covering tasks during approved leave and identifying work at risk, while giving employees actionable, evidence-based feedback. The system supports human decisions; it does not make employment decisions.

- Recommendations are advisory. A manager or authorized owner confirms every reassignment.
- Do not create automated performance scores or rank employees. The requested overall rating is the average of explicit manager-entered 1–5 feedback ratings, always shown with its entry count and date range; it is not an automated score or ranking.
- Do not use feedback, leave reasons, or protected/personal characteristics to allocate work. Only explicit human-entered ratings contribute to the displayed average; reassignment itself does not change ratings.
- Show the data, period, denominator, and limitations behind every indicator.
- Adjust workload comparisons for approved leave and known schedules when those data exist. Never display leave reasons on performance pages.
- Employees can read and respond to feedback about themselves; they cannot alter the manager's original entry.

## Leave and deadline continuity

### When to flag work

Flag open, non-archived tasks when:

1. Their due date falls within the leave period under manager review.
2. They are overdue: the due date is before the current UTC calendar date and status is not completed.
3. They are due soon: the due date is within the next seven calendar days and status is not completed.

Pending leave can be used to preview affected tasks, but it does not make the employee unavailable. Approved leave is the availability source of truth. Do not silently change a due date, task status, or owner.

### Recommendation eligibility

For each affected task, first exclude candidates who:

- Are not active workspace members.
- Do not have a role permitted to work on tasks.
- Are not members of the task's project (when the task belongs to a project).
- Are not direct employee reports of the assigning manager; super admins and owners can review any eligible workspace member.
- Are the current assignee.
- Have approved leave overlapping the coverage period or task due date.

If no eligible candidate remains, show that explicitly and escalate to the project owner or super admin. Do not bypass these eligibility checks to produce a recommendation.

### Initial workload-based recommendation formula

The current data has task counts and due dates, but not reliable effort estimates, skills, or work schedules. Use the following transparent heuristic only to sort eligible candidates:

```text
openTasks      = count of active, non-completed tasks assigned to candidate
overdueTasks   = count of those tasks with dueDate before today
dueSoonTasks   = count of those tasks due from today through the next 7 UTC calendar days

loadPoints = openTasks + (2 * overdueTasks) + dueSoonTasks
recommendationFit = max(0, 100 - (5 * loadPoints))
```

`openTasks` includes overdue and due-soon work; the additional terms intentionally give urgent tasks extra weight. Sort highest fit first, then fewer overdue tasks, then fewer open tasks. Return the component counts next to the fit value so the manager can understand the ordering.

This is a workload-count proxy, not a probability of success or an employee performance score. Tasks are treated as equal effort, and the weights are initial policy defaults, not empirically validated thresholds. Label the result **Workload fit (estimate)**, never “best employee” or “high performer.” Managers can override the order but must choose an eligible person and confirm the reassignment. Use the user ID as a final stable tie-breaker after fit, overdue count, and open-task count.

### Future capacity-aware formula

After schedules, holidays, task estimates, skills, and assignment history are implemented and reliable, replace task counts with transparent factors:

```text
capacityFit = clamp(
  100 * (availableHours - proposedRemainingHours) / availableHours,
  0,
  100
)

recommendationFit =
    0.35 * skillMatch
  + 0.30 * capacityFit
  + 0.20 * deadlineFit
  + 0.15 * projectFamiliarity
```

Guard zero available hours and missing estimates; show “insufficient data” instead of fabricating a score. Keep skill match, capacity, deadline fit, and project familiarity visible as separate factors. Do not include manager feedback or an employee-performance indicator in this formula.

### Reassignment workflow

1. The leave approver reviews affected tasks and the candidate factors before approving leave.
2. Approval makes the employee unavailable for the approved period; it does not itself reassign work.
3. The manager selects an eligible candidate and confirms the change with the task's current ETag.
4. The API atomically checks workspace, project membership, active status, approved leave, and task version.
5. On success, record the old/new assignee, actor, timestamp, and reason in assignment history/activity.
6. On a stale version, return `409`; the manager reviews the latest task before retrying.
7. For complex work, record blockers, remaining work, next action, and replacement acknowledgement in a handover.
8. On return from leave, review remaining work. Never automatically restore the former owner.

An assignee change should be available from the leave-impact task row and the task list. If the task is overdue, the manager first reviews blockers and scope; reassigning must not silently reset its deadline or status.

Managers may reassign only to their direct employee reports; project tasks additionally require project membership. Super admins and owners may select any active eligible workspace/project member. The API remains authoritative for hierarchy and project membership.

Super admins and owners can take back a task by setting it to unassigned or by selecting another eligible assignee. Taking back or reassigning a task does not change the previous assignee's feedback or average rating; any rating change must be a separate, evidence-based feedback entry.

## Performance indicators

### What the workspace may report

Use a selected date range and show separate, contextual indicators:

- Current open, overdue, and due-soon assigned tasks.
- Completed task count and on-time completion rate, only after completion timestamps and assignment history exist.
- Work reassigned into or out of the employee's ownership, with the reason and period.
- Blocked tasks and documented blockers, where the workflow records them.
- Workload compared with available scheduled hours, only after estimates and schedules exist.

For every rate, show numerator, denominator, period, and missing-data caveat. Do not compare employees using raw task count alone: task complexity, assignment changes, approved leave, schedule, dependencies, and external blockers affect outcomes. Historical completion must be attributed to the person responsible at completion time, not simply the task's current assignee.

The existing task model does not yet retain a completion timestamp or full assignment history. Until those are added, show current-state counts only and do not claim historical productivity or on-time performance.

## Manager feedback

### Feedback record

Each entry should be specific, work-related, and actionable:

- Employee, workspace, author, created timestamp, and optional related task/project.
- Category: recognition, coaching, or concern.
- A human-entered rating from 1 to 5, attached to the specific evidence and feedback entry.
- Observable example/evidence and the expectation being discussed.
- Impact on the work, next action/support agreed, and optional review date.
- Employee acknowledgement or response, with its own author and timestamp.

Show the arithmetic average of feedback ratings for the selected period, alongside the number of entries. Do not rank employees or treat this average as an automated or standalone employment decision. Avoid unsupported labels such as “poor performer.” Do not put health details, leave reasons, personal characteristics, or speculation in feedback. Feedback is an append-only record; corrections or employee responses are added as follow-up entries rather than silently editing history.

### Access policy

| Actor | Read | Create | Respond |
| --- | --- | --- | --- |
| Employee | Their own feedback | No | Their own feedback |
| Direct manager | Feedback for direct reports | Direct reports only | No |
| Super admin / owner | Workspace-wide feedback and indicators | Any workspace member; require a reason and audit the action | No |
| Other employees/managers | No access unless explicitly authorized | No | No |

Audit reads and writes by privileged administrators. Super-admin visibility is for workspace oversight, not an unrestricted route around privacy controls. Define retention and correction procedures before production use.

## API contract and implementation status

The role-scoped feedback API, employee responses, and date-bounded average rating are implemented. Leave-cover recommendations now return eligible candidates with workload factors; the UI presents those recommendations and requires an explicit ETag-protected assignment action. Broader task indicators remain planned. Use `/api/v1`, authenticate every request, verify active workspace membership, and enforce access in the service layer.

| Method and path | Purpose | Authorization |
| --- | --- | --- |
| `GET /workspaces/:workspaceId/leave-requests/:requestId/impact` | Existing route; extend response with eligible candidates and workload-fit factors | Requester or assigned approver; private reasons are not part of this response |
| `PATCH /workspaces/:workspaceId/tasks/:taskId/assignee` | Confirm a candidate assignment using `If-Match` | Super admin/owner: eligible project member; manager: direct employee report who is an eligible project member |
| `GET /workspaces/:workspaceId/performance?from=&to=&memberId=` | Return current indicators for a bounded date range | Managers: direct reports; super admin/owner: workspace |
| `GET /workspaces/:workspaceId/members/:memberId/feedback?from=&to=&page=&limit=` | Read paginated feedback and average rating for a date-bounded period | Employee: self; manager: direct reports; super admin/owner: workspace |
| `POST /workspaces/:workspaceId/members/:memberId/feedback` | Append a 1–5-rated, evidence-based feedback entry | Direct manager for report; super admin/owner with a recorded reason |
| `POST /workspaces/:workspaceId/feedback/:feedbackId/responses` | Append employee response/acknowledgement | Feedback subject only |

Use pagination and bounded date ranges. Return no private leave reasons or unrelated employee details in performance responses. Reassignment requires the current task ETag; feedback uses append-only records and records actor identity server-side. Privileged feedback reads and writes create audit events.

## Data prerequisites and delivery order

1. **Leave-cover preview:** identify affected tasks and require explicit, version-checked manager reassignment.
2. **Workload-fit recommendations (implemented):** filter candidates by active status, task-work role, hierarchy, project membership, current assignment, and approved leave; expose workload factors and label the estimate.
3. **Feedback records (implemented):** append 1–5-rated entries, employee responses, date-bounded averages, role-scoped UI/API access, and audit events. Broader task-performance indicators remain future work.
4. **Reliable performance indicators:** add `completedAt` and immutable task-assignment history so completion can be attributed correctly.
5. **Capacity-aware recommendations:** add schedules, holidays, remaining effort estimates, skills, and blocker context; validate formula behavior with actual use before tuning weights.
6. **Reporting and retention:** add super-admin workspace views, access auditing, pagination, retention, and correction workflows.

## Acceptance tests

- Pending leave does not mark a candidate unavailable; approved leave overlapping the task/coverage date does.
- Inactive, non-project, current-assignee, or on-leave candidates are never recommended or accepted.
- Recommendation ordering is deterministic and exposes counts/factors; ties use the documented tie-breakers.
- The manager must confirm; stale task versions return `409` and create no partial assignment history.
- The displayed average is derived only from explicit, evidence-backed feedback ratings and includes the date range and entry count; employees are not ranked.
- Managers can only read/write feedback for direct reports; employees can read/respond only to their own; super admin/owner access is audited.
- Feedback is evidence-based, append-only, and contains no private leave reason or unrelated sensitive data.
- Historical completion metrics remain disabled until completion timestamps and assignment history support accurate attribution.
