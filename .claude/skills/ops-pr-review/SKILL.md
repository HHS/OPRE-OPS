---
name: ops-pr-review
description: Run the shared AI review of an OPRE-OPS pull request — Flexion's code-review-orchestrator, held to the team rubric in docs/REVIEW.md (S0–S3 severities, risk tiers, pre-existing findings, the verdict line). Use whenever someone asks to review an OPS PR or branch ("review PR 6436", "review my PR", "run the shared review", "is this ready for human review", "re-review after my changes"). Prefer this over calling code-review-orchestrator directly in this repo, so every review uses the same bar for "done".
argument-hint: "[pr-number | local]"
allowed-tools: Read, Grep, Glob, Bash, Agent, Skill
---

# Shared PR Review (OPRE-OPS)

This skill runs `flexion-engineer-base:code-review-orchestrator` and holds its output to [`docs/REVIEW.md`](../../../docs/REVIEW.md). The orchestrator decides **which reviewers run and how findings are verified**. REVIEW.md decides **what severity a finding has, what blocks, and when the review is done**. Where they disagree, REVIEW.md wins.

Don't restate REVIEW.md from memory: read it at the start of every run, because it changes through team PRs.

## 1. Set up

1. **Read `docs/REVIEW.md` in full.** Every reviewer and skeptic gets the whole file by path, not a summary or a hand-picked list of sections, so this skill keeps working when REVIEW.md changes.
2. **Find the PR.** PR number argument (blank if none was given): $ARGUMENTS. Use it if given; otherwise `gh pr view --json number`. With no PR, review `git diff origin/main...HEAD` and skip the steps that need one (Turn 0, posting).
   - **`local` argument:** review the local branch the same way as with no PR, even if `gh pr view` finds one. Use this to review unpushed commits; a PR review reads only what's pushed. Run a full review: skip the `gh pr` commands in item 3 below and section 3's mode lookup. In section 4:
     - Run `git fetch origin main` instead of section 3's `git fetch` line, which needs a PR.
     - Use `HEAD` for `<headRefOid>`, `origin/main` for `origin/<base>`, and `git diff origin/main...HEAD` for `gh pr diff`.
     - For `<n>`, use `local-` plus this checkout's folder name (`basename "$(git rev-parse --show-toplevel)"`), e.g. `/tmp/ops-pr-review-local-init-story-deliverables-4004af`, so local reviews in different worktrees don't overwrite each other's scratch copies.

     Take the issue number from the branch name (`OPS-NNNN/...`), or from the `issue:` field of the branch's story file in `.claude/stories/`. Don't post the result.
3. **Gather context:**
   ```bash
   gh pr view <n> --json number,title,body,author,isDraft,headRefOid,baseRefName,files,labels
   gh pr diff <n>
   ```
   Find the linked issue in the PR body and read its acceptance criteria with `gh issue view <issue>`. Don't guess the criteria.
4. **Work out your role.** Compare `gh api user --jq .login` with the PR's author:
   - **Author mode:** you're running it on your own PR, to get it ready for human review. Steps 3–6 describe this mode unless they say otherwise.
   - **Reviewer mode:** you're running it on someone else's PR. The review is the same; what changes is the baseline (step 3), what you compare against (step 5) and how it's posted (step 6).
5. **Check the plugin.** If the `flexion-engineer-base:code-review-orchestrator` skill isn't available, stop and tell the user to enable the Flexion plugin. Don't fall back to an ad-hoc review: the point is that everyone runs the same one.

## 2. Classify the PR

Decide both from REVIEW.md before launching any reviewer, and state them at the top of the report:

- **Scope** (REVIEW.md → Scope): feature/fix/refactor, bot, docs-only, tooling or hotfix. This sets what can block. For a bot PR only S0 blocks, so a skim of the dependency's breaking changes plus green CI is enough; run the orchestrator only if the bump touches auth, data writes or the build.
- **Risk tier** (REVIEW.md → Risk Tiers): the highest tier of any change, judged by **the changed lines**, not just the path list. The tier sets how much human review the PR gets. It doesn't limit what reviewers trace, so don't use a tier rationale such as "only adds a read-only parameter" to narrow step 4's brief.

**Ask before launching reviewers when something is missing that the review needs.** Put all questions in one short message, and only these:

