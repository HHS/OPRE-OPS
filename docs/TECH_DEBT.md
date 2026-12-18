# Tech Debt

How to decide whether an issue is tech debt, and how to rank debt against other debt.

## Summary

- **Most of what gets called tech debt isn't.** Bugs, features, UX design work and open-ended epics each have their own place. A December 2026 triage found only 17 of 59 open `tech-debt` issues were really debt, and 3 were S0 bugs.
- **Rank debt with three cheap scores:** how much it costs us to leave it (Interest), how often we change that code (Hotspot), and how big the fix is (Effort).
- **Sort it into one of three buckets:** fix Now, fix Next, or fix it When touched, inside a story that already changes that code.

## Step 1: Is it debt?

Ask this before filing an issue, and before scoring one.

| If the issue is… | It isn't debt. Instead… |
|---|---|
| A bug of any severity, including security, authorization or data problems | File it as a bug with its S0–S3 severity from [REVIEW.md](REVIEW.md). |
| A feature, a user story or a business-rule question | Put it in the product backlog. |
| UX design or consistency work (alert placement, tooltips, copy case) | Label it `design-debt` for UX to prioritize. |
| An epic, a research spike, or open-ended ("refactor the API to REST") | Break it into concrete issues first, or close it. |
| No longer true, already done, or a duplicate | Close it, with a note saying why. |

Debt is what's left: working code that costs us more than it should to change, test or run.

## Step 2: Score it

Score each item 0–3 on two scales:

| Score | Interest: what leaving it costs us (engineers' judgment) | Hotspot: commits in the last 6 months to the affected files |
|---|---|---|
| 0 | Nobody would notice | Under 5 |
| 1 | An occasional annoyance | 5–14 |
| 2 | Slows regular work or causes repeat bugs | 15–29 |
| 3 | Blocks planned work, or makes S1 bugs likely | 30 or more |

Get the hotspot count from the script, so everyone counts the same way (no merge commits, no test files):

```bash
.claude/actions/hotspot.sh frontend/src/pages/agreements/details/AgreementBudgetLines.jsx
```

Then:

- **Effort:** S = 1 (a day or two, one area of the code), M = 2 (up to a sprint, or several areas), L = 3 (more than a sprint, or needs its own plan).
- **Deadline:** add 1 if an outside date forces the work, such as a deprecation or a dependency reaching end of life.
- **Score = (Interest + Hotspot + Deadline) ÷ Effort.**

## Step 3: Bucket it

| Score | Bucket | What it means |
|---|---|---|
| 3 or more | **Now** | Fix it soon. |
| 1.5 to under 3 | **Next** | Fix it after the Now items. |
| Under 1.5 | **When touched** | Fix it inside a story that already changes the same files. |

The buckets are for sorting, not exact ranking. Two items at 2.5 and 2.7 are equal in practice.

Ongoing programs, like raising test coverage, don't map to a set of files. They need a decision about how much time each sprint gets, not a score.

## Filing a debt issue

Use the `/create-issue` skill, or [the generic issue template](../.github/ISSUE_TEMPLATE/generic-issue-template.md) with the `tech-debt` label. Include:

- **Files:** the paths the fix would change. These make the hotspot score possible, and let a story that changes those files find the debt.
- **Interest:** what leaving it costs us, in a sentence.
- **Effort:** S, M or L.

## Why this rubric

| Idea | Source |
|---|---|
| Pay down debt where the interest is highest, not where the code looks worst | Ward Cunningham's original debt metaphor; Kruchten, Nord & Ozkaya, *Managing Technical Debt* (SEI, 2019) |
| Debt in frequently changed code costs the most | Tornhill & Borg, [Code Red](https://arxiv.org/abs/2203.04374) (TechDebt '22): low-quality code had 15x more defects, and resolving issues in it took 124% longer |
| Metrics alone don't find debt, so keep engineers' judgment in | Jaspan & Green, [Defining, Measuring, and Managing Technical Debt](https://research.google/pubs/defining-measuring-and-managing-technical-debt/) (Google, IEEE Software, 2023) |
| Divide cost of delay by size, so small fixes with a big payoff rise to the top | Reinertsen, *The Principles of Product Development Flow* (Weighted Shortest Job First) |
