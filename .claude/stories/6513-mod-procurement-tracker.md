---
issue: 6513
branch: OPS-6513/mod-procurement-tracker
---

# Procurement Tracker for a Contract Mod

## Story Overview

**Ticket:** [OPS-6513](https://github.com/HHS/OPRE-OPS/issues/6513)
**Title:** Give each approved contract modification its own Procurement Tracker
**Status:** Planning. The open questions below must be answered before implementation.

## Background

### Current State
- The Division Director approves a contract mod in `ContractModificationRequestService._approve` (`backend/ops_api/ops/services/contract_modification_requests.py:218`). Approval:
  - creates an `AgreementMod`, with `mod_type` set to AS_IS, ADMIN or MODIFIED_LOE by `mod_type()` at L356, and **`number` left unset**;
  - attaches the edits;
  - sets the request's BLIs to IN_EXECUTION directly;
  - creates **no ProcurementAction and no tracker**. The submitter's notification already says "the procurement process has started" (L322).
- The live tracker trigger (`backend/ops_api/ops/events/procurement_tracker_events.py:66`) skips awarded agreements, so an awarded agreement never gets a second tracker.
- The data model already supports one tracker per mod:
  - Agreement → many `ProcurementAction`s → one tracker each.
  - `ProcurementAction.agreement_mod_id` and `AwardType.MODIFICATION` already exist.
  - `ProcurementTrackerStepStatus.SKIPPED` exists but nothing uses it.
- `get_or_create_procurement_records_for_modification` (`backend/models/procurement_workflow.py:411`) is used only by data_tools. It does not set `agreement_mod_id`, and it reuses any open MODIFICATION action. Both behaviours are wrong for a per-mod tracker.
- Several step-service paths are NEW_AWARD-only:
  - `_advance_active_step_if_needed` (`backend/ops_api/ops/services/procurement_tracker_steps.py:395`)
  - `_handle_award_approval` (L1146), which also obligates **every** IN_EXECUTION BLI on the agreement.

  So a mod action would never become AWARDED or get a `date_awarded_obligated`.
- The Award & Modification History (`backend/ops_api/ops/services/agreement_award_history.py:164`) adds one entry per ProcurementAction whose AWARD step the Budget Team has **approved**. It does not wait for the tracker to be COMPLETED. An entry counts as a mod when `action.agreement_mod_id` is set, and its label uses `AgreementMod.number`.
- The frontend Procurement Tracker tab (`frontend/src/pages/agreements/details/AgreementProcurementTracker.jsx:93`) picks `trackers.find(ACTIVE) || trackers.find(COMPLETED)`, in no defined order. The same "first ACTIVE" pick is repeated in:
  - `Agreement.jsx:243`
  - `RequestAwardApproval.hooks.js:92`
  - `EditAwardApproval.hooks.js:130`
  - `usePreAwardApprovalData.js:80`

  The tab also hardcodes 6 steps and treats step 6 as the last one.

### Desired State
- Approving a contract mod creates a MODIFICATION ProcurementAction linked to the new `AgreementMod`, plus a fresh tracker.
- An As-Is mod's tracker needs only steps 1, 5 and 6. Every other mod needs all 6.
- The Procurement Tracker tab shows the most recent tracker, which belongs to the most recent mod.
- Declining a mod changes nothing.
- When a mod's tracker reaches award, it adds a mod entry to the Award & Modification History.

### Acceptance Criteria (from issue)
- [ ] Users can see and update procurement/award info in the Procurement Tracker as an awarded agreement's active mod proceeds
- [ ] An "As is" mod requires only steps 1, 5, 6
- [ ] Other mod types and combinations require all steps
- [ ] The Procurement Tracker tab defaults to the most recent modification's tracker
- [ ] The tracker is triggered when the Division Director approves the mod
- [ ] If the Division Director rejects it, the tracker is unchanged (it still shows the most recent one)
- [ ] A completed tracker adds an entry to the Award & Modification History

## Implementation Plan

### Backend

1. **Create the tracker on approval.**
   - Add `create_procurement_records_for_contract_mod(session, agreement, agreement_mod, mod_type, created_by)` to `procurement_workflow.py`.
   - It **always creates** a new MODIFICATION action, with `agreement_mod_id` set, and a new tracker. It never reuses an existing one.
   - Call it from `_approve`, inside the existing all-or-nothing transaction.
   - Leave the data_tools helper alone, or fix its `agreement_mod_id` gap separately.
2. **Step shape by mod type.**
   - `create_with_steps` gains a `skipped_step_types` argument.
   - For AS_IS, steps 2–4 are created with status SKIPPED (decided).
   - `_advance_active_step_if_needed` jumps past SKIPPED steps (1 → 5).
   - `Step4CompletionRequiredForApprovalRequestRule` (`backend/ops_api/ops/validation/rules/procurement_tracker_step.py:660`) accepts COMPLETED **or SKIPPED**.
   - PATCH must reject updates to a SKIPPED step.
3. **Award for mods.**
   - Lift the NEW_AWARD-only gates so a MODIFICATION action also gets `date_awarded_obligated` and AWARDED.
   - Limit the IN_EXECUTION→OBLIGATED transition to the mod's own BLIs (`ContractModificationRequest.budget_line_items`, reached via the action's `agreement_mod_id`).
   - On award approval, copy step 6 `award_modification_number` to `AgreementMod.number`.