- **No linked issue found, or you can't read it:** ask which ticket the PR is for. If the user doesn't know, skip the acceptance-criteria check and say so in the report.
- **Tier unclear:** for example, a Tier 3 path where you can't tell from the diff whether the changed lines touch a data write. Ask, and use the higher tier if the user isn't sure (REVIEW.md: when in doubt, the higher tier wins).

When the PR has a readable issue and an obvious tier, don't ask anything; start the review.

## 3. Pick the mode

Look for an earlier shared-review result on the PR: a PR comment **by the PR's author** containing the marker `<!-- shared-review sha=<commit> -->`. Ignore markers from anyone else.

```bash
gh pr view <n> --json author,comments --jq '.author.login as $a | .comments[] | select(.author.login == $a and (.body | contains("<!-- shared-review sha="))) | {createdAt, body}'
```

**Author mode:**

- **No earlier result → full review.** Use the orchestrator's Multi-Turn Adversarial mode.
- **Earlier result exists → Delta Re-Review**, using the `sha` in the **most recent** marker as the baseline. This replaces the orchestrator's own baseline lookup, which only looks at formal GitHub reviews and wouldn't find the comment. Following REVIEW.md, the scope is the commits since that SHA, plus already-reviewed code whose behavior they change, plus findings from that result that are still open.
- **Earlier result's sha equals the current head → don't re-run.** Report the existing result. Re-running on the same commit to hunt for more findings isn't part of the process (REVIEW.md → When a Review Is Done).

**Reviewer mode:**

- **You haven't reviewed this PR before → full review** at the current head.
- **You have → Delta Re-Review**, using the orchestrator's own baseline lookup: your most recent GitHub review on the PR.
- Either way, keep the author's most recent shared-review result (if any) for the comparison in step 5. Its findings aren't new to the author, so don't spend skeptic turns on ones you agree with.

**Delta scope (both modes).** Don't diff the baseline straight to HEAD: if the author merged the base branch in since then, that diff includes other people's merged code. Instead, review the hunks of the current PR diff (`gh pr diff <n>`) in files that changed since the baseline. Fetch first: in reviewer mode the new head usually isn't local yet.

```bash
git fetch origin <base> "pull/<n>/head"                      # makes <headRefOid> and origin/<base> current; step 4 needs this too
git cat-file -e "<baseline>^{commit}" || echo "baseline commit missing"
git merge-base --is-ancestor <baseline> <headRefOid> && git diff --name-only <baseline> <headRefOid>
```

Intersect that file list with `gh pr diff <n> --name-only`, then add already-reviewed code whose behavior those hunks change. If the baseline commit is missing, or the ancestry check exits non-zero (the branch was rebased or force-pushed), tell the user which one it was and do a full review instead.

**Carry forward findings from review bodies, not just inline threads.** The orchestrator's own existing-thread lookup only reads `reviewThreads` (line-anchored inline comments). A finding reported in a review's top-level body — because its code wasn't part of any diff hunk, so it couldn't be posted inline — won't show up there, and a later delta re-review can call the PR clean without ever having seen it. Before every delta re-review, also fetch review bodies:

```bash
gh api --paginate repos/{owner}/{repo}/pulls/<n>/reviews --jq '.[] | {user: .user.login, state, body, submitted_at}'
```

