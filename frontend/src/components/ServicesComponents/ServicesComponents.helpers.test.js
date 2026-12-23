import { describe, expect, it } from "vitest";
import { hasExecutingBudgetLines, hasInReviewBudgetLines, hasObligatedBudgetLines } from "./ServicesComponents.helpers";

describe("hasObligatedBudgetLines", () => {
    const parentSc = { id: 1, number: 2 };
    const subComponentSc = { id: 2, number: 2, sub_component: "A" };

    it("returns false when no budget line is Obligated", () => {
        const budgetLines = [{ services_component_id: 1, services_component_number: 2, status: "PLANNED" }];
        expect(hasObligatedBudgetLines(parentSc, budgetLines)).toBe(false);
    });

    it("returns true when an Obligated line's number matches the SC", () => {
        const budgetLines = [{ services_component_id: 1, services_component_number: 2, status: "OBLIGATED" }];
        expect(hasObligatedBudgetLines(parentSc, budgetLines)).toBe(true);
    });

    it("also flags the parent when a sibling sub-component's line is Obligated, since they share a number (OPS-3268)", () => {
        // Sub-component "2-A" has an Obligated line; the parent "2" shares its bare number.
        // Deleting the parent removes the WHOLE same-number group together (makeDeleteCase
        // filters by bare number), so the parent's icon must be disabled too, not just the
        // sub-component's own (caught in human review).
        const budgetLines = [{ services_component_id: 2, services_component_number: 2, status: "OBLIGATED" }];
        expect(hasObligatedBudgetLines(parentSc, budgetLines)).toBe(true);
    });

    it("flags the sub-component itself when its own line is Obligated (OPS-3268)", () => {
        const budgetLines = [{ services_component_id: 2, services_component_number: 2, status: "OBLIGATED" }];
        expect(hasObligatedBudgetLines(subComponentSc, budgetLines)).toBe(true);
    });

    it("does not flag an SC whose line is only Executing, not Obligated", () => {
        const budgetLines = [{ services_component_id: 1, services_component_number: 2, status: "IN_EXECUTION" }];
        expect(hasObligatedBudgetLines(parentSc, budgetLines)).toBe(false);
    });
});

describe("hasExecutingBudgetLines (issue #3268)", () => {
    const parentSc = { id: 1, number: 2 };
    const subComponentSc = { id: 2, number: 2, sub_component: "A" };

    it("returns false when no budget line is Executing", () => {
        const budgetLines = [{ services_component_id: 1, services_component_number: 2, status: "PLANNED" }];
        expect(hasExecutingBudgetLines(parentSc, budgetLines)).toBe(false);
    });

    it("returns true when an Executing line's number matches the SC", () => {
        const budgetLines = [{ services_component_id: 1, services_component_number: 2, status: "IN_EXECUTION" }];
        expect(hasExecutingBudgetLines(parentSc, budgetLines)).toBe(true);
    });

    it("also flags the parent when a sibling sub-component's line is Executing, since they share a number", () => {
        // Mirrors hasObligatedBudgetLines's same-number-group behavior above.
        const budgetLines = [{ services_component_id: 2, services_component_number: 2, status: "IN_EXECUTION" }];
        expect(hasExecutingBudgetLines(parentSc, budgetLines)).toBe(true);
    });

    it("flags the sub-component itself when its own line is Executing", () => {
        const budgetLines = [{ services_component_id: 2, services_component_number: 2, status: "IN_EXECUTION" }];
        expect(hasExecutingBudgetLines(subComponentSc, budgetLines)).toBe(true);
    });

    it("does not flag an SC whose line is only Obligated, not Executing", () => {
        const budgetLines = [{ services_component_id: 1, services_component_number: 2, status: "OBLIGATED" }];
        expect(hasExecutingBudgetLines(parentSc, budgetLines)).toBe(false);
    });
});

describe("hasInReviewBudgetLines", () => {
    const parentSc = { id: 1, number: 2 };

    it("returns false when no budget line is in review", () => {
        const budgetLines = [{ services_component_id: 1, services_component_number: 2, status: "PLANNED" }];
        expect(hasInReviewBudgetLines(parentSc, budgetLines)).toBe(false);
    });

    it("returns true when an in-review line's number matches the SC", () => {
        const budgetLines = [
            { services_component_id: 1, services_component_number: 2, status: "PLANNED", in_review: true }
        ];
        expect(hasInReviewBudgetLines(parentSc, budgetLines)).toBe(true);
    });

    it("also flags the parent when a sibling sub-component's line is in review, since they share a number", () => {
        const budgetLines = [
            { services_component_id: 2, services_component_number: 2, status: "PLANNED", in_review: true }
        ];
        expect(hasInReviewBudgetLines(parentSc, budgetLines)).toBe(true);
    });

    it("ignores an in-review line on a different SC", () => {
        const budgetLines = [
            { services_component_id: 3, services_component_number: 3, status: "PLANNED", in_review: true }
        ];
        expect(hasInReviewBudgetLines(parentSc, budgetLines)).toBe(false);
    });
});
