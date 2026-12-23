import React, { useState, useMemo, useCallback } from "react";
import {
    getCurrentProcurementTracker,
    getNextModificationNumber,
    getUsedModificationNumbers,
    getTrackerAwardRecords,
    getTrackerBudgetLines,
    isContractModTracker
} from "../../../helpers/procurementTracker.helpers";
import { flushSync } from "react-dom";
import { useNavigate, useBlocker } from "react-router-dom";
import {
    useGetAgreementAwardHistoryByIdQuery,
    useGetAgreementByIdQuery,
    useGetProcurementTrackersByAgreementIdQuery,
    useUpdateProcurementTrackerStepMutation,
    useGetServicesComponentsListQuery,
    useGetVendorsQuery,
    useUpdateBudgetLineItemMutation
} from "../../../api/opsAPI";
import useGetUserFullNameFromId, { useIsUserBudgetTeam, useIsUserSuperUser } from "../../../hooks/user.hooks";
import useAlert from "../../../hooks/use-alert.hooks";
import { getLocalISODate, formatDateForApi } from "../../../helpers/utils";
import { groupByServicesComponent } from "../../../helpers/budgetLines.helpers";
import { PROCUREMENT_STEP_STATUS } from "../../../components/Agreements/ProcurementTracker/ProcurementTracker.constants";
import DatePicker from "../../../components/UI/USWDS/DatePicker";
import {
    DEFAULT_MODIFICATION_NUMBER,
    getModificationNumberOptions,
    getSeededAwardFields,
    hasAwardFieldChanges,
    hasMissingClins,
    canEditEarlierLineClin
} from "../../../components/Agreements/AwardRequestForm/awardForm.helpers";
import suite from "./RequestAwardApproval.suite";

// Memoize DatePicker outside the hook to avoid recreating on every render
const MemoizedDatePicker = React.memo(DatePicker);

/**
 * Custom hook for the Request Award Approval page
 * @param {number} agreementId - The agreement ID
 * @returns {Object} - Hook state and handlers
 */
