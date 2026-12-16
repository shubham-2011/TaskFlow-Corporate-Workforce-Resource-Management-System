# TaskFlow Database Design

## Modeling principles

- Use references for independently queried or unbounded entities (users, projects, tasks, activities).
- Duplicate `workspaceId` on project/task/activity records to make tenant scoping explicit and indexable.
- Enforce authorization in application queries; an ObjectId is not authorization.
- Keep activity append-only from the application API.
- Avoid premature collections/features in the MVP; comments, notifications, and idempotency can be deferred.
- Use one database with logical collection/module boundaries; do not shard or create a database per module for the assessment.
- Treat `workspaceId` as the logical tenant boundary on all workspace-owned data and scope every query by the authorized workspace.

See [DATA_PARTITIONING_ANALYSIS.md](./DATA_PARTITIONING_ANALYSIS.md) for the module-to-collection mapping, tenant isolation rules, index suggestions, and the difference between logical partitioning and MongoDB sharding.

## Relationships

```mermaid
erDiagram
    USER ||--o{ MEMBERSHIP : joins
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

`memberships`: `_id`, `workspaceId`, `userId`, `role` (`owner|member`), `joinedAt`. Unique index `{ workspaceId: 1, userId: 1 }`; index `{ userId: 1, workspaceId: 1 }`.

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

## Deferred collections

### comments

Fields: `_id`, `workspaceId`, `taskId`, `authorId`, `body` (bounded, plain text), timestamps, optional `editedAt`. Index `{ workspaceId: 1, taskId: 1, createdAt: 1 }`. Defer unless collaboration needs comments in the MVP.

### notifications

Fields: `_id`, `recipientId`, `workspaceId`, `type`, `resourceId`, `readAt`, `createdAt`. Index `{ recipientId: 1, readAt: 1, createdAt: -1 }`. Defer delivery and preferences.

### idempotency_records

Fields: `_id`, `actorId`, `scope`, `key`, `requestHash`, `status`, `responseStatus`, `responseBody`, timestamps, `expiresAt`. Unique `{ actorId: 1, scope: 1, key: 1 }`; TTL index on `expiresAt` (TTL cleanup is asynchronous). Keep key lifetime and response size bounded. Defer until core requirements pass.

## Consistency and deletion

- Validate project/workspace and assignee membership before task write.
- Use atomic conditional updates on `{_id, workspaceId, version}` for concurrency.
- Prefer transaction for task + activity writes when MongoDB deployment supports it.
- If hard-deleting tasks, decide whether associated activity is deleted or retained. For an auditable timeline, soft archive is often preferable; define retention policy before production use.
- Mongoose validation does not replace request validation or authorization checks.