Extract any `[S0]`/`[S1]` block from each review body, plus the author's own `<!-- shared-review -->` PR comments already fetched in step 3 above — `gh api .../reviews` only returns formal reviews, not issue comments, which is where the author's markers actually live. Carry each one forward into the resolution table until it's fixed in code or a second developer has agreed to won't-fix in a PR comment (REVIEW.md → Disputes and Won't-Fix). Check each one's current status first: don't re-report a finding that's already fixed, resolved, or agreed won't-fix just because an old body still mentions it.

**Skeptic turns:** N = 3 for Tier 3 PRs, N = 2 otherwise.

## 4. Run the orchestrator

The reviewer agents can only read files; they can't run `git` or `gh`. Whatever branch the user has checked out isn't necessarily the PR (in reviewer mode it rarely is), so before launching them, put the PR's own code and the base versions in a scratch directory outside the repo and point every brief at those paths, never at the working tree:

The scratch directory is a fixed path, `/tmp/ops-pr-review-<n>`, because shell variables don't survive from one Bash call to the next. Write the literal path in every command, brief and cleanup step below. If you haven't fetched yet in step 3, run that `git fetch` line first.

```bash
git worktree remove --force /tmp/ops-pr-review-<n>/head 2>/dev/null; rm -rf /tmp/ops-pr-review-<n>   # clear a leftover run
mkdir -p /tmp/ops-pr-review-<n>/base
git worktree add --detach /tmp/ops-pr-review-<n>/head <headRefOid>      # the full PR tree, for reading consuming code
gh pr diff <n> > /tmp/ops-pr-review-<n>/pr.diff
MB=$(git merge-base "origin/<base>" <headRefOid>)                       # where the PR branched off; the PR diff is measured from here
git diff --name-status -M "$MB" <headRefOid> | while IFS=$'\t' read -r kind old new; do
  case "$kind" in
    A) echo "added in PR: $old" ;;
    R*|C*) mkdir -p "/tmp/ops-pr-review-<n>/base/$(dirname "$new")"
           git show "$MB:$old" > "/tmp/ops-pr-review-<n>/base/$new"
           echo "renamed in PR: $old -> $new" ;;
    *) mkdir -p "/tmp/ops-pr-review-<n>/base/$(dirname "$old")"
       git show "$MB:$old" > "/tmp/ops-pr-review-<n>/base/$old" ;;
  esac
done
```

Run the block in one Bash call, since `$MB` only lives inside it. Also write the PR body and the linked issue there.

Base copies come from the **merge-base**, the commit the PR branched from, not the base branch tip: that is what the PR diff is measured against, so a later change on the base branch doesn't look like something the PR did, and a file deleted on the base since then still gets its copy. Base copies are stored under each file's **new** path, so `base/<path>` and `head/<path>` line up even for renamed files. Tell the reviewers which files were added (no base copy) and which were renamed, from the loop's output.

When the review is done, clean up with `git worktree remove --force /tmp/ops-pr-review-<n>/head && rm -rf /tmp/ops-pr-review-<n>`. If a run was interrupted and the directory is already gone, `git worktree prune` clears the stale entry.

**Require specific reviewer agents by file type — don't leave this to the orchestrator's own "add specialists" judgment call.** This is a deliberate exception to "the orchestrator decides which reviewers run" above, not a conflict to reconcile later: that call is advisory, and has been observed to vary run-to-run on the same diff — one run of this skill on a PR picked 4 generic reviewers, another run on the same PR at the same commit picked 5 including two specialists, and only the second caught two real S1s. Decide the roster yourself from the diff's file list and tell the orchestrator to use it instead of deciding on its own:

- Any diff under `frontend/src/**` that changes a `.jsx`/`.tsx` element's interaction (an `onClick`/`onKeyDown` handler, a `role=` attribute, a focus/`tabIndex` change), a form, a modal, or a mutation (an API call that writes data); a `*.hooks.js` file; `opsAPI.js` or `opsAuthAPI.js`; or a component's `.scss`/`.css`/`.module.scss` file: always include `flexion-engineer-base:frontend-expert-review` and `flexion-engineer-base:accessibility-expert-review`.
- Any `backend/alembic/**` diff: always include `flexion-engineer-base:database-expert-review`.
- `flexion-engineer-base:pragmatic-reviewer` always runs, per the orchestrator's own default.

Invoke the `flexion-engineer-base:code-review-orchestrator` skill in the mode above and follow it, with this roster and these additions to every reviewer agent's launch brief and every skeptic's brief. Each applies within the review's scope from step 3 (the whole PR in a full review, the delta in a Delta Re-Review):

1. **Include the path to `docs/REVIEW.md`** with an instruction to read all of it, plus the PR's scope and tier, and the acceptance criteria (or "not available").
2. **Label every finding S0–S3 by REVIEW.md's definitions,** alongside the orchestrator's Likelihood × Impact score. The S label decides blocking; the Critical/High/Medium/Low label doesn't.
3. **Never drop a finding that meets the S0 or S1 definition** because its score falls below the orchestrator's reporting floor or because its Impact is Minor. For example, an accessibility defect in changed UI or an unmet acceptance criterion is S1 even if it scores Low.
4. **Every finding needs a concrete scenario** (inputs or state that produce the wrong result). Without one it is S3 at most. Pick the level by the outcome the scenario actually shows, not the worst case it might reach.
5. **Check whether the PR caused it.** Only defects the PR introduces, makes reachable or makes worse can block. Anything else is reported as `[Pre-existing S<n>]`. Compare against the `base/` copies, which come from the merge-base with the PR's base branch (`baseRefName`, which isn't always `main`: stacked PRs target another feature branch).
6. **Check every rule in REVIEW.md → Project Rules to Check**, and REVIEW.md's rule on tests required for money math, authorization, migrations, workflow state and data writes.
7. **Skeptics re-derive the S label independently**, citing code. If a skeptic's S label differs from Turn 1's, the skeptic's label wins, the same as the orchestrator's rule for scores.
8. **A resolved or outdated thread doesn't close an S0/S1.** This overrides the orchestrator's Turn 0 suppression rule for blockers: suppress an S0/S1 on a resolved thread only if the code at that location changed to fix it, or a PR comment records a second developer agreeing to won't-fix (REVIEW.md → Disputes and Won't-Fix). Otherwise report it as `REOPENED` and cite the unchanged code. Suppression still applies to S2/S3.
9. **Trace what the change newly exposes, to a sibling code path as well as to a renderer.** When the PR removes a guard, widens a filter, or adds a branch so that an existing shared save/fetch helper (a `rowMapper`, a bundle-save function, an RTK Query mutation's `invalidatesTags`) now has to handle a record state it didn't handle before, check that helper's *other* callers and siblings that save or read the same data — not just the call site the diff touches. Two shapes to check:
   - A renderer, export, report or email consumer whose output should match the on-screen table for special-cased states (OBE, in review, null or `--` dates, missing CAN). List every consumer and compare field-by-field.
   - A second function that prepares or saves the same payload through a different path (for example, a bundle-save path alongside a direct-edit path, or a cache tag another screen depends on) that was updated for this case while its sibling wasn't.

   Scope this to the helper's own other call sites, not every function in the codebase that happens to touch the same field name — an unbounded search produces noise, not a finding. A mismatch or stale sibling is a "makes reachable" defect (REVIEW.md → What Can Block); it needs a demonstrated wrong output, not just "wasn't traced," to count as S1 rather than S3.
10. **For a UI diff, check accessibility by simulating, not just reading.**
    - For any new or changed action that triggers a mutation, trace the full lifecycle for both outcomes: where does focus land after success and after failure, and is the result announced through a live region, not just a visual change?
    - For a changed responsive or grid/flex layout, check WCAG 1.4.10 Reflow (320 CSS px) and WCAG 1.4.4 Resize Text (200% zoom / 640 CSS px) as two separate checks, not one "zoom" pass. If you can render the component, measure for overflow at both widths; if you can't, reason it out from the CSS (compute the minimum content width the grid/flex rules imply) and say explicitly that the check was static reasoning, not a real render.
    - When a value is passed into an existing status- or role-mapping function (for example, an alert's `type` prop), verify it against that function's actual branches, not just that *some* value was passed.
11. **As part of item 6's test-requirement check: verify a test exercises the real behavior, not only a mock.** A test that asserts against a mock's recorded call arguments, or renders a component with the thing under test mocked out, doesn't exercise the change. REVIEW.md's rule that a test must exercise the change — for money math, authorization, migrations, workflow state, data writes and accessibility-relevant behavior — isn't met by that kind of test, even if it passes.
12. **For a migration that adds a `UNIQUE` or `CHECK` constraint to an existing table, trace every pre-existing code path that inserts or updates rows in that table.** If you find a plausible path that could have already written a violating row (for example, an old approval flow that never deduplicated), this is **S1, blocking, by default** — not an open question with no effect on the verdict. You have no database access, so you can't confirm whether it actually happened, but you can write the one query that would: include it verbatim in the finding's `Fix:` line, as a ready-to-run `SELECT ... GROUP BY ... HAVING count(*) > 1`-style check against the column(s) the new constraint covers. State in the finding that it escalates to S0 if that query returns rows on staging, and stays S1 — not cleared — until a second developer has actually run it and posted the result in a PR comment, which closes it the same way a fix or a won't-fix does (REVIEW.md → When a Review Is Done). The author can't clear this alone by asserting it's fine or by running the query themselves.

If the PR has open CodeQL, Semgrep or Snyk alerts on lines it changed, map them with REVIEW.md's scanner rules and include them as findings.

## 5. Report

Keep the orchestrator's disposition table, with a **Final S** column added. Then:

- **Header:** PR number, head SHA reviewed, scope, tier, mode (full or delta from `<sha>`), N, and which specialist reviewers step 4's file-type rule added to the roster.
- **Blocking findings:** every **open** S0 and S1 that blocks under the PR's Scope, in the finding format from REVIEW.md → Reporting Findings. Open means a surviving finding from this run, plus any S0/S1 the orchestrator listed as **Already tracked** (tag it `[tracked]` and link the thread), plus any prior finding the delta's resolution table marks `UNRESOLVED` or `PARTIALLY-RESOLVED` (tag it `[unresolved]`). Give tracked and unresolved items an S label too if they don't have one.
- **Non-blocking:** at most 5 S2/S3 findings, most important first; sum up any others in one line. Rejected findings don't count toward the 5.
- **Pre-existing:** listed separately with their `[Pre-existing S<n>]` labels.
- **Reviewer mode only, compared with the author's result:** for each surviving S0/S1, say whether the author's most recent shared-review result reported it. Tag the ones it didn't with `[missed]` right after the severity, for example `[S1][missed] path:line`. If the author's result was on an older commit, a finding counts as missed only if its code was already in that commit. If the author posted no result, say so and tag nothing.
- **Last line, exactly one of:** `Verdict: BLOCKING (n)` or `Verdict: NOT BLOCKING`, where `n` is the number of findings in the Blocking list. A finding that doesn't block under the PR's Scope (any S1 on a bot PR; an S1 on a docs-only or tooling PR that isn't a broken command, path or rule) goes in Non-blocking instead and isn't counted.

A clean run is one whose verdict is `NOT BLOCKING` on the PR's current head commit. Re-running until a finding disappears doesn't close it; only a fix, or a won't-fix agreed by a second developer in a PR comment, does.

## 6. Post (only when the user says so)

Show the report to the user first, in markdown in the conversation, and post it only when they ask. You can show the comment or review you'd post, but don't post it until they say so.

**Draft PRs:** don't post on a draft PR. If the user asks you to, tell them it's a draft and ask whether they want to wait until it's marked ready for review.

**Author mode:**

- Post it as one PR comment with `gh pr comment <n> --body-file <file>`, and put `<!-- shared-review sha=<head sha reviewed> -->` on its first line so the next run can find its baseline.
- If the verdict is `NOT BLOCKING` and the repo has a `ready-for-human-review` label, offer to add it. Don't create labels. Check with an exact match, since `gh label list --search` is fuzzy and returns other labels when this one doesn't exist:
  ```bash
  gh label list --limit 500 --json name --jq '.[].name' | grep -qx ready-for-human-review
  ```
- If commits land after posting, the result applies only up to its SHA; a delta run on the new head is needed before the PR counts as clean again.

**Reviewer mode:**

- Prepare it as a GitHub review, not a comment. Show the user the proposed review (event, body and each inline comment) before submitting it.
  - **Inline comments:** one per surviving S0/S1 whose line is in the diff, in REVIEW.md's finding format with its `[missed]` tag if it has one.
  - **Body:** the header, any S0/S1 that has no diff line, the non-blocking and pre-existing lists, and the verdict line.
  - **Event:** `REQUEST_CHANGES` if the verdict is `BLOCKING`, otherwise `COMMENT`. Never `APPROVE`: approving is the human reviewer's decision, made after the intent and risk checks in REVIEW.md.
- Submit it in one call, so it lands as one review with its inline comments:
  ```bash
  gh api repos/{owner}/{repo}/pulls/<n>/reviews --input review.json
  ```
  where `review.json` has `commit_id` (the head SHA reviewed), `event`, `body` and `comments`. Each comment has `path`, `line`, `side` and `body`: use `side: "RIGHT"` with the new file's line number, or `side: "LEFT"` with the old file's line number for a finding on a deleted line (for example a removed `@is_authorized`). If you can't place a finding on a line that's in the diff, put it in the body instead; one bad line makes GitHub reject the whole review.
- If any finding is tagged `[missed]` and the repo has a `missed` label (`gh label list --limit 500 --json name --jq '.[].name' | grep -qx missed`), offer to add it to the PR. Don't create labels.
