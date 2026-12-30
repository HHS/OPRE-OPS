import React from "react";
import { useSelector } from "react-redux";
import { formatDateForScreen, getLocalISODate } from "../../../helpers/utils";
import { useGetProcurementTrackersByAgreementIdQuery, useGetUsersQuery, useGetVersionQuery } from "../../../api/opsAPI";
import ProcurementTrackerStepOne from "../../../components/Agreements/ProcurementTracker/ProcurementTrackerStepOne";
import ProcurementTrackerStepTwo from "../../../components/Agreements/ProcurementTracker/ProcurementTrackerStepTwo";
import ProcurementTrackerStepThree from "../../../components/Agreements/ProcurementTracker/ProcurementTrackerStepThree";
import ProcurementTrackerStepFour from "../../../components/Agreements/ProcurementTracker/ProcurementTrackerStepFour";
import ProcurementTrackerStepFive from "../../../components/Agreements/ProcurementTracker/ProcurementTrackerStepFive";
import ProcurementTrackerStepSix from "../../../components/Agreements/ProcurementTracker/ProcurementTrackerStepSix";
import StepBuilderAccordion from "../../../components/Agreements/ProcurementTracker/StepBuilderAccordion";
import SimpleAlert from "../../../components/UI/Alert/SimpleAlert";
import StepIndicator from "../../../components/UI/StepIndicator";
import { IS_PROCUREMENT_TRACKER_READY_MAP } from "../../../constants";
import { useIsUserSuperUser, useIsUserOnlyProcurementTeam, useCanEditByRole } from "../../../hooks/user.hooks";
import useUnsavedChangesBlocker from "../../../hooks/useUnsavedChangesBlocker.hooks";
import SaveChangesAndExitModal from "../../../components/UI/Modals/SaveChangesAndExitModal";
import { PROCUREMENT_TRACKER_STATUS } from "../../../components/Agreements/ProcurementTracker/ProcurementTracker.constants";
import {
    MOD_PROCUREMENT_STEP_LABELS,
    PROCUREMENT_STEP_LABELS,
    PROCUREMENT_STEP_ORDER,
    getRequiredStepTypes,
    getRequiredSteps,
    getTrackerBudgetLines,
    getTrackerModificationLabel,
    getViewableProcurementTrackers,
    isContractModTracker
} from "../../../helpers/procurementTracker.helpers";

/**
 * @typedef {Object} AgreementProcurementTrackerProps
 * @property {import("../../../types/AgreementTypes").Agreement | undefined} agreement - The agreement object containing at least an id
 */

/**
 * @component
 * @param {AgreementProcurementTrackerProps} props
 * @returns {React.ReactElement}
 */

