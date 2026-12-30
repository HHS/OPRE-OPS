import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Provider } from "react-redux";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { vi } from "vitest";
import { useGetUserByIdQuery, useGetVersionQuery } from "../../../api/opsAPI";
import store from "../../../store";
import { budgetLine } from "../../../tests/data";
import BLIReviewRow from "./BLIReviewRow";

const mockUpdateBudgetLineItem = vi.fn();

vi.mock("../../../api/opsAPI", () => ({
    useGetUserByIdQuery: vi.fn(),
    useUpdateBudgetLineItemMutation: vi.fn(() => [mockUpdateBudgetLineItem, { isLoading: false }]),
    useGetVersionQuery: vi.fn(() => ({ data: undefined }))
}));

vi.mock("../../../hooks/use-alert.hooks", () => ({
    default: vi.fn(() => ({
        setAlert: vi.fn()
    }))
}));

vi.mock("../../../hooks/useChangeRequests.hooks", () => ({
    useChangeRequestsForTooltip: vi.fn(() => "")
}));

const createTestRouter = (component) => {
    const routes = [
        {
            path: "/agreements/review/:id",
            element: (
                <table>
                    <tbody>{component}</tbody>
                </table>
            )
        }
    ];
    return createMemoryRouter(routes, {
        initialEntries: ["/agreements/review/1"]
    });
};

const defaultBudgetLine = {
    ...budgetLine,
    status: "DRAFT",
    actionable: true,
    selected: false,
    in_review: false,
    created_by: 1,
    total: 1_000_000,
    fees: 0,
    amount: 1_000_000,
    date_needed: "2043-06-13",
    line_description: "Test description",
    can: { ...budgetLine.can, number: "G994426" },
    agreement: {
        ...budgetLine.agreement,
        procurement_shop: {
            id: 1,
            abbr: "GCS",
            current_fee: { fee: 0 }
        }
    }
};

const renderComponent = (props = {}) => {
    vi.mocked(useGetUserByIdQuery).mockReturnValue({
        data: { display_name: "John Doe", full_name: "John Doe" },
        isSuccess: true,
        isLoading: false
    });

    const defaultProps = {
        budgetLine: defaultBudgetLine,
        action: "",
        isReviewMode: false,
        showCheckbox: true,
        readOnly: false,
        setSelectedBLIs: vi.fn(),
        ...props
    };

    const router = createTestRouter(
        <Provider store={store}>
            <BLIReviewRow {...defaultProps} />
        </Provider>
    );

    return render(<RouterProvider router={router} />);
};

