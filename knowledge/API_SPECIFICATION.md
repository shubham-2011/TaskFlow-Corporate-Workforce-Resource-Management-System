# TaskFlow API Specification

## Conventions

- Base path: `/api/v1` (the legacy `/api` path remains temporarily available for compatibility).
- JSON request/response bodies; UTC ISO 8601 timestamps.
- Authenticated routes require a valid session/JWT and workspace membership.
- IDs are MongoDB ObjectIds.
- Validate all query, path, and body input with allowlisted schemas.
- List responses are paginated; never return unbounded collections.
- The browser communicates with Express over HTTP(S); only the Express server communicates with MongoDB through Mongoose. Never connect React directly to MongoDB.
- The selected application API style is REST over HTTPS with JSON. GraphQL and WebSockets are not part of the MVP.

### Why REST for TaskFlow?

TaskFlow has one React client and standard project/task operations, so REST endpoints are simpler to implement, authorize, document, and test. GraphQL would add schema/resolver complexity without a current need for flexible nested queries. WebSockets are unnecessary for CRUD or stale-edit detection: REST returns `409 VERSION_CONFLICT`, and the client reloads the latest task through GET.

If live board updates become necessary later, retain REST as the source of truth and add WebSockets only to broadcast `task.updated` notifications. Clients should fetch current authorized data over REST after receiving an event. Do not send database credentials or connect clients directly to MongoDB.

**TaskFlow decision:** REST is the required MVP communication. WebSockets are an optional future addition for instant team updates; they do not replace REST or MongoDB-backed authorization. A socket event should contain only enough information to tell clients what changed (for example `workspaceId`, `taskId`, and `version`), and only authorized workspace members may receive it. Fetch the full current task through REST after the event.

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
| `POST /auth/login` | Public | `{email,password}` | `200 {data:{user}}`; establish session/token | `400` invalid shape, `401` invalid credentials, `429` |
| `POST /auth/refresh` | Refresh credential | Cookie/session as designed | `200 {data:{user}}`; rotate refresh credential if implemented | `401` invalid/expired, `429` |
| `POST /auth/logout` | Authenticated | No body | `204`; clear browser credential and revoke server-side session if implemented | `401` |
| `GET /auth/me` | Authenticated | None | `200 {data:{user}}` | `401` |

Use a generic login failure message to avoid account enumeration. Registration password policy must be documented and tested.

The client sends JSON to these routes. If authentication uses an HttpOnly cookie, the browser attaches it automatically when configured; React must not read or return the JWT in JSON. Cookie-authenticated state-changing requests require the selected CSRF defense.

## Projects

All project paths are scoped under workspace so access checks are unambiguous.

| Method / path | Request | Success | Authorization and errors |
| --- | --- | --- | --- |
| `POST /workspaces/:workspaceId/projects` | `{name,description?,managerId?,memberIds?,startDate?,dueDate?}` | `201 {data:project}` with `ETag` | Super admin, owner, or manager; manager and members must belong to workspace |
| `GET /workspaces/:workspaceId/projects` | `page,limit,search?,status?,sortBy?,sortOrder?` | Paginated list | Workspace members; employees see projects they belong to |
| `GET /workspaces/:workspaceId/projects/:projectId` | None | `{data:project}` with `ETag` | Workspace/project member; `404` also conceals inaccessible projects |
| `PATCH /workspaces/:workspaceId/projects/:projectId` | Allowlisted fields and `If-Match` | Updated project with new `ETag` | Super admin, owner, or manager; stale version returns `409` |
| `DELETE /workspaces/:workspaceId/projects/:projectId` | `If-Match` | `200 {data:project}`; soft archive | Super admin, owner, or manager; stale version returns `409` |
| `GET /workspaces/:workspaceId/projects/:projectId/tasks` | Task filters and pagination | Paginated tasks | Project access is verified before listing |

## Tasks

