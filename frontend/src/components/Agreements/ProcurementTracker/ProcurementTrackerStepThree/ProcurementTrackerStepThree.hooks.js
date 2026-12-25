import React from "react";
import useGetUserFullNameFromId from "../../../../hooks/user.hooks";
import { formatDateForApi, formatDateToMonthDayYear } from "../../../../helpers/utils";
import DatePicker from "../../../UI/USWDS/DatePicker";
import suite from "./suite";
import { useUpdateProcurementTrackerStepMutation } from "../../../../api/opsAPI";
import useAlert from "../../../../hooks/use-alert.hooks";
import useSaveNotes from "../useSaveNotes";

/**
 * @typedef {import("../../../../types/ProcurementTrackerTypes").ProcurementTrackerSolicitationStep} ProcurementTrackerSolicitationStep
 */

/**
 * Custom hook to manage the state and logic for Procurement Tracker Step Three.
 * @param {ProcurementTrackerSolicitationStep | undefined} stepThreeData - The data for step three of the procurement tracker.
 * @param {Function} handleSetCompletedStepNumber - Callback to update completed step state.
 * @param {import("../../../../types/UserTypes").SafeUser} [defaultCompletedBy] - Pre-selects this user as Task Completed By.
 * @param {string} [defaultDateCompleted] - Pre-fills Date Completed (MM/DD/YYYY).
 */
