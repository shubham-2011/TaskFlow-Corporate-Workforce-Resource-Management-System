# TaskFlow Security Analysis

## Scope and security posture

This is a design checklist, not a penetration test or a claim that an implementation is secure. Apply mitigations in code and verify them with security-focused tests before deployment.

## Threats and mitigations

| Risk | Mitigation | Test scenario |
| --- | --- | --- |
| Broken access control / IDOR | Derive actor from verified auth; scope every query by workspace membership; validate project/task parent relationships; deny by default | User A substitutes User B's workspace/project/task ID on every route; no data is disclosed or changed |
| JWT theft or misuse | Strong secret/key from environment; verify signature, issuer, audience, expiry; short lifetimes; safe cookie/session strategy; rotate refresh tokens if used | Expired, malformed, wrong-audience, revoked token rejected |
| Password compromise | bcrypt with deployment-calibrated work factor; never log or return hash; generic login errors; rate limit | Incorrect password does not authenticate; DB/API/logs do not expose plaintext |
| NoSQL injection | Schema-validate and allowlist fields/operators; never pass raw request objects as Mongo query/update; cast IDs; avoid `$where` | Payload containing `$ne`, `$set`, or object-valued email cannot bypass login/filter constraints |
| XSS | Render user content as text; sanitize only if rich HTML is intentionally supported; CSP and output encoding; avoid unsafe HTML APIs | Task title/description with script markup renders inert |
| CSRF | If cookies authenticate requests: SameSite policy, CSRF token for writes, strict Origin checks; same-origin preferred | Cross-site form/request cannot change task or log user out |
| CORS misconfiguration | Exact allowlist, no wildcard with credentials, explicit methods/headers | Untrusted origin cannot read credentialed responses |
| Brute force / abuse | Rate limit login/register and expensive endpoints; account-safe response; monitor repeated failures | Burst exceeds limit with `429`; normal traffic remains usable |
| Sensitive data exposure | Response DTOs allowlist public fields; redact logs; sanitize errors; TLS; no secrets in repository | User API never returns passwordHash, tokens, internal exception, or another user's data |
| Mass assignment | Pick allowed fields explicitly; ignore/reject `workspaceId`, `createdBy`, `version`, role, and other server-controlled fields from client | Attempt to change owner/workspace/version via PATCH is rejected |
| Version conflict bypass | Server uses atomic conditional update by authorized scope and expected version | Concurrent stale update gets 409; no lost update |
| Activity tampering | Activity written server-side from accepted diff, associated with authenticated actor; prohibit client activity writes | Caller cannot forge actor or activity record |
| Environment/config leakage | Validate configuration at startup; `.env` ignored; `.env.example` placeholders; secrets managed by host | Repository scan and error responses show no secrets/config values |
| Dependency risk | Lockfile, supported versions, audit/update process, minimal packages | Dependency scan reviewed; risky packages updated or documented |
| Denial of service | Body size limits, bounded pagination, query allowlists, timeouts, rate limits | Oversized body and huge limit rejected cheaply |

## Authentication recommendations

- Normalize email consistently and enforce a unique database index.
- Use bcrypt; never implement custom password cryptography.
- Use HTTPS in deployment.
- Prefer secure `HttpOnly` cookies for browser credentials; if using cookies, implement CSRF defenses and configure CORS carefully.
- Keep access credentials short lived. Refresh-token rotation/revocation is a production concern and should be explicitly implemented or marked as a limitation.
- Logout must clear/invalidate the credential according to the chosen strategy.
- Avoid revealing whether an email address exists during login.

## Authorization model

Workspace roles:

- `super_admin`: create projects and manage workspace roles/members.
- `owner`: manage existing projects and tasks.
- `manager`: manage direct-report hierarchy, review assigned leave, view authorized analytics, and reassign accessible tasks only to direct employee reports (project tasks also require project membership); cannot create projects/tasks or edit task details/status.
- `employee`: create tasks; edit or archive tasks they created; update status on tasks they created or are assigned, subject to project membership.
- `it_admin`: use the explicitly authorized IT review and fulfilment steps in the resource-request workflow; no task creation, editing, status, or archive actions.
- `procurement` and `finance`: review purchase-required requests at the finance stage and record purchase orders within the resource workflow; neither role can mutate tasks or manage inventory assets/licence seats.

Workspace members may read tasks only where the task service grants access (for example, as creator, assignee, or project member). A role's ability to view a task does not imply permission to mutate it. The client must hide unavailable actions, and the service must enforce the same role and resource checks.

For every request:

1. Authenticate actor.
2. Resolve workspace membership.
3. Check role/action permission.
4. Query or mutate using workspace scope and resource identity together.
5. Validate related references (project belongs to workspace; assignee is a member).

Do not trust client-side route guards as security controls.

## Workflow reliability safeguards

- Idempotency keys are optional, scoped by workspace/actor/route, and bound to a hash of the body and `If-Match`; payload mismatch returns conflict. Stored response snapshots expire after 24 hours and cannot be queried through user-facing routes.
- Outbox messages contain only generic workflow text and resource IDs; leave reasons, business justifications, and credentials are excluded. Notifications are readable/markable only by their recipient.
- Delegations require another active manager in the same workspace, are limited to Leave or Resource Manager review, cannot overlap, expire within 90 days, and can be revoked by the original approver. Current role, membership, account status, dates, and revocation are rechecked at use time. Events retain both original approver and actual delegate.

## Input and output safeguards

- Validate body, path, and query with explicit schemas and bounds.
- Reject unknown fields for mutation endpoints or safely strip them.
- Treat user-generated strings as plain text unless a sanitized rich-text feature is deliberately built.
- Use stable error codes and never expose stack traces.
- Limit request size and list-page sizes.

## Security test checklist

- [ ] Unauthenticated requests are rejected on protected routes.
- [ ] Cross-workspace reads, writes, deletes, and activity access fail.
- [ ] Non-owner cannot perform owner-only membership actions.
- [ ] Assignee must belong to the same workspace.
- [ ] Client cannot change `createdBy`, `workspaceId`, role, or version arbitrarily.
- [ ] NoSQL operator injection attempts fail validation.
- [ ] XSS payloads display inertly.
- [ ] CSRF and untrusted-origin requests fail when cookie auth is used.
- [ ] Rate limits trigger on repeated login attempts.
- [ ] Error responses/logging do not contain secrets or password hashes.
- [ ] Stale task update returns conflict without altering the newer task.

## Deployment checklist

- Enforce HTTPS and secure cookie flags.
- Use unique production secrets and least-privilege database credentials.
- Restrict database network access and enable backups.
- Keep secrets out of Git and logs.
- Configure CORS, proxy trust, request limits, and allowed hosts deliberately.
- Monitor authentication failures and server errors without storing sensitive content.
