# Team Collab Testing Session (Pilot)

**Status:** Draft — this is a first pass meant to be run once or twice and revised, not a finalized process.

**Purpose:** Before a story moves to prod, get the whole team (2-6 people) testing it together in one focused session instead of relying on a single QA pass. The roles below are deliberately specific — each one targets a bug category that past QA-found bugs have actually fallen into, not generic "someone clicks around."

## Pre-session setup (do this before the session starts)

- **Story issue** open, with its acceptance criteria visible to everyone.
- **Figma link**, if the story has one — needed for the fidelity-checker role.
- **Environment ready**: a preview deploy, or a local Docker stack with test data actually seeded (`docker compose up db data-import --build` — not just `docker compose up`; an unseeded DB can produce confusing failures that look like app bugs but aren't).
- **FakeAuth roles confirmed**: know which roles (System Owner, Budget Team, Division Director, User Demo) are relevant to this story, so the role-matrix tester isn't guessing.
- **A place to capture findings live** — a shared doc, thread, or the scribe's notes app. Decide this before starting, not mid-session.
- **The fix/PR ready for the AI orchestrator** to review, if the story's code is already up for review.

## Roles

| Role | What they do | Why (ties to known bug categories) |
|---|---|---|
| **Driver (green path)** | Shares screen, walks the happy path everyone can see | Baseline: does the obvious case even work |
| **AI testing orchestrator** | Kicks off `/ops-pr-review` and an exploratory-agent pass at session start, checks back on results mid-session, triages findings to the group | Async — doesn't need full attention the whole time; pair with a second role |
| **AC checker** | Works the acceptance criteria list top to bottom against the live app | Exploratory testing finds the unexpected but can miss the *expected* |
| **Role/permission matrix tester** | Runs the same flow under each relevant FakeAuth role | Authorization bugs (wrong role sees/can't see a control) are a recurring category |
| **Sequence-breaker / chaos tester** | Deliberately interrupts flows: double-click, tab away and back, filter-then-switch-FY, duplicate-then-edit-then-save | The single largest bug category found in past audits — state/workflow bugs from untested action *sequences*, not single actions |
| **Cross-page data checker** | Opens the same number in two places (list vs. detail, two reports) and diffs them by hand | Cross-page data-consistency and money-math bugs are a real recurring category |
| **Accessibility pass** | Keyboard-only and/or screen-reader run through the critical path | WCAG 2.1 AA is a contractual/ATO requirement; deserves dedicated attention, not a fold-in |
| **Figma-fidelity checker** | Figma open side-by-side with the build, hunting for fidelity misses, undocumented improvisation, or ambiguous-interaction wrong guesses | Nobody else in the room is likely to have Figma open at all |
| **Scribe** | Captures every finding live as it's found, with enough detail to file afterward | Findings evaporate fast without dedicated capture — don't rely on "we'll remember it" |

### Roles by headcount

- **2 people:** Driver + one floating exploratory/chaos tester. Let the AI orchestrator run in the background — kick it off, check results later, don't dedicate a person to babysitting it.
- **3-4 people:** Driver, AI orchestrator (also triages agent findings), sequence-breaker/chaos tester, plus one of {role-matrix tester, AC checker}.
- **5-6 people:** add accessibility pass, Figma-fidelity checker, and a dedicated scribe — at this size, capturing findings becomes the bottleneck, not finding them.

## Session flow (example for a ~1 hour session)

| Time | Activity |
|---|---|
| 0:00-0:05 | Kickoff: confirm story/AC/Figma/environment are ready, scribe starts capturing, AI orchestrator kicks off `/ops-pr-review` + exploratory-agent pass in the background |
| 0:05-0:15 | Driver walks the green path on shared screen while everyone watches |
| 0:15-0:35 | Parallel testing: each role works independently against the same environment; scribe captures everything live |
| 0:35-0:45 | AI orchestrator reports back (review verdict + exploratory findings); group triages those alongside the human findings |
| 0:45-0:55 | Findings triage: assign severity per [`docs/REVIEW.md`](REVIEW.md)'s S0-S3 scale, decide blocking vs. non-blocking, decide who files what |
| 0:55-1:00 | Go/no-go for prod; file bugs with `/create-issue`, and once any are fixed, log the gap with `/bug-gap-analysis` |

## Exit criteria (ready for prod)

- Every acceptance criterion checked off against the live app.
- No open S0/S1 findings (per [`docs/REVIEW.md`](REVIEW.md)'s definitions).
- Accessibility pass is clean, or any defect found is ticketed separately with a severity.
- Any new bugs found via exploratory/human testing are filed (`/create-issue`), and gap-analysis comments are posted (`/bug-gap-analysis`) once their fixes land — this is what turns the session into data instead of a one-off exercise. (`/ops-pr-review` findings are handled through the PR itself, not this pipeline — `/bug-gap-analysis` explicitly excludes them.)

## After the session

Revisit this doc after a few runs: drop roles that didn't surface anything, add ones that would have caught something that slipped through, and adjust the timeline to match how long each phase actually took.
