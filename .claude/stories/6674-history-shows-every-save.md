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
- [x] After a de-obligation is saved, the original obligated amount and the amount de-obligated are viewable on the line's details and the modification record~~, and the agreement history~~. _The agreement history shows each save's de-obligated amount and the line's new total instead, per UX (2026-12-22)._

## Technical Details

### Approach

Investigation found that most of this already works. The work is mainly tests, plus two small fixes.

- **History is already one entry per save.** "Last edit wins" applies only to the pending `ContractModificationEdit` row (the mod card), via `record_direct_edit` / `_merge_into_pending` and `record_de_obligation_request`. History tab rows come separately from OpsEvents:
  - Every BLI PATCH/PUT and every edit-bundle save of a tracked awarded line emits `UPDATE_BLI`. `create_bli_update_history_events` then writes a "Change to Amount" entry from the line's real old→new values.
  - Every de-obligation POST emits `SUBMIT_DE_OBLIGATION`, which `_de_obligation_history_event` turns into a "Change to Amount" entry (UX's format, below).
  - Neither `AgreementHistoryService.get` nor `AgreementHistoryPanel.jsx` collapses entries.
- **Fix 1, dedup drops real repeat saves (AC1/AC2). Done.** `add_history_events` (`backend/models/agreement_history.py`) skipped any entry whose `history_type` and `history_message` matched an entry from the last 60 seconds, even one from a different save. So A→B, B→A, A→B within a minute lost the third entry, and so did putting a de-obligation back to an earlier amount.
  - Decision (2026-12-21, developer): an entry is a duplicate only when it comes from the same `ops_event_id`, or when either entry has no event id. This reverses John DeAngelis's Dec 2025 cross-event rule (commit 9c1fc497f). His test `test_add_history_events_deduplicates_with_different_ops_event_ids` was replaced with a test that keeps both entries, plus a same-event test that still drops the repeat.
  - The same commit fixed a MessageBus bug that handled events more than once. The same-event check still covers that.
  - Nothing else in ops_api or data_tools relied on cross-event dedup. Mention the reversal to John in the PR.
- **AC3 is met; the history part was struck from it (2026-12-22).** The parent issue (HHS/OPRE-OPS#6489, assumption A1) names the line's details, the modification record (the Award & Modification History entry) and history as the places that show the original amount. The first two show both amounts and have tests: `BLIRow.jsx`, and `_de_obligation_totals_by_mod` → `awardModificationHistory.helpers.js`.
  - History follows UX's message, which has no original obligated amount (see the next section). AC3's "and the agreement history" was struck on both HHS/OPRE-OPS#6674 and the parent HHS/OPRE-OPS#6489, with a note saying what history shows instead.
  - The in-progress edit card follows the Figma design (From/To only) and isn't one of those places. Adding amounts to it would be an unrequested design change, so the "known gap" test in `ContractModificationEditCard.test.jsx` stays as it is.

- **Record the previous amount on each de-obligation event (decided 2026-12-21).**
  - `submit_de_obligation` (`ops/services/budget_line_items.py`) returns the current mod's de-obligated amount from before the save, read after its row and agreement locks so a concurrent save can't make it stale. It is 0 when this save starts a new edit, including the first save in a later mod. The `SUBMIT_DE_OBLIGATION` handler (`ops/resources/budget_line_items.py`) records it in `event_details` as `previous_de_obligation_amount`. Don't read it in the resource: that happens before the locks.
  - `_de_obligation_history_event` writes no entry when `previous_de_obligation_amount` equals the requested amount (0 for a clear), such as a retry re-sending a de-obligation that already saved. This matches budget line updates, where a save with no changes writes no entry.
  - A de-obligation save that changes only the description writes no entry either. That's intended: UX confirmed (2026-12-24) that the history tracks de-obligated amounts, so this isn't a gap to fix.
  - Read it from the current mod's edit (`_current_de_obligation_edit`), not the line's `total_de_obligated_amount`. Otherwise the first save in mod 2 would compare against mod 1's amount.

- **History message follows UX (decided 2026-12-22).** Each save shows how much it changed the de-obligation and the line's new amount, matching UX's mockup:
  - "Tia Brown de-obligated $100,000.00 from BL 16001 making the new total $400,000.00. This is a modification of the awarded agreement." (On 2026-12-23 UX dropped "obligated" before "BL" and changed the closing sentence; it was "This agreement is awarded and will require a contract modification in order to make changes final.")
  - Entering $10,000, then $5,000, then $20,000 gives three entries: "$10,000.00", a reduction and "$15,000.00".
  - A reduction names both amounts instead of a negative change (UX, 2026-12-23): "System Owner changed the de-obligated amount on BL 15005 from $10,000.00 to $5,000.00 making the new total $995,000.00. This is a modification of the awarded agreement." A clear to $0 uses the same first sentence with its own second sentence.
  - The change is the requested amount minus `previous_de_obligation_amount`. The new total is the line's `amount` after the save, recorded on the event as `new_amount`.
  - Setting it to $0 uses UX's wording (decided 2026-12-22; first sentence changed 2026-12-23 to match a reduction): "Tia Brown changed the de-obligated amount on BL 16001 from $100,000.00 to $0.00 making the new total $500,000.00. This returns the total to the original obligated amount and it is no longer a modification of the awarded agreement." The old "De-obligation Removed" entry is gone.
  - Known limit, accepted by UX: after an earlier mod's de-obligation is final, clearing a later one returns the line to that mod's amount, not the original, so "returns the total to the original obligated amount" is wrong there. Multiple mods are out of scope for now.
  - The closing sentence uses UX's wording ("This is a modification of the awarded agreement."), not the shared `_awarded_mod_notice` ("…to make changes to the contract"). Only de-obligation messages use it.
  - Headings (UX, 2026-12-23): the save that starts the line's de-obligation in this modification is "Change to Amount (de-obligate)"; every later save to it, including clearing it, is "Change to Amount (de-obligate update)". Saving again after a clear starts over with "(de-obligate)". The first save in a later mod is "(de-obligate)", since that mod starts from 0.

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

Backend integration tests (pytest, `loaded_db` + `basic_user_auth_client`) carry AC1, AC2 and the history message. No frontend change.

- **AC1:** in `backend/ops_api/tests/ops/agreement/test_contract_modification_edits.py`:
  - Model the setup on `test_amount_edit_on_awarded_agreement_is_recorded_with_who_when_what`.
  - PATCH the amount three times and assert three `BUDGET_LINE_ITEM_UPDATED` `AgreementHistory` entries in order, each with its own from/to. Also assert exactly one pending `ContractModificationEdit`, as `test_consecutive_edits_on_the_same_field_merge_into_one_row` does.
  - Cover the edit-bundle path too.
  - Include an A→B→A→B case within a minute to cover Fix 1.
- **AC2:** in `backend/ops_api/tests/ops/budget_line_items/test_de_obligation.py`:
  - Model on `test_save_and_clear_write_agreement_history` and `test_repeat_edit_corrects_the_edit_in_place_and_applies_the_difference`.
  - Save UX's example ($10,000, $5,000, $20,000), then clear and enter $10,000 again. Assert the exact messages (+$10,000/$490,000, $10,000→$5,000/$495,000, +$15,000/$480,000, $20,000→$0.00/$500,000, +$10,000/$490,000) and one edit row. The last entry repeats the first word for word, which the old dedup dropped.
  - Also test a save that changes nothing (the same amount twice, then two clears): it writes no extra entry.
  - Assert `previous_de_obligation_amount` on each `SUBMIT_DE_OBLIGATION` `OpsEvent`. In the second-mod test (`test_a_second_de_obligation_shows_the_true_original_and_running_total_not_the_remaining_amount`), assert that the first save in mod 2 records 0 and reads "de-obligated $50,000.00 … new total $350,000.00", not measured from mod 1's 100k.
- **AC3, modification record:** existing tests in `test_agreement_award_history_service.py` and `test_de_obligation.py` already cover this. No frontend change.
- **AC3, line details:** `BLIRow.test.jsx` (de-obligation describe block) already covers this. Extend it only if the display changes.
- **E2E:** optional. If wanted, extend `frontend/cypress/e2e/reviewContractModificationFromList.cy.js` to save a de-obligation twice and check for two History entries. Don't add a new spec.

### Constraints

- The mod card must keep updating its single existing record and must not list each save (answered in the issue).
- Don't add the `needs UX/UI review` label. Check the work with the parent issue's (HHS/OPRE-OPS#6489) dev owner instead.
- UX answered the wording question on 2026-12-22: show the difference per save plus the line's new total (close to option D). History doesn't show the line's total de-obligated across mods; the new total is the line's current amount.
- AC3 no longer requires the original obligated amount in history; struck on 6674 and 6489 on 2026-12-22.
