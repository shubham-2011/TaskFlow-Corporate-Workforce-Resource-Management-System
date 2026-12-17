# TaskFlow Development Roadmap

## Constraints and recommendation

Deliver a working, understandable MVP rather than attempting a complete commercial SaaS product. Keep a modular monolith, enforce workspace boundaries in the API, and add infrastructure only when it supports a verified requirement.

## Phases

| Phase | Deliverable | Priority |
| --- | --- | --- |
| 1. Core foundation | Express/MongoDB, auth and sessions, workspace RBAC, project/task workflows, validation, dashboard, responsive UI, focused tests | P0 |
| 2. Resource operations | Resource request lifecycle, manager approval, IT availability review, explicit fulfilment, approval history | P1 |
| 3. Reliability | Atomic asset/licence allocation, transactions, audit logs, notifications, conflict recovery, caching only where measured | P1 |
| 4. Extended modules | Licences, procurement/finance, advanced analytics, CSV export, background jobs and additional security controls | P2 |

Phase 1 must be dependable before work expands into later phases. Redis and BullMQ remain optional until a real cache or background-job requirement justifies operating them.

## Implementation status

- **Core foundation:** Express, MongoDB, cookie-based authentication with refresh sessions, CSRF, workspace membership, role checks, and single-use password-setup invitations are implemented.
- **Projects/tasks:** Workspace-scoped project and task APIs, role-gated task/project editing and archiving, task status/priority/assignee/deadline filters, project-member validation, visible task activity, soft archiving, and version-checked updates are implemented.
- **Dashboard/team/leave:** Role-scoped counts, route-specific project/task/team/leave views, super-admin-only project creation, manager hierarchy controls, private leave review/impact, and ETag-protected task reassignment are implemented; managers can reassign tasks only to their direct reports (and project members for project tasks), and cannot create projects/tasks or edit task details/status. Feedback ratings are also available under Performance. Verify the latest API tests, client lint, and production build before release.
- **Corporate workflows:** Employee-to-manager links, private leave requests, manager approval/rejection, overlap prevention, and task-impact review are implemented. Leave approval never reassigns tasks automatically.
- **Resource and inventory:** Resource requests include manager/IT/finance-procurement review, explicit orders, receipt and fulfilment. Atomic asset/licence allocation, returns/revocations, maintenance history, and purchase-order tracking are implemented. External purchasing/payment integrations are not used.
- **Workflow reliability:** Transactional in-app notifications for resource/leave events, retryable outbox delivery, 24-hour persistent idempotency for workspace resource/leave/inventory/delegation POST commands, and manager delegation for leave/resource-manager review are implemented. Email and SSE remain off; finance/procurement delegations are out of scope because their review queue is not individually assigned. Check the current phase test, lint, build, and diff checks before release.
- **Remaining operations:** Leave balances/schedules, invitation email/revocation, asset maintenance beyond status notes, formal procurement integrations/finance limits, task/leave lifecycle administration, email notifications, SSE, and production retention/observability policies remain future work.

Update this status only after the relevant tests and build commands pass.

## Suggested 72-hour schedule

### Hours 0-4: Foundation and scope

- Confirm installed Node/npm and available MongoDB strategy.
- Create client/server scaffolding and environment example.
- Verify local startup and health endpoint.
- Define task and membership contracts before UI expansion.

### Hours 4-14: Authentication and authorization

- User schema and password hashing.
- Register/login/logout and authentication middleware.
- Workspace membership model and authorization helper.
- Test unauthorized and cross-workspace access early.

### Hours 14-30: Core data workflows

- Project and task models, validation, indexes.
- Project/task routes and services.
- Assignment, status, priority, due date, search/filter.
- Add API integration tests and verify persistence.

### Hours 30-42: Frontend core

- Login/register pages and authenticated layout.
- Project overview and task board/list.
- Create/edit task UI and dashboard counts.
- Loading, empty, validation, and error states.

### Hours 42-50: Differentiators

- Implement atomic version-based task updates and 409.
- Add conflict recovery UI preserving local draft.
- Add meaningful task activity history.
- Skip idempotency unless previous work is complete and tested.

### Hours 50-60: Verification and polish

- Run integration and critical-path UI tests.
- Test cross-workspace authorization, stale updates, and invalid input.
- Fix observed bugs; check keyboard and responsive behavior.

### Hours 60-72: Submission

- Deploy if practical; otherwise document reliable local setup.
- Write README, architecture diagram, screenshots/demo.
- Complete Code0 log with real prompts and independent verification.
- Remove secrets, verify `.env.example`, check public repository.
- Rehearse explaining every major design decision.

## MVP release checklist

- [ ] User can register/login and access only authorized workspace data.
- [ ] User can create project and task, assign, filter, update, and delete/archive.
- [ ] Dashboard reports correct task counts and overdue tasks.
- [ ] Concurrent stale task update produces HTTP 409 and no silent overwrite.
- [ ] Activity timeline is generated from server-side successful changes.
- [ ] Input and API errors are clear and sanitized.
- [ ] Focused tests cover authentication, CRUD, authorization, conflict, activity.
- [ ] README setup, architecture, demo, Code0 activities, and limitations are truthful.

## Scope decisions

- **Phase 1:** modular monolith, workspace-scoped authorization, projects/tasks, optimistic concurrency, activity, dashboard, tests, and responsive UI.
- **Phase 2:** resource requests and role-separated manager/IT/finance approvals, then inventory assignment.
- **Phase 3:** verify transaction and atomic-update guarantees before adding audit/notification delivery and selective caching.
- **Phase 4:** licences, procurement, finance, advanced analytics, exports, and background workers.
- **Avoid:** microservices and always-on Redis/BullMQ until scale or asynchronous workloads demonstrate the need.

## Completion rule

Do not call the project complete because all phases were attempted. It is complete when the core path works end to end, the highest-risk boundaries have tests, setup is reproducible, and known gaps are stated.
