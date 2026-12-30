import { getLocalISODate } from "../../../../helpers/utils";
import ConfirmationModal from "../../../UI/Modals/ConfirmationModal";
import TermTag from "../../../UI/Term/TermTag";
import Tooltip from "../../../UI/USWDS/Tooltip/Tooltip";
import UsersComboBox from "../../UsersComboBox";
import useProcurementTrackerStepFive from "./ProcurementTrackerStepFive.hooks";
import StepNotesEditor from "../StepNotesEditor/StepNotesEditor";
import useNavigateToApproval from "../useNavigateToApproval";
import { faCircleCheck } from "@fortawesome/free-solid-svg-icons";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { PROCUREMENT_STEP_STATUS, ProcurementTrackerPreAwardApprovalStatus } from "../ProcurementTracker.constants";

/**
 * @typedef {import("../../../../types/UserTypes").SafeUser} SafeUser
 * @typedef {import("../../../../types/ProcurementTrackerTypes").ProcurementTrackerPreAwardStep} ProcurementTrackerPreAwardStep
 */

/**
 * @typedef {Object} ProcurementTrackerStepFiveProps
 * @property {string} stepStatus - The current status of the procurement tracker step
 * @property {boolean} isDisabled - The complete step form is disabled
 * @property {ProcurementTrackerPreAwardStep} stepFiveData - The data for step 5 of the procurement tracker
 * @property {boolean} isActiveStep - Whether step is the active step
 * @property {SafeUser[]} authorizedUsers - List of users authorized for this agreement
 * @property {number} agreementId - The agreement ID
 * @property {string} [agreementName] - The agreement name, shown in the approval page's breadcrumb
 * @property {import("../../../../types/BudgetLineTypes").BudgetLine[] | undefined} [budgetLineItems] - Array of budget line items
 * @property {number} [previousStepNumber=4] - The displayed number of the step before Pre-Award (1 on an As-Is contract mod's tracker)
 * @property {number} [stepNumber=5] - The step's displayed number (2 on an As-Is contract mod's tracker)
 * @property {((stepNumber: number) => void) | undefined} [handleSetCompletedStepNumber] - Optional callback to set completed step number
 * @property {boolean} [isReadOnly] - Whether to render in read-only mode (plain text, no form controls)
 * @property {boolean} [isContractMod] - A contract mod's tracker: the step's text and alerts use the
 *   modification copy from the Figma "Step 2 - Pre-Award" frames (OPS-6513)
 * @property {SafeUser} [defaultCompletedBy] - Pre-selected as Task Completed By
 * @property {string} [defaultDateCompleted] - Pre-filled Date Completed (MM/DD/YYYY)
 */

