# TaskFlow Phase 1 UI Shell Implementation

## Summary

Phase 1 adds a reusable enterprise application shell to the existing React client. It preserves the current authentication provider, backend API contracts, and React Router paths.

## Application shell

- [AppLayout.jsx](../client/src/components/AppLayout.jsx) provides the protected shared layout and workspace context.
- The shell fetches `/workspaces` once and owns the selected workspace and membership role used by the navigation, topbar, and pages.
- [Sidebar.jsx](../client/src/components/Sidebar.jsx) provides grouped, role-aware navigation, active-route styling, inline SVG icons, desktop collapse, and a mobile drawer.
- [Topbar.jsx](../client/src/components/Topbar.jsx) provides the workspace switcher, a clearly nonfunctional global-search placeholder, an entry to the existing notifications view, and the account/sign-out menu.
- [PageHeader.jsx](../client/src/components/PageHeader.jsx) provides reusable breadcrumbs, title, description, eyebrow, and actions.

## Responsive sidebar sizing

The sidebar uses CSS variables in [App.css](../client/src/App.css) so its dimensions can be adjusted centrally:

| Viewport category | Expanded sidebar | Collapsed/drawer behavior |
| --- | ---: | --- |
| Wide desktop, above 1280px | 248px | 72px collapsed |
| Laptop, 1025–1280px | 232px | 72px collapsed |
| Tablet landscape, 851–1024px | 216px | 72px collapsed |
| Tablet portrait and mobile, up to 850px | `min(84vw, 292px)` | Off-canvas drawer with overlay |
| Small mobile, up to 520px | `min(88vw, 264px)` | Off-canvas drawer with overlay |

At mobile breakpoints the sidebar becomes a drawer rather than consuming content width. The topbar menu button opens and closes it.

## Integrated existing pages

- [App.jsx](../client/src/App.jsx) nests the existing protected routes under the shared shell without changing their paths.
- [DashboardPage.jsx](../client/src/pages/DashboardPage.jsx) consumes the shared workspace and membership role; task/project actions and project task shortcuts remain available.
- [ResourceRequestsPage.jsx](../client/src/pages/ResourceRequestsPage.jsx) consumes the shared workspace and role while retaining its request, approval, and notification workflows. Inventory and procurement now have a dedicated [InventoryPage.jsx](../client/src/pages/InventoryPage.jsx) route.
- [AccountPage.jsx](../client/src/pages/AccountPage.jsx) retains account/profile and password workflows; sign-out is available from the shared user menu.
- [index.css](../client/src/index.css) and [App.css](../client/src/App.css) define the design tokens, visible focus states, and responsive layout styles.

Separate navigation destinations were not added for departments/teams, approvals, or inventory because the existing application has no distinct routes for them. Existing related functionality remains on its current pages.

## Verification

- `npm run lint` from `client`: passed.
- `npm test` from `client`: command passed; Node discovered 0 tests.
- `npm run build` from `client`: compiled successfully. Webpack emitted three performance warnings related to the 526 KiB main asset/entrypoint and runtime chunk recommendation.
- `git diff --check`: passed.

No backend files, API contracts, authentication behavior, or dependencies were changed. No authenticated browser/device test was run.
