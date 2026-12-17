# TaskFlow Corporate Operations Architecture

## Purpose and current state

TaskFlow is evolving from a project/task tracker into a workspace-scoped corporate operations platform. Its core design problem is continuity: work, approvals, and resources must remain owned and actionable when employees are absent, overloaded, transferred, or inactive.

The current implementation is a modular-monolith foundation: React, Express, Mongoose, MongoDB replica-set transactions, cookie-based authentication, workspace memberships and reporting lines, super-admin member search/role management and single-use password-setup invitations, projects, tasks, version checks, task activity, role-validated task assignment, a role-scoped dashboard, and a private leave-request/manager-review workflow with task-impact recommendations. The broader corporate workflows in this document are target architecture, not claims about features already delivered.

## Architecture decision

Keep one deployable Express application and one MongoDB database. Organize code around business capabilities with explicit service boundaries. Do not introduce microservices, Redis locks, or a general-purpose workflow scripting language without demonstrated scale or product needs.

```text
React application
  -> REST API (/api/v1)
  -> authentication, workspace authorization, validation, request ID
  -> domain routes/controllers
  -> domain services and policy checks
  -> MongoDB (source of truth)
  -> transactional outbox
  -> BullMQ workers (later, for retryable asynchronous delivery)
```

Redis is optional and may cache derived dashboard/read-model data only. It must not be authoritative for leave decisions, approvals, task ownership, asset availability, or finance. MongoDB conditional writes and transactions provide correctness; Redis locks are not a substitute.

## Communication and API gateway decision

Use versioned REST over HTTPS for current browser-to-Express resource operations and workflow commands. Select communication patterns by interaction rather than requiring REST for every future capability. Express owns authentication, CSRF, workspace membership, resource authorization, validation, domain routing, and response mapping. The existing development proxy and a production reverse proxy/ingress may forward traffic, terminate TLS, apply coarse network controls, and add request IDs; they are not domain API gateways.

Do **not** add a separately deployed API gateway for the current single-client, single-API modular monolith. It would duplicate routing, authentication, rate limiting, logging, and deployment configuration without a demonstrated scaling or ownership need. A gateway becomes worth evaluating if TaskFlow later has multiple independently deployed APIs, external partner APIs, several client-specific aggregation needs, or centralized edge policy that cannot be handled by the hosting ingress.

If an edge gateway is introduced later:

- Keep workspace/resource authorization and business rules in the owning Express module; gateway authentication is not sufficient authorization.
- Terminate TLS and apply coarse IP/connection limits, body-size limits, timeouts, and WAF policy at the edge; keep user/route rate limits in the application or a shared store.
- Preserve `X-Request-Id`/trace context, actor identity, and audit correlation across the edge and application. Do not trust caller-supplied identity headers unless the gateway strips and recreates them over a protected channel.
- Avoid request/response body rewriting for business semantics. Keep validation and stable error shapes in the API.
- Keep `/api/v1` as the contract version. A temporary `/api` compatibility mount is migration support, not a reason to create a gateway; define a removal date once all clients use v1.
- Keep REST as the source of truth. Use an outbox/worker for asynchronous notifications and exports rather than making synchronous calls through the gateway.

For browser clients, prefer same-origin cookie authentication through the reverse proxy. If separate origins are necessary, use exact CORS origins, credentials, secure cookies, and CSRF protections. If live server-to-browser notifications become a requirement, prefer authenticated, workspace-authorized SSE; reserve WebSockets for a demonstrated two-way interaction such as presence or collaboration. Event streams notify clients of changes but do not replace REST reads/writes. Design reconnect behavior and event ordering before enabling live delivery.

## Logical modules and ownership

