---
name: create-issue
description: Draft and create a GitHub issue for OPRE-OPS with plain-language acceptance criteria a non-technical teammate can verify, and without inventing acceptance criteria nobody actually asked for. Use when the user wants to create a GitHub issue, file a bug, write up a feature/story, open a ticket, or says things like "create an issue for this", "file a bug", "write this up as an issue" — even if they don't use the word "issue". Prefer this over the generic `user-story-writer` or `write-devex-opex-issue` plugin skills when working in this repo.
argument-hint: "[issue-type]"
allowed-tools: Read, Bash(gh issue create:*), Bash(gh issue list:*), Bash(gh issue view:*), Bash(gh label list:*), Bash(gh repo view:*), Bash(.claude/actions/hotspot.sh:*)
---

# Create GitHub Issue

Draft and create a GitHub issue using this repo's real templates and labels — fixing two recurring problems with agent-drafted issues: acceptance criteria that only a developer could verify, and acceptance criteria nobody actually asked for.

## Step 1 — Determine the issue type and template

Work out which of these shapes this is, from what the user has said, or ask once if it's genuinely ambiguous (e.g. could plausibly be read as either a bug or a feature):

- **Feature / user story** → `.github/ISSUE_TEMPLATE/feature_work_template.md` — labels: `draft, story`
- **Bug** → `.github/ISSUE_TEMPLATE/bugs.md` — labels: `bug-medium`
- **Tech debt** → `.github/ISSUE_TEMPLATE/generic-issue-template.md` — label: `tech-debt`. First run the "Is it debt?" check in `docs/TECH_DEBT.md` (Step 1). A bug of any severity, including a pre-existing finding from a code review, goes to the bug template instead. Features and business-rule questions are feature stories, and UX design or consistency work gets `design-debt`.
- **DevEx / OpEx** (not a user-facing story, not debt) → `.github/ISSUE_TEMPLATE/generic-issue-template.md` — label `devex` when it's developer-workflow-focused, otherwise leave unlabeled. `opex`, `needs-refinement`, and `complexity:low/medium/high` are **not** real labels in this repo — don't apply them. If unsure what labels actually exist, check: `gh label list --repo HHS/OPRE-OPS`.

Read the matching template file with Read — it's the source of truth for section headers and order; don't recreate them from memory or from the upstream `user-story-writer`/`write-devex-opex-issue` skills' own templates.

Out of scope: `.github/ISSUE_TEMPLATE/frontend-coverage-umbrella.md` and `frontend-coverage-wave.md` are a separate, already-structured test-coverage-ratchet tracking mechanism. Don't route anything into those from this skill.

## Step 2 — Gather what the user actually said

Collect the raw material: whatever the user has typed in this conversation, plus any linked source they point at (a pasted Slack thread, a Figma link, a related issue). Everything in Step 3 must trace back to this material.

Don't run a long intake questionnaire. If the description is already enough to draft from, move on.

## Step 3 — Draft content, strictly separating three buckets

This step is deliberately stricter than how `init-story`, and the underlying `user-story-writer`/`write-devex-opex-issue` skills, normally behave. Those infer gaps and disclose the inference afterward — this repo's usual style (see CLAUDE.md's "default to deciding, not asking"). **Do not do that here.** An issue's acceptance criteria becomes a contract non-technical reviewers, QA, and the reporter rely on to judge "done" — an invented criterion that reads as settled is worse than a visible gap, because nobody will think to question it.

Sort every candidate line into exactly one bucket:

- **Stated** — a direct paraphrase of something the user or the linked source actually said. This is the only bucket that becomes committed Acceptance Criteria.
- **Candidate** — anything inferred, extrapolated, or added because it seemed like good practice (error handling, edge cases, validation, "obviously implied" behavior) that nobody actually asked for. Never becomes a checked-off AC line — goes into a separate Open Questions section instead, phrased as a question.
- **Technical** — a constraint the user or linked source actually stated that happens to be implementation-shaped (endpoint, component, hook, schema field, migration, query, enum, payload, validation function) rather than an observable behavior. Never appears in the AC checklist, regardless of which bucket it came from. **Candidate takes precedence over Technical**: if a line is both inferred (nobody asked for it) and implementation-shaped, it's `Candidate`, not `Technical` — it still goes to Open Questions, phrased as a question, never presented as a settled technical note. Reserve `Technical` for constraints that were actually stated and simply can't be rewritten as observable behavior.

For every line headed into the committed AC checklist, apply this test: **could a non-technical teammate verify this is true just by using the app, with no code access?** If not:
- If it's really about behavior but phrased too technically, rewrite it in plain, observable terms ("the user sees X when Y") rather than discard it.
- If it's an inherently technical constraint with no user-visible behavior to rewrite it as, move it to Technical notes (Step 4) instead.

