# TaskFlow Resource Management: API Analysis

## Recommendation

Use **REST over HTTPS with JSON** for the resource-management feature, just as for tasks. The workflow is mostly clear commands and records: create a request, submit it, approve/reject it, record an order, and record fulfilment.

- Use **REST** as the source of truth for reads and changes.
- Do **not** add GraphQL for this MVP; the workflows and screens are known, and each role has clear resource boundaries.
- Do **not** require WebSockets for approvals. Add them later only if users need immediate status notifications. A socket event should notify clients of a change; clients then fetch the current request through REST.
- The React app must never connect directly to MongoDB.

```text
React app -- HTTPS/JSON REST --> Express API -- Mongoose --> MongoDB
                                      |
                                      +-- verifies identity, role, workspace,
                                          request state, and allowed transition

Optional later:
Express -- authenticated WebSocket event --> authorized connected clients
```

## Why REST fits this workflow

Each user action has a clear resource and result. REST endpoints make role checks, validation, audit records, Postman/API testing, and status-code behavior explicit. A server-side workflow service—not the browser—decides whether an action is permitted.

### When other communication could help

| Option | Use in TaskFlow? | Reason |
| --- | --- | --- |
| REST | Yes, MVP | CRUD, submissions, decisions, inventory, assignments |
| GraphQL | No, MVP | No current need for flexible, deeply nested client queries |
| WebSockets | Optional later | Push status changes to managers/employees without refresh |
| Server-Sent Events | Optional later | One-way server notifications if live updates are needed but client-to-server socket messages are not |
| gRPC / message queue | No, MVP | Better suited to service-to-service/background processing at larger scale |

For the assignment, load requests when a page opens and refresh after an action. This is enough to demonstrate the workflow without realtime infrastructure.

## Request roles and permissions

Roles must be checked by the API on every call. Do not trust a role supplied in the request body or a hidden/disabled UI button.

| Role | Typical allowed actions |
| --- | --- |
| Employee | Create/edit own draft, submit, answer information requests, view own requests, cancel eligible requests, view own resource assignments |
| Team Manager | View team work, review requests assigned to their team, approve/reject/request more information within manager stage |
| IT Administrator | Review technical feasibility and inventory, allocate resources, record technical fulfilment |
| Procurement / Finance | Review cost/purchase requirements, approve within financial authority, record order information |
| Super Admin | Manage workspace members/roles and policy; reserve broad access for administration |

Use workspace-scoped memberships and permissions. A person may have multiple permissions in a workspace; do not assume one global `user.role` can safely represent every company's organization.

## HTTP methods and endpoints

All paths below are under `/api/v1`. Resource-request routes are scoped to a workspace. Apply authentication and membership checks except where explicitly public. The implemented MVP covers employee requests, manager review, IT review, decisions, and explicit fulfilment; procurement, finance, full inventory, notifications, and integrations remain deferred.

### Resource requests

| Method and path | Used by | Purpose |
| --- | --- | --- |
| `POST /workspaces/:workspaceId/resource-requests` | Employee | Create a `DRAFT` request; return `201` and `Location` |
| `GET /workspaces/:workspaceId/resource-requests` | Employee/reviewer | List only requests visible to caller; filter by status/category/owner/team with pagination |
| `GET /workspaces/:workspaceId/resource-requests/:requestId` | Employee/reviewer | Read permitted request and its current stage |
| `PATCH /workspaces/:workspaceId/resource-requests/:requestId` | Request owner | Edit allowed fields only while `DRAFT` or `NEEDS_INFORMATION`; never patch status directly |
| `POST /workspaces/:workspaceId/resource-requests/:requestId/submissions` | Request owner | Submit a draft or resubmit requested information; server validates required fields and advances workflow |
| `POST /workspaces/:workspaceId/resource-requests/:requestId/decisions` | Assigned Manager or IT Administrator according to stage | Append an approval decision and advance/reject/request information; stage and actor role are derived and verified by server |
| `POST /workspaces/:workspaceId/resource-requests/:requestId/cancellations` | Request owner, if eligible | Cancel while still in an allowed pre-fulfilment state; retain history |
| `POST /workspaces/:workspaceId/resource-requests/:requestId/fulfillments` | IT Administrator | Record manual provisioning and transition to `FULFILLED` |

Implemented states are `draft`, `manager_review`, `it_review`, `needs_information`, `rejected`, `approved`, `fulfilled`, and `cancelled`. Manager approval advances to IT review; approval is not fulfilment. Rejection and information requests require a comment. A workspace Super Admin can review and decide as an audited override but cannot decide their own request. Only the requester can edit/cancel eligible requests, and every edit/action requires the current resource ETag.

The decision endpoint creates an immutable decision record. Do not expose `PATCH {status:"APPROVED"}` as a shortcut; that would bypass stage/role rules and make the audit trail unreliable.

### Inventory and assignments (full vision; defer most for assessment)

| Method and path | Purpose |
| --- | --- |
| `GET /workspaces/:workspaceId/resources` | IT/authorized users list inventory with category and availability filters |
| `POST /workspaces/:workspaceId/resources` | IT creates an inventory item |
| `GET /workspaces/:workspaceId/resources/:resourceId` | Read authorized inventory details |
| `PATCH /workspaces/:workspaceId/resources/:resourceId` | Update allowed inventory fields/availability |
| `POST /workspaces/:workspaceId/resources/:resourceId/assignments` | Assign an available tracked resource to an employee |
| `POST /workspaces/:workspaceId/assignments/:assignmentId/returns` | Record a returned asset and make it available if appropriate |

Do not build a complete procurement/inventory system in this MVP. The fulfiller records a short manual fulfilment note in the append-only request history. Add inventory and asset-return APIs only after this request lifecycle is complete.

