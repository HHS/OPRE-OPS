import React from "react";
import { BLI_STATUS } from "../../helpers/budgetLines.helpers";
import { getServiceComponentGroupingLabel } from "../../helpers/servicesComponent.helpers";
import { formatDateForApi, formatDateForScreen } from "../../helpers/utils";
import useAlert from "../../hooks/use-alert.hooks";
import { useEditAgreement, useEditAgreementDispatch } from "../Agreements/AgreementEditor/AgreementEditorContext.hooks";
import { isDeletionRoutedToApproval } from "../BudgetLineItems/CreateBLIsAndSCs/CreateBLIsAndSCs.helpers";
import { initialFormData } from "./ServicesComponents.constants";
import { formatServiceComponent } from "./ServicesComponents.helpers";
import popValidationSuite from "./ServicesComponentForm/popValidationSuite";

const POP_CONFIRMATION_MESSAGE =
    "Changing the Period of Performance dates will alter the agreement’s Period of Performance. Some budget lines will need an updated Obligate By Date to fit within the new timeframe. Do you want to continue updating this services component?";

// Mirrors the backend's block (OPS-3268): the SC->BLI link is ON DELETE SET NULL, so deleting the SC
// would silently unlink lines that are on the contract.
const HAS_EXECUTING_BUDGET_LINES_MESSAGE =
    "This services component has Executing or Obligated budget lines. Move them to another services component before deleting it.";

// Mirrors the backend's block (_check_no_in_review_budget_lines): deleting the SC would unassign a
// budget line that has a pending change request, changing what the Division Director is reviewing.
const HAS_IN_REVIEW_BUDGET_LINES_MESSAGE =
    "This services component has a budget line in review. Wait for the review to be decided before deleting it.";

// Mirrors the backend's block (OPS-3268, _check_not_in_review_modification): the backend rejects
// deleting an SC with ANY linked budget line locked by a submitted, undecided Modified-LOE
// contract-modification request, regardless of which lines the user chooses to hard-delete. Excluding
// just that line from the delete set (below) isn't enough -- the SC delete itself still 400s while
// the lock holds, so the whole action must be blocked proactively, the same as Executing/Obligated.
const HAS_LOCKED_BUDGET_LINES_MESSAGE =
    "This services component has a budget line locked by a pending contract modification. Wait for that modification to be decided before deleting it.";

// Delete-modal copy per design (Figma "Delete SC Modal"). Each shows the same message whether or not
// deleting the SC also changes the agreement's Period of Performance.
const DRAFT_OR_PLANNED_DELETE_HEADING =
    "This services component contains budget lines.\n\nIf you keep the budget lines, you will need to assign them to a new services component, and update the obligate by dates.\n\nDo you want to keep or delete them?";
const OBE_AND_OTHER_DELETE_HEADING =
    "This services component contains budget lines.\n\nIf you keep the budget lines, you will need to assign them to a new services component, and update the obligate by dates. Budget lines with an OBE status will be kept automatically.\n\nDo you want to keep or delete the other budget lines?";
const OBE_ONLY_DELETE_HEADING =
    "This services component contains budget lines with OBE status which will be kept automatically.\n\nDo you want to continue?";

const POP_DELETE_CONFIRMATION_MESSAGE =
    "Deleting this Services Component will alter the agreement’s overall Period of Performance. Some budget lines will need an updated Obligate By Date to fit within the new timeframe. Do you want to continue deleting this services component?";

/**
 * @param {number} agreementId - The ID of the agreement.
 * @param { 'NON_SEVERABLE' | 'SEVERABLE'} serviceRequirementType - The type of service requirement.
 * @param {string} continueBtnText - The text to display on the "Continue" button.
 * @param {Function} setHasUnsavedChanges - Function to mark the parent form dirty.
 * @param {import('vest').Suite<any, any>} [scFormSuite] - Vest suite for the SC form's required fields.
 * @param {import('../../types/BudgetLineTypes').BudgetLine[]} [nonDraftBudgetLines] - Non-draft BLIs used by the PoP validation suite.
 * @param {import('../../types/BudgetLineTypes').BudgetLine[]} [allBudgetLines] - Every BLI on the agreement (including Draft), used to decide delete behavior for an SC's own budget lines (OPS-3268).
 * @param {boolean} [isSuperUser] - Whether the acting user is a super user (OPS-3268: affects whether a Planned/Executing line's deletion is immediate or approval-routed).
 * @param {boolean} [tracksContractModifications] - Whether the agreement is Awarded and tracked (OPS-3072/OPS-3268): also makes a Planned/Executing line's deletion immediate.
 */
