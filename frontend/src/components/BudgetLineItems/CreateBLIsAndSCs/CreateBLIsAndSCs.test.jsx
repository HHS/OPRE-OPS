import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import CreateBLIsAndSCs from "./CreateBLIsAndSCs";
import useCreateBLIsAndSCs from "./CreateBLIsAndSCs.hooks";

vi.mock("./CreateBLIsAndSCs.hooks");

vi.mock("../../../pages/agreements/EditModeTitle", () => ({ default: () => null }));
vi.mock("../../Agreements/AgreementBudgetLinesHeader", () => ({ default: () => null }));
vi.mock("../../Agreements/AgreementDetailsCards/AgreementTotalCard", () => ({ default: () => null }));
vi.mock("../../Agreements/AgreementDetailsCards/BLIsByFYSummaryCard", () => ({ default: () => null }));
vi.mock("../../Projects/ProjectAgreementSummaryCard", () => ({ default: () => null }));
vi.mock("../../GrantNumbers", () => ({ default: () => null }));
vi.mock("../../GrantNumbers/GrantNumberAccordion", () => ({ default: () => null }));
vi.mock("../../ServicesComponents", () => ({ default: () => null }));
vi.mock("../../ServicesComponents/ServicesComponentAccordion", () => ({ default: () => null }));
vi.mock("../../UI/Button/GoBackButton", () => ({ default: () => null }));
vi.mock("../../UI/Form/FormHeader", () => ({ default: () => null }));
vi.mock("../BudgetLinesForm", () => ({ default: () => null }));
vi.mock("../BudgetLinesTable", () => ({ default: () => null }));
vi.mock("../../Agreements/AgreementEditor/AgreementEditorContext.hooks", () => ({
    useEditAgreement: () => ({})
}));

// Real ConfirmationModal/SaveChangesAndExitModal render `id="ops-modal"` / `aria-labelledby`
// unconditionally -- rendering the real components (not stubs) is what actually demonstrates the
// two dialogs no longer collide on those shared DOM ids (OPS-1081).

const baseHookReturn = {
    blocker: { state: "unblocked" },
    handleDeleteBudgetLine: vi.fn(),
    handleDuplicateBudgetLine: vi.fn(),
    handleDeObligateBudgetLine: vi.fn(),
    budgetLineBeingEdited: null,
    isDeObligating: false,
    handleEditBLI: vi.fn(),
    handleResetForm: vi.fn(),
    handleSetBudgetLineForEditingById: vi.fn(),
    handleAddBLI: vi.fn(),
    isEditing: false,
    modalProps: {},
    setModalProps: vi.fn(),
    saveModalProps: {},
    pageErrors: [],
    setEnteredAmount: vi.fn(),
    setEnteredDescription: vi.fn(),
    setSelectedCan: vi.fn(),
    servicesComponentNumber: null,
    setShowModal: vi.fn(),
    showModal: false,
    setShowSaveChangesModal: vi.fn(),
    selectedCan: null,
    enteredAmount: null,
    needByDate: null,
    setNeedByDate: vi.fn(),
    enteredDescription: null,
    servicesComponents: [],
    groupedBudgetLinesByServicesComponent: [],
    groupedBudgetLinesByGrantNumber: [],
    res: { isValid: () => true, getErrors: () => ({}), hasErrors: () => false },
    feesForCards: () => 0,
    subTotalForCards: () => 0,
    totalsForCards: () => 0,
    handleCancel: vi.fn(),
    handleGoBack: vi.fn(),
    handleSave: vi.fn(),
    budgetLinesForCards: [],
    tempBudgetLines: [],
    deletedBudgetLines: [],
    isBudgetLineNotDraft: false,
    budgetFormSuite: {},
    datePickerSuite: {},
    scFormSuite: {},
    nonDraftBudgetLines: [],
    isAgreementNotYetDeveloped: false,
    hasUnsavedChanges: false,
    setHasUnsavedChanges: vi.fn(),
    setServicesComponentNumber: vi.fn(),
    effectiveScStartDate: null,
    effectiveScEndDate: null,
    requiresFinancialApproval: false,
    requiresContractModification: false,
    tracksContractModifications: false,
    locksServicesComponentNumbers: false,
    grantNumberNumber: null,
    setGrantNumberNumber: vi.fn(),
    allowPastObligateByDates: false
};

const renderComponent = (hookOverrides = {}) => {
    useCreateBLIsAndSCs.mockReturnValue({ ...baseHookReturn, ...hookOverrides });
    return render(
        <CreateBLIsAndSCs
            wizardSteps={["Project", "Agreement", "Budget Lines"]}
            currentStep={2}
            budgetLines={[]}
            continueBtnText="Create Agreement"
            isEditMode={false}
            isReviewMode={false}
            setIsEditMode={vi.fn()}
            workflow="none"
            includeDrafts={false}
            setIncludeDrafts={vi.fn()}
        />
    );
};

// [S1] fix (OPS-1081): the in-step ConfirmationModal (Delete/Cancel) and the browser-back
// SaveChangesAndExitModal used to share one `modalProps` state keyed off independent,
// non-exclusive render conditions (`showModal` vs `blocker.state === "blocked"`). Opening one
// while the other was also active clobbered its content/handlers and rendered two dialogs with
// duplicate `ops-modal`/`ops-modal-heading`/`ops-modal-description` ids. They now read from
// separate state (modalProps vs saveModalProps).
describe("CreateBLIsAndSCs modal state", () => {
    it("renders the Delete confirmation and the browser-back save modal independently, with distinct content", () => {
        renderComponent({
            showModal: true,
            modalProps: {
                heading: "Are you sure you want to delete budget line BL 1?",
                actionButtonText: "Delete"
            },
            blocker: { state: "blocked" },
            saveModalProps: {
                heading: "Save changes before leaving?",
                description: "You have unsaved changes. If you leave without saving, these changes will be lost.",
                actionButtonText: "Save Changes"
            }
        });

        expect(screen.getByText("Are you sure you want to delete budget line BL 1?")).toBeInTheDocument();
        expect(screen.getByText("Save changes before leaving?")).toBeInTheDocument();
        expect(screen.getAllByRole("button", { name: "Delete" })).toHaveLength(1);
        expect(screen.getAllByRole("button", { name: "Save Changes" })).toHaveLength(1);
    });

    it("renders only the Cancel confirmation when the save-blocker is not active", () => {
        renderComponent({
            showModal: true,
            modalProps: {
                heading: "Are you sure you want to cancel editing? Your changes will not be saved.",
                actionButtonText: "Cancel Edits"
            },
            blocker: { state: "unblocked" }
        });

        expect(
            screen.getByText("Are you sure you want to cancel editing? Your changes will not be saved.")
        ).toBeInTheDocument();
        expect(screen.queryByText("Save changes before leaving?")).not.toBeInTheDocument();
    });

    it("renders only the browser-back save modal when no in-step confirmation is open", () => {
        renderComponent({
            showModal: false,
            blocker: { state: "blocked" },
            saveModalProps: {
                heading: "Save changes before leaving?",
                description: "You have unsaved changes. If you leave without saving, these changes will be lost.",
                actionButtonText: "Save Changes"
            }
        });

        expect(screen.getByText("Save changes before leaving?")).toBeInTheDocument();
    });
});
