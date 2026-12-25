---
name: init-story
description: Collect context from the developer and create a story markdown file in .claude/stories/ for the current branch. Use when the user says "init story", "create story", "start story", or "new story". Expects the GitHub issue to already exist — use `/create-issue` first if it doesn't.
argument-hint: "[issue-number]"
allowed-tools: Bash, Read, Write, Agent
disable-model-invocation: true
---

# Init Story

Create a story file for the current branch by pulling context from GitHub, asking the developer one round of mostly-optional input, and investigating the codebase to fill in the rest. The file will be used by `/update-story` to track AC progress throughout development. At the end, it offers to start implementing; it never starts without a yes.

## Step 1 — Detect the issue number and ensure a branch exists

Check the current branch:

```bash
git rev-parse --abbrev-ref HEAD
```

**If on `main` or any branch without an `OPS-NNNN` pattern:**

If an issue number was passed (e.g. `/init-story 6712`), don't ask for it or for a branch name. After Step 2 fetches the title, name the branch `OPS-<NUMBER>/<3-5 kebab-case words from the title>` and create it from the latest main:

```bash
git fetch origin main && git checkout -b <BRANCH-NAME> origin/main && git branch --unset-upstream
```

Unsetting the upstream stops a later `git push` from targeting main. Name the branch in the Step 3 message so the developer can rename it.

Only if no issue number was passed, ask: "What is the GitHub issue number for this story?" Then name and create the branch the same way.

If the branch already exists remotely, check it out and pull instead. If the working tree has uncommitted changes, warn the developer before switching branches.

**If already on an `OPS-NNNN/description` branch:**

Extract the issue number from the branch name — the digits after `OPS-`. No need to ask.

**In either case, check for a stale main checkout.** A session in a worktree loads project skills from the main checkout, so if that checkout is behind origin/main, newer skills are missing. The main checkout is the first entry of `git worktree list --porcelain` (its `worktree`, `HEAD` and `branch` lines). Fetch first so the count is current:

```bash
git fetch origin main
git worktree list --porcelain
git rev-list --count <MAIN-CHECKOUT-HEAD>..origin/main
```

If the count is above zero, tell the developer: "Your main checkout is N commits behind origin/main, so this session's skills may be stale." Offer to fast-forward it with `git -C <path> pull --ff-only` only when its `branch` line is `refs/heads/main`, and run it only on their yes. If it's on another branch, just warn: a pull there would update that branch, not main. Don't block on this — continue either way.

## Step 2 — Pull context from GitHub

Fetch the issue to pre-populate the story — don't ask the developer to re-type what's already there:

```bash
gh issue view <NUMBER> --json title,body,labels -q '{title: .title, body: .body}'
```

If this command fails for any reason (not authenticated, issue not found, no network), tell the developer what failed and ask them to provide the issue title, acceptance criteria, and any relevant background manually before continuing.

Once you have the issue title, rename this Claude Code session with the `mcp__ccd_session_mgmt__set_session_title` tool (`session_id: "self"`) so it reflects the story instead of the literal command. Use the format `<issue-number> - <short description>`, where the description is a 2-4 word gist of the issue title (not "init story <number>"). For example, issue 6588 titled "Budget line can lose its grant number link after an edit-bundle save" becomes `6588 - Grant BLI bug`. If this rename call fails or is skipped, don't block on it — continue with the rest of this skill.

Extract from the issue body:
- **User story** (look for "As a..." or "User Story" section)
- **Acceptance criteria** (look for checkboxes `- [ ]`, numbered lists, or bullet points describing requirements)
- **Background / current state / desired state** if present

If AC items are present but not formatted as `- [ ]` checkboxes, convert them to that format — this is required for `/update-story` to track progress. If AC items are genuinely absent from the issue, that's a hard blocker, not something to infer — but don't interrupt the developer a second time for it. Fold it into the single ask in Step 3 instead (see below) so it's still one round-trip, not two.

If other sections are sparse or missing, note what's missing — the investigation in Step 4 will try to fill the gaps; anything it can't will surface in Step 5.

## Step 3 — One optional ask

The developer's attention is the scarce resource here — ask once, then go figure out the rest yourself. Send a single message:

