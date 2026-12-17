# TaskFlow: Pre-Coding Readiness Review

## Executive verdict

The product and architecture direction is useful, but a few implementation decisions remain open. Decide them before building separate frontend and backend pieces; otherwise authentication, workspace onboarding, task APIs, and activity history may not fit together.

The current workspace contains planning documents only. No application source or Git repository is present.

## Environment facts checked

Checked in the current workspace on 2026-12-16:

- Node.js `v22.23.1` and npm `10.9.8` are installed.
- Git is installed, but `D:\Program\Projects\TaskFlow` is not initialized as a Git repository.
- `mongod` is not installed or available on PATH.
- Docker CLI is present, but the Docker daemon is unavailable or not running.
- Code0 extension access/use has not been verified in this workspace.

### Immediate setup blockers

1. Choose a working MongoDB connection: start Docker Desktop and run MongoDB, install a local MongoDB service, or use a MongoDB Atlas development database. Do not put its URI in source control.
2. Verify the Code0 extension opens and works in VS Code before relying on it for the assessed development activities.
3. Confirm the assessment email's received timestamp and calculate the actual 72-hour deadline.
4. Initialize Git and create the application scaffold only after the product decisions below are accepted.

## Design audit: decisions to settle

| Open question or inconsistency | Why it matters | Recommended MVP decision |
| --- | --- | --- |
| How a second person joins a team | The core story requires another authorized member, while membership/invites are described as optional | Create one default workspace for the registering user; owner can add an already-registered user by normalized email. No email invitation delivery in MVP. |
| Authentication/logout semantics | Documents mention cookies, JWT, refresh rotation, and logout, but do not select one mechanism | Use same-origin `HttpOnly` JWT cookie with short expiry and explicit CSRF protection. Decide whether to implement a revocable session/refresh record. If logout only clears a stateless cookie, state that a stolen token remains valid until expiry. Do not call it revocation. |
| Canonical API paths | API examples mix `/api/tasks/:id` with workspace-scoped paths | Use `/api/workspaces/:workspaceId/...` consistently for projects, tasks, and activity; mount `/api` once. |
| Server version vs client expected version | Security notes say clients cannot set `version`, but concurrency requires clients to send the version they observed | Store server-managed `version`; expose it as a task `ETag` and require `If-Match` on task PATCH/DELETE. Never allow clients to directly set the stored version. |
| Conflict vs not-found result | A conditional update with no match can mean stale version, deleted task, or nonexistent task | First establish access to the workspace/resource; perform the conditional atomic update. If an observed accessible task no longer matches, return 409; a later GET may return 404 if it was deleted. Never reveal cross-workspace existence. |
| Activity and task atomicity | A task can update while activity insertion fails (or the reverse) | Decide whether activity is best-effort or guaranteed. For guaranteed consistency, run both writes in a MongoDB transaction and use a replica-set-capable database. Test this on the actual local/test database setup. |
| Delete semantics | Product says CRUD/delete; database notes suggest archive to preserve history | Use soft archive (`archivedAt`) for projects/tasks; default lists exclude archived data; retain activity. Make archive explicit in API/UI and confirm destructive actions. |
| Due-date meaning/timezone | A date-only deadline can shift when parsed as a local timestamp | Treat deadlines as calendar dates (`YYYY-MM-DD`), not times. Define overdue as non-completed task with due date earlier than the current UTC date for MVP; document this simple UTC policy. |
| Status values and transitions | UI uses title case while schema uses uppercase; no transition policy is set | API values are `TODO`, `IN_PROGRESS`, `COMPLETED`; UI labels are “To do”, “In progress”, “Completed”. Allow any status change for MVP and record each meaningful change. |
| Dashboard definitions | “Pending”, “open”, “completed”, and “overdue” are used inconsistently | Define Open = TODO + IN_PROGRESS; Completed = COMPLETED; Overdue = due date before UTC today and status is not COMPLETED; counts exclude archived tasks. |
| Search behavior | “Search by title” does not define substring, prefix, or token matching | Use bounded, escaped, case-insensitive title-prefix search for the prototype, with a result limit. Document that it is not full-text search. Revisit indexing if data grows. |
| Project/member permissions | Role boundaries must be consistent across UI and API | Super admin creates projects and manages roles; super admin/owner manage existing projects and tasks; managers manage direct-report hierarchy, review assigned leave, and reassign authorized tasks only to direct reports (project tasks also require project membership); employees work on tasks they create or are assigned. Managers cannot create projects/tasks or edit task details/status. |
| Idempotency | Required in the advanced design but deferred by the MVP | Do not implement before core CRUD, authorization, conflict handling, tests, and README are complete. If added, persist keys and request hashes; no in-memory-only solution. |
| Screen list vs deadline | The UI design enumerates 15 screens, much more than the assessment needs | Implement only login/register, workspace/project overview, task board/list, task create/edit/detail/activity, and basic profile. Do not build placeholders for deferred notifications/settings. |

