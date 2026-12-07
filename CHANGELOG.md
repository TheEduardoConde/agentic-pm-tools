# Changelog

## [2.0.0] - 2026-12-07

### Added
- Validation safe fixes (ENH-0011): validation reports a card in the wrong folder for its status (including the
  legacy `deferred/` and `items/` folders) and a legacy `status:` value, each with a fix. `POST /api/backlog/fix`
  moves the file unchanged into its status folder, or rewrites only the `status:` line (plus `updated:`, and the
  `blocked`/`deferred` tag when missing), keeping line endings. A fix is refused with 409 when the card changed on
  disk since validation or the target file already exists. The board's validation badge now shows the number of
  findings and opens a findings dialog with the fix buttons. Validation reports duplicate ids again (they were
  hidden by the read that keeps the first copy of an id).

### Changed
- v2 simplification: three-view single-page app (board, releases, settings) on the simplified card schema, with
  release dispatch, status lanes, bulk delete and Mark as Done, Claude Code / Codex prompt buttons on a card, project
  edit and a native folder picker in Settings. The generated `BACKLOG.md` is gone: card files are the only source.
- Docs: `docs/_methodology` synced to portfolio methodology 1.3.0 (was 1.0.0); the copy now matches the
  master copy byte for byte, including its `CHANGELOG.md`.
- `/deploy-methodology` copies from `PM_METHODOLOGY_MASTER` (or this repo's `docs/_methodology`) instead of
  cloning the archived `pm_metholody` GitHub repo, mirrors removals, and no longer copies slash commands into targets.
- Fixed `app/migrate-cards.js` to follow BACKLOG_STANDARD 1.3.0: `Deferred` and `Blocked` become `Inbox` with the `deferred` / `blocked` tag (deferred cards move to `active/`); `Developed` becomes `Review`; `Dispatched` becomes `In Progress` (or `Review` when the card has a `developed` date); `TEST` prefix infers type `Task`; type is inferred from the id prefix when there is no `prefix` field.
- Unknown statuses are no longer silently demoted to `Inbox`: the card is left untouched, listed under NEEDS TRIAGE, and the run exits with code 2.
- Files in the card folders that are not cards (not markdown, no front matter, no `id`) are listed under NOT A CARD instead of being skipped quietly.
- A move never overwrites a file already at the destination (reported as CONFLICT).
- The migration no longer adds the non-standard fields `sprint`, `blocks` and `defer_reason`.
- Added `--project <docs/project path>` (repeatable) so one repo can be migrated without `pm-tools-config.json`.
- Added `app/test/migrateCards.test.js` (17 fixture-only tests); `npm test` now runs both suites.

### Fixed
- Saving a card from the edit form no longer deletes front matter and sections the form does not edit
  (BUG-0029): `release`, `developed`, Testing Notes, Changed Files and the rest stay as they were, in place, with
  the file's line endings; only the edited lines and sections change.
- Card statuses follow BACKLOG_STANDARD 1.3.0 (BUG-0028): legacy values map as the standard says (Developed →
  Review, Dispatched → In Progress or Review with a `developed:` date, Blocked/Deferred → Inbox with their tag);
  `Archived` stays Archived instead of reading as Done; any other status is no longer demoted to Inbox but shown
  as written, flagged by validation and never rewritten until a person picks a status. The edit form keeps an
  Archived or unknown status instead of falling back to Inbox on save.

## v0.1.0

Initial review export.

- Added reusable methodology docs.
- Added backlog, release, testing, security, Codex prompt, and completion-report templates.
- Added reusable agent prompts.
- Added standalone PM Tools app.
- Added fake example project.
- Added copy-ready methodology package for embedding in another repository.
