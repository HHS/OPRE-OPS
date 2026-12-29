import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { RequestPreAwardApproval } from "./RequestPreAwardApproval";

const navigateMock = vi.fn();
const requestPreAwardApprovalHookMock = vi.fn();

vi.mock("react-router-dom", async (importOriginal) => {
    /** @type {any} */
    const actual = await importOriginal();
    return {
        ...actual,
        useNavigate: () => navigateMock,
        useParams: () => ({ id: "1" })
    };
});

vi.mock("./RequestPreAwardApproval.hooks", () => ({
    __esModule: true,
    default: () => requestPreAwardApprovalHookMock()
}));

vi.mock("../../../hooks/useChangeRequests.hooks", () => ({
    useChangeRequestsForAgreement: () => []
}));

vi.mock("../../../App", () => ({
    __esModule: true,
    default: (/** @type {{ children: React.ReactNode }} */ { children }) => <div data-testid="app">{children}</div>
}));

vi.mock("../../../components/Agreements/AgreementMetaAccordion", () => ({
    __esModule: true,
    default: (/** @type {{ awardRecord?: any; modificationRecord?: any; instructions: string }} */ props) => (
        <div
            data-testid="meta-accordion"
            data-award-record={JSON.stringify(props.awardRecord ?? null)}
            data-modification-record={JSON.stringify(props.modificationRecord ?? null)}
        >
            {props.instructions}
        </div>
    )
}));

vi.mock("../../../components/Agreements/AgreementBLIAccordion", () => ({
    __esModule: true,
    default: (/** @type {{ title: string }} */ { title }) => <div data-testid="bli-accordion">{title}</div>
}));

vi.mock("../../../components/BudgetLineItems/ReviewExecutingTotalAccordion/ReviewExecutingTotalAccordion", () => ({
    __esModule: true,
    default: () => <div data-testid="review-executing-total-accordion" />
}));

vi.mock("../../../components/UI/Accordion", () => ({
    __esModule: true,
    default: (/** @type {{ heading: string; children: React.ReactNode }} */ { heading, children }) => (
        <section data-testid="accordion">
            <h2>{heading}</h2>
            {children}
        </section>
    )
}));

vi.mock("../../../components/UI/Form/TextArea", () => ({
    __esModule: true,
    default: (
        /** @type {{ value: string; onChange: (name: string, value: string) => void }} */ { value, onChange }
    ) => (
        <textarea
            data-testid="notes-textarea"
            value={value}
            onChange={(e) => onChange("requestor-notes", e.target.value)}
        />
    )
}));

vi.mock("../../../components/UI/PageHeader", () => ({
    __esModule: true,
    default: (/** @type {{ title: string; subTitle: string }} */ { title, subTitle }) => (
        <header data-testid="page-header">
            <h1>{title}</h1>
            <h2>{subTitle}</h2>
        </header>
    )
}));

// Expose showBudgetLineErrors via data attribute so caller-level tests can assert the prop is passed
vi.mock("./BudgetLinesReviewAccordion", () => ({
    BudgetLinesReviewAccordion: (
        /** @type {{ showBudgetLineErrors?: boolean; showCLINColumn?: boolean; clinReadOnly?: boolean }} */ {
            showBudgetLineErrors,
            showCLINColumn,
            clinReadOnly
        }
    ) => (
        <div
            data-testid="budget-lines-review-accordion"
            data-show-budget-line-errors={String(showBudgetLineErrors ?? false)}
            data-show-clin-column={String(showCLINColumn ?? false)}
            data-clin-read-only={String(clinReadOnly ?? false)}
        />
    )
}));

