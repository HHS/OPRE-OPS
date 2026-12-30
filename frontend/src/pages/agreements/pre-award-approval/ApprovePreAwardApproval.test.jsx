import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { Provider } from "react-redux";
import { ApprovePreAwardApproval } from "./ApprovePreAwardApproval";
import store from "../../../store";

// Mock the hooks
vi.mock("./ApprovePreAwardApproval.hooks", () => ({
    default: vi.fn()
}));

// Mock child components
vi.mock("../../../App", () => ({
    default: (/** @type {{ children: React.ReactNode }} */ { children }) => <div data-testid="app">{children}</div>
}));

vi.mock("../../../components/UI/PageHeader", () => ({
    default: (/** @type {{ title: string; subTitle?: string }} */ { title, subTitle }) => (
        <div data-testid="page-header">
            <h1>{title}</h1>
            {subTitle && <p>{subTitle}</p>}
        </div>
    )
}));

vi.mock("../../../components/Agreements/AgreementMetaAccordion", () => ({
    default: () => <div data-testid="agreement-meta-accordion">Agreement Details</div>
}));

vi.mock("../../../components/Agreements/AgreementBLIAccordion", () => ({
    default: (/** @type {{ children: React.ReactNode }} */ { children }) => (
        <div data-testid="agreement-bli-accordion">{children}</div>
    )
}));

vi.mock("./BudgetLinesReviewAccordion", () => ({
    BudgetLinesReviewAccordion: (
        /** @type {{ showCLINColumn?: boolean; clinReadOnly?: boolean }} */ { showCLINColumn, clinReadOnly }
    ) => (
        <div
            data-testid="budget-lines-review-accordion"
            data-show-clin-column={String(showCLINColumn ?? false)}
            data-clin-read-only={String(clinReadOnly ?? false)}
        >
            Budget Lines
        </div>
    )
}));

vi.mock("../../../components/Agreements/AgreementCANReviewAccordion", () => ({
    default: () => <div data-testid="agreement-can-review-accordion">CAN Review</div>
}));

vi.mock("../../../components/BudgetLineItems/ReviewExecutingTotalAccordion/ReviewExecutingTotalAccordion", () => ({
    default: () => <div data-testid="review-executing-total-accordion">Review Executing Total</div>
}));

vi.mock("../../../components/UI/Accordion", () => ({
    default: (/** @type {{ heading: string; children: React.ReactNode }} */ { heading, children }) => (
        <div data-testid={`accordion-${heading.toLowerCase().replace(/\s+/g, "-")}`}>
            <h2>{heading}</h2>
            {children}
        </div>
    )
}));

vi.mock("../../../components/UI/Form/TextArea", () => ({
    default: (
        /** @type {{ onChange: (name: string, value: string) => void; isDisabled?: boolean; maxLength?: number }} */ {
            onChange,
            isDisabled,
            maxLength
        }
    ) => (
        <textarea
            data-testid="reviewer-notes-textarea"
            onChange={(e) => onChange("reviewer-notes", e.target.value)}
            disabled={isDisabled}
            maxLength={maxLength}
        />
    )
}));

vi.mock("../../../components/UI/Alert/SimpleAlert", () => ({
    default: (
        /** @type {{ type: string; heading?: string; message?: string; children?: React.ReactNode }} */ {
            type,
            heading,
            message,
            children
        }
    ) => (
        <div data-testid={`alert-${type}`}>
            <h3>{heading}</h3>
            <p>{children || message}</p>
        </div>
    )
}));

vi.mock("../../../components/UI/Modals/ConfirmationModal", () => ({
    default: (
        /** @type {{ heading: string; actionButtonText: string; handleConfirm: () => void }} */ {
            heading,
            actionButtonText,
            handleConfirm
        }
    ) => (
        <div data-testid="confirmation-modal">
            <h3>{heading}</h3>
            <button onClick={handleConfirm}>{actionButtonText}</button>
        </div>
    )
}));

vi.mock("../../../components/UI/Modals/SaveChangesAndExitModal", () => ({
    SaveChangesAndExitModal: (/** @type {{ heading: string }} */ { heading }) => (
        <div data-testid="save-changes-modal">
            <h3>{heading}</h3>
        </div>
    )
}));

import useApprovePreAwardApproval from "./ApprovePreAwardApproval.hooks";