| Module | Owns | Must not own |
| --- | --- | --- |
| Organization | Workspaces, memberships, departments, teams, reporting lines, active/inactive membership | Task status or approval decisions |
| Identity and access | Users, sessions, authentication, workspace roles, permission policies | Business workflow state |
| Workforce | Employee profile, skills, work schedule, holidays, leave requests, leave balances, availability | Task assignment decisions |
| Projects and tasks | Projects, task state, estimates, blockers, current assignment, assignment history, handovers | Leave approval or employee medical details |
| Workflow and approvals | Versioned workflow definitions, instances, stages, decisions, delegation resolution, escalation state | Resource-specific or leave-specific business invariants |
| Resource operations | Resource requests, IT review, procurement handoff, fulfilment state | Credential storage |
| Inventory and licences | Assets, assignments, licence seats, returns, maintenance, renewals | Approval policy |
| Finance and procurement | Vendors, budgets, purchase orders, expense visibility | General employee access |
| Notifications and audit | Outbox events, delivery attempts, user notifications, immutable-style audit records | Source-of-truth business transitions |
| Analytics and reports | Authorized aggregations and export jobs | Mutating operational records |

Each module should follow the repository's existing `routes -> controllers -> services -> models/schemas` pattern. Controllers translate HTTP to service commands; services enforce business invariants and perform scoped database operations. Shared authorization and transaction helpers belong in cross-cutting libraries, not in duplicated route-specific logic.

## Tenant authorization and separation of duties

1. Authenticate the actor; derive `userId` and session only from the verified session/JWT.
2. Resolve the requested workspace and verify an active membership before any workspace-scoped query.
3. Apply role and resource-level policy in the service. A workspace role alone does not grant access to every project, leave reason, approval, or financial record.
4. Derive actor, approver, workspace, timestamps, audit events, and assignment history on the server. Never accept these as trusted client fields.
5. Keep organizational job titles separate from workspace RBAC roles; a displayed title never grants permissions.
6. Conceal inaccessible resources consistently with `404`; return `403` only when the resource is in scope and existence is safe to disclose.
7. Prevent self-approval by default. Workspace Super Admins may override the assigned approver for pending leave, with the override actor recorded; they still cannot decide their own request. Delegation cannot create authority the original approver did not have, and sensitive approvals may require a higher-level approver.
8. Check that replacement employees are active workspace members and authorized project members; reject assigning work to inactive users.
9. Restrict leave reasons and attachments to the employee and authorized approvers/HR. Team availability views expose only availability and approved time ranges, not medical or emergency details.
10. Keep finance, procurement, IT, manager, and employee permissions separate. Privileged role assignment is controlled by an authorized workspace administrator.

Roles should be represented as workspace memberships and permissions, not hard-coded assumptions that one account has one global role. Suggested roles are `owner`, `manager`, `employee`, `it_admin`, `procurement`, and `finance`; platform administration remains separate. Policies should be explicit about which action, resource, and workspace are being checked.

## Corporate workflow model

Use a small shared approval orchestrator for sequencing and history, while each domain service remains responsible for its own rules. A leave request service decides whether a leave transition is valid; a resource service decides whether a purchase can be fulfilled. The workflow engine must not execute arbitrary scripts or mutate domain documents directly.

Core workflow records:

- `workflowDefinitions`: versioned stage definitions, eligible approver policy, deadlines, and escalation target.
- `workflowInstances`: workspace, subject type/id, definition version, current stage, status, and timestamps.
- `workflowSteps`: assigned approver, original approver, delegated actor if any, state, due date, and decision metadata.
- `approvalEvents`: append-only submitted/approved/rejected/information-requested/reassigned/escalated history.

A domain record stores its business status separately from approval status. For example, an approved resource request can still be awaiting purchase or allocation. Workflow transitions call a domain service inside the same transaction when a domain-state change is required.

Initial supported actions: submit, approve, reject with reason, request information, respond/resubmit, reassign, cancel, escalate, and complete. Definitions are versioned so policy changes do not silently rewrite an in-flight workflow. Each command is idempotent and uses an expected version or an idempotency key.

## Leave, availability, and continuity

### Leave request lifecycle

Suggested `leaveRequests` fields:

