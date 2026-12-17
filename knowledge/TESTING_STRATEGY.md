# TaskFlow Testing Strategy

## Goals

Verify business behavior, data persistence, authorization boundaries, and recoverable errors. Tests should establish outcomes rather than merely mirror implementation details.

## Test layers

| Layer | Scope | Suggested tools |
| --- | --- | --- |
| Unit | Pure validation, task transitions, version/conflict mapping, permission rules | Node test runner/Jest/Vitest |
| Integration | Express routes + MongoDB models + auth + indexes | Supertest with isolated test database or MongoDB memory server |
| Component | Forms, loading/empty/error states, task interactions | React Testing Library |
| End-to-end | Register/login, create project/task, update, conflict recovery | Playwright or Cypress |
| Manual exploratory | Responsive UX, keyboard accessibility, deploy configuration | Browser + documented checklist |

Use tools already present in the project; do not add multiple overlapping test frameworks.

## Required test cases

### Authentication

- Valid registration creates a user with a password hash (not plaintext).
- Duplicate normalized email is rejected.
- Invalid email/password payload is rejected.
- Valid login succeeds; invalid credentials receive generic failure.
- Missing, malformed, expired, or invalidated credentials cannot access protected routes.
- Logout follows the chosen credential invalidation semantics.
- Users can update only their own name/email and must provide the current password; duplicate email is rejected.
- Signed-in password changes require the current password and revoke other sessions.
- Forgot-password responses do not disclose whether an email is registered; SMTP is required and requests are rate-limited.
- Reset tokens are stored hashed, expire, can be consumed once, and successful reset revokes all sessions.
- Resource requests enforce workspace visibility, requester-only draft editing, assigned-manager review, IT-only technical decisions/fulfilment, Super Admin override auditing, and self-review prevention.
- Resource requests require ETags for edits/transitions, append history atomically, distinguish approval from fulfilment, and reject credential-like text.
- Purchase requests keep financial approval, order recording, receipt, and fulfilment separate; receipt updates the request and purchase order transactionally.
- Concurrent asset and licence-seat allocations allow only one winner; asset returns and seat revocations restore availability, and maintenance history is append-only.
- Same idempotency key/payload replays one result, changed payload conflicts, outbox retries create one notification, and notification access is recipient-scoped.
- Delegations reject self/ineligible/overlapping delegates, expire and revoke immediately, preserve the original approver, and audit the actual actor.

### CRUD and database validation

- Create task with valid required fields persists and returns expected fields.
- Missing/oversized title, invalid status/priority/date, and malformed IDs are rejected.
- Read/list returns only workspace-authorized data.
- Update changes allowed fields and increments version.
- Delete/archive behaves as documented.
- Database validation and unique indexes are exercised, not just mocked.

### Authorization

- Member cannot access another workspace's projects/tasks/activities.
- Member cannot change owner-only settings or membership.
- Assignee must be a member of the task workspace.
- Manager cannot create projects/tasks, edit task details/status, or archive tasks; manager can reassign only an accessible task to an active direct employee report (and project member for project tasks).
- Reassignment and due-date changes reject an assignee on approved leave for the relevant date.
- After manager assignment, the direct-report employee can see the task and update its status with the current ETag; the manager cannot update status, and employees cannot edit status for tasks assigned to someone else.
- Super Admin/Owner can take back a task; task reassignment does not alter existing feedback ratings.
- Leave-impact review does not change task ownership until an authorized manager confirms a version-checked reassignment.
- At-risk results are workspace-scoped, exclude completed/archived tasks, classify UTC due dates consistently, and expose leave status flags without private leave reasons.
- At-risk filters and pagination work, and loading/error/empty states are shown without performing task mutations.
- Reassignment recommendations exclude ineligible/on-leave candidates and expose deterministic workload factors; no eligible candidate produces an explicit escalation state.
- Feedback averages show their date range and entry count, require evidence and a 1–5 human rating per entry, and do not rank employees.
- Managers can access feedback only for direct reports; employees can read/respond only to their own feedback; super-admin/owner feedback access is audited.
- Client-supplied workspace/creator/role/version fields cannot bypass permissions.

### Concurrency

1. Create a task at version `v`.
2. Send two independent update requests both with `expectedVersion=v`.
3. Assert exactly one succeeds and returns version `v+1`.
4. Assert the other returns `409 VERSION_CONFLICT`.
5. Assert stored task reflects the successful update only.
6. Fetch latest task and verify client recovery path preserves draft for review.

Run against MongoDB behavior that supports the conditional atomic update, not only a mocked service.

### Idempotency (if implemented)

- First key/payload creates one task.
- Same actor, scope, key, and payload returns the original outcome.
- Same key with different payload is rejected.
- Concurrent requests with the same key do not create duplicates.
- Expired key can be reused according to documented policy.

### Activity

- Create and meaningful updates create actor/timestamp/field-change entries.
- No-op update behavior is consistent (no activity or explicit no-op event).
- Unauthorized and failed stale updates do not create success-shaped activity.
- Transaction failure does not leave task/activity inconsistent where transaction support is promised.

### Pagination, search, filters

- Page bounds and max limit are enforced.
- Search is scoped to authorized workspace.
- Status/priority/assignee/date filters combine correctly.
- Sorting uses an allowlist and stable tie-breaker.
- Empty results and invalid filters return expected shapes.

### Error handling

- Validation, unauthorized, forbidden/not-found, conflict, rate-limit, and unexpected errors have stable codes/statuses.
- Unexpected errors do not leak stack traces or secrets.
- Request ID is present for diagnostics.

## Frontend tests

- Form validation and submission state.
- API error rendering without losing user input.
- Empty/loading/error states for dashboard and project views.
- Task filters and search interaction.
- Conflict banner and refresh/review action after 409.
- Keyboard navigation and accessible labels on modal/forms.

## E2E critical path

1. Register/login.
2. Create project.
3. Create and assign task with priority and due date.
4. Change task status and verify dashboard/list updates.
5. Search/filter task.
6. Simulate stale update and resolve conflict.
7. Verify activity history.
8. Confirm another user cannot access that workspace's task.

## Test data and isolation

- Use a separate test database and deterministic fixtures.
- Clear state between tests; do not depend on execution order.
- Avoid using production credentials/data.
- Include both authorized and cross-tenant actors.
- Keep concurrency test requests genuinely independent.

## Release gate

- [ ] Lint/type checks pass, if configured.
- [ ] Unit and focused integration tests pass.
- [ ] Auth, CRUD, authorization, conflict, and activity cases pass.
- [ ] E2E core workflow passes or a manual run is documented.
- [ ] Known limitations and untested behavior are disclosed.
