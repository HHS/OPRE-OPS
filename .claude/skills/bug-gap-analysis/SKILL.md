---
name: bug-gap-analysis
description: After a QA-found bug on a story is fixed, work out what let it through (origin) and what test/process layer could have caught it, then post a short structured comment on the story issue so these gaps accumulate into queryable data over time. Use when someone says "post the gap analysis for bug number N", "run the gap analysis on this bug", "why did we miss this", or a process requires a gap-analysis comment after fixing a QA-found bug. This is for bugs QA found by testing a built/deployed story — not for findings raised in PR review (QA never reviews PRs, so there's nothing to reconcile there).
argument-hint: "[bug-issue-number] [fix-pr-number]"
allowed-tools: Read, Bash(gh issue view:*), Bash(gh issue comment:*), Bash(gh pr view:*), Bash(gh pr diff:*), Bash(gh pr list:*), Bash(git log:*), Bash(git blame:*)
---

# Bug Gap Analysis

Posts one structured comment per QA-found bug onto the *story* issue it belongs to, tagging what kind of gap let the bug through and what test/process layer could have caught it. The point is to build queryable data over time — the categories below came from manually auditing ~46 past QA-found bugs, which took a dedicated research pass; this skill exists so the next audit is just a `grep` across stored comments instead of re-reading issue history by hand.

**Scope:** only bugs QA found by testing a built/deployed story (the normal `bugs.md`-template issue). Never run this against a PR review comment or a finding from `/ops-pr-review` — QA doesn't review PRs, so there's no gap to categorize there.

## 1. Resolve the bug and its story

Bug issue number: $ARGUMENTS (first token). If missing, ask for it — don't guess which issue the user means.

```bash
gh issue view <bug-n> --repo HHS/OPRE-OPS --json number,title,body,comments,labels,url,state
```

Find the story this bug belongs to: look in the bug's title/body for an `OPS-NNNN` reference, a "relates to #N" / "found while testing #N" link, or a feature-area name that matches an open/closed story issue. If the bug issue *is* the story (QA commented directly on the original feature issue rather than filing a separate bug), the story is that same issue — just post there, and read the comments above for QA's actual repro/symptom, since the issue `body` in that case is the original feature description, not QA's finding.

If no story can be identified with reasonable confidence, **ask the user which issue is the story** rather than guessing. Posting a gap-analysis comment on the wrong issue is worse than asking once.

## 2. Find the fix

Fix PR number: $ARGUMENTS (second token, optional). If given, use it directly:

```bash
gh pr view <pr-n> --repo HHS/OPRE-OPS --json number,title,body,mergedAt,files,url
gh pr diff <pr-n> --repo HHS/OPRE-OPS
```

If not given, search for it:

```bash
gh pr list --repo HHS/OPRE-OPS --state merged --search "<bug-n> in:body" --json number,title,url,mergedAt
```

If nothing obvious turns up (common — not every fix PR mentions the bug number), ask the user for the PR number rather than guessing from an unrelated search hit.

## 3. Gather evidence — don't categorize from the title alone

Read, in order:

1. **The bug's repro steps and symptom** (from step 1).
2. **The fix diff** (`gh pr diff`). What changed, and in what kind of file — UI markup/styles, a validation/business-logic function, a migration/seed fixture, an infra/CI config file?
3. **History of the touched lines**: `git log -p -- <file>` / `git blame <file>` on the fixed lines. Code that was added or touched as part of *this same story* (recent, same feature area) points to an origin tied to the story's build. Code that's old and untouched in a long time, now just surfacing, points to a latent pre-existing issue (origin 7 below).
4. **Whether a test was added in the fix**, and what kind (unit / integration / E2E / none). Note this is evidence for the *mechanism* field, not a substitute for judgment — the fix might not add the ideal test even when one clearly should exist.
5. **Whether the touched area has a Figma reference** (check the story issue and PR body for a Figma link). Relevant only when the diff is UI-shaped; skip for backend/business-logic bugs — Figma has no bearing on a vendor-required validation rule.

Don't speculate beyond what steps 1-3 actually show. If the evidence is genuinely ambiguous between two origins, say so to the user in step 5 instead of silently picking one.

## 4. Categorize — origin and mechanism are two separate fields

**Origin — pick the one that best matches what steps 1-3 showed:**

1. **Design gap** — design didn't account for this case/interaction.
2. **Scope change mid-story** — a requirement was introduced or clarified after work started.
3. **Figma-to-code fidelity miss** — the design had this detail, the implementation diverged from it.
4. **Undocumented improvisation** — design didn't cover this, the implementation filled the gap, and nobody flagged it as a tentative/undesigned decision for review.
5. **Static-mockup ambiguity** — Figma couldn't express this interaction/state, the wrong interpretation was chosen, and review didn't correct it.
6. **Dev misapplied a business rule** — the implementation did exactly what it was told; the underlying rule the dev gave it was itself wrong or incomplete. (Distinct from 4/5: here there was clear direction, it was just wrong — not an unflagged guess.)
7. **Latent pre-existing issue** — predates this story; just became visible now, not newly introduced.
8. **Environment/test-data issue** — bad seed/staging data produced a symptom that looks like a bug but isn't a code gap at all.
9. **Infra/platform false positive** — e.g. a WAF rule or deploy config blocking a legitimate action; not app logic.

If none of these fit, say so explicitly and propose a new one rather than forcing a bad fit — this list should grow when a genuinely new shape of gap shows up.

**Mechanism — what test/process layer could realistically have caught it, independent of what the fix actually added:**

- Automated test gap (say which layer: unit / integration / E2E / Vest validation / backend pytest)
- Visual regression
- Design-spec completeness (interaction states/edge cases documented before build starts)
- Review discipline (reviewer should have checked the build against Figma, or asked "is this assumption flagged?")
- Requirements/AC review before merge (for a business-rule gap — domain correctness, not visual)
- Exploratory/manual QA pass
- Not realistically automatable (process/communication only — e.g. a scope change mid-story)

Draft a 1-2 sentence "why," the same way the npage-bug audit table did it — e.g. "No test covered the Logical Follow On path; a parametrized Vest suite test over every status-change reason would have caught it."

## 5. Confirm with the dev before posting

Show the draft — bug, story, origin, mechanism, why — and let the dev accept it, pick a different origin/mechanism, or edit the "why." Never post without this step; a rubber-stamped default tag defeats the point of collecting real data.

If origin 3/4/5/6 are all superficially plausible (a UI diff that also touches a validation rule, say), make sure the dev picks the one that matches what actually went wrong — these four point at very different fixes (visual regression, flagging-discipline, richer Figma specs, and requirements clarity, respectively), so getting this wrong quietly corrupts the data.

## 6. Post the comment

Before posting, check the story issue's existing comments (already fetched in step 1 if it's the same issue, otherwise `gh issue view <story-n> --repo HHS/OPRE-OPS --json comments`) for a `<!-- gap-analysis bug=#<bug-n>` marker already present. If one exists, tell the user and ask whether to skip, post an intentional second entry (e.g. the bug reopened and got refixed), or update instead.

