import { useEffect, useRef } from "react";
import EditModeTitle from "../../../pages/agreements/EditModeTitle";
import AgreementBudgetLinesHeader from "../../Agreements/AgreementBudgetLinesHeader";
import AgreementTotalCard from "../../Agreements/AgreementDetailsCards/AgreementTotalCard";
import BLIsByFYSummaryCard from "../../Agreements/AgreementDetailsCards/BLIsByFYSummaryCard";
import ProjectAgreementSummaryCard from "../../Projects/ProjectAgreementSummaryCard";
import GrantNumbers from "../../GrantNumbers";
import GrantNumberAccordion from "../../GrantNumbers/GrantNumberAccordion";
import ServicesComponents from "../../ServicesComponents";
import { AGREEMENT_TYPES } from "../../ServicesComponents/ServicesComponents.constants";
import ServicesComponentAccordion from "../../ServicesComponents/ServicesComponentAccordion";
import GoBackButton from "../../UI/Button/GoBackButton";
import FormHeader from "../../UI/Form/FormHeader";
import ConfirmationModal from "../../UI/Modals/ConfirmationModal";
import SaveChangesAndExitModal from "../../UI/Modals/SaveChangesAndExitModal";
import useClearToastOnUnmount from "../../UI/Alert/useClearToastOnUnmount";
import StepIndicator from "../../UI/StepIndicator/StepIndicator";
import BudgetLinesForm from "../BudgetLinesForm";
import BudgetLinesTable from "../BudgetLinesTable";
import useCreateBLIsAndSCs from "./CreateBLIsAndSCs.hooks";
import { buildEditBundleSlice } from "./CreateBLIsAndSCs.helpers";
import { findDescription, findIfOptional } from "../../../helpers/servicesComponent.helpers";
import {
    findGrantDescription,
    findGrantPeriodEnd,
    findGrantPeriodStart,
    getAmountBeforeDeObligation
} from "../../../helpers/budgetLines.helpers";
import { CONTRACT_MODIFICATION_NOTICE_HEADING } from "../../../helpers/agreement.helpers";
import {
    useEditAgreement,
    useEditAgreementDispatch
} from "../../Agreements/AgreementEditor/AgreementEditorContext.hooks";

// OPS-1081: a stable reference for the setIsEditMode default. An inline `() => {}` default
// parameter is re-created on every render whenever the prop isn't passed (e.g. the create
// wizard never passes it) — that unstable reference was feeding into
// useCreateBLIsAndSCsSaveBlocker's effect deps and causing an infinite render loop.
const NOOP = () => {};

