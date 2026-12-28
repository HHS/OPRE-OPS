---
issue: 6712
branch: OPS-6712/mod-tracker-five-steps
---

# Contract modification tracker uses the 5 modification steps

## Goal

Give a contract modification's Procurement Tracker its own 5 steps, and decide how many of them it goes through by its modification type: Modified LOE goes through all 5, the others through 3. This replaces the OPS-6513 rule, where only As-Is skipped steps. New award trackers stay as they are.

## Acceptance Criteria

- [ ] A contract modification's Procurement Tracker shows these steps, in this order: Modification Planning, Review & Submit to Vendor, Clarification & Review, Pre-Execution, Execution.
- [ ] A Modified Level of Effort modification goes through all 5 steps.
- [ ] As-Is, Admin, Agreement PoP and De-obligation modifications go through 3 steps: Modification Planning, Pre-Execution and Execution. They skip Review & Submit to Vendor and Clarification & Review.
- [ ] A modification that combines types goes through the most steps any of its types needs. For example, a De-obligation with a Modified Level of Effort change goes through all 5 steps, and an As-Is with an Admin change goes through 3.
- [ ] The Division Director still approves a modification before its tracker starts, as today, and approves again at Pre-Execution.
- [ ] A modification that was started before this change shows the new steps, and keeps the work already done on it.
- [ ] A new award's Procurement Tracker is unchanged.

## Technical Details

### Approach

Keep the 6 step rows and the `ProcurementTrackerStepType` enum. Change which rows a mod uses and what they're called:

| Old step (type) | Mod step | Modified LOE | Other mods |
|---|---|---|---|
| 1 ACQUISITION_PLANNING | Modification Planning | yes | yes |
| 2 PRE_SOLICITATION | Review & Submit to Vendor | yes | skipped |
| 3 SOLICITATION | Clarification & Review | yes | skipped |
| 4 EVALUATION | — | always skipped | always skipped |
| 5 PRE_AWARD | Pre-Execution | yes | yes |
| 6 AWARD | Execution | yes | yes |

1. **Backend rule.** `skipped_step_types_for_mod()` always skips EVALUATION for contract mods. Mods other than MODIFIED_LOE also skip PRE_SOLICITATION and SOLICITATION.
   - Combined types need no new logic. `mod_type_for_edits()` already collapses a mod to one type (LOE > Admin > De-obligation > As-Is), so "the most steps any type needs" falls out of it.
   - Agreement PoP (OPS-6714) is covered automatically once it's added.
   - A mod retyped mid-flow already unskips steps through `join_active_contract_mod()` / `unskip_steps`.
   - Update the docstrings and comments that cite OPS-6513.
