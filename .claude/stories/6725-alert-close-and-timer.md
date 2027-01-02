---
issue: 6725
branch: OPS-6725/alert-close-and-timer
---

# Alert close icon can't be used by keyboard, and alerts don't pause or restart their 6-second timer

## Goal

Keep the 6-second auto-dismiss on the page-top (non-toast) alerts. Around it, make the close control a real keyboard- and screen-reader-usable button, pause the timer while the alert is hovered or focused, and give each new alert its own full timer and announcement.

## Acceptance Criteria

- [ ] Anyone can close a message, including keyboard and screen reader users.
- [ ] A message doesn't disappear while someone is pointing at it or has moved keyboard focus into it.
- [ ] Each new message gets its full 6 seconds and is read out by screen readers, even when it repeats the one before it.

## Technical Details

### Approach

1. **Close button:** in `Alert.jsx:183-193`, replace the non-toast `FontAwesomeIcon onClick` with the same `<button type="button" aria-label="Close notification">` the toast branch uses (`:170-181`). Keep `data-cy="close-alert"` on it, because six Cypress specs click it. Drop `title="close"` and `usa-tooltip`. Keep honoring `isCloseable: false`; today only toasts set it.
2. **Fresh timer and re-announce per alert:** in `DefaultLayout.jsx:51`, key the non-toast `<Alert />` on `state.alert.id`. `setAlert` already increments `id` on every call, identical text included (`alertSlice.js:30`). `clearState` resets it to 0, which is fine for back-to-back keys.
3. **Pause on hover or focus:** track a hover flag and a focus flag on the alert root. Clear the timer on `mouseenter`/`focusin`. On `mouseleave`/`focusout` (ignore a `focusout` whose `relatedTarget` is still inside the alert), start a **fresh** 6s timer only when neither flag is set. The issue says "fresh", so the timer restarts rather than resuming what was left. Start the timer from a callback, not from the `[dispatch, waitTime, isToastMessage]` effect. Keep `waitTime = 6000`.
4. **Announce every type:** `handleRole` (`Alert.jsx:100-110`) returns `""` for warning and info, so those alerts are never announced. Give warning alerts `role="alert"` and info alerts `role="status"`. Keep error as `alert` and success as `status`. If a manual screen reader check shows remounted `status` alerts aren't read, fall back to the pre-mounted, alternating live-region pattern in `ToastAnnouncer.jsx`.

Out of scope (issue Open Questions, waiting on UX): making errors stay until closed, or showing them next to Save (WCAG 2.2.1).

### Key Files

- `frontend/src/components/UI/Alert/Alert.jsx`: close button, pause logic, roles
- `frontend/src/components/Layouts/DefaultLayout/DefaultLayout.jsx`: `key` on the non-toast `<Alert />`
- `frontend/src/components/UI/Alert/alertSlice.js`: `id` source (reference only, no change expected)
- `frontend/src/components/UI/Alert/ToastAnnouncer.jsx`: live-region fallback pattern (reference)
- `frontend/src/components/UI/Alert/Alert.toast.test.jsx`: add a banner (non-toast) `describe` block
- `frontend/src/components/UI/Alert/Alert.test.jsx`
- `frontend/src/components/Layouts/DefaultLayout/DefaultLayout.test.jsx`
- Cypress specs that use `[data-cy='close-alert']` (must keep passing): `agreementDetailsEdit.cy.js`, `editAgreement.cy.js`, `agreementDetails.cy.js`, `reviewChangeRequestsAtCardLevel.cy.js`, `approveChangeRequestsAtAgreementLevel.cy.js`, `procurementShopChangeRequest.cy.js`

### Testing Strategy

Vitest + RTL with `vi.useFakeTimers()` and `act(() => vi.advanceTimersByTime(...))`, in a new `describe("Alert as a banner (not a toast)")` in `Alert.toast.test.jsx`. That file already has a real store and setup helpers. No new E2E; existing Cypress specs cover closing through `data-cy="close-alert"`.

- **AC1:** the close control is `getByRole("button", { name: "Close notification" })`. Tab reaches it, and Enter and Space close the alert. `isCloseable: false` renders no button.
- **AC2:** hover, advance 7000ms, still visible. Unhover, advance 5999ms, still visible; 1ms more and it's gone. Same shape for focus and blur. Moving focus between elements inside the alert doesn't restart the timer.
- **AC3:** advance 4000ms, dispatch the same `setAlert` again, advance 4000ms, still visible. In `DefaultLayout.test.jsx`, a repeated dispatch renders a new alert element (remount). Warning alerts have `role="alert"`, and info alerts have `role="status"`.

