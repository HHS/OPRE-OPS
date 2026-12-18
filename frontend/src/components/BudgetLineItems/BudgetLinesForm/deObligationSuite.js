import { create, test, enforce, mode, Modes } from "vest";

/**
 * Validates the amount to de-obligate from an Obligated budget line (OPS-6488): must be a
 * number from $0 up to the line's amount before this modification's de-obligation (maxAmount,
 * see getAmountBeforeDeObligation) -- so the line can be de-obligated in full. $0 is allowed so
 * a saved de-obligation can be undone.
 */
const suite = create((data, maxAmount = 0) => {
    mode(Modes.ALL);

    test("requestedAmount", "This is required information", () => {
        enforce(data.requestedAmount).isNotNullish();
    });

    test("requestedAmount", "The de-obligated amount can't be negative", () => {
        enforce(data.requestedAmount).greaterThanOrEquals(0);
    });

    test(
        "requestedAmount",
        "The de-obligated amount can't be more than the budget line's amount before this de-obligation",
        () => {
            enforce(data.requestedAmount).lessThanOrEquals(maxAmount);
        }
    );
});

export default suite;
