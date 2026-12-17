import { Provider } from "react-redux";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi } from "vitest";
import { Router } from "react-router-dom";
import { configureStore } from "@reduxjs/toolkit";
import {
    useGetUserByIdQuery,
    useGetAgreementByIdQuery,
    useGetCansQuery,
    useLazyGetCansQuery,
    useGetProcurementShopsQuery,
    useGetVersionQuery
} from "../../../api/opsAPI";
import TestApplicationContext from "../../../applicationContext/TestApplicationContext";
import authSlice from "../../../components/Auth/authSlice";
import BLIRow from "./BLIRow";
import { budgetLine, agreement } from "../../../tests/data";
import { USER_ROLES } from "../../Users/User.constants";

const mockFn = TestApplicationContext.helpers().mockFn;

const createMockStore = (userRoles = []) => {
    return configureStore({
        reducer: {
            auth: authSlice
        },
        preloadedState: {
            auth: {
                activeUser: {
                    id: 1,
                    roles: userRoles
                }
            }
        }
    });
};

const renderComponent = (
    userRoles = [],
    canUserEditBudgetLines = true,
    budgetLineOverrides = {},
    showClinColumn = false,
    extraProps = {}
) => {
    useGetUserByIdQuery.mockReturnValue({ data: { full_name: "John Doe" } });
    useGetAgreementByIdQuery.mockReturnValue({ data: agreement });
    useGetCansQuery.mockReturnValue({
        data: {
            cans: [{ id: 1, code: "CAN 1", name: "CAN 1" }],
            count: 1,
            limit: 10,
            offset: 0
        }
    });
    useLazyGetCansQuery.mockReturnValue([
        vi.fn().mockResolvedValue({ unwrap: () => Promise.resolve({ cans: [], count: 0 }) }),
        { isLoading: false, isError: false }
    ]);
    useGetProcurementShopsQuery.mockReturnValue({ data: [], isSuccess: true });

    const mockStore = createMockStore(userRoles);
    const handleDeleteBudgetLine = mockFn;
    const handleDuplicateBudgetLine = mockFn;
    const handleSetBudgetLineForEditing = mockFn;

    const testBli = { ...budgetLine, fees: 1.23456, total: budgetLine.amount + 1.23456, ...budgetLineOverrides };
    render(
        <Router location="/">
            <Provider store={mockStore}>
                <BLIRow
                    budgetLine={testBli}
                    isEditable={canUserEditBudgetLines}
                    handleDeleteBudgetLine={handleDeleteBudgetLine}
                    handleDuplicateBudgetLine={handleDuplicateBudgetLine}
                    handleSetBudgetLineForEditing={handleSetBudgetLineForEditing}
                    isBLIInCurrentWorkflow={false}
                    isReviewMode={false}
                    readOnly={false}
                    duplicateIcon={true}
                    showClinColumn={showClinColumn}
                    {...extraProps}
                />
            </Provider>
        </Router>
    );
};

