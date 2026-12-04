import { render, screen } from "@testing-library/react";
import "@testing-library/jest-dom";
import PendingDeObligationIcon from "./PendingDeObligationIcon";

describe("PendingDeObligationIcon", () => {
    it("renders nothing when there is no requested de-obligation amount", () => {
        render(<PendingDeObligationIcon budgetLine={{ amount: 100000, requested_de_obligation_amount: null }} />);

        expect(screen.queryByTestId("pending-de-obligation-icon")).not.toBeInTheDocument();
    });

    it("renders nothing for a staged $0 amount (OPS-6488 undo, not a real pending de-obligation)", () => {
        render(<PendingDeObligationIcon budgetLine={{ amount: 100000, requested_de_obligation_amount: 0 }} />);

        expect(screen.queryByTestId("pending-de-obligation-icon")).not.toBeInTheDocument();
    });

    it("renders the badge for a real pending de-obligation amount", () => {
        render(<PendingDeObligationIcon budgetLine={{ amount: 100000, requested_de_obligation_amount: 25000 }} />);

        expect(screen.getByTestId("pending-de-obligation-icon")).toBeInTheDocument();
    });
});
