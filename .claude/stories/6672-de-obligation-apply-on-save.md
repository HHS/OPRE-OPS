---
issue: 6672
branch: OPS-6672/de-obligation-apply-on-save
---

# Apply a de-obligation to the budget line as soon as it's saved

## Goal

Make a saved de-obligation reduce the budget line's obligated amount immediately, like every other post-award edit, so the Division Director's approval only moves Planned lines to Executing and starts procurement. The Director approves starting procurement, not the edits; the edits are there for reference, so a correction after approval is expected. Sub-issue of OPS-6489.

## Acceptance Criteria

- [ ] When I save a de-obligation, the line's obligated amount is reduced right away. A line reduced to $0 stays Obligated.
- [ ] A de-obligated budget line looks the same as it does today: the D icon on the line, the extra fields on the line's row in the request form, and the highlighted amount in the Division Director's review. The D icon stays on any line that has ever been de-obligated.
- [ ] The line's details, its edit card, and the Division Director's review show the original obligated amount, the amount de-obligated, and the amount now obligated.
- [ ] Until a modification is locked at Pre-Award, I can correct a de-obligation in it, even after the Division Director approves the request: the approval decides whether procurement starts, and the edits are there for reference. The line shows one de-obligated amount for that modification, which I can edit. Lowering it gives that amount back to the line, and setting it to $0 restores the amount the line had before that modification and removes its card. Once the modification is locked, its de-obligations are final.
- [ ] The de-obligated amount in a modification can't be more than the line's obligated amount before that modification. A later modification can only de-obligate what remains.
- [ ] As soon as a de-obligation is saved, the agreement's total and its spending by fiscal year show the reduced amount, with the reduction counted in the line's original obligation fiscal year.
- [ ] The fee stays on the line's original obligated amount. The agreement's total and its spending by fiscal year drop by the de-obligated amount only, not by any fee.
- [ ] A CAN's balance is the same before and after a de-obligation is saved, including a correction. No funds are returned to the CAN.
- [ ] A de-obligation saved while a modification is in procurement joins that modification and shows an edit card, until its Pre-Award approval is requested.
- [ ] I can save or correct a de-obligation while the request is with the Division Director for review.
- [ ] I can't save a de-obligation while the agreement is locked for Pre-Award.
- [ ] When the Division Director approves a modification, Planned lines move to Executing and procurement starts. Obligated amounts don't change.
- [ ] The changed screens are fully usable by keyboard and screen reader.

## Technical Details

### Approach

_Reviewed by the developer 2026-12-16: dropping `requested_de_obligation_amount`, fees on the original obligated amount, and the current-edit lookup are confirmed._

1. **Apply at save.** `submit_de_obligation` → `record_de_obligation_request` applies the cent-quantized delta: `amount -= delta`, `total_de_obligated_amount += delta` (logic now in `_apply_de_obligation_edits`). Status stays Obligated. Snapshot `budget_line_original_obligated_amount` / `total_de_obligated_to_date` on the edit.
2. **One editable edit per line per mod.** Find the "current" de-obligation edit: pending (`agreement_mod_id IS NULL`) or in the agreement's active contract mod that isn't frozen (`active_contract_mod` + `contract_mod_is_frozen`). `_pending_for_budget_line` only finds the first kind, so add a helper.
   - Cap: `edit.old_value` if an edit exists, else `amount`.
   - Applied delta on a correction: `new - edit.new_value`, moved on both `amount` and `total_de_obligated_amount`.
   - $0: restore `amount = old_value`, back out the edit's value from `total_de_obligated_amount`, delete the edit (removes the card).
   - Frozen mod: its edit is final; a later save starts a new edit capped at the reduced `amount`.
