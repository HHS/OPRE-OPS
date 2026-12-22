---
issue: 6674
branch: OPS-6674/history-every-save
---

# Agreement history shows every saved change, not only the latest

## Goal

Make sure an awarded agreement's History tab shows one entry per saved budget line amount change and per saved de-obligation, so reviewers can see how obligated amounts got where they are. Also make sure the original obligated amount and the de-obligated amount are visible wherever a de-obligation shows up. The mod card keeps updating its single record and does not list each save (decided in the issue).

## Acceptance Criteria

- [x] Each save of a budget line amount change produces its own history entry. Changing an amount three times produces three entries.
- [x] The same is true for de-obligations: each saved de-obligation produces its own history entry.
- [x] After a de-obligation is saved, the original obligated amount and the amount de-obligated are viewable on the line's details, the modification record, and the agreement history.

## Technical Details

### Approach

Investigation found that most of this already works. The work is mainly tests, plus two small fixes.

- **History is already one entry per save.** "Last edit wins" applies only to the pending `ContractModificationEdit` row (the mod card), via `record_direct_edit` / `_merge_into_pending` and `record_de_obligation_request`. History tab rows come separately from OpsEvents:
  - Every BLI PATCH/PUT and every edit-bundle save of a tracked awarded line emits `UPDATE_BLI`. `create_bli_update_history_events` then writes a "Change to Amount" entry from the line's real old→new values.
  - Every de-obligation POST emits `SUBMIT_DE_OBLIGATION`, which `_de_obligation_history_event` turns into a "De-obligation Saved" or "De-obligation Removed" entry.
  - Neither `AgreementHistoryService.get` nor `AgreementHistoryPanel.jsx` collapses entries.
- **Fix 1, dedup drops real repeat saves (AC1/AC2). Done.** `add_history_events` (`backend/models/agreement_history.py`) skipped any entry whose `history_type` and `history_message` matched an entry from the last 60 seconds, even one from a different save. So A→B, B→A, A→B within a minute lost the third entry, and so did putting a de-obligation back to an earlier amount.
  - Decision (2026-12-21, developer): an entry is a duplicate only when it comes from the same `ops_event_id`, or when either entry has no event id. This reverses John DeAngelis's Dec 2025 cross-event rule (commit 9c1fc497f). His test `test_add_history_events_deduplicates_with_different_ops_event_ids` was replaced with a test that keeps both entries, plus a same-event test that still drops the repeat.
  - The same commit fixed a MessageBus bug that handled events more than once. The same-event check still covers that.
  - Nothing else in ops_api or data_tools relied on cross-event dedup. Mention the reversal to John in the PR.
