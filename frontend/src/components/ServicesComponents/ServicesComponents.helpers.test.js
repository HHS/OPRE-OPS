import { describe, expect, it } from "vitest";
import { hasObligatedBudgetLines } from "./ServicesComponents.helpers";

describe("hasObligatedBudgetLines", () => {
    const parentSc = { id: 1, number: 2 };
    const subComponentSc = { id: 2, number: 2, sub_component: "A" };

    it("returns false when no budget line is Obligated", () => {
        const budgetLines = [{ services_component_id: 1, serviceComponentGroupingLabel: "2", status: "PLANNED" }];
        expect(hasObligatedBudgetLines(parentSc, budgetLines)).toBe(false);
    });

    it("returns true when an Obligated line's grouping label matches the SC", () => {
        const budgetLines = [{ services_component_id: 1, serviceComponentGroupingLabel: "2", status: "OBLIGATED" }];
        expect(hasObligatedBudgetLines(parentSc, budgetLines)).toBe(true);
    });

    it("does not treat a sub-component's Obligated line as belonging to its parent, even though they share a number (OPS-3268)", () => {
        // Sub-component "2-A" has an Obligated line; the parent "2" itself has none. Matching by
        // bare number alone (ignoring the sub-component suffix) would incorrectly flag the
        // parent as having an Obligated line too.
        const budgetLines = [{ services_component_id: 2, serviceComponentGroupingLabel: "2-A", status: "OBLIGATED" }];
        expect(hasObligatedBudgetLines(parentSc, budgetLines)).toBe(false);
    });

    it("correctly flags the sub-component itself when its own line is Obligated (OPS-3268)", () => {
        const budgetLines = [{ services_component_id: 2, serviceComponentGroupingLabel: "2-A", status: "OBLIGATED" }];
        expect(hasObligatedBudgetLines(subComponentSc, budgetLines)).toBe(true);
    });
});
