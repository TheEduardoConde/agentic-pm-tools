# Methodology Changelog

Format: newest first. Versions follow SemVer: MAJOR for incompatible schema changes, MINOR for new or merged guidance, PATCH for wording fixes.

## 1.3.0 (2026-11-02)

- Definition of Done adds the project's local checks passing on the commit being pushed, before any push.
- Docs-only changes may skip CI; their Proof line carries the local check result.
- `RELEASE_STANDARD.md` and the developer, version-control and release-planner prompts and templates accept standing approval, matching `DELIVERY_STANDARD.md` and `STARTUP.md`.

## 1.2.0 (2026-10-28)

- Definition of Done adds lint, `CHANGELOG.md` entry, no secrets or personal data in the diff, pull request with Proof line and green CI, and version bump on release.
- Version Control adds branch naming, Conventional Commits, pull-request and CI rules.
- `CHANGELOG.md` is the single release-notes record; `RELEASE_NOTES.md` is no longer part of project data.
- Deferred items stay a tag (`deferred`), not a folder.

## 1.1.0 (2026-10-28): consolidation of drifted copies

Several synced copies had drifted into two lineages: a later simplified backlog schema with release dispatch, and an earlier, richer card-writing and testing guidance. This release merges both into one master.

### Backlog
- Kept the five-status lifecycle (Inbox, Ready, In Progress, Review, Done) and the ten-field front matter as the authoritative schema.
- Added a legacy status mapping (Backlog, Needs Validation, Ready to Release, Blocked, Deferred, and others) so older cards are read and migrated consistently.
- `blocked` and `deferred` are tags, not statuses.
- Restored the full business-analyst intake checklist, card-writing guidance (simple vs detailed cards, user-story rule), acceptance-criteria examples, and the seven-point Definition Of Ready.
- Restored the extended prefix list, each mapped to one of the eight types.
- Added optional front matter (`release`, lifecycle dates) and guidance on functional and nonfunctional requirements.
- Removed tool-specific UI steps from the dispatch description; dispatch is now described in `RELEASE_STANDARD.md` without depending on a particular tool.

### Delivery and release
- Item and release statuses in `DELIVERY_STANDARD.md`, `RELEASE_STANDARD.md`, and prompts now use the same lifecycle as the backlog standard.
- `RELEASE_STANDARD.md` distinguishes version releases (`docs/project/releases/`) from dispatch work packages (`docs/project/backlog/releases/`).
- Release readiness: every item is Done, or in Review with validation and approvals recorded.
- Added an example release commit message.

### Prompts and templates
- `human-qa-reviewer` and `test-plan-writer`: adopted the expanded step-by-step versions (requirements-gap review, coverage matrix, suggested additional tests, structured output).
- Claude Code developer prompts now require the same completion-report sections as the other developer prompts.
- Backlog item templates follow the current schema and restore Testing Notes, Changed Files, and (detailed) User Story, Problem / Need, Expected Outcome, Functional Requirements, Edge Cases, and Human Testing Plan.
- Release and prompt templates use agent-neutral wording; examples in templates are marked as placeholders.

### Approval
- Version-control and release actions accept standing approval: the project owner may pre-approve named actions in the workspace rules; everything else still needs explicit approval.

### Package
- `STARTUP.md` reads `docs/project/CURRENT_STATE.md` at session start and updates it at session end.
- `PORTABILITY_STANDARD.md` adds: no names of projects or people, no nested repositories or tool state inside the package, sync-only-from-master rule, and an encoding rule (UTF-8, LF, mojibake repair).
- `README.md` explains the master-copy distribution model, `VERSION`, and this changelog. Tool integrations (slash commands, board apps, deploy scripts) are documented as outside the package.
- All files normalized to UTF-8 with LF line endings.

## 1.0.0 (2026-05-22)

First versioned package: four standards (Portability, Backlog, Delivery, Release), startup guide, eleven role prompts, ten templates.