const AgreementProcurementTracker = ({ agreement }) => {
    const WIZARD_STEPS = [
        "Acquisition Planning",
        "Pre-Solicitation",
        "Solicitation",
        "Evaluation",
        "Pre-Award",
        "Award"
    ];
    const [completedStepNumber, setCompletedStepNumber] = React.useState(null);
    // The tracker picked in the Modification # select; null shows the newest (OPS-6513).
    const [selectedTrackerId, setSelectedTrackerId] = React.useState(null);
    const completedStepRef = React.useRef(null);

    // Navigate-away guard: fires when the user has entered input in the active step
    // but tries to navigate elsewhere without completing it.
    // MUST be declared before any early returns (Rules of Hooks).
    const [isActiveStepDirty, setIsActiveStepDirty] = React.useState(false);
    const { showBlockerModal, setShowBlockerModal, blockerModalProps } = useUnsavedChangesBlocker({
        hasChanged: isActiveStepDirty,
        heading: "Save changes before leaving?",
        description:
            "You have unsaved changes in the procurement tracker. If you leave without completing the current step, these changes will be lost.",
        actionButtonText: "Go back",
        secondaryButtonText: "Leave without saving"
    });

    const handleSetCompletedStepNumber = (stepNumber) => {
        setCompletedStepNumber(stepNumber);
    };

    // After accordions remount, scroll to the completed step
    React.useEffect(() => {
        if (completedStepNumber !== null && completedStepRef.current) {
            // Wait for USWDS to finish all its scrollIntoView calls
            const timeoutId = setTimeout(() => {
                if (completedStepRef.current) {
                    completedStepRef.current.scrollIntoView({ behavior: "auto", block: "nearest" });
                }
            }, 100);
            return () => clearTimeout(timeoutId);
        }
    }, [completedStepNumber]);

    const agreementId = agreement?.id;

    const isSuperUser = useIsUserSuperUser();
    const isProcurementTeamOnly = useIsUserOnlyProcurementTeam();
    const canEditByRole = useCanEditByRole();
    const isEditable = canEditByRole && (isSuperUser || (agreement?._meta?.isEditable ?? false));
    const { data, isLoading, isError } = useGetProcurementTrackersByAgreementIdQuery(agreementId, {
        skip: !agreementId,
        refetchOnMountOrArgChange: true
    });

    // Fetch all users for filtering
    const { data: allUsers } = useGetUsersQuery({ excludeReadOnlyUsers: true, excludeSystemAdmin: true });

    const { data: versionData } = useGetVersionQuery();

    // Filter users by authorized_user_ids from the agreement (shared across all steps)
    const authorizedUsers = React.useMemo(() => {
        if (!allUsers || !agreement?.authorized_user_ids) {
            return [];
        }
        return allUsers.filter((user) => agreement.authorized_user_ids.includes(user.id));
    }, [allUsers, agreement?.authorized_user_ids]);

    // Extract tracker data: the tracker picked in the Modification # select, else the most recent
    // one, which is the latest contract mod's once there is one (OPS-6513). A completed tracker
    // shows read-only.
    const trackers = data?.data || [];
    const viewableTrackers = getViewableProcurementTrackers(trackers);
    const displayTracker = viewableTrackers.find((tracker) => tracker.id === selectedTrackerId) ?? viewableTrackers[0];
    const isContractMod = isContractModTracker(displayTracker);
    const activeUser = useSelector((state) => state.auth?.activeUser);
    // On a mod's tracker, each step opens with the person filling it out as Task Completed By and today as
    // Date Completed, so they don't pick them every time (team decision, 2026-12-17). Both can still be changed.
    const prefillCompletion = isContractMod && isEditable && Boolean(activeUser);
    const defaultCompletedBy = prefillCompletion ? activeUser : undefined;
    const defaultDateCompleted = prefillCompletion ? formatDateForScreen(getLocalISODate()) : "";
    const hasActiveTracker = displayTracker?.status === PROCUREMENT_TRACKER_STATUS.ACTIVE;
    const hasCompletedTracker = displayTracker?.status === PROCUREMENT_TRACKER_STATUS.COMPLETED;
    const activeTracker = hasActiveTracker ? displayTracker : undefined;
    // Steps 5 and 6 work with the budget lines this cycle covers: a contract mod's own lines.
    const trackerBudgetLines = getTrackerBudgetLines(displayTracker, agreement?.budget_line_items);

    // When the tracker transitions from active to completed, no step is the active step
    // any more, so nothing will report onDirtyChange(false). Reset explicitly to prevent
    // a spurious navigate-away modal on the now-read-only completed tracker.
    React.useEffect(() => {
        if (!hasActiveTracker) {
            setIsActiveStepDirty(false);
        }
    }, [hasActiveTracker]);

    // Use displayTracker for step data (shows completed tracker data after final step completion)
    const stepOneData = displayTracker?.steps.find((step) => step.step_number === 1);
    const stepTwoData = displayTracker?.steps.find((step) => step.step_number === 2);

    // Single source of truth for all steps - disable editing if no active tracker OR not editable
    const isStepDisabled = !hasActiveTracker || !isEditable;
    const stepThreeData = displayTracker?.steps.find((step) => step.step_number === 3);
    const stepFourData = displayTracker?.steps.find((step) => step.step_number === 4);
    const stepFiveData = displayTracker?.steps.find((step) => step.step_number === 5);

    // Handle loading state
    if (isLoading) {
        return <div>Loading procurement tracker...</div>;
    }

    // Handle error state
    if (isError || !agreementId) {
        return <div>Error loading procurement tracker data</div>;
    }

    // Create default steps structure when there's no tracker at all
    const defaultSteps = WIZARD_STEPS.map((stepName, index) => ({
        id: `default-step-${index + 1}`,
        step_number: index + 1,
        step_type: stepName,
        status: "PENDING"
    }));

    // Only the steps this cycle needs are shown, under the cycle's own names (OPS-6712): a Modified
    // LOE contract mod lists Modification Planning, Review & Submit to Vendor, Clarification &
    // Review, Pre-Execution and Execution as steps 1-5 of 5; any other mod lists Modification
    // Planning, Pre-Execution and Execution as 1-3 of 3. An award's tracker shows all six.
    const requiredStepTypes = getRequiredStepTypes(displayTracker);
    const stepsToRender = displayTracker ? getRequiredSteps(displayTracker) : defaultSteps;
    const stepLabels = isContractMod ? MOD_PROCUREMENT_STEP_LABELS : PROCUREMENT_STEP_LABELS;
    const stepNames = requiredStepTypes.map((stepType) => stepLabels[stepType]);
    const finalStepNumber = PROCUREMENT_STEP_ORDER.indexOf(requiredStepTypes[requiredStepTypes.length - 1]) + 1;
    /** A step's position among the shown steps (1-based), which is the number users see. */
    const displayNumberOf = (stepNumber) =>
        requiredStepTypes.indexOf(PROCUREMENT_STEP_ORDER[stepNumber - 1]) + 1 || stepNumber;

    // Determine current step (a real step number) based on tracker state:
    // - Active tracker: use active_step_number (defaults to 1 if not set)
    // - Completed tracker: show the final step
    // - No tracker: default to step 1
    const currentStep = hasActiveTracker
        ? activeTracker.active_step_number || 1
        : hasCompletedTracker
          ? finalStepNumber
          : 1;

    // Accordion behavior: open the current step
    const accordionOpenStep = currentStep;

    // Step indicator (counts shown steps): show progress based on tracker state
    // - Active tracker: highlight current step
    // - Completed tracker: show all steps complete
    // - No tracker: no active segment (0)
    const indicatorCurrentStep = hasActiveTracker
        ? displayNumberOf(currentStep)
        : hasCompletedTracker
          ? requiredStepTypes.length
          : 0;

    return (
        <>
            {showBlockerModal && (
                <SaveChangesAndExitModal
                    heading={blockerModalProps.heading}
                    description={blockerModalProps.description}
                    actionButtonText={blockerModalProps.actionButtonText}
                    secondaryButtonText={blockerModalProps.secondaryButtonText}
                    handleConfirm={blockerModalProps.handleConfirm}
                    handleSecondary={blockerModalProps.handleSecondary}
                    closeModal={blockerModalProps.closeModal}
                    setShowModal={setShowBlockerModal}
                />
            )}
            {agreement?.is_awarded && versionData?.enable_modified_loe_edits && (
                <SimpleAlert
                    type="warning"
                    heading="Procurement Tracker For Modifications Is Coming Soon"
                    message="The Procurement Tracker for Modifications is currently being developed so it is inactive at this time."
                    isClosable={false}
                    headingLevel={2}
                />
            )}
            <div className="display-flex flex-wrap flex-justify flex-align-center">
                <h2 className="font-sans-lg margin-right-2">Procurement Tracker</h2>
                {viewableTrackers.length > 1 && (
                    <div className="display-flex flex-align-center">
                        <label
                            className="usa-label margin-y-0 margin-right-1"
                            htmlFor="procurement-tracker-select"
                        >
                            Modification #
                        </label>
                        <select
                            id="procurement-tracker-select"
                            className="usa-select margin-top-0 width-card"
                            value={displayTracker?.id}
                            onChange={(e) => {
                                setSelectedTrackerId(Number(e.target.value));
                                setCompletedStepNumber(null);
                            }}
                            data-cy="procurement-tracker-select"
                        >
                            {viewableTrackers.map((tracker) => (
                                <option
                                    key={tracker.id}
                                    value={tracker.id}
                                >
                                    {getTrackerModificationLabel(tracker)}
                                </option>
                            ))}
                        </select>
                    </div>
                )}
            </div>
            <p className="font-sans-sm margin-bottom-4">
                {isContractMod
                    ? "Follow the steps below to complete the procurement process for modifications."
                    : "Follow the steps below to complete the procurement process for Budget Lines in Executing Status."}
            </p>
            <StepIndicator
                steps={stepNames}
                currentStep={indicatorCurrentStep}
            />
            {stepsToRender.map((step) => {
                const isCompletedStep = step.step_number === completedStepNumber;
                const isActiveStep = hasActiveTracker && activeTracker.active_step_number === step.step_number;
                return (
                    <StepBuilderAccordion
                        ref={isCompletedStep ? completedStepRef : null}
                        step={step}
                        totalSteps={requiredStepTypes.length}
                        // A mod's steps have their own names; an award's keep the step type's.
                        label={isContractMod ? stepLabels[step.step_type] : undefined}
                        displayStepNumber={displayNumberOf(step.step_number)}
                        activeStepNumber={hasActiveTracker ? currentStep : undefined}
                        isReadOnly={!hasActiveTracker || isProcurementTeamOnly}
                        // Keep the completed step and active step open after form submission, all others closed
                        isClosed={
                            completedStepNumber !== null
                                ? !(step.step_number === completedStepNumber || step.step_number === accordionOpenStep)
                                : step.step_number !== accordionOpenStep
                        }
                        level={3}
                        // Key includes state that affects which accordion should be open.
                        // Since Accordion is an uncontrolled component, we need to force a remount
                        // when the active/completed step changes to reset the initial state.
                        key={`${step.id}-${completedStepNumber}-${accordionOpenStep}`}
                    >
                        {IS_PROCUREMENT_TRACKER_READY_MAP.STEP_1 && step.step_number === 1 && (
                            <ProcurementTrackerStepOne
                                stepStatus={step.status}
                                stepOneData={stepOneData}
                                isActiveStep={isActiveStep}
                                handleSetCompletedStepNumber={handleSetCompletedStepNumber}
                                authorizedUsers={authorizedUsers}
                                isDisabled={isStepDisabled}
                                isReadOnly={isProcurementTeamOnly}
                                onDirtyChange={setIsActiveStepDirty}
                                isContractMod={isContractMod}
                                defaultCompletedBy={defaultCompletedBy}
                                defaultDateCompleted={defaultDateCompleted}
                            />
                        )}
                        {IS_PROCUREMENT_TRACKER_READY_MAP.STEP_2 && step.step_number === 2 && (
                            <ProcurementTrackerStepTwo
                                stepStatus={step.status}
                                authorizedUsers={authorizedUsers}
                                stepTwoData={stepTwoData}
                                isActiveStep={isActiveStep}
                                handleSetCompletedStepNumber={handleSetCompletedStepNumber}
                                isDisabled={isStepDisabled}
                                isReadOnly={isProcurementTeamOnly}
                                onDirtyChange={setIsActiveStepDirty}
                                isContractMod={isContractMod}
                                defaultCompletedBy={defaultCompletedBy}
                                defaultDateCompleted={defaultDateCompleted}
                            />
                        )}
                        {!IS_PROCUREMENT_TRACKER_READY_MAP.STEP_2 && step.step_number === 2 && (
                            <div className="usa-fieldset">
                                <p>
                                    Edit the pre-solicitation package in collaboration with the Procurement Shop. Once
                                    the documents are finalized, go to the Documents Tab, upload the final and signed
                                    versions, and check this step as complete. If you have a target completion date for
                                    when the package will be finalized, enter it below.
                                </p>
                            </div>
                        )}
                        {IS_PROCUREMENT_TRACKER_READY_MAP.STEP_3 && step.step_number === 3 && (
                            <ProcurementTrackerStepThree
                                stepStatus={step.status}
                                authorizedUsers={authorizedUsers}
                                stepThreeData={stepThreeData}
                                isDisabled={isStepDisabled}
                                handleSetCompletedStepNumber={handleSetCompletedStepNumber}
                                isActiveStep={isActiveStep}
                                isReadOnly={isProcurementTeamOnly}
                                onDirtyChange={setIsActiveStepDirty}
                                isContractMod={isContractMod}
                                defaultCompletedBy={defaultCompletedBy}
                                defaultDateCompleted={defaultDateCompleted}
                            />
                        )}
                        {!IS_PROCUREMENT_TRACKER_READY_MAP.STEP_3 && step.step_number === 3 && (
                            <div className="usa-fieldset">
                                <p>
                                    Once the Procurement Shop has posted the Solicitation and it is on the street, enter
                                    the Solicitation Start and End Dates. After all proposals are received, vendor
                                    questions have been answered, and evaluations are starting, check this step as
                                    complete.
                                </p>
                            </div>
                        )}
                        {IS_PROCUREMENT_TRACKER_READY_MAP.STEP_4 && step.step_number === 4 && (
                            <ProcurementTrackerStepFour
                                stepStatus={step.status}
                                authorizedUsers={authorizedUsers}
                                stepFourData={stepFourData}
                                isDisabled={isStepDisabled}
                                isActiveStep={isActiveStep}
                                handleSetCompletedStepNumber={handleSetCompletedStepNumber}
                                isReadOnly={isProcurementTeamOnly}
                                onDirtyChange={setIsActiveStepDirty}
                                isContractMod={isContractMod}
                                defaultCompletedBy={defaultCompletedBy}
                                defaultDateCompleted={defaultDateCompleted}
                            />
                        )}
                        {!IS_PROCUREMENT_TRACKER_READY_MAP.STEP_4 && step.step_number === 4 && (
                            <div className="usa-fieldset">
                                <p>
                                    Complete the technical evaluations and any potential negotiations. If you have a
                                    target completion date for when evaluations will be complete, enter it below. Once
                                    you internally select a vendor check this task as complete (Internally means
                                    internal to OPRE, before you send the Final Consensus Memo to the Procurement Shop).
                                </p>
                            </div>
                        )}
                        {IS_PROCUREMENT_TRACKER_READY_MAP.STEP_5 && step.step_number === 5 && (
                            <ProcurementTrackerStepFive
                                stepStatus={step.status}
                                authorizedUsers={authorizedUsers}
                                stepFiveData={stepFiveData}
                                isDisabled={isStepDisabled}
                                isActiveStep={isActiveStep}
                                agreementId={agreement?.id}
                                agreementName={agreement?.name}
                                budgetLineItems={trackerBudgetLines}
                                previousStepNumber={displayNumberOf(step.step_number) - 1}
                                stepNumber={displayNumberOf(step.step_number)}
                                handleSetCompletedStepNumber={handleSetCompletedStepNumber}
                                isReadOnly={isProcurementTeamOnly}
                                isContractMod={isContractMod}
                                defaultCompletedBy={defaultCompletedBy}
                                defaultDateCompleted={defaultDateCompleted}
                                onDirtyChange={setIsActiveStepDirty}
                            />
                        )}
                        {!IS_PROCUREMENT_TRACKER_READY_MAP.STEP_5 && step.step_number === 5 && (
                            <div className="usa-fieldset">
                                <p>
                                    All agreements need Pre-Award Approval before the Final Consensus Memo can be sent
                                    to the Procurement Shop. Review the Vendor Price Sheet and make any edits or budget
                                    line status changes as needed. After final edits are approved by the Division
                                    Director(s), come back here and click Request Pre-Award Approval. Once you receive
                                    Pre-Award Approval, check this step as complete. If you have a target completion
                                    date for when the Final Consensus Memo will be sent, enter it below.
                                </p>
                            </div>
                        )}
                        {IS_PROCUREMENT_TRACKER_READY_MAP.STEP_6 && step.step_number === 6 && (
                            <ProcurementTrackerStepSix
                                stepStatus={step.status}
                                stepSixData={step}
                                authorizedUsers={authorizedUsers}
                                isDisabled={isStepDisabled}
                                isActiveStep={isActiveStep}
                                agreementId={agreement?.id}
                                agreementName={agreement?.name}
                                budgetLineItems={trackerBudgetLines}
                                handleSetCompletedStepNumber={handleSetCompletedStepNumber}
                                isReadOnly={isProcurementTeamOnly}
                                onDirtyChange={setIsActiveStepDirty}
                                isContractMod={isContractMod}
                                defaultCompletedBy={defaultCompletedBy}
                                defaultDateCompleted={defaultDateCompleted}
                                stepNumber={displayNumberOf(step.step_number)}
                            />
                        )}
                    </StepBuilderAccordion>
                );
            })}
        </>
    );
};

export default AgreementProcurementTracker;
