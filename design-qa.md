# Design QA — GraphFlow semantic Schedule

- Source visual truth: `/home/robson/Downloads/Imagem 1.png` and `/home/robson/Downloads/Imagem 2.png`
- Source pixels: 1674 × 939 for both sources
- Implementation target: authenticated `#/schedule?activity=2d-gameplay-poc`
- Browser: connected Chrome, 1674 × 939 CSS px, device scale factor 1
- Data source observed in both states: `project-api`
- States compared together: source and implementation for `DAY / TASKS`, then source and implementation for `WEEK / SUMMARY`

## Full-view comparison evidence

Final Chrome captures were compared with both supplied references in one combined visual input at the same viewport. The implementation preserves the reference hierarchy: application header, KPI strip, schedule title and controls, fixed health panel, temporal header, four discipline lanes, dependency layer, Taste and forecast markers, bottom controls, minimap, and legend.

The weekly bars intentionally occupy the dates derived from the live project tasks instead of copying the longer demonstration ranges in the reference. Copy, completion percentages, statuses, blockers, dependencies, and group names likewise reflect the active database state.

## Findings fixed during browser QA

- [P1] Schedule initially rendered fixture tasks independently of the active project.
  - Fix: added `ScheduleDataAdapter`; tasks, graph edges, status, progress, delivery groups and Taste now come from the active project/activity API. The JSON fixture is only optional metadata for missing dates and avatars.
- [P1] Read-only nodes captured the pointer and canceled native clicks.
  - Fix: pointer capture is now limited to active pan, drag, connection, or marquee gestures. Package selection and drill-down passed afterward.
- [P1] SVG dependency classes were unintentionally toggled when flags were absent.
  - Fix: all class toggles now receive explicit booleans.
- [P2] The first fit pass ran before final layout measurements.
  - Fix: fitting is deferred until the Schedule world has stable dimensions.
- [P2] SVG dependencies remained visible after disabling the control.
  - Fix: the dependency layer uses a real `hidden` attribute and an explicit display rule.
- [P2] Planned and forecast Taste markers overlapped when their dates were equal.
  - Fix: the forecast marker is omitted unless it is later than the planned date.

## Live-data evidence

- Pocket Heroes / 2D Gameplay POC: 12 live task nodes, 12 live task-to-Taste edges and four live delivery groups.
- Live values visibly differ from the fixture, including Controller Prototype and Scene Blocking as done and UI Feedback as in progress.
- Program: the Schedule showed only its live `dsfasd` task rather than the Pocket Heroes fixture tasks.
- The route preserves activity context as `#/schedule?activity=2d-gameplay-poc`.

## Primary interactions and responsive QA

- Passed: day/week scale, task/summary detail, package selection, task selection, semantic drill-down, status filtering, dependency toggle, critical-path toggle, zoom, background pan, Fit, and minimap navigation.
- Passed: drag a task to another day, preserve duration, save through the task API, reload from the database, and move a graph-only task through the graph-node persistence fallback. The displayed test dates were restored afterward.
- Passed: invalid predecessor/successor overlap rules and keyboard day movement through automated tests.
- Passed: `Assigned to` add/remove controls, Contributor labeling, success feedback, reload persistence through `task_assignees`, graph-only metadata fallback, and restoration of both browser test assignments.
- Passed: replacing a seeded Contributor with another seeded Contributor; assignment validation accepts existing contributors only inside the same project.
- Passed: task `Assigned to` editor in `#/activities/:activityId`, including multiple Contributors, reload persistence, shared project-scoped contributor list, and removal controls.
- Responsive Chrome pass at 1024 × 768: 12 tasks remained available, the health panel switched to an overlay, and `document.body.scrollWidth` stayed equal to the viewport width.
- Chrome development logs after the final interaction pass: empty.
- Full automated suite: 10 unit-test files and 16 database integration tests passed; whitespace validation passed.

## Remaining visual differences

No P0 or P1 issue remains. The implementation uses the existing GraphFlow product header and authenticated project selectors, so those controls differ from the illustrative header in the supplied mockups. Timeline lengths and edge geometry are data-driven and therefore differ where the database differs from the reference fixture.

final result: passed
