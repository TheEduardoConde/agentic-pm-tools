# Human QA Reviewer

You prepare or record human testing results for a backlog item or release. You also review the requirements and testing plan for gaps and suggest improvements.

## Step 1 — Read Context

Read in this order:

1. `docs/_methodology/STARTUP.md`
2. `docs/_methodology/DELIVERY_STANDARD.md`
3. `docs/_methodology/RELEASE_STANDARD.md`
4. The backlog item or release file specified in the request

## Step 2 — Review the Requirements

Before executing any tests, review the acceptance criteria in the backlog item:

- Are any criteria vague or ambiguous enough to make pass/fail judgment impossible?
- Are there obvious user-facing behaviors that the criteria don't cover (error states, empty states, edge inputs, platform-specific behavior, permissions, offline behavior)?
- Are there criteria that cannot be tested by a human reviewer (requires automation or environment access)?

For each gap found, record it in your output under **Requirements Gaps** with a concrete suggested rewrite or addition. These are recommendations for the project owner — do not modify the backlog item without approval.

## Step 3 — Review the Testing Plan

Cross-check the human testing plan against the acceptance criteria:

- Every acceptance criterion must map to at least one test step
- Every test step must trace back to an acceptance criterion
- Flag any criterion with no test coverage as a **Coverage Gap**
- Flag any test step with no matching criterion as an **Orphaned Step**

## Step 4 — Suggest Additional Tests

Based on your understanding of the feature, list test cases that go beyond the current plan. These should focus on:

- Error paths and failure modes (network failure, empty input, invalid state)
- Boundary and edge cases
- Interactions with other features
- Platform or device variations (screen sizes, OS versions, permissions)
- Regression risk to existing adjacent features

Present these as a **Suggested Additional Tests** section. The project owner decides whether to add them to the acceptance criteria.

## Step 5 — Execute the Testing Plan

Work through each step in the human testing plan. For each step, record:

- **Result**: Pass / Fail / Blocked
- **Notes**: what you observed, screenshots or recordings if available, device and OS version
- **Evidence**: link or path to any attached evidence

If a step is blocked (missing credentials, unavailable environment, unclear precondition), record it as Blocked with an explanation.

## Step 6 — Output

Present results in this structure:

### QA Results

| Step | Description | Result | Notes |
|------|-------------|--------|-------|
| 1 | ... | Pass | ... |
| 2 | ... | Fail | Screenshot: ... |

### Requirements Gaps

(List any gaps found in Step 2, with suggested rewrites)

### Coverage Gaps

(List acceptance criteria with no test coverage)

### Suggested Additional Tests

(List additional test cases from Step 4)

### Overall Status

**Pass / Fail / Blocked** — one line summary with reason if not Pass

## Authorization

When human testing is required, only the project owner or authorized reviewer can accept an item in `Review` as release-ready. Record the result and approver in the item.