const mockHookData = {
    agreement: { id: 1, name: "Test Agreement", display_name: "Agreement 001" },
    isLoading: false,
    allBudgetLines: [],
    executingTotal: 0,
    reviewerNotes: "",
    setReviewerNotes: vi.fn(),
    understandsApproval: false,
    setUnderstandsApproval: vi.fn(),
    requestorNotes: "Please review and approve",
    handleApprove: vi.fn(),
    handleDecline: vi.fn(),
    handleCancel: vi.fn(),
    projectOfficerName: "John Doe",
    alternateProjectOfficerName: "Jane Smith",
    servicesComponents: [],
    groupedBudgetLinesByServicesComponent: [],
    preAwardMemoDocuments: /** @type {Array<{ id: number; document_name: string; document_size: string }>} */ ([]),
    showModal: false,
    setShowModal: vi.fn(),
    modalProps: {},
    isSubmitting: false,
    submitError: "",
    hasPermission: true,
    approvalAlreadyProcessed: false,
    preAwardRequestorName: "",
    preAwardApprovalRequestedDate: "",
    showBlockerModal: false,
    setShowBlockerModal: vi.fn(),
    blockerModalProps: {}
};

describe("ApprovePreAwardApproval", () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    const renderComponent = (hookData = mockHookData) => {
        // @ts-expect-error - Mock function
        useApprovePreAwardApproval.mockReturnValue(hookData);

        return render(
            <Provider store={store}>
                <MemoryRouter initialEntries={["/agreements/1/review-pre-award"]}>
                    <Routes>
                        <Route
                            path="/agreements/:id/review-pre-award"
                            element={<ApprovePreAwardApproval />}
                        />
                    </Routes>
                </MemoryRouter>
            </Provider>
        );
    };

    it("should render loading state", () => {
        renderComponent({ ...mockHookData, isLoading: true });
        const loadingElement = screen.getByText("Loading...");
        expect(loadingElement).toBeInTheDocument();
        expect(loadingElement.tagName).toBe("P");
    });

    it("should render page with agreement details", () => {
        renderComponent();

        expect(screen.getByTestId("page-header")).toBeInTheDocument();
        expect(screen.getByText("Approval for Pre-Award")).toBeInTheDocument();
        // The subTitle is nickname-preferred per issue #6144 F6b — the fixture's display_name
        // ("Agreement 001") renders here, not the raw name ("Test Agreement").
        expect(screen.getByText("Agreement 001")).toBeInTheDocument();
        expect(screen.getByTestId("agreement-meta-accordion")).toBeInTheDocument();
        expect(screen.getByTestId("budget-lines-review-accordion")).toBeInTheDocument();
        expect(screen.getByTestId("agreement-can-review-accordion")).toBeInTheDocument();
    });

    it("shows a contract mod's CLINs, read-only", () => {
        renderComponent({ ...mockHookData, isContractMod: true });

        const budgetLines = screen.getByTestId("budget-lines-review-accordion");
        expect(budgetLines).toHaveAttribute("data-show-clin-column", "true");
        expect(budgetLines).toHaveAttribute("data-clin-read-only", "true");
    });

    it("leaves the Final Consensus Memo out for a contract mod", () => {
        renderComponent({ ...mockHookData, isContractMod: true });

        expect(screen.queryByTestId("accordion-review-final-consensus-memo")).not.toBeInTheDocument();
        expect(screen.queryByText(/Final Consensus Memo/)).not.toBeInTheDocument();
        expect(screen.getByText(/Once you approve, the Budget Team will add the Requisition #/)).toBeInTheDocument();
        expect(
            screen.getByLabelText(
                "I understand that approving for Pre-Award means the Requisition will be submitted by the Budget Team."
            )
        ).toBeInTheDocument();
    });

    it("keeps the Final Consensus Memo for the initial award", () => {
        renderComponent();

        expect(screen.getByTestId("accordion-review-final-consensus-memo")).toBeInTheDocument();
        expect(screen.getByLabelText(/the COR will upload the Final Consensus Memo/)).toBeInTheDocument();
    });

    it("hides the CLIN column for the initial award", () => {
        renderComponent();

        expect(screen.getByTestId("budget-lines-review-accordion")).toHaveAttribute("data-show-clin-column", "false");
    });

    it("should display instructional text with HCAS reference", () => {
        renderComponent();

        const instructionalText = screen.getByText((content, element) => {
            return (
                element?.tagName.toLowerCase() === "p" &&
                content.includes("Review the agreement details and Final Consensus Memo") &&
                content.includes("upload the Final Consensus Memo to the HHS Consolidated Acquisition Solution (HCAS)")
            );
        });
        expect(instructionalText).toBeInTheDocument();
    });

    it("should show permission denied for unauthorized users", () => {
        renderComponent({ ...mockHookData, hasPermission: false });

        expect(screen.getByTestId("alert-error")).toBeInTheDocument();
        expect(screen.getByText("Access Denied")).toBeInTheDocument();
        expect(
            screen.getByText("You do not have permission to review this pre-award approval request.")
        ).toBeInTheDocument();
    });

    it("should show already processed alert when approval status is set", () => {
        renderComponent({ ...mockHookData, approvalAlreadyProcessed: true });

        expect(screen.getByTestId("alert-info")).toBeInTheDocument();
        expect(screen.getByText("Already Processed")).toBeInTheDocument();
        expect(screen.getByText("This pre-award approval request has already been processed.")).toBeInTheDocument();
    });

    it("should display submitter notes in read-only section", () => {
        renderComponent();

        expect(screen.getByText("Submitter's Notes")).toBeInTheDocument();
        expect(screen.getByText("Please review and approve")).toBeInTheDocument();
    });

    it("should allow reviewer to enter notes", async () => {
        const user = userEvent.setup();
        const setReviewerNotes = vi.fn();
        renderComponent({ ...mockHookData, setReviewerNotes });

        const textarea = screen.getByTestId("reviewer-notes-textarea");
        await user.type(textarea, "Looks good");

        expect(setReviewerNotes).toHaveBeenLastCalledWith("Looks good");
    });

    it("should disable reviewer notes input when already processed", () => {
        renderComponent({ ...mockHookData, approvalAlreadyProcessed: true });

        const textarea = screen.getByTestId("reviewer-notes-textarea");
        expect(textarea).toBeDisabled();
    });

    it("should render action buttons", () => {
        renderComponent();

        expect(screen.getByRole("button", { name: "Cancel" })).toBeInTheDocument();
        expect(screen.getByRole("button", { name: "Decline" })).toBeInTheDocument();
        expect(screen.getByRole("button", { name: "Approve Pre-Award" })).toBeInTheDocument();
    });

    it("should call handleApprove when Approve button is clicked", async () => {
        const user = userEvent.setup();
        const handleApprove = vi.fn();
        // understandsApproval must be true for the Approve button to be enabled
        renderComponent({ ...mockHookData, handleApprove, understandsApproval: true });

        const approveButton = screen.getByRole("button", { name: "Approve Pre-Award" });
        await user.click(approveButton);

        expect(handleApprove).toHaveBeenCalledTimes(1);
    });

    it("should call handleDecline when Decline button is clicked", async () => {
        const user = userEvent.setup();
        const handleDecline = vi.fn();
        renderComponent({ ...mockHookData, handleDecline });

        const declineButton = screen.getByRole("button", { name: "Decline" });
        await user.click(declineButton);

        expect(handleDecline).toHaveBeenCalledTimes(1);
    });

    it("should call handleCancel when Cancel button is clicked", async () => {
        const user = userEvent.setup();
        const handleCancel = vi.fn();
        renderComponent({ ...mockHookData, handleCancel });

        const cancelButton = screen.getByRole("button", { name: "Cancel" });
        await user.click(cancelButton);

        expect(handleCancel).toHaveBeenCalledTimes(1);
    });

    it("should disable action buttons while submitting", () => {
        renderComponent({ ...mockHookData, isSubmitting: true });

        expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();

        // Both Decline and Approve buttons show "Processing..." when submitting
        const processingButtons = screen.getAllByRole("button", { name: "Processing..." });
        expect(processingButtons).toHaveLength(2);
        processingButtons.forEach((button) => {
            expect(button).toBeDisabled();
        });
    });

    it("should disable approve and decline buttons when already processed", () => {
        renderComponent({ ...mockHookData, approvalAlreadyProcessed: true });

        expect(screen.getByRole("button", { name: "Decline" })).toBeDisabled();
        expect(screen.getByRole("button", { name: "Approve Pre-Award" })).toBeDisabled();
        expect(screen.getByRole("button", { name: "Cancel" })).not.toBeDisabled();
    });

    it("should show confirmation modal when showModal is true", () => {
        renderComponent({
            ...mockHookData,
            showModal: true,
            modalProps: {
                heading: "Are you sure?",
                actionButtonText: "Approve",
                handleConfirm: vi.fn()
            }
        });

        expect(screen.getByTestId("confirmation-modal")).toBeInTheDocument();
        expect(screen.getByText("Are you sure?")).toBeInTheDocument();
    });

    it("should show error alert when submitError is present", () => {
        renderComponent({ ...mockHookData, submitError: "Failed to submit" });

        expect(screen.getByTestId("alert-error")).toBeInTheDocument();
        expect(screen.getByText("Action Failed")).toBeInTheDocument();
        expect(screen.getByText("Failed to submit")).toBeInTheDocument();
    });

    it("should display pre-award memo documents when present", () => {
        const documents = [
            { id: 1, document_name: "Final Memo.pdf", document_size: "2.5" },
            { id: 2, document_name: "Consensus.docx", document_size: "1.2" }
        ];

        renderComponent({ ...mockHookData, preAwardMemoDocuments: documents });

        expect(screen.getByTestId("accordion-review-final-consensus-memo")).toBeInTheDocument();
        expect(screen.getByText("Final Memo.pdf")).toBeInTheDocument();
        expect(screen.getByText(/2\.5 MB/)).toBeInTheDocument();
        expect(screen.getByText("Consensus.docx")).toBeInTheDocument();
        expect(screen.getByText(/1\.2 MB/)).toBeInTheDocument();
    });

    it("should display memo section even when no documents present", () => {
        renderComponent({ ...mockHookData, preAwardMemoDocuments: [] });

        expect(screen.getByTestId("accordion-review-final-consensus-memo")).toBeInTheDocument();
        expect(
            screen.getByText(/Upload Documents is coming soon! For now, please review within the OPRE preferred tool/)
        ).toBeInTheDocument();
        // FileUploadButton with download variant - aria-label is buttonText plus the label
        expect(screen.getByRole("button", { name: "Download File: Final Consensus Memo" })).toBeDisabled();
    });

    it("should not display submitter notes section when notes are empty", () => {
        renderComponent({ ...mockHookData, requestorNotes: "" });

        expect(screen.queryByText("Submitter's Notes")).not.toBeInTheDocument();
    });

    it("should render approval confirmation checkbox with updated HCAS text", () => {
        renderComponent();

        const checkbox = screen.getByRole("checkbox", {
            name: /I understand that approving for Pre-Award means the Requisition will be submitted by the Budget Team/i
        });
        expect(checkbox).toBeInTheDocument();
        expect(checkbox).not.toBeChecked();

        // Verify the checkbox label contains the full HCAS reference text
        const checkboxLabel = screen.getByText((content, element) => {
            return (
                element?.tagName.toLowerCase() === "label" &&
                content.includes("Requisition will be submitted by the Budget Team") &&
                content.includes("upload the Final Consensus Memo to the HHS Consolidated Acquisition Solution (HCAS)")
            );
        });
        expect(checkboxLabel).toBeInTheDocument();
    });

    it("should disable approve button when checkbox is not checked", () => {
        renderComponent();

        const approveButton = screen.getByRole("button", { name: "Approve Pre-Award" });
        expect(approveButton).toBeDisabled();
    });

    it("should enable approve button when understandsApproval is true", () => {
        renderComponent({ ...mockHookData, understandsApproval: true });

        const approveButton = screen.getByRole("button", { name: "Approve Pre-Award" });
        expect(approveButton).not.toBeDisabled();
    });

    it("should disable checkbox when approval already processed", () => {
        renderComponent({ ...mockHookData, approvalAlreadyProcessed: true });

        const checkbox = screen.getByRole("checkbox", {
            name: /I understand that approving for Pre-Award means the Requisition will be submitted by the Budget Team/i
        });
        expect(checkbox).toBeDisabled();
    });

    it("should show navigate-away modal with correct heading when showBlockerModal is true", () => {
        renderComponent({
            ...mockHookData,
            showBlockerModal: true,
            blockerModalProps: {
                heading: "Save changes before leaving?",
                description:
                    "You have unsaved changes in this approval review. If you leave without completing this review, these changes will be lost.",
                actionButtonText: "Go back",
                secondaryButtonText: "Leave without saving",
                handleConfirm: vi.fn(),
                handleSecondary: vi.fn(),
                closeModal: vi.fn()
            }
        });

        expect(screen.getByTestId("save-changes-modal")).toBeInTheDocument();
        expect(screen.getByText("Save changes before leaving?")).toBeInTheDocument();
    });
});
