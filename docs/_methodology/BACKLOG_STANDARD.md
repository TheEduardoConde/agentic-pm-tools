# Backlog Standard

Backlog items are individual markdown files under `docs/project/backlog/`. Individual item files are the source of truth. `docs/project/BACKLOG.md` is a generated index; never edit it by hand.

## LLM Intake

When backlog intake happens through an LLM, the LLM acts as a business analyst before creating or changing cards.

Clarify when the request is incomplete, vague, conflicting, risky, or multi-part:

- Business goal
- Stakeholder or user
- Current problem or need
- Expected outcome
- Constraints and non-goals
- Priority or urgency
- Acceptance criteria
- Dependencies, blockers, and impacted systems
- Success evidence or validation method

If the request is broad or multi-part, propose a split and wait for approval before writing cards. If the request is clear and low risk, create the smallest useful card and record assumptions.

## Folder Structure

```text
docs/project/backlog/
  active/       Inbox, Ready, In Progress, Review
  completed/    Done
  archived/     Explicitly archived
  releases/     Dispatch work packages (see RELEASE_STANDARD.md)
```

Status determines folder location. The `status` field is authoritative; the folder is derived from it on every write.

## Status

| Status | Meaning |
|--------|---------|
| Inbox | Captured, not yet groomed |
| Ready | Groomed, meets the Definition Of Ready, next up |
| In Progress | Being implemented, alone or as part of a dispatched work package |
| Review | Delivered by the implementer; validation, human testing, or owner review is pending or recorded |
| Done | Accepted by the owner and any approved release or version-control action is complete |

Conditions that are not statuses are recorded as tags:

- `blocked`: the item cannot proceed. Keep its status, add the tag, and list blockers in `blocked_by`.
- `deferred`: the item is intentionally postponed. It stays in `Inbox` with the tag and a reason in Notes.

`Archived` is used only for items explicitly withdrawn; archived files move to `archived/`.

### Legacy Status Mapping

Older cards may carry earlier status values. Read them as follows and rewrite them on the next edit:

| Legacy value | Current value |
|--------------|---------------|
| Backlog | Inbox |
| Needs Validation | Review |
| Ready to Release | Review (validation recorded) |
| Blocked | Inbox + tag `blocked` |
| Deferred | Inbox + tag `deferred` |
| Developed, Dispatched | Review or In Progress, whichever matches the item's evidence |

## Item Types And Prefixes

IDs use a global sequence from `0000` to `9999`. The prefix describes work intent; the number sequence is global across prefixes.

| Type | Prefix |
|------|--------|
| Feature | FEAT |
| Bug | BUG |
| Enhancement | ENH |
| Refactor | REFA |
| Documentation | DOC |
| Spike | SPIKE |
| Security | SEC |
| Task | TASK |

Additional prefixes may be used when they describe intent better. Each maps to a type:

| Prefix | Type |
|--------|------|
| TEST (testing) | Task |
| API (API or integration), DATA, OPS, PERF, RISK, AI (agent behavior), REQ, PM, REL | Task |
| ARCH (architecture) | Refactor |
| UX, UI | Enhancement |

- Do not reuse numbers from deleted, archived, deferred, or completed items.
- IDs are immutable once created.

## Priority And Effort

Allowed priorities: `Critical`, `High`, `Medium`, `Low`, `Someday`.

Allowed effort: `XS`, `S`, `M`, `L`, `XL`, `Unknown`.

## Required Front Matter

```yaml
---
id: FEAT-0001
type: Feature
title: Short title
status: Inbox
priority: Medium
effort: Unknown
tags: []
blocked_by: []
created: YYYY-MM-DD
updated: YYYY-MM-DD
---
```

Optional front matter, used when the project tracks it:

```yaml
release: v0.1.0        # target version release, or Unassigned
developed: YYYY-MM-DD
tested: YYYY-MM-DD
deployed: YYYY-MM-DD
archived: YYYY-MM-DD
archive_reason:
```

Use `release`, not milestone. Release values use app version format such as `v0.1.0`, or `Unassigned`.

## Body Sections

```markdown
## Summary
(required: what this is and why it matters)

## Acceptance Criteria
(required: checklist the implementer uses to verify completion)

## Implementation Notes
(optional: technical context, constraints, approach hints)

## Testing Notes
(optional: required automated checks, manual checks, known validation limits)

## Changed Files
(filled by the implementer at delivery)

## Notes
(optional: links, decisions, scratch)
```

Detailed cards add User Story, Problem / Need, Expected Outcome, Functional Requirements, Edge Cases, and Human Testing Plan (see `templates/backlog-item-detailed.template.md`).

## Card Writing

Start from the need. A good card states what is wrong or valuable, what outcome should exist, and how success will be verified.

Use simple cards for bugs, docs, small changes, refactors, tests, and low-complexity work.

Use detailed cards for user-facing work, complex behavior, workflows, data changes, integrations, or work needing explicit functional requirements.

User stories are required for Feature and Enhancement work (including `UX` and `UI`); optional for `API`, `DATA`, `OPS`, and `AI`; usually unnecessary for Bug, Security, Documentation, Refactor, Spike, and testing work.

Functional requirements are required only when needed to make the work clear and testable. Write each as a direct statement ("The system must ..."). Add nonfunctional requirements when performance, security, accessibility, reliability, compatibility, or operational constraints matter. Describe behavior rather than prescribing an implementation, and do not bundle unrelated requirements into one line.

## Acceptance Criteria

Every backlog item must include acceptance criteria.

Write criteria as observable pass/fail statements. Avoid vague quality words without measurable meaning.

Preferred:

```text
- Given an unauthenticated user, when they request a protected route, then the system returns the configured unauthorized response.
```

Avoid:

```text
- Auth should work well.
```

## Definition Of Ready

A backlog item is Ready only when:

1. The problem or need is clear.
2. The expected outcome is clear.
3. Acceptance criteria are specific and testable.
4. Priority is assigned.
5. Effort is estimated, even if approximate.
6. Dependencies or blockers are noted, and none are unresolved.
7. The item is small enough to build, or explicitly approved as larger work.

Normal implementation should start from `Ready`. Starting from `Inbox` requires explicit requester approval.