2. **Division Director approvals.** These already exist: approving the mod request creates the tracker, and the PRE_AWARD step holds the approval. Pre-Execution stays the PRE_AWARD row, so the validation rules, `contract_mod_is_frozen` and the step-number checks are unchanged. Only the wording changes.
3. **Frontend labels for mod trackers.**
   - Add a mod label map next to `PROCUREMENT_STEP_LABELS`, chosen through `isContractModTracker`.
   - Pass the label into `StepBuilderAccordion`. It formats the heading from `step_type` today, which can't produce "Review & Submit to Vendor".
   - Update the mod copy (`STEP_COPY.mod`) in steps 2, 3 and 5, and the Pre-Award wording mods show on the step 5 alerts, its request button and the `RequestPreAwardApproval` page. Steps 2–3 use the issue's step descriptions until UX gives copy.
   - Steps 2–3 ask only for completed by, date and notes (the issue's open-question fallback): mods hide the Draft Solicitation Date (step 2) and the solicitation period (step 3), and step 3 no longer needs those dates to complete.
   - Award trackers keep their accordion headings unchanged: the new `label` is passed on mod trackers only.
   - **Out of scope (follow-up):** agreement history titles ("Acquisition Planning Completed", "step 5 of the Procurement Tracker"), the Procurement Dashboard's step names and the Division Director's Pre-Award review card don't tell mods from awards today (pre-existing since OPS-6513), so they keep the award names.
4. **Alembic data migration** for active contract-mod trackers (a MODIFICATION action with a non-null `agreement_mod_id`):
   - Set EVALUATION to SKIPPED.
   - For mods that aren't MODIFIED_LOE, also set PRE_SOLICITATION and SOLICITATION to SKIPPED.
   - A step that's already COMPLETED stays COMPLETED (PR review), so the tracker still shows that work was done.
   - If the active step becomes skipped, move it to the next step that isn't skipped.
   - Change status only. Field data stays.
5. **Seed data.** Update the mod tracker in `backend/data_tools/data/agreements_and_blin_data.json5`; the As-Is mod on agreement 523 is used by the E2E and seed tests.
6. **Leave alone:** the new-award path (`create_with_steps` with no skips).

### Key Files

- `backend/models/procurement_workflow.py`: `skipped_step_types_for_mod`, mod tracker creation, freeze and Pre-Award checks
- `backend/models/procurement_tracker.py`: step enum, `create_with_steps`, `unskip_steps`
- `backend/ops_api/ops/services/contract_modification_edits.py`: `mod_type_for_edits`, `join_active_contract_mod` (retyping)
- `backend/ops_api/ops/services/contract_modification_requests.py`: DD approval that creates the tracker
- `backend/ops_api/ops/services/procurement_tracker_steps.py`: moving past skipped steps, the mod Pre-Award message
- `backend/ops_api/ops/validation/rules/procurement_tracker_step.py`: the Step-4-done check (accepts SKIPPED), DD authorization
- `backend/models/agreement_history.py`: history titles that say Acquisition Planning / Pre-Award / Award / step 5
- `backend/alembic/versions/`: new data migration (pattern: `2026_12_16_1200-7a1e5c9d3b20_apply_de_obligations_on_save.py`)
- `backend/data_tools/data/agreements_and_blin_data.json5`: seeded mod tracker
- `frontend/src/helpers/procurementTracker.helpers.js`: labels, order, `getRequiredStepTypes`
- `frontend/src/pages/agreements/details/AgreementProcurementTracker.jsx`: step rendering, `displayNumberOf`, `WIZARD_STEPS` fallback
- `frontend/src/components/Agreements/ProcurementTracker/StepBuilderAccordion/StepBuilderAccordion.jsx`: heading label
- `frontend/src/components/Agreements/ProcurementTracker/ProcurementTrackerStep{One..Six}/`: per-step mod copy
- `frontend/src/pages/agreements/pre-award-approval/` (`RequestPreAwardApproval`, `usePreAwardApprovalData`): Pre-Execution wording
- `frontend/src/pages/procurementDashboard/details/ProcurementDetails.jsx`, `ProcurementDetailsStep.jsx`: hard-coded 6 step names

### Testing Strategy

- **Backend pytest (main layer).**
  - `backend/ops_api/tests/ops/agreement/test_contract_mod_procurement_tracker.py`: replace `SKIPPED_FOR_AS_IS` with a parametrized mod-type → steps table: LOE gets 5; As-Is, Admin and De-obligation get 3; a combined mod gets the larger set; a new award keeps 6. Also cover:
    - moving from Modification Planning straight to Pre-Execution
    - a skipped step can't be updated
    - both DD checkpoints
    - retyping in procurement (Admin now gets 3; a 3-step mod that becomes LOE unskips 2–3)
  - Extend `test_mod_type_follows_the_bundled_edits` in `test_cor_change_awarded.py` with combined-type cases.
  - Update the `start_contract_modification` and `_cor_change` Gherkin feature tests.
  - Check `test_procurement_tracker_steps_schema.py`, `test_procurement_tracker_events.py` and `test_procurement_tracker_api.py` (6-step asserts should be award trackers).
- **Alembic migration test** under `backend/ops_api/tests/alembic/`, modeled on `test_apply_de_obligations_on_save_migration.py`: for each mod type, an existing mod tracker gets the new skip set, keeps its completed work, and moves its active step forward; award trackers come through untouched.
- **Frontend Vitest.**
  - `procurementTracker.helpers.test.js`: mod labels and order per type, and the no-tracker fallback.
  - `AgreementProcurementTracker.test.jsx`: the OPS-6513 mod block checks labels and "n of 5" / "n of 3" numbering, and award trackers still show 6.
  - `RequestPreAwardApproval.hooks.test.js`: Pre-Execution wording with step 4 always skipped.
- **E2E.** Update `frontend/cypress/e2e/contractModProcurementTracker.cy.js` only, with no new specs: new labels, the 3-step view, Admin now 3 steps (around line 180/241), and the move to Pre-Execution.
- **Expect breakage** in the tests above that assert 6 mod steps, `active_step_number == 5`, or Pre-Solicitation/Pre-Award labels on mods.

### Constraints

- **Prod check (2026-12-24): prod has no contract-mod trackers.** It has 177 trackers, all for awards, and 0 procurement actions linked to an `agreement_mod` (10 `agreement_mod` rows exist, none with a tracker). Query: `.claude/stories/6712-prod-check.sql`. So no prod data can be hidden today. Still ship the data migration, for dev and staging and for any mod started on prod before this deploys. A mod that is active at, or has data on, a step that becomes skipped keeps its data, and the migration moves its active step forward. Re-run the query right before release.
- Agreement PoP has no `ModType` yet (OPS-6714). The "not Modified LOE → 3 steps" rule covers it once it lands. Don't add the type here.
- NEW, AMOUNT_TBD and REPLACEMENT_AMOUNT_FINAL are never produced by `mod_type_for_edits`, so they need no rule.

## Beyond the ACs (confirm with UX, then document)

The ACs name the steps and their order only. These are calls we made that UX hasn't signed off on:

- **Pre-Award is called Pre-Execution everywhere a COR sees a mod's step.** That covers:
  - the step 5 button, alerts and tooltips
  - the request page: its title, instructions, In Review alert, changes-in-review alert and the Send to Approval tooltip
  - the success alert after sending ("Agreement Modification Sent to Pre-Execution Approval")
  - the agreement page's In Review banner, and the disabled Edit button's tooltip while it's in review and once approval locks it
  - the Request Award Approval page's "not completed" alert, which names Pre-Execution instead of "Step 5"
  - the request page's cancel and leave-without-saving modal ("cancel your pre-execution request?", "Cancel Pre-Execution")
  - the requester's notifications ("Modification Pre-Execution Approved" / "Modification Pre-Execution Declined" and their messages)

  Award trackers keep Pre-Award.
- **Mod instructions for Review & Submit to Vendor and Clarification & Review** are our wording of the issue's step descriptions. The two checkbox labels are ours too:
  - "The modification package has been reviewed and sent to the vendor"
  - "The vendor's questions have been answered and any edits to the modification package have been made"
- **Fields hidden on mods.** Review & Submit to Vendor has no Draft Solicitation Date, and Clarification & Review has no Solicitation Period dates, so a mod can complete that step without dates. Both steps keep who completed it, the date completed and notes, per the issue's open question.
- **Mod accordion headings use the hyphenated labels** ("Pre-Execution"). Award headings keep their old unhyphenated form ("Pre Award").

Left as award wording (not changed here, worth asking UX about):
- The Division Director's review page ("Approval for Pre-Award", its checkbox and the Approve Pre-Award button)
- The Division Director's "Pre-Award Approval Request" notification
- Agreement history titles and the Procurement Dashboard
- Modification Planning's instructions and checkbox, which still describe the initial acquisition package and HCAS
- The "Procurement Tracker For Modifications Is Coming Soon" banner, which still shows above a working mod tracker
- Execution (step 6) still says "Request Award Approval", "Award Approval Status" and "signed award", like the OPS-6513 mod copy and the "Modification Award Approval In Review" banner. We didn't invent "Execution Approval" wording.
- The agreements list's locked Edit tooltip ("completed Pre-Award Approval"): the list doesn't know which rows are contract mods

## Verification Plan

One row per AC, in AC order. `/finish-story` walks this table to capture proof for the PR. All UI rows start on a fresh seed.

| AC | Proof | Role | Starting record | Steps → expected result |
|----|-------|------|-----------------|-------------------------|
| 1 | UI | System Owner | agreement ID 533, Modified LOE mod in procurement (new seed, below) | Open agreement 533 → Procurement Tracker tab → the step indicator reads Modification Planning, Review & Submit to Vendor, Clarification & Review, Pre-Execution, Execution, in that order |
| 2 | UI | System Owner | agreement ID 533 (as AC 1) | Same page as AC 1 → 5 step accordions, each numbered "of 5"; no Pre-Solicitation, Solicitation or Evaluation step shows |
| 3 | UI | System Owner | agreement ID 523, seeded As-Is mod in procurement | Open agreement 523 → Procurement Tracker tab → the step indicator reads Modification Planning, Pre-Execution, Execution, numbered 1–3 "of 3". Admin and De-obligation are proven by the parametrized mod-type test in `test_contract_mod_procurement_tracker.py` |
| 4 | Test only | — | — | Parametrized combined-type cases in `test_mod_type_follows_the_bundled_edits` (`backend/ops_api/tests/ops/agreement/test_cor_change_awarded.py`): De-obligation + Modified LOE → 5 steps, As-Is + Admin → 3 steps |
| 5 | UI | System Owner, then Division Director | agreement ID 523, seeded As-Is mod at Modification Planning | As System Owner: complete Modification Planning (completed by, date, notes) → the tracker moves straight to Pre-Execution → request approval. Sign in as Division Director → open the approval request → Approve → Pre-Execution shows as approved. The approval before the tracker starts is covered by `test_declining_a_mod_starts_no_tracker` and the approval tests in `test_contract_mod_procurement_tracker.py` |
| 6 | Test only | — | — | New migration test under `backend/ops_api/tests/alembic/` (modeled on `test_apply_de_obligations_on_save_migration.py`): an existing mod tracker of each type gets the new skipped steps, keeps its completed step data, and its active step moves forward |
| 7 | UI | System Owner | agreement ID 28, new award in procurement | Open agreement 28 → Procurement Tracker tab → the step indicator still reads Acquisition Planning, Pre-Solicitation, Solicitation, Evaluation, Pre-Award, Award, numbered "of 6" |

**Seed data to add:** one Awarded contract with a Modified LOE mod in procurement, for AC 1–2. In `backend/data_tools/data/agreements_and_blin_data.json5`, modeled on CONTRACT #532 and agreement_mod 1 / procurement action 117:
- agreement 533 "CONTRACT #533: Modified LOE Mod Tracker Test Contract (OPS-6712)", with services component 78 and Obligated budget line 90019
- `agreement_mod` id 2, `mod_type: "MODIFIED_LOE"`
- procurement actions 127 (its initial award) and 128 (`MODIFICATION`, `agreement_mod_id: 2`)
- a `default_procurement_tracker` row (auto-increment id 19) and its 6 step rows, with EVALUATION SKIPPED and step 1 ACTIVE

No open PR changes seed data (checked 2026-12-24), so these IDs are free. Check again before committing. E2E specs that count agreements, trackers or mods may need updating: grep `frontend/cypress/e2e/` for agreement-list totals and the Procurement Dashboard counts.

## Proof

Review: `/ops-pr-review local` → NOT BLOCKING after 0 fix rounds (full review at 5cc6cb309 on 2026-12-25, delta review of 578d8b5c4 on 2026-12-25; 741825fce adds only the tests that delta asked for)
Tested at: 741825fce
Plan fingerprint: b82a1d96e4cae2dc7de3cfee7342b74934e6e4be
Captures: /Users/josbell/Dev/OPRE-OPS/.claude/worktrees/init-story-6712-447a17/.playwright-mcp/finish-story-6712/ (git-ignored, not committed)

| AC | Result | Evidence |
|----|--------|----------|
| 1 | PASS | /Users/josbell/Dev/OPRE-OPS/.claude/worktrees/init-story-6712-447a17/.playwright-mcp/finish-story-6712/ac1-before.png, /Users/josbell/Dev/OPRE-OPS/.claude/worktrees/init-story-6712-447a17/.playwright-mcp/finish-story-6712/ac1-after.png: agreement 533's step indicator reads Modification Planning, Review & Submit to Vendor, Clarification & Review, Pre-Execution, Execution |
| 2 | PASS | /Users/josbell/Dev/OPRE-OPS/.claude/worktrees/init-story-6712-447a17/.playwright-mcp/finish-story-6712/ac2-after.png: 5 accordions "1 of 5 Modification Planning" … "5 of 5 Execution"; no Pre-Solicitation, Solicitation or Evaluation step on the page |
| 3 | PASS | /Users/josbell/Dev/OPRE-OPS/.claude/worktrees/init-story-6712-447a17/.playwright-mcp/finish-story-6712/ac3-before.png, /Users/josbell/Dev/OPRE-OPS/.claude/worktrees/init-story-6712-447a17/.playwright-mcp/finish-story-6712/ac3-after.png: agreement 523 (As-Is) reads Modification Planning, Pre-Execution, Execution, numbered 1–3 "of 3" |
| 4 | PASS | `test_mod_type_follows_the_bundled_edits` (7 cases) and `test_a_combined_mod_goes_through_the_most_steps_its_types_need` (5 cases: combinations with Modified LOE → 5 steps, the rest → 3) passed |
| 5 | PASS | /Users/josbell/Dev/OPRE-OPS/.claude/worktrees/init-story-6712-447a17/.playwright-mcp/finish-story-6712/ac5-before.png, /Users/josbell/Dev/OPRE-OPS/.claude/worktrees/init-story-6712-447a17/.playwright-mcp/finish-story-6712/ac5-step1-completed.png, /Users/josbell/Dev/OPRE-OPS/.claude/worktrees/init-story-6712-447a17/.playwright-mcp/finish-story-6712/ac5-requested.png, /Users/josbell/Dev/OPRE-OPS/.claude/worktrees/init-story-6712-447a17/.playwright-mcp/finish-story-6712/ac5-dd-review.png, /Users/josbell/Dev/OPRE-OPS/.claude/worktrees/init-story-6712-447a17/.playwright-mcp/finish-story-6712/ac5-after.png: as System Owner, completing Modification Planning moved the tracker straight to "2 of 3 Pre-Execution"; Request Pre-Execution Approval → Send to Approval showed "Agreement Modification Sent to Pre-Execution Approval"; as Division Director, Review Request from the notification → Approve. The DB shows PRE_AWARD `pre_award_approval_status = APPROVED`. The step still shows "In Review for Pre-Execution Approval" until the Budget Team approves the requisition (existing flow, same as award trackers; open question on the issue), so the plan's "shows as approved" wording is one step ahead |
| 6 | PASS | `test_contract_mod_tracker_five_steps_migration.py`: 9 tests passed (each mod type and active step, entered data and start dates kept, version rows match, As-Is unchanged, award and completed trackers untouched) |
| 7 | PASS | /Users/josbell/Dev/OPRE-OPS/.claude/worktrees/init-story-6712-447a17/.playwright-mcp/finish-story-6712/ac7-before.png, /Users/josbell/Dev/OPRE-OPS/.claude/worktrees/init-story-6712-447a17/.playwright-mcp/finish-story-6712/ac7-after.png: agreement 28 still reads Acquisition Planning, Pre-Solicitation, Solicitation, Evaluation, Pre-Award, Award, "1 of 6" … "6 of 6" with the old "Pre Solicitation"/"Pre Award" headings |
