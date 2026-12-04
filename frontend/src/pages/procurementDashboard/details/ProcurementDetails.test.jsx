import { render, screen } from "@testing-library/react";
import { describe, it, expect, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { Provider } from "react-redux";
import { configureStore } from "@reduxjs/toolkit";
import ProcurementDetails from "./ProcurementDetails";
import { opsApi } from "../../../api/opsAPI";

const mockUseGetUsersQuery = vi.fn();

vi.mock("../../../api/opsAPI", async () => {
    const actual = await vi.importActual("../../../api/opsAPI");
    return {
        ...actual,
        useGetUsersQuery: () => mockUseGetUsersQuery()
    };
});

vi.mock("../../../components/UI/TableRowExpandable", () => ({
    default: ({ tableRowData }) => <tr data-testid="expandable-row">{tableRowData}</tr>
}));

vi.mock("../../../components/UI/TableRowExpandable/TableRowExpandable.hooks", () => ({
    useTableRow: () => ({
        isExpanded: false,
        setIsExpanded: vi.fn(),
        setIsRowActive: vi.fn()
    })
}));

const makeAgreement = (overrides = {}) => ({
    id: 10,
    name: "Agreement A",
    display_name: "Agreement A",
    agreement_type: "CONTRACT",
    procurement_shop: { abbr: "GCS", name: "Government Contract Services" },
    project: { title: "Research Project" },
    project_officer_id: 500,
    budget_line_items: [],
    agreement_subtotal: 0,
    total_agreement_fees: 0,
    ...overrides
});

function renderComponent(props = {}) {
    const store = configureStore({
        reducer: { [opsApi.reducerPath]: opsApi.reducer },
        middleware: (gDM) => gDM().concat(opsApi.middleware)
    });

    const defaultProps = {
        fiscalYear: 2025,
        agreements: [],
        procurementTrackers: [],
        procurementStepSummary: null,
        procurementDaysInStep: null
    };

    return render(
        <Provider store={store}>
            <MemoryRouter>
                <ProcurementDetails
                    {...defaultProps}
                    {...props}
                />
            </MemoryRouter>
        </Provider>
    );
}

describe("ProcurementDetails", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockUseGetUsersQuery.mockReturnValue({ data: [{ id: 500, display_name: "Jane Doe" }] });
    });

    it("renders heading and fiscal year description", () => {
        renderComponent({ fiscalYear: 2025 });

        expect(screen.getByText("Procurement Details")).toBeInTheDocument();
        expect(screen.getByText(/FY 2025/)).toBeInTheDocument();
    });

    it("renders all six procurement step accordions", () => {
        renderComponent();

        const stepLabels = [
            "Acquisition Planning",
            "Pre-Solicitation",
            "Solicitation",
            "Evaluation",
            "Pre-Award",
            "Award"
        ];

        for (const label of stepLabels) {
            expect(screen.getByText(label)).toBeInTheDocument();
        }
    });

    it("groups agreements into steps based on tracker active_step_number", () => {
        const executingBli = { fiscal_year: 2025, status: "IN_EXECUTION", amount: 100, fees: 0 };
        const agreements = [
            makeAgreement({ id: 1, display_name: "Agreement Step 1", budget_line_items: [executingBli] }),
            makeAgreement({ id: 2, display_name: "Agreement Step 3", budget_line_items: [executingBli] })
        ];

        const procurementTrackers = [
            { agreement_id: 1, active_step_number: 1, steps: [] },
            { agreement_id: 2, active_step_number: 3, steps: [] }
        ];

        renderComponent({ agreements, procurementTrackers });

        const rows = screen.getAllByTestId("expandable-row");
        expect(rows).toHaveLength(2);
    });

    it("lists an agreement with a contract mod once, at its mod tracker's step and target date (OPS-6513)", () => {
        const executingBli = { fiscal_year: 2025, status: "IN_EXECUTION", amount: 100, fees: 0 };
        const agreements = [
            makeAgreement({ id: 1, display_name: "Agreement With Mod", budget_line_items: [executingBli] })
        ];

        // Newest first, as the tracker list returns them: the mod's, then the completed initial award's.
        const procurementTrackers = [
            {
                id: 2,
                agreement_id: 1,
                status: "ACTIVE",
                created_on: "2026-11-02T00:00:00",
                active_step_number: 1,
                steps: [{ step_number: 1, target_completion_date: "2027-01-15" }]
            },
            {
                id: 1,
                agreement_id: 1,
                status: "COMPLETED",
                created_on: "2025-01-01T00:00:00",
                active_step_number: 6,
                steps: [{ step_number: 1, target_completion_date: "2025-02-01" }]
            }
        ];

        renderComponent({ agreements, procurementTrackers });

        expect(screen.getAllByTestId("expandable-row")).toHaveLength(1);
        expect(screen.getByText("1/15/2027")).toBeInTheDocument();
        expect(screen.queryByText("2/1/2025")).not.toBeInTheDocument();
    });

    it("excludes agreements without executing BLIs in the fiscal year", () => {
        const draftBli = { fiscal_year: 2025, status: "DRAFT", amount: 100, fees: 0 };
        const agreements = [makeAgreement({ id: 1, display_name: "Draft Only", budget_line_items: [draftBli] })];

        const procurementTrackers = [{ agreement_id: 1, active_step_number: 1, steps: [] }];

        renderComponent({ agreements, procurementTrackers });

        expect(screen.queryByTestId("expandable-row")).not.toBeInTheDocument();
    });

    it("resolves user display names from the users query", () => {
        mockUseGetUsersQuery.mockReturnValue({
            data: [{ id: 500, display_name: "Jane Doe" }]
        });

        const executingBli = { fiscal_year: 2025, status: "IN_EXECUTION", amount: 100, fees: 0 };
        const agreements = [makeAgreement({ id: 1, project_officer_id: 500, budget_line_items: [executingBli] })];
        const procurementTrackers = [{ agreement_id: 1, active_step_number: 1, steps: [] }];

        renderComponent({ agreements, procurementTrackers });

        expect(screen.getByText("Jane Doe")).toBeInTheDocument();
    });

    it("falls back to full_name when display_name is absent", () => {
        mockUseGetUsersQuery.mockReturnValue({
            data: [{ id: 500, full_name: "Jane M. Doe" }]
        });

        const executingBli = { fiscal_year: 2025, status: "IN_EXECUTION", amount: 100, fees: 0 };
        const agreements = [makeAgreement({ id: 1, project_officer_id: 500, budget_line_items: [executingBli] })];
        const procurementTrackers = [{ agreement_id: 1, active_step_number: 1, steps: [] }];

        renderComponent({ agreements, procurementTrackers });

        expect(screen.getByText("Jane M. Doe")).toBeInTheDocument();
    });
});