| Method / path | Request | Success | Authorization and errors |
| --- | --- | --- | --- |
| `POST /workspaces/:workspaceId/tasks` | `{projectId?,title,description?,assigneeId?,priority?,dueDate?}` | `201 {data:task}` with `ETag` | Workspace member; project and assignee membership validated |
| `GET /workspaces/:workspaceId/tasks` | `projectId?,assigneeId?,status?,priority?,dueBefore?,dueAfter?,sortBy?,sortOrder?,page?,limit?` | Paginated task list | Member; allowlisted filters, bounded `limit`; `400`, `401`, `403`, `404` |
| `GET /workspaces/:workspaceId/tasks/:taskId` | None | `{data:task}` with `ETag` | Authorized workspace/project member, creator, assignee, or manager |
| `PATCH /workspaces/:workspaceId/tasks/:taskId` | Allowlisted patch body and resource ETag in `If-Match` | `{data:task}`; version increments and response includes updated `ETag` | Member with update permission; stale version returns `409`, missing precondition `428` |
| `PATCH /workspaces/:workspaceId/tasks/:taskId/status` | `{status}` and `If-Match` | Updated task with ETag | Creator, assignee, or manager |
| `PATCH /workspaces/:workspaceId/tasks/:taskId/assignee` | `{assigneeId}` and `If-Match` | Updated task with ETag | Super admin, owner, or manager |
| `DELETE /workspaces/:workspaceId/tasks/:taskId` | `If-Match` header; no body | `204`; set `archivedAt` and hide from default lists | Creator or manager; stale version returns `409`, missing precondition `428` |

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
| `GET /workspaces/:workspaceId/leave-requests` | `status?,page?,limit?` | Paginated requests owned by caller or assigned to caller as approver | Workspace member; does not expose unrelated leave |
| `GET /workspaces/:workspaceId/leave-requests/:requestId` | None | Request with ETag | Requester or assigned approver; otherwise concealed with `404` |
| `POST /workspaces/:workspaceId/leave-requests/:requestId/submit` | `If-Match` | Pending request with assigned manager | Requester only; rejects overlapping pending/approved leave and missing/ambiguous approver |
| `POST /workspaces/:workspaceId/leave-requests/:requestId/approve` | `If-Match`, optional `{reason}` | Approved request | Assigned active manager only; self-approval is forbidden |
| `POST /workspaces/:workspaceId/leave-requests/:requestId/reject` | `If-Match`, mandatory `{reason}` | Rejected request | Assigned active manager only |
| `POST /workspaces/:workspaceId/leave-requests/:requestId/cancel` | `If-Match` | Cancelled draft/pending request | Requester only; approved leave needs a separate policy |
| `GET /workspaces/:workspaceId/leave-requests/:requestId/impact` | None | Open assigned tasks due during the leave period | Requester or assigned approver; recommendations require manager confirmation |
| `GET /workspaces/:workspaceId/leave-requests/:requestId/events` | None | Bounded server-generated history | Requester or assigned approver |

Leave dates are UTC calendar dates. `half_day` requires one date and a morning/afternoon period. Leave balances, schedules, holidays, task reassignment, handover, and delegated approvals are not yet implemented.

## Workspace, dashboard, and profile

| Method / path | Request | Success | Authorization and errors |
| --- | --- | --- | --- |
| `GET /workspaces` | Query none or pagination if multiple workspaces are supported | `200 {data:[...]}` for caller memberships | Authenticated user sees only their memberships; `401` |
| `POST /workspaces/:workspaceId/members` | `{email}` for an already-registered account | `201 {data:{membership}}` | Owner only; normalize email and ensure account exists; `400`, `401`, `403`, `404`, `409` if already a member |
| `GET /workspaces/:workspaceId/members` | Pagination if needed | `200 {data:[...]}` | Workspace member; `401`, `403`, `404` |
| `GET /workspaces/:workspaceId/dashboard/summary` | None | Real counts for assigned tasks/projects or workspace tasks by role | Workspace member; counts exclude archived tasks; `401`, `403`, `404` |
| `GET /users/me` | None | `200 {data:{user}}` | Authenticated user only; `401` |
| `PATCH /users/me` | Allowlisted `{name?}` | `200 {data:{user}}` | Authenticated user; `400`, `401` |

Adding a member by email is not email invitation delivery. Only allow an existing registered account in this MVP; invitation tokens and email are deferred.

## Workspace and membership

For an assessment MVP, create the initial workspace with the registering user and seed/add members through a documented dev-only process if invitations are out of scope. Never expose a development membership bypass in production.

Optional endpoints if implemented:

- `POST /workspaces` create workspace.
- `GET /workspaces` list caller memberships.
- `POST /workspaces/:id/members` invite/add a member (owner only).
- `PATCH /workspaces/:id/members/:userId` change role (owner only).
- `DELETE /workspaces/:id/members/:userId` remove member (owner only).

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
