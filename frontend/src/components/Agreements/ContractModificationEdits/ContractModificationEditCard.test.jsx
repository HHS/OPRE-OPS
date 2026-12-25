import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import ContractModificationEditCard from "./ContractModificationEditCard";

vi.mock("../../../hooks/lookup.hooks", () => ({ useGetNameForCanId: () => "" }));

const periodEdit = (field, oldValue, newValue) => ({
    id: 1,
    modification_type: "AGREEMENT_POP",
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

        expect(screen.getByText("Requested by")).toBeInTheDocument();
        expect(screen.getByText("Basic User")).toBeInTheDocument();
        expect(screen.getByText("Modification Type")).toBeInTheDocument();
        // An SC change only moves the period of performance (OPS-6714).
        expect(screen.getByText("Agreement PoP")).toBeInTheDocument();
        expect(screen.queryByText("Modified Level of Effort")).not.toBeInTheDocument();
        expect(screen.getByText("SC2")).toBeInTheDocument();
        expect(screen.getByText(changeTo)).toBeInTheDocument();
        expect(screen.getByText(from)).toBeInTheDocument();
        expect(screen.getByText(to)).toBeInTheDocument();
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

    it("shows the generic BL ID/Change To/From/To card, from the original to the net amount (per Figma)", () => {
        render(<ContractModificationEditCard edit={deObligationEdit} />);

        expect(screen.getByText("De-obligation")).toBeInTheDocument();
        expect(screen.getByText("BL ID")).toBeInTheDocument();
        expect(screen.getByText("123")).toBeInTheDocument();
        expect(screen.getByText("Change To")).toBeInTheDocument();
        expect(screen.getByText("Amount")).toBeInTheDocument();
        expect(screen.getByText("From")).toBeInTheDocument();
        expect(screen.getByText("To")).toBeInTheDocument();
        expect(screen.getByText("$500,000.00")).toBeInTheDocument();
        expect(screen.getByText("$400,000.00")).toBeInTheDocument();
    });

    it("on a second de-obligation, From is only the amount remaining after the first round, not the line's true original -- a known gap of matching Figma's generic card", () => {
        // old_value here is only what was left after an earlier approved round, not the line's
        // lifetime original -- the generic From/To card has no way to show the true original.
        const repeatRoundEdit = {
            ...deObligationEdit,
            old_value: 400000.0,
            new_value: 50000.0
        };
        render(<ContractModificationEditCard edit={repeatRoundEdit} />);

        expect(screen.getByText("$400,000.00")).toBeInTheDocument(); // "From" -- not the true $500,000 original
        expect(screen.getByText("$350,000.00")).toBeInTheDocument(); // "To": 400,000 - 50,000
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