## Recommended implementation baseline

Keep the stack familiar and the deployment simple:

- **Client:** Vite + React, React Router, Tailwind CSS, Axios; use Context for auth/workspace selection. Add a query-cache library only if server-state invalidation becomes cumbersome.
- **Server:** Node.js + Express, Mongoose, schema validation, bcrypt, JWT, central error middleware.
- **Data:** MongoDB; use the same database mode for tests as required by transactions.
- **Structure:** `client/` and `server/`, organized by domain; modular monolith, not microservices.
- **Search/pagination:** allowlisted query parameters, bounded page size (for example default 20, maximum 100), stable sort with `_id` tie-breaker.
- **Status/priority:** fixed enums for MVP; no custom workflows.
- **Deployment:** Prefer one origin for browser and API to reduce CORS/cookie complexity. If separate origins are necessary, define exact CORS and credential settings before implementation.
- **Versioning:** Explicit `version` field and conditional `findOneAndUpdate`/equivalent atomic operation. Do not assume Mongoose `save()` optimistic concurrency automatically covers every query update.

Pin compatible dependencies in lockfiles. Do not add a package just because it appears in the design; choose and document the minimum needed set.

## Product scope that is achievable

### Required vertical slice

1. Register/log in.
2. Create or access a workspace.
3. Add a second existing account to that workspace.
4. Create a project and task.
5. Assign task, set status/priority/due date.
6. Read/filter/search tasks and show dashboard counts.
7. Update a task using the task's `ETag` in `If-Match`; demonstrate one success and one stale 409.
8. Show activity generated by successful server-side changes.
9. Prevent a different workspace member from reading or changing unauthorized resources.

This slice is more valuable than building many disconnected pages.

### Defer unless the vertical slice is already reliable

- Email invitation flow and password reset.
- Refresh-token rotation and multi-device session management.
- Notifications, comments, attachments, and realtime updates.
- Redis, distributed locks, microservices, and background jobs.
- Idempotency-key service.
- Complex analytics, custom workflows, sprint planning, and Gantt views.

## Highest-risk engineering details

### 1. Tenant authorization

Every project/task/activity query must be scoped by the authorized workspace, not just resource `_id`. Verify membership before using the workspace ID. Apply the same rule to dashboard aggregates and search results. A random ObjectId is not authorization.

### 2. Optimistic concurrency

The client sends the task's ETag in `If-Match`; the server checks it in the same atomic database update that changes allowed fields and increments `version`. Do not read, compare in application memory, then write without a conditional filter—that reintroduces the race.

The conflict UX must preserve the user's draft, fetch the latest authorized task, and let the user review/reapply changes. Never automatically resubmit the stale full payload.

### 3. Activity history

Compute activity from the server-accepted before/after diff; do not trust a client-supplied actor or history payload. Decide transaction guarantees before writing the service. Separate user-visible task activity from operational/security logs.

### 4. Authentication details

If cookies are used, browser requests need CSRF protection and a consistent same-origin/CORS setup. Decide token expiry, logout behavior, and whether server-side revocation is in scope. Test the actual browser flow, not only the API handler.

### 5. Data and API contracts

Write shared request/response shapes before independently implementing React and Express. Keep field names, enum casing, error codes, date representation, pagination, and API routes aligned.

## First coding order

1. Verify MongoDB connection and create a small health endpoint.
2. Initialize Git, add `.gitignore` and `.env.example`, and verify no secrets are tracked.
3. Implement and test user registration/login and workspace membership checks.
4. Build one protected project/task API vertical slice with validation.
5. Add an integration test proving cross-workspace access is denied.
6. Implement version-checked updates and the concurrent-request test before building conflict UI.
7. Add activity history and verify the chosen consistency behavior.
8. Build the React flow against the real API, including loading/error/empty states.
9. Add remaining filters/dashboard, then README, screenshots, and submission evidence.

## Definition of ready to start implementation

- [ ] Actual submission deadline is known.
- [ ] Code0 is available; a truthful activity log can be maintained during development.
- [ ] MongoDB connection strategy is working.
- [ ] Git repository and clean ignore rules are ready.
- [ ] Workspace onboarding and member permissions are chosen.
- [ ] Auth cookie/token, CSRF, expiry, and logout behavior are chosen.
- [ ] Canonical routes and API response/error shapes are chosen.
- [ ] Due-date timezone, dashboard counts, status enums, and archive semantics are chosen.
- [ ] Activity transaction/best-effort policy is chosen.
- [ ] MVP excludes optional features until the vertical slice works.

## Final recommendation

Start with the team-sharing path and secure task CRUD, then prove the concurrency behavior in an integration test. Treat activity history as an explicit consistency decision, and defer idempotency until all assessment-critical workflows pass. This order gives the project a coherent demo and limits last-minute integration surprises.