- If AC items are missing from the issue (flagged in Step 2), make that part of the ask required, not optional: "I couldn't find acceptance criteria in the issue — what are they?" — then continue in the same message with the optional part below.
- If Step 1 named and created the branch, say: "I created branch `<BRANCH-NAME>` — tell me if you want a different name."
- Always include the optional, open-ended part: "Anything else you want to tell me up front — approach, key files, testing plan, constraints/gotchas? Optional, answer as much or as little as you like. I'll investigate the codebase and figure out the rest."

Whatever they volunteer (all of it, some of it, or nothing beyond required AC) becomes input to Step 4 alongside the issue content. Do not ask the four optional topics as separate questions, and do not re-ask about anything already covered by the issue (title, AC items if present, user story, background).

## Step 4 — Investigate and infer with parallel agents

Before composing the story file, spawn three agents in parallel to work out everything the developer didn't hand you, and to pressure-test anything they did. Pass each agent the issue content and whatever the developer volunteered in Step 3 as explicit input. Each agent's job is to reach a confident answer by reading the codebase — not to ask questions itself. "Significant" below means the agent could not reach a confident answer even after investigating, not merely that the developer left something unstated.

- **Agent 1 — Approach & key files**: If the developer gave an approach and/or file list, use Read and Grep to verify them against how those files and patterns actually work, and flag wrong assumptions or missing/adjacent files. If the developer didn't give one or both, investigate the issue and the codebase (similar existing features, naming conventions, directory layout) and infer them yourself — state the inferred approach and file list plainly, as a conclusion, not a question. Report a significant finding only if, after investigating, there are multiple equally-plausible approaches or file sets with no way to tell which is intended, or a developer-given file plainly doesn't exist.

- **Agent 2 — AC coverage check**: Use Read and Grep to inspect the (given or inferred) key files. For each AC item, is there a plausible implementation path given the (given or inferred) approach and files? Report a significant finding only for an AC item where investigation turns up no plausible implementation path at all, or the AC text itself is ambiguous about what's required (not just "needs more detail" if a reasonable reading exists).

