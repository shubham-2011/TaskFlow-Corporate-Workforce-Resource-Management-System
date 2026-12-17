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

An optional related task is visible to an employee requester only when they created it or are assigned to it. Managers and workspace administrators may relate requests to tasks in their workspace; resource-only roles cannot link tasks. The UI filters the selector, and the API independently enforces the same rule so clients cannot submit an unrelated task ID.

## HTTP methods and endpoints

All paths below are under `/api/v1`. Resource-request and inventory routes are scoped to a workspace. Apply authentication, membership, and role checks on every call. The current workflow includes manager/IT/finance-procurement review, tracked asset and licence allocation, purchase orders, receipt, explicit fulfilment, and in-app workflow notifications. Email and external procurement integrations remain deferred.

### Resource requests

| Method and path | Used by | Purpose |
| --- | --- | --- |
| `POST /workspaces/:workspaceId/resource-requests` | Employee | Create a `DRAFT` request; return `201` and `Location` |
| `GET /workspaces/:workspaceId/resource-requests` | Employee/reviewer | List only requests visible to caller; filter by status/category/owner/team with pagination |
| `GET /workspaces/:workspaceId/resource-requests/:requestId` | Employee/reviewer | Read permitted request and its current stage |
| `PATCH /workspaces/:workspaceId/resource-requests/:requestId` | Request owner | Edit allowed fields only while `DRAFT` or `NEEDS_INFORMATION`; never patch status directly |
| `POST /workspaces/:workspaceId/resource-requests/:requestId/submissions` | Request owner | Submit a draft or resubmit requested information; server validates required fields and advances workflow |
| `POST /workspaces/:workspaceId/resource-requests/:requestId/decisions` | Assigned Manager, IT Administrator, Finance/Procurement, or Super Admin override according to stage | Append a decision and advance/reject/request information; stage and actor role are derived and verified by server |
| `POST /workspaces/:workspaceId/resource-requests/:requestId/cancellations` | Request owner, if eligible | Cancel while still in an allowed pre-fulfilment state; retain history |
| `POST /workspaces/:workspaceId/resource-requests/:requestId/fulfillments` | IT Administrator | Record manual provisioning and transition to `FULFILLED` |

Implemented states are `draft`, `manager_review`, `it_review`, `finance_review`, `needs_information`, `rejected`, `approved`, `ordered`, `fulfilled`, and `cancelled`. Manager approval advances to IT review; purchase-required IT approval advances to finance/procurement review. Approval is not ordering or fulfilment. Rejection and information requests require a comment. A workspace Super Admin can review and decide as an audited override but cannot decide their own request. Only the requester can edit/cancel eligible requests, and every edit/action requires the current resource ETag.

The decision endpoint creates an immutable decision record. Do not expose `PATCH {status:"APPROVED"}` as a shortcut; that would bypass stage/role rules and make the audit trail unreliable.

### Inventory and assignments

| Method and path | Purpose |
| --- | --- |
| `GET /workspaces/:workspaceId/resources` | List visible assets; employees see only assets assigned to them, IT/Admin/Owner/Finance/Procurement see workspace inventory |
| `POST /workspaces/:workspaceId/resources` | IT Admin or Super Admin creates a tracked asset |
| `PATCH /workspaces/:workspaceId/resources/:assetId` | Version-checked asset update, including maintenance state transitions |
| `POST /workspaces/:workspaceId/resources/:assetId/assignments` | Atomically assign an available asset; requires the current asset ETag |
| `POST /workspaces/:workspaceId/assignments/:assignmentId/returns` | Record a return and set the next asset state |
| `GET /workspaces/:workspaceId/licences` | List licence capacity and role-visible active assignments; employees see only licences assigned to them |
| `POST /workspaces/:workspaceId/licences` | IT Admin or Super Admin creates a licence with a finite seat count |
| `POST /workspaces/:workspaceId/licences/:licenceId/assignments` | Atomically allocate an available seat; requires the current licence ETag |
| `POST /workspaces/:workspaceId/licence-assignments/:assignmentId/revocations` | Revoke a seat and return it to available capacity |
| `GET /workspaces/:workspaceId/purchase-orders` | Finance, Procurement, IT, Owner, or Super Admin lists workspace orders |

