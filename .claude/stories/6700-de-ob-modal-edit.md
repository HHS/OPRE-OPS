---
issue: 6700
branch: OPS-6700/de-ob-modal-text
---

# De-ob modal edit

## Goal

Update the de-obligation confirmation modal's body text to match wording the client asked for during the de-obligation demo.

## Acceptance Criteria

- [ ] Edit the non-bold modal text that appears when a user clicks Save & Exit after changing the amount of an obligated budget line on an awarded agreement to read 'De-obligating funding will update the total for this budget line and the agreement, but will not immediately impact the CAN's available funding. All de-obligations require a contract modification in order to process.' (should match image below)

## Technical Details

### Approach

One-string copy change. The modal is the one `handleDeObligateBudgetLine` opens (heading "Editing an obligated budget line can only be completed for de-obligations..."); the issue's screenshot matches it. Its `description` currently ends "...will not immediately impact the CAN balance." Change "the CAN balance" to "the CAN's available funding". The heading and the rest of the sentence already match the issue.

Note: the AC says the modal appears on "Save & Exit", but in the code (and the screenshot) it opens when the user picks De-obligate on an Obligated line, before the form opens. The screenshot is the source of truth, so the change goes in that modal.

### Key Files

- `frontend/src/components/BudgetLineItems/CreateBLIsAndSCs/CreateBLIsAndSCs.hooks.js` (`handleDeObligateBudgetLine`, ~line 945)

### Testing Strategy

No new test. This is static copy with no logic, and `docs/TESTING.md` says not to test trivial code. No unit, component or Cypress test asserts this string today (checked `frontend/src` and `frontend/cypress`), so nothing needs updating. Check it by eye in the running app: open an Awarded contract with an Obligated budget line, choose De-obligate, and compare the modal to the issue screenshot.

### Constraints

None noted.