```text
_id, workspaceId, employeeId, leaveType, startDate, endDate,
reason (restricted), status, workflowInstanceId, submittedAt,
approvedAt, cancelledAt, createdAt, updatedAt, version
```

Leave types: annual, sick, casual, emergency, unpaid, work-from-home, and half-day. Leave balances are optional policy data and should be introduced only when entitlement rules are agreed. Never infer a balance from request count alone.

The request lifecycle is `draft -> pending -> approved|rejected|cancelled`. Only an authorized manager/HR approver can decide. Rejection requires a reason. Cancellation after approval follows policy and records the actor and reason. Validate date ranges, workspace membership, overlapping approved/pending requests, half-day semantics, and applicable schedule/holiday rules.

Sensitive reason and attachment fields are excluded from normal list queries and dashboard projections. Authorization must be enforced before returning them; use field-level encryption if deployment threat requirements justify it.

### Availability and leave impact

Availability is derived from work schedules, holidays, approved leave, active assignments, and employee status; do not maintain a manually editable `onLeave` flag as the source of truth.

When leave is approved:

1. Persist the approval and leave state transactionally.
2. Identify assigned tasks whose due dates or agreed coverage windows intersect the leave period.
3. Calculate workload/capacity and produce recommendations using actual skills, project membership, employee status, schedules, existing assignments, and deadlines.
4. Show the manager affected work and recommended replacements.
5. Require explicit manager confirmation for each reassignment unless a narrowly scoped organization policy permits automatic transfer.
6. Preserve the original owner, new owner, actor, reason, timestamps, and handover record.
7. Notify affected parties through the outbox after commit.
8. On return, let the manager review remaining work; do not silently restore ownership or reactivate completed tasks.

Leave approval must never automatically transfer all of an employee's tasks.

## Workload and assignment

Task count is not capacity. Calculate a time-bounded workload estimate:

```text
availableHours =
  scheduled working hours
  - holidays
  - approved leave
  - non-working schedule periods

assignedHours = sum(remaining estimated hours for active assignments)
workloadPercent = assignedHours / availableHours * 100
projectedPercent = (assignedHours + proposed task estimate) / availableHours * 100
```

Guard zero/negative available hours and explain incomplete estimates. Store task `estimateHours` and optional `remainingEstimateHours`; treat estimates as planning inputs, not time tracking facts. Workload snapshots may later accelerate dashboards, but the operational source remains assignments, schedules, holidays, and leave.

Replacement ranking is advisory, never an automatic authorization decision. Rank eligible employees by skill match, project/team access, schedule availability, workload, and deadline overlap. Display the factors and data freshness to the manager. Avoid opaque scores that imply certainty when skills or estimates are missing.

Until estimates, schedules, and verified skills exist, use only the documented workload-count heuristic in [PERFORMANCE_AND_REASSIGNMENT_PLAN.md](./PERFORMANCE_AND_REASSIGNMENT_PLAN.md), clearly label it as an estimate, and show its component counts. Keep this reassignment-fit estimate separate from employee feedback and performance indicators; it must not be used as an employee score.

### Performance indicators and coaching feedback

Use contextual task indicators and evidence-based manager feedback. Managers may rate each feedback entry from 1–5 for direct reports; the UI shows the average, count, and period, without ranking employees or generating automated scores. Employees can read and respond to their own feedback; super admins/owners can review workspace-wide records, with privileged access audited. Keep feedback append-only and work-related, and never expose leave reasons or use protected characteristics in metrics. See [PERFORMANCE_AND_REASSIGNMENT_PLAN.md](./PERFORMANCE_AND_REASSIGNMENT_PLAN.md) for the data model, routes, access matrix, and acceptance tests.

## Task assignment and handover

Keep the current primary assignee on the task for efficient reads, and record every ownership period in `taskAssignments`:

```text
workspaceId, taskId, assigneeId, assignedBy, reason,
status (active|ended), startedAt, endedAt, handoverId
```

