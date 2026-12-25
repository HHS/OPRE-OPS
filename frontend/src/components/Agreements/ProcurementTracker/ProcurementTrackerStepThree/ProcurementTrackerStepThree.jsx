import { getLocalISODate } from "../../../../helpers/utils";
import ConfirmationModal from "../../../UI/Modals/ConfirmationModal";
import TermTag from "../../../UI/Term/TermTag";
import UsersComboBox from "../../UsersComboBox";
import useProcurementTrackerStepThree from "./ProcurementTrackerStepThree.hooks";
import StepNotesEditor from "../StepNotesEditor/StepNotesEditor";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faCircleCheck } from "@fortawesome/free-solid-svg-icons";
import { PROCUREMENT_STEP_STATUS } from "../ProcurementTracker.constants";

/**
 * @typedef {import("../../../../types/UserTypes").SafeUser} SafeUser
 * @typedef {import("../../../../types/ProcurementTrackerTypes").ProcurementTrackerSolicitationStep} ProcurementTrackerSolicitationStep
 */

/**
 * @typedef {Object} ProcurementTrackerStepThreeProps
 * @property {string} stepStatus - The current status of the procurement tracker step
 * @property {ProcurementTrackerSolicitationStep} stepThreeData - The data for step 3 of the procurement tracker
 * @property {SafeUser[]} authorizedUsers - List of users authorized for this agreement
 * @property {boolean} isDisabled - Whether step controls should be disabled
 * @property {Function} handleSetCompletedStepNumber - Callback to update completed step state
 * @property {boolean} isActiveStep - Whether this is the currently active step
 * @property {boolean} [isReadOnly] - Whether to render in read-only mode (plain text, no form controls)
 * @property {boolean} [isContractMod] - A contract mod's tracker: the modification wording, and no solicitation period
 * @property {SafeUser} [defaultCompletedBy] - Pre-selected as Task Completed By
 * @property {string} [defaultDateCompleted] - Pre-filled Date Completed (MM/DD/YYYY)
 */

// A contract mod's step 3 is Clarification & Review (OPS-6712): the team's modification spec,
// pending UX copy. There's no solicitation, so it asks only for who completed it, when, and notes.
const MOD_INSTRUCTIONS =
    "The vendor will review the modification package and send back the budget and any edits or questions. The COR and Contracting Officer will answer the questions and make edits if needed, then the COR will check this step as complete.";

const STEP_COPY = {
    award: {
        instructions:
            "Once the Procurement Shop has posted the Solicitation and it’s “on the street”, enter the Solicitation Start and End Dates. After all proposals are received, vendor questions have been answered, and evaluations are starting, check this step as complete.",
        completedInstructions:
            "The Procurement Shop posts the solicitation on the street for vendors to respond. Track the solicitation period dates and update when the posting is complete. Solicitation documents should be uploaded to the Documents Tab.",
        checkbox:
            "The Solicitation is closed to vendors, vendor questions have been answered, and evaluations can start"
    },
    mod: {
        instructions: MOD_INSTRUCTIONS,
        // Not in the designs: the completed view repeats the active step's instructions.
        completedInstructions: MOD_INSTRUCTIONS,
        checkbox: "The vendor's questions have been answered and any edits to the modification package have been made"
    }
};

/**
 * @component
 * @param {ProcurementTrackerStepThreeProps} props
 * @returns {React.ReactElement}
 */
