import React from "react";
import useGetUserFullNameFromId from "../../../../hooks/user.hooks";
import { formatDateForApi, formatDateToMonthDayYear } from "../../../../helpers/utils";
import DatePicker from "../../../UI/USWDS/DatePicker";
import suite from "./suite";
import { useUpdateProcurementTrackerStepMutation } from "../../../../api/opsAPI";
import useAlert from "../../../../hooks/use-alert.hooks";
import useSaveNotes from "../useSaveNotes";

/**
 * @typedef {import("../../../../types/ProcurementTrackerTypes").ProcurementTrackerPreAwardStep} ProcurementTrackerPreAwardStep
 * @typedef {import("../../../../types/UserTypes").SafeUser} SafeUser
 */

/**
 * Custom hook to manage the state and logic for Procurement Tracker Step Five (Pre-Award).
 * @param {ProcurementTrackerPreAwardStep | undefined} stepFiveData - The data for step five of the procurement tracker.
 * @param {Function | undefined} handleSetCompletedStepNumber - Function to set the completed step number.
 * @param {import("../../../../types/UserTypes").SafeUser} [defaultCompletedBy] - Pre-selects this user as Task Completed By.
 * @param {string} [defaultDateCompleted] - Pre-fills Date Completed (MM/DD/YYYY).
 */
export default function useProcurementTrackerStepFive(
    stepFiveData,
    handleSetCompletedStepNumber,
    onDirtyChange = undefined,
    defaultCompletedBy = undefined,
    defaultDateCompleted = ""
) {
    const [isPreAwardComplete, setIsPreAwardComplete] = React.useState(false);
    const [selectedUser, setSelectedUser] = React.useState(/** @type {SafeUser | undefined} */ (defaultCompletedBy));
    // Pre-select the user filling out the tracker; they can still pick someone else.
    React.useEffect(() => {
        if (defaultCompletedBy) setSelectedUser(defaultCompletedBy);
    }, [defaultCompletedBy]);
    const [targetCompletionDate, setTargetCompletionDate] = React.useState("");
    const [step5DateCompleted, setStep5DateCompleted] = React.useState(defaultDateCompleted);
    React.useEffect(() => {
        if (defaultDateCompleted) setStep5DateCompleted(defaultDateCompleted);
    }, [defaultDateCompleted]);
    const [showModal, setShowModal] = React.useState(false);
    const [modalProps, setModalProps] = React.useState({
        heading: "",
        actionButtonText: "",
        secondaryButtonText: "",
        handleConfirm: () => {}
    });
    // A single mutation instance backs both `handleSaveNotes` and
    // `handleStepFiveComplete`, so `isStepPatchInFlight` is true for either
    // in-flight PATCH. Threading it into both the Save Notes editor and the
    // Complete button makes them mutually exclusive, preventing two concurrent
    // PATCHes (a Save Notes landing after Complete could otherwise revert `notes`
    // to a stale value).
    const [patchStepFive, { isLoading: isStepPatchInFlight }] = useUpdateProcurementTrackerStepMutation();
    const { setAlert } = useAlert();

    const step5CompletedByUserName = useGetUserFullNameFromId(stepFiveData?.task_completed_by ?? -1);
    const step5DateCompletedLabel = formatDateToMonthDayYear(stepFiveData?.date_completed ?? "") ?? undefined;
    const step5TargetCompletionDateLabel =
        formatDateToMonthDayYear(stepFiveData?.target_completion_date ?? "") ?? undefined;
    const step5NotesLabel = stepFiveData?.notes;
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
        notes: step5Notes,
        setNotes: setStep5Notes,
        resetNotes: resetStep5Notes,
        notesResetKey,
        handleSaveNotes
    } = useSaveNotes(patchStepFive, stepFiveData?.notes, setAlert);

    const hasChanges = Boolean(
        isPreAwardComplete ||
        (selectedUser?.id && selectedUser.id !== defaultCompletedBy?.id) ||
        targetCompletionDate ||
        (step5DateCompleted && step5DateCompleted !== defaultDateCompleted) ||
        step5Notes.trim() !== (stepFiveData?.notes ?? "").trim()
    );
    React.useEffect(() => {
        onDirtyChange?.(hasChanges);
    }, [hasChanges, onDirtyChange]);

    /**
     * Handles the submission of the target completion date for step five, updating the procurement tracker step with the new date.
     * @param {number} stepId - The ID of the procurement tracker step being updated.
     * @returns {Promise<void>}
     */
    const handleTargetCompletionDateSubmit = async (stepId) => {
        const payload = {
            target_completion_date: formatDateForApi(targetCompletionDate)
        };
        try {
            await patchStepFive({
                stepId,
                data: payload
            }).unwrap();
            setTargetCompletionDate("");
        } catch (error) {
            console.error("Failed to update Procurement Tracker Step 5", error);
            setAlert({
                type: "error",
                heading: "Error",
                message: "There was an error updating the procurement tracker step. Please try again."
            });
        }
    };

    /**
     * Handles the completion of step five, updating the procurement tracker step with completion data.
     * @param {number} stepId - The ID of the procurement tracker step being updated.
     * @returns {Promise<void>}
     */
    const handleStepFiveComplete = async (stepId) => {
        /** @type {Record<string, any>} */
        const payload = {
            status: "COMPLETED",
            task_completed_by: selectedUser?.id,
            date_completed: formatDateForApi(step5DateCompleted),
            notes: step5Notes.trim()
        };

        // Only include target_completion_date if it hasn't been set yet
        if (!stepFiveData?.target_completion_date) {
            payload.target_completion_date = formatDateForApi(targetCompletionDate);
        }

        try {
            await patchStepFive({
                stepId,
                data: payload
            }).unwrap();

            // Trigger accordion behavior to keep steps 5 and 6 open
            if (handleSetCompletedStepNumber) {
                handleSetCompletedStepNumber(5);
            }
        } catch (error) {
            console.error("Failed to complete Procurement Tracker Step 5", error);
            setAlert({
                type: "error",
                heading: "Error",
                message: "There was an error completing the procurement tracker step. Please try again."
            });
        }
    };

    const cancelStepFive = () => {
        suite.reset(); // Clear validation state
        setIsPreAwardComplete(false);
        setSelectedUser(defaultCompletedBy);
        setTargetCompletionDate("");
        setStep5DateCompleted(defaultDateCompleted);
        // No argument: restore the last committed note. Passing the raw
        // stepFiveData?.notes prop would wipe a just-saved note during the window
        // before the invalidation refetch lands.
        resetStep5Notes();
    };

    const cancelModalStep5 = () => {
        setShowModal(true);
        setModalProps({
            heading: "Are you sure you want to cancel this task? Your input will not be saved.",
            actionButtonText: "Cancel Task",
            secondaryButtonText: "Continue Editing",
            handleConfirm: () => {
                cancelStepFive();
            }
        });
    };

    return {
        cancelStepFive,
        handleSaveNotes,
        isStepPatchInFlight,
        isPreAwardComplete,
        setIsPreAwardComplete,
        selectedUser,
        setSelectedUser,
        stepFiveData,
        targetCompletionDate,
        setTargetCompletionDate,
        step5CompletedByUserName,
        step5DateCompleted,
        setStep5DateCompleted,
        step5TargetCompletionDateLabel,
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
        handleStepFiveComplete,
        showModal,
        modalProps,
        setShowModal,
        cancelModalStep5,
        hasChanges
    };
}
