import React from "react";
import useGetUserFullNameFromId from "../../../../hooks/user.hooks";
import { formatDateForApi, formatDateToMonthDayYear } from "../../../../helpers/utils";
import DatePicker from "../../../UI/USWDS/DatePicker";
import suite from "./suite";
import { useUpdateProcurementTrackerStepMutation } from "../../../../api/opsAPI";
import useAlert from "../../../../hooks/use-alert.hooks";
import useSaveNotes from "../useSaveNotes";

/**
 * @typedef {import("../../../../types/ProcurementTrackerTypes").ProcurementTrackerEvaluationStep} ProcurementTrackerEvaluationStep
 * @typedef {import("../../../../types/UserTypes").SafeUser} SafeUser
 */

/**
 * Custom hook to manage the state and logic for Procurement Tracker Step Four (Evaluation).
 * @param {ProcurementTrackerEvaluationStep | undefined} stepFourData - The data for step four of the procurement tracker.
 * @param {Function | undefined} handleSetCompletedStepNumber - Function to set the completed step number.
 * @param {import("../../../../types/UserTypes").SafeUser} [defaultCompletedBy] - Pre-selects this user as Task Completed By.
 * @param {string} [defaultDateCompleted] - Pre-fills Date Completed (MM/DD/YYYY).
 */
