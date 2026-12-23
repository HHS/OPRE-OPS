---
issue: 6673
branch: OPS-6673/declined-mod-keeps-edits
---

# Declining a contract modification keeps edits made after award

## Goal

When the Division Director declines a request to start a modification, every edit made after award stays applied and pending, including a COR change, so the COR can send it again without redoing work. Today a decline undoes a COR change and removes its card; that's the only behavior this story changes.

## Acceptance Criteria

- [ ] When the Division Director declines a request to start a modification, Planned lines in it stay Planned.
- [ ] Cards for edits made to the agreement after award stay displayed, and those edits stay applied. This includes a COR change.
- [ ] After a decline, Start Modification becomes available again, and the COR can request approval another time.

## Technical Details

### Approach

AC 1 and AC 3 already hold on main, and existing tests cover them. AC 2 holds for every edit type except a COR change. The work is to stop `_decline` reverting the COR change, so it behaves like Modified LOE and de-obligation edits (decided with the developer: keep the COR change, as AC 2 and UX's answer say).

1. `_decline` (`backend/ops_api/ops/services/contract_modification_requests.py:245-253`): only set `status = DECLINED`. Keep the COR edit on the declined request, so its history still shows what was declined. Remove the `declined_project_officer_change` / `project_officer_revert` attributes (`:72-75`) and fix the module docstring (`:5-6`).
2. Review resource (`backend/ops_api/ops/resources/contract_modification_edits.py:204-205, 230-232`): take `project_officer_change` from the request's edits only, and drop `project_officer_revert` from the event metadata.
3. History (`backend/models/agreement_history.py`): remove the `create_cor_revert_history_events` call (`:504`) and the function (`:691`). The "Contract Modification Declined" message stays.
4. Remove `revert_project_officer_change` (`backend/ops_api/ops/services/contract_modification_edits.py:795-819`), which has no other callers. Keep `cleared_alternate_project_officer_id` and `alternate_to_restore_on_change_back`, since a manual change back to the old COR still uses them; fix their docstrings (`:741-742, :787-788`). Then run `/dead-code-after-removal-sweep`.
5. Fix the `ContractModificationEdits.jsx:19-20` docstring. No frontend logic change: the cards and the Start modification button already follow the API.

No migration.

### Key Files

- `backend/ops_api/ops/services/contract_modification_requests.py`
- `backend/ops_api/ops/resources/contract_modification_edits.py`
- `backend/ops_api/ops/services/contract_modification_edits.py`
- `backend/models/agreement_history.py`
- `backend/ops_api/tests/ops/agreement/test_cor_change_awarded.py`
- `backend/ops_api/tests/ops/features/start_contract_modification_cor_change.feature` and `test_start_contract_modification_cor_change.py`
- `frontend/src/components/Agreements/ContractModificationEdits/ContractModificationEdits.jsx` (docstring) and `.test.jsx`
- `backend/data_tools/data/agreements_and_blin_data.json5` (new seed contract, see Verification Plan)

### Testing Strategy

Required: this changes workflow state, data writes and audit history.

- **pytest, `test_cor_change_awarded.py`** (main coverage):
  - Rewrite `test_declining_a_cor_change_reverts_the_cor_and_removes_the_card` (`:839`): after a decline the new COR stays, one pending COR edit remains with `in_review` false, no "changed back" history entry, the COR lock is lifted, and a second submit returns 201 with the COR edit in it. Also assert a Planned current-FY line in the request is still Planned.
  - Rewrite `:1007` (with a Modified LOE edit) so both edits stay pending, and `:885` so the Alternate stays cleared and the card keeps `cleared_alternate_project_officer_id`.
  - Delete `:905` and `:921`, which only test the removed revert.
  - Extend `:1156` with a decline step that checks the lock is lifted.
- **BDD:** add a decline scenario to `start_contract_modification_cor_change.feature`, reusing the decline step from `test_start_contract_modification.py:89`.
- **Vitest + RTL, `ContractModificationEdits.test.jsx`:** a DECLINED request plus a pending COR edit renders the Admin Change card without In Review, and Start modification is enabled.
- **No new E2E.** Run `startContractModification.cy.js` locally with `ENABLE_MODIFIED_LOE_EDITS=true`; its `clearPendingCorChange` cleanup should still work.

### Constraints

- **Rebase onto main after [PR 6677](https://github.com/HHS/OPRE-OPS/pull/6677) merges, before `/finish-story`.** It changes de-obligation behavior (applies on save) and rewrites decline-related de-obligation tests, so the review and proof should run on the merged code. It also edits `contract_modification_requests.py` (`_approve`, not `_decline`) and the same seed file.
- **Seed IDs:** 6677 takes agreement 531, procurement action 125, services component 76 and budget lines 90016-90017. Use the next ones below.
- **Decline modal copy** (`frontend/src/hooks/useContractModificationReview.hooks.js:49`, "The agreement will remain as it was before the change was requested.") becomes untrue. Don't change it here: flag it to UX in the PR, since the client prefers established wording.
- Modified LOE and de-obligation edits staying pending after a decline is intended behavior, not a bug.
- Local manual testing needs `ENABLE_MODIFIED_LOE_EDITS=true`; it's on in dev, so previews have it.

## Verification Plan

Roles: **User Demo** (user 521, on the agreement's team) makes the edits; **Division Director** (Dave Director, user 522) reviews. Every row needs a new seeded contract, because no seeded contract can reach the starting state: 523 has a mod in procurement, 525 and the 6677 fixture must stay free of pending edits, and 526-530 belong to E2E specs.

| AC | Proof | Role | Starting record | Steps → expected result |
|----|-------|------|-----------------|-------------------------|
| 1 | UI + test (rewritten `:839` test) | User Demo, then Division Director | agreement ID 532 (to seed) | As User Demo: SCs & Budget Lines → Edit → add a budget line in Base Period 1 with a future date in the current FY (for example tomorrow) and CAN G994426 → Save & Exit (it saves as Draft) → Change BL Status → Change Draft Budget Lines to Planned Status → select the line → Change BL Status → Save changes → Agreement Details → Edit → change the COR from Chris Fortunato to another user, save → Award & Modifications → Start modification → select the Planned line → Send to Approval. As Division Director: For Review list → the request → Review Agreement → Decline → confirm. As User Demo → Budget Lines tab shows the new line still **Planned** |
| 2 | UI + test (rewritten `:839`, `:885`, `:1007`; new BDD scenario) | User Demo | agreement ID 532, after AC 1's decline | Award & Modifications → "Contract Modification Declined" alert shows; the Admin Change card (COR: Chris Fortunato → new COR) and the new-line card are still listed, without In Review → Details tab shows the **new** COR → History has no "COR changed back" entry |
| 3 | UI + test (resubmit assertion; BDD "I can send a new contract modification") | User Demo, then Division Director | agreement ID 532, after AC 1's decline | **Start modification** is enabled → click it → the review lists the COR change and the other edits, and the Planned line can be selected → Send to Approval → "Contract Modification Sent to Approval", cards show In Review → as Division Director the request is in the For Review list again |

**Seed data to add:** in `backend/data_tools/data/agreements_and_blin_data.json5`, CONTRACT 532 "Decline Keeps Edits Test Contract (OPS-6673)", modeled on 525: Awarded with procurement action 126 (AWARDED); COR 500, Alternate 522, team member 521; project 1002; awarding entity 4; one Obligated line 90018 (CAN 504, FY2044); services component 77 with period 2026-10-01 to 2045-06-13, so a current-FY Planned line can be added. No seeded Planned line, edits or request: the tester creates them in the app. Re-run the count-based tests after adding it: E2E `agreementList.cy.js`, `canDetail.cy.js`, `budgetLineItemsList.cy.js`, `portfolioDetail.cy.js`, and the FY2043/2044 agreement count test in `backend/ops_api/tests/ops/agreement/test_agreement.py` (~line 93).