const baseHookResult = () => ({
    agreement: { name: "Test Agreement", id: 1, _meta: { isEditable: true } },
    isLoading: false,
    allBudgetLines: [],
    executingBudgetLines: [{ id: 1, status: "IN_EXECUTION" }],
    executingTotal: 0,
    notes: "",
    setNotes: vi.fn(),
    handleSubmit: vi.fn(),
    handleCancel: vi.fn(),
    handleEdit: vi.fn(),
    projectOfficerName: "John Doe",
    alternateProjectOfficerName: "Jane Smith",
    isApprovalPending: false,
    hasApprovalBeenRequested: false,
    hasBLIInReview: false,
    isSubmitting: false,
    servicesComponents: [],
    groupedBudgetLinesByServicesComponent: [],
    selectedFile: null,
    handleFileChange: vi.fn(),
    handleFileUpload: vi.fn(),
    isUploading: false,
    uploadError: "",
    submitError: "",
    preAwardMemoDocuments: [],
    arePrerequisiteStepsDone: true,
    showModal: false,
    setShowModal: vi.fn(),
    modalProps: {},
    agreementValidationResults: null,
    hasBLIError: false,
    pageErrors: {},
    isAlertActive: false,
    setIsAlertActive: vi.fn(),
    validatableBudgetLines: []
});