- **AC3 is already met; no code change.** The parent issue (HHS/OPRE-OPS#6489, assumption A1) names the line's details, the modification record (the Award & Modification History entry) and history as the places that show the original amount. All three already show both amounts and have tests: `BLIRow.jsx`, `_de_obligation_totals_by_mod` → `awardModificationHistory.helpers.js`, and `_de_obligation_history_event`.
  - The in-progress edit card follows the Figma design (From/To only) and isn't one of those places. Adding amounts to it would be an unrequested design change, so the "known gap" test in `ContractModificationEditCard.test.jsx` stays as it is.

- **Record the previous amount on each de-obligation event (decided 2026-12-21).**
  - In the `SUBMIT_DE_OBLIGATION` handler (`ops/resources/budget_line_items.py`), add `previous_de_obligation_amount` to `event_details`. It is the current mod's pending edit's `new_value` before `submit_de_obligation` overwrites it, or 0 when this save starts a new edit, including the first save in a later mod.
  - Read it from the current mod's edit (`_current_de_obligation_edit`), not the line's `total_de_obligated_amount`. Otherwise the first save in mod 2 would compare against mod 1's amount.
  - Users see no change: the history message wording stays as it is for now.
  - Why: history messages are stored as text when written, so saves made before this field exists could never be described as "from $X to $Y". With it recorded, any wording UX picks is a one-function change to `_de_obligation_history_event`.

### Key Files

- backend/models/agreement_history.py (`add_history_events` dedup, history event builders)
- backend/ops_api/ops/services/contract_modification_edits.py (`record_direct_edit`, `record_de_obligation_request`)
- backend/ops_api/ops/services/budget_line_items.py (`_apply_awarded_direct_edit`)
- backend/ops_api/ops/resources/budget_line_items.py (`UPDATE_BLI` / `SUBMIT_DE_OBLIGATION` events)
- backend/ops_api/ops/services/agreement_edit_bundle.py (queues `UPDATE_BLI` for tracked awarded lines)
- backend/ops_api/ops/schemas/contract_modification_edits.py (serialized original/de-obligated totals)
- backend/ops_api/ops/services/agreement_award_history.py (completed mod record totals)
- frontend/src/helpers/contractModificationEdits.helpers.js (`getContractModificationEditTerms`)
- frontend/src/components/Agreements/ContractModificationEdits/ContractModificationEditCard.jsx
- frontend/src/components/BudgetLineItems/BudgetLinesTable/BLIRow.jsx
- frontend/src/helpers/awardModificationHistory.helpers.js
- frontend/src/components/Agreements/AgreementDetails/AgreementHistoryPanel.jsx

### Testing Strategy

Backend integration tests (pytest, `loaded_db` + `basic_user_auth_client`) carry AC1 and AC2. Frontend unit tests carry the AC3 mod-card gap.

- **AC1:** in `backend/ops_api/tests/ops/agreement/test_contract_modification_edits.py`:
  - Model the setup on `test_amount_edit_on_awarded_agreement_is_recorded_with_who_when_what`.
  - PATCH the amount three times and assert three `BUDGET_LINE_ITEM_UPDATED` `AgreementHistory` entries in order, each with its own from/to. Also assert exactly one pending `ContractModificationEdit`, as `test_consecutive_edits_on_the_same_field_merge_into_one_row` does.
  - Cover the edit-bundle path too.
  - Include an A→B→A→B case within a minute to cover Fix 1.
- **AC2:** in `backend/ops_api/tests/ops/budget_line_items/test_de_obligation.py`:
  - Model on `test_save_and_clear_write_agreement_history` and `test_repeat_edit_corrects_the_edit_in_place_and_applies_the_difference`.
  - Call `_submit_de_obligation` three times and assert three "De-obligation Saved" rows and one edit row with the same id.
  - Include a repeat of the same amount.
  - Assert `previous_de_obligation_amount` on each `SUBMIT_DE_OBLIGATION` `OpsEvent`: 0, then 100k, then 150k. In the second-mod test (`test_a_second_de_obligation_shows_the_true_original_and_running_total_not_the_remaining_amount`), assert that the first save in mod 2 records 0, not mod 1's 100k.
- **AC3, history:** in the AC2 test, assert each message includes the original obligated amount and the de-obligated amount, like `test_a_second_de_obligation_shows_the_true_original_and_running_total_not_the_remaining_amount`.
- **AC3, modification record:** existing tests in `test_agreement_award_history_service.py` and `test_de_obligation.py` already cover this. No frontend change.
- **AC3, line details:** `BLIRow.test.jsx` (de-obligation describe block) already covers this. Extend it only if the display changes.
- **E2E:** optional. If wanted, extend `frontend/cypress/e2e/reviewContractModificationFromList.cy.js` to save a de-obligation twice and check for two History entries. Don't add a new spec.

### Constraints

- The mod card must keep updating its single existing record and must not list each save (answered in the issue).
- Don't add the `needs UX/UI review` label. Check the work with the parent issue's (HHS/OPRE-OPS#6489) dev owner instead.
- Waiting on UX, not blocking this story: how a corrected de-obligation should read in history. Today, saving $100 then $150 reads as two separate de-obligations.
  - Options presented: A, keep today's wording; B, "De-obligation Updated … changed from $X to $Y" (recommended); C, a total with the previous amount; D, show the difference.
  - Not shown anywhere in history: the line's total de-obligated across mods.
  - This story only records the previous amount on the event. Change the message wording only once UX has answered.
