import React from "react";
import useGetUserFullNameFromId from "../../../../hooks/user.hooks";
import { formatDateForApi, formatDateToMonthDayYear } from "../../../../helpers/utils";
import DatePicker from "../../../UI/USWDS/DatePicker";
import suite from "./suite";
import { useUpdateProcurementTrackerStepMutation } from "../../../../api/opsAPI";
import useAlert from "../../../../hooks/use-alert.hooks";
import useSaveNotes from "../useSaveNotes";

/**
 * @typedef {import("../../../../types/ProcurementTrackerTypes").ProcurementTrackerPreSolicitationStep} ProcurementTrackerPreSolicitationStep
 */

/**
 * Custom hook to manage the state and logic for Procurement Tracker Step Two.
 * @param {ProcurementTrackerPreSolicitationStep | undefined} stepTwoData - The data for step two of the procurement tracker.
 * @param {Function} handleSetCompletedStepNumber - Function to set the completed step number.
 * @param {import("../../../../types/UserTypes").SafeUser} [defaultCompletedBy] - Pre-selects this user as Task Completed By.
 * @param {string} [defaultDateCompleted] - Pre-fills Date Completed (MM/DD/YYYY).
 */
export default function useProcurementTrackerStepTwo(
    stepTwoData,
    handleSetCompletedStepNumber,
    onDirtyChange = undefined,
    defaultCompletedBy = undefined,
    defaultDateCompleted = ""
) {
    const [isPreSolicitationPackageFinalized, setIsPreSolicitationPackageFinalized] = React.useState(false);
    const [draftSolicitationDate, setDraftSolicitationDate] = React.useState("");
    const [selectedUser, setSelectedUser] = React.useState(defaultCompletedBy ?? {});
    // Pre-select the user filling out the tracker; they can still pick someone else.
    React.useEffect(() => {
        if (defaultCompletedBy) setSelectedUser(defaultCompletedBy);
    }, [defaultCompletedBy]);
    // The suite is shared by every tracker; clear it on unmount so an error left on one
    // agreement can't disable Complete on the next, where its field may be hidden.
    React.useEffect(() => () => suite.reset(), []);
    const [targetCompletionDate, setTargetCompletionDate] = React.useState("");
    const [step2DateCompleted, setStep2DateCompleted] = React.useState(defaultDateCompleted);
    React.useEffect(() => {
        if (defaultDateCompleted) setStep2DateCompleted(defaultDateCompleted);
    }, [defaultDateCompleted]);
    const [revisedTargetDate, setRevisedTargetDate] = React.useState("");
    const [showModal, setShowModal] = React.useState(false);
    const [modalProps, setModalProps] = React.useState({
        heading: "",
        actionButtonText: "",
        secondaryButtonText: "",
        handleConfirm: () => {}
    });
    // A single mutation instance backs both `handleSaveNotes` and
    // `handleStepTwoComplete`, so `isStepPatchInFlight` is true for either
    // in-flight PATCH. Threading it into both the Save Notes editor and the
    // Complete button makes them mutually exclusive, preventing two concurrent
    // PATCHes (a Save Notes landing after Complete could otherwise revert `notes`
    // to a stale value).
    const [patchStepTwo, { isLoading: isStepPatchInFlight }] = useUpdateProcurementTrackerStepMutation();
    const { setAlert } = useAlert();

    const step2CompletedByUserName = useGetUserFullNameFromId(stepTwoData?.task_completed_by ?? -1);
    const step2DateCompletedLabel = formatDateToMonthDayYear(stepTwoData?.date_completed ?? "");
    const step2TargetCompletionDateLabel = formatDateToMonthDayYear(stepTwoData?.target_completion_date ?? "");
    const step2DraftSolicitationDateLabel = formatDateToMonthDayYear(stepTwoData?.draft_solicitation_date ?? "");
    const step2NotesLabel = stepTwoData?.notes;
    const MemoizedDatePicker = React.memo(DatePicker);

    // Calculate if target completion date is past due
    const isPastDue = React.useMemo(() => {
        // Only show past due warning if step is pending (not completed)
        if (stepTwoData?.date_completed) {
            return false;
        }

        // Need a target date to be past due
        const targetDate = stepTwoData?.target_completion_date;
        if (!targetDate) {
            return false;
        }

        // Compare date-only (no time component)
        // Parse YYYY-MM-DD format by appending "T00:00:00" to ensure local timezone
        const target = new Date(targetDate + "T00:00:00");
        const today = new Date();
        const targetDateOnly = new Date(target.getFullYear(), target.getMonth(), target.getDate());
        const todayDateOnly = new Date(today.getFullYear(), today.getMonth(), today.getDate());

        return targetDateOnly.getTime() < todayDateOnly.getTime();
    }, [stepTwoData?.target_completion_date, stepTwoData?.date_completed]);

    const runValidate = (name, value) => {
        suite.run({ ...{ [name]: value } }, name);
    };

    let validatorRes = suite.get();

    const {
        notes: step2Notes,
        setNotes: setStep2Notes,
        resetNotes: resetStep2Notes,
        notesResetKey,
        handleSaveNotes
    } = useSaveNotes(patchStepTwo, stepTwoData?.notes, setAlert);

    const hasChanges = Boolean(
        isPreSolicitationPackageFinalized ||
        draftSolicitationDate ||
        (selectedUser?.id && selectedUser.id !== defaultCompletedBy?.id) ||
        targetCompletionDate ||
        (step2DateCompleted && step2DateCompleted !== defaultDateCompleted) ||
        revisedTargetDate ||
        step2Notes.trim() !== (stepTwoData?.notes ?? "").trim()
    );
    React.useEffect(() => {
        onDirtyChange?.(hasChanges);
    }, [hasChanges, onDirtyChange]);

    /**
     * Handles the submission of the target completion date for step two, updating the procurement tracker step with the new date.
     * @param {number} stepId - The ID of the procurement tracker step being updated.
     * @returns {Promise<void>}
     */
    const handleTargetCompletionDateSubmit = async (stepId) => {
        const payload = {
            target_completion_date: formatDateForApi(targetCompletionDate)
        };
        try {
            await patchStepTwo({
                stepId,
                data: payload
            }).unwrap();
            setTargetCompletionDate("");
            console.log("Procurement Tracker Step 2 Updated");
        } catch (error) {
            console.error("Failed to update Procurement Tracker Step 2", error);
            setAlert({
                type: "error",
                heading: "Error",
                message: "There was an error updating the procurement tracker step. Please try again."
            });
        }
    };

    /**
     * Handles the submission of the revised target completion date, updating the target_completion_date field.
     * @param {number} stepId - The ID of the procurement tracker step being updated.
     * @returns {Promise<void>}
     */
    const handleRevisedTargetDateSubmit = async (stepId) => {
        const payload = {
            target_completion_date: formatDateForApi(revisedTargetDate)
        };
        try {
            await patchStepTwo({
                stepId,
                data: payload
            }).unwrap();
            console.log("Procurement Tracker Step 2 Updated with revised target date");
            // Clear the revised date input after successful save
            setRevisedTargetDate("");
        } catch (error) {
            console.error("Failed to update Procurement Tracker Step 2", error);
            setAlert({
                type: "error",
                heading: "Error",
                message: "There was an error updating the procurement tracker step. Please try again."
            });
        }
    };

    /**
     * Handles the submission of the target completion date for step two, updating the procurement tracker step with the new date.
     * @param {number} stepId - The ID of the procurement tracker step being updated.
     * @returns {Promise<void>}
     */
    const handleStepTwoComplete = async (stepId) => {
        const payload = {
            status: "COMPLETED",
            task_completed_by: selectedUser.id,
            date_completed: formatDateForApi(step2DateCompleted),
            notes: step2Notes.trim()
        };

        // Send the date only if one was entered: a contract mod has no field for it (OPS-6712), and an
        // empty value would clear a date already saved on the step.
        if (draftSolicitationDate) {
            payload.draft_solicitation_date = formatDateForApi(draftSolicitationDate);
        }

        // Only include target_completion_date if it hasn't been set yet
        if (!stepTwoData?.target_completion_date) {
            payload.target_completion_date = formatDateForApi(targetCompletionDate);
        }

        try {
            await patchStepTwo({
                stepId,
                data: payload
            }).unwrap();

            // Trigger accordion behavior to keep steps 2 and 3 open
            if (handleSetCompletedStepNumber) {
                handleSetCompletedStepNumber(2);
            }

            console.log("Procurement Tracker Step 2 Updated");
        } catch (error) {
            console.error("Failed to update Procurement Tracker Step 2", error);
            setAlert({
                type: "error",
                heading: "Error",
                message: "There was an error updating the procurement tracker step. Please try again."
            });
        }
    };

    const cancelStepTwo = () => {
        setIsPreSolicitationPackageFinalized(false);
        setDraftSolicitationDate("");
        setSelectedUser(defaultCompletedBy ?? {});
        setTargetCompletionDate("");
        setStep2DateCompleted(defaultDateCompleted);
        // No argument: restore the last committed note. Passing the raw
        // stepTwoData?.notes prop would wipe a just-saved note during the window
        // before the invalidation refetch lands.
        resetStep2Notes();
        setRevisedTargetDate("");
        suite.reset();
    };

    const cancelModalStep2 = () => {
        setShowModal(true);
        setModalProps({
            heading: "Are you sure you want to cancel this task? Your input will not be saved.",
            actionButtonText: "Cancel Task",
            secondaryButtonText: "Continue Editing",
            handleConfirm: () => {
                cancelStepTwo();
            }
        });
    };

    return {
        cancelStepTwo,
        handleSaveNotes,
        isStepPatchInFlight,
        isPreSolicitationPackageFinalized,
        setIsPreSolicitationPackageFinalized,
        draftSolicitationDate,
        setDraftSolicitationDate,
        selectedUser,
        setSelectedUser,
        stepTwoData,
        targetCompletionDate,
        setTargetCompletionDate,
        step2CompletedByUserName,
        step2DateCompleted,
        setStep2DateCompleted,
        step2DraftSolicitationDateLabel,
        step2TargetCompletionDateLabel,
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
        handleStepTwoComplete,
        showModal,
        modalProps,
        setShowModal,
        cancelModalStep2,
        isPastDue,
        revisedTargetDate,
        setRevisedTargetDate,
        hasChanges
    };
}