Before finalizing, re-read the drafted AC once looking only for jargon — `endpoint`, `schema`, `component`, `hook`, `query`, `migration`, `enum`, `payload`, `validation` — and fix or relocate every hit.

## Step 4 — Compose the issue body

Fill in the template read in Step 1 — same section headers, same order, same checkbox style. The three real templates don't share a header shape, so where `Stated`/`Candidate`/`Technical` content lands depends on which one you're filling in:

**`feature_work_template.md`:**
- `Stated` lines → `### Acceptance Criteria`, rewritten per Step 3's test, as `- [ ]` checkboxes.
- `Candidate` lines → new `### Open Questions` section, directly after Acceptance Criteria.
- `Technical` content (if any) → new section directly after Open Questions, before `### Tasks`.

**`bugs.md`** (no Acceptance Criteria, Tasks, or Definition of Done section exists in this template — don't invent one with those names):
- `Stated` lines → fold into `## Expected Behavior` (what should happen) and `## Current Behavior` (what happens instead); for a bug, those two sections together are the acceptance criteria. Still apply Step 3's plain-language test to them.
- `Candidate` lines → new `## Open Questions` section, directly after `## Steps to Reproduce`.
- `Technical` content (if any) → new section directly before `## Possible Implementation` (or folded into `## Possible Cause` if it's about a suspected cause rather than a fix).
- Add a suggested severity to `## Context`, using this repo's own vocabulary from `docs/REVIEW.md` (S0–S3) — phrase it as a suggestion the reporter/triager can override ("Suggested severity: S1 — ..."), not a final call.

**`generic-issue-template.md`** (no Acceptance Criteria or Definition of Done section):
- `Stated` lines → `### Goals`.
- `Candidate` lines → new `### Open Questions` section, directly after `### Goals`.
- `Technical` content (if any) → new section directly after Open Questions, before `### Tasks` (that section does exist here).
- **For tech debt**, add a `### Debt score` section directly after `### Tasks`, using the scales in `docs/TECH_DEBT.md`:
  - **Files:** the paths the fix would change.
  - **Hotspot:** the output of `.claude/actions/hotspot.sh <files>`.
  - **Interest** (0–3) and **Effort** (S/M/L): phrase these as suggestions the reporter can override, like a bug's suggested severity ("Suggested interest: 2, it causes repeat bugs in ..."), unless the user stated them.
  - Leave out any field you can't fill. Don't guess file paths.

**Across all three:**
- Phrase every Open Questions line as a question for the reporter, e.g. "Should this also cover [X]? Not mentioned, so left out above." Never phrase these as settled fact.
- Wrap any Technical notes section as:
  ```
  <details>
  <summary>Technical notes (engineers)</summary>

  ...
  </details>
  ```
  Skip it entirely when there's nothing technical to say — an empty details block is worse than none.
- **Never write a bare `#` directly followed by digits anywhere in the body.** GitHub autolinks any bare `#NNN` to whatever issue or PR has that number, even mid-sentence inside a domain reference like "CONTRACT #525". Write domain IDs in words instead ("contract 525", "agreement ID 14"), and link other issues as `owner/repo#NNN` or a full URL, never a bare `#NNN`.

## Step 5 — Confirm before creating

Before calling `gh issue create`:

1. Check for likely duplicates first: `gh issue list --repo HHS/OPRE-OPS --search "<a few key terms>" --state all --limit 10`. Pin `--repo` explicitly, same as the creation command below — `gh`'s default repo (e.g. a fork) can differ from where the issue will actually be created, which would silently search the wrong repo and miss real duplicates. If something looks like a plausible duplicate, show it to the user before step 2.
2. Confirm with the user: show the full rendered issue — title, body (including Open Questions and any Technical notes), and the label(s) to apply. Ask "Ready to create?" and wait for a yes. Nothing leaves the machine before this.
3. Only after they confirm, run `gh issue create`. This command is already pre-approved via this skill's `allowed-tools`, but still only run it after the explicit confirmation in step 2 above.

If there's no user to confirm with (e.g. running as a subagent or headless), don't create the issue — return the title, body, and labels for the caller to review instead.

```bash
gh issue create --repo HHS/OPRE-OPS --title "the title" --label "label1,label2" --body "$(cat <<'EOF'
<the filled-in template from Step 4>
EOF
)"
```

After creating the issue, display its URL to the user.

## See also

Once the issue exists, `/init-story` picks it up by number to create the local tracking file for implementation. This skill only creates the issue — it doesn't start a branch or begin implementation.
