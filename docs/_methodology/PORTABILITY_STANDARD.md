# Portability Standard

`docs/_methodology` is a reusable methodology package. It must be safe to copy into any software project without carrying source-project data.

## Allowed Content

- Portable methodology and standards
- Reusable LLM prompts
- Markdown templates
- Generic examples that are clearly placeholders
- `VERSION` and `CHANGELOG.md` for the package itself
- Schema definitions, if added later

## Prohibited Content

- Project-specific backlog items, requirements, decisions, release notes, or test results
- Secrets, credentials, tokens, API keys, or environment values
- Machine-local paths or app configuration
- Runtime state
- Repository-specific architecture, deployment, or domain decisions
- Names of specific projects, people, or organizations
- Nested repositories or tool state (for example a `.git` folder, tool command folders, or app config)

## Project Data

Project-specific working data belongs outside `docs/_methodology`, normally under:

```text
docs/project/
  CURRENT_STATE.md
  BACKLOG.md            generated index
  TEST_COMMANDS.md
  REQUIREMENTS.md
  TEST_LOG.md
  DECISION_LOG.md
  .pm-meta.json
  backlog/
    active/
    completed/
    archived/
    releases/           dispatch work packages
  releases/             version release files
```

## Source Of Truth

- Release notes live in `CHANGELOG.md` at the repository root (Keep a Changelog format). There is no separate release-notes file.

- Individual backlog item files are the source of truth for backlog content.
- `docs/project/BACKLOG.md` is a generated index.
- Individual release files are the source of truth for release planning.
- Project test commands live in `docs/project/TEST_COMMANDS.md`.

## Copy Rule

- The master copy is the only place the methodology is edited. A project's `docs/_methodology` is replaced on every sync; never edit it in place.
- A sync copies files only. Do not clone a repository into `docs/_methodology` or copy tool state into it.
- Before copying or publishing this package, scan it and remove project-specific references. Do not copy local app state as methodology.
- After a sync, the project's `VERSION` must match the master copy.

## Encoding

All files are UTF-8 text with LF line endings. Repair mojibake before publishing: a run of two or three Latin characters starting with a-circumflex, A-tilde, or A-circumflex where one symbol belongs (for example in place of `—`, `–`, `'`, `"`, `÷`, or `×`). Mojibake appears when a UTF-8 file is read as a legacy single-byte encoding and saved again; edit these files only with UTF-8-aware tools.
