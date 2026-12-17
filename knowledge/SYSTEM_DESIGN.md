# TaskFlow System Design

## Design goals

- Complete the assessment's MERN requirements without infrastructure sprawl.
- Enforce tenant/workspace authorization on every read and write.
- Make task updates safe against stale edits.
- Keep activity history understandable and useful.
- Remain implementable and explainable by one developer in 72 hours.

## Recommended architecture

Use a **modular monolith**: one React SPA, one Express API process, and MongoDB. Split code by domain (auth, workspace, project, task, resource request, approval, inventory, activity), not by independently deployed services. Resource workflows should be added only within the agreed MVP scope.

## Client/server communication choice

### MVP: REST over HTTPS for resources

Use REST over HTTPS for current React-to-Express resource reads and writes. The application mainly performs ordinary resource operations (read projects/tasks, create tasks, update status, archive tasks), which map directly to HTTP methods and are straightforward to validate, secure, document, and test. Choose other communication patterns for interactions REST does not serve well; do not make REST a blanket rule for future features.

```text
React SPA -- HTTPS + JSON REST requests --> Express API -- Mongoose --> MongoDB
```

Use REST endpoints for:

- Authentication and the current user's profile.
- Workspace membership and project CRUD.
- Task CRUD, search, filters, and pagination.
- Dashboard summary counts.
- Reading task activity history.
- Version-checked task updates; stale edits return HTTP 409.

The browser never connects directly to MongoDB.

### Why not GraphQL now?

GraphQL is useful when clients need many different nested data shapes or must combine data from multiple services in one query. TaskFlow has one frontend, a small number of known screens, and simple project/task resources. GraphQL would add schema, resolver, authorization, and caching complexity without a current need.

Consider GraphQL later only if multiple clients develop substantially different data requirements or REST responses become inefficient despite focused endpoints.

### Live updates: SSE first, WebSockets only for two-way needs

TaskFlow does not need a persistent connection to implement optimistic concurrency: the API can reject a stale write with HTTP 409, and the user can fetch the latest task over REST. There is no live-notification requirement in the current MVP, so do not add an event stream yet.

If a later feature needs one-way server-to-browser notifications (for example, task or approval status changes), prefer Server-Sent Events (SSE). Authenticate the stream, authorize its workspace scope, and send minimal event metadata; clients then fetch current authorized data through REST. Use WebSockets only for a demonstrated need for two-way communication, such as live presence or collaborative editing.

For the assessment, refresh task data after a successful update, when the user returns to a task, or when they press “Refresh”. Do not promise instant cross-user updates.

### Communication decision summary

| Need | MVP choice | Reason |
| --- | --- | --- |
| Read/create/update/archive resources | REST over HTTPS | Direct fit for CRUD and assessment workflows |
| Complex graph-shaped client queries | Not needed; reconsider GraphQL only if this appears | One client and simple domain model |
| One-way live notifications | Not in MVP; prefer SSE if required later | Fits server-to-browser updates without a two-way socket |
| Live collaboration / presence | Not in MVP; consider WebSockets only if required | Use only when clients need sustained two-way communication |
| Backend-to-database communication | Mongoose/MongoDB driver | Database access stays on the server |

### TaskFlow's communication choice

Use **REST for current resources and actions; add the protocol that fits a future interaction**:

- REST remains the required API and source of truth for current resource reads and writes.
- If one-way live notifications are needed later, the React client opens an authenticated SSE stream scoped to its authorized workspace.
- After a task write succeeds in MongoDB, the server may emit a small `task.updated` event to authorized members of that workspace.
- The event is only a notification; clients fetch the latest task from REST. Do not trust an event payload as the authoritative task record.
- Never emit an event before the database write succeeds. Authenticate the stream and authorize workspace membership before subscribing it to workspace events.
- Use GraphQL only if real client requirements emerge for flexible, nested reads that focused REST endpoints cannot serve efficiently.

Example event (future enhancement only):

```json
{
  "type": "task.updated",
  "workspaceId": "665000000000000000000010",
  "taskId": "665000000000000000000030",
  "version": 5
}
```

For the assessment timeline, implement REST only unless the core workflows are finished and a live-update requirement is agreed. If SSE is added, test stream authentication, workspace isolation, reconnect behavior, and duplicate/out-of-order events.

```mermaid
flowchart LR
    Browser[React SPA<br/>Router / UI / API client] -->|HTTPS JSON + cookie| API[Express API]
    API --> MW[Security / CORS / rate limit]
    MW --> AUTH[Auth middleware]
    AUTH --> ROUTES[Domain routes]
    ROUTES --> CTRL[Controllers]
    CTRL --> VALID[Validation]
    VALID --> SERVICE[Domain services]
    SERVICE --> REPO[Mongoose models / queries]
    REPO --> DB[(MongoDB)]
    SERVICE --> ACT[Activity writer]
    ACT --> DB
    SERVICE -->|stale task version| CONFLICT[409 Conflict]
```

### Layers