Asset/seat availability is claimed with a conditional MongoDB write in a transaction; history and audit records commit with the allocation. Asset maintenance transitions create append-only history. Retired assets cannot return to service. Inventory operations are manual; they do not call a vendor, payment processor, or external procurement system.

### Procurement workflow

The requester may mark a resource request as requiring purchase and optionally provide an estimated cost. Manager approval advances it to IT review; IT approval advances purchase requests to `finance_review`. Finance or Procurement can approve/reject/request information at that stage. Approval does not place an order. Finance or Procurement separately records a vendor, amount, and optional order reference; only then does the request become `ordered`. Procurement/IT records receipt, after which IT records fulfilment. Each transition is ETag-checked and stored in the append-only request event history. Receipt also updates the linked purchase-order record in the same transaction.

### Notifications

| Method and path | Purpose |
| --- | --- |
| `GET /workspaces/:workspaceId/notifications` | List notifications visible to the caller |
| `POST /workspaces/:workspaceId/notifications/:notificationId/read` | Mark the caller's notification read; repeated calls are safe |

An in-app notification is created by a transactional outbox for resource and leave workflow events. The worker retries delivery and uses the outbox ID as a unique notification key. Notifications contain generic change text and a resource reference, never leave reasons, business justifications, passwords, API keys, or access tokens. Delivery is polled by the client; email and SSE are not enabled.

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
    FINANCE_REVIEW --> APPROVED: purchase approved
    APPROVED --> ORDERED: order explicitly recorded
    FINANCE_REVIEW --> REJECTED: finance rejects with reason
    NEEDS_INFORMATION --> MANAGER_REVIEW: employee resubmits
    NEEDS_INFORMATION --> IT_REVIEW: employee resubmits
    NEEDS_INFORMATION --> FINANCE_REVIEW: employee resubmits
    ORDERED --> APPROVED: purchase received
    APPROVED --> FULFILLED: no purchase or received and provisioned
    DRAFT --> CANCELLED: employee cancels
    SUBMITTED --> CANCELLED: employee cancels if not yet reviewed
```

Store the stage that requested more information (for example `resumeStage`) so resubmission returns to the correct queue. Define and test exactly which pre-fulfilment states may be cancelled.

**Important distinction:** `APPROVED` means the request is authorized; it does not mean an item was purchased or assigned. `ORDERED` and `FULFILLED` are operational fulfilment states, not approval decisions.

For requests without a purchase, the path is `DRAFT → MANAGER_REVIEW → IT_REVIEW → APPROVED → FULFILLED`. For purchase requests, `finance_review`, an explicit order, receipt, and fulfilment remain separate. After receipt, `approved` means authorized and received, not yet provisioned; `receivedAt` distinguishes it from an approved request awaiting an order.

## Data written by API actions

- `resourceRequests`: current request details, purchase requirement/cost, version, workflow status, and order/receipt references.
- `resourceRequestEvents`: append-only actor, role, stage, decision/action (including order/receipt), comment, timestamp, and override flag; status updates and event inserts occur in one MongoDB transaction.
- `assets` / `assetAssignments` / `assetMaintenanceEvents`: tracked asset state, assignment periods, and append-only maintenance transitions.
- `softwareLicences` / `licenceAssignments`: seat capacity and assignment/revocation history.
- `purchaseOrders`: vendor, amount, order reference, ordered/received actors and timestamps; receipt is transactionally linked to the request.

Write current status and its decision record consistently. Prefer a MongoDB transaction when both are separate documents and atomicity is promised. MongoDB transactions require a replica-set or sharded deployment; verify the chosen local/test database supports them.

## API response and error behavior

- `GET`: `200`; do not return data outside caller's workspace/role scope.
- Create request: `201` with `Location`; decisions, orders, receipt, and fulfilment return `200` with the updated request.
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

Workflow POST commands accept an optional `Idempotency-Key`. The persistent key is scoped to the authenticated actor, workspace, and route; the request hash includes the body and `If-Match`. An identical completed request replays its response, while a different payload returns `409`. Keys and response snapshots expire after 24 hours; state and ETag checks remain authoritative.

Approval delegation is limited to the Leave and Resource Manager review scopes. A manager can delegate only to another active workspace manager, for a non-overlapping period of at most 90 days. The original approver remains on the request; events retain both the delegate actor and original approver. Finance/Procurement review is a shared role queue rather than an individually assigned approval, so it is not delegable.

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