export default function useProcurementTrackerStepFour(
    stepFourData,
    handleSetCompletedStepNumber,
    onDirtyChange = undefined,
    defaultCompletedBy = undefined,
    defaultDateCompleted = ""
) {
    const [isEvaluationComplete, setIsEvaluationComplete] = React.useState(false);
    const [selectedUser, setSelectedUser] = React.useState(/** @type {SafeUser | undefined} */ (defaultCompletedBy));
    // Pre-select the user filling out the tracker; they can still pick someone else.
    React.useEffect(() => {
        if (defaultCompletedBy) setSelectedUser(defaultCompletedBy);
    }, [defaultCompletedBy]);
    const [targetCompletionDate, setTargetCompletionDate] = React.useState("");
    const [step4DateCompleted, setStep4DateCompleted] = React.useState(defaultDateCompleted);
    React.useEffect(() => {
        if (defaultDateCompleted) setStep4DateCompleted(defaultDateCompleted);
    }, [defaultDateCompleted]);
    const [showModal, setShowModal] = React.useState(false);
    const [modalProps, setModalProps] = React.useState({
        heading: "",
        actionButtonText: "",
        secondaryButtonText: "",
        handleConfirm: () => {}
    });
    // A single mutation instance backs both `handleSaveNotes` and
    // `handleStepFourComplete`, so `isStepPatchInFlight` is true for either
    // in-flight PATCH. Threading it into both the Save Notes editor and the
    // Complete button makes them mutually exclusive, preventing two concurrent
    // PATCHes (a Save Notes landing after Complete could otherwise revert `notes`
    // to a stale value).
    const [patchStepFour, { isLoading: isStepPatchInFlight }] = useUpdateProcurementTrackerStepMutation();
    const { setAlert } = useAlert();

    const step4CompletedByUserName = useGetUserFullNameFromId(stepFourData?.task_completed_by ?? -1);
    const step4DateCompletedLabel = formatDateToMonthDayYear(stepFourData?.date_completed ?? "") ?? undefined;
    const step4TargetCompletionDateLabel =
        formatDateToMonthDayYear(stepFourData?.target_completion_date ?? "") ?? undefined;
    const step4NotesLabel = stepFourData?.notes;
    const MemoizedDatePicker = React.memo(DatePicker);

    /**
     * @param {string} name
     * @param {any} value
     */
    const runValidate = (name, value) => {
        suite.run({ ...{ [name]: value } }, name);
    };

    let validatorRes = suite.get();

    const {
        notes: step4Notes,
        setNotes: setStep4Notes,
        resetNotes: resetStep4Notes,
        notesResetKey,
        handleSaveNotes
    } = useSaveNotes(patchStepFour, stepFourData?.notes, setAlert);

    const hasChanges = Boolean(
        isEvaluationComplete ||
        (selectedUser?.id && selectedUser.id !== defaultCompletedBy?.id) ||
        targetCompletionDate ||
        (step4DateCompleted && step4DateCompleted !== defaultDateCompleted) ||
        step4Notes.trim() !== (stepFourData?.notes ?? "").trim()
    );
    React.useEffect(() => {
        onDirtyChange?.(hasChanges);
    }, [hasChanges, onDirtyChange]);

    /**
     * Handles the submission of the target completion date for step four, updating the procurement tracker step with the new date.
     * @param {number} stepId - The ID of the procurement tracker step being updated.
     * @returns {Promise<void>}
     */
    const handleTargetCompletionDateSubmit = async (stepId) => {
        const payload = {
            target_completion_date: formatDateForApi(targetCompletionDate)
        };
        try {
            await patchStepFour({
                stepId,
                data: payload
            }).unwrap();
            setTargetCompletionDate("");
        } catch (error) {
            console.error("Failed to update Procurement Tracker Step 4", error);
            setAlert({
                type: "error",
                heading: "Error",
                message: "There was an error updating the procurement tracker step. Please try again."
            });
        }
    };

    /**
     * Handles the completion of step four, updating the procurement tracker step with completion data.
     * @param {number} stepId - The ID of the procurement tracker step being updated.
     * @returns {Promise<void>}
     */
    const handleStepFourComplete = async (stepId) => {
        /** @type {Record<string, any>} */
        const payload = {
            status: "COMPLETED",
            task_completed_by: selectedUser?.id,
            date_completed: formatDateForApi(step4DateCompleted),
            notes: step4Notes.trim()
        };

        // Only include target_completion_date if it hasn't been set yet
        if (!stepFourData?.target_completion_date) {
            payload.target_completion_date = formatDateForApi(targetCompletionDate);
        }

        try {
            await patchStepFour({
                stepId,
                data: payload
            }).unwrap();

            // Trigger accordion behavior to keep steps 4 and 5 open
            if (handleSetCompletedStepNumber) {
                handleSetCompletedStepNumber(4);
            }
        } catch (error) {
            console.error("Failed to complete Procurement Tracker Step 4", error);
            setAlert({
                type: "error",
                heading: "Error",
                message: "There was an error completing the procurement tracker step. Please try again."
            });
        }
    };

    const cancelStepFour = () => {
        setIsEvaluationComplete(false);
        setSelectedUser(defaultCompletedBy);
        setTargetCompletionDate("");
        setStep4DateCompleted(defaultDateCompleted);
        // No argument: restore the last committed note. Passing the raw
        // stepFourData?.notes prop would wipe a just-saved note during the window
        // before the invalidation refetch lands.
        resetStep4Notes();
        suite.reset();
    };

    const cancelModalStep4 = () => {
        setShowModal(true);
        setModalProps({
            heading: "Are you sure you want to cancel this task? Your input will not be saved.",
            actionButtonText: "Cancel Task",
            secondaryButtonText: "Continue Editing",
            handleConfirm: () => {
                cancelStepFour();
            }
        });
    };

    return {
        cancelStepFour,
        handleSaveNotes,
        isStepPatchInFlight,
        isEvaluationComplete,
        setIsEvaluationComplete,
        selectedUser,
        setSelectedUser,
        stepFourData,
        targetCompletionDate,
        setTargetCompletionDate,
        step4CompletedByUserName,
        step4DateCompleted,
        setStep4DateCompleted,
        step4TargetCompletionDateLabel,
        step4Notes,
        setStep4Notes,
        resetStep4Notes,
        notesResetKey,
        step4NotesLabel,
        runValidate,
        validatorRes,
        step4DateCompletedLabel,
        MemoizedDatePicker,
        handleTargetCompletionDateSubmit,
        handleStepFourComplete,
        showModal,
        modalProps,
        setShowModal,
        cancelModalStep4,
        hasChanges
    };
}
