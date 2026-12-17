# TaskFlow Authentication Design

## Scope

Implement registration, login, logout, access-token refresh, profile maintenance, password recovery, CSRF protection, and workspace-scoped role checks. Workspace roles remain admin-managed; users can change only their own profile and credentials.

## Architecture

```mermaid
flowchart TD
    UI[React: register, login, protected routes]
    UI <-->|HTTPS, HttpOnly cookies, CSRF header| API[Express authentication API]
    API --> VALID[Input validation and rate limits]
    VALID --> AUTH[Authentication and RBAC middleware]
    AUTH --> PASS[Argon2id password service]
    AUTH --> TOKEN[JWT access / refresh-session service]
    PASS --> DB[(MongoDB)]
    TOKEN --> DB
    DB --> USERS[Users]
    DB --> SESSIONS[Sessions]
    DB --> MEMBERSHIPS[Workspace memberships]
    DB --> AUDIT[Authentication audit events]
```

## Security decisions

- Hash passwords with Argon2id. Never store or log plaintext passwords.
- Argon2 generates and stores a unique salt as part of its encoded hash; do not make a separate global salt.
- Use a short-lived signed JWT access token in an `HttpOnly` cookie.
- Use a random opaque refresh token in a separate `HttpOnly` cookie. Store only its SHA-256 hash in MongoDB; rotate it on every refresh and revoke the session at logout.
- Use `Secure` cookies in production, `SameSite=Lax` or stricter, narrow paths where practical, and exact-origin checks.
- Protect cookie-authenticated state-changing requests with a signed double-submit CSRF token sent in a request header.
- Use workspace-scoped memberships for RBAC; never trust a role from the request body or client UI.
- Super Admins may review and decide any pending leave request in their workspace as an audited override, but cannot approve or reject their own leave.
- Only the initial account bootstraps the first workspace and `super_admin` membership. Later registrations have no workspace membership until an authorized workspace super-admin adds them and chooses their role.
- Return safe user fields only. Apply login/register/refresh rate limits and generic login failure responses.
- Require the current password for profile and signed-in password changes. Password reset uses a random, single-use, hashed token that expires after 30 minutes; reset revokes all active sessions.
- Send reset links through configured SMTP (`SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, optional paired `SMTP_USER`/`SMTP_PASS`, and `SMTP_FROM`). Do not log reset links, tokens, or passwords.
- Store no API keys or other resource credentials in TaskFlow.

## Data

### User

`name`, normalized unique `email`, `passwordHash`, timestamps, `disabledAt` (optional).

### Session

`userId`, current `refreshTokenHash`, `expiresAt`, `revokedAt`, `createdAt`, `lastUsedAt`. Add a TTL index on `expiresAt` for cleanup, but always check expiry in application logic because TTL deletion is asynchronous.

### Password reset token

`userId` (unique), SHA-256 `tokenHash` (unique, never returned), and `expiresAt`. The raw random token is delivered only in an email link; the token is single-use, expires after 30 minutes, and is deleted on successful reset.

### Membership

`workspaceId`, `userId`, workspace-scoped role. Unique index on `{workspaceId, userId}`. Initial roles: `super_admin`, `employee`, `manager`, `it_admin`, `finance`; grant the least privilege required.

### Audit event

Record successful registration/login/logout and role changes with actor, action, workspace where relevant, and timestamp. Never record passwords, tokens, or secrets.

## API

All routes are under `/api`.

| Method and route | Behavior |
| --- | --- |
| `GET /auth/csrf` | Set/return CSRF token for the browser |
| `POST /auth/register` | Validate input, Argon2id-hash password, create user, issue access/refresh cookies |
| `POST /auth/login` | Verify password, create session, issue cookies |
| `POST /auth/refresh` | Validate and rotate refresh token; issue a fresh access token |
| `POST /auth/logout` | Revoke refresh session and clear auth cookies |
| `GET /auth/me` | Return the authenticated user's safe profile |
| `PATCH /auth/me` | Update the caller's name/email after verifying current password |
| `POST /auth/change-password` | Change password after verifying current password; revoke other sessions |
| `POST /auth/forgot-password` | Send a time-limited reset link when the email belongs to an active account; use a generic response |
| `POST /auth/reset-password` | Consume a valid reset token, update password, and revoke all sessions |
| `GET /workspaces` | List workspaces the caller belongs to |
| `GET /workspaces/:workspaceId/members` | List members if the caller has access |
| `POST /workspaces/:workspaceId/members` | Add an existing user with a permitted role; super-admin only |

## Request flow

1. React requests a CSRF token and keeps it in memory.
2. React submits credentials over HTTPS; browser stores HttpOnly cookies.
3. Express validates request fields and rate limits auth attempts.
4. Login compares the password with the Argon2id hash.
5. Express creates/rotates a session and signs a short-lived access JWT.
6. Protected requests verify the JWT, then check workspace membership/role before accessing data.
7. Refresh rotates the opaque refresh token; logout revokes the session and clears cookies.

## Authorization

Authentication establishes the user identity. Authorization is checked separately for every protected resource. Workspace membership—not a global client-supplied role—determines access. Enforce least privilege and prevent users from approving their own resource request unless a future explicit policy allows it.

## Notes and limitations

- Registration/workspace creation should be transactional if they create multiple MongoDB documents together.
- Refresh-token rotation and revocation must be tested for concurrent refresh requests and token reuse.
- The database must support transactions for atomic multi-document operations; MongoDB standalone mode does not.
- Forgot-password requests require SMTP configuration. Keep the same public response for known and unknown emails, rate-limit requests, and never store raw reset tokens.
- The full approval workflow and fine-grained resource permissions are later phases; this design establishes the identity/session foundation first.
