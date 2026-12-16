# TaskFlow Data Partitioning Analysis

## What the diagram means

The diagram shows one MongoDB database supporting several application modules. For this project, “partitioning” should first mean **logical separation by domain and workspace ownership**, not splitting MongoDB across servers.

Recommended MVP:

- One MongoDB database.
- One Express modular monolith.
- Separate collections for independently queried domain records.
- `workspaceId` on every workspace-owned record for tenant isolation.
- No MongoDB sharding or separate database per module yet.

## Vertical vs horizontal partitioning

| Type | Simple meaning | TaskFlow example | Recommendation |
| --- | --- | --- | --- |
| Vertical partitioning | Separate data by subject/module (different fields, collections, databases, or services) | `tasks`, `resourceRequests`, and `approvalDecisions` are separate collections with their own schemas | Use logical vertical separation as collections/modules in the same database. Do not split into separate databases or microservices yet. |
| Horizontal partitioning | Split records of the same kind by a key or range | Requests/tasks belonging to different workspaces are scoped by `workspaceId`; physical horizontal distribution would be MongoDB sharding | Use `workspaceId` for logical tenant scoping now. This is not physical sharding. Do not shard until measured scale requires it. |

Important distinction: adding a `workspaceId` filter partitions access logically, but MongoDB still stores the collection on the same deployment. Sharding distributes collection data across database shards. These are related concepts, not the same operation.

### Why this choice fits the project

- **Logical vertical split:** modules and collections have clear owners and schemas while sharing one database and deployment.
- **Logical horizontal tenant split:** every workspace-owned record carries `workspaceId`, and every query is scoped to the authorized workspace.
- **No physical split for MVP:** a single MongoDB instance/cluster with indexes is easier to run, test, and explain.
- **Future scaling:** consider shard keys only after measuring data volume and access patterns; a large workspace can become a hot partition if the key is chosen without analysis.

```mermaid
flowchart TD
    DB[(One MongoDB database)]
    DB --> Identity[Identity: users, workspaces, memberships]
    DB --> Work[Task module: projects, tasks, taskActivities]
    DB --> Resource[Resource module: resourceRequests, resources, resourceAssignments]
    DB --> Approval[Approval module: approvalDecisions]
    DB --> Notify[Notification module: notifications]
    DB --> History[History: task/resource activities and approval decisions]
```

## Suggested collection boundaries

| Partition / module | Collections | Data owner | Key access scope |
| --- | --- | --- | --- |
| Identity and tenancy | `users`, `workspaces`, `memberships` | Auth/workspace module | User identity is global; membership links a user to a workspace and role |
| Tasks and projects | `projects`, `tasks`, `taskActivities` | Task module | Workspace + project/task |
| Resource requests | `resourceRequests`, `resources`, `resourceAssignments` | Resource module | Workspace + request/resource/assignee |
| Approval workflow | `approvalDecisions` | Approval module | Workspace + request + review stage |
| Notifications | `notifications` | Notification module | Recipient user + workspace |

Keep approval decisions as records separate from the current `resourceRequests.status`: the request stores its current state, while approval decisions provide a history of who decided what and when. Do not store an unbounded approval history array inside the request document.

For the assessment, task and resource activities can use either separate collections or one append-only `activityEvents` collection with `entityType`, `entityId`, and `workspaceId`. Prefer one shared collection only if its schema stays clear and queries remain simple. Do not create a second audit system solely to duplicate the same events.

## Tenant partitioning and access control

`workspaceId` is the logical tenant boundary for projects, tasks, requests, resources, assignments, decisions, notifications, and activities.

Rules:

1. Authenticate the user.
2. Verify membership and role for the workspace.
3. Include the authorized `workspaceId` in the database query, not only the resource ID.
4. Validate that related records (project, task, assignee, request, resource) belong to the same workspace.
5. Apply the same scope to dashboard aggregates, search, pagination, activities, and notifications.

