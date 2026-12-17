# TaskFlow API Specification

## Conventions

- Base path: `/api/v1` (the legacy `/api` path remains temporarily available for compatibility).
- JSON request/response bodies; UTC ISO 8601 timestamps.
- Authenticated routes require a valid session/JWT and workspace membership.
- IDs are MongoDB ObjectIds.
- Validate all query, path, and body input with allowlisted schemas.
- List responses are paginated; never return unbounded collections.
- The browser communicates with Express over HTTP(S); only the Express server communicates with MongoDB through Mongoose. Never connect React directly to MongoDB.
- Current resource and workflow operations use REST over HTTPS with JSON, as required by the assessment. Choose a different communication pattern only when a specific interaction needs it; REST is not a blanket requirement for future features. GraphQL and live event delivery are not part of the MVP.

### Why REST for TaskFlow?

TaskFlow currently has one React client and standard resource/workflow operations, so REST endpoints are straightforward to implement, authorize, document, and test. GraphQL would add schema/resolver complexity without a current need for flexible nested queries. REST also handles stale-edit detection: it returns `409 VERSION_CONFLICT`, and the client reloads the latest task through GET.

If users later need server-to-browser live notifications, prefer Server-Sent Events (SSE), a one-way event stream, while keeping REST as the source of truth for reads and writes. For example, an authorized `task.updated` event can prompt clients to fetch current task data through REST. Use WebSockets only if a feature needs sustained two-way communication, such as live presence or collaboration. Do not send database credentials or connect clients directly to MongoDB.

**TaskFlow decision:** REST is the required MVP API for resource operations. SSE is the preferred future channel for one-way live notifications; WebSockets are reserved for a demonstrated two-way use case. Neither event channel replaces REST or MongoDB-backed authorization. An event should contain only enough information to tell clients what changed (for example `workspaceId`, `taskId`, and `version`), and only authorized workspace members may receive it. Fetch the full current task through REST after the event.

## How components communicate

```mermaid
sequenceDiagram
    participant UI as React UI
    participant HTTP as Axios API client
    participant API as Express API
    participant AUTH as Auth / membership middleware
    participant SVC as Domain service
    participant DB as MongoDB via Mongoose

    UI->>HTTP: User action (e.g. save task)
    HTTP->>API: HTTPS JSON request under /api/v1
    API->>AUTH: Authenticate and authorize workspace access
    AUTH-->>API: Verified user + permitted scope
    API->>SVC: Validated command
    SVC->>DB: Scoped query / atomic update
    DB-->>SVC: Result
    SVC-->>API: Domain outcome
    API-->>HTTP: JSON + HTTP status / headers
    HTTP-->>UI: Data or typed API error
```

In development, configure the frontend dev server to proxy `/api` to Express where practical. In deployment, a same-origin frontend/API is simplest for cookie authentication. If they use different origins, define an exact CORS allowlist and credential policy; do not use wildcard origins with credentials.

### HTTP method choice

| Method | Use in TaskFlow | Expected behavior |
| --- | --- | --- |
| `GET` | Read profile, workspace, project, task, dashboard, and activity data | Safe and read-only; filters/search/pagination go in query parameters, not a GET body |
| `POST` | Register/login/logout, create project/task, add workspace member | Create or perform a command; creation returns `201` and a `Location` header when applicable. Retrying a POST can duplicate work unless idempotency is implemented |
| `PATCH` | Partially update project/task/profile/membership | Send only fields to change; validate an allowlist; do not treat as full replacement |
| `DELETE` | Remove a member or archive a task/project from active use | No request body. For this MVP, task/project DELETE means soft archive, not irreversible physical deletion |
| `PUT` | Not needed in the MVP | PUT represents full replacement. Do not use it for a partial task form save |

Use the browser's API client for these calls. UI navigation and local component state are not API calls. Express owns validation, authentication, authorization, business rules, MongoDB operations, and response mapping.

### Common response shapes

Success:

```json
{ "data": { "...": "resource" } }
```

List:

```json
{ "data": [], "pagination": { "page": 1, "limit": 20, "total": 0, "totalPages": 0 } }
```