/** The step's copy for the initial award and for a contract mod (OPS-6513). */
const STEP_COPY = {
    award: {
        targetDateHint: "mm/dd/yyyy",
        instructions: [
            "All agreements need Pre-Award Approval before the Final Consensus Memo can be sent to the Procurement Shop. Review the Vendor Price Sheet and make any edits or budget line status changes as needed. After final edits are approved by the Division Director(s), come back here and click Request Pre-Award Approval.",
            "Once you receive Pre-Award Approval, and the Budget Team submits the requisition, upload the Final Consensus Memo to the HHS Consolidated Acquisition Solution (HCAS), and check this step as complete. If you have a target completion date for when the Final Consensus Memo will be sent, enter it below."
        ],
        completed:
            "The Agreement was edited to match the Vendor Price Sheet and any final Budget Changes were approved, if needed. Pre-Award Approval was received and the Final Consensus Memo has been sent to the HHS Consolidated Acquisition Solution (HCAS).",
        checkbox:
            "The Agreement was edited to match the Vendor Price Sheet and any final Budget Changes were approved, if needed. I received Pre-Award Approval and the Final Consensus Memo has been sent to the HHS Consolidated Acquisition Solution (HCAS).",
        declined:
            "This agreement has been declined for Pre-Award. Please do not upload the Final Consensus Memo to the HHS Consolidated Acquisition Solution (HCAS) until changes have been made and re-submitted for approval above.",
        inReview: "This agreement is In Review for Pre-Award Approval. Edits or changes cannot be made at this time.",
        approved:
            "This agreement has been approved for Pre-Award. Please upload the Final Consensus Memo to the HHS Consolidated Acquisition Solution (HCAS), and continue your progress in the Procurement Tracker.",
        approvalName: "Pre-Award Approval"
    },
    mod: {
        targetDateHint: "The date you expect this step to be completed (mm/dd/yyyy)",
        instructions: [
            "The COR will make any edits or budget line status changes in OPS as needed to reflect the expected modification award. The COR will submit a requisition request via email to their Division Director, who will then submit it through ORBIT. Once the Budget Team submits the funded requisition to the Procurement Shop, this step will be complete."
        ],
        // Not in the designs: the checkbox statement, in the past tense, as the initial award's does.
        completed:
            "Any needed edits or budget line status changes were made in OPS and the requisition request was sent to the Division Director. The Budget Team has submitted the funded requisition to the Procurement Shop.",
        checkbox:
            "I made any needed edits or budget line status changes in OPS and sent the requisition request to my Division Director. The Budget Team has submitted the funded requisition to the Procurement Shop.",
        declined:
            "This agreement modification has been declined for Pre-Execution. Please make any necessary changes and resubmit for approval above.",
        inReview:
            "This agreement modification is In Review for Pre-Execution Approval. Edits or changes cannot be made at this time.",
        approved:
            "This agreement modification has been approved for Pre-Execution. The Division Director has approved and the Budget Team has submitted the requisition. Please continue your progress in the Procurement Tracker.",
        // A contract mod's step 5 is Pre-Execution (OPS-6712).
        approvalName: "Pre-Execution Approval"
    }
};

/**
 * @component
 * @param {ProcurementTrackerStepFiveProps} props
 * @returns {React.ReactElement}
 */