describe("BLIReviewRow", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.mocked(useGetVersionQuery).mockReturnValue({ data: undefined });
        mockUpdateBudgetLineItem.mockClear();
    });

    it("should render the row with budget line data", () => {
        renderComponent();

        expect(screen.getByRole("cell", { name: "6/13/2043" })).toBeInTheDocument();
        expect(screen.getByRole("cell", { name: "2043" })).toBeInTheDocument();
        expect(screen.getByRole("cell", { name: "G994426" })).toBeInTheDocument();
        expect(screen.getByRole("cell", { name: "Draft" })).toBeInTheDocument();
    });

    it("should render checkbox when showCheckbox is true", () => {
        renderComponent();

        const checkbox = screen.getByRole("checkbox");
        expect(checkbox).toBeInTheDocument();
        expect(checkbox).not.toBeDisabled();
    });

    it("should disable checkbox when budget line is not actionable", () => {
        renderComponent({
            budgetLine: { ...defaultBudgetLine, actionable: false }
        });

        const checkbox = screen.getByRole("checkbox");
        expect(checkbox).toBeDisabled();
    });

    it("should render BL ID instead of checkbox when showCheckbox is false", () => {
        renderComponent({ showCheckbox: false });

        expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
        expect(screen.getByText(defaultBudgetLine.id.toString())).toBeInTheDocument();
    });

    it("should be expandable and show expanded data", async () => {
        renderComponent();

        const user = userEvent.setup();
        const expandButton = screen.getByTestId("expand-row");
        await user.click(expandButton);

        const expandedRow = screen.getByTestId("expanded-data");
        expect(expandedRow).toBeInTheDocument();
        expect(screen.getByText("Created By")).toBeInTheDocument();
        expect(screen.getByText("Description")).toBeInTheDocument();
        expect(screen.getByText("Test description")).toBeInTheDocument();
        expect(screen.getByText("Procurement Shop")).toBeInTheDocument();
    });

    it("should display currency formatted amounts", () => {
        renderComponent({
            budgetLine: {
                ...defaultBudgetLine,
                amount: 250_000,
                fees: 1_250,
                total: 251_250
            }
        });

        expect(screen.getByRole("cell", { name: "$250,000.00" })).toBeInTheDocument();
        expect(screen.getByRole("cell", { name: "$1,250.00" })).toBeInTheDocument();
        expect(screen.getByRole("cell", { name: "$251,250.00" })).toBeInTheDocument();
    });

    it("should show tooltip for non-actionable draft BLI in review when action is change to planned", () => {
        renderComponent({
            action: "change_draft_to_planned",
            budgetLine: {
                ...defaultBudgetLine,
                actionable: false,
                status: "DRAFT",
                in_review: true
            }
        });

        const checkbox = screen.getByRole("checkbox");
        expect(checkbox).toBeDisabled();
    });

    it("should call setSelectedBLIs when checkbox is clicked", async () => {
        const setSelectedBLIs = vi.fn();
        renderComponent({ setSelectedBLIs });

        const user = userEvent.setup();
        const checkbox = screen.getByRole("checkbox");
        await user.click(checkbox);

        expect(setSelectedBLIs).toHaveBeenCalledWith(defaultBudgetLine.id.toString());
    });

    describe("errorStatuses prop", () => {
        // Target the CAN cell — it uses showCellErrors which is the new gate this prop controls.
        const bliWithMissingCan = (status) => ({
            ...defaultBudgetLine,
            status,
            can: null,
            can_id: null,
            selected: false // explicitly unselected, simulating the pre-award page
        });

        it("applies CAN error styling to a PLANNED row when errorStatuses includes PLANNED", () => {
            renderComponent({
                isReviewMode: true,
                errorStatuses: ["PLANNED", "IN_EXECUTION"],
                budgetLine: bliWithMissingCan("PLANNED")
            });

            // CAN cell shows NO_DATA ("--") with table-item-error class
            const canCells = screen.getAllByRole("cell");
            const errorCanCell = canCells.find(
                (cell) => cell.classList.contains("table-item-error") && cell.textContent === "TBD"
            );
            expect(errorCanCell).toBeDefined();
        });

        it("suppresses CAN error styling on a DRAFT row when errorStatuses excludes DRAFT", () => {
            renderComponent({
                isReviewMode: true,
                errorStatuses: ["PLANNED", "IN_EXECUTION"],
                budgetLine: bliWithMissingCan("DRAFT")
            });

            const canCells = screen.getAllByRole("cell");
            const errorCanCell = canCells.find(
                (cell) => cell.classList.contains("table-item-error") && cell.textContent === "TBD"
            );
            expect(errorCanCell).toBeUndefined();
        });

        it("does NOT apply CAN error styling when errorStatuses is omitted and row is unselected (ReviewAgreement regression guard)", () => {
            renderComponent({
                isReviewMode: true,
                // no errorStatuses — ReviewAgreement page behavior
                budgetLine: bliWithMissingCan("PLANNED")
            });

            const canCells = screen.getAllByRole("cell");
            const errorCanCell = canCells.find(
                (cell) => cell.classList.contains("table-item-error") && cell.textContent === "TBD"
            );
            expect(errorCanCell).toBeUndefined();
        });
    });

    describe("past Obligate By date", () => {
        const pastBudgetLine = { ...defaultBudgetLine, date_needed: "2020-06-13", selected: true };

        it("is flagged in review mode when ALLOW_PAST_OBLIGATE_BY_DATES is off", () => {
            vi.mocked(useGetVersionQuery).mockReturnValue({ data: { allow_past_obligate_by_dates: false } });
            renderComponent({ budgetLine: pastBudgetLine, isReviewMode: true });

            expect(screen.getByRole("cell", { name: "6/13/2020" })).toHaveClass("table-item-error");
        });

        it("is not flagged in review mode when ALLOW_PAST_OBLIGATE_BY_DATES is on", () => {
            vi.mocked(useGetVersionQuery).mockReturnValue({ data: { allow_past_obligate_by_dates: true } });
            renderComponent({ budgetLine: pastBudgetLine, isReviewMode: true });

            expect(screen.getByRole("cell", { name: "6/13/2020" })).not.toHaveClass("table-item-error");
        });
    });

    describe("Obligate By date outside PoP range", () => {
        // All dates must be in the future to avoid tripping the unrelated
        // "date_needed is in the past" error class on the same cell.
        const isoDate = (daysFromNow) => {
            const d = new Date();
            d.setDate(d.getDate() + daysFromNow);
            return d.toISOString().slice(0, 10);
        };
        const popStart = isoDate(10);
        const popEnd = isoDate(100);

        const bliOutsidePopRange = (status) => ({
            ...defaultBudgetLine,
            status,
            date_needed: isoDate(200),
            sc_period_start: popStart,
            sc_period_end: popEnd,
            selected: true
        });

        const tooltipText = "Obligate By date is outside the agreement’s Period of Performance";

        it("applies error styling and a tooltip to the Obligate By cell when the date is outside the PoP range", () => {
            renderComponent({
                isReviewMode: true,
                budgetLine: bliOutsidePopRange("PLANNED")
            });

            const dateCell = screen.getAllByRole("cell").find((cell) => within(cell).queryByText(tooltipText));
            expect(dateCell).toHaveClass("table-item-error");
        });

        it("does not flag the Obligate By cell when the date is inside the PoP range", () => {
            renderComponent({
                isReviewMode: true,
                budgetLine: {
                    ...bliOutsidePopRange("PLANNED"),
                    date_needed: isoDate(50)
                }
            });

            expect(screen.queryByText(tooltipText)).not.toBeInTheDocument();
        });

        it("does not flag the Obligate By cell when sc_period_start/sc_period_end are missing", () => {
            renderComponent({
                isReviewMode: true,
                budgetLine: {
                    ...defaultBudgetLine,
                    status: "PLANNED",
                    date_needed: isoDate(200),
                    selected: true
                }
            });

            expect(screen.queryByText(tooltipText)).not.toBeInTheDocument();
        });
    });

    describe("CLIN Selector", () => {
        // Note: Hover interaction tests are covered by E2E tests rather than unit tests
        // because React Testing Library's hover simulation doesn't reliably trigger state updates

        it("should render CLIN column with TBD when CLIN is missing and showCLINColumn is true (non-Draft)", () => {
            const budgetLineWithoutCLIN = {
                ...defaultBudgetLine,
                status: "PLANNED", // Non-Draft status shows TBD
                clin_id: null,
                clin: null
            };
            renderComponent({ clin: { showColumn: true }, budgetLine: budgetLineWithoutCLIN });

            const clinCells = screen.getAllByText("TBD");
            expect(clinCells.length).toBeGreaterThan(0);
            // First TBD should be in CLIN column (2nd column after checkbox)
            expect(clinCells[0]).toBeInTheDocument();
        });

        it("should not render CLIN column when showCLINColumn is false", () => {
            renderComponent({ clin: { showColumn: false } });

            // CLIN column should not be present
            expect(screen.queryByText("TBD")).not.toBeInTheDocument();
        });

        describe("Status-based CLIN display", () => {
            it("should show 'N/A' for Draft status BLI without CLIN", () => {
                const draftBLI = {
                    ...defaultBudgetLine,
                    status: "DRAFT",
                    clin_id: null,
                    clin: null
                };
                renderComponent({
                    clin: { showColumn: true },
                    budgetLine: draftBLI
                });

                expect(screen.getByText("N/A")).toBeInTheDocument();
            });

            it("should show 'TBD' with error styling for non-Draft BLI without CLIN when selected", () => {
                const plannedBLI = {
                    ...defaultBudgetLine,
                    status: "PLANNED",
                    clin_id: null,
                    clin: null,
                    selected: true // Error classes only apply when selected
                };
                renderComponent({
                    clin: { showColumn: true },
                    isReviewMode: true,
                    budgetLine: plannedBLI
                });

                const tbdCells = screen.getAllByText("TBD");
                // Find the CLIN column TBD (should have error class)
                const clinTBD = tbdCells.find((cell) => cell.classList.contains("table-item-error"));
                expect(clinTBD).toBeInTheDocument();
            });

            it("should not show CLIN edit button on hover for Draft status", () => {
                const draftBLI = {
                    ...defaultBudgetLine,
                    status: "DRAFT"
                };
                renderComponent({
                    clin: { showColumn: true, onAddClick: vi.fn() },
                    budgetLine: draftBLI
                });

                // Hover is tricky to test in unit tests - E2E will cover this
                // But we can verify the button doesn't render for Draft
                expect(screen.queryByTestId("add-clin-hover-button")).not.toBeInTheDocument();
            });

            it("should not show CLIN edit button when no onAddCLINClick handler is provided (review-page scenario)", () => {
                // ApproveAwardApproval uses BudgetLinesReviewAccordion which never forwards
                // onAddCLINClick. With the default undefined, the button must not render
                // even for non-Draft BLIs with showCLINColumn=true.
                const plannedBLI = {
                    ...defaultBudgetLine,
                    status: "PLANNED"
                };
                renderComponent({
                    clin: { showColumn: true },
                    isReviewMode: true,
                    budgetLine: plannedBLI
                    // onAddClick intentionally omitted — mirrors the review page
                });

                expect(screen.queryByTestId("add-clin-hover-button")).not.toBeInTheDocument();
            });
        });

        describe("clinReadOnly (Change BL Status page)", () => {
            it("renders an em-dash (not 'TBD') with no error styling for a non-Draft BLI without CLIN", () => {
                const plannedBLI = {
                    ...defaultBudgetLine,
                    status: "PLANNED",
                    clin_id: null,
                    clin: null,
                    selected: true
                };
                renderComponent({
                    clin: { showColumn: true, readOnly: true },
                    isReviewMode: true,
                    budgetLine: plannedBLI
                });

                expect(screen.queryByText("TBD")).not.toBeInTheDocument();
                const emDash = screen.getByText("—");
                expect(emDash).toBeInTheDocument();
                expect(emDash).not.toHaveClass("table-item-error");
            });

            it("renders CLIN 0 (not em-dash) for a non-Draft BLI assigned CLIN number 0", () => {
                const plannedBLI = {
                    ...defaultBudgetLine,
                    status: "PLANNED",
                    clin_id: 9,
                    clin: { id: 9, number: 0 }
                };
                renderComponent({
                    clin: { showColumn: true, readOnly: true },
                    isReviewMode: true,
                    budgetLine: plannedBLI
                });

                expect(screen.getByText("0")).toBeInTheDocument();
                expect(screen.queryByText("—")).not.toBeInTheDocument();
            });

            it("still shows 'N/A' for a Draft BLI", () => {
                const draftBLI = {
                    ...defaultBudgetLine,
                    status: "DRAFT",
                    clin_id: null,
                    clin: null
                };
                renderComponent({
                    clin: { showColumn: true, readOnly: true },
                    budgetLine: draftBLI
                });

                expect(screen.getByText("N/A")).toBeInTheDocument();
            });
        });
    });

    describe("per-line CLIN rules (contract mod's award, OPS-6513)", () => {
        const plannedBLI = { ...defaultBudgetLine, status: "PLANNED", clin_id: null, clin: null };
        // The CLIN button shows while the row is hovered.
        const hoverRow = async () => {
            fireEvent.mouseEnter(screen.getAllByRole("row")[0]);
        };

        it("shows the CLIN button on hover for a line canEdit allows", async () => {
            const onAddClick = vi.fn();
            renderComponent({
                clin: { showColumn: true, onAddClick, canEdit: () => true },
                budgetLine: plannedBLI
            });

            await hoverRow();
            fireEvent.click(screen.getByRole("button", { name: "CLIN" }));

            expect(onAddClick).toHaveBeenCalledWith(plannedBLI.id);
        });

        it("hides the CLIN button on hover for a line canEdit rejects", async () => {
            const canEdit = vi.fn(() => false);
            renderComponent({
                clin: { showColumn: true, onAddClick: vi.fn(), canEdit },
                budgetLine: plannedBLI
            });

            await hoverRow();

            expect(screen.queryByRole("button", { name: "CLIN" })).not.toBeInTheDocument();
            expect(canEdit).toHaveBeenCalledWith(plannedBLI);
        });

        it("applies a readOnly rule to the line: an em-dash with no error styling", () => {
            renderComponent({
                clin: { showColumn: true, readOnly: (line) => line.id === plannedBLI.id },
                isReviewMode: true,
                budgetLine: { ...plannedBLI, selected: true }
            });

            const emDash = screen.getByText("—");
            expect(emDash).not.toHaveClass("table-item-error");
        });

        it("keeps the TBD error for a line the readOnly rule leaves editable", () => {
            renderComponent({
                clin: { showColumn: true, readOnly: () => false },
                isReviewMode: true,
                budgetLine: { ...plannedBLI, selected: true }
            });

            expect(screen.getAllByText("TBD").some((cell) => cell.classList.contains("table-item-error"))).toBe(true);
        });
    });

    describe("highlightedField (OPS-6489 Mod Approval page)", () => {
        it("highlights the Amount cell and names it for screen readers when highlightedField is 'amount'", () => {
            renderComponent({ highlightedField: "amount" });

            const highlightedCell = screen
                .getAllByRole("cell")
                .find((cell) => cell.className.includes("contract-modification-highlight"));
            expect(highlightedCell).toHaveTextContent("$1,000,000.00");
            expect(screen.getByText("(Updated by this modification)")).toBeInTheDocument();
        });

        it("highlights the Status cell and names it for screen readers when highlightedField is 'status'", () => {
            renderComponent({ highlightedField: "status" });

            const highlightedCell = screen
                .getAllByRole("cell")
                .find((cell) => cell.className.includes("contract-modification-highlight"));
            expect(highlightedCell).toHaveTextContent("Draft");
            expect(screen.getByText("(Updated by this modification)")).toBeInTheDocument();
        });

        it("highlights nothing when highlightedField is omitted", () => {
            renderComponent();

            expect(screen.queryByText("(Updated by this modification)")).not.toBeInTheDocument();
        });
    });

    describe("pending de-obligation expanded row (OPS-6489 Mod Approval page)", () => {
        it("shows the original/requested de-obligation detail instead of the generic expanded row", async () => {
            renderComponent({
                budgetLine: {
                    ...defaultBudgetLine,
                    status: "OBLIGATED",
                    // $100,000 de-obligated earlier and $50,000 saved now, already off `amount` (OPS-6672).
                    amount: 350_000,
                    requested_de_obligation_amount: 50_000,
                    total_de_obligated_to_date: 150_000,
                    original_obligated_amount: 500_000
                }
            });

            await userEvent.setup().click(screen.getByTestId("expand-row"));

            const expandedRow = screen.getByTestId("expanded-data");
            expect(within(expandedRow).getByText("Original Obligated Amount")).toBeInTheDocument();
            expect(within(expandedRow).getByText("$500,000.00")).toBeInTheDocument(); // the true original, not $350,000
            expect(within(expandedRow).getByText("Modification #")).toBeInTheDocument();
            expect(within(expandedRow).getByText("Modification Date")).toBeInTheDocument();
            expect(within(expandedRow).getByText("De-obligated Amount")).toBeInTheDocument();
            expect(within(expandedRow).getByText("-$50,000.00")).toBeInTheDocument();
        });

        it("shows the original amount on a line's first de-obligation", async () => {
            renderComponent({
                budgetLine: {
                    ...defaultBudgetLine,
                    status: "OBLIGATED",
                    amount: 400_000,
                    requested_de_obligation_amount: 100_000,
                    total_de_obligated_to_date: 100_000,
                    original_obligated_amount: 500_000
                }
            });

            await userEvent.setup().click(screen.getByTestId("expand-row"));

            expect(within(screen.getByTestId("expanded-data")).getByText("$500,000.00")).toBeInTheDocument();
        });

        it("shows the generic expanded row (not the de-obligation detail) when nothing is pending", async () => {
            renderComponent({ budgetLine: { ...defaultBudgetLine, status: "OBLIGATED" } });

            await userEvent.setup().click(screen.getByTestId("expand-row"));

            const expandedRow = screen.getByTestId("expanded-data");
            expect(within(expandedRow).queryByText("Original Obligated Amount")).not.toBeInTheDocument();
            expect(within(expandedRow).queryByText("De-obligated Amount")).not.toBeInTheDocument();
            expect(within(expandedRow).getByText("Procurement Shop")).toBeInTheDocument();
        });
    });
});