/**
 * Renders the Create Budget Lines and Services Components with React context.
 * @component
 * @param {Object} props - The component props.
 * @param {Function} [props.goToNext] - A function to navigate to the next step in the flow. - optional
 * @param {Function} [props.goBack] - A function to navigate to the previous step in the flow. - optional
 * @param {string[]} props.wizardSteps - An array of objects representing the steps in the flow.
 * @param {number} props.currentStep - The index of the current step in the flow.
 * @param {import("../../../types/ProjectTypes").Project} [props.selectedResearchProject] - The selected research project.
 * @param {import("../../../types/AgreementTypes").Agreement} [props.selectedAgreement] - The selected agreement.
 * @param {import("../../../types/AgreementTypes").ProcurementShop} [props.selectedProcurementShop] - The selected procurement shop.
 * @param {import("../../../types/BudgetLineTypes").BudgetLine[]} props.budgetLines - The selected Agreements budget lines.
 * @param {string} props.continueBtnText - The text to display on the "Continue" button.
 * @param {boolean} props.isEditMode - Whether the form is in edit mode.
 * @param {boolean} [props.isAgreementAwarded] - Whether the agreement is awarded (drives the contract-only CLIN column). - optional
 * @param {boolean} [props.canUserEditBudgetLines] - Whether the user can edit budget lines.
 * @param {Function} props.setIsEditMode - A function to set the edit mode state.
 * @param {boolean} props.isReviewMode - Whether the form is in review mode.
 * @param {Function} [props.continueOverRide] - A function to override the default "Continue" button behavior. - optional
 * @param {"agreement" | "none"} props.workflow - The workflow type.
 * @param {boolean} props.includeDrafts - Whether to include drafts budget lines.
 * @param {Function} props.setIncludeDrafts - A function to set the include drafts state.
 * @param {boolean} [props.hideFooterButtons] - Whether to hide the bottom action row (Cancel / Continue / Save Changes). - optional
 * @param {boolean} [props.hideWizardChrome] - Whether to suppress the step indicator, edit-mode title, and project summary card in the agreement workflow. - optional
 * @param {number} [props.saveTrigger] - Increment from a parent to request a batch save. The component runs `handleSave(false, true)` and reports back via `onSaved`. - optional
 * @param {function} [props.onSaved] - Called with `{ ok, error? }` after a `saveTrigger`-driven save attempt completes. - optional
 * @param {function} [props.onValidityChange] - Called with `true` when the budget-lines form is valid (no vest errors and the user is allowed to edit), `false` otherwise. Only meaningful in review mode. - optional
 * @param {React.MutableRefObject<{getSlice: () => object, getDeObligations: () => object[], confirmBudgetLineItemsCreated: (result: object) => void}|null>} [props.bundleSliceRef] - When provided, the component populates `ref.current = { getSlice, getDeObligations, resetUnsavedChanges, confirmBudgetLineItemsCreated }`. `getSlice()` returns `{ services_components: { create, update, delete }, budget_line_items: { create, update, delete } }` reflecting the user's current edits, suitable for the agreement edit-bundle endpoint. `getDeObligations()` returns the pending `{ id, requestedAmount, lineDescription }` items for the separate de-obligation bundle endpoint (OPS-6488 lines are never part of `getSlice()`'s output, so the caller must send these too or a staged de-obligation is silently dropped). `confirmBudgetLineItemsCreated(result)` must be called with the edit-bundle response once the call that sent the last `getSlice()` result has actually succeeded, so the lines it just created are patched locally with their real id/`created_on` -- otherwise a retried save (e.g. after the separate de-obligation bundle rejects) either resends and duplicates them, or silently drops any further edit made to them (OPS-6552 follow-up, S0/S1). Used by the review-flow edit page so it can fire one atomic mutation instead of fanning out per-resource calls. - optional
 * @param {function(boolean): void} [props.onFinancialChangeStateChange] - Called with `true` when the current edits contain financial-snapshot changes to PLANNED/IN_EXECUTION BLIs that require Division Director approval, `false` otherwise. Non-superusers only — super users always receive `false`. Used by the review-flow edit page to gate the save behind a confirmation modal. - optional
 * @param {function(boolean): void} [props.onContractModificationStateChange] - Called with `true` when the agreement is Awarded and the current edits will require a contract modification once approved (OPS-3072), `false` otherwise: an amount/CAN/date edit or a delete of a non-Draft BL, or adding a services component that has non-Draft BLs (OPS-6440). Used by the hosting page to swap the pre-save confirmation modal's copy. - optional
 * @param {function(boolean): void} [props.onHasUnsavedChangesChange] - Called whenever the internal `hasUnsavedChanges` flag changes. Used by the review-flow edit page to track page-level dirty state for the nav-away modal. - optional
 * @returns {JSX.Element} - The rendered component.
 */
