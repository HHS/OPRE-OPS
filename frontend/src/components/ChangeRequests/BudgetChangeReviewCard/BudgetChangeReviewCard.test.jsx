import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { BrowserRouter } from "react-router-dom";
import { vi } from "vitest";
import {
    useGetAgreementByIdQuery,
    useGetBudgetLineItemQuery,
    useGetCansQuery,
    useUpdateChangeRequestMutation
} from "../../../api/opsAPI";
import { useGetAgreementName, useGetBLIStatus, useGetNameForCanId } from "../../../hooks/lookup.hooks";
import { agreement, budgetLine } from "../../../tests/data";
import BudgetChangeReviewCard from "./BudgetChangeReviewCard";

vi.mock("../../../hooks/lookup.hooks", () => ({
    useGetNameForCanId: vi.fn(),
    useGetBLIStatus: vi.fn(),
    useGetAgreementName: vi.fn()
}));
vi.mock("../../../api/opsAPI");
describe("BudgetChangeReviewCard", () => {
    useGetBLIStatus.mockReturnValue("Draft");
    useGetAgreementName.mockReturnValue("Agreement Name");
    useUpdateChangeRequestMutation.mockReturnValue([vi.fn(), { isLoading: false }]);
    const initialProps = {
        agreementId: 1,
        bliId: 1,
        changeTo: {
            amount: {
                new: 333333,
                old: 300000
            }
        },
        requestDate: "2024-06-12T21:25:25.744930Z",
        requesterName: "John Doe",
        changeRequestId: 1,
        handleReviewChangeRequest: vi.mock
    };
    it("should render the component", () => {
        useGetAgreementByIdQuery.mockReturnValue({ data: { agreement } });
        useGetBudgetLineItemQuery.mockReturnValue({ data: { budgetLine } });
        useGetCansQuery.mockReturnValue({
            data: {
                cans: [agreement.budget_line_items[0].can],
                count: 1,
                limit: 10,
                offset: 0
            }
        });
        render(
            <BrowserRouter>
                <BudgetChangeReviewCard
                    {...initialProps}
                    key={1}
                />
            </BrowserRouter>
        );

        expect(screen.getByRole("heading", { name: "Budget Change" })).toBeInTheDocument();
        expect(screen.getByText("Agreement Name")).toBeInTheDocument();
        expect(screen.getByText("John Doe")).toBeInTheDocument();
        expect(screen.getByText("June 12, 2024")).toBeInTheDocument();
        expect(screen.getByText("1")).toBeInTheDocument();
        expect(screen.getByText("Draft")).toBeInTheDocument();
    });
    it("should render an amount change", () => {
        render(
            <BrowserRouter>
                <BudgetChangeReviewCard
                    {...initialProps}
                    key={1}
                />
            </BrowserRouter>
        );

        expect(screen.getByText("Amount")).toBeInTheDocument();
        expect(screen.getByText("$300,000.00")).toBeInTheDocument();
        expect(screen.getByText("$333,333.00")).toBeInTheDocument();
    });
    it("should render an CAN change", async () => {
        useGetNameForCanId.mockReturnValueOnce("CAN 1").mockReturnValueOnce("CAN 2");

        const changeTo = {
            can_id: {
                new: 10,
                old: 13
            }
        };
        render(
            <BrowserRouter>
                <BudgetChangeReviewCard
                    {...initialProps}
                    key={1}
                    changeTo={changeTo}
                />
            </BrowserRouter>
        );

        const label = await screen.findByText("CAN");
        const fromValue = await screen.findByText(/can 1/i);
        const toValue = await screen.findByText(/can 2/i);

        expect(label).toBeInTheDocument();
        expect(fromValue).toBeInTheDocument();
        expect(toValue).toBeInTheDocument();
    });
    it("should render an date needed change", () => {
        const changeTo = {
            date_needed: {
                new: "2045-06-13",
                old: "2044-06-01"
            }
        };
        render(
            <BrowserRouter>
                <BudgetChangeReviewCard
                    {...initialProps}
                    key={1}
                    changeTo={changeTo}
                />
            </BrowserRouter>
        );

        expect(screen.getByText("Obligate By Date")).toBeInTheDocument();
        expect(screen.getByText("6/1/2044")).toBeInTheDocument();
        expect(screen.getByText("6/13/2045")).toBeInTheDocument();
    });
    it("should render a deletion change with Change To and To = Deleted and From = the BLI amount", () => {
        const changeTo = {
            delete: {
                old: 500000,
                new: "Deleted"
            }
        };
        render(
            <BrowserRouter>
                <BudgetChangeReviewCard
                    {...initialProps}
                    key={1}
                    changeTo={changeTo}
                />
            </BrowserRouter>
        );

        // "Change To" label value and "To" value both read "Deleted".
        expect(screen.getAllByText("Deleted")).toHaveLength(2);
        // "From" shows the current BLI amount formatted as currency.
        expect(screen.getByText("$500,000.00")).toBeInTheDocument();
    });
    describe("change message passed to the review handler", () => {
        afterEach(() => {
            useGetNameForCanId.mockReset();
        });

        it("escapes CAN names in the change message while the card still shows them as plain text", async () => {
            const canNames = { 13: "R&D CAN", 10: "Study <b>pilot</b> & Co" };
            useGetNameForCanId.mockImplementation((id) => canNames[id]);
            const handleReviewChangeRequest = vi.fn();

            render(
                <BrowserRouter>
                    <BudgetChangeReviewCard
                        {...initialProps}
                        changeTo={{ can_id: { old: 13, new: 10 } }}
                        handleReviewChangeRequest={handleReviewChangeRequest}
                        forceHover={true}
                    />
                </BrowserRouter>
            );

            expect(screen.getByText("R&D CAN")).toBeInTheDocument();
            expect(screen.getByText("Study <b>pilot</b> & Co")).toBeInTheDocument();

            await userEvent.click(screen.getByRole("button", { name: "Approve" }));

            expect(handleReviewChangeRequest).toHaveBeenCalledTimes(1);
            expect(handleReviewChangeRequest.mock.calls[0][3].changeMsg).toBe(
                "\u2022 BL 1 CAN: R&amp;D CAN to Study &lt;b&gt;pilot&lt;/b&gt; &amp; Co"
            );
        });
    });
});