const useServicesComponents = (
    agreementId,
    serviceRequirementType,
    continueBtnText,
    setHasUnsavedChanges,
    scFormSuite,
    nonDraftBudgetLines = [],
    allBudgetLines = [],
    isSuperUser = false,
    tracksContractModifications = false
) => {
    const [serviceTypeReq, setServiceTypeReq] = React.useState(serviceRequirementType);
    const [formData, setFormData] = React.useState(initialFormData);
    const [showModal, setShowModal] = React.useState(false);
    const [modalProps, setModalProps] = React.useState({
        heading: "",
        actionButtonText: "",
        secondaryButtonText: "",
        handleConfirm: () => {}
    });
    const [formKey, setFormKey] = React.useState(Date.now());
    // Bumped only when performDelete actually runs, so the component's focus-restoration effect
    // can tell "the user just deleted an SC" apart from any other reason services_components might
    // shrink (e.g. a save failure reseeding it back to the server's shorter list) -- OPS-3268.
    const [deleteCount, setDeleteCount] = React.useState(0);
    const { setAlert } = useAlert();

    const dispatch = useEditAgreementDispatch();
    const { services_components: servicesComponents } = useEditAgreement() || {};

    // Reset the PoP validation suite on mount and unmount so a stale result from a
    // previous agreement or SC never carries over into this session. (mirrors issue #5894)
    React.useEffect(() => {
        popValidationSuite.reset();
        return () => {
            popValidationSuite.reset();
        };
    }, []);

    // Merge the live form dates into allServicesComponents so the suite always sees the
    // current period values — context only updates after dispatch. In "edit" mode this means
    // patching the matching SC's dates; in "add" mode the new SC doesn't exist in context yet,
    // so it must be appended, or the suite sees only the already-saved SCs.
    const allServicesComponentsForSuite = React.useMemo(() => {
        const existing = servicesComponents ?? [];
        if (formData.mode === "add") {
            return [
                ...existing,
                {
                    number: formData.number,
                    period_start: formatDateForApi(formData.popStartDate),
                    period_end: formatDateForApi(formData.popEndDate)
                }
            ];
        }
        if (formData.mode !== "edit") return existing;
        return existing.map((sc) => {
            if (sc.number !== formData.number) return sc;
            return {
                ...sc,
                period_start: formatDateForApi(formData.popStartDate) ?? sc.period_start,
                period_end: formatDateForApi(formData.popEndDate) ?? sc.period_end
            };
        });
    }, [servicesComponents, formData.mode, formData.number, formData.popStartDate, formData.popEndDate]);

    /**
     * Persists the current form data (add or edit), fires the success alert, and
     * resets the form. Runs unconditionally once the caller has decided the save
     * should proceed — either because the PoP check passed, or because the user
     * confirmed the "Continue with Updates" modal.
     */
    const performSave = () => {
        setFormKey(Date.now());
        let formattedDisplayTitle = formatServiceComponent(formData.number, Boolean(formData.optional), serviceTypeReq);
        let newFormData = {
            agreement_id: agreementId,
            number: Number(formData.number),
            optional: Boolean(formData.optional),
            description: formData.description,
            period_start: formatDateForApi(formData.popStartDate),
            period_end: formatDateForApi(formData.popEndDate),
            display_title: formattedDisplayTitle
        };

        if (formData.mode === "add") {
            dispatch({
                type: "ADD_SERVICES_COMPONENT",
                payload: newFormData
            });
            setHasUnsavedChanges(true);
            setFormData(initialFormData);
            setFormKey(Date.now());
            setAlert({
                type: "success",
                message: `${formattedDisplayTitle} has been successfully added. When you're done editing, click ${continueBtnText} below.`,
                isCloseable: false,
                isToastMessage: true
            });
        }
        if (formData.mode === "edit") {
            newFormData.has_changed = true;
            dispatch({
                type: "UPDATE_SERVICES_COMPONENT",
                payload: { ...formData, ...newFormData }
            });
            setHasUnsavedChanges(true);
            setFormData(initialFormData);
            setFormKey(Date.now());
            setAlert({
                type: "success",
                message: `${formattedDisplayTitle} has been successfully updated. When you're done editing, click ${continueBtnText} below.`,
                isCloseable: false,
                isToastMessage: true
            });
        }
    };

    const handleSubmit = (e) => {
        e.preventDefault();
        if (scFormSuite?.get()?.hasErrors()) return;

        const popCheck = popValidationSuite.run({
            mode: formData.mode,
            allServicesComponents: allServicesComponentsForSuite,
            nonDraftBudgetLines
        });

        if (popCheck.hasErrors()) {
            setShowModal(true);
            setModalProps({
                heading: POP_CONFIRMATION_MESSAGE,
                actionButtonText: "Continue with Updates",
                secondaryButtonText: "Cancel",
                handleConfirm: () => {
                    setShowModal(false);
                    performSave();
                }
            });
            return;
        }

        performSave();
    };

    /**
     * Dispatches the deletion, fires the success alert, and resets the form. Runs
     * unconditionally once the caller has decided the delete should proceed — either
     * because there was no PoP conflict, or because the user confirmed the PoP-impact modal
     * or the Draft/Planned budget-line choice modal.
     *
     * Deleting the chosen budget lines first (OPS-3268 UX feedback item) matters: the SC delete's
     * own reconciliation only unassigns whatever budget lines are still linked to it, so by the
     * time it runs, only the ones NOT passed here (e.g. OBE lines, which are always kept) are left
     * to unassign.
     * @param {object} selectedServicesComponent
     * @param {import('../../types/BudgetLineTypes').BudgetLine[]} [budgetLinesToDelete]
     */
    const performDelete = (selectedServicesComponent, budgetLinesToDelete = []) => {
        budgetLinesToDelete.forEach((budgetLine) => {
            dispatch({
                type: "DELETE_BUDGET_LINE_ITEM",
                payload: budgetLine
            });
        });
        dispatch({
            type: "DELETE_SERVICE_COMPONENT",
            payload: selectedServicesComponent
        });
        setHasUnsavedChanges(true);
        setShowModal(false);
        setFormKey(Date.now());
        setDeleteCount((count) => count + 1);
        popValidationSuite.reset();
        setFormData(initialFormData);

        // A Planned/Executing line isn't always hard-deleted immediately (OPS-3072/OPS-3268): for a
        // non-superuser on an agreement that isn't Awarded+tracked, deleting it instead queues a
        // deletion change request and leaves the line intact (now unassigned, once the SC above is
        // gone). Say so accurately rather than claiming every chosen line was deleted.
        const pendingApproval = budgetLinesToDelete.filter((budgetLine) =>
            isDeletionRoutedToApproval(budgetLine, isSuperUser, tracksContractModifications)
        );
        const hardDeletedCount = budgetLinesToDelete.length - pendingApproval.length;

        // Short on purpose: this is a timed toast, and the line's own status tag already shows
        // "In Review" once the page reflects it -- no need to restate that detail here.
        const pendingApprovalClause = () => {
            const plural = pendingApproval.length > 1;
            return plural
                ? `${pendingApproval.length} budget lines' deletions are pending Division Director approval`
                : "1 budget line's deletion is pending Division Director approval";
        };

        let message;
        if (hardDeletedCount > 0 && pendingApproval.length > 0) {
            // Mixed choice (e.g. a Draft + Planned pair chosen together): name both outcomes
            // so the hard-deleted line doesn't silently drop out of the toast.
            message = `${selectedServicesComponent.display_title} has been deleted, along with ${hardDeletedCount} budget line${hardDeletedCount > 1 ? "s" : ""}; ${pendingApprovalClause()}.`;
        } else if (pendingApproval.length > 0) {
            message = `${selectedServicesComponent.display_title} has been deleted; ${pendingApprovalClause()}.`;
        } else {
            const budgetLinesNote = hardDeletedCount > 0 ? " and its budget lines" : "";
            message = `${selectedServicesComponent.display_title}${budgetLinesNote} ${hardDeletedCount > 0 ? "have" : "has"} been successfully deleted.`;
        }
        message += ` When you're done editing, click ${continueBtnText} below.`;

        setAlert({
            type: "success",
            message,
            isCloseable: false,
            isToastMessage: true
        });
    };

    /**
     *
     * @param {number} number
     */
    const handleDelete = (number) => {
        // get_list has no ORDER BY, so a legacy sub-component sharing this number can come back
        // before its parent -- matching by bare number alone could then resolve to the
        // sub-component instead of the parent the user actually clicked (OPS-3268, human review).
        // Only a parent has no sub_component, and only one parent exists per number, so this is
        // unambiguous without needing the SC's id plumbed through from the click handler.
        const index = servicesComponents.findIndex(
            (component) => component.number === number && !component.sub_component
        );
        const selectedServicesComponent = servicesComponents[index];
        // Match a line by its SC's grouping label when it has one: moving a line to another SC
        // updates the label (via its number) and leaves services_component_id stale until save.
        // A bare number is NOT enough here -- a legacy sub-component shares its parent's number
        // (e.g. parent "2" and sub-component "2-A" both have number 2), so matching on number
        // alone would treat a sub-component's lines as belonging to its parent (or vice versa)
        // and wrongly include/exclude them from the delete set below (OPS-3268, caught in human
        // review).
        const selectedScGroupingLabel = getServiceComponentGroupingLabel(selectedServicesComponent);
        const isOnSelectedSc = (budgetLine) => {
            if (budgetLine.serviceComponentGroupingLabel != null) {
                return budgetLine.serviceComponentGroupingLabel === selectedScGroupingLabel;
            }
            // The id fallback only applies once the SC itself has a persisted id: an unsaved new
            // SC's id is undefined, and so is an unassigned local budget line's
            // services_component_id, so without this guard the two would incorrectly match each
            // other and the line would look like it belongs to the new SC.
            if (budgetLine.services_component_id != null) {
                return (
                    selectedServicesComponent.id != null &&
                    budgetLine.services_component_id === selectedServicesComponent.id
                );
            }
            // A brand-new, not-yet-saved line (buildNewBudgetLineItem) has neither a grouping
            // label nor a persisted id -- only services_component_number (OPS-3268, caught by
            // Copilot after the sub-component fix above). The SC dropdown never offers a
            // sub-component as a target (AllServicesComponentSelect.jsx filters them out), so a
            // brand-new line can only ever be assigned to a parent SC; comparing its bare number
            // against the selected SC's own grouping label still correctly matches a parent
            // (whose label is just its number) and correctly excludes a sub-component (whose
            // label carries a suffix no brand-new line could have been given).
            return (
                budgetLine.services_component_number != null &&
                String(budgetLine.services_component_number) === selectedScGroupingLabel
            );
        };
        // Every budget line on this SC, not just non-draft ones (OPS-3268 UX feedback item): an
        // empty SC deletes with no prompt, and Draft/Planned lines get their own delete-or-keep
        // choice. Computed up front so the proactive blocks below (Executing/Obligated, in review,
        // and locked-by-contract-modification) and the Draft/Planned exclusion can share it.
        const allMatchedBudgetLines = allBudgetLines.filter(isOnSelectedSc);

        // Deliberately broader than isOnSelectedSc (the delete-set matcher above): makeDeleteCase
        // removes every SC sharing this bare number together, parent and legacy sub-components
        // alike, regardless of which one's icon was clicked. So an Executing/Obligated line on a
        // SIBLING sub-component must still block deleting the parent -- narrowing this to the
        // parent's own grouping label (like isOnSelectedSc) would let that sibling's line get
        // orphaned and PATCHed to unassigned on Save (OPS-3268, caught in human review after the
        // sub-component delete-set fix above). Falls back to a direct id match for a budget line
        // that hasn't been through decorateBudgetLinesForEditor (which always sets
        // services_component_number alongside the id).
        const isInSameNumberGroup = (budgetLine) =>
            budgetLine.services_component_number != null
                ? budgetLine.services_component_number === selectedServicesComponent.number
                : budgetLine.services_component_id === selectedServicesComponent.id;
        const hasExecutingBudgetLines =
            selectedServicesComponent?.id != null &&
            nonDraftBudgetLines.some(
                (budgetLine) =>
                    isInSameNumberGroup(budgetLine) &&
                    [BLI_STATUS.EXECUTING, BLI_STATUS.OBLIGATED].includes(budgetLine.status)
            );
        if (hasExecutingBudgetLines) {
            setAlert({
                type: "error",
                heading: "This services component can't be deleted",
                message: HAS_EXECUTING_BUDGET_LINES_MESSAGE,
                isCloseable: false,
                isToastMessage: true
            });
            return;
        }

        // Same number-group matching as above, so an in-review line on a sibling legacy
        // sub-component blocks the parent's delete too.
        const hasInReviewBudgetLines =
            selectedServicesComponent?.id != null &&
            allBudgetLines.some((budgetLine) => isInSameNumberGroup(budgetLine) && budgetLine.in_review === true);
        if (hasInReviewBudgetLines) {
            setAlert({
                type: "error",
                heading: "This services component can't be deleted",
                message: HAS_IN_REVIEW_BUDGET_LINES_MESSAGE,
                isCloseable: false,
                isToastMessage: true
            });
            return;
        }

        // A line locked by a submitted, undecided Modified-LOE contract-modification request
        // (_meta.inReviewModification; a separate lock from in_review, OPS-3072) blocks the WHOLE
        // SC's deletion server-side (ServicesComponentService._check_not_in_review_modification),
        // regardless of which lines the user chooses to hard-delete vs. keep -- even just
        // unassigning it still requires deleting the SC itself, which the backend rejects outright
        // while the lock holds. Excluding the locked line from the delete set below isn't enough
        // on its own: the Draft line's DELETE would still commit on Save while the SC's own DELETE
        // then 400s, deleting a budget line without ever deleting the SC the user asked for. Block
        // proactively here instead, the same as Executing/Obligated above.
        //
        // Deliberately narrower than _meta.isDeletable === false (used below for the per-line
        // delete-set exclusion): isDeletable is also false for an OBE line, which doesn't block the
        // SC's own deletion server-side -- it's correctly kept/unassigned with no further action
        // needed. (An in_review line is blocked separately, above.) Using the broader flag here
        // would wrongly block deleting an otherwise-unlocked SC (OPS-3268, caught by Copilot).
        //
        // Also deliberately checked via isInSameNumberGroup, not allMatchedBudgetLines: a locked
        // line on a SIBLING sub-component must block the parent's delete too, the same reason
        // hasExecutingBudgetLines above isn't based on the narrow delete-set matcher either
        // (OPS-3268, caught in review after the Executing/Obligated broadening).
        const hasLockedBudgetLines = allBudgetLines.some(
            (budgetLine) => isInSameNumberGroup(budgetLine) && budgetLine._meta?.inReviewModification === true
        );
        if (hasLockedBudgetLines) {
            setAlert({
                type: "error",
                heading: "This services component can't be deleted",
                message: HAS_LOCKED_BUDGET_LINES_MESSAGE,
                isCloseable: false,
                isToastMessage: true
            });
            return;
        }

        // OBE lines are always kept, so they're excluded here and ride through the default "keep"
        // path below regardless of which button the user picks, the same as the standalone per-line
        // delete icon refuses them (backed by the backend's compute_bli_editable). In-review lines
        // never get here: they block the whole delete above. Computed before the PoP check below so
        // a simultaneous PoP conflict doesn't silently skip the Draft/Planned choice (OPS-3268).
        const draftOrPlannedBudgetLines = allMatchedBudgetLines.filter(
            (budgetLine) =>
                !budgetLine.is_obe &&
                budgetLine._meta?.isDeletable !== false &&
                [BLI_STATUS.DRAFT, BLI_STATUS.PLANNED].includes(budgetLine.status)
        );

        const remainingServicesComponents = servicesComponents.filter((component) => component.number !== number);
        const popCheck = popValidationSuite.run({
            mode: "delete",
            allServicesComponents: remainingServicesComponents,
            nonDraftBudgetLines
        });
        const hasPopConflict = popCheck.hasErrors();

        if (allMatchedBudgetLines.length === 0) {
            if (hasPopConflict) {
                setShowModal(true);
                setModalProps({
                    heading: POP_DELETE_CONFIRMATION_MESSAGE,
                    actionButtonText: "Continue with Deletion",
                    secondaryButtonText: "Cancel",
                    handleConfirm: () => performDelete(selectedServicesComponent)
                });
                return;
            }
            performDelete(selectedServicesComponent);
            return;
        }

        const hasObeBudgetLines = allMatchedBudgetLines.some((budgetLine) => budgetLine.is_obe);

        if (draftOrPlannedBudgetLines.length > 0) {
            // Preview the approval-routing outcome up front (OPS-3268, caught in human review):
            // choosing "Delete" doesn't always hard-delete every chosen line immediately -- a
            // Planned line still goes through isDeletionRoutedToApproval's existing DD-approval
            // gate. Say so before the user commits, not just after, in the success message.
            const hasApprovalRoutedLine = draftOrPlannedBudgetLines.some((budgetLine) =>
                isDeletionRoutedToApproval(budgetLine, isSuperUser, tracksContractModifications)
            );
            // Only shown when a Planned line would be approval-routed (never on an Awarded agreement
            // that tracks contract modifications, nor for a superuser).
            const approvalNote = hasApprovalRoutedLine
                ? "Planned budget lines need Division Director approval before they're deleted; choosing Delete queues that approval and unassigns them in the meantime."
                : "";
            // Keep is the primary action, so it's handleConfirm and Delete is the tertiary button.
            setShowModal(true);
            setModalProps({
                heading: hasObeBudgetLines ? OBE_AND_OTHER_DELETE_HEADING : DRAFT_OR_PLANNED_DELETE_HEADING,
                description: approvalNote,
                actionButtonText: "Keep",
                tertiaryButtonText: "Delete",
                secondaryButtonText: "Cancel",
                handleConfirm: () => performDelete(selectedServicesComponent),
                handleTertiary: () => performDelete(selectedServicesComponent, draftOrPlannedBudgetLines)
            });
            return;
        }

        // Only OBE lines: they're always kept (unassigned), so there's nothing to choose.
        if (allMatchedBudgetLines.every((budgetLine) => budgetLine.is_obe)) {
            setShowModal(true);
            setModalProps({
                heading: OBE_ONLY_DELETE_HEADING,
                actionButtonText: "Continue",
                secondaryButtonText: "Cancel",
                handleConfirm: () => performDelete(selectedServicesComponent)
            });
            return;
        }

        if (hasPopConflict) {
            setShowModal(true);
            setModalProps({
                heading: POP_DELETE_CONFIRMATION_MESSAGE,
                actionButtonText: "Continue with Deletion",
                secondaryButtonText: "Cancel",
                handleConfirm: () => performDelete(selectedServicesComponent)
            });
            return;
        }

        setShowModal(true);
        setModalProps({
            heading: `Are you sure you want to delete ${selectedServicesComponent.display_title}?`,
            actionButtonText: "Delete",
            secondaryButtonText: "Cancel",
            handleConfirm: () => performDelete(selectedServicesComponent)
        });
    };

    const handleCancel = (e) => {
        e.preventDefault();
        scFormSuite?.reset();
        popValidationSuite.reset();
        setFormData(initialFormData);
        setFormKey(Date.now());
    };

    const setFormDataById = (number) => {
        setFormKey(Date.now());
        const index = servicesComponents.findIndex((component) => component.number === number);
        const popStartDate = formatDateForScreen(servicesComponents[index].period_start);
        const popEndDate = formatDateForScreen(servicesComponents[index].period_end);
        const newFormData = {
            ...servicesComponents[index],
            popStartDate,
            popEndDate,
            mode: "edit"
        };
        setFormData(newFormData);
    };

    const servicesComponentsNumbers = servicesComponents.map((component) => component.number);

    return {
        serviceTypeReq,
        setServiceTypeReq,
        formData,
        setFormData,
        servicesComponents,
        showModal,
        setShowModal,
        modalProps,
        setModalProps,
        setAlert,
        handleSubmit,
        handleDelete,
        handleCancel,
        setFormDataById,
        servicesComponentsNumbers,
        formKey,
        deleteCount
    };
};

export default useServicesComponents;
