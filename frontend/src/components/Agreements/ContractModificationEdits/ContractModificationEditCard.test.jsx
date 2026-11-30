import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import ContractModificationEditCard from "./ContractModificationEditCard";

vi.mock("../../../hooks/lookup.hooks", () => ({ useGetNameForCanId: () => "" }));

const periodEdit = (field, oldValue, newValue) => ({
    id: 1,
    modification_type: "MODIFIED_LOE",
    budget_line_item_id: null,
    services_component_id: 7,
    services_component_display_name: "SC2",
    field,
    old_value: oldValue,
    new_value: newValue,
    requested_by: { id: 521, full_name: "Basic User" },
    requested_on: "2026-11-18T12:00:00Z"
});

describe("ContractModificationEditCard — Services Component period of performance (OPS-3268)", () => {
    it.each([
        ["period_start", "PoP-Start", "2043-01-01", "2043-02-01", "January 1, 2043", "February 1, 2043"],
        ["period_end", "PoP-End", "2043-12-31", "2044-01-31", "December 31, 2043", "January 31, 2044"]
    ])("shows a %s edit as its own card: SC, %s, From/To dates", (field, changeTo, oldValue, newValue, from, to) => {
        render(<ContractModificationEditCard edit={periodEdit(field, oldValue, newValue)} />);

        expect(screen.getByText("SC2")).toBeInTheDocument();
        expect(screen.getByText(changeTo)).toBeInTheDocument();
        expect(screen.getByText(from)).toBeInTheDocument();
        expect(screen.getByText(to)).toBeInTheDocument();
        expect(screen.getByText("Modified Level of Effort")).toBeInTheDocument();
        expect(screen.queryByText("BL ID")).not.toBeInTheDocument();
    });

    it("shows TBD for a date that was or becomes empty", () => {
        render(<ContractModificationEditCard edit={periodEdit("period_end", null, "2044-01-31")} />);

        expect(screen.getByText("TBD")).toBeInTheDocument();
        expect(screen.getByText("January 31, 2044")).toBeInTheDocument();
    });
});

describe("ContractModificationEditCard — De-obligation (OPS-6489)", () => {
    const deObligationEdit = {
        id: 2,
        modification_type: "DE_OBLIGATION",
        budget_line_item_id: 123,
        field: "requested_de_obligation_amount",
        old_value: 500000.0,
        new_value: 100000.0,
        requested_by: { id: 521, full_name: "Basic User" },
        requested_on: "2026-11-18T12:00:00Z"
    };

    it("shows the original, requested, remaining, and to-date amounts -- not just a From/To pair", () => {
        render(<ContractModificationEditCard edit={deObligationEdit} />);

        expect(screen.getByText("Original Amount")).toBeInTheDocument();
        expect(screen.getByText("Requested De-obligation")).toBeInTheDocument();
        expect(screen.getByText("Remaining Amount")).toBeInTheDocument();
        expect(screen.getByText("Total De-obligated to Date")).toBeInTheDocument();
        expect(screen.getByText("$500,000.00")).toBeInTheDocument();
        expect(screen.getByText("$100,000.00")).toBeInTheDocument();
        expect(screen.getByText("$400,000.00")).toBeInTheDocument();
        // No budget_line_total_de_obligated_to_date on this (first-round) fixture -> $0, zero-suppressed.
        expect(screen.getByText("$0")).toBeInTheDocument();
        expect(screen.getByText("De-obligation")).toBeInTheDocument();
        expect(screen.queryByText("From")).not.toBeInTheDocument();
        expect(screen.queryByText("To")).not.toBeInTheDocument();
    });

    it("prefers the budget line's true original and cumulative total over old_value on a second de-obligation (OPS-6489 regression guard)", () => {
        // Simulates reviewing a SECOND de-obligation request on a line already de-obligated once:
        // old_value is only the amount left after that first approval, not the lifetime original.
        const repeatRoundEdit = {
            ...deObligationEdit,
            old_value: 400000.0, // the line's remaining amount after the first approved round
            new_value: 50000.0,
            budget_line_original_obligated_amount: 500000.0, // the line's true, lifetime original
            budget_line_total_de_obligated_to_date: 100000.0 // cumulative as of before this approval
        };
        render(<ContractModificationEditCard edit={repeatRoundEdit} />);

        expect(screen.getByText("$500,000.00")).toBeInTheDocument(); // Original Amount: the true original, not $400,000
        expect(screen.getByText("$50,000.00")).toBeInTheDocument(); // Requested De-obligation
        expect(screen.getByText("$350,000.00")).toBeInTheDocument(); // Remaining Amount: 400,000 - 50,000
        expect(screen.getByText("$100,000.00")).toBeInTheDocument(); // Total De-obligated to Date (as of before this approval)
    });
});

describe("ContractModificationEditCard — execute selection (Planned -> Executing, OPS-1008)", () => {
    it("labels the dollar field Amount, not Total, since no fee data is available here", () => {
        render(
            <ContractModificationEditCard
                edit={{
                    id: "execute-15003",
                    budget_line_item_id: 15003,
                    amount: 1000000.0,
                    field: "status",
                    old_value: "PLANNED",
                    new_value: "EXECUTING",
                    requested_by: { full_name: "Basic User" },
                    requested_on: "2026-11-18T12:00:00Z"
                }}
            />
        );

        expect(screen.getByText("Amount")).toBeInTheDocument();
        expect(screen.queryByText("Total")).not.toBeInTheDocument();
        expect(screen.getByText("$1,000,000.00")).toBeInTheDocument();
        expect(screen.queryByText("Modification Type")).not.toBeInTheDocument();
    });
});
