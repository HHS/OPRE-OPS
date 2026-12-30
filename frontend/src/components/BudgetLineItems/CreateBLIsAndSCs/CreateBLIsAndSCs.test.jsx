import { configureStore } from "@reduxjs/toolkit";
import { render as rtlRender, screen, within } from "@testing-library/react";
import { Provider } from "react-redux";
import { describe, expect, it, vi } from "vitest";
import alertReducer, { setAlert } from "../../UI/Alert/alertSlice";
import CreateBLIsAndSCs from "./CreateBLIsAndSCs";
import useCreateBLIsAndSCs from "./CreateBLIsAndSCs.hooks";

vi.mock("./CreateBLIsAndSCs.hooks");

const makeStore = () => configureStore({ reducer: { alert: alertReducer } });

/** @param {import("react").ReactElement} ui */
const render = (ui, store = makeStore()) =>
    rtlRender(ui, { wrapper: ({ children }) => <Provider store={store}>{children}</Provider> });

vi.mock("../../../pages/agreements/EditModeTitle", () => ({ default: () => null }));
vi.mock("../../Agreements/AgreementBudgetLinesHeader", () => ({ default: () => null }));
vi.mock("../../Agreements/AgreementDetailsCards/AgreementTotalCard", () => ({ default: () => null }));
vi.mock("../../Projects/ProjectAgreementSummaryCard", () => ({ default: () => null }));
vi.mock("../../GrantNumbers", () => ({ default: () => null }));
vi.mock("../../GrantNumbers/GrantNumberAccordion", () => ({ default: () => null }));
vi.mock("../../ServicesComponents", () => ({ default: () => null }));
vi.mock("../../ServicesComponents/ServicesComponentAccordion", () => ({ default: () => null }));
vi.mock("../../UI/Button/GoBackButton", () => ({ default: () => null }));
vi.mock("../../UI/Form/FormHeader", () => ({ default: () => null }));
vi.mock("../BudgetLinesForm", () => ({
    /** @param {{ addButtonRef?: import("react").Ref<HTMLButtonElement> }} props */
    default: ({ addButtonRef }) => (
        <button
            type="button"
            ref={addButtonRef}
        >
            Add Budget Line
        </button>
    )
}));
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

const renderComponent = (hookOverrides = {}, propOverrides = {}, store = makeStore()) => {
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
            {...propOverrides}
        />,
        store
    );
};

// [S1] fix (OPS-1081): the in-step ConfirmationModal (Delete/Cancel) and the browser-back
// SaveChangesAndExitModal used to share one `modalProps` state keyed off independent,
// non-exclusive render conditions (`showModal` vs `blocker.state === "blocked"`). Opening one
// while the other was also active clobbered its content/handlers and rendered two dialogs with
// duplicate `ops-modal`/`ops-modal-heading`/`ops-modal-description` ids. They now read from
// separate state (modalProps vs saveModalProps) -- and, per the review-round-4 fix below, their
// render conditions are mutually exclusive too, so the two components are never both in the DOM
// at once (not even for one commit): if they were, `ConfirmationModal`'s unmount-restore-focus
// cleanup would run a render after `SaveChangesAndExitModal` already captured and moved focus,
// stealing it back out to whatever was focused before `ConfirmationModal` ever opened.
describe("CreateBLIsAndSCs modal state", () => {
    it("hides the in-step confirmation once the browser-back save modal takes over, instead of layering on top of it", () => {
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

        expect(screen.queryByText("Are you sure you want to delete budget line BL 1?")).not.toBeInTheDocument();
        expect(screen.getByText("Save changes before leaving?")).toBeInTheDocument();
        expect(screen.queryByRole("button", { name: "Delete" })).not.toBeInTheDocument();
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

describe("CreateBLIsAndSCs Budget Lines by Fiscal Year card", () => {
    // FY 2025: $1,000 with no locked fee (gets the shop's 5%) + $1,000 with a locked 2% fee.
    const budgetLines = [
        { id: 1, amount: 1000, date_needed: "2025-01-15", procurement_shop_fee: null },
        { id: 2, amount: 1000, date_needed: "2025-02-15", procurement_shop_fee: { fee: 2 } }
    ];

    it.each([
        ["agreement details edit page", "none"],
        ["agreement wizard / review edit", "agreement"]
    ])("applies the procurement shop fee to lines without a locked fee on the %s", (_label, workflow) => {
        renderComponent(
            { tempBudgetLines: budgetLines, budgetLinesForCards: budgetLines },
            {
                budgetLines,
                selectedProcurementShop: { id: 1, abbr: "GCS", fee_percentage: 5 },
                isEditMode: true,
                includeDrafts: true,
                workflow
            }
        );

        const card = screen.getByTestId("blis-by-fy-card");
        // $1,000 + 5% ($50) + $1,000 + locked 2% ($20) = $2,070
        expect(within(card).getByText("FY 2025")).toBeInTheDocument();
        expect(within(card).getByText("$2,070.00")).toBeInTheDocument();
    });
});

describe("CreateBLIsAndSCs Add Budget Line button", () => {
    it("hands the button to the hook's addButtonRef, so the hook can move focus there after a delete", () => {
        const addButtonRef = { current: null };
        useCreateBLIsAndSCs.mockReturnValue({ ...baseHookReturn, addButtonRef });
        render(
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
                canUserEditBudgetLines={true}
            />
        );

        expect(addButtonRef.current).toBe(screen.getByRole("button", { name: "Add Budget Line" }));
    });
});

describe("CreateBLIsAndSCs closing", () => {
    it("clears an open toast when the editor closes, as after Cancel", () => {
        const store = makeStore();
        const { unmount } = renderComponent({}, {}, store);
        store.dispatch(setAlert({ type: "success", message: "Budget line 1 updated.", isToastMessage: true }));

        unmount();

        expect(store.getState().alert.isActive).toBe(false);
    });
});