Enforce at most one active primary assignment per task with a partial unique index on the active assignment identity. Update the task's current assignee and assignment history in one transaction. Preserve history on transfer and do not reactivate completed work implicitly.

`taskHandovers` should contain original/new owner, reason, work completed, pending work, blockers, notes, next action, attachment references, status, confirmation timestamps, and actor metadata. The replacement can accept or request clarification. Reassignment should not complete until required handover policy is satisfied; critical work may require manager review.

Assignment changes require an expected task version. A stale write returns `409` without changing the owner or creating partial history. Client drafts remain visible so the manager can review the latest task and retry intentionally.

## Approval delegation

Use an `approvalDelegations` collection with:

```text
workspaceId, delegatorId, delegateId, scopes, startsAt, endsAt,
status, createdBy, reason, createdAt, revokedAt
```

Scopes identify allowed workflow/action/resource classes; do not use unrestricted delegation. Require delegate membership and permission for every scope. Enforce `startsAt < endsAt`, reject expired/revoked delegations, and prevent overlapping active delegations that produce ambiguous routing. At decision time, preserve both `originalApproverId` and actual `actedBy`; audit delegation resolution and the decision. Revocation and expiry apply to new actions, while completed decisions remain immutable.

If no valid delegate exists, route to an explicitly configured authorized escalation manager. Never fall back to an arbitrary workspace administrator.

## Additional workforce events

Resignation, deactivation, department transfer, and manager changes are explicit lifecycle commands, not direct profile edits. Each command should create a review queue for active assignments, pending approvals, assets, licence seats, and resource requests. Block new assignment to inactive employees immediately, but retain history and require authorized resolution of existing ownership.

Overdue and blocked work uses policy-based escalation: notify the assignee first, then the responsible manager after a configured grace period. Store the escalation policy version and event so repeated workers are idempotent. A project deadline change should identify affected tasks and notify only authorized stakeholders.

## Data model and indexes

Use separate collections for growing histories and cross-domain records; do not embed unbounded arrays in users, projects, tasks, or requests. All workspace-owned documents include `workspaceId` and timestamps. Add `version` to records with concurrent edits.

Key collections include `users`, `workspaces`, `memberships`, `teams`, `projects`, `tasks`, `taskAssignments`, `taskHandovers`, `leaveRequests`, `leaveBalances` (optional), `workSchedules`, `holidays`, `employeeSkills`, `approvalDelegations`, `workflowDefinitions`, `workflowInstances`, `workflowSteps`, `approvalEvents`, `resourceRequests`, `assets`, `assetAssignments`, `licences`, `licenceAssignments`, `purchaseOrders`, `budgets`, `notifications`, `auditLogs`, `outboxEvents`, and `sessions`.

Important index patterns:

- Unique normalized user email; unique `(workspaceId, userId)` membership.
- Projects: `(workspaceId, status, updatedAt)` and membership lookup.
- Tasks: `(workspaceId, status, dueDate)`, `(workspaceId, assigneeId, dueDate)`, `(workspaceId, projectId, status)`.
- Assignments: task history `(workspaceId, taskId, startedAt desc)` plus unique active primary assignment.
- Leave: `(workspaceId, employeeId, startDate, endDate)` and approver/workflow pending queues.
- Workflow: `(workspaceId, subjectType, subjectId)`, `(approverId, status, dueAt)`, `(workspaceId, status, dueAt)`.
- Delegation: `(workspaceId, delegatorId, startsAt, endsAt, status)` and delegate/scope lookup.
- Assets and licences: workspace-scoped unique asset tags, serials where applicable, and conditional availability/seat updates.
- Outbox: `(status, nextAttemptAt)` with bounded worker batches and a unique idempotency key.

Validate all query pagination and sort fields with allowlists. Use projections for sensitive documents and aggregation for derived counts. Do not `populate` large histories or return unbounded timelines.

## Transaction, concurrency, and event rules