export default function useRequestAwardApproval(agreementId) {
    const navigate = useNavigate();
    const { setAlert } = useAlert();
    const [notes, setNotes] = useState("");
    const [submitError, setSubmitError] = useState("");
    const [isSubmitting, setIsSubmitting] = useState(false);

    // Modal state for cancel confirmation and navigation blocking
    const [showModal, setShowModal] = useState(false);
    const [modalProps, setModalProps] = useState({});
    const [isNavigating, setIsNavigating] = useState(false);

    // CLIN assignments (budgetLineId -> clinNumber mapping)
    const [clinAssignments, setClinAssignments] = useState({});

    // Vendor Information fields
    const [selectedVendor, setSelectedVendor] = useState(null); // {id, name, duns}

    // Award Information fields
    const [contractNumber, setContractNumber] = useState("");
    const [awardAmount, setAwardAmount] = useState("");
    const [awardDate, setAwardDate] = useState("");

    // OPS-5892: additional award fields
    const [agreementTitle, setAgreementTitle] = useState("");
    const [modificationNumber, setModificationNumber] = useState(DEFAULT_MODIFICATION_NUMBER);
    const [purchaseOrderNumber, setPurchaseOrderNumber] = useState("");
    const [taskOrderNumber, setTaskOrderNumber] = useState("");
    // Seed-once guard so refetches don't clobber user edits
    const [isSeeded, setIsSeeded] = useState(false);

    // Validation
    const [validationResult, setValidationResult] = useState(suite.get());

    const [updateProcurementTrackerStep] = useUpdateProcurementTrackerStepMutation();
    const [updateBudgetLineItem] = useUpdateBudgetLineItemMutation();

    // Fetch vendors
    const { data: vendors = [], isLoading: isLoadingVendors } = useGetVendorsQuery();

    // Fetch agreement data
    const { data: agreement, isLoading: isLoadingAgreement } = useGetAgreementByIdQuery(agreementId, {
        refetchOnMountOrArgChange: true
    });

    // Fetch procurement tracker data
    const { data: trackersData, isLoading: isLoadingTrackers } = useGetProcurementTrackersByAgreementIdQuery(
        agreementId,
        {
            skip: !agreementId,
            refetchOnMountOrArgChange: true
        }
    );

    // Fetch services components
    const { data: servicesComponents } = useGetServicesComponentsListQuery(agreementId, { skip: !agreementId });

    // Get active tracker and steps
    // The tracker the Procurement Tracker tab shows: the latest contract mod's once there is one (OPS-6513).
    const trackers = trackersData?.data || [];
    const activeTracker = getCurrentProcurementTracker(trackers);
    const step5 = activeTracker?.steps?.find((/** @type {any} */ step) => step.step_number === 5);
    const step6 = activeTracker?.steps?.find((/** @type {any} */ step) => step.step_number === 6);

    // Get project officer names
    const projectOfficerName = useGetUserFullNameFromId(agreement?.project_officer_id);
    const alternateProjectOfficerName = useGetUserFullNameFromId(agreement?.alternate_project_officer_id);

    // Get all budget lines for display
    // Memoized to prevent reference changes on every render
    const allBudgetLines = useMemo(() => agreement?.budget_line_items ?? [], [agreement?.budget_line_items]);

    // Every line is shown, but only the lines this award covers need a CLIN: a contract mod's own
    // lines (OPS-6513), or every line for the initial award.
    const awardBudgetLines = useMemo(
        () => getTrackerBudgetLines(activeTracker, allBudgetLines),
        [activeTracker, allBudgetLines]
    );
    const hasMissingCLINs = useMemo(
        () => hasMissingClins(awardBudgetLines, clinAssignments),
        [awardBudgetLines, clinAssignments]
    );
    // On a contract mod's award, anyone can add or edit CLINs on the mod's own lines. The
    // agreement's earlier lines are limited: see canEditEarlierLineClin (OPS-6513).
    const awardBudgetLineIds = useMemo(() => new Set(awardBudgetLines.map((line) => line.id)), [awardBudgetLines]);
    const isBudgetTeam = useIsUserBudgetTeam();
    const isSuperUser = useIsUserSuperUser();
    const canEditPriorClin = useCallback(
        (/** @type {{ status: string }} */ line) => canEditEarlierLineClin(line, { isBudgetTeam, isSuperUser }),
        [isBudgetTeam, isSuperUser]
    );

    // Group all budget lines by services component for display
    // Memoized to avoid expensive re-computation on every render
    const groupedBudgetLinesByServicesComponent = useMemo(
        () => groupByServicesComponent(allBudgetLines, servicesComponents || []),
        [allBudgetLines, servicesComponents]
    );

    // Create a lookup map for services components to avoid repeated array searches
    // Each component in the map is indexed by its grouping label
    const servicesComponentLookup = useMemo(() => {
        if (!servicesComponents) return new Map();
        return new Map(
            servicesComponents.map((sc) => {
                const scGroupingLabel = sc.sub_component ? `${sc.number}-${String(sc.sub_component)}` : `${sc.number}`;
                return [scGroupingLabel, sc];
            })
        );
    }, [servicesComponents]);

    // Check if Step 5 is completed (prerequisite)
    const isStep5Completed = step5?.status === PROCUREMENT_STEP_STATUS.COMPLETED;

    // Warning is shown only while approval is pending (requested but not yet approved or declined).
    // Once Budget Team approves, the warning should disappear.
    const hasApprovalBeenRequested =
        step6?.approval_requested === true && (!step6?.approval_status || step6?.approval_status === "PENDING");

    // Block re-submission once the award has been approved by Budget Team
    const isApprovalApproved = step6?.approval_status === "APPROVED";

    // Check if any BLI is in review status
    const hasBLIInReview = agreement?.budget_line_items?.some((/** @type {any} */ bli) => bli.in_review) ?? false;

    const isLoading = isLoadingAgreement || isLoadingTrackers || isLoadingVendors;

    // OPS-5892: baseline for the four additional award fields. Seeded from a prior step 6
    // submission when one exists — a declined request keeps its values, so a COR resubmitting does
    // not have to re-enter the PO # / Task Order # — and otherwise from the agreement name and the
    // "Base" default. Shared with hasChanged so a pristine form never trips the blocker.
    // A contract mod's award starts on the next Modification #, never "Base" (OPS-6513).
    const isContractModAward = isContractModTracker(activeTracker);
    // A contract mod's own Modification Date, # and Total for the agreement details (OPS-6513).
    const { data: awardHistory } = useGetAgreementAwardHistoryByIdQuery(agreementId, {
        skip: !agreementId || !isContractModAward
    });
    const { awardRecord, modificationRecord } = getTrackerAwardRecords(awardHistory, activeTracker);
    const defaultModificationNumber = isContractModAward
        ? getNextModificationNumber(trackers, activeTracker)
        : DEFAULT_MODIFICATION_NUMBER;
    const modificationNumberOptions = getModificationNumberOptions(isContractModAward);
    // P numbers the agreement's other mods already used: listed but not selectable (OPS-6513).
    const usedModificationNumbers = getUsedModificationNumbers(trackers, activeTracker);
    const seededAwardFields = useMemo(
        () => getSeededAwardFields(step6, agreement, defaultModificationNumber),
        [step6, agreement, defaultModificationNumber]
    );

    // Seed once. Guard with isSeeded so a refetch never clobbers the user's edits, and wait for the
    // tracker query so a first render without step6 does not seed the fallbacks prematurely.
    React.useEffect(() => {
        if (isSeeded || !agreement || isLoadingTrackers) return;
        setAgreementTitle(seededAwardFields.agreementTitle);
        setModificationNumber(seededAwardFields.modificationNumber);
        setPurchaseOrderNumber(seededAwardFields.purchaseOrderNumber);
        setTaskOrderNumber(seededAwardFields.taskOrderNumber);
        setIsSeeded(true);
    }, [isSeeded, agreement, isLoadingTrackers, seededAwardFields]);

    /**
     * Track if any changes have been made to the form.
     * Pre-filled/defaulted fields (agreement title, modification #, PO #, Task Order #) must be
     * compared against their seeded/default values — never against "" — otherwise the blocker
     * fires on a pristine form.
     */
    const hasChanged = useMemo(() => {
        return (
            notes.trim() !== "" ||
            selectedVendor !== null ||
            contractNumber.trim() !== "" ||
            awardAmount !== "" ||
            awardDate !== "" ||
            hasAwardFieldChanges(
                { agreementTitle, modificationNumber, purchaseOrderNumber, taskOrderNumber },
                seededAwardFields
            ) ||
            Object.keys(clinAssignments).length > 0
        );
    }, [
        notes,
        selectedVendor,
        contractNumber,
        awardAmount,
        awardDate,
        agreementTitle,
        modificationNumber,
        purchaseOrderNumber,
        taskOrderNumber,
        seededAwardFields,
        clinAssignments
    ]);

    /**
     * Navigation blocker - prevents accidental navigation when there are unsaved changes
     */
    const blocker = useBlocker(
        ({ currentLocation, nextLocation }) =>
            !isNavigating && hasChanged && currentLocation.pathname !== nextLocation.pathname
    );

    // Handle blocker state changes
    React.useEffect(() => {
        if (blocker.state === "blocked") {
            setShowModal(true);
            setModalProps({
                heading: "Are you sure you want to cancel your award request? Your progress will not be saved.",
                actionButtonText: "Cancel Award",
                secondaryButtonText: "Continue editing",
                handleConfirm: () => {
                    setShowModal(false);
                    flushSync(() => {
                        setIsNavigating(true);
                    });
                    blocker.proceed?.();
                },
                closeModal: () => {
                    setShowModal(false);
                    blocker.reset?.();
                }
            });
        }
    }, [blocker.state, blocker]);

    /**
     * Run validation for a specific field
     */
    const runValidate = (fieldName, value) => {
        suite.run({ [fieldName]: value, isContractMod: isContractModAward }, fieldName);
        setValidationResult(suite.get());
    };

    /**
     * Handle form submission - request award approval
     */
    const handleSubmit = async () => {
        if (!step6?.id) {
            setSubmitError("Step 6 not found for this agreement.");
            return;
        }

        // Run validation on all fields before submitting
        const allData = {
            isContractMod: isContractModAward,
            vendor: selectedVendor?.id,
            contractNumber,
            awardAmount,
            awardDate,
            agreementTitle,
            modificationNumber,
            purchaseOrderNumber,
            taskOrderNumber
        };
        suite.run(allData);
        const finalValidation = suite.get();

        if (finalValidation.hasErrors()) {
            setValidationResult(finalValidation);
            setSubmitError("Please correct the errors in the form before submitting.");
            return;
        }

        setIsSubmitting(true);
        setSubmitError("");

        try {
            // First, update all CLIN assignments for budget lines
            const clinUpdatePromises = Object.entries(clinAssignments).map(([budgetLineId, clinNumber]) =>
                updateBudgetLineItem({
                    id: parseInt(budgetLineId),
                    data: { clin_id: clinNumber }
                }).unwrap()
            );

            // Wait for all CLIN updates to complete
            if (clinUpdatePromises.length > 0) {
                await Promise.all(clinUpdatePromises);
            }

            // Then request award approval
            await updateProcurementTrackerStep({
                stepId: step6.id,
                data: {
                    approval_requested: true,
                    approval_requested_date: getLocalISODate(),
                    requestor_notes: notes.trim() || null,
                    award_amount: parseFloat(awardAmount),
                    award_date: formatDateForApi(awardDate),
                    modification_number: modificationNumber,
                    // A contract mod's form doesn't ask for these, so they're left as they are (OPS-6513).
                    ...(isContractModAward
                        ? {}
                        : {
                              vendor_id: selectedVendor?.id,
                              contract_number: contractNumber.trim(),
                              agreement_title: agreementTitle.trim(),
                              purchase_order_number: purchaseOrderNumber.trim(),
                              task_order_number: taskOrderNumber.trim()
                          })
                }
            }).unwrap();

            // Allow navigation after successful submission
            // Use flushSync to ensure state update completes before navigation
            flushSync(() => {
                setIsNavigating(true);
            });
            setAlert({
                type: "success",
                // A contract mod's copy follows its Pre-Award alerts, with Award in the wording (OPS-6513).
                heading: isContractModAward
                    ? "Agreement Modification Sent to Award Approval"
                    : "Agreement Sent to Award Approval",
                message: isContractModAward
                    ? "This agreement modification has been successfully sent to the Budget Team to review. Once approved, the Executing Budget Lines will change to Obligated status and the Agreement Modification will be Awarded."
                    : "This agreement has been successfully sent to the Budget Team to review. Once approved, the Executing Budget Lines will change to Obligated status and the Agreement will be Awarded.",
                redirectUrl: `/agreements/${agreementId}/procurement-tracker`
            });
        } catch (error) {
            console.error("Failed to request award approval:", error);
            setSubmitError(error?.data?.message || "Failed to request award approval. Please try again.");
            setIsSubmitting(false);
        }
    };

    /**
     * Handle cancel - show confirmation modal before navigating away
     */
    const handleCancel = () => {
        setShowModal(true);
        setModalProps({
            heading: "Are you sure you want to cancel your award request? Your progress will not be saved.",
            actionButtonText: "Cancel Award",
            secondaryButtonText: "Continue editing",
            handleConfirm: () => {
                setShowModal(false);
                setIsNavigating(true);
                navigate(-1);
            },
            closeModal: () => {
                setShowModal(false);
            }
        });
    };

    return {
        agreement,
        isLoading,
        isContractModAward,
        awardRecord,
        modificationRecord,
        notes,
        setNotes,
        handleSubmit,
        handleCancel,
        submitError,
        isSubmitting,
        hasApprovalBeenRequested,
        isApprovalApproved,
        hasBLIInReview,
        isStep5Completed,
        projectOfficerName,
        alternateProjectOfficerName,
        allBudgetLines,
        servicesComponents,
        servicesComponentLookup,
        groupedBudgetLinesByServicesComponent,
        vendors,
        selectedVendor,
        setSelectedVendor,
        contractNumber,
        setContractNumber,
        awardAmount,
        setAwardAmount,
        awardDate,
        setAwardDate,
        agreementTitle,
        setAgreementTitle,
        modificationNumber,
        modificationNumberOptions,
        usedModificationNumbers,
        setModificationNumber,
        purchaseOrderNumber,
        setPurchaseOrderNumber,
        taskOrderNumber,
        setTaskOrderNumber,
        runValidate,
        validationResult,
        MemoizedDatePicker,
        clinAssignments,
        setClinAssignments,
        hasMissingCLINs,
        awardBudgetLineIds,
        canEditPriorClin,
        showModal,
        setShowModal,
        modalProps
    };
}
