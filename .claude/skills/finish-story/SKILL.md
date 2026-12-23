---
name: finish-story
description: Get a finished story branch ready for human review. Runs /ops-pr-review until nothing blocks (2 fix rounds max), then walks the story file's Verification Plan in the running app with Playwright and captures screenshot proof for each acceptance criterion. Commits locally at each checkpoint, never pushes. Use when the user says "finish story", "wrap up the story", "prove the ACs", or "is this ready for a PR". Expects a story file from /init-story and implemented code on the branch.
argument-hint: "[issue-number]"
allowed-tools: Bash, Read, Write, Edit, Skill, Agent, mcp__playwright__*
disable-model-invocation: true
---

# Finish Story

Turn a branch whose code is done into two things a human reviewer can trust:

1. An `/ops-pr-review` result with `Verdict: NOT BLOCKING`, or a short list of what's still blocking and why.
2. Proof for each acceptance criterion: screenshots for the ACs you can see in the UI, and test names for the ones you can't.

This skill commits locally but never pushes or opens the PR. `/create-pr` does that afterward, using what this skill leaves behind.

## Committing

Running this skill is the developer's go-ahead to commit **locally** at the points the steps name. Commits matter here: `/ops-pr-review local` reads `git diff origin/main...HEAD` and `/update-story` reads `git diff main..HEAD`, and both show committed changes only. A fix you don't commit is invisible to the next review round.

- **Never push**, open a PR, or run `gh` commands that change GitHub. The developer pushes after unit and E2E tests pass locally.
- Never amend, rebase, reset, force or switch branches. Each checkpoint is a new commit, so one round can be undone with `git revert`.
- Don't commit on `main`. If the branch is `main`, stop and tell the developer.
- Use the root `CLAUDE.md` format: `git commit -m "<type>: <description>"`, one line under 100 characters, no body and no trailers.
- Stage files by path (`git add <file>…`), never `git add -A` or `git add .`. Never stage `.env`, `.claude/settings.local.json`, credentials or screenshots.
- If a pre-commit hook fails, fix the cause and commit again. Never use `--no-verify`.

## Step 1 — Load the story

Find the story file the same way `/update-story` Step 1 does (issue number from the branch name → `grep -rl "issue: <NUMBER>" .claude/stories/`). Read it in full.

If it has no `## Verification Plan` section (stories created before `/init-story` added one), draft one now. Use the template and rules in `/init-story` Step 4 (Agent 3) and Step 6. Write it into the story file and carry on. Tell the developer in the final report that you drafted it, so they can check it.

Check `git status --short`. If there are uncommitted changes, list them. Commit the ones that belong to the story as one commit (e.g. `feat: <short story summary>`), so the review sees them. Don't commit anything unrelated or secret-looking: the check below stops on it. If you can't tell whether a change belongs to the story, ask before committing it.

Then run `git status --porcelain -- ':/' ':!/.claude/stories'` again. If it still prints anything, stop: the running app and the tests would include those uncommitted changes, so the review and the screenshots would cover code that isn't in the commits. List them and ask the developer to commit, set aside or discard them, then continue once it prints nothing.

If the branch has no commits beyond `origin/main` (`git fetch origin main && git log origin/main..HEAD --oneline`) after that, stop: there's nothing to finish yet.

## Step 2 — Seed data

If the plan's **Seed data to add** line lists records, check whether the branch diff already adds them under `backend/data_tools/data/`. If not, add them now in the matching `json5` file, following the shape of nearby records. Then look for E2E tests that count or list records of that type (`grep -rn` in `frontend/cypress/e2e/`) and update any the new record would break. Commit the seed data and any E2E updates together: `test: add seed data for <story summary>`.

The running stack only picks up new seed data after a reseed. Don't run Docker commands yourself. Tell the developer that Step 4 needs a reseed (`docker compose up db data-import --build`) and wait until they confirm it's done.

## Step 3 — Review until nothing blocks

1. Run the pre-commit checks from the root `CLAUDE.md` for every side the diff touches (frontend and/or backend). Fix failures before reviewing: the review shouldn't spend effort on things lint and tests already catch. If the checks changed files (formatting, lint fixes), commit them: `style: format and lint fixes`.
2. Run `/ops-pr-review local` through the Skill tool. Always pass `local`, even if the branch has a PR. Without it, ops-pr-review finds the PR and reviews the pushed code on GitHub, which doesn't have this skill's unpushed commits. **Don't post anything to GitHub**, even if the review offers to.
3. If the verdict is `BLOCKING`, fix each S0/S1 finding and rerun the step 1 checks. Once they pass, commit the round as one commit: `fix: address review findings round <N>`. Then run `/ops-pr-review local` again. Leave S2/S3 findings for the report.

**Stop after 2 fix rounds** (3 reviews in total). If it still blocks, stop changing code, list the open S0/S1 findings in the report, and don't go on to Step 4. A finding that keeps coming back after a fix usually means the fix was wrong or the finding is wrong, and the developer needs to make that call.

**Don't fix a finding by weakening a test, deleting a test or narrowing an assertion** so the reviewer stops flagging it. If the only way to clear a finding is to change what the code is supposed to do, treat it as still blocking.

## Step 4 — Capture proof

Follow `/visual-check` steps 2–3 to find this checkout's URLs and sign in. In a worktree the ports come from `.env`, not 3000/8080.

