import { getLocalISODate } from "../../../../helpers/utils";
import ConfirmationModal from "../../../UI/Modals/ConfirmationModal";
import SimpleAlert from "../../../UI/Alert/SimpleAlert";
import TermTag from "../../../UI/Term/TermTag";
import UsersComboBox from "../../UsersComboBox";
import useProcurementTrackerStepTwo from "./ProcurementTrackerStepTwo.hooks";
import StepNotesEditor from "../StepNotesEditor/StepNotesEditor";
import { faCircleCheck } from "@fortawesome/free-solid-svg-icons";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { PROCUREMENT_STEP_STATUS } from "../ProcurementTracker.constants";

/**
 * @typedef {import("../../../../types/UserTypes").SafeUser} SafeUser
 * @typedef {import("../../../../types/ProcurementTrackerTypes").ProcurementTrackerPreSolicitationStep} ProcurementTrackerPreSolicitationStep
 */

/**
 * @typedef {Object} ProcurementTrackerStepTwoProps
 * @property {string} stepStatus - The current status of the procurement tracker step
 * @property {boolean} isDisabled - The complete step form is disabled
 * @property {ProcurementTrackerPreSolicitationStep} stepTwoData - The data for step 2 of the procurement tracker
 * @property {boolean} isActiveStep - Whether step is the active step
 * @property {SafeUser[]} authorizedUsers - List of users authorized for this agreement
 * @property {Function} [handleSetCompletedStepNumber] - Optional callback to set completed step number
 * @property {boolean} [isReadOnly] - Whether to render in read-only mode (plain text, no form controls)
 * @property {boolean} [isContractMod] - A contract mod's tracker: the step's instructions use the modification wording
 * @property {SafeUser} [defaultCompletedBy] - Pre-selected as Task Completed By
 * @property {string} [defaultDateCompleted] - Pre-filled Date Completed (MM/DD/YYYY)
 */

// A contract mod's step 2 is Review & Submit to Vendor (OPS-6712): the team's modification spec,
// pending UX copy. It asks only for who completed it, when, and notes (no Draft Solicitation Date).
const MOD_INSTRUCTIONS =
    "The COR will work with the Contracting Officer on any feedback from the Procurement Shop and make edits to the modification package if needed. Once the package has been sent to the vendor, the COR will check this step as complete.";

const STEP_COPY = {
    award: {
        targetDateHint: "mm/dd/yyyy",
        instructions:
            "Edit the pre-solicitation package in collaboration with the Procurement Shop. Once the documents are finalized, go to the Documents Tab, upload the final and signed versions, and check this step as complete. If you have a target completion date for when the package will be finalized, enter it below.",
        completedInstructions:
            "Edit the pre-solicitation package in collaboration with the Procurement Shop. Once the documents are finalized, go to the Documents Tab, upload the final and signed versions, and update the task below.",
        checkbox:
            "The pre-solicitation package has been finalized between the Procurement Shop and OPRE and the final version has been uploaded"
    },
    mod: {
        targetDateHint: "The date you expect this step to be completed (mm/dd/yyyy)",
        instructions: MOD_INSTRUCTIONS,
        // Not in the designs: the completed view repeats the active step's instructions.
        completedInstructions: MOD_INSTRUCTIONS,
        checkbox: "The modification package has been reviewed and sent to the vendor"
    }
};

/**
 * @component
 * @param {ProcurementTrackerStepTwoProps} props
 * @returns {React.ReactElement}
 */
