import { create, enforce, test } from "vest";

const DATE_FORMAT_REGEX = /^(0[1-9]|1[0-2])\/(0[1-9]|[12][0-9]|3[01])\/\d{4}$/;

/**
 * Vest validation suite for the GrantNumberForm's Period of Performance fields.
 *
 * Expected data fields:
 *   - popStartDate, popEndDate: string — Period of Performance dates (MM/DD/YYYY), optional
 */
const suite = create((data = {}) => {
    // Neither PoP date is required, so only validate format once the user has typed something --
    // mirrors ServicesComponentForm/suite.js (OPS-3539), closing the same gap here: without this,
    // a malformed date (e.g. a 2-digit year) is silently sent to formatDateForApi, which produces
    // a wrong date string instead of rejecting it.
    if (data.popStartDate) {
        test("popStartDate", "Date must be MM/DD/YYYY", () => {
            enforce(data.popStartDate).matches(DATE_FORMAT_REGEX);
        });
    }
    if (data.popEndDate) {
        test("popEndDate", "Date must be MM/DD/YYYY", () => {
            enforce(data.popEndDate).matches(DATE_FORMAT_REGEX);
        });
    }
});

export default suite;
