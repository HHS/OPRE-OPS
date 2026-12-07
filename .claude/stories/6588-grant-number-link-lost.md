---
issue: 6588
branch: claude/story-6588-init-dd9bd6
---

# Budget line can lose its grant number link after an edit-bundle save

## Goal

Saving the "Edit Agreement and Budget Lines" page doesn't invalidate the cached grant-number list, so saving budget lines on the Budget Lines tab shortly after can silently null out a budget line's `grant_number_id`. Fix the missing RTK Query cache invalidation so the link is preserved.

## Acceptance Criteria

- [ ] After saving the "Edit Agreement and Budget Lines" page, the Budget Lines tab's grant-number editor reflects newly added/edited/deleted grant numbers, even when opened within ~60 seconds of the save (no stale RTK Query cache).
- [ ] Saving budget lines on the Budget Lines tab after an edit-bundle save does not null out any budget line's `grant_number_id` for a grant number that still exists.
- [ ] `updateAgreementEditBundle`'s `invalidatesTags` includes `"GrantNumbers"`; no other grant-number-modifying mutation is left missing the tag.
- [ ] An automated test fails without the fix and passes with it (an RTK Query test asserting the bundle-save mutation invalidates the grant-number list cache).
- [ ] The bug is reproduced manually per the issue's steps before the fix is made, and manually verified as resolved after the fix, in addition to the automated test.

## Technical Details

### Approach

*Inferred and verified against the code — not developer-given.*

Add `"GrantNumbers"` to `updateAgreementEditBundle`'s `invalidatesTags` array in `frontend/src/api/opsAPI.js` (~line 277-283). This is confirmed to be a single-line fix:

- `updateAgreementEditBundle` (PATCH `/agreements/{id}/edit-bundle`) currently invalidates `["Agreements", "BudgetLineItems", "AgreementHistory", "ServicesComponents", "ChangeRequests"]` — missing `"GrantNumbers"` — even though the backend bundle endpoint (`backend/ops_api/ops/services/agreement_edit_bundle.py`, ~lines 118-167) does create/update/delete grant numbers in the same PATCH.
- The three dedicated grant-number mutations (`addGrantNumber`, `updateGrantNumber`, `deleteGrantNumber`, opsAPI.js:1277-1313) already invalidate `"GrantNumbers"` correctly — `updateAgreementEditBundle` is the only mutation found missing it. No other bundle-like endpoint exists.
- `AgreementBudgetLines.jsx` (Budget Lines tab, ~line 110) calls `useGetGrantNumbersListQuery(agreement?.id, { skip: !agreement?.id })` with no `refetchOnMountOrArgChange` — it relies entirely on tag invalidation, so no separate mount-time-refetch change is needed once the tag is added.
- `addGrantNumberIdToBLI` (`frontend/src/components/BudgetLineItems/CreateBLIsAndSCs/CreateBLIsAndSCs.helpers.js:243-265`) is where the null-out happens: it looks up each BLI's `grant_number_id` in the (currently stale) grant-number list and nulls it when not found. Once the cache is fresh, the lookup succeeds — no change needed here.

### Key Files

- `frontend/src/api/opsAPI.js` — add `"GrantNumbers"` to `updateAgreementEditBundle`'s `invalidatesTags` (~line 277-283)
- `frontend/src/api/opsAPI.test.js` — add a regression test (dispatch `getGrantNumbersList.initiate`, then `updateAgreementEditBundle.initiate`, then `getGrantNumbersList.initiate` again; assert the MSW handler was hit twice) — follow the existing pattern at ~lines 1633-1665 ("submitting a contract modification refreshes the Services Components (OPS-3268)")
- `frontend/src/pages/agreements/review/EditAgreementAndBudgetLines.jsx` — the page that fires the bundle mutation (no change expected; reference for manual repro)
- `frontend/src/components/Agreements/AgreementBudgetLines.jsx` — the Budget Lines tab reading the grant-number list (no change expected; reference for manual repro)
- `frontend/src/components/BudgetLineItems/CreateBLIsAndSCs/CreateBLIsAndSCs.helpers.js` — `addGrantNumberIdToBLI`, where the null-out currently happens (no change expected; reference for manual repro)

### Testing Strategy

*Inferred from existing repo patterns — not developer-given, except the manual+automated requirement below.*

One RTK Query integration test in `frontend/src/api/opsAPI.test.js` proves both the bug and the fix (red before, green after): dispatch `getGrantNumbersList.initiate(agreementId)` to populate the cache, dispatch `updateAgreementEditBundle.initiate(...)` (MSW-mocked success), then dispatch `getGrantNumbersList.initiate(agreementId)` again and assert MSW's handler was called a second time (cache invalidated, not served stale). This follows the existing pattern at opsAPI.test.js:1633-1665. A complementary existing test (`CreateBLIsAndSCs.hooks.test.js`, ~line 2349, "disassociates a grant BLI...") already proves the null-out *symptom* given a stale list, but not the cache-staleness *cause* — the opsAPI-level test above is what actually proves this bug/fix.

**Per explicit developer instruction, confirm the bug with both manual and automated testing before implementing the fix:**
- Manual: `docker compose up --build`, open a GRANT-type agreement with existing budget lines, add a new grant number on "Edit Agreement and Budget Lines" and save, then within ~1 minute open the agreement's Budget Lines tab and edit/save a budget line that should reference the new grant number — confirm its `grant_number_id` is nulled (reproducing the bug). Repeat after the fix to confirm it's resolved.
- Automated: the opsAPI.js test above should fail before the fix and pass after.

### Constraints

Confirm the bug via manual testing and automated testing before fixing — per explicit developer instruction, don't just trust the issue's code trace.