Error:

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Request validation failed",
    "details": [{ "field": "title", "message": "Required" }],
    "requestId": "req_..."
  }
}
```

Never return stack traces, password hashes, JWTs, or database internals.

## Authentication

| Method / path | Auth | Request | Success | Errors |
| --- | --- | --- | --- | --- |
| `POST /auth/register` | Public | `{name,email,password}` | `201 {data:{user,workspace|null}}`; only the initial account bootstraps a workspace and `super_admin`; later users remain unassigned until an authorized admin adds them | `400` invalid, `409` email exists, `429` rate limit |
| `POST /auth/email-availability` | Public, rate-limited, CSRF protected | `{email}` | `200 {data:{available:boolean}}`; Bloom-filter negative skips the lookup, possible matches are confirmed against MongoDB | `400` invalid email, `429` |
| `POST /auth/accept-invitation` | Public, rate-limited | `{token,password}`; password is at least 12 characters | `201 {data:{user}}`; token must be unused and unexpired; creates user and membership transactionally | `400` invalid/expired token, `409` email already registered, `429` |
| `POST /auth/login` | Public | `{email,password}` | `200 {data:{user}}`; establish session/token | `400` invalid shape, `401` invalid credentials, `429` |
| `POST /auth/forgot-password` | Public, rate-limited | `{email}` | `202` generic response; sends a one-time email link when an active account matches | `400` invalid email, `429`; `503` email delivery not configured |
| `POST /auth/reset-password` | Public, rate-limited | `{token,password}`; password is at least 12 characters | `204`; consumes the 30-minute token and revokes all sessions | `400` invalid/expired token, `429` |
| `POST /auth/refresh` | Refresh credential | Cookie/session as designed | `200 {data:{user}}`; rotate refresh credential if implemented | `401` invalid/expired, `429` |
| `POST /auth/logout` | Authenticated | No body | `204`; clear browser credential and revoke server-side session if implemented | `401` |
| `GET /auth/me` | Authenticated | None | `200 {data:{user}}` | `401` |
| `PATCH /auth/me` | Authenticated | `{name,email,currentPassword}` | `200 {data:{user}}`; update the caller's details after password verification | `400` invalid, `401` incorrect current password, `409` email exists |
| `POST /auth/change-password` | Authenticated | `{currentPassword,newPassword}`; new password at least 12 characters | `204`; keeps current session and revokes other sessions | `400` invalid, `401` incorrect current password |

Use generic login and forgot-password responses to avoid account enumeration. Profile changes require current-password confirmation. Registration password policy must be documented and tested.

The client sends JSON to these routes. If authentication uses an HttpOnly cookie, the browser attaches it automatically when configured; React must not read or return the JWT in JSON. Cookie-authenticated state-changing requests require the selected CSRF defense.

## Projects

All project paths are scoped under workspace so access checks are unambiguous.

| Method / path | Request | Success | Authorization and errors |
| --- | --- | --- | --- |
| `POST /workspaces/:workspaceId/projects` | `{name,description?,managerId?,memberIds?,startDate?,dueDate?}` | `201 {data:project}` with `ETag` | Super admin only; manager and members must belong to workspace |
| `GET /workspaces/:workspaceId/projects` | `page,limit,search?,status?,sortBy?,sortOrder?` | Paginated list | Workspace members; employees see projects they belong to |
| `GET /workspaces/:workspaceId/projects/:projectId` | None | `{data:project}` with `ETag` | Workspace/project member; `404` also conceals inaccessible projects |
| `PATCH /workspaces/:workspaceId/projects/:projectId` | Allowlisted fields and `If-Match` | Updated project with new `ETag` | Super admin or owner; stale version returns `409` |
| `DELETE /workspaces/:workspaceId/projects/:projectId` | `If-Match` | `200 {data:project}`; soft archive | Super admin or owner; stale version returns `409` |
| `GET /workspaces/:workspaceId/projects/:projectId/tasks` | Task filters and pagination | Paginated tasks | Project access is verified before listing |

## Tasks

| Method / path | Request | Success | Authorization and errors |
| --- | --- | --- | --- |
| `POST /workspaces/:workspaceId/tasks` | `{projectId?,title,description?,assigneeId?,priority?,dueDate?}` | `201 {data:task}` with `ETag` | Super admin, owner, or employee; managers cannot create tasks. Assignee must be active and, for project tasks, a project member |
| `GET /workspaces/:workspaceId/tasks` | `projectId?,assigneeId?,status?,priority?,dueBefore?,dueAfter?,sortBy?,sortOrder?,page?,limit?` | Paginated task list | Member; allowlisted filters, bounded `limit`; `400`, `401`, `403`, `404` |
| `GET /workspaces/:workspaceId/tasks/:taskId` | None | `{data:task}` with `ETag` | Authorized workspace/project member, creator, assignee, or manager |
| `PATCH /workspaces/:workspaceId/tasks/:taskId` | Allowlisted patch body and resource ETag in `If-Match` | `{data:task}`; version increments and response includes updated `ETag` | Super admin/owner or employee task creator; managers and resource-only roles cannot edit task details. Stale version returns `409`, missing precondition `428` |
| `PATCH /workspaces/:workspaceId/tasks/:taskId/status` | `{status}` and `If-Match` | Updated task with ETag | Super admin/owner or employee task creator/assignee; managers and resource-only roles cannot change status |
| `PATCH /workspaces/:workspaceId/tasks/:taskId/assignee` | `{assigneeId}` and `If-Match` | Updated task with ETag | Super admin/owner: eligible active workspace/project member; manager: eligible active direct employee report (and project member for project tasks); target must not be on approved leave for the task date |
| `DELETE /workspaces/:workspaceId/tasks/:taskId` | `If-Match` header; no body | `204`; set `archivedAt` and hide from default lists | Super admin/owner or employee task creator; managers and resource-only roles cannot archive tasks. Stale version returns `409`, missing precondition `428` |

Task handoff uses the existing task states; there is no separate accept/decline action. Once assigned, an employee can find the task in their workspace task list and move it through `todo`, `in_progress`, and `completed`. The server allows status changes by the assigned employee, employee task creator, or super admin/owner; managers can reassign eligible tasks but cannot change status. The UI shows a status control only to an authorized actor and otherwise displays the current status read-only. Reassignment never changes status automatically.

The server returns a strong `ETag` for an individual task or project, derived from its type, identity, and version (for example `"task-<id>-v4"`). The client sends that exact value in `If-Match` when editing or archiving. The stored `version` remains server-managed; the client never sends a `version` field in a JSON body. A stale precondition returns `409 TASK_VERSION_CONFLICT` or `409 PROJECT_VERSION_CONFLICT`. A conventional HTTP conditional request often uses `412 Precondition Failed`; this API deliberately standardizes on `409` for the required conflict behavior.

Example:

```json
{
  "status": "in_progress",
  "priority": "high"
}
```

```http
PATCH /api/v1/workspaces/665000000000000000000010/tasks/665000000000000000000030
If-Match: "task-665000000000000000000030-v4"
Content-Type: application/json
```

On `409 Conflict`:

```json
{
  "error": {
    "code": "TASK_VERSION_CONFLICT",
    "message": "This task changed while you were editing it. Reload and review the latest version.",
    "requestId": "req_..."
  }
}
```

Do not include unauthorized task data in a conflict response. The client fetches the latest representation via the authorized GET route and lets the user review/reapply their draft.

## Activity

| Method / path | Request | Success | Errors |
| --- | --- | --- | --- |
| `GET /workspaces/:workspaceId/tasks/:taskId/activity` | None | Up to 100 newest-first events | `400`, `401`, `403`, `404` |

Activity is read-only to ordinary clients; service writes it from successful domain operations.

## Leave requests

| Method / path | Request | Success | Authorization and errors |
| --- | --- | --- | --- |
| `POST /workspaces/:workspaceId/leave-requests` | Leave type, date-only range, optional private reason | `201` draft with resource ETag | Workspace member; reason is returned only to requester/assigned approver |
| `GET /workspaces/:workspaceId/leave-requests` | `status?,page?,limit?` | Paginated requests owned by caller or assigned to caller as approver; Super Admin also sees all pending requests | Workspace member; non-admin does not expose unrelated leave |
| `GET /workspaces/:workspaceId/leave-requests/:requestId` | None | Request with ETag | Requester, assigned approver, or Super Admin; otherwise concealed with `404` |
| `POST /workspaces/:workspaceId/leave-requests/:requestId/submit` | `If-Match` | Pending request with assigned manager | Requester only; rejects overlapping pending/approved leave and missing/ambiguous approver |
| `POST /workspaces/:workspaceId/leave-requests/:requestId/approve` | `If-Match`, optional `{reason}` | Approved request | Assigned active manager or Super Admin override; self-approval is forbidden |
| `POST /workspaces/:workspaceId/leave-requests/:requestId/reject` | `If-Match`, mandatory `{reason}` | Rejected request | Assigned active manager or Super Admin override |
| `POST /workspaces/:workspaceId/leave-requests/:requestId/cancel` | `If-Match` | Cancelled draft/pending request | Requester only; approved leave needs a separate policy |
| `GET /workspaces/:workspaceId/leave-requests/:requestId/impact` | None | Open assigned tasks due during leave with eligible replacement candidates and workload-fit factors | Requester, assigned approver, or Super Admin for a pending request; private reasons are excluded; recommendations require manager confirmation |
| `GET /workspaces/:workspaceId/leave-requests/:requestId/events` | None | Bounded server-generated history | Requester, assigned approver, or Super Admin for a pending request |

Leave dates are UTC calendar dates. `half_day` requires one date and a morning/afternoon period. Leave balances, schedules, holidays, task reassignment, handover, and delegated approvals are not yet implemented.

## Workspace, dashboard, and profile

| Method / path | Request | Success | Authorization and errors |
| --- | --- | --- | --- |
| `GET /workspaces` | Query none or pagination if multiple workspaces are supported | `200 {data:[...]}` for caller memberships | Authenticated user sees only their memberships; `401` |
| `GET /workspaces/:workspaceId/member-candidates?search=` | At least two characters of a name or email | `200 {data:[{id,name,email}]}`; maximum 20 | Super admin or manager; returns active accounts with no workspace memberships |
| `POST /workspaces/:workspaceId/members` | `{name?,email,role?,managerId?,jobTitle?}` | `201 {data:{user,membership}}` for an existing account, or `201 {data:{invitationUrl,expiresAt}}` for a new account | Super admin or manager; manager additions are forced to employee role under that manager; new account requires name; invite URL is a one-time bearer secret |
| `GET /workspaces/:workspaceId/members` | Pagination if needed | `200 {data:[{user,role,managerId,jobTitle,joinedAt}]}` | Workspace member; user projection includes `id`, `name`, `email`, and `active` |
| `PATCH /workspaces/:workspaceId/members/:userId` | Allowlisted `{role?,managerId?,jobTitle?}` | `200 {data:{workspaceId,userId,role,managerId,jobTitle}}` | Super admin may manage roles and hierarchy. A manager may change only a direct employee report's hierarchy/job title and cannot change workspace roles; cycles are rejected and role demotion is blocked while direct reports remain |
| `GET /workspaces/:workspaceId/dashboard/summary` | None | Real counts for assigned tasks/projects or workspace tasks by role | Workspace member; counts exclude archived tasks; `401`, `403`, `404` |
| `GET /workspaces/:workspaceId/at-risk` | `riskType?` (`overdue`, `due_soon`, `leave_overlap`), `projectId?`, `assigneeId?`, `page?`, `limit?` (max 100) | `{data:[{_id,title,status,priority,dueDate,projectId,projectName,assigneeId,assigneeName,version,riskReasons}],pagination,window}` | Workspace member; non-admin results limited to tasks they created, are assigned, or can access through a project membership; excludes completed/archived tasks; visible leave overlap is provided as status flags only, never private reasons |
| `GET /users/me` | None | `200 {data:{user}}` | Authenticated user only; `401` |
| `PATCH /users/me` | Allowlisted `{name?}` | `200 {data:{user}}` | Authenticated user; `400`, `401` |

The at-risk queue uses UTC calendar days: overdue means before today, and due-soon means today through six days from today. With no `riskType`, all three risk categories are included. `riskReasons` may contain `overdue`, `due_soon`, `pending_leave_overlap`, and/or `approved_leave_overlap`. Leave reasons and unrelated leave details are never returned. Listing at-risk tasks is read-only and does not change task ownership or status.

New-account invitations are not emailed because no email provider is configured. The super admin receives a single-use setup link valid for seven days and must share it privately. Only a SHA-256 hash of the random invitation token is stored; the link response is marked `Cache-Control: no-store`. Re-submitting the same pending email rotates the token and invalidates the previous link. Existing registered accounts are linked immediately without changing their profile name or password.

The registration email status uses a server-side encoded Bloom filter built at startup and updated after account/invitation creation. A negative result avoids a database read; a possible match is checked exactly against MongoDB. The unique email index remains the final duplicate-prevention guarantee.

## Workspace and membership

For an assessment MVP, create the initial workspace with the registering user and seed/add members through a documented dev-only process if invitations are out of scope. Never expose a development membership bypass in production.

Implemented membership endpoints:

- `GET /workspaces` lists caller memberships.
- `GET /workspaces/:workspaceId/member-candidates` searches only active accounts that have not joined any workspace, limiting directory exposure (super admin or manager).
- `POST /workspaces/:workspaceId/members` links an existing account or creates a new-account invitation (super admin or manager; manager-created memberships are employees reporting to that manager).
- `POST /auth/accept-invitation` sets the new account password and creates its membership in a MongoDB transaction.
- `GET /workspaces/:workspaceId/members` returns workspace members and reporting lines.
- `PATCH /workspaces/:workspaceId/members/:userId` updates workspace role, job title, and/or reporting line (super admin); managers can change only direct-report hierarchy/job-title fields.

Invitation email delivery, invitation listing/revocation, workspace creation, and member removal remain future work.

## Resource requests

| Method / path | Request | Success | Authorization and errors |
| --- | --- | --- | --- |
| `POST /workspaces/:workspaceId/resource-requests` | Category (`hardware`, `software`, `access`, `cloud`, `other`), description, quantity, business justification, optional needed-by/project/task | `201` draft with ETag and `Location` | Workspace member; employees may link only tasks they created or are assigned; credentials are rejected |
| `GET /workspaces/:workspaceId/resource-requests` | `status?,category?,page?,limit?` | Paginated requests visible to caller | Requester; assigned manager stage; IT review/fulfilment queue; Super Admin/owner oversight |
| `GET /workspaces/:workspaceId/resource-requests/:id` | None | Request with ETag | Same role-scoped access as list; concealed with `404` otherwise |
| `PATCH /workspaces/:workspaceId/resource-requests/:id` | Allowlisted request details and `If-Match` | Updated request and ETag | Requester, only while draft or needs information |
| `POST /workspaces/:workspaceId/resource-requests/:id/submissions` | `If-Match` | Submitted or resumed at required review stage | Requester; requires assigned manager unless Super Admin |
| `POST /workspaces/:workspaceId/resource-requests/:id/decisions` | `{decision,comment?}` and `If-Match` | Updated request and ETag | Assigned manager, IT Administrator, or Finance/Procurement at the matching stage; Super Admin override is audited; self-decision forbidden |
| `POST /workspaces/:workspaceId/resource-requests/:id/orders` | `{vendor,amount,orderReference?}` and `If-Match` | Ordered request and ETag | Finance, Procurement, or Super Admin after purchase approval; order is separate from approval |
| `POST /workspaces/:workspaceId/resource-requests/:id/receipts` | `{notes?}` and `If-Match` | Received request and ETag | Procurement, IT Administrator, or Super Admin; updates purchase order and request transactionally |
| `POST /workspaces/:workspaceId/resource-requests/:id/cancellations` | `If-Match` | Cancelled request and ETag | Requester, only before decision/fulfilment |
| `POST /workspaces/:workspaceId/resource-requests/:id/fulfillments` | `{details?}` and `If-Match` | Fulfilled request and ETag | IT Administrator or Super Admin, only after approval; self-fulfilment forbidden |
| `GET /workspaces/:workspaceId/resource-requests/:id/events` | None | Ordered append-only history | Same role-scoped access as request detail |

Inventory and licence endpoints support atomic allocation, return/revocation, and maintenance history. See [RESOURCE_MANAGEMENT_API.md](./RESOURCE_MANAGEMENT_API.md) for role scope and transitions. Do not expose a status patch or treat approval as ordering, receipt, or fulfilment.

## Notifications and approval delegation

| Method / path | Request | Authorization and behavior |
| --- | --- | --- |
| `GET /workspaces/:workspaceId/notifications` | None | Authenticated workspace member; returns only the caller's notifications, newest first |
| `POST /workspaces/:workspaceId/notifications/:notificationId/read` | Empty body | Marks only the caller's notification read; repeated calls are safe |
| `GET /workspaces/:workspaceId/approval-delegations` | None | Manager; lists delegations created by or assigned to the caller |
| `POST /workspaces/:workspaceId/approval-delegations` | `{delegateId,scope,startsAt,endsAt}` | Manager; delegates only Leave or Resource Manager review to another active workspace manager; ETag not required |
| `POST /workspaces/:workspaceId/approval-delegations/:delegationId/revocations` | Empty body | Original delegator; revocation immediately removes delegated access |

Delegations cannot overlap for the same manager/scope and last at most 90 days. The original approver remains assigned; event history records the actual actor and delegation source. Finance/Procurement use a shared review queue and do not support individual delegation.

The transactional outbox creates generic in-app notifications for leave and resource-request workflow events. The worker retries delivery without repeating workflow transitions; clients poll every 30 seconds. No email, SSE, external notification provider, or API key is required.

Leave, resource request, inventory, and approval-delegation workflow POST commands accept an optional `Idempotency-Key`. The key is scoped to the authenticated actor, workspace, and route; identical request hashes replay the stored result for 24 hours, while changed body or `If-Match` returns `409`.

## Performance indicators and feedback

Evidence-based feedback, employee responses, average human-entered ratings, and leave-cover recommendations are implemented. Historical productivity indicators remain planned. See [PERFORMANCE_AND_REASSIGNMENT_PLAN.md](./PERFORMANCE_AND_REASSIGNMENT_PLAN.md) for the role matrix, rating guardrails, recommendation formula, privacy rules, and tests.

| Method / path | Purpose | Authorization |
| --- | --- | --- |
| `GET /workspaces/:workspaceId/performance?from=&to=&memberId=` | Bounded, contextual task indicators (planned) | Manager: direct reports; super admin/owner: workspace |
| `GET /workspaces/:workspaceId/members/:memberId/feedback?from=&to=&page=&limit=` | Paginated feedback and average rating for the selected period | Employee: self; manager: direct reports; super admin/owner: workspace; privileged reads are audited |
| `POST /workspaces/:workspaceId/members/:memberId/feedback` | Append a 1–5-rated, evidence-based feedback entry | Direct manager for report; super admin/owner with an audited reason |
| `POST /workspaces/:workspaceId/feedback/:feedbackId/responses` | Append an employee response/acknowledgement | Feedback subject only |

Show the average of explicit feedback ratings with its entry count and selected period; do not rank employees or present this as an automated score. Historical completion/on-time rates remain unavailable until task completion timestamps and assignment history support correct attribution.

## Validation and HTTP status policy

- `200`: successful read/update.
- `201`: created resource.
- `204`: successful delete/logout with no body.
- `400`: malformed or invalid request.
- `401`: missing/invalid authentication.
- `403`: authenticated but insufficient permission.
- `404`: resource absent or intentionally concealed by authorization policy.
- `409`: version/idempotency/uniqueness conflict.
- `428`: required `If-Match` precondition was omitted.
- `422`: use only if consistently chosen for semantic validation; otherwise use `400`.
- `429`: rate limited.
- `500`: sanitized unexpected error with request ID.

Use one consistent not-found versus forbidden policy to avoid leaking resource existence. Apply query limits and enum allowlists to prevent expensive or unsafe filters.
