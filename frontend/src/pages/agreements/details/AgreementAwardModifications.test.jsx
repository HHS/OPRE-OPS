import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AgreementAwardModifications from "./AgreementAwardModifications";
import { useGetAgreementAwardHistoryByIdQuery, useGetVersionQuery } from "../../../api/opsAPI";
import { NO_DATA } from "../../../constants";

vi.mock("../../../api/opsAPI", () => ({
    useGetAgreementAwardHistoryByIdQuery: vi.fn(),
    useGetVersionQuery: vi.fn()
}));

// The section has its own tests; here we only check when it is shown.
vi.mock("../../../components/Agreements/ContractModificationEdits", () => ({
    default: ({ agreementId }) => <div data-testid="contract-modification-edits">{agreementId}</div>
}));

const CONTRACT_RECORD = {
    fiscal_year_label: "FY 2024 Award",
    award_date: "2024-06-26",
    award_amount: "1000000.00",
    contract_total: "5000000.00",
    contract_number: "CONTRACT-001",
    modification_number: "Base",
    requisition_approval_date: "2024-06-20",
    requisition_number: "REQ-000444",
    vendor_name: "Flexion Inc.",
    vendor_unique_entity_id: "123456789",
    vendor_type: "SMALL_BUSINESS",
    purchase_order_number: "PO-001",
    task_order_number: "TO-001"
};

const MOD_RECORD = {
    ...CONTRACT_RECORD,
    fiscal_year_label: "FY 2025 Mod 1",
    modification_number: "Mod 1"
};

const MOD_2_RECORD = { ...CONTRACT_RECORD, fiscal_year_label: "FY 2026 Mod 2", modification_number: "Mod 2" };

