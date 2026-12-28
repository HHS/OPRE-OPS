import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { Provider } from "react-redux";
import { RequestAwardApproval } from "./RequestAwardApproval";
import store from "../../../store";

vi.mock("./RequestAwardApproval.hooks", () => ({
    default: vi.fn()
}));

vi.mock("../../../App", () => ({
    default: ({ children }) => <div data-testid="app">{children}</div>
}));

vi.mock("../../../components/UI/PageHeader", () => ({
    default: ({ title, subTitle }) => (
        <div data-testid="page-header">
            <h1>{title}</h1>
            {subTitle && <p>{subTitle}</p>}
        </div>
    )
}));

vi.mock("../../../components/Agreements/AgreementMetaAccordion", () => ({
    default: ({ awardRecord, modificationRecord, instructions }) => (
        <div
            data-testid="agreement-meta-accordion"
            data-award-record={JSON.stringify(awardRecord ?? null)}
            data-modification-record={JSON.stringify(modificationRecord ?? null)}
        >
            Agreement Details
            <p>{instructions}</p>
        </div>
    )
}));

vi.mock("../../../components/Agreements/AwardRequestForm", () => ({
    default: () => <div data-testid="award-request-form">Award Request Form</div>
}));

vi.mock("../../../components/UI/Alert/SimpleAlert", () => ({
    default: ({ type, heading, message }) => (
        <div data-testid={`simple-alert-${type}`}>
            <h2>{heading}</h2>
            <p>{message}</p>
        </div>
    )
}));

vi.mock("../../../components/UI/Modals/ConfirmationModal", () => ({
    default: ({ heading, handleConfirm, actionButtonText, secondaryButtonText }) => (
        <div data-testid="confirmation-modal">
            <p>{heading}</p>
            <button onClick={handleConfirm}>{actionButtonText}</button>
            <button>{secondaryButtonText}</button>
        </div>
    )
}));

import useRequestAwardApproval from "./RequestAwardApproval.hooks";

const baseHookReturn = {
    agreement: { id: 42, name: "Agreement Name B", display_name: "Agreement Name B" },
    isLoading: false,
    notes: "",
    setNotes: vi.fn(),
    handleSubmit: vi.fn(),
    handleCancel: vi.fn(),
    submitError: null,
    isSubmitting: false,
    hasApprovalBeenRequested: false,
    isApprovalApproved: false,
    hasBLIInReview: false,
    isStep5Completed: true,
    projectOfficerName: "Sheila Celentano",
    alternateProjectOfficerName: null,
    allBudgetLines: [],
    servicesComponentLookup: {},
    groupedBudgetLinesByServicesComponent: [],
    vendors: [],
    selectedVendor: null,
    setSelectedVendor: vi.fn(),
    contractNumber: "",
    setContractNumber: vi.fn(),
    awardAmount: "",
    setAwardAmount: vi.fn(),
    awardDate: "",
    setAwardDate: vi.fn(),
    agreementTitle: "",
    setAgreementTitle: vi.fn(),
    modificationNumber: "",
    setModificationNumber: vi.fn(),
    purchaseOrderNumber: "",
    setPurchaseOrderNumber: vi.fn(),
    taskOrderNumber: "",
    setTaskOrderNumber: vi.fn(),
    runValidate: vi.fn(),
    validationResult: { getErrors: () => [], hasErrors: () => false },
    MemoizedDatePicker: () => <input data-testid="memoized-date-picker" />,
    clinAssignments: {},
    setClinAssignments: vi.fn(),
    showModal: false,
    setShowModal: vi.fn(),
    modalProps: {}
};

const renderPage = (hookOverrides = {}) => {
    useRequestAwardApproval.mockReturnValue({ ...baseHookReturn, ...hookOverrides });
    return render(
        <Provider store={store}>
            <MemoryRouter initialEntries={["/agreements/42/request-award"]}>
                <Routes>
                    <Route
                        path="/agreements/:id/request-award"
                        element={<RequestAwardApproval />}
                    />
                </Routes>
            </MemoryRouter>
        </Provider>
    );
};