Post on the **story** issue (identified in step 1), not the bug issue, unless they're the same issue. Wrap the structured fields in an HTML comment marker so a future audit can `grep`/parse these without re-reading every issue body by hand:

```bash
gh issue comment <story-n> --repo HHS/OPRE-OPS --body-file - <<'EOF'
<!-- gap-analysis bug=#<bug-n> fix=#<pr-n> origin="<origin-slug>" mechanism="<mechanism-slug>" -->
**Gap analysis for bug #<bug-n>**

- **Origin:** <origin name>
- **Mechanism that could have caught it:** <mechanism>
- **Why:** <1-2 sentence explanation from step 4>
EOF
```

Use a short kebab-case slug for `origin=` and `mechanism=` (e.g. `figma-fidelity-miss`, `automated-test-gap-vest`) so later `grep` is reliable — don't let these drift in wording between runs.

**Never write a bare `#NNN` anywhere else in the comment body** apart from the two explicit issue links above (`bug=#<n>`, and `fix=#<n>` if there is one) — GitHub autolinks any other bare `#NNN` to whatever issue has that number. If the "why" text needs to reference another issue, use `owner/repo#NNN` or a full URL.

After posting, show the user the comment URL.

## See also

This categorizes one already-fixed bug at a time. For a retrospective look across many bugs at once (the kind of audit that produced the origin/mechanism lists above), that's a one-off research pass, not this skill — ask for it directly rather than running this skill in a loop.