vi.mock("../../../api/opsAPI", () => ({
    useGetUserByIdQuery: vi.fn(),
    useGetAgreementByIdQuery: vi.fn(),
    useGetCansQuery: vi.fn(),
    useLazyGetCansQuery: vi.fn(),
    useGetProcurementShopsQuery: vi.fn(),
    useGetVersionQuery: vi.fn(() => ({ data: undefined }))
}));
describe("BLIRow", () => {
    beforeEach(() => {
        useGetVersionQuery.mockReturnValue({ data: undefined });
    });

    it("should render the BLIRow component", () => {
        renderComponent();

        const needByDate = screen.getByRole("cell", { name: "6/13/2043" });
        const FY = screen.getByRole("cell", { name: "2043" });
        const status = screen.getByRole("cell", { name: "Draft" });
        const dollarAmount = screen.queryAllByText("$1,000,000.00");

        expect(needByDate).toBeInTheDocument();
        expect(FY).toBeInTheDocument();
        expect(status).toBeInTheDocument();
        expect(dollarAmount).toHaveLength(1);
    });

    it("should be expandable", async () => {
        renderComponent();

        const user = userEvent.setup();
        const expandButton = screen.getByTestId("expand-row");
        await user.click(expandButton);
        const expandedRow = screen.getByTestId("expanded-data");
        const createdBy = screen.getByText("TBD");
        const createdDate = screen.getByText("May 27, 2024");
        const notes = screen.getByText(/li 1/i);
        const procurementShopLabel = screen.getByText("Procurement Shop");

        expect(expandedRow).toBeInTheDocument();
        expect(createdBy).toBeInTheDocument();
        expect(createdDate).toBeInTheDocument();
        expect(notes).toBeInTheDocument();
        expect(procurementShopLabel).toBeInTheDocument();
    });

    it("should render edit icons when mouse over when agreement is not read-only", async () => {
        renderComponent();

        const user = userEvent.setup();
        const tag = screen.getByText("Draft");
        expect(tag).toBeInTheDocument();
        await user.hover(tag);

        const editBtn = screen.getByTestId("edit-row");
        const deleteBtn = screen.getByTestId("delete-row");
        const duplicateBtn = screen.getByTestId("duplicate-row");

        expect(tag).not.toBeInTheDocument();
        expect(editBtn).toBeInTheDocument();
        expect(deleteBtn).toBeInTheDocument();
        expect(duplicateBtn).toBeInTheDocument();
    });

    it("should allow super user to edit budget lines regardless of agreement edit permissions when not in review", async () => {
        renderComponent([{ id: 7, name: USER_ROLES.SUPER_USER, is_superuser: true }], false, {
            in_review: false,
            _meta: { isEditable: true }
        }); // Super user with no agreement edit permissions, not in review

        const user = userEvent.setup();
        const tag = screen.getByText("Draft");
        await user.hover(tag);

        const editBtn = screen.getByTestId("edit-row");
        expect(editBtn).toBeInTheDocument();
        expect(editBtn).not.toBeDisabled();
    });

    it("should not allow super user to edit budget lines when in review", async () => {
        renderComponent([USER_ROLES.SUPER_USER], false, { in_review: true, _meta: { isEditable: false } }); // Super user with budget line in review

        const user = userEvent.setup();
        const tag = screen.getByText("In Review");
        await user.hover(tag);

        const editBtn = screen.getByTestId("edit-row");
        expect(editBtn).toBeInTheDocument();
        expect(editBtn).toBeDisabled();
    });

    it("should allow super user to edit budget lines when not in review", async () => {
        renderComponent([USER_ROLES.SUPER_USER], true, { in_review: false }); // Super user with budget line not in review

        const user = userEvent.setup();
        const tag = screen.getByText("Draft");
        await user.hover(tag);

        const editBtn = screen.getByTestId("edit-row");
        expect(editBtn).toBeInTheDocument();
        expect(editBtn).not.toBeDisabled();
    });

    it("should not allow regular user to edit when agreement edit permissions are false", async () => {
        renderComponent([USER_ROLES.VIEWER_EDITOR], false, { _meta: { isEditable: false } }); // Regular user with no agreement edit permissions

        const user = userEvent.setup();
        const tag = screen.getByText("Draft");
        await user.hover(tag);

        // Edit button should be disabled for regular users without edit permissions
        const editBtn = screen.getByTestId("edit-row");
        expect(editBtn).toBeDisabled();
    });

    it("should allow regular user to edit when they have agreement edit permissions and budget line is editable", async () => {
        renderComponent([USER_ROLES.VIEWER_EDITOR], true, { in_review: false }); // Regular user with agreement edit permissions

        const user = userEvent.setup();
        const tag = screen.getByText("Draft");
        await user.hover(tag);

        const editBtn = screen.getByTestId("edit-row");
        expect(editBtn).toBeInTheDocument();
        expect(editBtn).not.toBeDisabled();
    });

    it("should not allow regular user to edit when budget line is in review", async () => {
        renderComponent([USER_ROLES.VIEWER_EDITOR], true, { in_review: true, _meta: { isEditable: false } }); // Regular user with budget line in review

        const user = userEvent.setup();
        const tag = screen.getByText("In Review");
        await user.hover(tag);

        const editBtn = screen.getByTestId("edit-row");
        expect(editBtn).toBeInTheDocument();
        expect(editBtn).toBeDisabled();
    });

    it("should allow super user to edit budget lines with any status when not in review", async () => {
        // Create a budget line with executed status (normally not editable) but not in review
        const executedBudgetLine = {
            ...budgetLine,
            status: "IN_EXECUTION",
            in_review: false,
            _meta: { isEditable: true }
        };

        useGetUserByIdQuery.mockReturnValue({ data: { full_name: "John Doe" } });
        useGetAgreementByIdQuery.mockReturnValue({ data: agreement });
        useGetCansQuery.mockReturnValue({
            data: {
                cans: [{ id: 1, code: "CAN 1", name: "CAN 1" }],
                count: 1,
                limit: 10,
                offset: 0
            }
        });
        useGetProcurementShopsQuery.mockReturnValue({ data: [], isSuccess: true });

        const mockStore = createMockStore([{ id: 7, name: USER_ROLES.SUPER_USER, is_superuser: true }]);
        const handleDeleteBudgetLine = mockFn;
        const handleDuplicateBudgetLine = mockFn;
        const handleSetBudgetLineForEditing = mockFn;

        render(
            <Router location="/">
                <Provider store={mockStore}>
                    <BLIRow
                        budgetLine={executedBudgetLine}
                        isEditable={true}
                        handleDeleteBudgetLine={handleDeleteBudgetLine}
                        handleDuplicateBudgetLine={handleDuplicateBudgetLine}
                        handleSetBudgetLineForEditing={handleSetBudgetLineForEditing}
                        isBLIInCurrentWorkflow={false}
                        isReviewMode={false}
                        readOnly={false}
                        duplicateIcon={true}
                    />
                </Provider>
            </Router>
        );

        const user = userEvent.setup();
        const tag = screen.getByText("Executing");
        await user.hover(tag);

        // Super user should be able to edit even executed budget lines when not in review
        const editBtn = screen.getByTestId("edit-row");
        expect(editBtn).toBeInTheDocument();
        expect(editBtn).not.toBeDisabled();
    });

    it("should not allow super user to edit budget lines with any status when in review", async () => {
        // Create a budget line with executed status and in review
        const executedBudgetLineInReview = {
            ...budgetLine,
            status: "IN_EXECUTION",
            in_review: true,
            _meta: { isEditable: false }
        };

        useGetUserByIdQuery.mockReturnValue({ data: { full_name: "John Doe" } });
        useGetAgreementByIdQuery.mockReturnValue({ data: agreement });
        useGetCansQuery.mockReturnValue({
            data: {
                cans: [{ id: 1, code: "CAN 1", name: "CAN 1" }],
                count: 1,
                limit: 10,
                offset: 0
            }
        });
        useGetProcurementShopsQuery.mockReturnValue({ data: [], isSuccess: true });

        const mockStore = createMockStore([USER_ROLES.SUPER_USER]);
        const handleDeleteBudgetLine = mockFn;
        const handleDuplicateBudgetLine = mockFn;
        const handleSetBudgetLineForEditing = mockFn;

        render(
            <Router location="/">
                <Provider store={mockStore}>
                    <BLIRow
                        budgetLine={executedBudgetLineInReview}
                        isEditable={true}
                        handleDeleteBudgetLine={handleDeleteBudgetLine}
                        handleDuplicateBudgetLine={handleDuplicateBudgetLine}
                        handleSetBudgetLineForEditing={handleSetBudgetLineForEditing}
                        isBLIInCurrentWorkflow={false}
                        isReviewMode={false}
                        readOnly={false}
                        duplicateIcon={true}
                    />
                </Provider>
            </Router>
        );

        const user = userEvent.setup();
        const tag = screen.getByText("In Review");
        await user.hover(tag);

        // Super user should NOT be able to edit budget lines when in review, even with executed status
        const editBtn = screen.getByTestId("edit-row");
        expect(editBtn).toBeInTheDocument();
        expect(editBtn).toBeDisabled();
    });
    it("should disable the delete button while keeping edit enabled for an editable-but-not-deletable BLI", async () => {
        // An IN_EXECUTION BLI is editable but not deletable in PR1 (isDeletable false).
        renderComponent([USER_ROLES.VIEWER_EDITOR], true, {
            status: "IN_EXECUTION",
            in_review: false,
            _meta: { isEditable: true, isDeletable: false }
        });

        const user = userEvent.setup();
        const tag = screen.getByText("Executing");
        await user.hover(tag);

        const editBtn = screen.getByTestId("edit-row");
        const deleteBtn = screen.getByTestId("delete-row");
        expect(editBtn).not.toBeDisabled();
        expect(deleteBtn).toBeDisabled();
    });

    it("should enable the delete button when the BLI is deletable", async () => {
        renderComponent([USER_ROLES.VIEWER_EDITOR], true, {
            status: "PLANNED",
            in_review: false,
            _meta: { isEditable: true, isDeletable: true }
        });

        const user = userEvent.setup();
        const tag = screen.getByText("Planned");
        await user.hover(tag);

        const deleteBtn = screen.getByTestId("delete-row");
        expect(deleteBtn).not.toBeDisabled();
    });

    it("should fall back to editability for the delete button when isDeletable is absent", async () => {
        // Legacy payloads without isDeletable should behave as before (delete follows edit).
        renderComponent([USER_ROLES.VIEWER_EDITOR], true, {
            status: "DRAFT",
            in_review: false,
            _meta: { isEditable: true }
        });

        const user = userEvent.setup();
        const tag = screen.getByText("Draft");
        await user.hover(tag);

        const deleteBtn = screen.getByTestId("delete-row");
        expect(deleteBtn).not.toBeDisabled();
    });

    const renderInReview = (budgetLineOverrides = {}) => {
        useGetUserByIdQuery.mockReturnValue({ data: { full_name: "John Doe" } });
        useGetAgreementByIdQuery.mockReturnValue({ data: agreement });
        useGetCansQuery.mockReturnValue({
            data: { cans: [{ id: 1, code: "CAN 1", name: "CAN 1" }], count: 1, limit: 10, offset: 0 }
        });
        useLazyGetCansQuery.mockReturnValue([
            vi.fn().mockResolvedValue({ unwrap: () => Promise.resolve({ cans: [], count: 0 }) }),
            { isLoading: false, isError: false }
        ]);
        useGetProcurementShopsQuery.mockReturnValue({ data: [], isSuccess: true });

        const mockStore = createMockStore([USER_ROLES.VIEWER_EDITOR]);
        const testBli = { ...budgetLine, ...budgetLineOverrides };
        render(
            <Router location="/">
                <Provider store={mockStore}>
                    <BLIRow
                        budgetLine={testBli}
                        isEditable={true}
                        isBLIInCurrentWorkflow={false}
                        isReviewMode={true}
                        readOnly={false}
                    />
                </Provider>
            </Router>
        );
    };

    it("should show the PoP error styling and tooltip when Obligate By is outside the SC PoP range in review mode", () => {
        renderInReview({
            date_needed: "2043-06-13",
            sc_period_start: "2044-01-01",
            sc_period_end: "2044-12-31"
        });

        const dateCell = screen.getByRole("cell", { name: /6\/13\/2043/ });
        expect(dateCell).toHaveClass("table-item-error");
        expect(screen.getByText(/outside the agreement.s Period of Performance/i)).toBeInTheDocument();
    });

    it("should not flag the Obligate By cell when date_needed is within the SC PoP range", () => {
        renderInReview({
            date_needed: "2043-06-13",
            sc_period_start: "2043-01-01",
            sc_period_end: "2043-12-31"
        });

        const dateCell = screen.getByRole("cell", { name: "6/13/2043" });
        expect(dateCell).not.toHaveClass("table-item-error");
        expect(screen.queryByText(/outside the agreement.s Period of Performance/i)).not.toBeInTheDocument();
    });

    it("should flag a past Obligate By date in review mode when ALLOW_PAST_OBLIGATE_BY_DATES is off", () => {
        useGetVersionQuery.mockReturnValue({ data: { allow_past_obligate_by_dates: false } });
        renderInReview({ date_needed: "2020-06-13" });

        expect(screen.getByRole("cell", { name: "6/13/2020" })).toHaveClass("table-item-error");
    });

    it("should not flag a past Obligate By date in review mode when ALLOW_PAST_OBLIGATE_BY_DATES is on", () => {
        useGetVersionQuery.mockReturnValue({ data: { allow_past_obligate_by_dates: true } });
        renderInReview({ date_needed: "2020-06-13" });

        expect(screen.getByRole("cell", { name: "6/13/2020" })).not.toHaveClass("table-item-error");
    });

    it("should display all BIL amount with correct rounded decimal", async () => {
        renderComponent();

        const bliRow = screen.getByTestId("budget-line-row-1");
        const cells = within(bliRow).getAllByRole("cell");
        const amountCell = cells[4];
        const feeCell = cells[5];
        const totalCell = cells[6];

        expect(amountCell).toHaveTextContent(/\$1,000,000\.00/);
        expect(feeCell).toHaveTextContent(/\$1\.23/);
        expect(totalCell).toHaveTextContent(/\$1,000,001\.23/);
    });

    describe("CLIN column", () => {
        it("does not render a CLIN cell by default (showClinColumn omitted)", () => {
            renderComponent();

            const bliRow = screen.getByTestId("budget-line-row-1");
            const cells = within(bliRow).getAllByRole("cell");
            // Without the CLIN column: BL ID # | Obligate By | FY | CAN | Amount | Fee | Total | Status | (expand)
            expect(cells[0]).toHaveTextContent("1");
            expect(cells[1]).toHaveTextContent("6/13/2043");
        });

        it("renders 'N/A' for a DRAFT budget line when showClinColumn is true", () => {
            renderComponent([], true, {}, true);

            const bliRow = screen.getByTestId("budget-line-row-1");
            const cells = within(bliRow).getAllByRole("cell");
            // With the CLIN column, it is the second cell (after BL ID #).
            expect(cells[1]).toHaveTextContent("N/A");
        });

        it("renders the CLIN number for a non-DRAFT budget line with an assigned CLIN", () => {
            renderComponent([], true, { status: "PLANNED", clin: { id: 9, number: 42 } }, true);

            const bliRow = screen.getByTestId("budget-line-row-1");
            const cells = within(bliRow).getAllByRole("cell");
            expect(cells[1]).toHaveTextContent("42");
        });

        it("renders 'TBD' for a non-DRAFT budget line with no CLIN", () => {
            renderComponent([], true, { status: "PLANNED", clin_id: null, clin: null }, true);

            const bliRow = screen.getByTestId("budget-line-row-1");
            const cells = within(bliRow).getAllByRole("cell");
            expect(cells[1]).toHaveTextContent("TBD");
        });

        it("renders CLIN 0 (not TBD) for a non-DRAFT budget line assigned CLIN number 0", () => {
            renderComponent([], true, { status: "PLANNED", clin: { id: 9, number: 0 } }, true);

            const bliRow = screen.getByTestId("budget-line-row-1");
            const cells = within(bliRow).getAllByRole("cell");
            expect(cells[1]).toHaveTextContent("0");
            expect(cells[1]).not.toHaveTextContent("TBD");
        });

        it("shifts the Amount/Fee/Total cells right by one when the CLIN column is shown", () => {
            renderComponent([], true, { status: "PLANNED", clin: { id: 9, number: 42 } }, true);

            const bliRow = screen.getByTestId("budget-line-row-1");
            const cells = within(bliRow).getAllByRole("cell");
            // BL ID # | CLIN | Obligate By | FY | CAN | Amount | Fee | Total | Status
            const amountCell = cells[5];
            expect(amountCell).toHaveTextContent(/\$1,000,000\.00/);
        });
    });
    // OPS-6488
    describe("pending de-obligation", () => {
        // Saved de-obligations are already taken off `amount` (OPS-6672).
        const pendingDeObligation = {
            status: "OBLIGATED",
            amount: 400_000,
            fees: 0,
            requested_de_obligation_amount: 100_000,
            net_amount: 400_000,
            original_obligated_amount: 500_000,
            total_de_obligated_to_date: 100_000
        };

        it("shows the net amount and total, with the pending de-obligation icon", () => {
            renderComponent([], true, pendingDeObligation);

            const cells = within(screen.getByTestId("budget-line-row-1")).getAllByRole("cell");
            // BL ID # | Obligate By | FY | CAN | Amount | Fee | Total | Status
            expect(cells[4]).toHaveTextContent("$400,000.00");
            expect(cells[6]).toHaveTextContent("$400,000.00");
            expect(screen.getByTestId("pending-de-obligation-icon")).toBeInTheDocument();
        });

        it("adds the original amount, modification #, modification date and de-obligated amount to the expanded details", async () => {
            renderComponent([], true, pendingDeObligation);

            await userEvent.setup().click(screen.getByTestId("expand-row"));

            const expanded = screen.getByTestId("expanded-data");
            expect(expanded).toHaveTextContent(/Original Obligated Amount\s*\$500,000\.00/);
            expect(expanded).toHaveTextContent(/Modification #\s*TBD/);
            expect(expanded).toHaveTextContent(/Modification Date\s*TBD/);
            expect(expanded).toHaveTextContent(/De-obligated Amount\s*-\$100,000\.00/);
        });

        it("shows the true lifetime original, not the already-reduced amount, on a second pending de-obligation", async () => {
            renderComponent([], true, {
                status: "OBLIGATED",
                amount: 350_000,
                fees: 0,
                requested_de_obligation_amount: 50_000,
                net_amount: 350_000,
                original_obligated_amount: 500_000,
                total_de_obligated_to_date: 150_000
            });

            await userEvent.setup().click(screen.getByTestId("expand-row"));

            const expanded = screen.getByTestId("expanded-data");
            expect(expanded).toHaveTextContent(/Original Obligated Amount\s*\$500,000\.00/);
            expect(expanded).toHaveTextContent(/De-obligated Amount\s*-\$50,000\.00/);
        });

        // Regression: the API's net_amount goes stale once the editor changes amount locally.
        it("shows a locally edited amount, not the API's stale net_amount", () => {
            renderComponent([], true, { status: "PLANNED", amount: 999_999, fees: 0, net_amount: 1_000_000 });

            const cells = within(screen.getByTestId("budget-line-row-1")).getAllByRole("cell");
            expect(cells[4]).toHaveTextContent("$999,999.00");
            expect(screen.queryByTestId("pending-de-obligation-icon")).not.toBeInTheDocument();
        });

        it("leaves the expanded details unchanged when there is no pending de-obligation", async () => {
            renderComponent([], true, { status: "OBLIGATED" });

            await userEvent.setup().click(screen.getByTestId("expand-row"));

            const expanded = within(screen.getByTestId("expanded-data"));
            expect(expanded.queryByText("Modification #")).not.toBeInTheDocument();
            expect(expanded.queryByText("De-obligated Amount")).not.toBeInTheDocument();
        });

        // Regression: a staged amount of exactly 0 means the user is undoing a pending
        // de-obligation (OPS-6488 $0 undo), not requesting a new one at $0.
        it("hides the icon and expanded details for a staged $0 de-obligation amount", async () => {
            renderComponent([], true, {
                status: "OBLIGATED",
                amount: 500_000,
                fees: 0,
                requested_de_obligation_amount: 0,
                net_amount: 500_000
            });

            expect(screen.queryByTestId("pending-de-obligation-icon")).not.toBeInTheDocument();

            await userEvent.setup().click(screen.getByTestId("expand-row"));

            const expanded = within(screen.getByTestId("expanded-data"));
            expect(expanded.queryByText("Modification #")).not.toBeInTheDocument();
            expect(expanded.queryByText("De-obligated Amount")).not.toBeInTheDocument();
        });

        // Regression: undoing a *second* de-obligation (staged back to $0) on a line that already
        // has earlier history must fall back to that history, not disappear.
        it("shows the earlier history, not the pending row, when a second de-obligation is staged back to $0", async () => {
            // $100,000 de-obligated in an earlier modification and $50,000 saved in this one, which
            // the editor has staged back to $0.
            renderComponent([], true, {
                status: "OBLIGATED",
                amount: 350_000,
                fees: 0,
                _savedDeObligationAmount: 50_000,
                requested_de_obligation_amount: 0,
                net_amount: 350_000,
                original_obligated_amount: 500_000,
                total_de_obligated_to_date: 150_000
            });

            const cells = within(screen.getByTestId("budget-line-row-1")).getAllByRole("cell");
            expect(cells[4]).toHaveTextContent("$400,000.00"); // the staged result
            expect(screen.getByTestId("pending-de-obligation-icon")).toBeInTheDocument();

            await userEvent.setup().click(screen.getByTestId("expand-row"));

            const expanded = screen.getByTestId("expanded-data");
            expect(expanded).toHaveTextContent(/Original Obligated Amount\s*\$500,000\.00/);
            expect(expanded).toHaveTextContent(/De-obligated Amount\s*-\$100,000\.00/);
            expect(expanded).toHaveTextContent(/Modification #\s*TBD/);
            expect(expanded).toHaveTextContent(/Modification Date\s*TBD/);
        });

        // OPS-6489: the line's details stay viewable after approval, once there's no longer a
        // pending request to show the first ("DeObligationExpandedData") way. Same fields as the
        // pending row (Figma); Modification # and Date stay TBD until a formal mod exists.
        it("shows the original/de-obligated amounts, with modification # and date TBD, once a de-obligation has been approved (OPS-6489)", async () => {
            renderComponent([], true, {
                status: "OBLIGATED",
                amount: 350_000,
                requested_de_obligation_amount: null,
                original_obligated_amount: 500_000,
                total_de_obligated_to_date: 150_000
            });

            await userEvent.setup().click(screen.getByTestId("expand-row"));

            const expanded = screen.getByTestId("expanded-data");
            expect(expanded).toHaveTextContent(/Original Obligated Amount\s*\$500,000\.00/);
            expect(expanded).toHaveTextContent(/De-obligated Amount\s*-\$150,000\.00/);
            expect(expanded).toHaveTextContent(/Modification #\s*TBD/);
            expect(expanded).toHaveTextContent(/Modification Date\s*TBD/);
        });

        it("omits the original/de-obligated amounts, modification #, and modification date when the line has never been de-obligated", async () => {
            renderComponent([], true, { status: "OBLIGATED", original_obligated_amount: null });

            await userEvent.setup().click(screen.getByTestId("expand-row"));

            const expanded = screen.getByTestId("expanded-data");
            expect(within(expanded).queryByText("Original Obligated Amount")).not.toBeInTheDocument();
            expect(within(expanded).queryByText("De-obligated Amount")).not.toBeInTheDocument();
            expect(within(expanded).queryByText("Modification #")).not.toBeInTheDocument();
            expect(within(expanded).queryByText("Modification Date")).not.toBeInTheDocument();
        });

        // OPS-6672: a de-obligation can be saved and corrected while its modification is in review.
        it("still offers De-obligate while the line is in a modification in review", async () => {
            renderComponent(
                [],
                true,
                {
                    status: "OBLIGATED",
                    _meta: { isEditable: false, inReviewModification: true, lockedMessage: "In review" }
                },
                false,
                { tracksContractModifications: true }
            );

            await userEvent.setup().hover(screen.getByText("Obligated"));

            expect(screen.getByTestId("de-obligate-row")).toBeInTheDocument();
            expect(screen.queryByTestId("edit-row")).not.toBeInTheDocument();
        });

        it("reaches the de-obligate button by keyboard through the expanded row", async () => {
            const handleDeObligateBudgetLine = vi.fn();
            renderComponent([], true, { status: "OBLIGATED" }, false, {
                tracksContractModifications: true,
                handleDeObligateBudgetLine
            });
            const user = userEvent.setup();

            screen.getByRole("button", { name: "Expand row details" }).focus();
            await user.keyboard("{Enter}");
            await user.tab();
            expect(screen.getByRole("button", { name: "De-obligate funding" })).toHaveFocus();
            await user.keyboard("{Enter}");

            expect(handleDeObligateBudgetLine).toHaveBeenCalledWith(1);
        });

        // The controls move to the second details row once a line has an approved de-obligation.
        it("offers one de-obligate button in the details of a line that was already de-obligated", async () => {
            const handleDeObligateBudgetLine = vi.fn();
            renderComponent(
                [],
                true,
                {
                    status: "OBLIGATED",
                    amount: 350_000,
                    original_obligated_amount: 500_000,
                    total_de_obligated_to_date: 150_000
                },
                false,
                { tracksContractModifications: true, handleDeObligateBudgetLine }
            );
            const user = userEvent.setup();

            await user.click(screen.getByTestId("expand-row"));
            const buttons = within(screen.getByTestId("expanded-data")).getAllByRole("button", {
                name: "De-obligate funding"
            });
            expect(buttons).toHaveLength(1);
            await user.click(buttons[0]);

            expect(handleDeObligateBudgetLine).toHaveBeenCalledWith(1);
        });

        it("starts a de-obligation from an Obligated line on a tracked agreement", async () => {
            const handleDeObligateBudgetLine = vi.fn();
            renderComponent([], true, { status: "OBLIGATED" }, false, {
                tracksContractModifications: true,
                handleDeObligateBudgetLine
            });
            const user = userEvent.setup();

            await user.hover(screen.getByText("Obligated"));
            await user.click(screen.getByTestId("de-obligate-row"));

            expect(handleDeObligateBudgetLine).toHaveBeenCalledWith(1);
            expect(screen.queryByTestId("edit-row")).not.toBeInTheDocument();
        });
    });
});
