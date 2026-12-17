# TaskFlow Phase 8 — Reports & Analytics

## Summary

The existing `/performance` view is presented as Reports & Analytics and uses existing performance and project-task APIs. The reporting UI displays supported metrics only and explicitly identifies gaps in available data.

## Implemented

- Updated the page heading and description to Reports & Analytics.
- Added date-range and authorized member-scope filters to the existing performance indicators request.
- Added summary cards for open, overdue, due-soon, completed, on-time, and handover counts.
- Added CSS bar charts for current open workload and completed tasks, with alphabetical member ordering and non-ranking language.
- Added member-level task, on-time, reassignment, and handover context.
- Added project progress cards for up to four projects in the current visible project list. Progress is calculated only when the project task response is complete and within the existing 100-task request limit.
- Kept the existing feedback creation, response, and history workflows.
- Excluded private leave details from the report display.
- Hid the sidebar's visible scrollbars while preserving vertical scrolling and truncating overflowing navigation labels.

## Data limitations

The current APIs do not provide reliable effort-hour utilization, currency-normalized resource expenditure, approval-turnaround aggregates, or a priority distribution for this report. Workspace-wide and manager performance responses are limited to 100 member records. Task complexity and external blockers are not represented. Completed tasks without completion timestamps are excluded from period completion metrics.

## Files changed for Phase 8

- `client/src/components/PerformanceIndicatorsSection.jsx`
- `client/src/pages/DashboardPage.jsx`
- `client/src/App.css`

The Phase 1 shell note was also corrected to reflect that inventory and procurement now have a dedicated page.

## Verification

- `npm run lint` from `client`: passed.
- `npm run build` from `client`: compiled successfully with three Webpack performance warnings; the main asset was 695 KiB.
- `git diff --check`: passed.

No backend files or dependencies were changed for Phase 8. No browser or live API validation was run.
