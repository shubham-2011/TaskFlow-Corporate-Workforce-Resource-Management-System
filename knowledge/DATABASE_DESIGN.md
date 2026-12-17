# TaskFlow Database Design

## Modeling principles

- Use references for independently queried or unbounded entities (users, projects, tasks, activities).
- Duplicate `workspaceId` on project/task/activity records to make tenant scoping explicit and indexable.
- Enforce authorization in application queries; an ObjectId is not authorization.
- Enforce email and membership uniqueness with MongoDB unique indexes. The registration availability check uses a server-side encoded Bloom filter to skip database reads for definite negatives; possible matches are confirmed exactly, and the unique index remains authoritative.
- Keep activity append-only from the application API.
- Keep comments deferred; workflow notifications, outbox delivery, approval delegation, and idempotency records are implemented with bounded scope and retention.
- Use one database with logical collection/module boundaries; do not shard or create a database per module for the assessment.
- Treat `workspaceId` as the logical tenant boundary on all workspace-owned data and scope every query by the authorized workspace.

See [DATA_PARTITIONING_ANALYSIS.md](./DATA_PARTITIONING_ANALYSIS.md) for the module-to-collection mapping, tenant isolation rules, index suggestions, and the difference between logical partitioning and MongoDB sharding.

## Relationships

```mermaid
erDiagram
    USER ||--o{ MEMBERSHIP : joins
    WORKSPACE ||--o{ MEMBER_INVITATION : invites
    WORKSPACE ||--o{ MEMBERSHIP : contains
    WORKSPACE ||--o{ PROJECT : owns
    PROJECT ||--o{ TASK : contains
    USER ||--o{ TASK : assigned_to
    TASK ||--o{ ACTIVITY : records
    USER ||--o{ ACTIVITY : performs
    TASK ||--o{ COMMENT : receives
    USER ||--o{ COMMENT : writes
    USER ||--o{ NOTIFICATION : receives
    USER ||--o{ IDEMPOTENCY_RECORD : creates
```

## MVP collections

### users

| Field | Type | Rules |
| --- | --- | --- |
| `_id` | ObjectId | Primary key |
| `name` | String | Required, trimmed, length bounded |
| `email` | String | Required, normalized lowercase, unique |
| `passwordHash` | String | Required; never returned by API |
| `createdAt`, `updatedAt` | Date | Mongoose timestamps |

Indexes: unique `{ email: 1 }`.

### password reset tokens

`passwordResetTokens` stores `userId`, a unique SHA-256 `tokenHash`, and `expiresAt`. Enforce one active token per user and a TTL index on `expiresAt`; application code must also check expiry because TTL cleanup is asynchronous. Store only the token hash and remove the record when consumed.

Example:

```json
{
  "_id": "665000000000000000000001",
  "name": "Shubham Kumar",
  "email": "shubham@example.invalid",
  "passwordHash": "$2b$12$example-hash-not-a-real-credential",
  "createdAt": "2026-12-16T10:00:00.000Z",
  "updatedAt": "2026-12-16T10:00:00.000Z"
}
```

### workspaces and memberships

Use a `workspaces` collection plus a `memberships` collection. Separate membership documents allow membership roles and workspace member lists to grow without an ever-growing embedded array.

`workspaces`: `_id`, `name` (required, bounded), `ownerId` (User ref), timestamps. Index `{ ownerId: 1, createdAt: -1 }`.

`memberships`: `_id`, `workspaceId`, `userId`, `managerId` (optional User ref), `jobTitle` (organizational label, not a permission), `role` (`super_admin|owner|manager|employee|it_admin|procurement|finance`), `revision`, `joinedAt`. A task assignee must have an active user account and a valid assigned membership role. `managerId` must point to an active manager in the same workspace; management updates reject self-links and cycles. Role demotion is blocked while direct reports remain. Unique index `{ workspaceId: 1, userId: 1 }`; index `{ userId: 1, workspaceId: 1 }`.

Example membership:

```json
{
  "_id": "665000000000000000000011",
  "workspaceId": "665000000000000000000010",
  "userId": "665000000000000000000001",
  "role": "owner",
  "joinedAt": "2026-12-16T10:05:00.000Z"
}
```

### member invitations