export default function useProcurementTrackerStepThree(
    stepThreeData,
    handleSetCompletedStepNumber,
    onDirtyChange = undefined,
    defaultCompletedBy = undefined,
    defaultDateCompleted = ""
) {
    const [selectedUser, setSelectedUser] = React.useState(defaultCompletedBy ?? {});
    // Pre-select the user filling out the tracker; they can still pick someone else.
    React.useEffect(() => {
        if (defaultCompletedBy) setSelectedUser(defaultCompletedBy);
    }, [defaultCompletedBy]);
    // The suite is shared by every tracker; clear it on unmount so an error left on one
    // agreement can't disable Complete on the next, where its field may be hidden.
    React.useEffect(() => () => suite.reset(), []);
    const [step3DateCompleted, setStep3DateCompleted] = React.useState(defaultDateCompleted);
    React.useEffect(() => {
        if (defaultDateCompleted) setStep3DateCompleted(defaultDateCompleted);
    }, [defaultDateCompleted]);
    const [solicitationPeriodStartDate, setSolicitationPeriodStartDate] = React.useState("");
    const [solicitationPeriodEndDate, setSolicitationPeriodEndDate] = React.useState("");
    const [isSolicitationClosed, setIsSolicitationClosed] = React.useState(false);
    const [showModal, setShowModal] = React.useState(false);
    const [modalProps, setModalProps] = React.useState({});
    // A single mutation instance backs both `handleSaveNotes` and
    // `handleStep3Complete`, so `isStepPatchInFlight` is true for either in-flight
    // PATCH. Threading it into both the Save Notes editor and the Complete button
    // makes them mutually exclusive, preventing two concurrent PATCHes (a Save
    // Notes landing after Complete could otherwise revert `notes` to a stale value).
    const [patchStepThree, { isLoading: isStepPatchInFlight }] = useUpdateProcurementTrackerStepMutation();
    const { setAlert } = useAlert();

    // @ts-expect-error - These functions handle undefined values gracefully
    const step3CompletedByUserName = useGetUserFullNameFromId(stepThreeData?.task_completed_by);
    // @ts-expect-error - These functions handle undefined values gracefully
    const step3DateCompletedLabel = formatDateToMonthDayYear(stepThreeData?.date_completed);
    // @ts-expect-error - These functions handle undefined values gracefully
    const solicitationStartDateLabel = formatDateToMonthDayYear(stepThreeData?.solicitation_period_start_date);
    // @ts-expect-error - These functions handle undefined values gracefully
    const solicitationEndDateLabel = formatDateToMonthDayYear(stepThreeData?.solicitation_period_end_date);
    const step3NotesLabel = stepThreeData?.notes;
    const MemoizedDatePicker = React.memo(DatePicker);

    /**
     * @param {string} name
     * @param {any} value
     */
    const runValidate = (name, value, overrides = {}) => {
        suite.run(
            {
                users: selectedUser?.id,
                dateCompleted: step3DateCompleted,
                solicitationPeriodStartDate,
                solicitationPeriodEndDate,
                notes: step3Notes,
                ...overrides,
                [name]: value
            },
            name
        );
    };

    let validatorRes = suite.get();

    const {
        notes: step3Notes,
        setNotes: setStep3Notes,
        resetNotes: resetStep3Notes,
        notesResetKey,
        handleSaveNotes
    } = useSaveNotes(patchStepThree, stepThreeData?.notes, setAlert);

    const hasChanges = Boolean(
        (selectedUser?.id && selectedUser.id !== defaultCompletedBy?.id) ||
        (step3DateCompleted && step3DateCompleted !== defaultDateCompleted) ||
        solicitationPeriodStartDate ||
        solicitationPeriodEndDate ||
        isSolicitationClosed ||
        step3Notes.trim() !== (stepThreeData?.notes ?? "").trim()
    );
    React.useEffect(() => {
        onDirtyChange?.(hasChanges);
    }, [hasChanges, onDirtyChange]);

    const cancelStep3 = () => {
        setIsSolicitationClosed(false);
        setSolicitationPeriodStartDate("");
        setSolicitationPeriodEndDate("");
        setSelectedUser(defaultCompletedBy ?? {});
        setStep3DateCompleted(defaultDateCompleted);
        // No argument: restore the last committed note. Passing the raw
        // stepThreeData?.notes prop would wipe a just-saved note during the window
        // before the invalidation refetch lands.
        resetStep3Notes();
        suite.reset();
    };

    const cancelModalStep3 = () => {
        setShowModal(true);
        setModalProps({
            heading: "Are you sure you want to cancel this task? Your input will not be saved.",
            actionButtonText: "Cancel Task",
            secondaryButtonText: "Continue Editing",
            handleConfirm: () => {
                cancelStep3();
            }
        });
    };

    /**
     * Handles the submission of the solicitation period dates for step three, updating the procurement tracker step with the new dates.
     * @param {number} stepId - The ID of the procurement tracker step being updated.
     * @returns {Promise<void>}
     */
    const handleSolicitationDatesSubmit = async (stepId) => {
        const payload = {
            solicitation_period_start_date: formatDateForApi(solicitationPeriodStartDate),
            solicitation_period_end_date: formatDateForApi(solicitationPeriodEndDate)
        };
        try {
            await patchStepThree({
                stepId,
                data: payload
            }).unwrap();
            setSolicitationPeriodStartDate("");
            setSolicitationPeriodEndDate("");
            console.log("Procurement Tracker Step 3 solicitation dates updated");
        } catch (error) {
            console.error("Failed to update Procurement Tracker Step 3 solicitation dates", error);
            setAlert({
                type: "error",
                heading: "Error",
                message: "There was an error updating the solicitation period dates. Please try again."
            });
        }
    };

    const handleStep3Complete = async (stepId) => {
        const payload = {
            status: "COMPLETED",
            task_completed_by: selectedUser.id,
            date_completed: formatDateForApi(step3DateCompleted),
            notes: step3Notes.trim()
        };

        // Only include solicitation dates if they haven't been saved yet
        if (solicitationPeriodStartDate && !stepThreeData?.solicitation_period_start_date) {
            payload.solicitation_period_start_date = formatDateForApi(solicitationPeriodStartDate);
        }
        if (solicitationPeriodEndDate && !stepThreeData?.solicitation_period_end_date) {
            payload.solicitation_period_end_date = formatDateForApi(solicitationPeriodEndDate);
        }

        try {
            await patchStepThree({
                stepId,
                data: payload
            }).unwrap();
            console.log("Procurement Tracker Step 3 Updated");

            // Trigger accordion behavior to keep steps 3 and 4 open (if step 4 exists)
            if (handleSetCompletedStepNumber) {
                handleSetCompletedStepNumber(3);
            }
        } catch (error) {
            console.error("Failed to update Procurement Tracker Step 3", error);
            setAlert({
                type: "error",
                heading: "Error",
                message: "There was an error updating the procurement tracker step. Please try again."
            });
        }
    };

    return {
        selectedUser,
        setSelectedUser,
        stepThreeData,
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
        handleStep3Complete,
        hasChanges
    };
}