**Where screenshots go.** Pass `browser_take_screenshot` a filename relative to the repo root, under `.playwright-mcp/finish-story-<issue>/`, e.g. `.playwright-mcp/finish-story-6588/ac1-before.png`. That folder is git-ignored, it's in this checkout (so other worktrees can't overwrite it), and Playwright accepts it however its server is configured. Don't use a bare filename: it lands untracked in the repo root. Don't use a `/tmp` path either: depending on the developer's Playwright config, it's rejected as outside the allowed roots. Before the first capture, empty that folder from the repo root, so old captures can't be mistaken for new ones and it exists for the moves below: `rm -rf .playwright-mcp/finish-story-<issue> && mkdir -p .playwright-mcp/finish-story-<issue>`.

After each screenshot, take the saved path from the tool's output and check the file exists there (`ls -l <path>`). Record that absolute path in the Proof table, never a path you assumed. If the tool saved it somewhere other than the captures folder, move it into the folder and record the new path.

For each **UI** row of the Verification Plan, in order:

1. Sign in as the row's role. Sign out first if the previous row used a different role.
2. Go to the starting record and take a screenshot before acting: `.playwright-mcp/finish-story-<issue>/ac<N>-before.png`.
3. Do the steps exactly as written, the way a tester would (click, type, select). Don't call the API or change the DOM to reach the end state.
4. `browser_wait_for` the expected result, then take a screenshot (`.playwright-mcp/finish-story-<issue>/ac<N>-after.png`) and run `browser_snapshot`. The accessibility tree is text evidence of what the screen says.
5. Compare against the row's expected result. If it doesn't match, mark the row **FAILED** with what you saw instead. Don't retry with different steps to make it pass. A failed row is a real finding: go back to Step 3 to fix it, counting it as one of the 2 fix rounds, and then capture again. If Step 3 already used both rounds, don't fix it: keep the row FAILED, finish capturing the other rows, and go on to Step 5. The developer decides what to do next.

For each **Test only** row, check that the named test exists and passes (run just that test). If it doesn't exist, mark the row **FAILED**.

**Video:** only if the Playwright MCP server offers `browser_start_video` in this session. If it doesn't, use screenshots and don't mention video further. You can't watch a recording to check it, so screenshots and snapshots are the evidence. A video is extra.

- Save it in the captures folder, e.g. `.playwright-mcp/finish-story-<issue>/demo.webm`.
- If `browser_start_video` returns an error, still call `browser_stop_video` to reset the recorder, but ignore the file it reports: it lists one even when nothing was written. Skip the video and say why in the Proof section.
- An error about a missing ffmpeg means the developer needs a one-time install that matches the `@playwright/mcp` pin in `.mcp.json`: `npx -y playwright-core@<version> install ffmpeg`, where `<version>` is the `playwright-core` that pin depends on (`npm view @playwright/mcp@<pin> dependencies`). Don't run it yourself; tell the developer. A plain `npx playwright install ffmpeg` installs a different revision that the pin can't use.
- After stopping, check the saved file exists (`ls -l <path>`) before listing it in the Proof table. Stopping saves one file per tab opened while recording.

Don't capture anything the Verification Plan doesn't list. This step proves the ACs; it isn't a visual review. Run `/visual-check` separately if the developer wants one.

## Step 5 — Record the proof

Add or replace a `## Proof` section at the end of the story file:

```markdown
## Proof

Review: `/ops-pr-review` → NOT BLOCKING after <N> fix round(s) (<date>)
Tested at: <short SHA of HEAD when the captures were taken>
Plan fingerprint: <output of the fingerprint command below>
Captures: <absolute path of .playwright-mcp/finish-story-<issue>/> (git-ignored, not committed)

| AC | Result | Evidence |
|----|--------|----------|
| 1 | PASS | <captures path>/ac1-before.png, <captures path>/ac1-after.png: banner reads "Agreement updated" |
| 2 | PASS | `test_name_here` passed |
| 3 | FAILED | Clicked Save on agreement ID 9; no banner appeared |
```

Screenshots stay in the git-ignored captures folder. Never commit them: `/create-pr` attaches them with `gh pr create --attach`. They're lost if this worktree is removed, so run `/create-pr` from the same checkout.

Get the plan fingerprint from the story file's Verification Plan section, ignoring blank lines, so adding the Proof section doesn't change it:

```bash
awk '/^## /{p=($0=="## Verification Plan")} p && NF' <story file> | git hash-object --stdin
```

Commit the story file: `docs: record AC proof in story file`.

### Is the Proof current?

`/update-story` and `/create-pr` use this check before trusting a Proof section. The proof is current only when all three hold:

1. `git diff --name-only <Tested at>..HEAD -- ':/' ':!/.claude/stories'` prints nothing: no code committed since the captures.
2. `git status --porcelain -- ':/' ':!/.claude/stories'` prints nothing: no uncommitted code changes.
3. The fingerprint command above gives the same value as the Proof's `Plan fingerprint` line: the Verification Plan hasn't been edited since. A Proof with no `Plan fingerprint` line fails this check.

If any fails, the proof is stale: don't use it, and tell the developer to run `/finish-story` again, which reviews the changed code, captures new proof and rewrites this section together.

## Step 6 — Report

Tell the developer, in one message:

- The review verdict, how many fix rounds it took, and the S2/S3 findings left (at most 5)
- The proof table: which ACs passed and which failed, and the capture directory path
- The commits this skill made (`git log --oneline` for them), each with a one-line note on what it changed. Nothing has been pushed. Any round can be undone with `git revert <sha>`.
- Any uncommitted changes the developer set aside in Step 1, and why
- Anything it drafted that the developer should check, such as a Verification Plan it had to write in Step 1
- Next step: review the commits, run the E2E tests locally, push once they pass, then run `/create-pr`. It builds "How to test" from the Verification Plan and attaches the screenshots. Running `/update-story` first ticks the ACs the proof table shows as PASS.