3. **Edit windows.** Allow de-obligation saves and corrections while a mod request is in Division Director review (drop `_validate_not_in_review_modification` for de-obligations). Reject saves while the agreement is Pre-Award locked: add the `get_pre_award_lock` check the BLI update path uses (closes the existing API gap).
4. **Join the active mod.** Add `@_joins_active_contract_mod` to `record_de_obligation_request`; remove the DE_OBLIGATION exclusion in `join_active_contract_mod` and its docstring.
5. **Approval.** Remove `_apply_de_obligation_edits` / `_budget_lines_for_edits` from `_approve`. Delete `_validate_de_obligation_edits` or keep only its "still Obligated" check. `_execute` and tracker creation unchanged.
6. **Fees stay on the original amount.** Fees are `fee% × amount` today; once `amount` drops at save, compute the fee for a de-obligated line on its original obligated amount (`amount + total_de_obligated_amount`), so the agreement total and FY spending drop by the de-obligated amount only.
7. **Drop `requested_de_obligation_amount`.** Remove the column (Alembic, `db-migrations` skill; no data migration, feature unused in prod) and its netting in `net_amount`, `models/agreements.py` (subtotal, lifetime/FY obligated, FY spending SQL), `models/projects.py`, `services/projects.py`. Serialize a derived "de-obligated in the current mod" value (same API field name is fine) plus the cap. Keep `DE_OBLIGATION_AMOUNT_FIELD`'s string as the edit's field key.
8. **Frontend.** Stop subtracting the requested amount where `amount` is already reduced (`BLIRow.jsx`, `BLIReviewRow.jsx`, `budgetLines.helpers.js:70`, `BLIsFYSummaryCard.helpers.js:22`). The D icon shows on any line that has ever been de-obligated (`total_de_obligated_amount > 0` / `original_obligated_amount != null`); fix its original-amount math. Form prefill and cap (`CreateBLIsAndSCs.hooks.js`, `CreateBLIsAndSCs.jsx:585`) use the current-mod amount and `amount + current-mod amount`. DD review highlight already keys off `modification_type === "DE_OBLIGATION"`.
9. **FY.** `fiscal_year` comes from the line's `date_needed`, which the form locks, so the reduction stays in the original FY with no extra code.

### Changes from adversarial review (2026-12-16)

Four reviewers (architecture, database, frontend, pragmatic) and three skeptics reviewed this plan. These changes override the steps above where they conflict.