- Use MongoDB transactions for a domain-state change plus its assignment/approval/audit/outbox records. The deployment must support replica sets.
- Use atomic conditional updates for task versions, asset allocation, and licence seats. A database predicate such as `status: 'available'` or `availableSeats: {$gt: 0}` is the correctness boundary.
- Use idempotency keys for commands that could be retried after timeouts: leave submit/decision, reassignment, asset allocation, purchase order creation, and notification scheduling.
- Write outbox events in the same transaction as the business change. Workers deliver notifications/reports after commit and retry with bounded exponential backoff; consumers deduplicate by event ID.
- Treat audit records as append-only at the application level. Record actor, workspace, action, resource, timestamp, request ID, and safe before/after fields. Do not record secrets or sensitive leave reasons.
- Avoid holding a transaction open while calling email, Redis, or external procurement systems.

## REST surface for the corporate workflows

All new endpoints use `/api/v1`; preserve the current temporary `/api` compatibility mount only until clients migrate.

- Leave: `POST /workspaces/:workspaceId/leave-requests`, list/detail, submit, cancel, and manager decision/information actions.
- Leave impact: `GET /workspaces/:workspaceId/leave-requests/:id/impact`; manager-confirmed reassignment is a separate command.
- Workload: `GET /workspaces/:workspaceId/workload/team` and an employee-scoped workload view with authorized projections.
- Assignment/handover: task assignment history, `POST .../assignments`, handover create, accept, and clarification actions.
- Delegation: create/list/revoke delegations; only active, scoped delegations resolve at decision time.
- Workflow: pending approvals and approve/reject/request-information/reassign commands, with resource/leave authorization delegated to domain services.
- Reports: bounded, permission-checked export jobs; never expose finance or leave details through generic reports.

Use standard `{data}` success responses and sanitized `{error:{code,message,requestId}}` failures. Use `If-Match` for mutable versioned resources and `409` for stale versions or invalid concurrent transitions.

## Observability and privacy

Propagate request and event IDs across API, database audit, outbox, and worker logs. Record metrics for pending approvals, overdue tasks, failed notification attempts, allocation conflicts, and workflow age. Alert on stuck outbox batches and overdue high-priority approvals. Logs must not contain passwords, tokens, leave reasons, private attachments, or unnecessary personal data.

Define retention and access review for leave, approval, audit, and workforce records before production use. Provide a correction/retention policy consistent with applicable company and jurisdictional rules; an "immutable-style" audit trail is not permission to retain personal data forever.

## Delivery order

1. Stabilize the current core: modular project/task routes, workspace policies, task/project ETags, tests, and dashboard.
2. Add organization hierarchy, employee lifecycle, work schedules, holidays, skills, and availability foundations.
3. Add leave requests and approval with sensitive-field authorization; test overlap, self-approval, cancellation, and timezone boundaries.
4. Add impact analysis, workload projections, task assignment history, and manager-confirmed handovers.
5. Add scoped approval delegation and the minimal reusable workflow engine; preserve original and acting approver identities.
6. Add resource requests and IT/finance/procurement workflows, then atomic asset/licence allocation.
7. Add outbox-backed notifications, escalation workers, reports, and selective caching after their source data is reliable.

Each phase ends with migration/index review, authorization tests, concurrency tests, UI loading/empty/error states, and a truthful status update in the roadmap. The leave, assignment, approval, and inventory flows must not be marked complete until their key rules are executable tests.

## Acceptance invariants

- No employee is assigned work or approval outside active workspace/project permissions.
- Leave approval never silently transfers tasks.
- At most one active primary task owner exists unless an explicit multi-assignee capability is designed.
- Assignment history always retains the previous owner and actor.
- Completed tasks do not silently become active during handover.
- A delegated approver cannot outlive or exceed the grant.
- A manager cannot approve their own request by default.
- Allocation cannot double-book an asset or oversell licence seats under concurrency.
- Notifications happen only after a committed transaction and can be safely retried.
- Sensitive leave and finance details are never exposed by broad dashboard/list queries.