describe("RequestAwardApproval", () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it("shows loading when isLoading is true", () => {
        useRequestAwardApproval.mockReturnValue({ ...baseHookReturn, isLoading: true });
        render(
            <Provider store={store}>
                <MemoryRouter>
                    <RequestAwardApproval />
                </MemoryRouter>
            </Provider>
        );
        expect(screen.getByText(/loading/i)).toBeInTheDocument();
    });

    it("renders the page title 'Request Award Approval'", () => {
        renderPage();
        expect(screen.getByText("Request Award Approval")).toBeInTheDocument();
    });

    it("renders the nickname-preferred display name as subtitle, not the raw full name", () => {
        renderPage({
            agreement: { id: 42, name: "Full Legal Title For Testing", nick_name: "FLT", display_name: "FLT" }
        });
        // Scope to the PageHeader so a missing subtitle can't pass by matching text elsewhere.
        const header = within(screen.getByTestId("page-header"));
        expect(header.getByText("FLT")).toBeInTheDocument();
        expect(header.queryByText("Full Legal Title For Testing")).not.toBeInTheDocument();
    });

    it("falls back to the full name as subtitle when there is no nickname", () => {
        renderPage({ agreement: { id: 42, name: "No Nickname Agreement", nick_name: null, display_name: null } });
        const header = within(screen.getByTestId("page-header"));
        expect(header.getByText("No Nickname Agreement")).toBeInTheDocument();
    });

    it("shows the Step 5 Not Completed alert when isStep5Completed is false", () => {
        renderPage({ isStep5Completed: false });
        expect(screen.getByText("Step 5 Not Completed")).toBeInTheDocument();
    });

    it("names Pre-Execution, not Step 5, when a contract mod hasn't completed it", () => {
        renderPage({ isStep5Completed: false, isContractModAward: true });
        expect(screen.getByRole("heading", { name: "Pre-Execution Not Completed" })).toBeInTheDocument();
        expect(screen.getByText(/The Pre-Execution step must be completed/)).toBeInTheDocument();
        expect(screen.queryByText(/Step 5/)).not.toBeInTheDocument();
    });

    it("shows the Budget Line Items In Review alert when hasBLIInReview is true", () => {
        renderPage({ hasBLIInReview: true });
        expect(screen.getByText("Budget Line Items In Review")).toBeInTheDocument();
    });

    it("renders Cancel and Send to Approval buttons", () => {
        renderPage();
        expect(screen.getByRole("button", { name: "Cancel" })).toBeInTheDocument();
        expect(screen.getByRole("button", { name: "Send to Approval" })).toBeInTheDocument();
    });

    describe("modification version (OPS-6513)", () => {
        it("keeps the initial award's details without Modification fields", () => {
            renderPage();
            const meta = screen.getByTestId("agreement-meta-accordion");
            expect(meta).toHaveAttribute("data-award-record", "null");
            expect(meta).toHaveAttribute("data-modification-record", "null");
        });

        it("shows a contract mod's title, wording and Modification details", () => {
            const awardRecord = { is_modification: false, contract_number: "CT-1" };
            const modificationRecord = { is_modification: true, agreement_mod_id: 2 };
            renderPage({ isContractModAward: true, awardRecord, modificationRecord });

            expect(
                screen.getByRole("heading", { level: 1, name: "Request Modification Award Approval" })
            ).toBeInTheDocument();
            expect(screen.getByText(/make sure everything matches the modification award exactly/)).toBeInTheDocument();
            expect(
                screen.getByText(/Add the CLINs for each budget line, the vendor and award information/)
            ).toBeInTheDocument();
            const meta = screen.getByTestId("agreement-meta-accordion");
            expect(meta).toHaveTextContent("Please review the agreement details below.");
            expect(meta).toHaveAttribute("data-award-record", JSON.stringify(awardRecord));
            expect(meta).toHaveAttribute("data-modification-record", JSON.stringify(modificationRecord));
        });
    });

    describe("button for a contract mod's award (OPS-6513)", () => {
        // Only the fields a mod's form shows; vendor, contract #, title, PO # and TO # stay empty.
        const modFields = {
            modificationNumber: "P00001",
            awardAmount: "5000",
            awardDate: "12/16/2026",
            hasMissingCLINs: false
        };

        it("turns on once the CLINs and Modification fields are filled", () => {
            renderPage({ isContractModAward: true, ...modFields });

            expect(screen.getByRole("button", { name: "Send to Approval" })).toBeEnabled();
        });

        it("stays off while a mod's budget line has no CLIN", () => {
            renderPage({ isContractModAward: true, ...modFields, hasMissingCLINs: true });

            expect(screen.getByRole("button", { name: "Send to Approval" })).toBeDisabled();
        });

        it("stays off while a Modification field is empty", () => {
            renderPage({ isContractModAward: true, ...modFields, awardAmount: "" });

            expect(screen.getByRole("button", { name: "Send to Approval" })).toBeDisabled();
        });

        it("still needs the vendor, contract #, title, PO # and TO # for the initial award", () => {
            renderPage({ isContractModAward: false, ...modFields });

            expect(screen.getByRole("button", { name: "Send to Approval" })).toBeDisabled();
        });
    });
});
