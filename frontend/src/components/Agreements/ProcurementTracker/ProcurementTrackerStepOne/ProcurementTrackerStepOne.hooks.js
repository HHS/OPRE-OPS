import React from "react";
import { useUpdateProcurementTrackerStepMutation } from "../../../../api/opsAPI";
import { formatDateForApi, formatDateToMonthDayYear } from "../../../../helpers/utils";
import DatePicker from "../../../UI/USWDS/DatePicker";
import useGetUserFullNameFromId from "../../../../hooks/user.hooks";
import suite from "./suite";
import useAlert from "../../../../hooks/use-alert.hooks";
import useSaveNotes from "../useSaveNotes";

/**
 * @typedef {import("../../../../types/ProcurementTrackerTypes").ProcurementTrackerAcquisitionPlanningStep} ProcurementTrackerAcquisitionPlanningStep
 */

/**
 * Custom hook to manage the state and logic for Procurement Tracker Step One.
 * @param {ProcurementTrackerAcquisitionPlanningStep | undefined} stepOneData - The data for step one of the procurement tracker.
 * @param {(step: number) => void} handleSetCompletedStepNumber - Function to set the completed step number.
 * @param {boolean} isEditable - Whether the current user can edit the agreement.
 * @param {import("../../../../types/UserTypes").SafeUser} [defaultCompletedBy] - Pre-selects this user as Task Completed By.
 * @param {string} [defaultDateCompleted] - Pre-fills Date Completed (MM/DD/YYYY).
 */
export default function useProcurementTrackerStepOne(
    stepOneData,
    handleSetCompletedStepNumber,
    isEditable = true,
    onDirtyChange = undefined,
    defaultCompletedBy = undefined,
    defaultDateCompleted = ""
) {
    const [isPreSolicitationPackageSent, setIsPreSolicitationPackageSent] = React.useState(false);
    const [selectedUser, setSelectedUser] = React.useState(defaultCompletedBy ?? {});
    // Pre-select the user filling out the tracker; they can still pick someone else.
    React.useEffect(() => {
        if (defaultCompletedBy) setSelectedUser(defaultCompletedBy);
    }, [defaultCompletedBy]);
    const [step1DateCompleted, setStep1DateCompleted] = React.useState(defaultDateCompleted);
    React.useEffect(() => {
        if (defaultDateCompleted) setStep1DateCompleted(defaultDateCompleted);
    }, [defaultDateCompleted]);
    // A single mutation instance backs both `handleSaveNotes` and
    // `handleStep1Complete`, so `isStepPatchInFlight` is true for either in-flight
    // PATCH. Threading it into both the Save Notes editor and the Complete button
    // makes them mutually exclusive, preventing two concurrent PATCHes (a Save
    // Notes landing after Complete could otherwise revert `notes` to a stale value).
    const [patchStepOne, { isLoading: isStepPatchInFlight }] = useUpdateProcurementTrackerStepMutation();
    const [showModal, setShowModal] = React.useState(false);
    const [modalProps, setModalProps] = React.useState({
        heading: "",
        actionButtonText: "",
        secondaryButtonText: "",
        handleConfirm: () => {}
    });

    const step1CompletedByUserName = useGetUserFullNameFromId(stepOneData?.task_completed_by ?? -1);
    const step1DateCompletedLabel = formatDateToMonthDayYear(stepOneData?.date_completed ?? "");
    const step1NotesLabel = stepOneData?.notes;
    const { setAlert } = useAlert();
    const MemoizedDatePicker = React.memo(DatePicker);
    const runValidate = (name, value) => {
        suite.run({ ...{ [name]: value } }, name);
    };

    let validatorRes = suite.get();

    const {
        notes: step1Notes,
        setNotes: setStep1Notes,
        resetNotes: resetStep1Notes,
        notesResetKey,
        handleSaveNotes
    } = useSaveNotes(patchStepOne, stepOneData?.notes, setAlert);

    const hasChanges = Boolean(
        isPreSolicitationPackageSent ||
        (selectedUser?.id && selectedUser.id !== defaultCompletedBy?.id) ||
        (step1DateCompleted && step1DateCompleted !== defaultDateCompleted) ||
        step1Notes.trim() !== (stepOneData?.notes ?? "").trim()
    );
    React.useEffect(() => {
        onDirtyChange?.(hasChanges);
    }, [hasChanges, onDirtyChange]);

    const handleStep1Complete = async (stepId) => {
        const payload = {
            status: "COMPLETED",
            task_completed_by: selectedUser.id,
            date_completed: formatDateForApi(step1DateCompleted),
            notes: step1Notes.trim()
        };

        try {
            await patchStepOne({
                stepId,
                data: payload
            }).unwrap();
            handleSetCompletedStepNumber(1);
            console.log("Procurement Tracker Step 1 Updated");
        } catch (error) {
            console.error("Failed to update Procurement Tracker Step 1", error);
            setAlert({
                type: "error",
                heading: "Error",
                message: "There was an error updating the procurement tracker step. Please try again."
            });
        }
    };
    const cancelStep1 = () => {
        setIsPreSolicitationPackageSent(false);
        setSelectedUser(defaultCompletedBy ?? {});
        setStep1DateCompleted(defaultDateCompleted);
        // No argument: restore the last committed note. Passing the raw
        // stepOneData?.notes prop would wipe a just-saved note during the window
        // before the invalidation refetch lands.
        resetStep1Notes();
        suite.reset();
    };
    const cancelModalStep1 = () => {
        setShowModal(true);
        setModalProps({
            heading: "Are you sure you want to cancel this task? Your input will not be saved.",
            actionButtonText: "Cancel Task",
            secondaryButtonText: "Continue Editing",
            handleConfirm: () => {
                cancelStep1();
            }
        });
    };

    const disableStep1Buttons =
        !isEditable || !isPreSolicitationPackageSent || !selectedUser?.id || !step1DateCompleted || isStepPatchInFlight;

    return {
        isPreSolicitationPackageSent,
        setIsPreSolicitationPackageSent,
        selectedUser,
        setSelectedUser,
        step1DateCompleted,
        setStep1DateCompleted,
        MemoizedDatePicker,
        step1Notes,
        setStep1Notes,
        resetStep1Notes,
        notesResetKey,
        handleStep1Complete,
        handleSaveNotes,
        isStepPatchInFlight,
        cancelModalStep1,
        disableStep1Buttons,
        step1CompletedByUserName,
        step1DateCompletedLabel,
        step1NotesLabel,
        modalProps,
        showModal,
        setShowModal,
        runValidate,
        validatorRes,
        hasChanges
    };
}
