import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import PendingDeObligationIcon from "./PendingDeObligationIcon";

/* eslint-disable testing-library/no-node-access */
// Tooltip delegates its DOM structure to USWDS's tooltip.js, which moves the label into a
// sibling `.usa-tooltip__body` span and clears the trigger's own `title` (see Tooltip.test.jsx).

// A saved de-obligation is already taken off `amount` (OPS-6672): a $500,000 line with $100,000
// de-obligated comes back from the API at $400,000.
const savedLine = {
    amount: 400000,
    requested_de_obligation_amount: 100000,
    total_de_obligated_to_date: 100000,
    original_obligated_amount: 500000
};

describe("PendingDeObligationIcon", () => {
    it("renders nothing for a line never de-obligated", () => {
        render(
            <PendingDeObligationIcon
                budgetLine={{ amount: 500000, requested_de_obligation_amount: null, total_de_obligated_to_date: 0 }}
            />
        );

        expect(screen.queryByAltText("De-obligated")).not.toBeInTheDocument();
    });

    it("renders nothing for a staged $0 that undoes the line's only de-obligation", () => {
        render(
            <PendingDeObligationIcon
                budgetLine={{ ...savedLine, _savedDeObligationAmount: 100000, requested_de_obligation_amount: 0 }}
            />
        );

        expect(screen.queryByAltText("De-obligated")).not.toBeInTheDocument();
    });

    it("shows the original amount and what's been de-obligated, in Figma's three lines", () => {
        render(<PendingDeObligationIcon budgetLine={savedLine} />);

        expect(screen.getByAltText("De-obligated")).toBeInTheDocument();
        // Exact textContent (not toHaveTextContent, which collapses whitespace) to pin the line breaks.
        expect(document.querySelector(".usa-tooltip__body").textContent).toBe(
            "Original obligated amount was\n$500,000.00 with $100,000.00\nde-obligated in a modification"
        );
    });

    it("shows a staged, unsaved de-obligation on a line never de-obligated", () => {
        render(
            <PendingDeObligationIcon
                budgetLine={{
                    amount: 500000,
                    _savedDeObligationAmount: 0,
                    requested_de_obligation_amount: 100000,
                    total_de_obligated_to_date: 0
                }}
            />
        );

        expect(document.querySelector(".usa-tooltip__body")).toHaveTextContent(
            "Original obligated amount was $500,000.00 with $100,000.00 de-obligated in a modification"
        );
    });

    it("stays once the line's modification is final, with the running total to date", () => {
        // De-obligated $100,000 in an earlier, finished modification and $50,000 in this one.
        render(
            <PendingDeObligationIcon
                budgetLine={{
                    amount: 350000,
                    requested_de_obligation_amount: null,
                    total_de_obligated_to_date: 150000,
                    original_obligated_amount: 500000
                }}
            />
        );

        expect(document.querySelector(".usa-tooltip__body")).toHaveTextContent(
            "Original obligated amount was $500,000.00 with $150,000.00 de-obligated in a modification"
        );
    });
});