const ProcurementTrackerStepFive = ({
    stepStatus,
    isDisabled,
    stepFiveData,
    isActiveStep,
    authorizedUsers,
    agreementId,
    agreementName,
    budgetLineItems,
    previousStepNumber = 4,
    stepNumber = 5,
    handleSetCompletedStepNumber,
    onDirtyChange = undefined,
    defaultCompletedBy = undefined,
    defaultDateCompleted = "",
    isReadOnly = false,
    isContractMod = false
}) => {
    const copy = isContractMod ? STEP_COPY.mod : STEP_COPY.award;
    const navigateToApproval = useNavigateToApproval({
        agreementId,
        agreementName,
        approvalRoute: "pre-award-approval"
    });
    const {
        isPreAwardComplete,
        setIsPreAwardComplete,
        selectedUser,
        setSelectedUser,
        setTargetCompletionDate,
        targetCompletionDate,
        step5CompletedByUserName,
        step5DateCompleted,
        setStep5DateCompleted,
        step5Notes,
        setStep5Notes,
        resetStep5Notes,
        notesResetKey,
        step5NotesLabel,
        runValidate,
        validatorRes,
        step5DateCompletedLabel,
        MemoizedDatePicker,
        handleTargetCompletionDateSubmit,
        step5TargetCompletionDateLabel,
        showModal,
        setShowModal,
        modalProps,
        cancelModalStep5,
        handleSaveNotes,
        isStepPatchInFlight,
        handleStepFiveComplete
    } = useProcurementTrackerStepFive(
        stepFiveData,
        handleSetCompletedStepNumber,
        onDirtyChange,
        defaultCompletedBy,
        defaultDateCompleted
    );

    // Disabled flags for form controls
    const isApprovalDeclined = stepFiveData?.approval_status === "DECLINED";
    const isApprovalApproved = stepFiveData?.approval_status === "APPROVED";
    const isRequisitionApproved = !!stepFiveData?.requisition_approved_by;
    const isAwaitingBudgetTeam = isApprovalApproved && !isRequisitionApproved;
    const isTargetCompletionDateSaveDisabled =
        isDisabled ||
        validatorRes.hasErrors("targetCompletionDate") ||
        !targetCompletionDate ||
        !stepFiveData?.id ||
        isStepPatchInFlight;
    const isPreAwardCheckboxDisabled = isDisabled || !isActiveStep || !isApprovalApproved || isAwaitingBudgetTeam;
    const isUsersComboBoxDisabled = isDisabled || !isPreAwardComplete || authorizedUsers.length === 0;
    const isPreAwardFieldsDisabled = isDisabled || !isPreAwardComplete;
    const hasBLIInReview = budgetLineItems?.some((bli) => bli.in_review) ?? false;
    // Allow re-requesting when approval is declined, even if approval_requested was previously true

    const isRequestBtnDisabled =
        isDisabled || !isActiveStep || (!!stepFiveData?.approval_requested && !isApprovalDeclined) || hasBLIInReview;
    const isStep5SubmitDisabled = Boolean(
        isDisabled ||
        !isPreAwardComplete ||
        !selectedUser?.id ||
        !step5DateCompleted ||
        validatorRes.hasErrors() ||
        !stepFiveData?.id ||
        stepFiveData?.approval_status !== ProcurementTrackerPreAwardApprovalStatus.APPROVED ||
        !stepFiveData?.requisition_approved_by || // Budget team must approve requisition before completing step
        isStepPatchInFlight
    );

    // Calculate which specific condition is blocking the pre-award approval request
    // Precedence order (most actionable first): BLI in review > approval already requested > step not active > global disabled
    const getPreAwardTooltipMessage = () => {
        // Most actionable: user can resolve BLI reviews immediately
        if (hasBLIInReview) {
            return `Budget lines In Review Status must be approved or declined before you can request ${copy.approvalName.toLowerCase()}`;
        }
        // Less actionable: user typically waits for reviewer (but can be explicit about the state)
        if (stepFiveData?.approval_requested && stepFiveData?.approval_status !== "DECLINED") {
            return `${copy.approvalName} has already been requested`;
        }
        // Requires completing prior step, usually obvious from UI
        if (!isActiveStep) {
            return `Complete Step ${previousStepNumber} before requesting ${copy.approvalName}`;
        }
        // Generic fallback for global disabled state (no tracker, agreement not editable, etc.)
        if (isDisabled) {
            return `${copy.approvalName} cannot be requested at this time`;
        }
        return ""; // No tooltip when button is enabled
    };

    return (
        <>
            {showModal && (
                <ConfirmationModal
                    heading={modalProps.heading}
                    setShowModal={setShowModal}
                    actionButtonText={modalProps.actionButtonText}
                    secondaryButtonText={modalProps.secondaryButtonText}
                    handleConfirm={modalProps.handleConfirm}
                />
            )}
            {isReadOnly && (
                <div>
                    {copy.instructions.map((paragraph) => (
                        <p key={paragraph}>{paragraph}</p>
                    ))}
                    {stepStatus === PROCUREMENT_STEP_STATUS.COMPLETED && (
                        <div className="display-flex flex-align-center margin-top-5">
                            <FontAwesomeIcon
                                icon={faCircleCheck}
                                size="lg"
                                className="margin-right-1 flex-shrink-0 text-primary-darker"
                                aria-hidden="true"
                            />
                            <p className="margin-y-0">{copy.completed}</p>
                        </div>
                    )}
                    <dl className="display-flex flex-wrap">
                        <div className="width-full">
                            <TermTag
                                term="Target Completion Date"
                                description={step5TargetCompletionDateLabel || "TBD"}
                            />
                        </div>
                        <TermTag
                            term="Completed By"
                            description={step5CompletedByUserName || "TBD"}
                            className="margin-right-4"
                        />
                        <TermTag
                            term="Date Completed"
                            description={step5DateCompletedLabel || "TBD"}
                        />
                        <div className="width-full">
                            <dt className="margin-0 text-base-dark margin-top-3 font-12px">Notes</dt>
                            <dd className="margin-0 margin-top-1">{step5NotesLabel || "None"}</dd>
                        </div>
                    </dl>
                </div>
            )}
            {!isReadOnly &&
                (stepStatus === PROCUREMENT_STEP_STATUS.PENDING || stepStatus === PROCUREMENT_STEP_STATUS.ACTIVE) && (
                    <fieldset className="usa-fieldset">
                        {copy.instructions.map((paragraph) => (
                            <p key={paragraph}>{paragraph}</p>
                        ))}

                        <div className="display-flex flex-align-end margin-bottom-4">
                            {stepFiveData?.target_completion_date ? (
                                <TermTag
                                    term="Target Completion Date"
                                    description={step5TargetCompletionDateLabel}
                                />
                            ) : (
                                <>
                                    <MemoizedDatePicker
                                        id="target-completion-date"
                                        name="targetCompletionDate"
                                        label="Target Completion Date (optional)"
                                        messages={validatorRes.getErrors("targetCompletionDate") || []}
                                        hint={copy.targetDateHint}
                                        keepInputWidth
                                        value={targetCompletionDate}
                                        onChange={
                                            /** @param {any} e */ (e) => {
                                                runValidate("targetCompletionDate", e.target.value);
                                                setTargetCompletionDate(e.target.value);
                                            }
                                        }
                                        minDate={getLocalISODate()}
                                        isDisabled={isDisabled}
                                    />
                                    <button
                                        type="button"
                                        className="usa-button usa-button--unstyled margin-bottom-1 margin-left-2"
                                        data-cy="step-5-target-completion-save-btn"
                                        disabled={isTargetCompletionDateSaveDisabled}
                                        onClick={() => {
                                            handleTargetCompletionDateSubmit(stepFiveData?.id);
                                        }}
                                    >
                                        Save
                                    </button>
                                </>
                            )}
                        </div>

                        {/* Pre-Award Approval Request Section */}
                        {
                            <div className="margin-bottom-3">
                                <Tooltip
                                    label={getPreAwardTooltipMessage()}
                                    position="top"
                                >
                                    <button
                                        type="button"
                                        className="usa-button usa-button--outline"
                                        onClick={navigateToApproval}
                                        disabled={isRequestBtnDisabled}
                                        data-cy="request-pre-award-approval-btn"
                                    >
                                        Request {copy.approvalName}
                                    </button>
                                </Tooltip>
                                {isApprovalDeclined && (
                                    <div
                                        className="usa-alert usa-alert--error usa-alert--slim margin-top-2"
                                        role="alert"
                                    >
                                        <div className="usa-alert__body">
                                            <p className="usa-alert__text">{copy.declined}</p>
                                        </div>
                                    </div>
                                )}
                                {stepFiveData?.approval_requested && !isRequisitionApproved && !isApprovalDeclined && (
                                    <div
                                        className="usa-alert usa-alert--warning usa-alert--slim margin-top-2"
                                        role="status"
                                    >
                                        <div className="usa-alert__body">
                                            <p className="usa-alert__text">{copy.inReview}</p>
                                        </div>
                                    </div>
                                )}
                                {isRequisitionApproved && (
                                    <div
                                        className="usa-alert usa-alert--success usa-alert--slim margin-top-2"
                                        role="status"
                                    >
                                        <div className="usa-alert__body">
                                            <p className="usa-alert__text">{copy.approved}</p>
                                        </div>
                                    </div>
                                )}
                            </div>
                        }

                        <div className="usa-checkbox margin-top-3">
                            <input
                                className="usa-checkbox__input"
                                id="step-5-checkbox"
                                type="checkbox"
                                name="step-5-checkbox"
                                value="step-5-checkbox"
                                checked={isPreAwardComplete}
                                onChange={() => setIsPreAwardComplete(!isPreAwardComplete)}
                                disabled={isPreAwardCheckboxDisabled}
                            />
                            <label
                                className="usa-checkbox__label"
                                htmlFor="step-5-checkbox"
                            >
                                {copy.checkbox}
                            </label>
                        </div>
                        <div className="display-flex flex-align-end">
                            <UsersComboBox
                                className="width-card-lg margin-top-5"
                                label={"Task Completed By"}
                                selectedUser={selectedUser}
                                setSelectedUser={setSelectedUser}
                                users={authorizedUsers}
                                isDisabled={isUsersComboBoxDisabled}
                                messages={validatorRes.getErrors("users") || []}
                                onChange={
                                    /** @param {any} name @param {any} value */ (name, value) => {
                                        runValidate(name, value);
                                    }
                                }
                            />

                            <MemoizedDatePicker
                                id="step-5-date-completed"
                                name="dateCompleted"
                                className="margin-left-4"
                                label="Date Completed"
                                hint="mm/dd/yyyy"
                                value={step5DateCompleted}
                                messages={validatorRes.getErrors("dateCompleted") || []}
                                onChange={
                                    /** @param {any} e */ (e) => {
                                        runValidate("dateCompleted", e.target.value);
                                        setStep5DateCompleted(e.target.value);
                                    }
                                }
                                maxDate={getLocalISODate()}
                                isDisabled={isPreAwardFieldsDisabled}
                            />
                        </div>
                        <StepNotesEditor
                            textAreaName="notes-step-5"
                            notes={step5Notes}
                            setNotes={setStep5Notes}
                            resetNotes={resetStep5Notes}
                            savedNotes={stepFiveData?.notes}
                            stepId={stepFiveData?.id}
                            onSave={handleSaveNotes}
                            isDisabled={isDisabled || isStepPatchInFlight}
                            resetSignal={notesResetKey}
                        />

                        <div className="margin-top-2 display-flex flex-justify-end">
                            <button
                                type="button"
                                className="usa-button usa-button--unstyled margin-right-2"
                                data-cy="cancel-button"
                                onClick={cancelModalStep5}
                                disabled={isPreAwardFieldsDisabled}
                            >
                                Cancel
                            </button>
                            <button
                                type="button"
                                className="usa-button"
                                data-cy="continue-btn"
                                onClick={() => {
                                    handleStepFiveComplete(stepFiveData?.id);
                                }}
                                disabled={isStep5SubmitDisabled}
                            >
                                Complete Step {stepNumber}
                            </button>
                        </div>
                    </fieldset>
                )}

            {!isReadOnly && stepStatus === PROCUREMENT_STEP_STATUS.COMPLETED && (
                <div>
                    {copy.instructions.map((paragraph) => (
                        <p key={paragraph}>{paragraph}</p>
                    ))}
                    <div className="display-flex flex-align-center margin-top-5">
                        <FontAwesomeIcon
                            icon={faCircleCheck}
                            size="lg"
                            className="margin-right-1 flex-shrink-0"
                            style={{ color: "#162e51" }}
                            aria-hidden="true"
                        />
                        <p className="margin-y-0">{copy.completed}</p>
                    </div>
                    <dl className="display-flex flex-wrap">
                        <div className="width-full">
                            <TermTag
                                term="Target Completion Date"
                                description={step5TargetCompletionDateLabel || "None"}
                            />
                        </div>
                        <TermTag
                            term="Completed By"
                            description={step5CompletedByUserName}
                            className="margin-right-4"
                        />
                        <TermTag
                            term="Date Completed"
                            description={step5DateCompletedLabel}
                        />
                    </dl>
                    {/* Rendered as a sibling after the </dl>, not inside it: StepNotesEditor
                    emits its own <dl>, which is not a valid child of a <dl> (even via a div). */}
                    <StepNotesEditor
                        textAreaName="notes-step-5"
                        notes={step5Notes}
                        setNotes={setStep5Notes}
                        resetNotes={resetStep5Notes}
                        savedNotes={stepFiveData?.notes}
                        stepId={stepFiveData?.id}
                        onSave={handleSaveNotes}
                        isDisabled={isDisabled || isStepPatchInFlight}
                        startInReadMode
                        resetSignal={notesResetKey}
                    />
                </div>
            )}
        </>
    );
};

export default ProcurementTrackerStepFive;