export const CreateBLIsAndSCs = ({
    goToNext,
    goBack,
    wizardSteps,
    currentStep,
    selectedResearchProject = {},
    selectedAgreement = {},
    selectedProcurementShop = {},
    budgetLines = [],
    continueBtnText,
    continueOverRide,
    isEditMode,
    isAgreementAwarded = false,
    canUserEditBudgetLines = false,
    setIsEditMode = NOOP,
    isReviewMode,
    workflow,
    includeDrafts,
    setIncludeDrafts,
    hideFooterButtons = false,
    hideWizardChrome = false,
    saveTrigger,
    onSaved,
    onValidityChange,
    bundleSliceRef,
    onFinancialChangeStateChange,
    onContractModificationStateChange,
    onHasUnsavedChangesChange
}) => {
    // Cancel closes this editor without changing the page address, so its toasts would outlive the edits.
    useClearToastOnUnmount();
    const {
        blocker,
        handleDeleteBudgetLine,
        handleDuplicateBudgetLine,
        handleDeObligateBudgetLine,
        budgetLineBeingEdited,
        addButtonRef,
        isDeObligating,
        handleEditBLI,
        handleResetForm,
        handleSetBudgetLineForEditingById,
        handleAddBLI,
        isEditing,
        modalProps,
        setModalProps,
        saveModalProps,
        pageErrors,
        setEnteredAmount,
        setEnteredDescription,
        setSelectedCan,
        servicesComponentNumber,
        setShowModal,
        showModal,
        setShowSaveChangesModal,
        selectedCan,
        enteredAmount,
        needByDate,
        setNeedByDate,
        enteredDescription,
        servicesComponents,
        groupedBudgetLinesByServicesComponent,
        groupedBudgetLinesByGrantNumber,
        res,
        feesForCards,
        subTotalForCards,
        totalsForCards,
        handleCancel,
        handleGoBack,
        handleSave,
        budgetLinesForCards,
        tempBudgetLines,
        deletedBudgetLines,
        isBudgetLineNotDraft,
        budgetFormSuite,
        datePickerSuite,
        scFormSuite,
        nonDraftBudgetLines,
        isAgreementNotYetDeveloped,
        hasUnsavedChanges,
        setHasUnsavedChanges,
        setServicesComponentNumber,
        effectiveScStartDate,
        effectiveScEndDate,
        requiresFinancialApproval,
        requiresContractModification,
        tracksContractModifications,
        canDeObligateBudgetLines,
        isSuperUser,
        locksServicesComponentNumbers,
        grantNumberNumber,
        setGrantNumberNumber,
        allowPastObligateByDates
    } = useCreateBLIsAndSCs(
        isEditMode,
        isReviewMode,
        budgetLines,
        goToNext,
        goBack,
        continueOverRide,
        selectedAgreement,
        selectedProcurementShop,
        setIsEditMode,
        workflow,
        includeDrafts,
        canUserEditBudgetLines,
        continueBtnText,
        currentStep
    );

    const isAgreementWorkflowOrCanEditBudgetLines = workflow === "agreement" || canUserEditBudgetLines;
    const isGrant = selectedAgreement.agreement_type === AGREEMENT_TYPES.GRANT;
    const isContract = selectedAgreement.agreement_type === AGREEMENT_TYPES.CONTRACT;
    // CLIN column is contract-only and only meaningful once the agreement is awarded.
    const showClinColumn = isContract && isAgreementAwarded;

    const handleSaveRef = useRef(handleSave);
    const onSavedRef = useRef(onSaved);
    useEffect(() => {
        handleSaveRef.current = handleSave;
        onSavedRef.current = onSaved;
    });

    useEffect(() => {
        if (!saveTrigger) return;
        let cancelled = false;
        (async () => {
            try {
                await handleSaveRef.current?.(false, true, true);
                if (!cancelled) onSavedRef.current?.({ ok: true });
            } catch (error) {
                if (!cancelled) onSavedRef.current?.({ ok: false, error });
            }
        })();
        return () => {
            cancelled = true;
        };
    }, [saveTrigger]);

    const isBLIsValid = res.isValid() && isAgreementWorkflowOrCanEditBudgetLines;
    useEffect(() => {
        if (onValidityChange) {
            onValidityChange(isBLIsValid);
        }
    }, [onValidityChange, isBLIsValid]);

    useEffect(() => {
        if (onFinancialChangeStateChange) {
            onFinancialChangeStateChange(requiresFinancialApproval);
        }
    }, [onFinancialChangeStateChange, requiresFinancialApproval]);

    useEffect(() => {
        if (onContractModificationStateChange) {
            onContractModificationStateChange(requiresContractModification);
        }
    }, [onContractModificationStateChange, requiresContractModification]);

    useEffect(() => {
        if (onHasUnsavedChangesChange) {
            onHasUnsavedChangesChange(hasUnsavedChanges);
        }
    }, [onHasUnsavedChangesChange, hasUnsavedChanges]);

    // Bundle slice export. The page (`EditAgreementAndBudgetLines`) reads this synchronously
    // when the user clicks Save Changes and folds it into a single edit-bundle PATCH so that
    // a partial-success failure mode is impossible (one transaction, all or nothing).
    const editorState = useEditAgreement();
    const dispatch = useEditAgreementDispatch();
    const deletedServicesComponentsIds = editorState?.deleted_services_components_ids ?? [];
    const grantNumbers = editorState?.grant_numbers ?? [];
    const deletedGrantNumbersIds = editorState?.deleted_grant_numbers_ids ?? [];
    // The ids/numbers `getSlice` just sent in `create`, stashed so `confirmBudgetLineItemsCreated`
    // can correlate them against the edit-bundle response's `created_*` lists (same order) once
    // the page's own fireBundleSave call has actually succeeded (OPS-6552 follow-up, S0/S1/S2).
    // Lives here (not in the hook) because this page's own fireBundleSave, not this component,
    // owns the PATCH call.
    const pendingNewBudgetLineItemIdsRef = useRef([]);
    const pendingNewScNumbersRef = useRef([]);
    const pendingNewGnNumbersRef = useRef([]);
    // Snapshot of the deleted-ids lists as of THIS getSlice() call, so confirmBudgetLineItemsCreated
    // below can tell the reducer which ids were actually part of the request that just succeeded,
    // not whatever the lists hold by the time the response arrives (OPS-6552 review, S1) -- a
    // delete queued for a different SC/grant number while this save was in flight must survive to
    // the next save, not be silently dropped just because it's in state when this resolves.
    const pendingDeletedScIdsRef = useRef([]);
    const pendingDeletedGnIdsRef = useRef([]);
    const pendingDeletedBudgetLineIdsRef = useRef([]);
    useEffect(() => {
        if (!bundleSliceRef) return;
        bundleSliceRef.current = {
            resetUnsavedChanges: () => setHasUnsavedChanges(false),
            getSlice: () => {
                pendingNewBudgetLineItemIdsRef.current = tempBudgetLines
                    .filter((bli) => !("created_on" in bli) && !bli.deObligationChanged)
                    .map((bli) => bli.id);
                // A not-yet-persisted SC/grant number has no id of its own, only `number` -- its
                // stable local identity (see the CONFIRM_*_CREATED reducer cases).
                pendingNewScNumbersRef.current = servicesComponents
                    .filter((sc) => !("created_on" in sc))
                    .map((sc) => sc.number);
                pendingNewGnNumbersRef.current = grantNumbers
                    .filter((gn) => !("created_on" in gn))
                    .map((gn) => gn.number);
                pendingDeletedScIdsRef.current = deletedServicesComponentsIds;
                pendingDeletedGnIdsRef.current = deletedGrantNumbersIds;
                const slice = buildEditBundleSlice({
                    servicesComponents,
                    grantNumbers,
                    tempBudgetLines,
                    budgetLines,
                    deletedServicesComponentsIds,
                    deletedGrantNumbersIds,
                    deletedBudgetLines,
                    isGrant
                });
                pendingDeletedBudgetLineIdsRef.current = slice.budget_line_items.delete;
                return slice;
            },
            // Call once the edit-bundle call that read the slice above has actually succeeded,
            // passing its response, so the budget lines/SCs/grant numbers it just created are
            // patched with their real id/`created_on` locally instead of being re-sent -- and
            // duplicated -- as a create on a later retry, or silently dropping any further edit
            // to them (OPS-6552 follow-up, S0/S1). Also clears the SC/grant-number ids this same
            // call's deletes committed (via pendingDeletedScIdsRef/pendingDeletedGnIdsRef, stashed
            // by getSlice() above) so a retry doesn't resend them -- but only those ids, not
            // whatever the deleted-ids lists hold by now, so a delete queued for a DIFFERENT SC/
            // grant number while this save was in flight isn't silently dropped (OPS-6552 review,
            // S1/S2).
            confirmBudgetLineItemsCreated: (result) => {
                const createdBudgetLineItems = result?.created_budget_line_items ?? [];
                dispatch({
                    type: "CONFIRM_BUDGET_LINE_ITEMS_CREATED",
                    payload: {
                        created:
                            createdBudgetLineItems.length > 0
                                ? pendingNewBudgetLineItemIdsRef.current.map((tempId, index) => ({
                                      tempId,
                                      ...createdBudgetLineItems[index]
                                  }))
                                : [],
                        sentDeletedIds: pendingDeletedBudgetLineIdsRef.current
                    }
                });
                const createdServicesComponents = result?.created_services_components ?? [];
                dispatch({
                    type: "CONFIRM_SERVICES_COMPONENTS_CREATED",
                    payload: {
                        created: pendingNewScNumbersRef.current.map((number, index) => ({
                            number,
                            ...createdServicesComponents[index]
                        })),
                        sentDeletedIds: pendingDeletedScIdsRef.current
                    }
                });
                const createdGrantNumbers = result?.created_grant_numbers ?? [];
                dispatch({
                    type: "CONFIRM_GRANT_NUMBERS_CREATED",
                    payload: {
                        created: pendingNewGnNumbersRef.current.map((number, index) => ({
                            number,
                            ...createdGrantNumbers[index]
                        })),
                        sentDeletedIds: pendingDeletedGnIdsRef.current
                    }
                });
            },
            // getSlice() above excludes de-obligation-changed lines entirely (they're never
            // editable through the generic edit-bundle) -- the caller must send these
            // separately to the de-obligation bundle endpoint, or the request is silently lost.
            getDeObligations: () =>
                tempBudgetLines
                    .filter((bli) => bli.deObligationChanged)
                    .map((bli) => ({
                        id: bli.id,
                        requestedAmount: bli.requested_de_obligation_amount,
                        lineDescription: bli.line_description
                    }))
        };
    });

    return (
        <>
            {showModal && blocker.state !== "blocked" && (
                <ConfirmationModal
                    {...modalProps}
                    setShowModal={setShowModal}
                />
            )}

            {blocker.state === "blocked" && (
                <SaveChangesAndExitModal
                    {...saveModalProps}
                    setShowModal={setShowSaveChangesModal}
                />
            )}

            {workflow === "agreement" && (
                <>
                    {!hideWizardChrome && (
                        <>
                            <EditModeTitle isEditMode={isEditMode || isReviewMode} />
                            <StepIndicator
                                steps={wizardSteps}
                                currentStep={currentStep}
                            />
                            <ProjectAgreementSummaryCard
                                selectedResearchProject={selectedResearchProject}
                                selectedAgreement={selectedAgreement}
                                selectedProcurementShop={selectedProcurementShop}
                                isGrant={isGrant}
                            />
                        </>
                    )}
                    {isAgreementWorkflowOrCanEditBudgetLines &&
                        (isGrant ? (
                            <GrantNumbers
                                agreementId={selectedAgreement.id}
                                continueBtnText={continueBtnText}
                                workflow={workflow}
                                isReviewMode={isReviewMode}
                                setHasUnsavedChanges={setHasUnsavedChanges}
                                hasUnsavedChanges={hasUnsavedChanges}
                            />
                        ) : (
                            <ServicesComponents
                                serviceRequirementType={selectedAgreement.service_requirement_type ?? ""}
                                agreementId={selectedAgreement.id}
                                continueBtnText={continueBtnText}
                                workflow={workflow}
                                isReviewMode={isReviewMode}
                                setHasUnsavedChanges={setHasUnsavedChanges}
                                hasUnsavedChanges={hasUnsavedChanges}
                                scFormSuite={scFormSuite}
                                nonDraftBudgetLines={nonDraftBudgetLines}
                                allBudgetLines={tempBudgetLines}
                                isSuperUser={isSuperUser}
                                tracksContractModifications={tracksContractModifications}
                                locksServicesComponentNumbers={locksServicesComponentNumbers}
                            />
                        ))}
                    {!isGrant && (
                        <div className={isReviewMode ? "margin-top-8" : "margin-top-3"}>
                            <FormHeader
                                heading={isReviewMode ? "Edit Budget Lines" : "Add Budget Lines"}
                                details={
                                    isReviewMode
                                        ? undefined
                                        : "Add Budget lines to each Services Component to outline how the work will be funded."
                                }
                            />
                        </div>
                    )}
                    {isGrant && (
                        <div className={isReviewMode ? "margin-top-8" : "margin-top-3"}>
                            <FormHeader
                                heading="Add Budget Lines"
                                details={
                                    isReviewMode
                                        ? undefined
                                        : "Add Budget lines to each Grant Number to outline how the grant will be funded."
                                }
                            />
                        </div>
                    )}
                    <div className="display-flex flex-justify margin-y-2">
                        <AgreementTotalCard
                            total={totalsForCards(subTotalForCards(tempBudgetLines), tempBudgetLines)}
                            subtotal={subTotalForCards(tempBudgetLines)}
                            fees={feesForCards(tempBudgetLines)}
                            procurementShopAbbr={selectedProcurementShop?.abbr}
                            procurementShopFee={selectedProcurementShop?.fee_percentage}
                            isGrant={isGrant}
                        />
                        <BLIsByFYSummaryCard
                            budgetLineItems={tempBudgetLines}
                            currentProcShopFeePercentage={selectedProcurementShop?.fee_percentage ?? 0}
                        />
                    </div>
                </>
            )}

            {workflow === "none" && (
                // NOTE: this is the Agreement Details page
                <>
                    {/* Gate on canUserEditBudgetLines so the grant-number / services-component editing
                        controls stay locked during pre-award/award review, matching the wizard path above
                        and defending against edit mode entered via the ?mode=edit URL param. */}
                    {!isAgreementNotYetDeveloped &&
                        canUserEditBudgetLines &&
                        (isGrant ? (
                            <GrantNumbers
                                agreementId={selectedAgreement.id}
                                isEditMode={isEditMode}
                                continueBtnText={continueBtnText}
                                setHasUnsavedChanges={setHasUnsavedChanges}
                                hasUnsavedChanges={hasUnsavedChanges}
                            />
                        ) : (
                            <ServicesComponents
                                serviceRequirementType={selectedAgreement.service_requirement_type ?? ""}
                                agreementId={selectedAgreement.id}
                                isEditMode={isEditMode}
                                continueBtnText={continueBtnText}
                                setHasUnsavedChanges={setHasUnsavedChanges}
                                hasUnsavedChanges={hasUnsavedChanges}
                                scFormSuite={scFormSuite}
                                nonDraftBudgetLines={nonDraftBudgetLines}
                                allBudgetLines={tempBudgetLines}
                                isSuperUser={isSuperUser}
                                tracksContractModifications={tracksContractModifications}
                                locksServicesComponentNumbers={locksServicesComponentNumbers}
                            />
                        ))}
                    {/* This is already the budget-line edit surface, so no inline Edit button belongs here. */}
                    <AgreementBudgetLinesHeader
                        heading="Edit Budget Lines"
                        includeDrafts={includeDrafts}
                        setIncludeDrafts={setIncludeDrafts}
                        isEditable={false}
                        showEditButton={false}
                    />
                    <div className="display-flex flex-justify margin-y-2">
                        <AgreementTotalCard
                            total={totalsForCards(subTotalForCards(budgetLinesForCards), budgetLinesForCards)}
                            subtotal={subTotalForCards(budgetLinesForCards)}
                            fees={feesForCards(budgetLinesForCards)}
                            procurementShopAbbr={selectedProcurementShop?.abbr}
                            procurementShopFee={selectedProcurementShop?.fee_percentage}
                            isGrant={isGrant}
                        />
                        <BLIsByFYSummaryCard
                            budgetLineItems={budgetLinesForCards}
                            currentProcShopFeePercentage={selectedProcurementShop?.fee_percentage ?? 0}
                        />
                    </div>
                </>
            )}

            {isAgreementWorkflowOrCanEditBudgetLines && (
                <BudgetLinesForm
                    selectedCan={selectedCan}
                    servicesComponentNumber={servicesComponentNumber}
                    grantNumberNumber={grantNumberNumber}
                    setGrantNumberNumber={setGrantNumberNumber}
                    isGrant={isGrant}
                    enteredAmount={enteredAmount}
                    needByDate={needByDate}
                    setNeedByDate={setNeedByDate}
                    enteredDescription={enteredDescription}
                    isEditing={isEditing}
                    setServicesComponentNumber={setServicesComponentNumber}
                    setSelectedCan={setSelectedCan}
                    setEnteredAmount={setEnteredAmount}
                    setEnteredDescription={setEnteredDescription}
                    handleEditBLI={handleEditBLI}
                    handleResetForm={handleResetForm}
                    handleAddBLI={handleAddBLI}
                    addButtonRef={addButtonRef}
                    isReviewMode={isReviewMode}
                    isEditMode={isEditMode}
                    agreementId={selectedAgreement.id}
                    isBudgetLineNotDraft={isBudgetLineNotDraft}
                    budgetFormSuite={budgetFormSuite}
                    datePickerSuite={datePickerSuite}
                    hasUnsavedChanges={hasUnsavedChanges}
                    workflow={workflow}
                    scStartDate={effectiveScStartDate}
                    scEndDate={effectiveScEndDate}
                    allowPastObligateByDates={allowPastObligateByDates}
                    isDeObligating={isDeObligating}
                    deObligationMaxAmount={getAmountBeforeDeObligation(
                        tempBudgetLines.find((bl) => bl.id === budgetLineBeingEdited)
                    )}
                />
            )}

            {pageErrors?.length > 0 && (
                <div className="font-12px usa-form-group usa-form-group--error margin-left-0 margin-bottom-2">
                    <span
                        className="usa-error-message text-normal margin-left-neg-1"
                        role="alert"
                    >
                        This is required information
                    </span>
                </div>
            )}

            {isGrant ? (
                groupedBudgetLinesByGrantNumber.length > 0 ? (
                    groupedBudgetLinesByGrantNumber.map((group, index) => {
                        // The "BLs not associated with a Grant Number" bucket (number 0) is an
                        // error state in review mode — every BL in it still needs a grant number.
                        // Surface it with a required-info message above the accordion and a red
                        // border on its header, mirroring the services-component path below.
                        const isUnassociatedError =
                            isReviewMode && group.grantNumberNumber === 0 && group.budgetLines.length > 0;
                        return (
                            <div
                                key={`${group.grantNumberNumber}-${index}`}
                                className={index > 0 ? "margin-top-1" : ""}
                            >
                                {isUnassociatedError && (
                                    <div className="font-12px usa-form-group usa-form-group--error margin-left-0 margin-bottom-2">
                                        <span
                                            className="usa-error-message text-normal margin-left-neg-1"
                                            role="alert"
                                        >
                                            This is required information
                                        </span>
                                    </div>
                                )}
                                <GrantNumberAccordion
                                    grantNumberNumber={group.grantNumberNumber}
                                    totalGrantNumbers={grantNumbers.length}
                                    withMetadata={true}
                                    periodStart={findGrantPeriodStart(grantNumbers, group.grantNumberNumber)}
                                    periodEnd={findGrantPeriodEnd(grantNumbers, group.grantNumberNumber)}
                                    description={findGrantDescription(grantNumbers, group.grantNumberNumber)}
                                    isError={isUnassociatedError}
                                >
                                    <BudgetLinesTable
                                        budgetLines={group.budgetLines}
                                        handleSetBudgetLineForEditing={handleSetBudgetLineForEditingById}
                                        handleDeleteBudgetLine={handleDeleteBudgetLine}
                                        handleDuplicateBudgetLine={handleDuplicateBudgetLine}
                                        isEditable={isAgreementWorkflowOrCanEditBudgetLines}
                                        isReviewMode={isReviewMode}
                                        isGrant={true}
                                    />
                                </GrantNumberAccordion>
                            </div>
                        );
                    })
                ) : (
                    <p className="text-center margin-y-7">You have not added any Budget Lines yet.</p>
                )
            ) : groupedBudgetLinesByServicesComponent.length > 0 ? (
                groupedBudgetLinesByServicesComponent.map((group, index) => {
                    const budgetLineScGroupingLabel = group.serviceComponentGroupingLabel
                        ? group.serviceComponentGroupingLabel
                        : group.servicesComponentNumber;
                    // The "BLs not associated with a Services Component" bucket (number 0) is an
                    // error state in review mode — every BL in it still needs a services component.
                    // Surface it with a required-info message above the accordion and a red border
                    // on its header.
                    const isUnassociatedError =
                        isReviewMode && group.servicesComponentNumber === 0 && group.budgetLines.length > 0;
                    return (
                        <div
                            key={`${group.servicesComponentNumber}-${index}`}
                            className={index > 0 ? "margin-top-1" : ""}
                        >
                            {isUnassociatedError && (
                                <div className="font-12px usa-form-group usa-form-group--error margin-left-0 margin-bottom-2">
                                    <span
                                        className="usa-error-message text-normal margin-left-neg-1"
                                        role="alert"
                                    >
                                        This is required information
                                    </span>
                                </div>
                            )}
                            <ServicesComponentAccordion
                                servicesComponentNumber={group.servicesComponentNumber}
                                serviceComponentGroupingLabel={group.serviceComponentGroupingLabel}
                                serviceRequirementType={selectedAgreement.service_requirement_type}
                                optional={findIfOptional(servicesComponents, budgetLineScGroupingLabel)}
                                description={findDescription(servicesComponents, budgetLineScGroupingLabel)}
                                isError={isUnassociatedError}
                            >
                                <BudgetLinesTable
                                    budgetLines={group.budgetLines}
                                    handleSetBudgetLineForEditing={handleSetBudgetLineForEditingById}
                                    handleDeleteBudgetLine={handleDeleteBudgetLine}
                                    handleDuplicateBudgetLine={handleDuplicateBudgetLine}
                                    isEditable={isAgreementWorkflowOrCanEditBudgetLines}
                                    isReviewMode={isReviewMode}
                                    showClinColumn={showClinColumn}
                                    tracksContractModifications={canDeObligateBudgetLines}
                                    handleDeObligateBudgetLine={handleDeObligateBudgetLine}
                                />
                            </ServicesComponentAccordion>
                        </div>
                    );
                })
            ) : (
                <p className="text-center margin-y-7">You have not added any Budget Lines yet.</p>
            )}
            {!hideFooterButtons && (
                <div className="display-flex flex-justify margin-top-1">
                    {workflow === "agreement" && <GoBackButton handleGoBack={handleGoBack} />}
                    <div className={workflow === "agreement" ? "" : "margin-left-auto"}>
                        <button
                            type="button"
                            className="usa-button usa-button--unstyled margin-right-2"
                            data-cy="cancel-button"
                            onClick={handleCancel}
                        >
                            Cancel
                        </button>
                        <button
                            type="button"
                            className="usa-button"
                            data-cy="continue-btn"
                            onClick={() => {
                                // OPS-3072/OPS-3268 (Modified LOE): this standalone footer button has no
                                // hosting page to intercept it (unlike EditAgreementAndBudgetLines'
                                // external Save button) -- when the pending edits on an Awarded
                                // agreement will be tracked for a contract modification, show an
                                // informational confirmation here before saving (no Division
                                // Director approval of any kind).
                                if (requiresContractModification) {
                                    setModalProps({
                                        heading: CONTRACT_MODIFICATION_NOTICE_HEADING,
                                        actionButtonText: "Save changes",
                                        secondaryButtonText: "Continue editing",
                                        handleConfirm: () => handleSave(false, false, false, true)
                                    });
                                    setShowModal(true);
                                    return;
                                }
                                handleSave(false);
                            }}
                            disabled={(isReviewMode && !res.isValid()) || !isAgreementWorkflowOrCanEditBudgetLines}
                        >
                            {isReviewMode ? "Save Changes" : continueBtnText}
                        </button>
                    </div>
                </div>
            )}
        </>
    );
};

export default CreateBLIsAndSCs;