`memberInvitations`: `workspaceId`, proposed `name` and normalized `email`, workspace `role`, optional `managerId` and `jobTitle`, `createdBy`, `tokenHash`, `expiresAt`, `status`, and `acceptedAt`. New accounts are not created as workspace members until the recipient sets a password through the invitation flow. Store only a hash of the random, single-use token; clear it when consumed. Invitations expire after seven days. Reissuing an email rotates the pending token and expiry.

Indexes: unique `{ workspaceId: 1, email: 1 }` for pending invitations; unique `{ tokenHash: 1 }` for non-null token hashes; `{ workspaceId: 1, status: 1, expiresAt: 1 }`.

### resource requests and request events

`resourceRequests` stores workspace/requester IDs, an immutable manager snapshot, category, bounded description, quantity, business justification, optional needed-by/project/task references, optional purchase requirement/estimated cost, workflow status, optional `resumeStage`, order/receipt references and timestamps, and an integer version used for ETags. Index workspace + requester/status, workspace + manager/status, and workspace + status.

`resourceRequestEvents` is append-only from the API and records workspace/request IDs, actor and role, action (including order and receipt), stage, optional comment, and whether a Super Admin override was used. Never store credentials or API keys in request text or event comments.

### Inventory and procurement

- `assets`: workspace-scoped asset tag, serial, name/category, availability state, assigned user, version, and creator. Unique workspace + asset tag and (when present) workspace + serial number.
- `assetAssignments`: append-only assignment periods with assignee, actor, optional request link, assignment/return times, condition, and notes. A partial unique index permits only one active assignment per asset.
- `assetMaintenanceEvents`: immutable workspace/asset/actor, from/to state, bounded note, and timestamp. Index by workspace, asset, and descending creation time.
- `softwareLicences`: workspace-scoped vendor/name, total/available seats, renewal date, and version.
- `licenceAssignments`: append-only assignment/revocation periods. A partial unique index prevents duplicate active seats for the same licence/user.
- `purchaseOrders`: workspace/request, vendor, amount, optional order reference, order/receipt actors and timestamps, and status. Receipt updates the order and resource request in one MongoDB transaction.

Asset and licence allocation use conditional updates within transactions; the availability counter/state and assignment record cannot be committed separately. Inventory and procurement are manual workflows and do not store payment credentials or call external providers.

### Workflow reliability

- `approvalDelegations`: workspace, original approver, eligible delegate, scope (`leave` or `resource_manager`), start/end, revocation actor/time, and use count/last-use time. Index both approver/scope/date and delegate/scope/date. Delegation records are retained for audit; active access is checked against current role, membership, user state, and time.
- `notificationOutbox`: workspace/recipient, source event ID, safe notification type/text/resource reference, retry status/count, availability/lease/delivery timestamps, and a bounded error code. Unique `{workspaceId, sourceEventId, recipientId}` prevents duplicate queue entries.
- `notifications`: recipient-scoped in-app notification with the unique outbox ID, generic text, resource reference, read timestamp, and creation time. Unique `{outboxId}` makes worker retries repeat-safe.
- `idempotencyRecords`: workspace, actor, route scope, key, SHA-256 request hash, cached response/status/headers, and `expiresAt`. Unique `{workspaceId, actorId, scope, key}` and a 24-hour TTL index; application code checks expiry because TTL cleanup is asynchronous.

Outbox entries are committed with resource/leave workflow events. The worker creates the in-app notification and marks the outbox delivered in a transaction. Idempotency response snapshots are actor/workspace scoped and short-lived; they are not an authorization source.

### projects

Fields: `_id`, `workspaceId` (required), `name` (required and bounded), `description` (optional bounded), `createdBy` (User ref), timestamps, optional `archivedAt`.

Indexes: `{ workspaceId: 1, updatedAt: -1 }`; optionally unique `{ workspaceId: 1, normalizedName: 1 }` only if product rules require unique project names.

Example:

```json
{
  "_id": "665000000000000000000020",
  "workspaceId": "665000000000000000000010",
  "name": "E-commerce Website",
  "description": "Storefront and account features",
  "createdBy": "665000000000000000000001",
  "createdAt": "2026-12-16T10:10:00.000Z",
  "updatedAt": "2026-12-16T10:10:00.000Z"
}
```