Users may belong to more than one workspace, so do not place one `workspaceId` directly on the global user as their only tenant association. Use `memberships` to represent this relationship.

Example safe query shape:

```js
Task.findOne({
  _id: taskId,
  workspaceId: authorizedWorkspaceId
});
```

Do not query by `_id` alone and then trust the client to have selected an allowed resource.

## Embedding vs referencing

### Reference separate collections

Use ObjectId references for users, workspaces, projects, tasks, resource requests, and resources because they are queried independently or can grow without a fixed bound.

### Embed only bounded values

Small fixed-size values can be embedded, such as a resource request's requested specifications or a short field-change list in one activity event. Set size limits and validate nested input.

### Do not embed unbounded arrays

Avoid storing every task in a project, every member in a workspace, or all approval/activity history inside a parent document. These arrays grow indefinitely and make updates, pagination, and document size harder to manage.

## Indexing by access pattern

Create indexes from actual list/query patterns, with tenant scope first for tenant-owned data:

- `memberships`: unique `{ workspaceId: 1, userId: 1 }`; lookup `{ userId: 1, workspaceId: 1 }`.
- `projects`: `{ workspaceId: 1, updatedAt: -1 }`.
- `tasks`: `{ workspaceId: 1, projectId: 1, status: 1, updatedAt: -1 }`.
- `tasks`: `{ workspaceId: 1, assigneeId: 1, status: 1 }`.
- `resourceRequests`: `{ workspaceId: 1, status: 1, createdAt: -1 }`.
- `resourceRequests`: `{ workspaceId: 1, requesterId: 1, createdAt: -1 }`.
- `approvalDecisions`: `{ workspaceId: 1, requestId: 1, createdAt: -1 }`.
- `resources`: `{ workspaceId: 1, category: 1, availability: 1 }`.
- `resourceAssignments`: `{ workspaceId: 1, assigneeId: 1, returnedAt: 1 }`.
- `taskActivities`: `{ workspaceId: 1, taskId: 1, createdAt: -1 }`.
- `notifications`: `{ workspaceId: 1, recipientId: 1, readAt: 1, createdAt: -1 }`.

Avoid creating every possible index in advance: each index uses storage and slows writes. Confirm indexes with query plans once actual query patterns are implemented.

## Consistency boundaries

- Task edits use an atomic version-checked update on the task document.
- A request decision changes the request's current state and creates an immutable approval decision. If the application promises both always succeed together, use a MongoDB transaction.
- A fulfillment action updates the request and creates/updates assignment/resource records; decide transactional behavior before implementation.
- MongoDB multi-document transactions require a replica set or sharded deployment. A standalone local server is not enough. Verify the selected development and test databases support transactions.
- If transactions are out of MVP scope, state the consistency limitation and ensure failures are surfaced; do not silently return success when an associated history write failed.

## Physical scaling vs logical partitioning

Do **not** enable sharding for the assessment. A single MongoDB deployment with appropriate indexes, bounded queries, and connection pooling is sufficient.

Consider sharding only when measured data volume or throughput requires it. `workspaceId` is a natural tenant filter, but blindly choosing it as a physical shard key can concentrate a very large tenant and create uneven distribution. Measure tenant sizes and read/write patterns first; select a shard key from workload evidence and MongoDB's current sharding guidance.

Do not create a separate Mongo database per module or a microservice per collection. Logical module boundaries in code plus workspace-scoped collections are simpler and allow transactional workflows.

## Data that must never be stored

Resource requests can record that an employee needs an API subscription, cloud access, or a restricted system. They must **not** contain the actual API key, password, cloud secret, or access token. Store only non-secret request metadata and, if fulfilled, a reference/identifier to the external approved credential-management process.

## Recommended assessment scope

Implement `users`, `workspaces`, `memberships`, `projects`, `tasks`, `resourceRequests`, and `approvalDecisions` first. Add basic `resources`/`resourceAssignments` only if the task and approval flow is complete. Notifications and full inventory analytics can remain future modules.