describe("RequestPreAwardApproval", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        requestPreAwardApprovalHookMock.mockReturnValue(baseHookResult());
    });

    it("renders loading state", () => {
        requestPreAwardApprovalHookMock.mockReturnValue({
            ...baseHookResult(),
            isLoading: true
        });

        render(<RequestPreAwardApproval />);

        const loadingElement = screen.getByText("Loading...");
        expect(loadingElement).toBeInTheDocument();
        expect(loadingElement.tagName).toBe("P");
    });

    it("renders page header with agreement name", () => {
        render(<RequestPreAwardApproval />);

        expect(screen.getByRole("heading", { level: 1, name: "Request Pre-Award Approval" })).toBeInTheDocument();
        expect(screen.getByRole("heading", { level: 2, name: "Test Agreement" })).toBeInTheDocument();
    });

    it("renders the nickname-preferred display name as subtitle, not the raw full name", () => {
        requestPreAwardApprovalHookMock.mockReturnValue({
            ...baseHookResult(),
            agreement: {
                name: "Full Legal Title For Testing",
                nick_name: "FLT",
                display_name: "FLT",
                id: 1,
                _meta: { isEditable: true }
            }
        });
        render(<RequestPreAwardApproval />);

        expect(screen.getByRole("heading", { level: 2, name: "FLT" })).toBeInTheDocument();
        expect(screen.queryByText("Full Legal Title For Testing")).not.toBeInTheDocument();
    });

    it("renders all required accordions", () => {
        render(<RequestPreAwardApproval />);

        expect(screen.getByTestId("meta-accordion")).toBeInTheDocument();
        expect(screen.getByTestId("budget-lines-review-accordion")).toBeInTheDocument();
        expect(screen.getByText("Notes")).toBeInTheDocument();
    });

    it("renders notes textarea", () => {
        render(<RequestPreAwardApproval />);

        expect(screen.getByTestId("notes-textarea")).toBeInTheDocument();
    });

    it("updates notes when typing", async () => {
        const setNotesMock = vi.fn();
        requestPreAwardApprovalHookMock.mockReturnValue({
            ...baseHookResult(),
            setNotes: setNotesMock
        });

        const user = userEvent.setup();
        render(<RequestPreAwardApproval />);

        const textarea = screen.getByTestId("notes-textarea");
        await user.type(textarea, "Test notes");

        await waitFor(() => {
            expect(setNotesMock).toHaveBeenCalled();
        });
    });

    it("renders cancel and submit buttons", () => {
        render(<RequestPreAwardApproval />);

        expect(screen.getByRole("button", { name: "Cancel" })).toBeInTheDocument();
        expect(screen.getByRole("button", { name: "Send to Approval" })).toBeInTheDocument();
    });

    it("calls handleCancel when cancel button is clicked", async () => {
        const handleCancelMock = vi.fn();
        requestPreAwardApprovalHookMock.mockReturnValue({
            ...baseHookResult(),
            handleCancel: handleCancelMock
        });

        const user = userEvent.setup();
        render(<RequestPreAwardApproval />);

        const cancelButton = screen.getByRole("button", { name: "Cancel" });
        await user.click(cancelButton);

        expect(handleCancelMock).toHaveBeenCalledTimes(1);
    });

    it("calls handleSubmit when submit button is clicked", async () => {
        const handleSubmitMock = vi.fn();
        requestPreAwardApprovalHookMock.mockReturnValue({
            ...baseHookResult(),
            handleSubmit: handleSubmitMock
        });

        const user = userEvent.setup();
        render(<RequestPreAwardApproval />);

        const submitButton = screen.getByRole("button", { name: "Send to Approval" });
        await user.click(submitButton);

        expect(handleSubmitMock).toHaveBeenCalledTimes(1);
    });

    it("disables submit button when approval already requested", () => {
        requestPreAwardApprovalHookMock.mockReturnValue({
            ...baseHookResult(),
            isApprovalPending: true,
            hasApprovalBeenRequested: true
        });

        render(<RequestPreAwardApproval />);

        const submitButton = screen.getByRole("button", { name: "Send to Approval" });
        expect(submitButton).toBeDisabled();
    });

    it("shows alert when approval already requested", () => {
        requestPreAwardApprovalHookMock.mockReturnValue({
            ...baseHookResult(),
            isApprovalPending: true,
            hasApprovalBeenRequested: true
        });

        render(<RequestPreAwardApproval />);

        expect(screen.getByText("Pre-Award Approval In Review")).toBeInTheDocument();
    });

    it("disables submit button when BLI is in review", () => {
        requestPreAwardApprovalHookMock.mockReturnValue({
            ...baseHookResult(),
            hasBLIInReview: true
        });

        render(<RequestPreAwardApproval />);

        // DisabledButtonWithTooltip renders an aria-disabled wrapper div + a disabled inner button.
        // Both have role="button" with the same name; the inner <button> is the only one that is disabled.
        const buttons = screen.getAllByRole("button", { name: /Send to Approval/i, hidden: true });
        const disabledBtn = buttons.find((b) => b.tagName === "BUTTON");
        expect(disabledBtn).toBeDisabled();
    });

    it("shows alert when BLI is in review", () => {
        requestPreAwardApprovalHookMock.mockReturnValue({
            ...baseHookResult(),
            hasBLIInReview: true
        });

        render(<RequestPreAwardApproval />);

        expect(screen.getByText("Changes In Review")).toBeInTheDocument();
        expect(
            screen.getByText(/After they are approved, you can continue your request for Pre-Award Approval/)
        ).toBeInTheDocument();
    });

    it("enables submit button when no blocking conditions", () => {
        requestPreAwardApprovalHookMock.mockReturnValue({
            ...baseHookResult(),
            hasApprovalBeenRequested: false,
            hasBLIInReview: false,
            isSubmitting: false,
            arePrerequisiteStepsDone: true
        });

        render(<RequestPreAwardApproval />);

        const submitButton = screen.getByRole("button", { name: "Send to Approval" });
        expect(submitButton).not.toBeDisabled();
    });

    it("disables submit button when step 4 is not completed", () => {
        requestPreAwardApprovalHookMock.mockReturnValue({
            ...baseHookResult(),
            arePrerequisiteStepsDone: false
        });

        render(<RequestPreAwardApproval />);

        const submitButton = screen.getByRole("button", { name: "Send to Approval" });
        expect(submitButton).toBeDisabled();
    });

    it("shows alert when step 4 is not completed", () => {
        requestPreAwardApprovalHookMock.mockReturnValue({
            ...baseHookResult(),
            arePrerequisiteStepsDone: false
        });

        render(<RequestPreAwardApproval />);

        expect(screen.getByText("Step 4 Not Completed")).toBeInTheDocument();
        expect(
            screen.getByText(/You must complete Step 4 \(Evaluation\) in the Procurement Tracker/)
        ).toBeInTheDocument();
    });

    it("asks a contract mod to finish its earlier steps, since it has no Evaluation step", () => {
        requestPreAwardApprovalHookMock.mockReturnValue({
            ...baseHookResult(),
            arePrerequisiteStepsDone: false,
            isContractMod: true
        });

        render(<RequestPreAwardApproval />);

        expect(screen.getByRole("heading", { name: "Earlier Steps Not Completed" })).toBeInTheDocument();
        expect(screen.getByText(/You must complete the earlier steps in the Procurement Tracker/)).toBeInTheDocument();
        expect(screen.queryByText(/Step 4/)).not.toBeInTheDocument();
        expect(screen.getByRole("button", { name: "Send to Approval" })).toHaveAttribute(
            "title",
            "The earlier Procurement Tracker steps must be completed before requesting pre-execution approval"
        );
    });

    it("enables submit button when approval is declined", () => {
        requestPreAwardApprovalHookMock.mockReturnValue({
            ...baseHookResult(),
            hasApprovalBeenRequested: false, // Should be false when declined
            hasBLIInReview: false,
            isSubmitting: false,
            arePrerequisiteStepsDone: true
        });

        render(<RequestPreAwardApproval />);

        const submitButton = screen.getByRole("button", { name: "Send to Approval" });
        expect(submitButton).not.toBeDisabled();
    });

    it("disables submit button when approval is approved", () => {
        requestPreAwardApprovalHookMock.mockReturnValue({
            ...baseHookResult(),
            hasApprovalBeenRequested: true
        });

        render(<RequestPreAwardApproval />);

        const submitButton = screen.getByRole("button", { name: "Send to Approval" });
        expect(submitButton).toBeDisabled();
    });

    describe("validation error banner", () => {
        it("shows the error banner when there are page errors and step 4 is complete", () => {
            requestPreAwardApprovalHookMock.mockReturnValue({
                ...baseHookResult(),
                isAlertActive: true,
                pageErrors: { name: ["Agreement name is required"] },
                arePrerequisiteStepsDone: true
            });

            render(<RequestPreAwardApproval />);

            expect(screen.getByText("Please resolve the errors outlined below")).toBeInTheDocument();
            expect(screen.getByRole("list")).toBeInTheDocument();
        });

        it("keeps the page header h1 visible while the error banner is shown", () => {
            requestPreAwardApprovalHookMock.mockReturnValue({
                ...baseHookResult(),
                isAlertActive: true,
                pageErrors: { name: ["Agreement name is required"] },
                arePrerequisiteStepsDone: true
            });

            render(<RequestPreAwardApproval />);

            // The h1 landmark must remain for orientation/screen readers even when errors show.
            expect(screen.getByRole("heading", { level: 1, name: "Request Pre-Award Approval" })).toBeInTheDocument();
            expect(screen.getByText("Please resolve the errors outlined below")).toBeInTheDocument();
        });

        it("hides the error banner when step 4 is not completed even if there are errors", () => {
            requestPreAwardApprovalHookMock.mockReturnValue({
                ...baseHookResult(),
                isAlertActive: true,
                pageErrors: { name: ["Agreement name is required"] },
                arePrerequisiteStepsDone: false
            });

            render(<RequestPreAwardApproval />);

            expect(screen.queryByText("Please resolve the errors outlined below")).not.toBeInTheDocument();
        });

        it("hides the error banner when isAlertActive is false", () => {
            requestPreAwardApprovalHookMock.mockReturnValue({
                ...baseHookResult(),
                isAlertActive: false,
                pageErrors: { name: ["Agreement name is required"] },
                arePrerequisiteStepsDone: true
            });

            render(<RequestPreAwardApproval />);

            expect(screen.queryByText("Please resolve the errors outlined below")).not.toBeInTheDocument();
        });

        it("renders each page error as a list item", () => {
            requestPreAwardApprovalHookMock.mockReturnValue({
                ...baseHookResult(),
                isAlertActive: true,
                pageErrors: { name: ["required"], can: ["required"] },
                arePrerequisiteStepsDone: true
            });

            render(<RequestPreAwardApproval />);

            const items = screen.getAllByRole("listitem");
            expect(items).toHaveLength(2);
        });

        it("disables Send to Approval with tooltip wrapper when hasBLIError is true", () => {
            requestPreAwardApprovalHookMock.mockReturnValue({
                ...baseHookResult(),
                hasBLIError: true
            });

            render(<RequestPreAwardApproval />);

            // DisabledButtonWithTooltip renders a focusable div[role=button] wrapping a disabled
            // <button>. Both match "Send to Approval" by accessible name. Target the native button.
            const buttons = screen.getAllByRole("button", { name: "Send to Approval" });
            const submitButton = buttons.find((el) => el.tagName === "BUTTON");
            expect(submitButton).toBeDisabled();
        });

        it("does not show tooltip wrapper when step 4 is incomplete, even if hasBLIError is true", () => {
            // When Step 4 is not complete, the Step 4 warning takes precedence.
            // The button should be a plain disabled button (not tooltip-wrapped).
            requestPreAwardApprovalHookMock.mockReturnValue({
                ...baseHookResult(),
                arePrerequisiteStepsDone: false,
                hasBLIError: true
            });

            render(<RequestPreAwardApproval />);

            const submitButton = screen.getByRole("button", { name: "Send to Approval" });
            // Still disabled, but via the normal disabled prop + title (not Tooltip wrapper)
            expect(submitButton).toBeDisabled();
            expect(submitButton).toHaveAttribute(
                "title",
                "Step 4 (Evaluation) must be completed before requesting pre-award approval"
            );
        });
    });

    describe("Edit button", () => {
        it("renders the Edit button", () => {
            render(<RequestPreAwardApproval />);

            expect(screen.getByRole("button", { name: "Edit" })).toBeInTheDocument();
        });

        it("calls handleEdit on click", async () => {
            const handleEditMock = vi.fn();
            requestPreAwardApprovalHookMock.mockReturnValue({
                ...baseHookResult(),
                handleEdit: handleEditMock
            });

            const user = userEvent.setup();
            render(<RequestPreAwardApproval />);

            await user.click(screen.getByRole("button", { name: "Edit" }));

            expect(handleEditMock).toHaveBeenCalledTimes(1);
        });

        it("disables the Edit button when agreement is not editable", () => {
            requestPreAwardApprovalHookMock.mockReturnValue({
                ...baseHookResult(),
                agreement: { name: "Test Agreement", id: 1, _meta: { isEditable: false } }
            });

            render(<RequestPreAwardApproval />);

            expect(screen.getByRole("button", { name: "Edit" })).toBeDisabled();
        });
    });

    describe("BLI error styling", () => {
        it("passes showBudgetLineErrors={true} when no BLI is in review", () => {
            // Regression guard: if showBudgetLineErrors is accidentally dropped from the
            // BudgetLinesReviewAccordion call site, this test fails — exactly the regression
            // that occurred in the style: prettier format commit.
            render(<RequestPreAwardApproval />);

            const accordion = screen.getByTestId("budget-lines-review-accordion");
            expect(accordion).toHaveAttribute("data-show-budget-line-errors", "true");
        });

        it("passes showBudgetLineErrors={false} when a BLI has a pending change request", () => {
            requestPreAwardApprovalHookMock.mockReturnValue({
                ...baseHookResult(),
                hasBLIInReview: true
            });
            render(<RequestPreAwardApproval />);

            const accordion = screen.getByTestId("budget-lines-review-accordion");
            expect(accordion).toHaveAttribute("data-show-budget-line-errors", "false");
        });
    });

    describe("Edit button with pending change requests", () => {
        it("keeps Edit button enabled when BLIs have pending change requests", () => {
            requestPreAwardApprovalHookMock.mockReturnValue({
                ...baseHookResult(),
                hasBLIInReview: true
            });
            render(<RequestPreAwardApproval />);

            expect(screen.getByRole("button", { name: "Edit" })).not.toBeDisabled();
        });

        it("hides the error banner when a BLI has a pending change request", () => {
            requestPreAwardApprovalHookMock.mockReturnValue({
                ...baseHookResult(),
                hasBLIInReview: true,
                isAlertActive: true,
                pageErrors: { "project-officer": ["Required"] }
            });
            render(<RequestPreAwardApproval />);

            expect(screen.queryByText("Please resolve the errors outlined below")).not.toBeInTheDocument();
        });

        it("shows Services Component in error banner when a BLI is missing an SC", () => {
            requestPreAwardApprovalHookMock.mockReturnValue({
                ...baseHookResult(),
                isAlertActive: true,
                pageErrors: { services_component: ["Services Component is required"] }
            });
            render(<RequestPreAwardApproval />);

            expect(screen.getByText("Please resolve the errors outlined below")).toBeInTheDocument();
            expect(screen.getByText("Services Component")).toBeInTheDocument();
        });
    });

    describe("modification version (OPS-6513)", () => {
        const awardRecord = { is_modification: false, contract_number: "CT-1" };
        const modificationRecord = { is_modification: true, agreement_mod_id: 2, modification_number: null };

        it("keeps the initial award's title, wording and details", () => {
            render(<RequestPreAwardApproval />);

            expect(screen.getByRole("heading", { level: 1, name: "Request Pre-Award Approval" })).toBeInTheDocument();
            expect(screen.getByText(/up to date and upload the Final Consensus Memo/)).toBeInTheDocument();
            const meta = screen.getByTestId("meta-accordion");
            expect(meta).toHaveAttribute("data-award-record", "null");
            expect(meta).toHaveAttribute("data-modification-record", "null");
            expect(screen.getByRole("heading", { name: "Upload Final Consensus Memo (optional)" })).toBeInTheDocument();
            expect(screen.getByTestId("budget-lines-review-accordion")).toHaveAttribute(
                "data-show-clin-column",
                "false"
            );
        });

        it("shows a contract mod's title, wording, Modification details and read-only CLINs", () => {
            requestPreAwardApprovalHookMock.mockReturnValue({
                ...baseHookResult(),
                isContractMod: true,
                awardRecord,
                modificationRecord
            });
            render(<RequestPreAwardApproval />);

            expect(
                screen.getByRole("heading", { level: 1, name: "Request Modification Pre-Execution Approval" })
            ).toBeInTheDocument();
            expect(
                screen.getByText(/Review the agreement details to make sure everything looks up to date\./)
            ).toBeInTheDocument();
            expect(screen.queryByText(/up to date and upload the Final Consensus Memo/)).not.toBeInTheDocument();
            const meta = screen.getByTestId("meta-accordion");
            expect(meta).toHaveTextContent("Please review the agreement details below.");
            expect(meta).toHaveAttribute("data-award-record", JSON.stringify(awardRecord));
            expect(meta).toHaveAttribute("data-modification-record", JSON.stringify(modificationRecord));
            // The mod's design has no Final Consensus Memo upload.
            expect(screen.queryByRole("heading", { name: "Upload Final Consensus Memo (optional)" })).toBeNull();
            const budgetLines = screen.getByTestId("budget-lines-review-accordion");
            expect(budgetLines).toHaveAttribute("data-show-clin-column", "true");
            expect(budgetLines).toHaveAttribute("data-clin-read-only", "true");
        });

        it("shows the mod's In Review alert while its request is pending", () => {
            requestPreAwardApprovalHookMock.mockReturnValue({
                ...baseHookResult(),
                isContractMod: true,
                awardRecord,
                modificationRecord,
                isApprovalPending: true
            });
            render(<RequestPreAwardApproval />);

            expect(screen.getByText("Modification Pre-Execution Approval In Review")).toBeInTheDocument();
            expect(
                screen.getByText(
                    "This agreement modification is In Review for Pre-Execution Approval. Edits or changes cannot be made at this time."
                )
            ).toBeInTheDocument();
        });

        it("names Pre-Execution in the changes-in-review alert (OPS-6712)", () => {
            requestPreAwardApprovalHookMock.mockReturnValue({
                ...baseHookResult(),
                isContractMod: true,
                awardRecord,
                modificationRecord,
                hasBLIInReview: true
            });
            render(<RequestPreAwardApproval />);

            expect(
                screen.getByText(/After they are approved, you can continue your request for Pre-Execution Approval/)
            ).toBeInTheDocument();
        });

        it("names Pre-Execution on Send to Approval once approval was requested (OPS-6712)", () => {
            requestPreAwardApprovalHookMock.mockReturnValue({
                ...baseHookResult(),
                isContractMod: true,
                awardRecord,
                modificationRecord,
                isApprovalPending: true,
                hasApprovalBeenRequested: true
            });
            render(<RequestPreAwardApproval />);

            expect(screen.getByRole("button", { name: "Send to Approval" })).toHaveAttribute(
                "title",
                "Pre-Execution approval has already been requested"
            );
        });
    });
});
