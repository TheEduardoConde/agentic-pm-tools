# Release Standard

Releases group approved backlog items into a deployable or publishable change set.

This methodology uses two related records:

- **Version release**: a planned app version (`v0.1.0`) with goal, included items, testing checklist, and release notes. Lives under `docs/project/releases/`.
- **Dispatch work package**: a batch of items handed to an implementation agent in one session. Lives under `docs/project/backlog/releases/` as `REL-NNNN.md` with a generated `REL-NNNN-work-package.md`. A board or PM tool may create these.

A dispatch work package can deliver part or all of a version release.

## Release Files

Project-specific version release files live under:

```text
docs/project/releases/
```

Release IDs use app version format such as `v0.1.0`, `v0.2.0`, or `v1.0.0`.

## Required Contents

Release files should contain release-level information only:

- Release ID
- Title
- Status
- Created, developed, tested, and deployed dates
- Goal
- Included backlog item IDs
- Release status summary
- Development prompt when generated
- Human testing checklist when applicable
- Version-control prompt or recommendation when generated
- Release notes

Do not duplicate changed files in release files. Changed files belong in individual backlog item files.

## Front Matter

```yaml
---
id: v0.1.0
title: Release v0.1.0
status: Planning
created: YYYY-MM-DD
developed:
tested:
deployed:
---
```

## Status Values

Release file statuses (separate from backlog item statuses):

- Planning
- In Progress
- Needs Validation
- Ready to Release
- Released
- Blocked
- Cancelled

## Dispatch Flow

1. Select `Ready` items for the batch.
2. Create the dispatch record and generate the work package: each item's summary and acceptance criteria, in order.
3. Mark included items `In Progress`.
4. Hand the work package to the implementation agent (see `prompts/claude-code-release-developer.md`).
5. The agent sets each item to `Review` and reports how each acceptance criterion was verified.
6. After review, the owner marks items `Done` individually.

## Readiness

A release can move to `Ready to Release` only when every included backlog item is either:

- `Done`, or
- `Review` with automated validation passed and any required human, owner, security, policy, or release evidence review recorded in the item.

A release can move to `Released` only after the approved version-control, deployment, publication, tag, or external release action is complete.

## Approval Gates

Gate 1, Approve Release Readiness: confirms release work is functionally acceptable.

Gate 2, Approve Version-Control or Deployment Action: confirms the exact Git, release, tag, deploy, or publish action to execute.

Agents may prepare release and version-control actions, but must not execute commit, push, PR, merge, deploy, release, tag, rebase, or force-push actions without approval from the project owner or authorized reviewer. Approval may be explicit for the action, or standing: the owner may grant standing approval for named actions in the workspace rules. Anything not covered by standing approval needs explicit approval.
