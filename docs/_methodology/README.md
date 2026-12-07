# Project Methodology

`docs/_methodology` contains reusable, project-neutral methodology for software projects that use human direction and LLM-assisted delivery: human developers, a project owner, and AI coding agents working from the same backlog.

This folder is read-only process guidance. Do not place project backlog, requirements, decisions, logs, release notes, test results, secrets, local paths, or runtime app state here.

## Required Startup Read

Every LLM session must read:

```text
docs/_methodology/STARTUP.md
```

`STARTUP.md` tells the LLM which task-specific standard to load next.

## Standards

- `PORTABILITY_STANDARD.md`: folder boundaries, copy rules, and encoding
- `BACKLOG_STANDARD.md`: intake, backlog item format, statuses, requirements, readiness, and card writing
- `DELIVERY_STANDARD.md`: implementation, testing, completion reporting, security checks, and version-control approval
- `RELEASE_STANDARD.md`: release planning, dispatch work packages, readiness, and approval gates

## Reusable Assets

- `prompts/`: role prompts for focused LLM work (card writing, development, QA, test planning, security, release planning, version control, documentation review)
- `templates/`: markdown templates for backlog items, releases, reports, prompts, and test command files

## Project Data Location

Project-specific working data belongs outside this folder, normally under:

```text
docs/project/
  CURRENT_STATE.md
  BACKLOG.md
  TEST_COMMANDS.md
  REQUIREMENTS.md
  TEST_LOG.md
  DECISION_LOG.md
  .pm-meta.json
  backlog/
  releases/
```

The full layout, including backlog subfolders, is in `PORTABILITY_STANDARD.md`.

## Distribution And Version

- This package is maintained in one master copy and synced into each project as `docs/_methodology`. Do not edit the synced copy inside a project; propose the change to the master copy so every project receives it.
- `VERSION` holds the package version (SemVer). Compare it with the master copy to detect drift.
- `CHANGELOG.md` records what changed between versions.
- Tool integrations (slash commands, board apps, deployment scripts) are not part of this package. They live with the tool or workspace that provides them and read this package as their reference.