const ProcurementTrackerStepThree = ({
    stepStatus,
    stepThreeData,
    authorizedUsers,
    isDisabled,
    handleSetCompletedStepNumber,
    isActiveStep,
    onDirtyChange = undefined,
    defaultCompletedBy = undefined,
    defaultDateCompleted = "",
    isReadOnly = false,
    isContractMod = false
}) => {
    const copy = isContractMod ? STEP_COPY.mod : STEP_COPY.award;
    // A contract mod isn't posted for vendors, so it has no solicitation period (OPS-6712).
    const hasSolicitationPeriod = !isContractMod;
    const {
        selectedUser,
        setSelectedUser,
        step3DateCompleted,
        setStep3DateCompleted,
        solicitationPeriodStartDate,
        setSolicitationPeriodStartDate,
        solicitationPeriodEndDate,
        setSolicitationPeriodEndDate,
        step3Notes,
        setStep3Notes,
        resetStep3Notes,
        notesResetKey,
        step3CompletedByUserName,
        step3DateCompletedLabel,
        solicitationStartDateLabel,
        solicitationEndDateLabel,
        step3NotesLabel,
        runValidate,
        validatorRes,
        MemoizedDatePicker,
        isSolicitationClosed,
        setIsSolicitationClosed,
        showModal,
        setShowModal,
        modalProps,
        cancelModalStep3,
        handleSaveNotes,
        isStepPatchInFlight,
        handleSolicitationDatesSubmit,
        handleStep3Complete
        // @ts-expect-error - stepThreeData may be undefined but hook handles it
    } = useProcurementTrackerStepThree(
        stepThreeData,
        handleSetCompletedStepNumber,
        onDirtyChange,
        defaultCompletedBy,
        defaultDateCompleted
    );

    // Check if solicitation dates exist (either saved or entered)
    const hasSavedSolicitationDates =
        !!stepThreeData?.solicitation_period_start_date && !!stepThreeData?.solicitation_period_end_date;

    const hasEnteredSolicitationDates = !!solicitationPeriodStartDate && !!solicitationPeriodEndDate;

    const missingSolicitationDates =
        hasSolicitationPeriod && !hasSavedSolicitationDates && !hasEnteredSolicitationDates;

    const disableStep3Buttons =
        isDisabled ||
        !isSolicitationClosed ||
        !selectedUser?.id ||
        !step3DateCompleted ||
        validatorRes.hasErrors() ||
        missingSolicitationDates ||
        !stepThreeData?.id ||
        isStepPatchInFlight;

    const isSolicitationDatesSaveDisabled =
        isDisabled ||
        validatorRes.hasErrors("solicitationPeriodStartDate") ||
        validatorRes.hasErrors("solicitationPeriodEndDate") ||
        !solicitationPeriodStartDate ||
        !solicitationPeriodEndDate ||
        isStepPatchInFlight;

    return (
        <>
            {showModal && (
                <ConfirmationModal
                    heading={modalProps.heading}
                    actionButtonText={modalProps.actionButtonText}
                    secondaryButtonText={modalProps.secondaryButtonText}
                    handleConfirm={modalProps.handleConfirm}
                    setShowModal={setShowModal}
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
                        {hasSolicitationPeriod && (
                            <div>
                                <TermTag
                                    term="Solicitation Period - Start"
                                    description={solicitationStartDateLabel || "TBD"}
                                    className="margin-right-4"
                                />
                                <TermTag
                                    term="Solicitation Period - End"
                                    description={solicitationEndDateLabel || "TBD"}
                                />
                            </div>
                        )}
                        <div>
                            <TermTag
                                term="Completed By"
                                description={step3CompletedByUserName || "TBD"}
                                className="margin-right-4"
                            />
                            <TermTag
                                term="Date Completed"
                                description={step3DateCompletedLabel || "TBD"}
                            />
                        </div>
                        <div className="width-full">
                            <dt className="margin-0 text-base-dark margin-top-3 font-12px">Notes</dt>
                            <dd className="margin-0 margin-top-1">{step3NotesLabel || "None"}</dd>
                        </div>
                    </dl>
                </div>
            )}
            {!isReadOnly &&
                (stepStatus === PROCUREMENT_STEP_STATUS.PENDING || stepStatus === PROCUREMENT_STEP_STATUS.ACTIVE) && (
                    <fieldset className="usa-fieldset">
                        <p>{copy.instructions}</p>
                        {hasSolicitationPeriod && (
                            <div className="display-flex flex-align-end margin-bottom-2">
                                {stepThreeData?.solicitation_period_start_date &&
                                stepThreeData?.solicitation_period_end_date ? (
                                    <div className="display-flex">
                                        <TermTag
                                            term="Solicitation Period - Start"
                                            description={solicitationStartDateLabel}
                                            className="margin-right-4"
                                        />
                                        <TermTag
                                            term="Solicitation Period - End"
                                            description={solicitationEndDateLabel}
                                        />
                                    </div>
                                ) : (
                                    <div className="display-flex flex-align-end width-tablet">
                                        <MemoizedDatePicker
                                            id="solicitation-period-start-date"
                                            name="solicitationPeriodStartDate"
                                            label="Solicitation Period - Start"
                                            hint="mm/dd/yyyy"
                                            value={solicitationPeriodStartDate}
                                            messages={validatorRes.getErrors("solicitationPeriodStartDate") || []}
                                            onChange={(/** @type {any} */ e) => {
                                                const nextStartDate = e.target.value;
                                                runValidate("solicitationPeriodStartDate", nextStartDate);
                                                runValidate("solicitationPeriodEndDate", solicitationPeriodEndDate, {
                                                    solicitationPeriodStartDate: nextStartDate
                                                });
                                                setSolicitationPeriodStartDate(nextStartDate);
                                            }}
                                            isDisabled={isDisabled}
                                        />

                                        <MemoizedDatePicker
                                            id="solicitation-period-end-date"
                                            name="solicitationPeriodEndDate"
                                            className="margin-left-3"
                                            label="Solicitation Period - End"
                                            hint="mm/dd/yyyy"
                                            value={solicitationPeriodEndDate}
                                            messages={validatorRes.getErrors("solicitationPeriodEndDate") || []}
                                            onChange={(/** @type {any} */ e) => {
                                                const nextEndDate = e.target.value;
                                                runValidate("solicitationPeriodEndDate", nextEndDate);
                                                setSolicitationPeriodEndDate(nextEndDate);
                                            }}
                                            isDisabled={isDisabled}
                                        />

                                        <button
                                            type="button"
                                            className="usa-button usa-button--unstyled margin-bottom-1 margin-left-2"
                                            data-cy="solicitation-dates-save-btn"
                                            disabled={isSolicitationDatesSaveDisabled || !stepThreeData?.id}
                                            onClick={() => {
                                                if (!stepThreeData?.id) {
                                                    window.alert(
                                                        "Unable to save solicitation dates because this tracker step is not initialized."
                                                    );
                                                    return;
                                                }
                                                handleSolicitationDatesSubmit(stepThreeData.id);
                                            }}
                                        >
                                            Save
                                        </button>
                                    </div>
                                )}
                            </div>
                        )}

                        <div className="usa-checkbox margin-top-3">
                            <input
                                className="usa-checkbox__input"
                                id="step-3-checkbox"
                                type="checkbox"
                                name="step-3-checkbox"
                                value="step-3-checkbox"
                                checked={isSolicitationClosed}
                                onChange={() => setIsSolicitationClosed(!isSolicitationClosed)}
                                disabled={isDisabled || !isActiveStep}
                            />
                            <label
                                className="usa-checkbox__label"
                                htmlFor="step-3-checkbox"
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
                                isDisabled={isDisabled || !isSolicitationClosed}
                                messages={validatorRes.getErrors("users") || []}
                                onChange={(/** @type {string} */ name, /** @type {any} */ value) => {
                                    runValidate(name, value);
                                }}
                            />

                            <MemoizedDatePicker
                                id="step-3-date-completed"
                                name="dateCompleted"
                                className="margin-left-4"
                                label="Date Completed"
                                hint="mm/dd/yyyy"
                                value={step3DateCompleted}
                                messages={validatorRes.getErrors("dateCompleted") || []}
                                onChange={(/** @type {any} */ e) => {
                                    runValidate("dateCompleted", e.target.value);
                                    setStep3DateCompleted(e.target.value);
                                }}
                                maxDate={getLocalISODate()}
                                isDisabled={isDisabled || !isSolicitationClosed}
                            />
                        </div>

                        <StepNotesEditor
                            textAreaName="notes-step-3"
                            notes={step3Notes}
                            setNotes={setStep3Notes}
                            resetNotes={resetStep3Notes}
                            savedNotes={stepThreeData?.notes}
                            stepId={stepThreeData?.id}
                            onSave={handleSaveNotes}
                            isDisabled={isDisabled || isStepPatchInFlight}
                            resetSignal={notesResetKey}
                        />

                        <div className="margin-top-2 display-flex flex-justify-end">
                            <button
                                type="button"
                                className="usa-button usa-button--unstyled margin-right-2"
                                data-cy="cancel-button"
                                onClick={cancelModalStep3}
                                disabled={isDisabled || !isSolicitationClosed}
                            >
                                Cancel
                            </button>
                            <button
                                type="button"
                                className="usa-button"
                                data-cy="continue-btn"
                                onClick={() => {
                                    if (!stepThreeData?.id) {
                                        window.alert(
                                            "Unable to complete step because this tracker step is not initialized."
                                        );
                                        return;
                                    }
                                    handleStep3Complete(stepThreeData.id);
                                }}
                                disabled={disableStep3Buttons}
                            >
                                Complete Step 3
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
                    <dl
                        style={{
                            display: "inline-grid",
                            gridTemplateColumns: "auto auto",
                            columnGap: "2rem"
                        }}
                    >
                        {hasSolicitationPeriod && (
                            <>
                                <TermTag
                                    term="Solicitation Period - Start"
                                    description={solicitationStartDateLabel ?? undefined}
                                />
                                <TermTag
                                    term="Solicitation Period - End"
                                    description={solicitationEndDateLabel ?? undefined}
                                />
                            </>
                        )}
                        <TermTag
                            term="Completed By"
                            description={step3CompletedByUserName ?? undefined}
                        />
                        <TermTag
                            term="Date Completed"
                            description={step3DateCompletedLabel ?? undefined}
                        />
                    </dl>
                    {/* Rendered as a sibling after the </dl>, not inside it: StepNotesEditor
                    emits its own <dl>, which is not a valid child of a <dl> (even via a div). */}
                    <StepNotesEditor
                        textAreaName="notes-step-3"
                        notes={step3Notes}
                        setNotes={setStep3Notes}
                        resetNotes={resetStep3Notes}
                        savedNotes={stepThreeData?.notes}
                        stepId={stepThreeData?.id}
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

export default ProcurementTrackerStepThree;