4. **Tracker API.**
   - Order `ProcurementTrackerService.get_list` newest first, by `created_on desc, id desc`.
   - Add these fields to `ProcurementTrackerResponseSchema`: `award_type`, `agreement_mod_id`, `mod_type`, `mod_number`, `created_on`, and the mod's `budget_line_item_ids`.

   These are enough for the default selection now and for a dropdown later.
5. **Single-tracker assumptions.** Review `is_post_pre_award_locked` and `is_award_approval_requested` (`backend/ops_api/ops/utils/budget_line_items_helpers.py:285,318`). They must key off the **current** tracker, not any ACTIVE one, and decide whether a mod's step-5 lock should lock the whole agreement's BLIs.
6. **No migration expected**: the columns and enum values already exist. Use the db-migrations skill if a uniqueness constraint on `procurement_action.agreement_mod_id` is wanted.

### Frontend

1. Add a shared helper, `getCurrentProcurementTracker(trackers)`, that returns the newest tracker. Use it in the tab and in the 4 other "first ACTIVE" spots.
2. Make `AgreementProcurementTracker.jsx` derive its step list and final step from `tracker.steps`, not from hardcoded `WIZARD_STEPS` and `6`. How SKIPPED steps look **needs a UX design** (the issue's UX task); until then, build only the data and state wiring.
3. Steps 5 and 6 get the mod's BLIs, not every BLI on the agreement.
4. Show which mod the tracker is for (e.g. "Mod 2 – As Is") only once there is a design.

### Future (noted, not in scope)
- **Tracker selector dropdown**, like the FY select (`frontend/src/components/UI/FiscalYear/FiscalYear.jsx`), for switching between an agreement's trackers.
  - The selection state would live in `AgreementProcurementTracker.jsx`, defaulting to `getCurrentProcurementTracker`.
  - The schema fields from backend step 4 are enough for its option labels.
- Fix the data_tools `get_or_create_procurement_records_for_modification` gaps.
- **Separate issue (found 2026-12-01, pre-existing on main):** on the budget line edit form, the Obligate By date picker checks the Period of Performance against the whole agreement's range (`getEffectiveScDateRange` → `BudgetLinesForm/datePickerSuite.js`). The table row, its tooltip and the page suite check the line's own services component (`isDateOutsidePopRange`, `CreateBLIsAndSCs/suite.js`). So a date inside the agreement but outside the line's SC shows no error under the picker, only in the table. The backend (`BudgetLineItemService`) also uses the agreement range. Needs a decision on which range is the rule. Repro on 523: give an SC2 line (6/13/2044 to 6/13/2045) a 2030 date.

## Testing Strategy
Follow `docs/TESTING.md`. This change touches workflow state, data writes and money-adjacent status transitions, so tests are required.
- Backend service tests (`test_contract_modification_requests.py`):
  - approval creates the action and tracker, with `agreement_mod_id` linked;
  - AS_IS has 2–4 SKIPPED, ADMIN and MODIFIED_LOE have all 6 active-able;
  - decline creates nothing;
  - a failed approval rolls everything back.
- Step-service tests:
  - 1 → 5 skip;
  - the step-4 rule passes when step 4 is SKIPPED;
  - PATCHing a SKIPPED step is rejected;
  - mod award obligates only the mod's BLIs and marks the action AWARDED.
- Award-history tests: a mod entry appears with the right label once the mod's award is approved.
- Frontend Vitest: tracker selection picks the newest; the tab renders from `tracker.steps`.

## Progress (2026-11-20)
Backend steps 1–4 are implemented on this branch, with tests (`backend/ops_api/tests/ops/agreement/test_contract_mod_procurement_tracker.py`).
- `create_procurement_records_for_contract_mod` (`backend/models/procurement_workflow.py`) is called from `ContractModificationRequestService._approve`.
- `create_with_steps(skipped_step_types=...)` creates steps 2–4 as SKIPPED for an As-Is mod.
- Step advance jumps past SKIPPED steps. A SKIPPED step can't be updated, and a skipped step 4 satisfies the pre-award request rule.
- A contract mod's award obligates only its own budget lines, marks its action AWARDED with `date_awarded_obligated`, and copies step 6's Modification # to `AgreementMod.number`.
- `GET /procurement-trackers/` returns trackers newest first and adds `created_on`, `award_type`, `agreement_mod_id`, `mod_type`, `mod_number` and `budget_line_item_ids`.

- **Seed data:** CONTRACT #523 has an approved As-Is mod (`agreement_mod` id 1). It comes with MODIFICATION action 117, an Executing budget line "LI 9" linked to it, and tracker 18, whose steps 2–4 are SKIPPED. `agreement_mod` is now in the data_tools `ALLOWED_TABLES`. No `contract_modification_request` row is seeded, because that table isn't loadable.

- **Locks (2026-12-01, replaces the 2026-11-23 per-line scope):** a contract mod's tracker locks the whole agreement, exactly like the initial award's: from its Pre-Award request no budget line or agreement field can be edited (the Edit buttons show disabled with the lock tooltip), under main's rules (`backend/ops_api/ops/utils/budget_line_items_helpers.py`).
- **Frontend (2026-11-23):** shared helpers are in `frontend/src/helpers/procurementTracker.helpers.js`.
  - The Procurement Tracker tab opens on the newest tracker.
  - An As-Is mod's tracker shows only its three required steps: Acquisition Planning, Pre-Award and Award, numbered 1–3 of 3, in both the step indicator and the accordions (UX direction from the product owner).
  - Steps 5 and 6, and the pre-award requisition total, use only the mod's budget lines.
  - A mod's step 6 Modification # starts on the next P number. If every number is used, it starts blank with a "- Select -" option.
  - The award and pre-award approval pages use the same tracker as the tab.
  - The agreement-level Pre-Award banner ignores mod trackers.

- **OpenAPI (2026-11-24):** `ProcurementTrackerResponse` in `backend/openapi.yml` documents the new fields and the newest-first order.
- **E2E (2026-11-24):** `frontend/cypress/e2e/contractModProcurementTracker.cy.js`.
  - One test needs no feature flag, so it also runs in CI: the tab opens on 523's newest tracker and shows only its non-skipped steps.
  - Three tests skip when `ENABLE_MODIFIED_LOE_EDITS` is off, as `startContractModification.cy.js` does:
    - an approved Admin mod gets all six steps;
    - an approved As-Is mod shows three steps (1–3 of 3), and completing step 1 moves to Pre-Award;
    - a declined mod leaves the tab on the newest tracker.

- **Pre-Award request on an As-Is mod (2026-11-24, found in manual testing):** the Request Pre-Award Approval page had its own frontend check that required step 4 to be COMPLETED. It now also accepts SKIPPED, matching the backend rule. The page's budget line validation now covers only a contract mod's own lines, so unrelated Planned lines on the agreement (e.g. 523's past-dated LI 8) no longer block the mod's request. The initial award still validates every line.

- **One mod in procurement at a time (2026-11-24):** see Decisions.
  - Backend: `active_contract_mod`, `contract_mod_is_frozen` and `join_contract_mod` (`backend/models/procurement_workflow.py`); `ProcurementTracker.unskip_steps`; `_approve` joins and `submit` rejects once frozen (`contract_modification_requests.py`); `Agreement.is_active_contract_mod_locked`.
  - History: mod entries from DD approval with the new heading and `edits` (`agreement_award_history.py`, netted by `ops/utils/contract_modification_edits_helpers.py`).
  - Frontend: shared `getContractModificationEditTerms` (`frontend/src/helpers/contractModificationEdits.helpers.js`) used by the edit card and the history accordion's edit pills; Start Contract Modification disabled with a reason when locked.
  - Tests: backend join, type change at step 1 and step 5, freeze and decline-reopen, approve backstop, new mod after completion, history netting; Vitest for the helper, history pills and Start gating; E2E rewritten around joining 523's seeded mod.

Still to do:
- **Future:** a tracker selector dropdown, and putting a tracker id in the approval pages' URLs.
- **Not covered by E2E:** the Award & Modification History entry. It needs the full pre-award, requisition and award approval flow; backend tests cover it (`test_awarding_a_mod_obligates_only_its_budget_lines_and_records_its_number`).

## Staging Feedback (2026-12-07, branch `OPS-6513/single-active-mod`)
Product review in staging ([comment on #6513](https://github.com/HHS/OPRE-OPS/issues/6513)); follow-up answers 2026-12-11; point 2 corrected 2026-12-14.

1. **Start Modification stays off for the whole mod (done 2026-12-11).** Once a COR submits a Start Modification request, the button stays disabled until that mod's award is approved. It reopens only if the Division Director declines the request (there is no separate cancel). Edits saved meanwhile join the mod with no new request (point 2).
   - `Agreement.is_active_contract_mod_locked`: true whenever a contract-mod tracker is active, not only after its Pre-Award request.
   - `submit` and `_approve` (`contract_modification_requests.py`) reject while a contract mod is in procurement ("…is in procurement…").
   - Removed the request-join path in `_approve` and its "added to the contract modification already in procurement" notification. (A first pass also removed the join helpers; point 2 brought them back for edits.)
   - The disabled button keeps its existing tooltip, "A Contract Modification can't start until this agreement's current Procurement Tracker is complete and its award is approved"; it now shows from the Division Director's approval.
   - Planned → Executing is only possible through Start Modification, so it waits until a new mod can start.
   - **E2E fixtures:** 523's seeded As-Is mod now blocks Start Modification on 523, and E2E can't finish a mod's award, so each spec group that approves a mod has its own seeded Awarded contract, modeled on #525: 526 and 527 (`startContractModification.cy.js`), 528 and 529 (`reviewContractModificationFromList.cy.js`). `contractModProcurementTracker.cy.js` stays on 523 for the disabled button and the API rejection, and uses 530 for an edit joining the mod (a COR change turns its As-Is mod into Admin with six steps).
   - **Found while running E2E (pre-existing on main; these specs skip in CI because the flag is off there):**
     - Start Modification lost a ticked budget line when the page opened from the Award & Modifications tab: the agreement refetch rebuilt the rows. `StartModification.hooks.js` now keeps selections across a refresh of the same agreement (Vitest covers it).
     - Spec fixes: the In Review alert is an `h4`, not an `h2`; it is hidden from a reviewer such as the Division Director; and the de-obligation test read its line id before it was set.
2. **Edits saved while a mod is in procurement join it (done 2026-12-14).** Corrected from the first reading (2026-12-11), which kept them pending for the next mod. From the Division Director's approval until the mod's Pre-Award approval is requested, every edit that needs a modification goes straight into the mod in procurement, with no Start Modification. After the Pre-Award request the agreement is locked, as before.
   - `ContractModificationEditService.join_active_contract_mod`, run after every record path (budget line edit and delete, Services Component add/edit/delete, COR change, legacy change request approval) and at approval, for edits saved while the request was in review.
   - The mod's type is recomputed over all its edits (`mod_type_for_edits`), and steps the new type needs come back from SKIPPED (`ProcurementTracker.unskip_steps`); an As-Is tracker already on Pre-Award moves back to step 2. The type only grows: an edit that later nets to nothing doesn't re-skip steps.
   - Each save joins as a new row; the Award & Modification History nets a field's rows to one change (`net_mod_edits`).
   - `contract_mod_is_frozen` is back: once Pre-Award approval is requested (and not declined), anything still recorded waits for the next mod.
   - **De-obligations stay pending.** They're applied only when the Division Director approves a mod carrying them (`_apply_de_obligation_edits`), so one joining a mod already in procurement would never be applied. They wait for the next Start Modification.
   - **Cards:** joined edits leave the Award & Mods tab's pending list (it shows only edits not in a mod). The team chose to keep it that way for now (2026-12-14), since more of this workflow is changing.
   - **Known edge cases, not handled:** a budget line added and deleted, or a Services Component added and deleted, while the mod is in procurement leaves both rows in the mod (the "never on the contract" check only looks at pending edits). Changing the COR back doesn't remove the joined card, or restore a promoted Alternate COR; the history nets it to no change.
3. **Tracker selector dropdown (deferred).** It will be built on a separate branch with other workflow changes. The tab keeps opening on the newest tracker.

## Remaining Acceptance Criteria (2026-12-15, branch `OPS-6513/mod-tracker-updates`)
One branch for the issue's still-open criteria, including the tracker selector (replaces "separate branch" in Staging Feedback point 3). Designs: "Request Modification Pre-Award Approval" and "Request Modification Award Approval" frames (PDFs from the product owner).

1. **Modification version of the request pages (done).** When the current tracker is a contract mod's (`isContractModTracker`), Request Pre-Award Approval and Request Award Approval become "Request Modification Pre-Award Approval" / "Request Modification Award Approval": title, breadcrumb, intro and the details instructions come from the designs. The initial award's pages are unchanged.
   - **Agreement details:** Award Date / Award Total become Modification Date, Modification # and Modification Total (product owner, 2026-12-15), in the designs' order: Vendor / Vendor ID / Vendor Type, then Contract # / Purchase Order # / Task Order #, then (Pre-Award only, `showRequisitionInfo`) the mod's Requisition # / Requisition Approval Date, then the Modification terms. PO # and TO # are the mod's own, else the initial award's. The values are the **mod in procurement's own** Award & Modification History entry: its award date, Modification # and the mod's own amount (`award_amount`), so they read TBD until its award is approved. Contract # and vendor still come from the initial award. `AgreementMetaAccordion` takes a `modificationRecord`; `getTrackerAwardRecords` (`procurementTracker.helpers.js`) picks the records.
   - **Backend:** each history record now carries `agreement_mod_id` (null for the initial award), so a page can find its mod's entry.
   - **CLINs:** the mod's Pre-Award page shows a read-only CLIN column, so obligated lines show their CLIN. Request Award Approval already had one.
2. **No As-Is mod cards (done).** The Award & Modifications tab no longer lists execute cards (Planned -> Executing) for a modification in review; Start Modification is still disabled while it's in review. The Start Modification wizard still previews them. The E2E 200% zoom check moved to that preview.
   - **No Final Consensus Memo upload** on the mod's Pre-Award page (not in its design).
   - **Modification Award Information:** on a mod's award form (`AwardRequestForm isContractMod`), one section with Modification #, Modification Amount and Modification Date replaces Update Agreement Title, Vendor Information and Current Award Information. Validation (`RequestAwardApproval.suite.js`, `isContractMod`) checks only those three, with Modification labels, and the step PATCH leaves out vendor, contract #, agreement title, PO # and TO #, so a mod keeps the contract's title (award approval applies a title only when one is sent). Edit Award Approval uses the same form, so the Budget Team edits the same three fields.
3. **Pre-Award step and its alerts (done, 2026-12-16).** From the Figma "Step 2 - Pre-Award" frames, for a contract mod's tracker only:
   - **Tracker tab:** "Follow the steps below to complete the procurement process for modifications."
   - **Pre-Award step** (`ProcurementTrackerStepFive isContractMod`): the mod's one instruction paragraph and checkbox label, and the inline In Review / approved / declined alerts. The completed view's summary line isn't in the designs; it's the checkbox statement in the past tense, as the initial award's is.
   - **Banners:** "Modification Pre-Award Approval In Review" on the agreement page and the Pre-Award request page; the success alert after sending ("Agreement Modification Sent to Pre-Award Approval").
   - **Approved / Declined banners:** these are the requester's notifications, so the backend writes them: "Modification Pre-Award Approved" and "Modification Pre-Award Declined" with the designs' text (`PreAwardNotificationTitle.MOD_*`). Nothing dismisses notifications by those titles, so the new titles don't affect clean-up.
4. **Acquisition Planning step (done, 2026-12-16).** From the Figma "Step 1 - Acquisition Planning - Active" frame, a mod's step 1 (`ProcurementTrackerStepOne isContractMod`) says to submit the initial acquisition package (requirements document, market research, IGCE, and acquisition plan) via HCAS, and its checkbox reads "The initial acquisition package has been sent to the Procurement Shop for review". The completed and read-only views aren't in the designs; they reuse the same instruction and checkbox text.
5. **Pre-Solicitation step (done, 2026-12-16).** From the Figma "Step 2 - Pre-Solicitation" frame, a full mod's step 2 (`ProcurementTrackerStepTwo isContractMod`) has the mod's instruction paragraph ("The COR will revise the acquisition package in response to Procurement Shop review comments…"). The checkbox, Target Completion Date and Draft Solicitation Date are unchanged, as is the disabling logic (same as the initial award's, per the product owner). The completed and read-only views reuse the instructions.
6. **Solicitation step (done, 2026-12-16).** From the Figma "Step 3 - Solicitation" frame, a full mod's step 3 (`ProcurementTrackerStepThree isContractMod`) has the mod's instruction paragraph ("Once the Procurement Shop has posted the solicitation, the COR will enter the Solicitation Start and End Dates…"). The dates, checkbox and disabling logic are unchanged; the completed and read-only views reuse the instructions.
7. **Evaluation step (done, 2026-12-16).** From the Figma "Step 4 - Evaluation" frame, a full mod's step 4 (`ProcurementTrackerStepFour isContractMod`) has the mod's instructions (the COR and TEP complete the technical and cost evaluations; the Final Consensus Memo goes to the Procurement Shop in this step) and checkbox ("The technical and cost evaluations are complete, and the Final Consensus Memo has been sent to the Procurement Shop."). That's why the mod's Pre-Award step has no Final Consensus Memo. The Target Completion Date and disabling logic are unchanged; the completed and read-only views reuse the instructions.
8. **Request Modification Award Approval, second pass (2026-12-16).** From the Figma "Step 6 - Award - Request Modification Award Approval" frame: the intro now says "Add the CLINs for each budget line, the vendor and award information…" (the design's text, though the mod's form has no vendor fields), and the CLIN section's instructions say "click Edit CLIN to enter … as outlined in the modification award" (`AwardRequestForm isContractMod`, request mode only). The frame's agreement details still show Award Date / Award Total; the page keeps the product owner's 2026-12-15 Modification Date / # / Total.
9. **Award step (done, 2026-12-16).** From the Figma "Step 3 - Award - Active" frame (an As-Is mod), the mod's Award step (`ProcurementTrackerStepSix isContractMod`) has the mod's instructions ("Once the COR receives the signed award from the Procurement Shop…"). The checkbox and Request Award Approval button are unchanged; the completed view reuses the instructions. Steps 5 and 6 now take a `stepNumber` prop (their displayed number), so on an As-Is mod's tracker the buttons read "Complete Step 2" / "Complete Step 3", and step 6's "Please complete step N below", as in the designs.
10. **Tracker selector (2026-12-16).** From the Figma tracker frames: a "Modification #" select to the right of the "Procurement Tracker" heading (`AgreementProcurementTracker`), shown once an agreement has more than one active or completed tracker. It lists them newest first (`getViewableProcurementTrackers`) and opens on the newest. Each option is the tracker's Modification # (`getTrackerModificationLabel`): "Base" for the initial award; for a mod, the number saved on its Award step when the COR requests award approval (the Budget Team can change it in Edit Award Approval; it's copied to `AgreementMod.number` at award approval), and "TBD" until then. The next unused P number isn't shown, since the COR may pick another (product owner, 2026-12-16). Picking a completed tracker shows it read-only in its completed state, with its own steps, wording and budget lines. Picking another tracker doesn't warn about unsaved input in the active step (no design for that).
11. **Fix: a mod's award request could never be sent (2026-12-16).** Send to Approval (Request Award Approval) and Save Changes (Edit Award Approval) still required Vendor, Contract #, Agreement Title, PO # and TO #, which a mod's form doesn't show and its Award step starts without. They're now required only for the initial award; a mod needs its CLINs, Modification #, Amount and Date.
12. **Award-side alerts (2026-12-16).** Same pattern as the Pre-Award ones, with Award in the wording (product owner's Figma alert for the approval): the sent-to-award success alert ("Agreement Modification Sent to Award Approval"), the agreement page's "Modification Award Approval In Review" banner, the Award step's "This agreement modification has been submitted for Award Approval" message, the Budget Team's success alert after approving ("Agreement Modification Approved for Award"), and the backend notification "Modification Award Approved" (`AwardNotificationTitle.MOD_APPROVED`). The Budget Team's "Award Approval Request" notification and the request page's warnings keep their wording, as the Pre-Award request's do.
13. **On hold: mod versions of the approver pages (2026-12-17).** The Division Director's and Budget Team's approval pages (Approval for Pre-Award, the Budget Team requisition review, Approve Award Approval and Edit Award Approval) need a design discussion with the team first; no work until those designs arrive. Known gap meanwhile: on Approve Award Approval (`/agreements/:id/review-award`) a mod's Vendor, Contract #, PO #, TO # and Updated Agreement Title read "—", since the page reads them from the mod's own Award step, which a mod's request no longer fills; the Award Amount, Date and Modification # show under the initial award's labels.
14. **Team feedback (2026-12-17).**
   - **Aligned the Task Completed By / Date Completed fields.** Date Completed's "mm/dd/yyyy" hint pushed its box below the select, so the row is now bottom-aligned (`flex-align-end`) in all six steps, on both the initial award's and a mod's tracker. The shared users select is 2px taller than the date input, so its top edge still sits 2px higher.
   - **Target Completion Date hint, mods only.** From the Figma: "The date you expect this step to be completed (mm/dd/yyyy)" on steps 2, 4, 5 and 6 (`STEP_COPY.mod.targetDateHint`). The label keeps "(optional)" where it has it (user, 2026-12-17), and step 2's Revised Target Completion Date keeps "mm/dd/yyyy".
   - **Task Completed By and Date Completed are pre-filled, mods only.** The team picked this over a read-only tag (2026-12-17): on a contract mod's tracker, every step opens with the signed-in user selected and today's date (the browser's local date) filled in, so a COR doesn't pick themselves each time. Both can still be changed. Only users who can edit the tracker get the defaults (`AgreementProcurementTracker` passes `defaultCompletedBy` / `defaultDateCompleted` to each step's hook). The defaults don't count as unsaved changes, and Cancel restores them. The backend still saves the user id the browser sends.
   - **Pre-Award instructions:** "…to reflect the expected modification award…" (was "expected award").
   - **CLINs on the approver pages:** Approval for Pre-Award and the Budget Team's Pre-Award Requisition show a read-only CLIN column for a mod, as the request page does; the initial award's pages are unchanged. The award approval pages (request, approve, edit) already showed CLINs.
   - **Notes in the Pre-Award alerts:** the requester's approved and declined notifications end with "**Notes:** <text>" on one line (bold label), for both mods and the initial award. Existing notifications keep their old text. `SimpleAlert` now keeps line breaks per paragraph instead of on the whole message, so the newline between Markdown paragraphs no longer adds an extra blank line (this tightens every multi-paragraph SimpleAlert).
   - **Award and modification details on the mod request pages (Option 2).** On Request Modification Pre-Award Approval and Request Modification Award Approval, Review Agreement Details keeps only the agreement fields. A new "Review Award and Modifications Details" accordion below it has Award Information (the initial award's own history record: contract #, Base, PO/TO, award date and total, requisition, vendor) and Modification Information (the mod in procurement's record). Values not known yet show TBD (Modification #, Date and Total until the mod's award is approved). The mod's PO/TO fall back to the agreement's on the backend. Both pages now show requisition info, so `showRequisitionInfo` was removed. The initial award's pages and the approver pages are unchanged.
   - **No Final Consensus Memo on a mod's approver Pre-Award pages.** A full mod sends the memo at Evaluation, and an As-Is mod skips Evaluation, so for a mod, Approval for Pre-Award and the Budget Team's Pre-Award Requisition drop the "Review Final Consensus Memo" accordion and the memo wording in the intro, checkbox, confirm modal and success alert (no design; the copy is the existing text without the memo). The initial award's pages are unchanged.
   - **For Review card dates.** The backend sends timestamps without a timezone, and `formatDateToMonthDayYear` read them as local time and printed them in UTC, so anything created after 7 PM Eastern showed the next day (seen on the Contract Modification card). A timestamp is now read as UTC and shown on the local day; plain dates still show as written. This fixes every card and table that formats a timestamp with it.
   - **CLINs on a mod's award pages (2026-12-21, revised 2026-12-22).** On Request Modification Award Approval and Edit Award Approval, anyone can add or edit the CLINs on the mod's own lines, and they're required to send or save (`hasMissingCLINs` counts only the mod's lines). The agreement's earlier lines are already awarded, so their CLINs are read-only (the saved CLIN or "—", never flagged), except that the Budget Team can edit Planned and Executing lines' CLINs and a super user can edit any (`canEditEarlierLineClin`). The backend is unchanged: only a super user can edit an Obligated line. A Planned line's CLIN is locked only in the browser for users outside the Budget Team. With no design, the section uses the review pages' "Review Budget Lines" title and text. The initial award still adds and edits CLINs on every line. *(The 2026-12-21 version locked every CLIN on these pages, which the clients didn't want; its seeded CLIN on 523's LI 9 is gone, so LI 9 starts without one.)*
   - **Target Completion Date width (2026-12-21).** The mod's long hint widened the field, stretching the input to the hint's width and pushing Save right. `DatePicker keepInputWidth` (steps 2, 4, 5 and 6) keeps the input at its standard width, the same as Date Completed, and from tablet width up the hint runs past it on one line (`DatePicker.module.scss`), as in the design; narrower screens wrap it.

## Decisions
- **De-obligation + executed lines → As-Is tracker, for now (2026-11-24).** AC 3 says any combination that includes a de-obligation needs all six steps. Today, approving a mod doesn't apply its de-obligation; that's OPS-6489. The de-obligation stays pending, and `mod_type()` (OPS-6488) leaves it out. So a request with executed lines plus a pending de-obligation is approved as As-Is and gets the 3-step tracker, which matches what the mod actually procures. Once OPS-6489 applies de-obligations at approval and `mod_type()` counts them, these mods get all six steps with no change here. Counting pending de-obligations now was rejected: the mod would run steps 2–4 for work it doesn't contain, and the next mod would count the same de-obligation again. *(Add to the PR description.)*
- **Which mods get a tracker:** every approved mod. An **As-Is** mod is one whose only change moves BLIs from Planned to Executing, which is what `mod_type()` already returns as AS_IS when there are no edits. It gets steps 1, 5 and 6. Every other combination gets all 6 steps, including Admin-only mods such as a COR change, and Modified LOE mods, with or without executed BLIs.
- **As-Is storage:** keep 6 steps, with steps 2–4 created as SKIPPED.
- **Mod number:** comes from step 6's Modification # field (`award_modification_number`; options are "Base" and P00001–P00020, kept the same in `AWARD_MODIFICATION_NUMBERS` and `MODIFICATION_NUMBER_OPTIONS`). It is copied to `AgreementMod.number` at award approval and shown in the entry's Modification # field.
- **Seed data:** add a mod-tracker fixture for local and E2E testing (done; see Progress).
- **No feature flag:** the feature ships complete.
- **Dashboard:** mod trackers count in the Procurement Dashboard's per-step agreement counts.
- **De-obligate:** not merged yet but coming soon. Key step-shape logic off "is As-Is" vs. everything else, so a new mod type gets all 6 steps automatically.
- **Step 6 Modification # default for a mod:** never "Base". Start on the next P0000N, one after the highest number already used on the agreement's awarded mods. Leave it blank when that can't be worked out. Today the frontend `getSeededAwardFields` (`frontend/src/components/Agreements/AwardRequestForm/awardForm.helpers.js:69`) falls back to `DEFAULT_MODIFICATION_NUMBER`, so it needs the tracker's award type or mod info.
- **One Start Modification per mod; edits join it until Pre-Award (2026-12-14, replaces the 2026-12-11 "no joins" entry and the two join decisions below).** Start Modification is disabled while a mod is in procurement, so no second request joins it. Edits saved meanwhile join it directly, until its Pre-Award approval is requested; de-obligations wait for the next mod (see Staging Feedback).
- **~~One contract mod in procurement at a time~~ (2026-11-24, superseded 2026-12-11).** An agreement has at most one active contract-mod tracker. Edits stay pending as before, and users still Start a Contract Modification for the Division Director to approve. When an agreement already has a mod in procurement, the approval **joins** it: the edits attach to the same `AgreementMod`, and the budget lines link to the same procurement action and tracker, so its locks and award cover them. If the joined work changes the mod's type (e.g. As-Is → Admin or Modified LOE), `AgreementMod.mod_type` is recomputed and steps 2–4 come back from SKIPPED. A tracker already past step 1 moves back to step 2, keeping the later step's data. Edits are attached as new rows next to the earlier ones (no in-place merge); the history shows each field's net change. Once the tracker is COMPLETED, the next approval starts a new mod.
- **~~Joins stop once Pre-Award approval is requested~~ (2026-11-24, superseded 2026-12-11).** Pre-Award approval (step 5) reviews a fixed scope: the COR requests it from a page listing the mod's own budget lines and totals, the Division Director approves exactly those lines and amounts, and the Budget Team then submits a requisition for that total while the Final Consensus Memo goes to HCAS. A request joining after that would add lines and amount changes to a scope already approved and requisitioned, and step 6 would award and obligate lines that no Pre-Award approval or requisition covered. After award approval it's worse: the mod's lines are already Obligated, so a newly joined line would stay Executing with no step left to obligate it. So the mod takes new requests only until its Pre-Award approval is requested (a decline reopens it). After that, Start Contract Modification is blocked with a reason (`Agreement.is_active_contract_mod_locked`) and `submit` rejects, until the tracker completes; the agreement's budget lines are locked too (see Lock scope). `_approve` re-checks under a row lock, so a request sent before the Pre-Award request can't be approved after it.
- **Lock scope (2026-12-01):** no mods or edits after a Pre-Award request. A mod's tracker locks the whole agreement, as the initial award's does; the per-line scope and "corrections join the frozen mod" were both dropped.
- **Tab default:** everyone opens on the newest tracker for now (prototype/MVP). There is no per-user default; the future dropdown lets anyone switch trackers.
- **Step wording:** mods reuse the current step copy for now (prototype phase).
- **History entry (2026-11-24, replaces "award approval"):** a contract mod's Award & Modification History entry appears at the Division Director's approval, so its batched edits are visible while it's in procurement; its award fields show TBD until the award is approved. The initial award still appears at award approval. A mod's heading reads "FY 2025 Contract Modification (03/01/2025)": the fiscal year and date of its award once awarded, otherwise of the Division Director's approval (`AgreementMod.mod_date`). Each mod entry carries its edits, netted per field (same data as the edit cards).
- **History accordion design (2026-12-02):** a mod's accordion gets its own design in a separate issue (Modification Information: Modification Date, Modification #, Modification Amount, Obligated to Date, Contract Total to Date; Contract Information; Requisition Information). This branch only supplies the data and leaves the accordion's rendering as on main. `obligated_to_date` is everything obligated on the agreement through that award, fees included (the initial award's lines plus each modification's awarded up to it, legacy imported cycles included), null until awarded; Contract Total to Date is the existing `contract_total` snapshot.

## Open Questions
None. Both team questions were answered on 2026-11-23 (see Decisions).

### Reference: the step-wording question as sent to the team

> For contract mods, each approved mod will get its own Procurement Tracker. As-Is mods use steps 1, 5 and 6, and every other mod uses all 6 steps. The current step instructions are written for a new award going out for solicitation. A mod is on an awarded contract that already has a vendor, so some of this wording may not fit. Should mods reuse this copy, or do they need mod-specific wording? Wording in question:
>
> - **Step 1 – Acquisition Planning:** "Once the pre-solicitation package is sufficiently drafted and signed by all parties, send it to the Procurement Shop and check this step as complete."
> - **Step 2 – Pre-Solicitation:** "Edit the pre-solicitation package in collaboration with the Procurement Shop. Once the documents are finalized, go to the Documents Tab, upload the final and signed versions, and check this step as complete. If you have a target completion date for when the package will be finalized, enter it below."
> - **Step 3 – Solicitation:** "Once the Procurement Shop has posted the Solicitation and it's "on the street", enter the Solicitation Start and End Dates. After all proposals are received, vendor questions have been answered, and evaluations are starting, check this step as complete."
> - **Step 4 – Evaluation:** "Complete the technical evaluations and any potential negotiations. If you have a target completion date for when evaluations will be complete, enter it below. Once you internally select a vendor check this task as complete (Internally means internal to OPRE, before you send the Final Consensus Memo to the Procurement Shop)."
> - **Step 5 – Pre-Award (As-Is mods use this step too):** "All agreements need Pre-Award Approval before the Final Consensus Memo can be sent to the Procurement Shop. Review the Vendor Price Sheet and make any edits or budget line status changes as needed. After final edits are approved by the Division Director(s), come back here and click Request Pre-Award Approval." and "Once you receive Pre-Award Approval, and the Budget Team submits the requisition, upload the Final Consensus Memo to the HHS Consolidated Acquisition Solution (HCAS), and check this step as complete. If you have a target completion date for when the Final Consensus Memo will be sent, enter it below."

Source files: `frontend/src/components/Agreements/ProcurementTracker/ProcurementTrackerStep{One..Five}/ProcurementTrackerStep{One..Five}.jsx`. Step 1 is at L82 (L119 has the same text), step 2 at L118, step 3 at L115, step 4 at L100, and step 5 at L151 and L157.