describe("AgreementAwardModifications", () => {
    const agreement = { id: 42 };

    beforeEach(() => {
        useGetAgreementAwardHistoryByIdQuery.mockReset();
        useGetVersionQuery.mockReturnValue({ data: { enable_modified_loe_edits: false } });
    });

    afterEach(() => {
        vi.clearAllMocks();
    });

    it("renders one accordion per record with formatted fields", () => {
        useGetAgreementAwardHistoryByIdQuery.mockReturnValue({
            data: [CONTRACT_RECORD, MOD_RECORD],
            isLoading: false,
            isError: false
        });

        render(<AgreementAwardModifications agreement={agreement} />);

        expect(screen.getAllByRole("heading", { level: 3 })).toHaveLength(2);

        // Field values render (formatted) across the accordions.
        expect(screen.getAllByText("June 26, 2024").length).toBeGreaterThan(0);
        expect(screen.getAllByText("$1,000,000.00").length).toBeGreaterThan(0);
        expect(screen.getAllByText("Flexion Inc.").length).toBeGreaterThan(0);
        expect(screen.getAllByText("Small Business").length).toBeGreaterThan(0);
        expect(screen.getByText("Base")).toBeInTheDocument();
        expect(screen.getByText("Mod 1")).toBeInTheDocument();
    });

    it("renders NO_DATA for missing fields", () => {
        const sparse = {
            fiscal_year_label: "Award",
            award_date: null,
            award_amount: null,
            contract_total: null,
            contract_number: null,
            modification_number: "Base",
            requisition_approval_date: null,
            requisition_number: null,
            vendor_name: null,
            vendor_unique_entity_id: null,
            vendor_type: null,
            purchase_order_number: null,
            task_order_number: null
        };
        useGetAgreementAwardHistoryByIdQuery.mockReturnValue({
            data: [sparse],
            isLoading: false,
            isError: false
        });

        render(<AgreementAwardModifications agreement={agreement} />);
        // 11 of 12 fields are null (modification_number is "Base").
        expect(screen.getAllByText(NO_DATA)).toHaveLength(11);
    });

    it("renders a Pending de-obligation record with its own heading and no Vendor Information (OPS-6489 follow-up)", () => {
        const pendingRecord = {
            fiscal_year_label: "Pending",
            is_modification: true,
            // Null, not a stand-in value: these describe the formal award via the
            // Procurement Tracker, which de-obligation doesn't go through yet.
            award_date: null,
            award_amount: null,
            contract_total: "4000000.00",
            obligated_to_date: "400000.00",
            original_obligated_amount: "500000.00",
            total_de_obligated_to_date: "90000.00",
            contract_number: "CONTRACT-001",
            // The record's own state is "Pending" (the accordion title); the field itself has
            // no value yet.
            modification_number: null,
            requisition_approval_date: null,
            requisition_number: null,
            vendor_name: null,
            vendor_unique_entity_id: null,
            vendor_type: null,
            purchase_order_number: "PO-001",
            task_order_number: "TO-001"
        };
        useGetAgreementAwardHistoryByIdQuery.mockReturnValue({
            data: [pendingRecord],
            isLoading: false,
            isError: false
        });

        render(<AgreementAwardModifications agreement={agreement} />);

        expect(screen.getByRole("heading", { level: 3, name: "Pending" })).toBeInTheDocument();
        expect(screen.queryByText("Vendor Information")).not.toBeInTheDocument();
        expect(screen.getByText("Modification Information")).toBeInTheDocument();
        expect(screen.getByText("Modification Date")).toBeInTheDocument();
        expect(screen.getByText("Modification Amount")).toBeInTheDocument();
        expect(screen.getByText("Contract Total to Date")).toBeInTheDocument();
        expect(screen.getByText("$500,000.00")).toBeInTheDocument();
        expect(screen.getByText("$90,000.00")).toBeInTheDocument();
        // TBD, not "Pending"/a stand-in value: the record's own state is "Pending" (the
        // accordion title), but award_date/award_amount/modification_number themselves have
        // no value yet -- same for the two Requisition Information fields. modification_number
        // shows once, in Modification Information; Contract Information has no Modification #.
        expect(screen.getAllByText(NO_DATA)).toHaveLength(5);
    });

    it("renders an empty state when there are no records", () => {
        useGetAgreementAwardHistoryByIdQuery.mockReturnValue({
            data: [],
            isLoading: false,
            isError: false
        });

        render(<AgreementAwardModifications agreement={agreement} />);
        expect(screen.getByText(/no award or modification history/i)).toBeInTheDocument();
        expect(screen.queryByRole("button")).not.toBeInTheDocument();
    });

    it("lists entries newest first (reverse of the API's oldest-first order)", () => {
        useGetAgreementAwardHistoryByIdQuery.mockReturnValue({
            data: [CONTRACT_RECORD, MOD_RECORD, MOD_2_RECORD],
            isLoading: false,
            isError: false
        });
        render(<AgreementAwardModifications agreement={agreement} />);
        expect(screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent)).toEqual([
            "FY 2026 Mod 2",
            "FY 2025 Mod 1",
            "FY 2024 Award"
        ]);
    });

    it("does not mutate the cached query data when reversing", () => {
        // frozen: an in-place reverse() would throw
        const data = Object.freeze([CONTRACT_RECORD, MOD_RECORD]);
        useGetAgreementAwardHistoryByIdQuery.mockReturnValue({ data, isLoading: false, isError: false });
        render(<AgreementAwardModifications agreement={agreement} />);
        expect(screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent)).toEqual([
            "FY 2025 Mod 1",
            "FY 2024 Award"
        ]);
    });

    it("expands the first entry by default, and the user can collapse it", async () => {
        const user = userEvent.setup();
        useGetAgreementAwardHistoryByIdQuery.mockReturnValue({
            data: [CONTRACT_RECORD],
            isLoading: false,
            isError: false
        });
        render(<AgreementAwardModifications agreement={agreement} />);
        const button = screen.getByRole("button", { name: "FY 2024 Award" });
        expect(button).toHaveAttribute("aria-expanded", "true");
        await user.click(button);
        expect(button).toHaveAttribute("aria-expanded", "false");
    });

    it("expands only the first (newest) entry and collapses the rest", () => {
        useGetAgreementAwardHistoryByIdQuery.mockReturnValue({
            data: [CONTRACT_RECORD, MOD_RECORD, MOD_2_RECORD],
            isLoading: false,
            isError: false
        });
        render(<AgreementAwardModifications agreement={agreement} />);
        expect(screen.getByRole("button", { name: "FY 2026 Mod 2" })).toHaveAttribute("aria-expanded", "true");
        expect(screen.getByRole("button", { name: "FY 2025 Mod 1" })).toHaveAttribute("aria-expanded", "false");
        expect(screen.getByRole("button", { name: "FY 2024 Award" })).toHaveAttribute("aria-expanded", "false");
    });

    it("renders a loading state", () => {
        useGetAgreementAwardHistoryByIdQuery.mockReturnValue({
            data: undefined,
            isLoading: true,
            isError: false
        });

        render(<AgreementAwardModifications agreement={agreement} />);
        expect(screen.getByText(/loading award/i)).toBeInTheDocument();
    });

    it("renders an error state", () => {
        useGetAgreementAwardHistoryByIdQuery.mockReturnValue({
            data: undefined,
            isLoading: false,
            isError: true
        });

        render(<AgreementAwardModifications agreement={agreement} />);
        expect(screen.getByText(/error loading award/i)).toBeInTheDocument();
    });

    describe("Contract Modifications section", () => {
        beforeEach(() => {
            useGetAgreementAwardHistoryByIdQuery.mockReturnValue({ data: [], isLoading: false, isError: false });
        });

        it("renders above the history for an awarded agreement when enabled", () => {
            useGetVersionQuery.mockReturnValue({ data: { enable_modified_loe_edits: true } });

            render(<AgreementAwardModifications agreement={{ id: 42, is_awarded: true }} />);

            const section = screen.getByTestId("contract-modification-edits");
            expect(section).toHaveTextContent("42");
            const historyHeading = screen.getByRole("heading", { name: /award & modification history/i });
            expect(section.compareDocumentPosition(historyHeading) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        });

        it("is hidden when the agreement is not awarded", () => {
            useGetVersionQuery.mockReturnValue({ data: { enable_modified_loe_edits: true } });

            render(<AgreementAwardModifications agreement={{ id: 42, is_awarded: false }} />);

            expect(screen.queryByTestId("contract-modification-edits")).not.toBeInTheDocument();
        });

        it("is hidden when modified LOE edits are disabled", () => {
            render(<AgreementAwardModifications agreement={{ id: 42, is_awarded: true }} />);

            expect(screen.queryByTestId("contract-modification-edits")).not.toBeInTheDocument();
        });
    });

    describe("Procurement Tracker Support Is Incomplete warning", () => {
        beforeEach(() => {
            useGetAgreementAwardHistoryByIdQuery.mockReturnValue({ data: [], isLoading: false, isError: false });
        });

        it("shows above the Contract Modifications section for an awarded agreement when modified LOE edits are enabled", () => {
            useGetVersionQuery.mockReturnValue({ data: { enable_modified_loe_edits: true } });

            render(<AgreementAwardModifications agreement={{ id: 42, is_awarded: true }} />);

            const warning = screen.getByText("Procurement Tracker Support Is Incomplete");
            const contractModifications = screen.getByTestId("contract-modification-edits");
            expect(
                warning.compareDocumentPosition(contractModifications) & Node.DOCUMENT_POSITION_FOLLOWING
            ).toBeTruthy();
        });

        it("is hidden when the agreement is not awarded", () => {
            useGetVersionQuery.mockReturnValue({ data: { enable_modified_loe_edits: true } });

            render(<AgreementAwardModifications agreement={{ id: 42, is_awarded: false }} />);

            expect(screen.queryByText("Procurement Tracker Support Is Incomplete")).not.toBeInTheDocument();
        });

        it("is hidden when modified LOE edits are disabled", () => {
            render(<AgreementAwardModifications agreement={{ id: 42, is_awarded: true }} />);

            expect(screen.queryByText("Procurement Tracker Support Is Incomplete")).not.toBeInTheDocument();
        });
    });
});
