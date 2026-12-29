---
issue: 6714
branch: OPS-6714/agreement-pop-modification
---

# Services component changes start an Agreement PoP modification

## Goal

Treat services component (SC) add, delete and period-of-performance date changes on an awarded agreement as a new "Agreement PoP" modification type instead of Modified Level of Effort, so these mods skip the vendor steps. Any budget line change still makes the mod Modified LOE.

## Acceptance Criteria

- [ ] Adding a services component, deleting one, or changing a services component's period of performance dates on an awarded agreement makes an Agreement PoP modification, when no budget line amounts change.
- [ ] An Agreement PoP modification goes through Modification Planning, Pre-Execution and Execution.
- [ ] Adding a new services component together with moving a budget line from Draft to Planned is still a Modified Level of Effort modification, and goes through all 5 steps.
- [ ] An Agreement PoP change combined with a type that needs more steps, such as Modified Level of Effort, goes through the larger number of steps.
- [ ] Everywhere OPS shows a modification's type, this type shows as "Agreement PoP".
- [ ] The modification card for these changes looks the same as today's card (Requested by, Modification Type, SC, Change To, From, To), with "Agreement PoP" as the Modification Type instead of "Modified Level of Effort".

## Technical Details

### Approach

OPS has two type levels. The edit type (`ModificationEditType`) is what the cards and For Review tags show. The mod type (`ModType`, on `agreement_mod`) is set by `mod_type_for_edits()` and decides which tracker steps are skipped. Agreement PoP needs a value at both levels.

1. **Enums.** Add `AGREEMENT_POP` to `ModType` (`backend/models/agreements.py`) and `ModificationEditType` (`backend/models/contract_modification_edits.py`).
2. **Classification.** In `ContractModificationEditService` (`backend/ops_api/ops/services/contract_modification_edits.py`):
   - Pass `modification_type=AGREEMENT_POP` from `record_services_component_add`, `record_services_component_edit` (`period_start` / `period_end`) and `record_services_component_delete`. All three go through `_add_direct_edit`, which defaults to MODIFIED_LOE today.
   - In `create_from_approved_change_request` (hard-codes MODIFIED_LOE, around line 189), use AGREEMENT_POP when the edit has a `services_component_id` and no `budget_line_item_id`.
   - Rank `mod_type_for_edits` as **Modified LOE > Agreement PoP > Admin > De-obligation > As-Is**, and update its docstring.
     - Decided: PoP outranks Admin. Both are 3-step types, so this only changes the label on a PoP + COR-change mod. It matches how De-obligation never relabels a mod that has other edits.