These are accessibility-relevant interactions (keyboard operability, live-region announcements), so the tests are required, not optional.

### Constraints

- Keep `waitTime = 6000`.
- Keep `data-cy="close-alert"` on the new button.
- No open PRs change seed data.

## Verification Plan

| AC | Proof | Role | Starting record | Steps → expected result |
|----|-------|------|-----------------|-------------------------|
| 1 | UI | System Owner | agreement ID 9 (Interoperability Initiatives) | Open agreement → Edit → add text to Description → Save → success banner appears → press Tab until the X is focused (visible focus ring; a screen reader says "Close notification, button") → press Enter → banner closes |
| 2 | UI | System Owner | agreement ID 9 | Edit → Save → point at the banner and hold still for 10s → it stays → move the pointer away → it disappears about 6s later. Repeat using Tab to move focus into the banner instead of the mouse |
| 3 | Test only | — | — | "a repeated banner › gets its own full six seconds instead of the first one's timer" and "a repeated banner › is a new live region, so a screen reader reads it again even when the text is the same" in `DefaultLayout.test.jsx`, plus "reads out a %s banner as a live region (role %s)" in `Alert.toast.test.jsx` |

**Seed data to add:** None. Existing seed data covers every UI row. The issue's own reproduction (a services component with a modification in review) has no seeded record. The only modification rows, on agreements 523 and 533, are approved. The success banner on agreement 9 shows the same component.

## Proof

Review: `/ops-pr-review` → NOT BLOCKING after 1 fix round(s) (2027-01-01)
Tested at: d63155d35
Plan fingerprint: b2dc74f109c426b5703d0b5137b2f36595f6eefe
Captures: /Users/josbell/Dev/OPRE-OPS/.claude/worktrees/scratch-vs-poc-project-feff8d/.playwright-mcp/finish-story-6725/ (git-ignored, not committed)

| AC | Result | Evidence |
|----|--------|----------|
| 1 | PASS | /Users/josbell/Dev/OPRE-OPS/.claude/worktrees/scratch-vs-poc-project-feff8d/.playwright-mcp/finish-story-6725/ac1-before.png, /Users/josbell/Dev/OPRE-OPS/.claude/worktrees/scratch-vs-poc-project-feff8d/.playwright-mcp/finish-story-6725/ac1-close-focused.png, /Users/josbell/Dev/OPRE-OPS/.claude/worktrees/scratch-vs-poc-project-feff8d/.playwright-mcp/finish-story-6725/ac1-after.png: after Save, Shift+Tab reached a real `<button>` named "Close notification" inside the banner (visible focus ring); Enter closed the banner and focus returned to "Agreement Details" |
| 2 | PASS | /Users/josbell/Dev/OPRE-OPS/.claude/worktrees/scratch-vs-poc-project-feff8d/.playwright-mcp/finish-story-6725/ac2-before.png, /Users/josbell/Dev/OPRE-OPS/.claude/worktrees/scratch-vs-poc-project-feff8d/.playwright-mcp/finish-story-6725/ac2-hovered-10s.png, /Users/josbell/Dev/OPRE-OPS/.claude/worktrees/scratch-vs-poc-project-feff8d/.playwright-mcp/finish-story-6725/ac2-after-pointer-left.png, /Users/josbell/Dev/OPRE-OPS/.claude/worktrees/scratch-vs-poc-project-feff8d/.playwright-mcp/finish-story-6725/ac2-focused-10s.png, /Users/josbell/Dev/OPRE-OPS/.claude/worktrees/scratch-vs-poc-project-feff8d/.playwright-mcp/finish-story-6725/ac2-after-focus-left.png: the banner stayed 10s+ while hovered and 10s+ while keyboard focus was in it; each time it was still up ~5s after leaving and gone by ~7s |
| 3 | PASS | "a repeated banner › gets its own full six seconds instead of the first one's timer", "a repeated banner › is a new live region, so a screen reader reads it again even when the text is the same" (`DefaultLayout.test.jsx`) and "reads out a %s banner as a live region (role %s)" ×5 (`Alert.toast.test.jsx`) passed: 7 tests |
