# Tech Debt

How to decide whether an issue is tech debt, and how to rank debt against other debt.

## Summary

- **Most of what gets called tech debt isn't.** Bugs, features, UX design work and open-ended epics each have their own place. A December 2026 triage found only 17 of 59 open `tech-debt` issues were really debt, and 3 were S0 bugs.
- **Rank debt with three cheap scores:** how much it costs us to leave it (Interest), how often we change that code (Hotspot), and how big the fix is (Effort).
- **Work the list down to near zero, in score order.** The score sets the order, not what to leave alone. Fix Now items first, then Next. Fix low-scoring items inside the next story that changes their code.

## Step 1: Is it debt?

Ask this before filing an issue, and before scoring one.

| If the issue is… | It isn't debt. Instead… |
|---|---|
| A bug of any severity, including security, authorization or data problems | File it as a bug with its S0–S3 severity from [REVIEW.md](REVIEW.md). |
| A feature, a business-rule question, or a change users would notice | Write a user story for the product backlog. When what we've learned means the app should behave differently, that's a story, not debt. |
| UX design or consistency work (alert placement, tooltips, copy case) | Label it `design-debt` for UX to prioritize. |
| An epic, a research spike, or open-ended ("refactor the API to REST") | Break it into concrete issues first, or close it. |
| No longer true, already done, or a duplicate | Close it, with a note saying why. |

Debt is what's left. Flexion defines it as **the gap between how well the team now understands the domain and the technology, and what the code reflects.** For example, the code models a business rule the way the team used to understand it, or uses a library in a way that fights it. Debt shows up as extra cost: every story that touches that code takes longer than it would if the code matched what we now know. That extra cost is the interest.

## Step 2: Score it

Score each item 0–3 on two scales:

| Score | Interest: what leaving it costs us (engineers' judgment) | Hotspot: commits in the last 6 months to the affected files |
|---|---|---|
| 0 | Nobody would notice | Under 5 |
| 1 | An occasional annoyance | 5–14 |
| 2 | Slows regular work or causes repeat bugs | 15–29 |
| 3 | Blocks planned work, or makes S1 bugs likely | 30 or more |

Interest is about delivery: how much the debt slows the stories we're building, or blocks ones we've planned.

Get the hotspot count from the script, so everyone counts the same way (no merge commits, no test files):

```bash
.claude/actions/hotspot.sh frontend/src/pages/agreements/details/AgreementBudgetLines.jsx
```

Then:

- **Effort:** score it by how much has to change, not by a time estimate:
  - **S = 1:** one localized change, with no new design decisions.
  - **M = 2:** several steps or files, still with no new design decisions.
  - **L = 3:** cross-cutting, or needs a new abstraction or design decision.
- **Deadline:** add 1 if an outside date forces the work, such as a deprecation or a dependency reaching end of life.
- **Score = (Interest + Hotspot + Deadline) ÷ Effort.**

## Step 3: Bucket it

| Score | Bucket | What it means |
|---|---|---|
| 3 or more | **Now** | Fix it soon. |
| 1.5 to under 3 | **Next** | Fix it after the Now items. |
| Under 1.5 | **When touched** | Fix it inside the next story that changes the same files, as part of that story's Definition of Done. |

The buckets are for sorting, not exact ranking. Two items at 2.5 and 2.7 are equal in practice.

"When touched" isn't a place to leave debt. If no story has touched an item by the next time the list is re-scored, either move it to Next or close it as not worth fixing.

Ongoing programs, like raising test coverage, don't map to a set of files. They need a decision about how much time each sprint gets, not a score.

## When to work on debt

The goal comes from Flexion's engineering guidance: debt is the expected result of learning as we build, so keep the list near zero, and don't manage it as a long-lived backlog.

On this team, developer time is less scarce than review, QA and design time. So debt is the work developers pick up when the review, QA and design queues are full. Prefer debt that's light on review: no UI change, and already covered by tests.

## Filing a debt issue

Use the `/create-issue` skill, or [the generic issue template](../.github/ISSUE_TEMPLATE/generic-issue-template.md) with the `tech-debt` label. Include:

- **Files:** the paths the fix would change. These make the hotspot score possible, and let a story that changes those files find the debt.
- **Interest:** what leaving it costs us, in a sentence.
- **Effort:** S, M or L.

## Why this rubric

| Idea | Source |
|---|---|
| Debt is the gap between the team's understanding and the code; its interest is the extra cost per story | Flexion engineering guidance: the *Fundamentals of Technical Agility* training and the *Agile Engineering* note (internal) |
| Debt is expected from learning as we build; keep it near zero by working it down each cycle; fix debt inside the story whose change runs through it; a change users would notice is a user story, not debt | Same Flexion guidance |
| Debt is its own kind of backlog item, separate from user stories | Flexion `flexion-product-base` plugin (vertical slicing guidance and the DevEx/OpEx issue skill, whose tech-debt pattern centers on velocity impact and future work blocked) |
| Score effort by the scope of the change, not by a time estimate | Flexion `code-review-protocol` (from the `flexion-engineer-base` plugin), which `/ops-pr-review` already uses |
| Code should make future change cheap | Flexion's Option-Enabling Architecture principles (`flexion-ai-architecture-principles` plugin) |
| Pay down debt where the interest is highest, not where the code looks worst | Ward Cunningham's original debt metaphor; Kruchten, Nord & Ozkaya, *Managing Technical Debt* (SEI, 2019) |
| Debt in frequently changed code costs the most | Tornhill & Borg, [Code Red](https://arxiv.org/abs/2203.04374) (TechDebt '22): low-quality code had 15x more defects, and resolving issues in it took 124% longer |
| Metrics alone don't find debt, so keep engineers' judgment in | Jaspan & Green, [Defining, Measuring, and Managing Technical Debt](https://research.google/pubs/defining-measuring-and-managing-technical-debt/) (Google, IEEE Software, 2023) |
| Divide cost of delay by size, so small fixes with a big payoff rise to the top | Reinertsen, *The Principles of Product Development Flow* (Weighted Shortest Job First) |