### tasks

Fields:

| Field | Type | Rules |
| --- | --- | --- |
| `_id` | ObjectId | Primary key |
| `workspaceId`, `projectId` | ObjectId refs | Required; project must belong to workspace |
| `title` | String | Required, trimmed, bounded |
| `description` | String | Optional and bounded |
| `status` | String enum | `TODO`, `IN_PROGRESS`, `COMPLETED` |
| `priority` | String enum | `LOW`, `MEDIUM`, `HIGH` |
| `assigneeId` | ObjectId ref/null | Must be workspace member |
| `dueDate` | Date/null | Valid date; define timezone policy |
| `createdBy` | ObjectId ref | Required |
| `version` | Number | Required, integer, default 0; increment on every accepted update |
| timestamps | Date | Managed by Mongoose |

Indexes: `{ workspaceId: 1, projectId: 1, status: 1, updatedAt: -1 }`; `{ workspaceId: 1, assigneeId: 1, status: 1 }`; `{ workspaceId: 1, dueDate: 1 }`. Add text/search index only after selecting the desired search semantics.

Example:

```json
{
  "_id": "665000000000000000000030",
  "workspaceId": "665000000000000000000010",
  "projectId": "665000000000000000000020",
  "title": "Implement Login API",
  "description": "Add registration and login endpoints",
  "status": "TODO",
  "priority": "HIGH",
  "assigneeId": "665000000000000000000002",
  "dueDate": "2026-12-20T00:00:00.000Z",
  "createdBy": "665000000000000000000001",
  "version": 0,
  "createdAt": "2026-12-16T10:15:00.000Z",
  "updatedAt": "2026-12-16T10:15:00.000Z"
}
```

### activities

Fields: `_id`, `workspaceId`, `projectId`, `taskId`, `actorId`, `type`, `changes` (bounded array of `{field, from, to}`), `createdAt`.

Use immutable records; avoid copying secrets or full sensitive task documents into history. Index `{ workspaceId: 1, taskId: 1, createdAt: -1 }` and optionally `{ workspaceId: 1, actorId: 1, createdAt: -1 }`.

Example:

```json
{
  "_id": "665000000000000000000040",
  "workspaceId": "665000000000000000000010",
  "projectId": "665000000000000000000020",
  "taskId": "665000000000000000000030",
  "actorId": "665000000000000000000001",
  "type": "TASK_UPDATED",
  "changes": [
    { "field": "priority", "from": "MEDIUM", "to": "HIGH" }
  ],
  "createdAt": "2026-12-16T10:20:00.000Z"
}
```

## Additional collections

### comments

Fields: `_id`, `workspaceId`, `taskId`, `authorId`, `body` (bounded, plain text), timestamps, optional `editedAt`. Index `{ workspaceId: 1, taskId: 1, createdAt: 1 }`. Defer unless collaboration needs comments in the MVP.

### performance_feedback

Use an append-only `performanceFeedback` collection for manager/administrator feedback and employee responses. Store `workspaceId`, `employeeId`, `authorId`, optional `taskId`/`projectId`, category, human-entered `rating` (1–5), evidence/expectation, impact, agreed next action, optional `reviewAt`, optional audited admin reason, append-only employee responses, and timestamps. The workspace view computes an average from these entries for a selected bounded period and shows the entry count. It must not rank employees or generate an automated score. Never store leave reasons, health details, or protected-characteristic data here.

Scope every query by workspace and authorized employee relationship. Index `{ workspaceId: 1, employeeId: 1, createdAt: -1 }` and `{ workspaceId: 1, authorId: 1, createdAt: -1 }`. Super-admin/owner reads and writes create audit records. The feedback collection and API are implemented; broader task-performance indicators remain planned.

## Consistency and deletion

- Validate project/workspace and assignee membership before task write.
- Use atomic conditional updates on `{_id, workspaceId, version}` for concurrency.
- Prefer transaction for task + activity writes when MongoDB deployment supports it.
- If hard-deleting tasks, decide whether associated activity is deleted or retained. For an auditable timeline, soft archive is often preferable; define retention policy before production use.
- Mongoose validation does not replace request validation or authorization checks.
