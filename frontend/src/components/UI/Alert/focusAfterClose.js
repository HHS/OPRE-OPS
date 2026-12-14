const FOCUSABLE_SELECTOR =
    'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Where keyboard focus can go when an alert closes: its close button unmounts, so focus would
 * otherwise drop to <body> (WCAG 2.4.3). The focusable elements after the alert, in order, then
 * the page's main content.
 * @param {HTMLElement | null} alertElement
 * @returns {HTMLElement[]}
 */
export const getFocusCandidatesAfterClose = (alertElement) => {
    const following = alertElement
        ? Array.from(document.querySelectorAll(FOCUSABLE_SELECTOR)).filter(
              (element) =>
                  !alertElement.contains(element) &&
                  Boolean(alertElement.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING)
          )
        : [];
    return [...following, document.getElementById("main-content")].filter((element) => element instanceof HTMLElement);
};

/**
 * True when focus has nowhere to be: the close button that had it is gone. A user who has already
 * moved on to another control keeps their place.
 * @returns {boolean}
 */
export const isFocusLost = () => !document.activeElement || document.activeElement === document.body;

/**
 * Move focus only if it was lost, to the first candidate that actually takes it (a hidden or inert element matches the
 * selector but can't).
 * @param {HTMLElement[]} candidates
 */
export const restoreFocus = (candidates) => {
    if (!isFocusLost()) return;
    for (const candidate of candidates) {
        // Keep the page where it is: only the focus moves.
        candidate.focus({ preventScroll: true });
        if (document.activeElement === candidate) return;
    }
};
