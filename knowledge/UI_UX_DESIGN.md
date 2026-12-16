# TaskFlow UI/UX Design

## Design intent

Create a calm, professional task workspace that makes the next action and task owner obvious. Use common SaaS interaction patterns as inspiration, not copied branding or exact layouts. Prioritize responsive behavior, accessibility, concise feedback, and understandable conflict recovery.

## Experience principles

- Keep navigation shallow and labels explicit.
- Use status and priority color as secondary cues; never communicate meaning by color alone.
- Maintain consistent spacing, typography, and focus states.
- Support keyboard access and visible focus.
- Use loading skeletons only where they improve perceived continuity.
- Provide useful empty states with a next action.
- Explain errors in user language and preserve unsaved input where possible.
- Avoid unnecessary animation and dense dashboards.

## Information architecture

```mermaid
flowchart TD
    APP[TaskFlow]
    APP --> PUBLIC[Public]
    PUBLIC --> LANDING[Landing]
    PUBLIC --> AUTH[Register / Login]
    APP --> PRIVATE[Authenticated App]
    PRIVATE --> DASH[Dashboard]
    PRIVATE --> WORKSPACE[Workspace]
    WORKSPACE --> PROJECTS[Projects]
    PROJECTS --> DETAIL[Project details]
    DETAIL --> BOARD[Kanban board]
    DETAIL --> LIST[List view]
    DETAIL --> TASK[Task detail panel]
    TASK --> HISTORY[Activity timeline]
    PRIVATE --> NOTIFS[Notifications - later]
    PRIVATE --> PROFILE[Profile]
    PRIVATE --> TEAM[Team management]
    PRIVATE --> SETTINGS[Settings]
```

## Screen design

| Screen | Purpose and layout | Main interactions / responsive behavior | Loading, empty, and error states |
| --- | --- | --- | --- |
| Landing | Explain audience, problem, key differentiators, CTA | Register/login; single-column on mobile | Static content; accessible links |
| Registration | Create account with minimal fields | Inline validation; mobile full-width form | Submit progress; field errors; server error preserves input except password |
| Login | Authenticate returning user | Submit, reveal password, link register | Loading button; generic auth error |
| Dashboard | Summarize open/completed/overdue and recent work | Navigate to tasks/projects; cards stack on mobile | Skeleton counts; first-project CTA; retry on API failure |
| Workspace overview | Show workspace, projects, members | Switch project; owner actions; mobile menu | No-project CTA; loading cards; permission errors |
| Project details | Project summary and task counts | Edit project, switch board/list | Empty project CTA; retry/errors |
| Kanban board | Organize tasks by status | Create/open task; drag status only if keyboard-accessible and safely supported | Column skeleton; empty-column CTA; show failed move and revert visually |
| List view | Dense sortable/filterable task list | Search, filters, sort, pagination; horizontal overflow avoided on mobile | Empty filtered state with clear-filters action |
| Task detail panel | View/edit title, status, priority, assignee, due date | Save versioned edits; close with unsaved-change prompt | Preserve drafts; show field errors and conflict banner |
| Task creation modal | Create task with required title and optional fields | Submit/cancel; focus management; responsive bottom sheet on small screens | Submit state; inline validation; server error |
| Activity timeline | Explain recent task changes | Expand details; chronological sequence | Empty “No activity yet”; retry state |
| Notifications | Later: show relevant assignment/update events | Mark read/open related task | Deferred until notifications exist; do not display mock functionality |
| User profile | View/edit basic user information | Save profile fields | Loading form; empty optional fields; validation errors |
| Team management | Show members and roles | Owner adds/removes member if supported | Empty state; permission error; pending state |
| Settings | Account/workspace preferences | Save supported settings | Only render implemented settings; loading and save feedback |

## Conflict interaction

When a save returns `409 VERSION_CONFLICT`:

1. Keep the user's local draft intact.
2. Display: **“Someone updated this task while you were editing.”**
3. Offer **Review latest version** and **Copy my changes** (or equivalent).
4. Fetch latest authorized task data.
5. Show a field-level comparison where practical.
6. Let the user selectively reapply non-conflicting fields and submit against the new version.
7. Never silently overwrite or automatically replay the original full-task payload.

## Component architecture

```text
App
├── AuthProvider / WorkspaceProvider
├── AppRouter
│   ├── PublicLayout
│   │   ├── LandingPage
│   │   ├── LoginPage
│   │   └── RegisterPage
│   └── AuthenticatedLayout
│       ├── Sidebar / MobileNavigation
│       ├── DashboardPage
│       ├── WorkspacePage
│       ├── ProjectPage
│       │   ├── ProjectToolbar
│       │   ├── TaskFilters
│       │   ├── KanbanBoard / TaskList
│       │   └── TaskDetailPanel / TaskForm
│       ├── TeamPage
│       └── ProfilePage
└── Shared UI
    ├── Button / Input / Select / Dialog
    ├── EmptyState / ErrorState / LoadingState
    ├── Toast / ConfirmDialog
    └── ConflictResolutionDialog
```

Use shared UI primitives for consistency; keep task and project domain components close to their feature folders. Context is sufficient for authentication/workspace selection; use local component state or query caching for task data rather than turning Context into a server-state cache.

## Visual system

- Neutral background and surfaces; one restrained accent color.
- Establish hierarchy with typography, spacing, and layout before shadows.
- Use consistent design tokens for spacing, radius, border, typography, and status colors.
- Include contrast checks, semantic headings, labels, accessible names, and reduced-motion behavior.
- Do not copy competitor logos, colors as a brand system, or exact screen composition.

## UX validation

Run a short usability session with 3-5 representative users. Ask them to create and assign a task, change status, find overdue work, and recover from a simulated conflict. Record completion, errors, confusion, and feedback; revise before claiming the design is intuitive.