3. **Steps need no new code (AC 2, 4).** 6712 makes every mod type except MODIFIED_LOE skip Review & Submit to Vendor and Clarification & Review. Do **not** touch `skipped_step_types_for_mod` in `procurement_workflow.py`. 6712 owns it. A PoP mod that later gets an LOE edit is retyped and unskips steps 2–3 through `join_active_contract_mod` / `unskip_steps`.
4. **AC 3 holds already.** Draft→Planned is a MODIFIED_LOE `status` edit, and LOE outranks PoP. The SC-add edit in that bundle becomes Agreement PoP, but the mod is Modified LOE.
5. **Alembic migration.** One migration that runs `op.sync_enum_values` on `modtype` (`agreement_mod` and `agreement_mod_version`) and `modificationedittype` (`contract_modification_edit` and its version table).
   - Patterns: `2026_11_24_1200-d4f6a8b3c7e2_add_de_obligation_approval_support.py` and `2026_11_18_1200-ceb87e4d5c89_add_de_obligation_support.py`.
   - Decided: also retype **pending** SC edits (`agreement_mod_id IS NULL AND services_component_id IS NOT NULL AND budget_line_item_id IS NULL`) to AGREEMENT_POP. Leave `agreement_mod.mod_type` on existing mods alone, since prod has no mod trackers (6712's prod check). Downgrade maps them back to MODIFIED_LOE.
6. **Labels (AC 5, 6).**
   - `frontend/src/helpers/utils.js`: `modificationEditType` map gets `AGREEMENT_POP: "Agreement PoP"`. This feeds the edit card's Modification Type through `contractModificationEdits.helpers.js`.
   - `ContractModificationReviewCard.jsx`: `EDIT_TYPE_LABEL` gets the entry after MODIFIED_LOE (the list also sets tag order).
   - The card layout itself doesn't change.
7. **API docs.** Add the value to the `modification_type`, edit type and `ModType` enums in `backend/openapi.yml`, and to the `resources/contract_modification_edits.py` docstring.

### Key Files

- `backend/models/agreements.py`: `ModType` enum
- `backend/models/contract_modification_edits.py`: `ModificationEditType` enum
- `backend/ops_api/ops/services/contract_modification_edits.py`: SC record methods, change-request approval path, `mod_type_for_edits`
- `backend/alembic/versions/<new>`: enum sync and pending SC edit retype
- `backend/openapi.yml`: enum values and descriptions
- `backend/ops_api/ops/resources/contract_modification_edits.py`: docstring
- `frontend/src/helpers/utils.js`: `modificationEditType` label map
- `frontend/src/components/ChangeRequests/ContractModificationReviewCard/ContractModificationReviewCard.jsx`: For Review tags
- Read only: `frontend/src/helpers/contractModificationEdits.helpers.js`, `ContractModificationEditCard.jsx`, `services/services_component.py`, `services/change_requests.py`

### Testing Strategy

- **Backend pytest (main layer). Extend existing files.**
  - `tests/ops/agreement/test_services_component_change_requests.py`: assert AGREEMENT_POP on SC add, period edit and delete (`test_sc_added_after_award_applies_directly`, `test_period_edit_on_awarded_agreement_applies_and_is_tracked_per_field`, `test_bundle_period_edit_is_tracked_and_number_change_rejected`, the add-then-delete test). Add one test that deleting an empty SC is tracked as Agreement PoP. For AC 3, `test_draft_to_planned_on_pending_sc_applies_the_sc_addition_too` asserts the SC edit is AGREEMENT_POP and the `status` edit is MODIFIED_LOE.
  - `test_cor_change_awarded.py`: a **new** parametrized test for the PoP ranking (PoP → PoP; PoP + LOE → LOE; PoP + Admin → PoP; PoP + De-obligation → PoP). Keep it separate from `test_mod_type_follows_the_bundled_edits`, which 6712 also edits.
  - `test_contract_mod_procurement_tracker.py`: add `(ModType.AGREEMENT_POP, <3-step skip set>)` to 6712's parametrized mod-type → steps test, PoP + LOE → 5 to its combined-type test, and one API-level test: SC period edit → submit → DD approves → mod_type AGREEMENT_POP with a 3-step tracker (model: `test_approving_an_as_is_mod_skips_steps_2_to_4`). These tests exist only on 6712's branch.
  - Update existing asserts that expect MODIFIED_LOE on SC edits (`test_contract_modification_edits.py`, `test_start_contract_modification.py`, `test_contract_modification_requests.py`).
- **Alembic migration test** in `backend/ops_api/tests/alembic/`, modeled on `test_one_pending_direct_edit_per_sc_field_migration.py`: pending SC edits become AGREEMENT_POP, budget line edits stay MODIFIED_LOE, edits already on a mod are untouched, and downgrade reverts.
- **Frontend Vitest + RTL.**
  - `contractModificationEdits.helpers.test.js`: SC create, delete and period terms show "Agreement PoP".
  - `ContractModificationEditCard.test.jsx`: the OPS-3268 period block shows Requested by, Modification Type "Agreement PoP", SC, Change To, From, To.
  - `ContractModificationReviewCard.test.jsx`: the tag shows, in order.
- **Cypress:** no new spec. 6712 owns `contractModProcurementTracker.cy.js`. Only touch it if an existing assertion on an SC card's "Modified Level of Effort" breaks.

### Constraints

- **Depends on 6712: merged** (PR 6719, 2026-12-29). The branch is rebased onto it. The migration follows `b6d2e9f41a73`, and the tracker tests have Agreement PoP rows.
- **Files 6712 owns. Don't edit them here:**
  - `procurement_workflow.py` (`skipped_step_types_for_mod`). Its comment already names Agreement PoP.
  - `agreements_and_blin_data.json5`: no seed changes in this story.
  - `contractModProcurementTracker.cy.js`
  - the procurement tracker step components and helpers
- **6674 is merged** (PR 6709), so it can't conflict.
- Open PRs that change seed data: none (checked 2026-12-25). This story adds no seed records.
- Shared but low risk: 6712 lists `contract_modification_edits.py` as a key file but hasn't changed it. 6712 doesn't touch `utils.js` or `ContractModificationReviewCard.jsx`.

## Verification Plan

All UI rows need `ENABLE_MODIFIED_LOE_EDITS=true` and a fresh seed. Capture in this order, since the rows build on each other: AC 1 → 6 → 2 up to Send to Approval → 5 → 2's approval → 3. System Owner isn't a superuser, so its edits are tracked. Power User's aren't. Don't use agreement 523: its seeded LOE mod would absorb new edits.

| AC | Proof | Role | Starting record | Steps → expected result |
|----|-------|------|-----------------|-------------------------|
| 1 | UI | System Owner | agreement ID 532 (SC 77, no pending edits); agreement ID 524 (empty SC 63) | `/agreements/532` → SCs & Budget Lines → Edit → change SC 77's PoP end date → Save → Award & Modifications tab → card shows Modification Type "Agreement PoP". Then add an SC with no budget lines → "Agreement PoP" card. On `/agreements/524`, delete empty SC 63 → "Agreement PoP" card |
| 2 | UI | System Owner, then Division Director | agreement ID 532 after AC 1's date edit | Start Modification → Send to Approval → as Division Director, `/agreements/532/review-modification` → Approve → as System Owner, Procurement Tracker tab shows Modification Planning, Pre-Execution, Execution, numbered 1–3 "of 3" |
| 3 | UI | System Owner, then Division Director | agreement ID 524 after AC 1's SC 63 delete (532 has a mod in procurement by then) | Add an SC with a Draft budget line → change the line to Planned → Save → Award & Modifications shows an SC-add card ("Agreement PoP") and a Status card ("Modified Level of Effort") → Start Modification → DD approves → tracker shows all 5 steps. Backed by `test_draft_to_planned_on_pending_sc_applies_the_sc_addition_too` |
| 4 | Test only | — | — | In `backend/ops_api/tests/ops/agreement/test_cor_change_awarded.py`: the PoP + LOE → MODIFIED_LOE rows of `test_agreement_pop_mod_type_is_outranked_only_by_modified_loe`, and the PoP + LOE → 5 steps row of `test_a_combined_mod_goes_through_the_most_steps_its_types_need` |
| 5 | UI | System Owner, then Division Director | agreement ID 532 after AC 1, sent to approval | "Agreement PoP" shows on the Award & Modifications cards, the Start Modification preview, the DD's `/agreements/532/review-modification` cards, and the For Review card tag at `/agreements?filter=change-requests` |
| 6 | UI | System Owner | agreement ID 532 after AC 1 | Award & Modifications tab → the SC 77 card reads Requested by, Modification Type "Agreement PoP", SC, Change To "PoP-End", From, To, laid out the same as today. Test: `ContractModificationEditCard.test.jsx` |

**Seed data to add:** None. Existing seed data covers every UI row (agreements 532 and 524). Deleting SC 63 uses up 524's empty-SC scenario until the next reseed. If a seeded PoP mod is wanted later, use IDs above 6712's: agreement ≥534, SC ≥79, agreement_mod ≥3, procurement action ≥129, BLI ≥90020.

## Proof

Review: `/ops-pr-review` → NOT BLOCKING after 0 fix rounds (2026-12-29)
Tested at: b55e5e4f4
Plan fingerprint: 12d915595473c7c9b00499b588596d4c83abbf87
Captures: /Users/josbell/Dev/OPRE-OPS/.claude/worktrees/story-6714-init-b65632/.playwright-mcp/finish-story-6714/ (git-ignored, not committed)

| AC | Result | Evidence |
|----|--------|----------|
| 1 | PASS | /Users/josbell/Dev/OPRE-OPS/.claude/worktrees/story-6714-init-b65632/.playwright-mcp/finish-story-6714/ac1-before.png, /Users/josbell/Dev/OPRE-OPS/.claude/worktrees/story-6714-init-b65632/.playwright-mcp/finish-story-6714/ac1-after-pop-edit.png, /Users/josbell/Dev/OPRE-OPS/.claude/worktrees/story-6714-init-b65632/.playwright-mcp/finish-story-6714/ac1-after-sc-add.png: on 532, the SC 77 PoP-End edit and the Option Period 2 add each show Modification Type "Agreement PoP". /Users/josbell/Dev/OPRE-OPS/.claude/worktrees/story-6714-init-b65632/.playwright-mcp/finish-story-6714/ac1-before-524.png, /Users/josbell/Dev/OPRE-OPS/.claude/worktrees/story-6714-init-b65632/.playwright-mcp/finish-story-6714/ac1-after-sc-delete-524.png, /Users/josbell/Dev/OPRE-OPS/.claude/worktrees/story-6714-init-b65632/.playwright-mcp/finish-story-6714/ac1-sc-delete-524-snapshot.yml: on 524, the SC 63 delete shows "Agreement PoP" / "Delete SC" |
| 2 | PASS | /Users/josbell/Dev/OPRE-OPS/.claude/worktrees/story-6714-init-b65632/.playwright-mcp/finish-story-6714/ac2-after-tracker.png: after DD approval, 532's tracker shows Modification Planning, Pre-Execution, Execution as "1 of 3" to "3 of 3" |
| 3 | PASS | /Users/josbell/Dev/OPRE-OPS/.claude/worktrees/story-6714-init-b65632/.playwright-mcp/finish-story-6714/ac3-before.png, /Users/josbell/Dev/OPRE-OPS/.claude/worktrees/story-6714-init-b65632/.playwright-mcp/finish-story-6714/ac3-cards.png: on 524, Option Period 9 add shows "Agreement PoP" and BL 16109 Draft → Planned shows "Modified Level of Effort". /Users/josbell/Dev/OPRE-OPS/.claude/worktrees/story-6714-init-b65632/.playwright-mcp/finish-story-6714/ac3-after-tracker.png: after DD approval, the tracker shows all 5 steps ("1 of 5" to "5 of 5"). `test_draft_to_planned_on_pending_sc_applies_the_sc_addition_too` passed |
| 4 | PASS | `test_agreement_pop_mod_type_is_outranked_only_by_modified_loe` and `test_a_combined_mod_goes_through_the_most_steps_its_types_need` in `test_cor_change_awarded.py`: 14 passed |
| 5 | PASS | "Agreement PoP" on the Award & Modifications cards (/Users/josbell/Dev/OPRE-OPS/.claude/worktrees/story-6714-init-b65632/.playwright-mcp/finish-story-6714/ac1-after-pop-edit.png), the Start Modification preview (/Users/josbell/Dev/OPRE-OPS/.claude/worktrees/story-6714-init-b65632/.playwright-mcp/finish-story-6714/ac5-start-mod-preview.png, /Users/josbell/Dev/OPRE-OPS/.claude/worktrees/story-6714-init-b65632/.playwright-mcp/finish-story-6714/ac5-start-mod-preview-snapshot.yml), the DD review page (/Users/josbell/Dev/OPRE-OPS/.claude/worktrees/story-6714-init-b65632/.playwright-mcp/finish-story-6714/ac5-dd-review.png, /Users/josbell/Dev/OPRE-OPS/.claude/worktrees/story-6714-init-b65632/.playwright-mcp/finish-story-6714/ac5-dd-review-snapshot.yml) and the For Review tag (/Users/josbell/Dev/OPRE-OPS/.claude/worktrees/story-6714-init-b65632/.playwright-mcp/finish-story-6714/ac5-for-review-tag.png, /Users/josbell/Dev/OPRE-OPS/.claude/worktrees/story-6714-init-b65632/.playwright-mcp/finish-story-6714/ac5-for-review-snapshot.yml) |
| 6 | PASS | /Users/josbell/Dev/OPRE-OPS/.claude/worktrees/story-6714-init-b65632/.playwright-mcp/finish-story-6714/ac1-after-pop-edit.png, /Users/josbell/Dev/OPRE-OPS/.claude/worktrees/story-6714-init-b65632/.playwright-mcp/finish-story-6714/ac1-ac6-pop-edit-snapshot.yml: the card reads Requested by System Owner, Modification Type "Agreement PoP", SC Base Period 1, Change To PoP-End, From June 13, 2045, To September 30, 2045. `ContractModificationEditCard.test.jsx`: 6 passed |
