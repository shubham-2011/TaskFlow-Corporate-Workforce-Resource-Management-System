# TaskFlow Implementation Rules & Invariants (Phases 3–7)

These rules govern all changes across Phases 3 through 7 so new features extend the modular monolith without breaking existing APIs, security boundaries, or tests.

## 1. Non-Regression & Compatibility
- **Preserve existing contracts:** Keep all existing `/api/v1` (and `/api` compatibility) routes, HTTP status codes, response shapes (`{ data }`, `{ data, pagination }`, `{ error: { code, message, requestId } }`), and ETag format (`"<resource>-<id>-v<version>"`).
- **Additive evolution:** New fields on `Task`, `ResourceRequest`, `LeaveRequest`, and `Membership` must use safe defaults so existing payloads and tests remain valid without breaking callers.
- **Modular monolith:** Follow `routes -> controllers -> services -> models/schemas` inside `server/src` with one Express app and one MongoDB database. Do not introduce Redis locks, GraphQL, or microservices.

## 2. Authentication, Tenant Isolation & Separation of Duties
- Every workspace route must pass `authenticate` and `requireWorkspaceRole(...)`.
- Every database query and update must include `workspaceId` from the authorized route parameter.
- Derive `actorId`, `role`, timestamps, audit records, and history server-side; never trust client-supplied actor/role/version fields.
- Conceal out-of-scope or non-existent resources with `404`; use `403` only for unauthorized actions on in-scope resources.
- Keep job titles strictly informational—never grant permissions from `jobTitle`.
- Enforce self-action restrictions (no self-approval of leave/resource requests, no self-fulfilment, no self-delegation).
- Restrict manager scope to direct employee reports (`managerId === actorId` and `role === 'employee'`), and enforce project membership for project tasks.
- Audit all privileged `super_admin` / `owner` reads and overrides in `AuditEvent`.

## 3. Privacy & Fairness Guardrails
- Never expose private `LeaveRequest.reason`, `decisionReason`, health details, passwords, tokens, or secrets in tasks, at-risk queues, performance metrics, recommendations, notifications, outbox payloads, or logs.
- Reject credential-like strings (`password=`, `api_key:`, `token=`, etc.) in resource/procurement text fields.
- Never rank employees, generate automated performance scores, or feed `PerformanceFeedback` ratings into workload/reassignment recommendations.
- Never fabricate historical completion or assignment data for records created before rollout; explicitly return date bounds, numerators/denominators, and missing-data caveats.

## 4. Concurrency, Atomicity & Database Correctness
- Use `parseIfMatch` and `setVersionEtag` for mutable versioned resources; missing `If-Match` returns `428`, mismatch returns `400`, stale version returns `409`.
- Wrap coupled state + history/audit/outbox writes in `withTransaction` (MongoDB replica-set transactions).
- Use atomic conditional MongoDB updates (`$inc`, `status: 'available'`, `availableSeats: { $gt: 0 }`) rather than check-then-write in application memory.
- Enforce at most one active primary `TaskAssignment` per task using a partial unique index (`{ workspaceId: 1, taskId: 1 }`, `partialFilterExpression: { status: 'active' }`).
- Bound all list queries with pagination (`page >= 1`, `limit <= 100`) and deterministic sort tie-breakers (`_id: 1`).

## 5. Verification Gate Per Phase
Each phase is complete only when:
1. Models, Zod schemas, services, controllers, routes, and React UI are implemented cleanly without duplicating logic.
2. Focused integration tests cover happy paths, cross-workspace isolation, role authorization, validation, and concurrency (`409`/atomic claim).
3. `cd server && npm test` passes 100% (including all prior tests).
4. `cd client && npm run lint && npm run build` passes with zero lint errors.
