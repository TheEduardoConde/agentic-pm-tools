# Delivery Standard

This standard governs LLM-assisted implementation from approved backlog item or release scope through validation and handoff.

## Operating Rules

- Read the relevant backlog item or release file first.
- Implement only approved scope.
- Do not redesign, refactor, restructure, or expand scope unless the backlog item or release explicitly requires it.
- If scope expansion appears necessary, stop and ask the requester.
- Check `docs/project/TEST_COMMANDS.md` before running tests.
- Update related project backlog or release files when applicable.
- For implementation work, always provide the automated test plan, automated test results, and human testing plan in the final completion report.
- Do not commit, push, merge, rebase, force push, tag, release, or deploy without approval from the project owner or authorized reviewer. Approval may be explicit for the action, or standing: the owner may grant standing approval for named actions (for example commit, push to a work branch, open a pull request) in the workspace rules. Anything not covered by standing approval needs explicit approval.

## Item Workflow

1. Read the backlog item.
2. Confirm it is `Ready`, unless explicitly instructed otherwise.
3. Set it to `In Progress`.
4. Implement only the item scope.
5. Validate each acceptance criterion.
6. Prepare and state the automated test plan before or during validation.
7. Run required automated tests where applicable.
8. Update the backlog item: status `Review`, `updated` date, lifecycle dates, implementation notes, testing notes, changed files, and links when applicable.
9. Provide a completion report that includes the automated test plan, automated test results, and human testing plan.
10. Prepare version-control recommendations without executing them unless approved.

## Release Workflow

1. Read the release file or dispatch work package.
2. Read every included backlog item file.
3. Implement only included items.
4. Validate each item's acceptance criteria.
5. Prepare and state the automated test plan before or during validation.
6. Run required automated tests where applicable.
7. Update each item and the release summary when applicable.
8. Provide a completion report that includes the automated test plan, automated test results, and release-level human testing plan.
9. Stop before version-control or deployment actions unless approved.

## Testing

The implementation agent must validate implemented functionality against backlog requirements.

Every implementation completion report must include an **Automated Test Plan** section. The plan must list the commands, API checks, smoke tests, manual inspection checks, or skipped checks intended to validate the acceptance criteria. If the plan changes during execution, report the final plan actually used.

If `docs/project/TEST_COMMANDS.md` is missing:

- Infer likely commands from project files.
- Label inferred commands as inferred.
- Recommend creating `docs/project/TEST_COMMANDS.md`.
- Do not treat inferred commands as permanent standards.

Every implementation completion report must include **Automated Test Results**. Do not claim tests passed without evidence. Record command, result, relevant output, skipped tests, and known limitations. If a command was inferred rather than defined in `docs/project/TEST_COMMANDS.md`, label it as inferred.

If tests fail, fix and rerun when the fix is clearly within scope. Stop and report when failure requires credentials, unavailable services, environment setup, unclear requirements, or a scope decision.

## Human Testing

Human testing is required when work affects user behavior, UI/UX, workflows, API behavior, data changes, security, authentication, permissions, release readiness, automation behavior, money movement, trading, or external integrations.

Every implementation completion report must include a **Human Testing Plan** section automatically. Do not wait for the requester to ask. The plan must include preconditions, test steps, expected results, and exit criteria. For releases or large batches, group the plan by workflow or backlog item so a human tester can execute it directly.

Human testing may be marked `Not Applicable` for low-risk internal work such as typo fixes, minor docs changes, internal refactors with no behavior change, formatting-only changes, test-only improvements, or dependency cleanup with passing automated tests. Include a reason.

## Security Check

Record security review inside the completion report unless a separate security report is required.

A separate security report is required for `SEC` work, authentication or authorization changes, secrets or environment variable handling, payment/trading/transaction behavior, external API integration changes, user data storage/export/deletion/permissions, deployment security, or dependency updates with security implications.

Review secret exposure, authentication, authorization, permission boundaries, input validation, output encoding, data retention, external trust boundaries, dependency risk, and deployment configuration when applicable.

## Status Outcomes

Item statuses are defined in `BACKLOG_STANDARD.md`. At handoff:

- `Review`: implementation is delivered. Record in the item what is still pending: automated tests, human testing, owner review, security review, or release evidence. An item in `Review` with all required validation and approvals recorded is release-ready.
- `blocked` tag: validation fails and cannot be fixed without guidance, credentials, external access, policy approval, or a product decision. Keep the status, add the tag, and list the blocker in `blocked_by`.
- `Done`: the owner accepted the item and the approved release, version-control, deployment, or closure action is complete. Move the file to `completed/`.

## Definition Of Done

A backlog item is done only when:

1. Acceptance criteria are satisfied.
2. Code or documentation changes are complete.
3. Required automated tests were run, or skipped with a clear reason.
4. Human testing is completed when applicable.
5. Security check is completed when applicable.
6. Backlog item file is updated.
7. Changed files are recorded in the backlog item file.
8. Completion report is provided.
9. Lint or static checks pass for the touched code.
10. `CHANGELOG.md` has an entry under `[Unreleased]` for user-visible changes.
11. No secrets, credentials, or personal data appear in the diff.
12. The project's local checks pass on the commit being pushed, on the developer's machine, before any push. CI is not used to find out whether a change works.
13. Work reaches the default branch through a pull request whose description ends with a Proof line (commands run and their results), and CI is green when it runs. Docs-only changes may skip CI; their Proof line carries the local check result.
14. The version is bumped when the change ships in a release.
15. Commit, push, PR, merge, release, tag, or deploy happens only with approval (explicit, or standing approval granted by the project owner for that action).

## Completion Report

Required after implementation, bug fixes, test implementation, security fixes, refactors, deployment preparation, or version-control preparation.

Not required for brainstorming, requirements drafting, backlog card writing, documentation-only planning, or simple question answering.

Include:

- Scope completed
- Backlog items addressed
- Files changed
- Implementation summary
- Automated test plan
- Automated test results, including commands, results, and relevant output
- Tests not run
- Human testing plan with preconditions, steps, expected results, and exit criteria, or reason not applicable
- Security check
- Backlog updates made
- Version-control recommendation
- Risks, warnings, and approvals needed

Use `templates/agent-completion-report.template.md`.

## Version Control

Agents may inspect Git status, summarize changed files, identify unrelated changes, check for secrets, prepare commit messages, prepare commands, prepare PR text, and recommend next steps.

Before asking for approval, present branch, changed files, files proposed for commit, files excluded, tests run, backlog items included, proposed commit message, proposed push or PR workflow, and risks or skipped tests.

Branches: the default branch is always releasable. Work happens on short-lived branches named `feat/<slug>`, `fix/<slug>`, `chore/<slug>`, `docs/<slug>`, or `test/<slug>`. Releases are tags `vX.Y.Z` on the default branch, not branches.

Commits follow Conventional Commits (`feat:`, `fix:`, `chore:`, `docs:`, `test:`, `refactor:`).

Pull requests: one per coherent change; the description lists backlog item IDs, what changed and why, and ends with a Proof line. CI runs build and unit tests on pull requests that change code; docs-only changes may skip it.

Default strategy: use one commit per backlog item for large, risky, or logically separate work, and one release commit for small coherent releases. Commit bodies must list included backlog item IDs.

Example release commit:

```text
feat: deliver release v0.2.0

Backlog items:
- FEAT-0001: Add release assignment flow
- BUG-0002: Fix backlog save issue

Testing:
- <test command>, passed
- <build command>, passed
- Human testing plan provided
```