1. **Lock the line first (S0).** `submit_de_obligation` loads the budget line with `SELECT ... FOR UPDATE` before the current-edit lookup, the cap and the arithmetic. Otherwise a double click while a mod is in procurement creates two edits in the mod but reduces the line once (the pending-only unique index stops covering the first edit once it joins the mod). Optionally add a unique index on (line, field, mod) for in-mod DE_OBLIGATION edits; if added, include the staging duplicate-check query per REVIEW.md.
2. **History snapshot excludes the edit itself (S0).** `budget_line_total_de_obligated_to_date` on the edit means "de-obligated before this edit". Take it before applying, and carry it across corrections the way `old_value` is carried (don't re-read it from the already-reduced line). Consumers that add `new_value` (`resources/contract_modification_edits.py` ~46-66 and ~234, `services/agreement_award_history.py` ~296-306, `models/agreement_history.py` ~748-767) then stay correct. Reword or drop the approval-time `de_obligations_applied` history/notification text, since approval applies nothing. Add history-text tests for save, correction and approval.
3. **Frontend fees on the original amount (S0).** `getProcurementShopFees` / `calculateAgreementTotal` (`helpers/agreement.helpers.js`), `AgreementBLIAccordion.helpers.js`, `AgreementBLIAccordion.jsx`, `BLIsFYSummaryCard.helpers.js:19` and the Director's Award Total (`ApproveModApproval.hooks.js` ~100) compute `amount × rate`. Use `amount + total_de_obligated_to_date` as the fee base. Backend: swap `amount` for `can_funding_amount` in both `fees` branches (Python and `@fees.expression`), unconditionally (equals `amount` for lines never de-obligated). Also check the procurement-shop-change history math in `models/agreement_history.py` (~640, ~1055).
4. **Correct in place, guard empty requests (S1).** A correction updates the existing edit row (keeps its id and its link to an IN_REVIEW request) instead of delete + insert, so the Director's review keeps showing it. A $0 correction that leaves a request with no edits and no budget lines must not produce an empty mod: `_approve` rejects a request with nothing in it (or the request is withdrawn). Test both.
5. **Relative $0 restore (S1).** Restore with `amount += edit.new_value` and `total_de_obligated_amount -= edit.new_value`, not `amount = old_value`, so a superuser change in between doesn't break the CAN figure. Assert `total_de_obligated_amount >= 0` in tests.
6. **UI allows de-obligation during Director review (S1).** `BLIRow.jsx` ~84-88 `canDeObligate` requires `!_meta.inReviewModification`; let de-obligations through that gate, and confirm edit mode isn't otherwise locked for an agreement in review.
7. **Staged values in the form (S1).** `getNetAmount` (`budgetLines.helpers.js:70`, used by `CreateBLIsAndSCs.helpers.js:42`) shows: amount before this mod − (staged amount if staged, else the saved current-mod amount). Covers first save ($1,000, stage $400 → $600) and correction (saved $400, stage $300 → $700).
8. **D icon tooltip (S1).** `PendingDeObligationIcon.jsx` takes its de-obligated figure from `total_de_obligated_to_date` (adjusted for a staged value), not the current-mod field, so a line in a locked mod doesn't read "$0 de-obligated". Gate on `original_obligated_amount != null || staged > 0`. Change the alt text from "Pending de-obligation" to "De-obligated" (S3).
9. **Safe migration (S1 downgrade, S2 data).** Before dropping the column, the migration applies any rows with `requested_de_obligation_amount` set (`amount -= req`, `total_de_obligated_amount += req`, quantized to cents, snapshot set to before the apply), so "no data migration" holds whatever data exists. The downgrade refuses (RuntimeError, like the d4f6 migration) while DE_OBLIGATION edits exist with `agreement_mod_id IS NULL` or in a non-approved request. Add a migration test.
10. **Form cap from saved lines (S2).** The cap hint and `deObligationSuite` use the serialized cap (amount before this mod) from the saved budget lines, not `tempBudgetLines`.
11. **Null when there's no current edit (S2).** The derived current-mod value is null, not 0, when the line has no editable de-obligation edit (`BLIReviewRow.jsx:106` checks `!= null`; prefill `hooks.js:939`). A $0 save with no current edit is a no-op.
12. **Delete `_validate_de_obligation_edits` and `_budget_lines_for_edits` (S3).** Its amount check would reject valid approvals once `amount` is already reduced; its status check repeats the save-time check.
13. **OpenAPI (S3).** Update `backend/openapi.yml` for the field's new meaning.

### Key Files

- `backend/ops_api/ops/services/budget_line_items.py` — `submit_de_obligation`: cap, lock checks, apply at save
- `backend/ops_api/ops/services/contract_modification_edits.py` — apply/correct/undo, current-edit lookup, active-mod join
- `backend/ops_api/ops/services/contract_modification_requests.py` — `_approve` stops applying/validating amounts
- `backend/models/budget_line_items.py` — drop column, `net_amount`, fees on original amount
- `backend/models/agreements.py`, `backend/models/projects.py`, `backend/ops_api/ops/services/projects.py` — remove requested-amount netting
- `backend/ops_api/ops/resources/budget_line_items.py`, `backend/ops_api/ops/schemas/budget_line_items.py` — derived current-mod amount and cap
- `backend/models/agreement_history.py` — "requested" wording in the de-obligation history message
- `backend/alembic/versions/` — new migration dropping the column
- `frontend/src/components/BudgetLineItems/PendingDeObligationIcon/PendingDeObligationIcon.jsx`
- `frontend/src/components/BudgetLineItems/BudgetLinesTable/BLIRow.jsx`
- `frontend/src/components/BudgetLineItems/BLIReviewTable/BLIReviewRow.jsx`
- `frontend/src/helpers/budgetLines.helpers.js`
- `frontend/src/components/Agreements/AgreementDetailsCards/BLIsByFYSummaryCard/BLIsFYSummaryCard.helpers.js`
- `frontend/src/components/BudgetLineItems/CreateBLIsAndSCs/CreateBLIsAndSCs.jsx`, `CreateBLIsAndSCs.hooks.js`
- Check, likely unchanged: `frontend/src/pages/agreements/mod-approval/ApproveModApproval.hooks.js`, `useContractModificationReview.hooks.js`, `ContractModificationReviewCard`, `frontend/src/helpers/changeRequests.helpers.js`

### Testing Strategy

- **Backend pytest (integration), main coverage**, mostly in `backend/ops_api/tests/ops/budget_line_items/test_de_obligation.py`:
  - save reduces `amount`, raises `total_de_obligated_amount`, full amount stays Obligated at $0
  - corrections up, down and to $0 in one mod (delta applied, `old_value` restored, edit removed); correction rejected after Pre-Award is requested (`_request_pre_award` helper in `test_contract_mod_procurement_tracker.py`)
  - cap: repeat save caps at `old_value`; later mod caps at the remainder
  - save allowed while the request is in DD review; save rejected while Pre-Award locked
  - CAN funding summary identical before/after save and after corrections
  - agreement total and FY spending drop by the amount only (fee unchanged), in the original FY (`test_agreement_aggregates.py`)
  - mixed approval executes Planned lines and leaves amounts unchanged
- **Rewrite tests asserting pending-until-approval:** most of `test_de_obligation.py` (submit/pending, netting, approval-reduces, failed approval, decline-back-to-pending, CAN-before/after-approval), `test_contract_mod_procurement_tracker.py::test_a_de_obligation_stays_pending_while_a_mod_is_in_procurement` (invert; add de-obligation to `test_once_pre_award_is_requested_nothing_more_joins_the_mod`), `test_agreement_aggregates.py` pending-netting tests, `test_contract_modification_requests.py` de-obligation guard test, `test_award_approval_service.py`, `test_agreement_award_history_service.py` snapshot tests, the de-obligation migration test.
- **BDD:** add a scenario to `start_contract_modification.feature` — approving a mod with a de-obligation leaves obligated amounts unchanged and moves Planned lines to Executing.
- **Vitest + RTL:** update fixtures off `requested_de_obligation_amount` in `PendingDeObligationIcon`, `BLIRow`, `BLIReviewRow`, `BLIsFYSummaryCard.helpers`, `CreateBLIsAndSCs.*`, `AgreementBLIAccordion*`, `AgreementBudgetLines`, `changeRequests.helpers`, `ContractModificationEdit(s|Card)`, `ApproveModApproval*`, `deObligationSuite`; keep the existing "looks the same" assertions; role/name queries and keyboard checks for the de-obligation field and D icon.
- **Cypress E2E (one path):** rewrite the OPS-6489 test in `frontend/cypress/e2e/reviewContractModificationFromList.cy.js` — amount is reduced right after the de-obligation save, DD review still shows the highlighted change, amount unchanged after approval.

### Constraints

Decided while creating this story (2026-12-16):
- Fees stay on the original obligated amount. Totals drop by the de-obligated amount only. Recorded as OQ1's decision in OPS-6489.
- De-obligations can be saved and corrected while the request is with the Division Director for review. (OPS-6658, locking the agreement while with the Director, is no longer planned.)
- De-obligation saves are rejected while the agreement is Pre-Award locked.
- The D icon stays on any line that has ever been de-obligated.
- OQ2 (project spending, Reporting spending summary, portfolio funding): no special handling. Keep each view's current calculation; don't add netting or switch them to the original amount. Revisit when OQ2 is answered.
- Fees stay on the original obligated amount everywhere, through the single fee definition: agreement, project spending, portfolio and Reporting totals (decided 2026-12-16). This is the one deliberate exception to leaving OQ2 views unchanged; their amount calculations still stay as they are.
- No `needs UX/UI review` label; check the work with the parent issue's dev owner.

### Open follow-ups (from the PR review, 2026-12-17)

Left open on purpose. Each needs a product or design call, or data we don't have yet:

- **An emptied de-obligation-only mod** *(product call)*:
  - Setting the only de-obligation in a mod that's already in procurement to $0 leaves the mod empty.
  - Its type changes to As-Is. No money moves.
  - Decide whether to keep the mod's type, block the $0, or cancel the empty cycle.
- **Edit cards for a mod in procurement** *(design needed)*:
  - No screen shows edit cards for edits inside a mod already in procurement. This applies to every edit type (OPS-6513).
  - This is why AC "joins that modification and shows an edit card" is only half met.
- **Re-saving with no change** *(product call)*:
  - A no-change re-save writes another "De-obligation Saved" history entry.
  - It also bumps the edit's requested date.
- **History wording** *(copy call)*:
  - The "De-obligation Saved" message says "in this contract modification" even while the edit is still pending with no mod yet.
- **Performance** *(needs data volumes)*:
  - Loading de-obligation amounts on the budget line list queries `contract_modification_edit` by budget line and field, with no plain index.
  - It also lazy-loads each affected agreement's trackers one at a time.
  - Add an index or eager loading if those tables or pages grow large.
- **Small refactors, not done:**
  - `submit_de_obligation` calls the private `_current_de_obligation_edit`, so the current-edit lookup runs twice per save.
  - `PendingDeObligationIcon` and its `pending-de-obligation-icon` test id are now misnomers.
  - The budget line PUT/PATCH responses leave `requested_de_obligation_amount` null. That's harmless, because Obligated lines can't be edited through those endpoints.
- **Copilot review comments not acted on (PR 6677, 2026-12-17):**
  - **The approved request's record follows later corrections** *(decided 2026-12-17: no snapshot)*: correcting an in-mod de-obligation updates the edit the approved request points to. That's intended: the Division Director approves starting the procurement tracker, not the edits, which are there for reference only, so later corrections are expected to show.
  - **Version history of the dropped column** *(team call)*: the migration drops `requested_de_obligation_amount` from `budget_line_item_version` too, so past pending amounts leave the continuum history. The edit rows and agreement history still record them. Decide whether to archive the column first.
  - **A multi-line save can partly succeed** *(pre-existing, S2, tracked in [OPS-6552](https://github.com/HHS/OPRE-OPS/issues/6552))*: the edit form saves each staged de-obligation in its own request (`CreateBLIsAndSCs.hooks.js` ~1118), and `handleSave`'s `finally` exits edit mode and clears the unsaved-changes flag even on an error. Same on main. Since OPS-6672 a line that saved shows its reduced amount right away, and the line that failed shows its old amount, so retrying redoes only the failed one. Making it atomic needs a bulk de-obligation endpoint, or keeping the form open on error for the whole form, not just de-obligations.
  - **A save racing a modification approval and a Pre-Award request** *(S3, left as is)*: a save reads the procurement state once, so if another user approves a modification and someone requests its Pre-Award inside that one request, the de-obligation applies during the lock and waits for the next mod. Amounts and the CAN stay consistent. Closing it needs a shared agreement lock across saves and approvals, which this outcome doesn't justify.
  - *Fixed:* approval racing a $0 correction no longer starts an empty mod. Approval refuses when it moves fewer edits into the mod than the request had.
  - **The migration writes no audit rows** *(S2, partly addressed)*: it applies pending de-obligations with raw SQL, so no `ops_db_history` row records the amount change. It now keeps each changed line's and edit's current version row in step, and the "De-obligation Requested" history and the edit cards remain the record of who asked. Add an `ops_db_history` row only if the team wants one.
  - **Deploy ordering**: in prod the migration job and the backend deploy run separately, so both codes can write before the migration runs. This code refuses to save a de-obligation on a line that still has a legacy pending amount, and the migration applies only untouched legacy requests (the line's newest de-obligation edit, pending or already approved into a mod by this code, has the column's amount and From equals the line) and refuses the rest for manual reconciliation, since what's already applied can't be worked out reliably. Gaps that need old and new workers serving at the same moment: an old-worker approval of a request holding a new-code save subtracts it again, and an old-worker $0 clear of a new-code save leaves the line reduced with no edit; the migration can't see either. Run the migration with the backend to avoid them, but not well before it: old workers read the dropped column, so they fail once it's gone. The rows the migration handles are the ones with a legacy amount, whichever code last touched them (`SELECT count(*) FROM ops.budget_line_item WHERE requested_de_obligation_amount IS NOT NULL;`). Remove `_check_no_legacy_de_obligation` once prod is migrated.