const ProcurementTrackerStepTwo = ({
    stepStatus,
    isDisabled,
    stepTwoData,
    isActiveStep,
    authorizedUsers,
    handleSetCompletedStepNumber,
    onDirtyChange = undefined,
    defaultCompletedBy = undefined,
    defaultDateCompleted = "",
    isReadOnly = false,
    isContractMod = false
}) => {
    const copy = isContractMod ? STEP_COPY.mod : STEP_COPY.award;
    const {
        isPreSolicitationPackageFinalized,
        setIsPreSolicitationPackageFinalized,
        draftSolicitationDate,
        setDraftSolicitationDate,
        selectedUser,
        setSelectedUser,
        setTargetCompletionDate,
        targetCompletionDate,
        step2CompletedByUserName,
        step2DateCompleted,
        setStep2DateCompleted,
        step2Notes,
        setStep2Notes,
        resetStep2Notes,
        notesResetKey,
        step2NotesLabel,
        runValidate,
        validatorRes,
        step2DateCompletedLabel,
        MemoizedDatePicker,
        handleTargetCompletionDateSubmit,
        handleRevisedTargetDateSubmit,
        step2TargetCompletionDateLabel,
        showModal,
        setShowModal,
        modalProps,
        cancelModalStep2,
        handleSaveNotes,
        isStepPatchInFlight,
        handleStepTwoComplete,
        step2DraftSolicitationDateLabel,
        isPastDue,
        revisedTargetDate,
        setRevisedTargetDate
    } = useProcurementTrackerStepTwo(
        stepTwoData,
        handleSetCompletedStepNumber,
        onDirtyChange,
        defaultCompletedBy,
        defaultDateCompleted
    );

    // Disabled flags for form controls
    const isTargetCompletionDateSaveDisabled =
        isDisabled ||
        validatorRes.hasErrors("targetCompletionDate") ||
        !targetCompletionDate ||
        !stepTwoData?.id ||
        isStepPatchInFlight;
    const isRevisedTargetDateSaveDisabled =
        isDisabled ||
        validatorRes.hasErrors("revisedTargetDate") ||
        !revisedTargetDate ||
        !stepTwoData?.id ||
        isStepPatchInFlight;
    const isPreSolicitationCheckboxDisabled = isDisabled || !isActiveStep;
    const isUsersComboBoxDisabled = isDisabled || !isPreSolicitationPackageFinalized || authorizedUsers.length === 0;
    const isPackageFinalizedFieldsDisabled = isDisabled || !isPreSolicitationPackageFinalized;
    const isCompleteStep2Disabled =
        isPackageFinalizedFieldsDisabled ||
        validatorRes.hasErrors() ||
        !selectedUser?.id ||
        !step2DateCompleted ||
        (!stepTwoData?.target_completion_date && !targetCompletionDate) ||
        !stepTwoData?.id ||
        isStepPatchInFlight;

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
                    <p>{copy.instructions}</p>
                    {stepStatus === PROCUREMENT_STEP_STATUS.COMPLETED && (
                        <div className="display-flex flex-align-center margin-top-5">
                            <FontAwesomeIcon
                                icon={faCircleCheck}
                                size="lg"
                                className="margin-right-1 flex-shrink-0 text-primary-darker"
                                aria-hidden="true"
                            />
                            <p className="margin-y-0">{copy.checkbox}</p>
                        </div>
                    )}
                    <dl className="display-flex flex-wrap">
                        <div className="width-full">
                            <TermTag
                                term="Target Completion Date"
                                description={step2TargetCompletionDateLabel || "TBD"}
                            />
                        </div>
                        <TermTag
                            term="Completed By"
                            description={step2CompletedByUserName || "TBD"}
                            className="margin-right-4"
                        />
                        <TermTag
                            term="Date Completed"
                            description={step2DateCompletedLabel || "TBD"}
                        />
                        {!isContractMod && (
                            <div className="width-full">
                                <TermTag
                                    term="Draft Solicitation Date"
                                    description={step2DraftSolicitationDateLabel || "TBD"}
                                />
                            </div>
                        )}
                        <div className="width-full">
                            <dt className="margin-0 text-base-dark margin-top-3 font-12px">Notes</dt>
                            <dd className="margin-0 margin-top-1">{step2NotesLabel || "None"}</dd>
                        </div>
                    </dl>
                </div>
            )}
            {!isReadOnly &&
                (stepStatus === PROCUREMENT_STEP_STATUS.PENDING || stepStatus === PROCUREMENT_STEP_STATUS.ACTIVE) && (
                    <fieldset className="usa-fieldset">
                        <p>{copy.instructions}</p>
                        <div className="display-flex flex-align-end margin-bottom-2">
                            {stepTwoData?.target_completion_date ? (
                                <TermTag
                                    term="Target Completion Date"
                                    description={step2TargetCompletionDateLabel}
                                />
                            ) : (
                                <>
                                    <MemoizedDatePicker
                                        id="target-completion-date"
                                        name="targetCompletionDate"
                                        label="Target Completion Date"
                                        messages={validatorRes.getErrors("targetCompletionDate") || []}
                                        hint={copy.targetDateHint}
                                        keepInputWidth
                                        value={targetCompletionDate}
                                        onChange={(e) => {
                                            runValidate("targetCompletionDate", e.target.value);
                                            setTargetCompletionDate(e.target.value);
                                        }}
                                        minDate={getLocalISODate()}
                                        isDisabled={isDisabled}
                                    />
                                    <button
                                        type="button"
                                        className="usa-button usa-button--unstyled margin-bottom-1 margin-left-2"
                                        data-cy="target-completion-save-btn"
                                        disabled={isTargetCompletionDateSaveDisabled}
                                        onClick={() => {
                                            handleTargetCompletionDateSubmit(stepTwoData?.id);
                                        }}
                                    >
                                        Save
                                    </button>
                                </>
                            )}
                        </div>
                        {isPastDue && (
                            <>
                                <div className="margin-x-4">
                                    <SimpleAlert
                                        type="warning"
                                        message="The Target Completion Date is past due. Please enter a Revised Target Date below."
                                    />
                                </div>
                                <div className="display-flex flex-align-end margin-bottom-2">
                                    <MemoizedDatePicker
                                        id="revised-target-date"
                                        name="revisedTargetDate"
                                        label="Revised Target Completion Date"
                                        messages={validatorRes.getErrors("revisedTargetDate") || []}
                                        hint="mm/dd/yyyy"
                                        value={revisedTargetDate}
                                        onChange={(e) => {
                                            runValidate("revisedTargetDate", e.target.value);
                                            setRevisedTargetDate(e.target.value);
                                        }}
                                        minDate={getLocalISODate()}
                                        isDisabled={isDisabled}
                                    />
                                    <button
                                        type="button"
                                        className="usa-button usa-button--unstyled margin-bottom-1 margin-left-2"
                                        data-cy="revised-target-save-btn"
                                        disabled={isRevisedTargetDateSaveDisabled}
                                        onClick={() => {
                                            handleRevisedTargetDateSubmit(stepTwoData?.id);
                                        }}
                                    >
                                        Save
                                    </button>
                                </div>
                            </>
                        )}
                        <div className="usa-checkbox margin-top-3">
                            <input
                                className="usa-checkbox__input"
                                id="step-2-checkbox"
                                type="checkbox"
                                name="step-2-checkbox"
                                value="step-2-checkbox"
                                checked={isPreSolicitationPackageFinalized}
                                onChange={() =>
                                    setIsPreSolicitationPackageFinalized(!isPreSolicitationPackageFinalized)
                                }
                                disabled={isPreSolicitationCheckboxDisabled}
                            />
                            <label
                                className="usa-checkbox__label"
                                htmlFor="step-2-checkbox"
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
                                onChange={(name, value) => {
                                    runValidate(name, value);
                                }}
                            />

                            <MemoizedDatePicker
                                id="step-2-date-completed"
                                name="dateCompleted"
                                className="margin-left-4"
                                label="Date Completed"
                                hint="mm/dd/yyyy"
                                value={step2DateCompleted}
                                messages={validatorRes.getErrors("dateCompleted") || []}
                                onChange={(e) => {
                                    runValidate("dateCompleted", e.target.value);
                                    setStep2DateCompleted(e.target.value);
                                }}
                                maxDate={getLocalISODate()}
                                isDisabled={isPackageFinalizedFieldsDisabled}
                            />
                        </div>
                        <StepNotesEditor
                            textAreaName="notes-step-2"
                            notes={step2Notes}
                            setNotes={setStep2Notes}
                            resetNotes={resetStep2Notes}
                            savedNotes={stepTwoData?.notes}
                            stepId={stepTwoData?.id}
                            onSave={handleSaveNotes}
                            isDisabled={isDisabled || isStepPatchInFlight}
                            resetSignal={notesResetKey}
                        />
                        {!isContractMod && (
                            <>
                                <p
                                    className={`margin-top-4 margin-bottom-0 ${isPackageFinalizedFieldsDisabled ? "text-base" : "text-base-dark"}`}
                                >
                                    After the package is finalized, enter the Draft Solicitation date below (if
                                    applicable).
                                </p>
                                <div className="display-flex">
                                    <MemoizedDatePicker
                                        id="step-2-draft-solicitation-date"
                                        name="draftSolicitationDate"
                                        label="Draft Solicitation Date (optional)"
                                        hint="mm/dd/yyyy"
                                        value={draftSolicitationDate}
                                        messages={validatorRes.getErrors("draftSolicitationDate") || []}
                                        onChange={(e) => {
                                            runValidate("draftSolicitationDate", e.target.value);
                                            setDraftSolicitationDate(e.target.value);
                                        }}
                                        isDisabled={isPackageFinalizedFieldsDisabled}
                                    />
                                </div>
                            </>
                        )}

                        <div className="margin-top-2 display-flex flex-justify-end">
                            <button
                                type="button"
                                className="usa-button usa-button--unstyled margin-right-2"
                                data-cy="cancel-button"
                                onClick={cancelModalStep2}
                                disabled={isPackageFinalizedFieldsDisabled}
                            >
                                Cancel
                            </button>
                            <button
                                type="button"
                                className="usa-button"
                                data-cy="continue-btn"
                                onClick={() => {
                                    handleStepTwoComplete(stepTwoData?.id);
                                }}
                                disabled={isCompleteStep2Disabled}
                            >
                                Complete Step 2
                            </button>
                        </div>
                    </fieldset>
                )}

            {!isReadOnly && stepStatus === PROCUREMENT_STEP_STATUS.COMPLETED && (
                <div>
                    <p>{copy.completedInstructions}</p>
                    <div className="display-flex flex-align-center margin-top-5">
                        <FontAwesomeIcon
                            icon={faCircleCheck}
                            size="lg"
                            className="margin-right-1 flex-shrink-0 text-primary-darker"
                            aria-hidden="true"
                        />
                        <p className="margin-y-0">{copy.checkbox}</p>
                    </div>
                    <dl className="display-flex flex-wrap">
                        <div className="width-full">
                            <TermTag
                                term="Target Completion Date"
                                description={step2TargetCompletionDateLabel || "None"}
                            />
                        </div>
                        <TermTag
                            term="Completed By"
                            description={step2CompletedByUserName}
                            className="margin-right-4"
                        />
                        <TermTag
                            term="Date Completed"
                            description={step2DateCompletedLabel}
                        />
                        {!isContractMod && (
                            <div className="width-full">
                                <TermTag
                                    term="Draft Solicitation Date"
                                    description={step2DraftSolicitationDateLabel || "None"}
                                />
                            </div>
                        )}
                    </dl>
                    {/* Rendered as a sibling after the </dl>, not inside it: StepNotesEditor
                    emits its own <dl>, which is not a valid child of a <dl> (even via a div). */}
                    <StepNotesEditor
                        textAreaName="notes-step-2"
                        notes={step2Notes}
                        setNotes={setStep2Notes}
                        resetNotes={resetStep2Notes}
                        savedNotes={stepTwoData?.notes}
                        stepId={stepTwoData?.id}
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

export default ProcurementTrackerStepTwo;
