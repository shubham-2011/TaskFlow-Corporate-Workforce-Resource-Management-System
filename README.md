# TaskFlow

TaskFlow is a MERN team task and resource-management application. Phase 1 includes secure sessions and workspace access, project/task workflows, optimistic concurrency, activity history, and a role-scoped dashboard.

## Requirements

- Node.js 22+
- Docker Desktop with Docker Compose

The API uses MongoDB transactions, so the database must run as a replica set. The included Compose setup configures this automatically for local development.

## Run

1. Copy `docker.env.example` to `.env`.
2. Set `JWT_SECRET` and `CSRF_SECRET` to different random values of at least 32 characters.
3. From the project root, start the API and MongoDB:

   ```powershell
   docker compose up --build -d
   ```

4. In another terminal, start the React client:

   ```powershell
   cd client
   npm install
   npm run dev
   ```

Open `http://127.0.0.1:5173`. The client proxies `/api` requests to the container on port 4000 and uses `/api/v1`. The first account in an empty database bootstraps one workspace and its `super_admin`. Later registrations receive no workspace or role until a workspace `super_admin` adds them and selects a membership role.

Projects and tasks are workspace-scoped. Managers can create and manage projects, while employees see projects they belong to. Task status and detail updates require the resource ETag in `If-Match`; stale edits return `409` and should be reviewed before retrying. Activity is written by the server alongside successful task changes.

The MongoDB port is exposed only on localhost and has no authentication; this setup is for local development, not production. Keep `.env` private and never commit it. `docker compose down` stops the services while retaining data; `docker compose down -v` also deletes the MongoDB data.

API validation failures and server errors are written as JSON lines to `server/logs/api.log`. Logs include request IDs and validation field names, but never request bodies, cookies, or passwords.

## Authentication currently implemented

- Argon2id password hashing with a per-password random salt managed by Argon2.
- Short-lived JWT access cookie and rotating opaque refresh cookie.
- Session revocation on logout and refresh-token reuse detection.
- Signed double-submit CSRF token and origin checking for unsafe requests.
- Workspace membership roles: `super_admin`, `owner`, `employee`, `manager`, `it_admin`, `procurement`, `finance`.
- First registered user receives a default workspace and `super_admin` membership.
- A workspace super admin can add an already-registered account as a member.

## Tests

```powershell
cd server
npm test
```

Server tests use an in-memory MongoDB replica set so transaction behavior can be exercised without a local database service.

## Scope note

Implemented: project/task APIs and UI, workspace-scoped list filters, version conflicts, task activity, basic database-backed dashboard counts, and the first leave request/manager review API slice.

Still planned: leave schedules/balances, employee availability and workload, task handover/reassignment, approval delegation, a shared multi-stage workflow engine, resource requests, hardware inventory and atomic allocation, notifications, licence/procurement/finance workflows, and advanced analytics/export. The leave impact API recommends review but never reassigns tasks automatically.
