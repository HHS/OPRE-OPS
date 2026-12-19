import { create, enforce, test } from "vest";

const DATE_FORMAT_REGEX = /^(0[1-9]|1[0-2])\/(0[1-9]|[12][0-9]|3[01])\/\d{4}$/;

/**
 * Vest validation suite for the ServicesComponentForm required fields.
 *
 * Expected data fields:
 *   - servicesComponentSelect: number — the selected SC number
 *   - popStartDate, popEndDate: string — Period of Performance dates (MM/DD/YYYY), optional
 */
const suite = create((data = {}) => {
    test("servicesComponentSelect", "This is required information", () => {
        // servicesComponentSelect is a number (the SC number); treat 0 / falsy as blank
        enforce(data.servicesComponentSelect).isNumeric().greaterThan(0);
    });

    // Neither PoP date is required, so only validate format once the user has typed something --
    // this is the same check BudgetLinesForm's datePickerSuite runs for needByDate, and without it
    // the only thing standing between a malformed date and a saved SC was the browser's own
    // validation bubble (OPS-3539).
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