### Notifications (optional)

| Method and path | Purpose |
| --- | --- |
| `GET /workspaces/:workspaceId/notifications` | List notifications visible to the caller |
| `PATCH /workspaces/:workspaceId/notifications/:notificationId` | Mark a notification read; accept only the `readAt` action |

Do not store API subscription secrets, passwords, cloud keys, or access tokens in requests, decisions, fulfilments, or notifications. Provision credentials using an approved secrets-management service outside TaskFlow.

## Why POST is used for workflow actions

`PATCH` is appropriate for editing fields on a draft. Approving, rejecting, submitting, cancelling, ordering, and fulfilling are different: each is a domain action that creates a history record and causes a controlled state transition. Model each as `POST` to an action/event collection. The server validates current status, actor role, and transition before writing.

Example decision request:

```http
POST /api/workspaces/{workspaceId}/resource-requests/{requestId}/decisions
Content-Type: application/json
```

```json
{
  "decision": "APPROVE",
  "comment": "Required for the assigned project."
}
```

The server determines whether the actor is allowed to make the decision at the current stage. Do not accept client-supplied `actorId`, `stage`, or arbitrary `nextStatus`.

## Suggested request lifecycle

```mermaid
stateDiagram-v2
    [*] --> DRAFT
    DRAFT --> SUBMITTED: employee submits
    SUBMITTED --> MANAGER_REVIEW: manager queue
    MANAGER_REVIEW --> IT_REVIEW: manager approves
    MANAGER_REVIEW --> NEEDS_INFORMATION: reviewer asks
    MANAGER_REVIEW --> REJECTED: manager rejects
    IT_REVIEW --> APPROVED: available resource / no purchase
    IT_REVIEW --> FINANCE_REVIEW: purchase required
    IT_REVIEW --> NEEDS_INFORMATION: IT asks
    IT_REVIEW --> REJECTED: IT rejects with reason
    FINANCE_REVIEW --> ORDERED: purchase approved and recorded
    FINANCE_REVIEW --> REJECTED: finance rejects with reason
    NEEDS_INFORMATION --> MANAGER_REVIEW: employee resubmits
    NEEDS_INFORMATION --> IT_REVIEW: employee resubmits
    NEEDS_INFORMATION --> FINANCE_REVIEW: employee resubmits
    APPROVED --> FULFILLED: resource provisioned
    ORDERED --> FULFILLED: purchase received and provisioned
    DRAFT --> CANCELLED: employee cancels
    SUBMITTED --> CANCELLED: employee cancels if not yet reviewed
```

Store the stage that requested more information (for example `resumeStage`) so resubmission returns to the correct queue. Define and test exactly which pre-fulfilment states may be cancelled.

**Important distinction:** `APPROVED` means the request is authorized; it does not mean an item was purchased or assigned. `ORDERED` and `FULFILLED` are operational fulfilment states, not approval decisions.

For a strict MVP, simplify the path to `DRAFT → SUBMITTED → MANAGER_REVIEW → IT_REVIEW → APPROVED → FULFILLED`, with `NEEDS_INFORMATION`, `REJECTED`, and eligible `CANCELLED` branches. Enable Finance/Procurement review only when a purchase is part of the demo.

## Data written by API actions

- `resourceRequests`: current request details, version, and workflow status.
- `resourceRequestEvents`: append-only actor, role, stage, decision/action, comment, timestamp, and override flag; status updates and event inserts occur in one MongoDB transaction.
- `resources` / `resourceAssignments`: full vision; keep separate from approval records.

Write current status and its decision record consistently. Prefer a MongoDB transaction when both are separate documents and atomicity is promised. MongoDB transactions require a replica-set or sharded deployment; verify the chosen local/test database supports them.

## API response and error behavior

- `GET`: `200`; do not return data outside caller's workspace/role scope.
- Create request/decision/order/fulfilment: `201` with created record and `Location` where appropriate.
- Edit draft: `200`.
- Cancel/delete action with no representation: `204` only when there is no response body; prefer `200` if returning updated request state.
- Invalid fields or illegal transition: `400` (or consistently selected `422`).
- Missing/invalid login: `401`; insufficient role: `403`.
- Unknown or concealed request: `404`.
- Duplicate/current-state conflict: `409`.
- Rate-limited request: `429`.

Never silently accept an invalid transition or return success when the actor lacks authority.

## Security and reliability rules

1. Authenticate the user; derive actor identity from the verified session.
2. Verify workspace membership and stage-specific role.
3. Load the request scoped to the workspace.
4. Validate transition against current state; prevent stale or duplicate decisions.
5. Append decision/fulfilment history and update request status consistently.
6. Return only fields visible to the caller.
7. Record request IDs in operational logs but never log credentials or API keys.

For repeated action submissions, enforce a state precondition and unique decision policy. A full idempotency-key service is optional; do not use in-memory deduplication for business-critical requests.

## Testing the resource API

- Employee cannot view or edit another employee's private requests unless their role grants team review access.
- Employee cannot approve their own request unless policy explicitly permits it.
- Manager cannot perform IT allocation or Finance purchase approval.
- IT cannot perform Finance approval unless separately authorized.
- A request cannot jump from `SUBMITTED` directly to `FULFILLED`.
- `APPROVED` is distinct from `FULFILLED`.
- `NEEDS_INFORMATION` returns to the correct prior review stage after resubmission.
- Repeated/stale decisions do not create duplicate approvals or regress status.
- Resource requests reject fields containing passwords, API keys, and secrets.
- Task routes continue to enforce their existing workspace and optimistic-concurrency checks.