- **Frontend:** React pages, reusable components, route guards for UX only, API client, form validation.
- **Express middleware:** request ID, security headers, CORS, authentication, rate limiting, error mapping.
- **Routes/controllers:** HTTP parsing, schema validation, response codes; avoid business logic in route handlers.
- **Services:** authorization decisions, task transition rules, version checks, activity creation.
- **Persistence:** Mongoose schemas, indexes, atomic update queries, and transactions where supported.

## Why not microservices or an API gateway?

The MVP has one API and one database; a gateway and service boundaries would add deployment and observability cost without an identified scaling bottleneck. A modular monolith allows boundaries to be tested and extracted later if actual traffic or team ownership requires it.

## Authentication and authorization

- Hash passwords with bcrypt (a calibrated work factor configured for deployment).
- Use short-lived JWT access tokens and a refresh strategy only if time permits.
- For a browser app, prefer `HttpOnly`, `Secure` (production), `SameSite=Lax` cookies; use same-origin deployment or strict credentialed CORS.
- Protect state-changing cookie-authenticated requests against CSRF using Origin checks and an explicit CSRF token strategy.
- Validate issuer/audience/expiry and signing secret; rotate refresh tokens if implemented.
- Add workspace membership checks to every workspace/project/task/activity operation. A valid JWT alone does not grant resource access.
- Workspace roles include `super_admin`, `owner`, `manager`, and `employee`. Managers may manage direct-report hierarchy and reassign accessible tasks only to direct employee reports (project tasks also require project membership), but cannot create projects/tasks or edit task details/status. Keep role checks in the API; route guards are only a UX aid. Add specialized IT/procurement/finance permissions only with their corresponding workflows.

For assessment time, one short-lived access-token design may be selected if it is implemented safely and documented. Do not store long-lived credentials in localStorage. Do not claim a production-grade refresh/revocation system unless implemented and tested.

## Task concurrency design

Each task has a monotonically increasing server-managed `version`. The API returns it as a task `ETag`; the client sends that value in `If-Match` on edits and archive operations. The service performs one atomic conditional MongoDB update matching `_id`, authorized workspace/project scope, and the expected version; on success it increments the version. A match failure is resolved as `404` when inaccessible/not found or `409` when the task exists in the caller's authorized scope but the version is stale. The stored version is never client-editable.

```mermaid
sequenceDiagram
    participant A as Client A
    participant B as Client B
    participant S as Express service
    participant M as MongoDB
    A->>S: PATCH task (If-Match: task version 4)
    B->>S: PATCH task (If-Match: task version 4)
    S->>M: Atomic update where version=4; increment version
    M-->>S: One request matches; version becomes 5
    S-->>A: 200 updated task (version=5)
    S->>M: Second conditional update where version=4
    M-->>S: No match
    S-->>B: 409 conflict + current version data policy
    B->>S: GET latest task
    S-->>B: Latest task; user reviews/reapplies changes
```

Never automatically replay a stale full-document update. The UI offers refresh/review and, where safe, manually reapply fields.

## Idempotency

Idempotency is a stretch feature. If implemented, scope keys to authenticated actor + route/operation, persist request hash and response, reject reuse with different payload, and define an expiry. A unique index prevents concurrent duplicate key processing. Do not rely on an in-memory map or assume a retry with a different key is the same operation.

## Activity consistency

Activity records should include task, workspace, actor, action, field-level changes, and timestamp. Best guarantee: update task and insert activity in one MongoDB transaction on a deployment supporting transactions. If transactions are unavailable, either explicitly accept/document best-effort history or write an outbox and reconcile; do not silently claim atomic history.

## Reliability and error handling

- Central error middleware maps validation, authentication, authorization, conflict, not-found, rate-limit, and unexpected errors to stable response shapes.
- Include request/correlation ID in logs and error responses.
- Log structured metadata; never log passwords, tokens, or sensitive payloads.
- Return generic server errors to clients; preserve diagnostic context in protected logs.
- Add health/readiness endpoints without exposing configuration.

## Performance and scaling

### MVP

- Index workspace/project-scoped task queries, status, due date, assignee, and title search as appropriate.
- Use bounded pagination and projection; never return unbounded activity/task lists.
- Use MongoDB connection pooling from Mongoose and close cleanly on shutdown.
- Lazy-load frontend routes if bundle size warrants it.

### Later, evidence-driven

- Cache read-heavy dashboard aggregates with invalidation.
- Add Redis for rate-limit coordination or cache only after load evidence.
- Scale stateless API instances horizontally; use centralized sessions/refresh-token storage if required.
- Consider background workers for notifications or email.

## Operational configuration

Configuration belongs in environment variables; validate required values at process start. Keep `.env` out of source control and provide `.env.example` with placeholder values. Add TLS at the hosting edge and set proxy trust deliberately.

## Architecture acceptance criteria

- All protected resource operations verify workspace membership and role.
- Task updates match an expected version atomically.
- A stale update never silently overwrites current data.
- Error responses are stable and sanitized.
- Activity behavior and transaction limitations are documented.
- The application can run locally from documented setup instructions.