- **Agent 3 — Testing strategy**: Read `docs/TESTING.md` first. If the developer gave a testing plan, validate it against the project's testing philosophy. If they didn't, infer one yourself from the AC items and from how similar existing code in this repo is tested:
  - Tests at the lowest appropriate level (unit → integration → component → E2E)
  - E2E only where integration/component tests can't cover it
  - Right frameworks (Vest for validation, Vitest+RTL for frontend unit, MSW for API mocking, Cypress CT for complex UI, Cypress E2E for critical full-stack journeys only)
  - No tests for trivial code, framework internals, or implementation details
  State the inferred testing strategy as a conclusion. Report a significant finding only for an AC item where no testing approach can be determined even by analogy to existing tests.

  Also draft the **verification plan**: how a human reviewer will see each AC is met, separate from the automated tests above (a demo never replaces a required test). For each AC, pick one:
  - **UI**: the page, the FakeAuth role, the steps, and what the screen should show afterward. Name a specific seeded record that reaches the starting state. Search `backend/data_tools/data/*.json5` for one (e.g. "agreement ID 9, contract in Planned status"), since previews, dev and local Docker all load that seed data.
  - **Test only**: the AC can't be seen in the UI (backend rule, migration, audit history, an API-only change). Name the test that will prove it.

  If no seeded record fits a UI AC, say what record is missing and propose adding it to the matching `json5` file. That's a real code change: note in the plan that E2E tests which count or list records may need updating. Don't propose creating records by hand on local Docker, because the preview environment wouldn't have them.

  A proposed record's IDs must not collide with IDs that unmerged PRs add to the same seed files. Before launching the agents, list open PRs that change seed data:

  ```bash
  gh pr list --state open --limit 100 --json number,title,files --jq '.[] | select(any(.files[]; .path | startswith("backend/data_tools/data/"))) | "\(.number)\t\(.title)"'
  ```

  For each one, list the IDs it adds:

  ```bash
  gh pr diff <PR> | awk '/^diff --git/{p = ($0 ~ /backend\/data_tools\/data\//); if (p) print} p && /^\+ *id: [0-9]+/{print}'
  ```

  Pass Agent 3 both outputs. It reads the surrounding diff to tell new records apart from nested references to existing ones (e.g. a team member's `id`), then picks IDs above every one in use on main and in those PRs. Name each such PR in the story's Constraints, and say the branch should rebase onto main once it merges. If `gh` fails, say in the plan that the IDs weren't checked against open PRs.

Synthesize the three reports into: (a) the approach, key files, testing strategy and verification plan to use — whatever the developer gave, corrected or filled in by the agents — and (b) a list of significant findings, if any.

## Step 5 — Ask about unclear items only, batched

If Step 4 produced zero significant findings, skip straight to Step 6 — no further questions.

If it produced any, ask about all of them in a **single** message (not one at a time): list each unclear item plainly and ask for a decision or clarification on it. Wait for one combined answer, then proceed to Step 6.

## Step 6 — Generate the story file

Compose the story file using the information gathered. Use this structure:

```markdown
---
issue: <NUMBER>
branch: <BRANCH-NAME>
---

# <ISSUE TITLE>

## Goal

<1-2 sentence summary of what this story accomplishes and why>

## Acceptance Criteria

<checkboxes in `- [ ]` format — copied from the GitHub issue or converted from developer input>

## Technical Details

### Approach

<The approach from Step 4's synthesis — developer-given and verified, or inferred>

### Key Files

<The key file list from Step 4's synthesis — as a bullet list>

### Testing Strategy

<The testing strategy from Step 4's synthesis>

### Constraints

<Developer-volunteered constraints from Step 3, or "None noted" if none given>

### Before coding

<Checks the plan depends on that the code can't answer: facts about real data or outside state, such as prod/staging data, open PRs touching the same files, or an unanswered UX question. One bullet each, with its result once known. "None" if none.>

## Verification Plan

<One row per AC, in AC order. `/finish-story` walks this table to capture proof for the PR.>

| AC | Proof | Role | Starting record | Steps → expected result |
|----|-------|------|-----------------|-------------------------|
| 1 | UI | Budget Team Member | agreement ID 9 | Open agreement → Edit → change X → Save → banner shows "…" |
| 2 | Test only | — | — | `test_name_here` in `path/to/test_file.py` |

**Seed data to add:** <records missing from `backend/data_tools/data/*.json5`, or "None — existing seed data covers every UI row">
```

Rules:
- Copy AC checkboxes verbatim from the GitHub issue — do not rephrase or reorder
- All boxes start unchecked `[ ]` regardless of issue state
- Keep the file short — only sections that help `/update-story` evaluate commits and `/finish-story` capture proof
- The Verification Plan's example rows above are placeholders: replace them, one row per AC

## Step 7 — Write the file

Name the file: `<issue-number>-<short-slug-from-title>.md` — e.g. `6032-story-tracking-automation.md`. Use lowercase, hyphens, max 5 words in the slug.

Write it immediately — don't ask the developer to confirm first. This file only tracks the story for `/update-story`; writing it doesn't start implementation and doesn't commit anything, so there's nothing to approve before writing it. Starting implementation is a separate question, asked in Step 8. Create `.claude/stories/` if it doesn't exist.

## Step 8 — Report back and invite corrections

Tell the developer, in one message:
- The file path written
- How many AC items were found
- Which parts (approach / key files / testing strategy / verification plan) were inferred versus developer-given — call out inferred parts explicitly, since this is the developer's one chance to catch anything the inference got wrong
- That this just created the tracking file — it does **not** start implementation; say so plainly to avoid the file being mistaken for a go-ahead
- That they can edit the file directly, or ask for changes, if anything's off
- Which ACs are proven through the UI versus by tests only, and any seed data the plan says to add
- The Before-coding checks, if any, with an offer to run the ones you can do read-only (e.g. SQL inside a `BEGIN READ ONLY … ROLLBACK` transaction, `gh pr list`). Record each result in the story file's `### Before coding` section.
- The roadmap, in one line: "Next: implement (I can start now) → `/update-story` as you go → `/finish-story` when code is done → push → `/create-pr`."

Once the Before-coding checks are done or declined, end with one explicit question: "Start implementing?" (Yes / Not yet).

- **Yes:** implement AC by AC, following the Approach and Testing Strategy (tests first where the plan names one). Commit locally after each AC or logical piece, per the root `CLAUDE.md` rules: one-line conventional commit, stage files by path, never push. Commit as you go because `/update-story` and `/finish-story` read only committed diffs. When the code is done, tell the developer to run `/finish-story`. Never push, open a PR or call `/create-pr` from this skill.
- **Not yet:** stop here.
