# Design QA — Task activity detail panel

This is the preserved QA record that previously occupied the project-root `design-qa.md` before the Schedule implementation created its own blocking-gate report.

- Source visual truth: `/home/robson/Downloads/ChatGPT Image 28 de ago. de 2026, 21_14_26.png`
- Source pixels: 1672 × 943
- Implementation target: task-selected state in the 2D Gameplay POC delivery breakdown
- Implementation screenshot: unavailable — no in-app or connected browser is available in this session
- Intended viewport: 1672 × 943 CSS px at device scale factor 1
- State: `Core Loop Spec` selected, task detail panel open

## Full-view comparison evidence

The source was opened at original resolution and inspected. It shows the existing Delivery Breakdown graph with `Core Loop Spec` selected and a 404 px task detail panel at the right. A browser-rendered implementation capture could not be produced, so a normalized side-by-side comparison is blocked.

## Focused region comparison evidence

The source panel was inspected at full resolution: task identity and status, assignment, green progress track, description, three-column metadata, three work-evidence rows, two comments with an input, one activity entry, and two sticky footer actions. No implementation crop is available for comparison.

## Findings

- [P1] Browser-rendered comparison unavailable
  - Location: task detail panel and selected task state.
  - Evidence: the source image is available, but `agent.browsers.list()` returned no connected browser and no implementation screenshot could be captured.
  - Impact: exact typography, panel density, scroll behavior, spacing, and interaction polish cannot be certified against the source.
  - Fix: connect an in-app or supported browser, open the activity detail, select `Core Loop Spec`, capture at 1672 × 943, and compare it with the source in one combined view.

## Required fidelity surfaces

- Fonts and typography: source inspected; browser comparison blocked.
- Spacing and layout rhythm: source panel measured conceptually against the existing 404 px panel; browser comparison blocked.
- Colors and visual tokens: implementation reuses the application's blue, green, orange, red, gray, border, and background tokens; browser comparison blocked.
- Image quality and asset fidelity: no new product imagery is required. Existing avatar treatment and icon registry are reused; browser comparison blocked.
- Copy and content: `Core Loop Spec` assignee, progress, description, priority, estimate, discipline, evidence, comments, and activity copy match the supplied reference.

## Primary interactions and console

- Data derivation for explicit and fallback task detail states is covered by automated tests.
- Comment creation, evidence upload, evidence opening, task editing, selection, responsive overflow, and browser console inspection require browser validation and remain blocked.

## Comparison history

- Initial implementation pass: source opened; task-detail state implemented in the existing side panel.
- Automated data and syntax validation passed.
- First browser capture attempt: blocked because no browser is connected; no visual fixes can be responsibly derived without rendered evidence.

## Implementation checklist

- [x] Open a task-specific detail panel from graph selection.
- [x] Show assignee, due date, progress, description, priority, estimate, and discipline.
- [x] Show task-specific evidence, comments, and activity history.
- [x] Support adding comments and uploading/opening evidence.
- [x] Preserve the existing activity-level panel for non-task selections and the home.
- [ ] Capture and compare the implementation in a connected browser.
- [ ] Verify primary interactions and console output in the browser.

final result: blocked

