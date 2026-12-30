import React from "react";
import { useSelector } from "react-redux";
import { useBlocker } from "react-router-dom";
import { useTrailNavigate } from "../../../hooks/useBreadcrumbTrail.hooks";
import {
    useAddAgreementMutation,
    useDeleteAgreementMutation,
    useGetServicesComponentsListQuery,
    useGetVersionQuery,
    useSubmitDeObligationBundleMutation,
    useUpdateAgreementEditBundleMutation
} from "../../../api/opsAPI";
import {
    CONTINUE_EDITING_BUTTON_TEXT,
    isContractOrAaAgreement,
    isNotDevelopedYet
} from "../../../helpers/agreement.helpers";
import {
    BLI_STATUS,
    BLILabel,
    getAmountBeforeDeObligation,
    isBLIPermanent,
    getNonDRAFTBudgetLines,
    groupByGrantNumber,
    groupByServicesComponent
} from "../../../helpers/budgetLines.helpers";
import { AGREEMENT_TYPES } from "../../ServicesComponents/ServicesComponents.constants";
import { scrollToTop } from "../../../helpers/scrollToTop.helper";
import { escapeHtml, extractBackendErrorMessage, formatDateForScreen } from "../../../helpers/utils";
import useAlert from "../../../hooks/use-alert.hooks";
import { useGetAllCans } from "../../../hooks/useGetAllCans";
import { useGetLoggedInUserFullName, useIsUserBudgetTeam } from "../../../hooks/user.hooks";
import {
    useEditAgreement,
    useEditAgreementDispatch
} from "../../Agreements/AgreementEditor/AgreementEditorContext.hooks";
import datePickerSuite from "../BudgetLinesForm/datePickerSuite";
import budgetFormSuite from "../BudgetLinesForm/suite";
import deObligationSuite from "../BudgetLinesForm/deObligationSuite";
import { scrollToCenter } from "../../../helpers/scrollToCenter.helper";
import scFormSuite from "../../ServicesComponents/ServicesComponentForm/suite";
import suite from "./suite";
import {
    attachScPeriodToBudgetLines,
    buildDuplicatedBudgetLineItem,
    buildEditBundleSlice,
    buildEditedBudgetLinePayload,
    buildNewAgreementBudgetPayload,
    buildNewBudgetLineItem,
    buildSaveSuccessAlert,
    getServicesComponentAdditionsTrackedForModification,
    getServicesComponentsWithPeriodEdits,
    computeBudgetLinePageErrors,
    feesForCards,
    getBudgetLinesUrl,
    getEffectiveScDateRange,
    isDeletionRoutedToApproval,
    PARTIAL_SAVE_DE_OBLIGATION_FAILED_PREFIX,
    subTotalForCards,
    throwDeObligationErrorAfterEditBundleSaved,
    totalsForCards
} from "./CreateBLIsAndSCs.helpers";
import useCreateBLIsAndSCsSaveBlocker from "./useCreateBLIsAndSCsSaveBlocker";

// Statuses whose budget-detail edits apply immediately (no Change Request) when the
// SKIP_CR_FOR_DRAFT_PLANNED capability is ON. Mirrors the backend's DIRECT_BUDGET_EDIT_STATUSES.
const DIRECT_APPLY_STATUSES = [BLI_STATUS.PLANNED, BLI_STATUS.EXECUTING];

/**
 * Spoken count of budget lines, so each add or delete toast sounds different to a screen reader.
 * @param {number} count
 * @returns {string}
 */
const budgetLineCount = (count) =>
    count === 1 ? "There is now 1 budget line." : `There are now ${count} budget lines.`;

/**
 * Spoken word for an update, numbered so no two update toasts sound the same, even for unsaved lines,
 * which have no id to say. VoiceOver skips an announcement identical to the one before it.
 * @param {number} count - How many updates have been made while the editor is open
 * @returns {string}
 */
const updatedPhrase = (count) => (count === 1 ? "updated." : `updated (change ${count} this session).`);

/**
 * @typedef {Object} PendingFocus
 * @property {() => HTMLElement | null | undefined} target - Finds the element to focus after the next render
 * @property {import("../../../hooks/use-alert.hooks").AlertData} [alert] - A toast to raise after focus moves
 * @property {boolean} [preventScroll] - Set when the caller already scrolls the target into view
 */

/**
 * Custom hook to manage the creation and manipulation of Budget Line Items and Service Components.
 *
 * @param {Function} setIsEditMode - Function to set the edit mode.
 * @param {boolean} isReviewMode - Flag to indicate if the component is in review mode.
 * @param {boolean} isEditMode - Flag to indicate if the component is in edit mode.
 * @param {import("../../../types/BudgetLineTypes").BudgetLine[]} budgetLines - Array of budget lines.
 * @param {Function} goToNext - Function to navigate to the next step.
 * @param {Function} goBack - Function to navigate to the previous step.
 * @param {Function} continueOverRide - Function to override the continue action.
 * @param {import("../../../types/AgreementTypes").Agreement} selectedAgreement - Selected agreement object.
 * @param {import("../../../types/AgreementTypes").ProcurementShop} selectedProcurementShop - Selected procurement shop object.
 * @param {"agreement" | "none"} workflow - The workflow type
 * @param {boolean} includeDrafts - Flag to include drafts budget lines.
 * @param {boolean} canUserEditBudgetLines - Flag to indicate if the user can edit budget lines.
 * @param {string} continueBtnText - The text to display on the "Continue" button.
 * @param {number} currentStep - The index of the current step in the wizard steps.
 *
 */
const useCreateBLIsAndSCs = (
    isEditMode,
    isReviewMode,
    budgetLines,
    goToNext,
    goBack,
    continueOverRide,
    selectedAgreement,
    selectedProcurementShop,
    setIsEditMode,
    workflow,
    includeDrafts,
    canUserEditBudgetLines,
    continueBtnText,
    currentStep
) => {
    const [showModal, setShowModal] = React.useState(false);
    const [pendingFocus, setPendingFocus] = React.useState(/** @type {PendingFocus | null} */ (null));
    const addButtonRef = React.useRef(/** @type {HTMLButtonElement | null} */ (null));
    const updateCountRef = React.useRef(0);
    const [modalProps, setModalProps] = React.useState({});
    const [showSaveChangesModal, setShowSaveChangesModal] = React.useState(false);
    // Holds the "abandon" callback for whichever awaited ConfirmationModal is currently pending
    // (today, only the financial-approval confirmation in handleFinancialSnapshotChanges awaits
    // its own resolution) -- so the mutual-exclusion effect below can settle that Promise instead
    // of discarding it when it force-closes the modal (OPS-1081 review round 3, S0: a discarded
    // Promise never resolves/rejects, so the handleSave call awaiting it hangs forever and its
    // `finally` -- which clears hasUnsavedChanges/isEditMode -- never runs). The Delete/Cancel/
    // De-obligate confirmations above have no caller awaiting them, so simply not calling their
    // handleConfirm is already the correct "nothing happens" outcome; they never populate this ref.
    const pendingConfirmationAbandonRef = React.useRef(null);
    // Separate from modalProps/setModalProps (used by Delete/Cancel/De-obligate/financial-
    // approval confirmations above): useBlocker's "blocked" state is independent of showModal,
    // so the save-before-leaving modal below could otherwise be clobbered by -- or clobber --
    // one of those confirmations if both wrote to the same state (OPS-1081).
    const [saveModalProps, setSaveModalProps] = React.useState({});
    const [servicesComponentNumber, setServicesComponentNumber] = React.useState(null);
    // Grant analog of servicesComponentNumber. Kept as a separate state pair so the two
    // linkage paths never cross-contaminate when the form switches type. See plan §9.
    const [grantNumberNumber, setGrantNumberNumber] = React.useState(null);
    const [selectedCan, setSelectedCan] = React.useState(null);
    const [enteredAmount, setEnteredAmount] = React.useState(null);
    const [needByDate, setNeedByDate] = React.useState(null);
    const [enteredDescription, setEnteredDescription] = React.useState(null);
    const [isEditing, setIsEditing] = React.useState(false);
    // Holds the `id` of the budget line currently being edited (not an array index —
    // tempBudgetLines/budgetLines can drift out of index-alignment after any add/delete/duplicate).
    const [budgetLineBeingEdited, setBudgetLineBeingEdited] = React.useState(null);
    const [groupedBudgetLinesByServicesComponent, setGroupedBudgetLinesByServicesComponent] = React.useState([]);
    const [groupedBudgetLinesByGrantNumber, setGroupedBudgetLinesByGrantNumber] = React.useState([]);
    const [isBudgetLineNotDraft, setIsBudgetLineNotDraft] = React.useState(false);
    // OPS-6488: editing an Obligated line, where the form's amount holds the amount to de-obligate.
    const [isDeObligating, setIsDeObligating] = React.useState(false);
    const navigate = useTrailNavigate();
    const { setAlert } = useAlert();
    const [addAgreement] = useAddAgreementMutation();
    const [deleteAgreement] = useDeleteAgreementMutation();
    // Persist every SC/grant-number/BLI create, update, and delete in one DB transaction
    // (OPS-6552) -- replaces the old per-resource add/update/delete mutation triggers, which
    // fired as independent concurrent requests and could leave a save partially applied.
    const [updateAgreementEditBundle] = useUpdateAgreementEditBundleMutation();
    // De-obligations are never editable through the generic edit-bundle above (Obligated
    // lines aren't in EDITABLE_STATUSES), so they're bundled atomically on their own endpoint.
    const [submitDeObligationBundle] = useSubmitDeObligationBundleMutation();
    const [hasUnsavedChanges, setHasUnsavedChanges] = React.useState(false);
    const [blockerDisabledForReviewScreen, setBlockerDisabledForReviewScreen] = React.useState(false);
    const loggedInUserFullName = useGetLoggedInUserFullName();
    const { cans } = useGetAllCans();
    const isAgreementNotYetDeveloped = isNotDevelopedYet(selectedAgreement.agreement_type);
    const isGrant = selectedAgreement.agreement_type === AGREEMENT_TYPES.GRANT;
    const {
        agreement,
        services_components: servicesComponents,
        deleted_services_components_ids: deletedServicesComponentsIds,
        grant_numbers: grantNumbers,
        deleted_grant_numbers_ids: deletedGrantNumbersIds,
        budget_line_items: tempBudgetLines,
        deleted_budget_line_items_ids: deletedBudgetLines
    } = useEditAgreement();
    const dispatch = useEditAgreementDispatch();

    const activeUser = useSelector((state) => state.auth.activeUser);
    const isSuperUser = activeUser?.is_superuser ?? false;
    const isBudgetTeam = useIsUserBudgetTeam();

    // Per-environment capability: when ON, in-Planned and in-Executing budget-detail edits apply
    // immediately (no Change Request), matching the backend's SKIP_CR_FOR_DRAFT_PLANNED behavior. Default
    // to false until the version query resolves so the approval UX never gets suppressed
    // prematurely. The backend is the enforcement authority; this only drives display/copy.
    const { data: versionData } = useGetVersionQuery();
    const skipCrForDraftPlanned = versionData?.skip_cr_for_draft_planned ?? false;
    const enableModifiedLoeEdits = versionData?.enable_modified_loe_edits ?? false;
    const allowPastObligateByDates = versionData?.allow_past_obligate_by_dates ?? false;
    // Contract-modification tracking (OPS-3072/OPS-3268) only applies on an Awarded agreement with
    // the backend's ENABLE_MODIFIED_LOE_EDITS capability on.
    const tracksContractModifications = enableModifiedLoeEdits && Boolean(selectedAgreement?.is_awarded);
    // On an Awarded agreement, a non-superuser's edit — including Services Component add/delete —
    // applies directly and is recorded as an "Edit That Requires a Contract Modification" (no
    // Division Director approval). Superusers bypass the whole tracking concept, matching the
    // backend.
    const awardedEditAppliesDirectly = tracksContractModifications && !isSuperUser;
    // De-obligations are submitted as contract modifications, which only Contract and AA agreements
    // have; the backend rejects them on other types (OPS-6672 review).
    const canDeObligateBudgetLines =
        tracksContractModifications && isContractOrAaAgreement(selectedAgreement?.agreement_type);
    const pendingServicesComponentAdditions = React.useMemo(
        () =>
            awardedEditAppliesDirectly
                ? getServicesComponentAdditionsTrackedForModification({ servicesComponents })
                : [],
        [awardedEditAppliesDirectly, servicesComponents]
    );
    // OPS-3268 UX feedback item 5: a Services Component deletion is tracked on its own, with no
    // budget lines required.
    const hasServicesComponentAdditionsOrDeletions =
        pendingServicesComponentAdditions.length > 0 ||
        (awardedEditAppliesDirectly && deletedServicesComponentsIds.length > 0);
    // An SC period-of-performance change is tracked too (OPS-3268). Compared with the saved SCs,
    // which the hosting page has already fetched (same RTK Query cache entry).
    const { data: savedServicesComponents } = useGetServicesComponentsListQuery(selectedAgreement?.id, {
        skip: !awardedEditAppliesDirectly || !selectedAgreement?.id
    });
    const hasServicesComponentPeriodEdits =
        awardedEditAppliesDirectly &&
        getServicesComponentsWithPeriodEdits({ servicesComponents, savedServicesComponents }).length > 0;

    // Budget Team members and superusers write financial changes directly (no change-request
    // workflow), matching the backend's is_budget_team()/is_super_user() bypasses.
    const bypassEditDirectly = isSuperUser || isBudgetTeam;
    // When the capability is ON, in-Planned and in-Executing budget-detail edits also apply
    // immediately for any user — but ONLY when every financially-changed editable line is PLANNED
    // or IN_EXECUTION (the flag's scope). Pre-award locks are enforced by the backend and the
    // BLI _meta, so locked lines never reach this point as editable.
    const changedFinancialBLIs = tempBudgetLines.filter((bli) => !bli.in_review && bli.financialSnapshotChanged);
    const flagAllowsDirectApply =
        skipCrForDraftPlanned &&
        !tracksContractModifications &&
        changedFinancialBLIs.length > 0 &&
        changedFinancialBLIs.every((bli) => DIRECT_APPLY_STATUSES.includes(bli.status));
    // An Awarded agreement's financial edits also apply directly (OPS-3072/OPS-3268), but this
    // deliberately stays out of canEditDirectly (see requiresFinancialApproval /
    // requiresContractModification below) so the two paths — "no approval of any kind" versus
    // "no approval, but still tracked and informational" — don't collapse together.
    const canEditDirectly = bypassEditDirectly || flagAllowsDirectApply;

    // Snapshot the page-suite result in state. The suites are module-level singletons
    // read during render (here and in BudgetLinesForm), so a stale result from a prior
    // session/agreement can be painted before the reset effect below fires. Storing the
    // result in state lets the effect call setState after reset(), which schedules a
    // re-render with clean validation instead of relying on an incidental re-render. (issue #5894)
    const [pageSuiteResult, setPageSuiteResult] = React.useState(() => suite.get());

    // Reset validation suites on mount and unmount so stale results from a
    // previous agreement or user session never paint errors on a fresh form. (issue #5894)
    React.useEffect(() => {
        suite.reset();
        budgetFormSuite.reset();
        datePickerSuite.reset();
        scFormSuite.reset();
        // Force a re-render with the freshly-cleared state so the render-time reads
        // (this hook's `res` and BudgetLinesForm's datePickerSuite.get()) repaint clean.
        setPageSuiteResult(suite.get());
        return () => {
            suite.reset();
            budgetFormSuite.reset();
            datePickerSuite.reset();
            scFormSuite.reset();
        };
    }, []);

    // Derive the effective SC window from all services components (saved and unsaved).
    // All SCs (saved or unsaved) carry period_start/period_end in YYYY-MM-DD format.
    // Unsaved SCs also have popStartDate/popEndDate (MM/DD/YYYY) from the form, but
    // period_start/period_end is always populated by the time the SC is dispatched.
    const { start: effectiveScStartDate, end: effectiveScEndDate } = React.useMemo(
        () => getEffectiveScDateRange(servicesComponents),
        [servicesComponents]
    );

    // OPS-1081: step 3 of the actual new-agreement creation wizard (workflow="agreement",
    // neither edit nor review mode). In-page validation never lets a user reach step 3 without
    // a title, so there's nothing to "exit" without saving — any attempt to leave should always
    // offer to save, never the Exit treatment.
    const isCreateMode = workflow === "agreement" && !isEditMode && !isReviewMode;

    // Disable this blocker only for the review-screen caller (EditAgreementAndBudgetLines),
    // which never passes currentStep — it stays undefined there, and that page owns its own
    // blocker via useNavigationBlocker. Do NOT pass currentStep from the review screen: that
    // would activate a second live blocker and both would fire on the same navigation. Every
    // other caller (the standalone "SCs & Budget Lines" tab, which passes currentStep={0}, and
    // the real multi-step creation wizard, which gets a real step number from
    // CreateAgreementFlow) keeps this blocker active.
    React.useEffect(() => {
        if (currentStep === undefined) {
            setBlockerDisabledForReviewScreen(true);
        }
    }, [currentStep]);

    // Ref-based bypass (not state) so an intentional exit's own Alert redirectUrl -- fired
    // synchronously once rendered, before a state update would propagate to this predicate --
    // isn't re-blocked by isCreateMode's unconditional "always block" in create mode. Mirrors
    // useBlockerWithBypassRef.hooks.js's identical pattern for the same reason (OPS-1081): every
    // other caller of this component gates on hasUnsavedChanges alone, which a successful save or
    // cancel/delete already clears before its own navigation -- only isCreateMode's unconditional
    // block needs an explicit bypass here.
    const isBypassingRef = React.useRef(false);

    // Memoized so react-router doesn't see a new predicate function (and re-register the
    // blocker) on every render — an inline arrow function here is a new reference every render.
    const shouldBlockNavigation = React.useCallback(
        ({ currentLocation, nextLocation }) =>
            !isBypassingRef.current &&
            !blockerDisabledForReviewScreen &&
            (hasUnsavedChanges || isCreateMode) &&
            currentLocation.pathname !== nextLocation.pathname,
        [blockerDisabledForReviewScreen, hasUnsavedChanges, isCreateMode]
    );
    const blocker = useBlocker(shouldBlockNavigation);

    // OPS-1081: the save-before-leaving modal (SaveChangesAndExitModal) and an in-step
    // confirmation (ConfirmationModal, driven by showModal/setModalProps -- Delete/Cancel/
    // De-obligate/financial-approval) are otherwise fully independent, so both could mount at
    // once (e.g. open Delete on a budget line, then press the browser Back button before
    // resolving it). They share hardcoded DOM ids, which breaks aria-labelledby/aria-describedby
    // resolution, and each registers its own Tab-trap.
    //
    // CreateBLIsAndSCs.jsx's own render condition (`showModal && blocker.state !== "blocked"`)
    // is what actually prevents both from being in the DOM at once: React unmounts
    // ConfirmationModal and mounts SaveChangesAndExitModal in the SAME commit (cleanup functions
    // for removed components run before mount effects for new ones), so SaveChangesAndExitModal's
    // own focus capture sees the correct, already-restored activeElement and wins the hand-off.
    // Discovered the hard way: an earlier version of this fix used ONLY this effect's
    // setShowModal(false) to close ConfirmationModal, one render later than the DOM committed
    // with both modals present -- ConfirmationModal's unmount cleanup then restored focus to a
    // stale pre-ConfirmationModal element, stealing focus out of the still-open
    // SaveChangesAndExitModal (a reachable, non-self-correcting broken focus trap).
    //
    // This effect's remaining job is state hygiene: reset showModal here too, so it doesn't
    // reappear once the blocker later resets to "unblocked" (e.g. the user clicks "Continue
    // Editing" on SaveChangesAndExitModal), and settle whatever confirmation Promise was pending.
    React.useEffect(() => {
        if (blocker.state === "blocked" && showModal) {
            // Settle (don't discard) whatever confirmation is pending -- same as the user
            // clicking its own secondary/"Continue Editing" button -- so its caller's own
            // completion logic (e.g. handleSave's finally block) runs instead of hanging.
            pendingConfirmationAbandonRef.current?.();
            setShowModal(false);
        }
    }, [blocker.state, showModal]);

    // Attach each BLI's current services-component PoP window (sc_period_start/sc_period_end)
    // for the "Obligate By must fall within PoP" validation (row error + tooltip in BLIRow, and
    // the suite rule that gates Save). Derived live from the current servicesComponents rather
    // than baked into editor state, so it stays correct when the user edits an SC's PoP dates,
    // deletes an SC, or reassigns a BLI to a different SC in the same session. Grant BLIs have no
    // SC, so they get null and the PoP rule skips them.
    //
    // Prefer services_component_number over services_component_id when resolving the SC — the same
    // precedence groupByServicesComponent uses — so the validated PoP window always matches the SC
    // the BLI is grouped under and will be saved to. handleEditBLI keeps the number in sync on
    // reassignment but leaves services_component_id stale until save time (getSlice resolves the id
    // via linkBliToSc, also keyed by number); matching on the stale id here would validate against
    // the BLI's OLD SC window while it's grouped under the new one, producing a spurious
    // "outside PoP" error. Fall back to the id only when no number is present (e.g. undecorated data).
    const budgetLinesWithScPeriod = React.useMemo(
        () => attachScPeriodToBudgetLines(tempBudgetLines, servicesComponents),
        [tempBudgetLines, servicesComponents]
    );

    React.useEffect(() => {
        setGroupedBudgetLinesByServicesComponent(groupByServicesComponent(budgetLinesWithScPeriod));
    }, [budgetLinesWithScPeriod]);

    React.useEffect(() => {
        // Don't pass grantNumbers here — that would pre-populate an empty-budgetLines
        // group for every grant number added, hiding the "no budget lines yet" message
        // the moment a grant number exists, before any budget line is added. Mirrors the
        // services-component grouping call above, which has the same omission for the
        // same reason.
        setGroupedBudgetLinesByGrantNumber(groupByGrantNumber(tempBudgetLines));
    }, [tempBudgetLines]);

    // Validation
    // Review mode re-runs the suite every render against the current budget lines.
    // Non-review mode reads the state-backed snapshot so a mount-time reset() repaints
    // clean instead of surfacing a stale singleton result. (issue #5894)
    const res = isReviewMode
        ? suite.run(
              {
                  // Exclude in-review BLIs from validation — they are locked (not editable) and
                  // won't be included in the save payload, so their TBD fields should not block saving.
                  // Use the SC-period-enriched lines so the Obligate-By-within-PoP rule can evaluate.
                  budgetLines: budgetLinesWithScPeriod.filter((bli) => !bli.in_review),
                  // Grant agreements have no SC/PoP window; the suite skips the PoP-range rule for them.
                  agreement_type: selectedAgreement?.agreement_type
              },
              allowPastObligateByDates
          )
        : pageSuiteResult;
    // BLIs with no services component / grant number fall into the "unassociated" (0) bucket, which
    // already renders its own "This is required information" message and red border above its accordion
    // in review mode. Exclude those BLIs' errors here so the same BLI doesn't surface two identical
    // messages (page-level + per-accordion) (OPS-6094). Derive the ids from the SAME grouped array the
    // accordion renders from, so the suppression always stays in lockstep with what shows the bucket-0
    // message (both read the same state, so there's no transient mismatch).
    const { budgetLinePageErrors, budgetLinePageErrorsExist } = computeBudgetLinePageErrors({
        pageErrors: res.getErrors(),
        isGrant,
        groupedByGrantNumber: groupedBudgetLinesByGrantNumber,
        groupedByServicesComponent: groupedBudgetLinesByServicesComponent,
        isReviewMode
    });
    // card data
    const notDraftBLIs = getNonDRAFTBudgetLines(tempBudgetLines);
    const nonDraftBudgetLines = notDraftBLIs;
    const budgetLinesForCards = includeDrafts ? tempBudgetLines : notDraftBLIs;

    const resetForm = React.useCallback(() => {
        setIsEditing(false);
        setServicesComponentNumber(null);
        setGrantNumberNumber(null);
        setSelectedCan(null);
        setEnteredAmount(null);
        setNeedByDate(null);
        setEnteredDescription(null);
        setBudgetLineBeingEdited(null);
        setIsDeObligating(false);
        suite.reset();
        budgetFormSuite.reset();
        datePickerSuite.reset();
        deObligationSuite.reset();
    }, []);

    /**
     * NOTE: 1st useCallback in this file
     * Persist every services-component / grant-number / budget-line-item create, update, and
     * delete in one DB transaction (OPS-6552): the backend commits them together, so a rejection
     * anywhere (e.g. a Services Component locked by a contract modification in review, OPS-3268)
     * rolls back the entire save instead of leaving some changes applied and others not.
     * @returns {Promise<Object>} - The edit-bundle response (e.g. `change_request_ids`).
     */
    const persistEditBundle = React.useCallback(() => {
        // Stashed so the ids sent in `create` can be correlated back to this response's
        // `created_budget_line_items` (same order) once the call succeeds (OPS-6552 follow-up,
        // S0/S1): without patching local state with the real id/`created_on`, a retry after a
        // later partial failure (the separate de-obligation bundle rejecting) has no way to tell
        // this line apart from a still-unsaved one, and either re-sends it as a duplicate create
        // or can never route a further edit to it through `update`.
        const pendingNewBudgetLineItemIds = tempBudgetLines
            .filter((bli) => !("created_on" in bli) && !bli.deObligationChanged)
            .map((bli) => bli.id);
        // Same correlation problem, for SCs/grant numbers (OPS-6552 review, S2): a not-yet-
        // persisted SC/grant number has no id of its own, only `number` -- its stable local
        // identity (see CONFIRM_SERVICES_COMPONENTS_CREATED/CONFIRM_GRANT_NUMBERS_CREATED).
        const pendingNewScNumbers = servicesComponents.filter((sc) => !("created_on" in sc)).map((sc) => sc.number);
        const pendingNewGnNumbers = grantNumbers.filter((gn) => !("created_on" in gn)).map((gn) => gn.number);
        const bundle = buildEditBundleSlice({
            servicesComponents,
            grantNumbers,
            tempBudgetLines,
            budgetLines,
            deletedServicesComponentsIds,
            deletedGrantNumbersIds,
            deletedBudgetLines,
            isGrant
        });
        return updateAgreementEditBundle({ id: selectedAgreement?.id, data: bundle })
            .unwrap()
            .then((result) => {
                const createdBudgetLineItems = result?.created_budget_line_items ?? [];
                if (pendingNewBudgetLineItemIds.length > 0 && createdBudgetLineItems.length > 0) {
                    dispatch({
                        type: "CONFIRM_BUDGET_LINE_ITEMS_CREATED",
                        payload: pendingNewBudgetLineItemIds.map((tempId, index) => ({
                            tempId,
                            ...createdBudgetLineItems[index]
                        }))
                    });
                }
                // Dispatched unconditionally (not just when something was created): the edit-
                // bundle's SC/grant-number deletes committed in this same call, so
                // deleted_services_components_ids/deleted_grant_numbers_ids must be cleared here
                // too, or a retry after a later partial de-obligation failure would resend them.
                // Pass along the ids that were actually in THIS request (closed over above, before
                // the request was sent) so the reducer clears only those, not whatever the deleted-
                // ids list holds by the time this resolves (OPS-6552 review, S1) -- a delete queued
                // for a different SC/grant number while this save was in flight must survive to the
                // next save, not be silently dropped just because it's in state when this resolves.
                const createdServicesComponents = result?.created_services_components ?? [];
                dispatch({
                    type: "CONFIRM_SERVICES_COMPONENTS_CREATED",
                    payload: {
                        created: pendingNewScNumbers.map((number, index) => ({
                            number,
                            ...createdServicesComponents[index]
                        })),
                        sentDeletedIds: deletedServicesComponentsIds
                    }
                });
                const createdGrantNumbers = result?.created_grant_numbers ?? [];
                dispatch({
                    type: "CONFIRM_GRANT_NUMBERS_CREATED",
                    payload: {
                        created: pendingNewGnNumbers.map((number, index) => ({
                            number,
                            ...createdGrantNumbers[index]
                        })),
                        sentDeletedIds: deletedGrantNumbersIds
                    }
                });
                return result;
            });
    }, [
        servicesComponents,
        grantNumbers,
        tempBudgetLines,
        budgetLines,
        deletedServicesComponentsIds,
        deletedGrantNumbersIds,
        deletedBudgetLines,
        isGrant,
        updateAgreementEditBundle,
        selectedAgreement?.id,
        dispatch
    ]);

    /**
     * NOTE: 2nd useCallback in this file
     * Submit every pending de-obligation request in this save atomically (OPS-6552), on its own
     * endpoint -- Obligated lines are never editable through the generic edit-bundle above.
     * @returns {Promise<void>} - The promise
     */
    const persistPendingDeObligations = React.useCallback(() => {
        const deObligatedItems = tempBudgetLines.filter((bli) => bli.deObligationChanged);
        if (deObligatedItems.length === 0) {
            return Promise.resolve();
        }
        return submitDeObligationBundle(
            deObligatedItems.map((bli) => ({
                id: bli.id,
                requestedAmount: bli.requested_de_obligation_amount,
                lineDescription: bli.line_description
            }))
        ).unwrap();
    }, [tempBudgetLines, submitDeObligationBundle]);

    /**
     * NOTE: 3rd useCallback in this file
     * Run both atomic save calls in their documented order. Each call is all-or-nothing on its
     * own, but the two calls aren't atomic with each other (OPS-6552): if the edit-bundle commits
     * and the de-obligation bundle then fails, the edit-bundle's changes are already saved. Tag
     * that case on the rejection so the caller's error message can disclose it, rather than
     * implying nothing was saved (AC3).
     * @returns {Promise<void>} - The promise
     */
    const persistEditBundleThenDeObligations = React.useCallback(async () => {
        await persistEditBundle();
        try {
            await persistPendingDeObligations();
        } catch (error) {
            throwDeObligationErrorAfterEditBundleSaved(error);
        }
    }, [persistEditBundle, persistPendingDeObligations]);

    /**
     * NOTE: 4th useCallback in this file
     * Handle saving the budget lines with financial snapshot changes, gated behind a
     * confirmation modal. `handleSecondary` needs to resolve without saving anything.
     * @returns {Promise<void>} - The promise
     */
    const handleFinancialSnapshotChanges = React.useCallback(() => {
        return new Promise((resolve, reject) => {
            // Resolve without making changes -- same outcome as the user clicking
            // "Continue Editing" -- if the browser-back blocker force-closes this modal
            // before the user picks an option (see the mutual-exclusion effect above).
            const abandon = () => {
                pendingConfirmationAbandonRef.current = null;
                resolve();
            };
            pendingConfirmationAbandonRef.current = abandon;
            setShowModal(true);
            setModalProps({
                heading:
                    "Budget changes require approval from your Division Director. Do you want to send it to approval?",
                actionButtonText: "Send to Approval",
                secondaryButtonText: CONTINUE_EDITING_BUTTON_TEXT,
                handleConfirm: async () => {
                    pendingConfirmationAbandonRef.current = null;
                    try {
                        await persistEditBundleThenDeObligations();
                        resolve();
                    } catch (error) {
                        reject(error);
                    }
                },
                handleSecondary: abandon
            });
        });
    }, [persistEditBundleThenDeObligations, setShowModal, setModalProps]);

    /**
     * NOTE: 5th useCallback in this file
     * Show the success message
     * @param {boolean} isThereAnyBLIsFinancialSnapshotChanged - Flag to indicate if there are financial snapshot changes
     * @returns {void}
     */
    const showSuccessMessage = React.useCallback(
        (isThereAnyBLIsFinancialSnapshotChanged, savedViaModal) => {
            if (continueOverRide) {
                // Bypass the blocker: this is an intentional, already-completed save, and
                // continueOverRide's own Alert redirectUrl issues an independent navigate once
                // rendered -- react-router only re-registers an unblocked predicate inside an
                // effect, so without this, isCreateMode's unconditional block would otherwise
                // immediately re-intercept that redirect right after a successful save (OPS-1081).
                isBypassingRef.current = true;
                continueOverRide();
                return;
            }
            setAlert(
                buildSaveSuccessAlert({
                    tempBudgetLines,
                    deletedBudgetLines,
                    budgetLines,
                    canEditDirectly,
                    isSuperUser,
                    tracksContractModifications,
                    cans,
                    selectedAgreement,
                    savedViaModal,
                    blockerLocationPathname: blocker.location?.pathname,
                    isThereAnyBLIsFinancialSnapshotChanged
                })
            );
        },
        [
            tempBudgetLines,
            deletedBudgetLines,
            budgetLines,
            canEditDirectly,
            isSuperUser,
            tracksContractModifications,
            cans,
            selectedAgreement,
            continueOverRide,
            setAlert,
            blocker.location
        ]
    );
    /**
     * Handle adding a budget line
     * @param {Event} e - The event object
     * @returns {void}
     */
    const handleAddBLI = (e) => {
        e.preventDefault();

        const newBudgetLine = buildNewBudgetLineItem({
            servicesComponentNumber,
            grantNumberNumber,
            enteredDescription,
            selectedCan,
            selectedAgreement,
            selectedProcurementShop,
            enteredAmount,
            needByDate
        });
        dispatch({ type: "ADD_BUDGET_LINE_ITEM", payload: newBudgetLine });
        setHasUnsavedChanges(true);
        setAlert({
            type: "success",
            message: `Budget line ${BLILabel(newBudgetLine)} was updated. When you're done editing, click ${continueBtnText} below.`,
            screenReaderMessage: `Budget line added. ${budgetLineCount(tempBudgetLines.length + 1)} When you're done editing, select ${continueBtnText}.`,
            isCloseable: false,
            isToastMessage: true
        });
        resetForm();
    };
    /**
     * Update Budget Line turns back into Add Budget Line, so the button that had focus is gone.
     * Return focus to the edited row's Edit button, then announce the update.
     * @param {import("../../../types/BudgetLineTypes").BudgetLine} budgetLine
     * @returns {void}
     */
    const focusRowAfterUpdate = (budgetLine) => {
        updateCountRef.current += 1;
        const updateCount = updateCountRef.current;
        setPendingFocus({
            target: () => document.getElementById(`edit-${budgetLine.id}`) ?? addButtonRef.current,
            alert: {
                type: "success",
                message: `Budget line ${BLILabel(budgetLine)} was updated.  When you’re done editing, click ${continueBtnText} below.`,
                screenReaderMessage: `${isBLIPermanent(budgetLine) ? `Budget line ${budgetLine.id}` : "Budget line"} ${updatedPhrase(updateCount)} When you're done editing, select ${continueBtnText}.`,
                isCloseable: false,
                isToastMessage: true
            }
        });
    };
    /**
     * Handle editing a budget line
     * @param {Event} e - The event object
     * @returns {void}
     */
    const handleEditBLI = (e) => {
        e.preventDefault();

        if (!tempBudgetLines || !Array.isArray(tempBudgetLines)) {
            console.error("tempBudgetLines is not defined or not an array");
            return;
        }

        const currentBudgetLine = tempBudgetLines.find((bl) => bl.id === budgetLineBeingEdited);

        if (budgetLineBeingEdited == null || !currentBudgetLine) {
            console.error("Invalid budgetLineBeingEdited id");
            return;
        }

        if (isDeObligating) {
            if (
                enteredAmount == null ||
                deObligationSuite
                    .run({ requestedAmount: enteredAmount }, getAmountBeforeDeObligation(currentBudgetLine))
                    .hasErrors()
            ) {
                return;
            }
            // Only the de-obligation and the description are staged; `amount` stays the saved one,
            // and the saved de-obligation is kept beside the staged one so totals show the staged
            // result. On Save & Exit it's sent to the de-obligation endpoint, which applies it to the
            // amount right away (OPS-6672) -- not to the generic budget line update, which rejects
            // any edit to an Obligated line. Figma leaves Description editable here, over the AC's
            // "no other edits"; see the note on OPS-6488.
            dispatch({
                type: "UPDATE_BUDGET_LINE_ITEM",
                payload: {
                    ...currentBudgetLine,
                    _savedDeObligationAmount:
                        currentBudgetLine._savedDeObligationAmount ??
                        currentBudgetLine.requested_de_obligation_amount ??
                        0,
                    requested_de_obligation_amount: enteredAmount,
                    line_description: enteredDescription,
                    deObligationChanged: true
                }
            });
            setHasUnsavedChanges(true);
            focusRowAfterUpdate(currentBudgetLine);
            resetForm();
            return;
        }

        // Match by id (not array position) — tempBudgetLines and the original budgetLines
        // prop can drift out of index-alignment after any add/delete/duplicate, so an
        // index-based lookup here could compare against the wrong BLI's original values.
        const originalBudgetLine = budgetLines.find((bl) => bl.id === budgetLineBeingEdited);

        const payload = buildEditedBudgetLinePayload({
            currentBudgetLine,
            originalBudgetLine,
            servicesComponentNumber,
            grantNumberNumber,
            grantNumbers,
            enteredDescription,
            selectedCan,
            selectedAgreement,
            selectedProcurementShop,
            enteredAmount,
            needByDate,
            isGrant
        });
        dispatch({ type: "UPDATE_BUDGET_LINE_ITEM", payload });
        setHasUnsavedChanges(true);

        focusRowAfterUpdate(currentBudgetLine);
        resetForm();
    };
    /**
     * Handle deleting a budget line
     * @param {number} budgetLineId - The ID of the budget line to delete
     * @returns {void}
     */
    const handleDeleteBudgetLine = (budgetLineId) => {
        const budgetLine = tempBudgetLines.find((bl) => bl.id === budgetLineId);
        setShowModal(true);
        setModalProps({
            heading: `Are you sure you want to delete budget line ${BLILabel(budgetLine)}?`,
            actionButtonText: "Delete",
            handleConfirm: () => {
                dispatch({ type: "DELETE_BUDGET_LINE_ITEM", payload: budgetLine });
                setHasUnsavedChanges(true);
                // A PLANNED/IN_EXECUTION delete routes to an approval change request on save rather
                // than being deleted outright (unless the agreement is Awarded and tracked, where it
                // applies directly instead), so don't claim it was deleted.
                const isRoutedToApproval = isDeletionRoutedToApproval(
                    budgetLine,
                    isSuperUser,
                    tracksContractModifications
                );
                const message = isRoutedToApproval
                    ? `The deletion of budget line ${BLILabel(budgetLine)} has been queued and will be sent to your Division Director for approval when you save.`
                    : `The budget line ${BLILabel(budgetLine)} has been successfully deleted.`;
                setPendingFocus({
                    target: () => addButtonRef.current,
                    alert: {
                        type: "success",
                        message,
                        ...(!isRoutedToApproval && {
                            screenReaderMessage: `${isBLIPermanent(budgetLine) ? `Budget line ${budgetLine.id}` : "Budget line"} deleted. ${budgetLineCount(tempBudgetLines.length - 1)} When you're done editing, select ${continueBtnText}.`
                        }),
                        isCloseable: false,
                        isToastMessage: true
                    }
                });
                resetForm();
            }
        });
    };

    // Moves focus once the page has re-rendered, so the target exists and the dialog's own focus return
    // has already run (WCAG 2.4.3). The toast comes after the focus move so screen readers don't drop it
    // in favour of announcing the newly focused element.
    React.useEffect(() => {
        if (!pendingFocus) return;
        setPendingFocus(null);
        pendingFocus.target()?.focus({ preventScroll: pendingFocus.preventScroll });
        if (pendingFocus.alert) setAlert(pendingFocus.alert);
    }, [pendingFocus, setAlert]);

    /**
     * Set the budget line for editing by its ID
     * @param {number} budgetLineId - The ID of the budget line to edit
     * @returns {void}
     */
    const handleSetBudgetLineForEditingById = (budgetLineId) => {
        resetForm();
        const index = tempBudgetLines.findIndex((budgetLine) => budgetLine.id === budgetLineId);
        if (index !== -1) {
            const {
                services_component_number: serviceComponentNumber,
                grant_number_number: grantNumberNumberForEdit,
                line_description,
                can,
                amount,
                date_needed
            } = tempBudgetLines[index];
            const dateForScreen = formatDateForScreen(date_needed);
            setBudgetLineBeingEdited(budgetLineId);
            setServicesComponentNumber(serviceComponentNumber);
            setGrantNumberNumber(grantNumberNumberForEdit);
            setSelectedCan(can);
            setEnteredAmount(amount);
            setNeedByDate(dateForScreen);
            setEnteredDescription(line_description);
            setIsEditing(true);
            setIsBudgetLineNotDraft(tempBudgetLines[index].status !== BLI_STATUS.DRAFT);
            // Both callers scroll the form to the centre themselves; a focus scroll would cut that short
            setPendingFocus({
                target: () =>
                    document
                        .getElementById("budget-line-form")
                        ?.querySelector("input:not([disabled]), select:not([disabled]), textarea:not([disabled])"),
                preventScroll: true
            });
        }
    };
    /**
     * Confirm the user means to de-obligate, then open the form on an Obligated line with the amount
     * as the only editable field, prefilled with its current de-obligation (staged, or else saved), if any.
     * @param {number} budgetLineId - The ID of the Obligated budget line
     * @returns {void}
     */
    const handleDeObligateBudgetLine = (budgetLineId) => {
        setShowModal(true);
        setModalProps({
            heading:
                "Editing an obligated budget line can only be completed for de-obligations. Do you need to de-obligate funding from this budget line?",
            description:
                "De-obligating funding will update the total for this budget line and the agreement, but will not immediately impact the CAN's available funding. All de-obligations require a contract modification in order to process.",
            actionButtonText: "Yes, De-obligate Funding",
            secondaryButtonText: "Go back",
            handleConfirm: () => {
                const budgetLine = tempBudgetLines.find((bl) => bl.id === budgetLineId);
                handleSetBudgetLineForEditingById(budgetLineId);
                setIsDeObligating(true);
                setEnteredAmount(budgetLine?.requested_de_obligation_amount ?? null);
                scrollToCenter("budget-line-form");
            }
        });
    };
    /**
     * Handle duplicating a budget line
     * @param {number} budgetLineId - The ID of the budget line to duplicate
     * @returns {void}
     */
    const handleDuplicateBudgetLine = (budgetLineId) => {
        const budgetLine = tempBudgetLines.find((bl) => bl.id === budgetLineId);
        if (!budgetLine) {
            return;
        }
        const payload = buildDuplicatedBudgetLineItem(budgetLine, loggedInUserFullName, isGrant);
        dispatch({ type: "ADD_BUDGET_LINE_ITEM", payload });
        resetForm();
    };

    const handleCancel = () => {
        const isCreatingNewAgreement =
            !isEditMode && !isReviewMode && (workflow === "agreement" || canUserEditBudgetLines);
        const heading = isCreatingNewAgreement
            ? "Are you sure you want to cancel creating a new agreement? Your progress will not be saved."
            : "Are you sure you want to cancel editing? Your changes will not be saved.";

        const actionButtonText = isCreatingNewAgreement ? "Cancel Agreement" : "Cancel Edits";

        setShowModal(true);
        setModalProps({
            heading,
            actionButtonText,
            secondaryButtonText: CONTINUE_EDITING_BUTTON_TEXT,
            handleConfirm: () => {
                if (isCreatingNewAgreement) {
                    // Bypass the blocker: this is an intentional, confirmed cancel, and the
                    // success/error alert set below issues its own independent navigate via its
                    // redirectUrl once rendered -- without this, isCreateMode's unconditional
                    // block would otherwise immediately re-intercept that redirect (OPS-1081).
                    isBypassingRef.current = true;
                    // The agreement is only persisted once the user clicks "Create Agreement" on
                    // this step, so at this point selectedAgreement.id may not exist yet — only
                    // call deleteAgreement when there's an actual persisted agreement to remove.
                    if (selectedAgreement?.id) {
                        deleteAgreement(selectedAgreement.id)
                            .unwrap()
                            .then((fulfilled) => {
                                console.log(`DELETE agreement success: ${JSON.stringify(fulfilled, null, 2)}`);
                                setAlert({
                                    type: "success",
                                    heading: "Create New Agreement Cancelled",
                                    message: "Your agreement has been cancelled.",
                                    redirectUrl: "/agreements"
                                });
                            })
                            .catch((rejected) => {
                                console.error(`DELETE agreement rejected: ${JSON.stringify(rejected, null, 2)}`);
                                setAlert({
                                    type: "error",
                                    heading: "Error",
                                    message: "An error occurred while deleting the agreement.",
                                    redirectUrl: "/error"
                                });
                            })
                            .finally(() => {
                                resetForm();
                            });
                    } else {
                        resetForm();
                        setAlert({
                            type: "success",
                            heading: "Create New Agreement Cancelled",
                            message: "Your agreement has been cancelled.",
                            redirectUrl: "/agreements"
                        });
                    }
                } else {
                    // For editing existing agreements or when user can't edit
                    resetForm();
                    dispatch({ type: "RESEED_BUDGET_LINE_ITEMS", payload: [] });
                    setIsEditMode(false);
                    navigate(getBudgetLinesUrl(selectedAgreement?.id));
                    scrollToTop();
                }
            }
        });
    };

    const handleGoBack = () => {
        if (workflow === "none") {
            setIsEditMode(false);
            navigate(`/agreements/${selectedAgreement?.id}`);
        } else {
            goBack();
        }
    };

    /**
     * Create a brand-new agreement along with its not-yet-persisted services components /
     * grant numbers / budget line items, in a single request.
     * @returns {Promise<void>} - The promise
     */
    const handleSaveNewAgreement = React.useCallback(async () => {
        const createAgreementPayload = buildNewAgreementBudgetPayload({
            agreement,
            servicesComponents,
            grantNumbers,
            tempBudgetLines,
            isGrant
        });

        const fulfilled = await addAgreement(createAgreementPayload).unwrap();
        console.log(`CREATE: agreement success: ${JSON.stringify(fulfilled, null, 2)}`);
    }, [agreement, servicesComponents, grantNumbers, tempBudgetLines, isGrant, addAgreement]);

    /**
     * Persist an existing agreement's services components / grant numbers / budget line items,
     * routing financially-changed lines to approval when required.
     * @param {boolean} savedViaModal - Whether this save was triggered from the unsaved-changes blocker modal
     * @param {boolean} approvalConfirmed - Whether the user already confirmed sending to approval (the Modified-LOE contract-modification modal), so the Division-Director modal is skipped
     * @returns {Promise<boolean>} - Whether any BLI had a financial snapshot change
     */
    const handleSaveExistingAgreementBudget = React.useCallback(
        /**
         * @param {boolean} savedViaModal
         * @param {boolean} approvalConfirmed
         */
        async (savedViaModal, approvalConfirmed) => {
            const isThereAnyBLIsFinancialSnapshotChanged = tempBudgetLines.some(
                (tempBudgetLine) => tempBudgetLine.financialSnapshotChanged
            );

            // An Awarded agreement's financial edits apply directly regardless of the modal/
            // blocker/approval flags below — there's no approval of any kind, only recording
            // (handled by the backend), so this always skips straight to persisting.
            const needsGenericFinancialApproval =
                isThereAnyBLIsFinancialSnapshotChanged && !canEditDirectly && !awardedEditAppliesDirectly;
            // savedViaModal (the browser-back blocker's own SaveChangesAndExitModal) and
            // approvalConfirmed (the Modified-LOE contract-modification modal) are both already-
            // confirmed sends to approval, so only show the Division-Director confirmation when
            // neither has happened yet.
            if (needsGenericFinancialApproval && !savedViaModal && !approvalConfirmed) {
                await handleFinancialSnapshotChanges();
            } else {
                await persistEditBundleThenDeObligations();
            }

            return isThereAnyBLIsFinancialSnapshotChanged;
        },
        [
            tempBudgetLines,
            canEditDirectly,
            awardedEditAppliesDirectly,
            handleFinancialSnapshotChanges,
            persistEditBundleThenDeObligations
        ]
    );

    const handleSave = React.useCallback(
        /**
         * @param {boolean} savedViaModal
         * @param {boolean} [suppressErrorAlert]
         * @param {boolean} [suppressSuccessAlert]
         * @param {boolean} [approvalConfirmed] - The user already confirmed sending to approval, so skip the Division-Director modal
         */
        async (savedViaModal, suppressErrorAlert = false, suppressSuccessAlert = false, approvalConfirmed = false) => {
            try {
                let isThereAnyBLIsFinancialSnapshotChanged = false;
                if (!agreement.id) {
                    await handleSaveNewAgreement();
                } else {
                    isThereAnyBLIsFinancialSnapshotChanged = await handleSaveExistingAgreementBudget(
                        savedViaModal,
                        approvalConfirmed
                    );
                }
                suite.reset();
                budgetFormSuite.reset();
                datePickerSuite.reset();
                resetForm();
                // Only a real success leaves edit mode and clears the unsaved-changes flag (OPS-6552
                // review, S1) -- a rejected edit-bundle (nothing saved) must not discard the user's
                // edits, same as a partial save below leaves the rejected de-obligation input intact.
                setIsEditMode(false);
                setHasUnsavedChanges(false);
                if (!suppressSuccessAlert) {
                    showSuccessMessage(isThereAnyBLIsFinancialSnapshotChanged, savedViaModal);
                }
            } catch (error) {
                console.error("Error:", error);
                if (suppressErrorAlert) {
                    throw error;
                }
                if (error?.alertShown) {
                    return;
                }
                // Set when the edit-bundle already committed before the de-obligation bundle then
                // failed (OPS-6552): say so, and leave the rejected de-obligation input in edit mode
                // (handled above by simply not reaching the success path) so the user can fix and
                // retry (AC2), rather than silently discarding it.
                const editBundleAlreadySaved = Boolean(error?.editBundleAlreadySaved);
                // A rejected save (e.g. a Services Component locked by a contract modification in
                // review, OPS-3268) says why; show that here rather than the generic error page.
                const backendMessage = extractBackendErrorMessage(error);
                const partialSavePrefix = editBundleAlreadySaved ? PARTIAL_SAVE_DE_OBLIGATION_FAILED_PREFIX : "";
                // Only the unexplained-failure branch below (no backendMessage, no partialSavePrefix)
                // sets redirectUrl -- it navigates immediately via Alert's own effect, not because the
                // user chose to leave, so, like the other intentional-navigate call sites in this file
                // (showSuccessMessage/handleCancel), it must bypass the blocker here too, or
                // useBlocker intercepts it with an unwanted "Save changes before leaving?" dialog
                // (reachable since this branch, unlike a success, no longer clears hasUnsavedChanges --
                // OPS-6552 review, S1). Without this, confirming that dialog's own retry can even land
                // a SUCCESSFUL save on the generic error page, since its handler still navigates to
                // this stashed destination afterward. Gate on backendMessage too (not just
                // partialSavePrefix) -- isBypassingRef is never reset to false, so setting it on the
                // backendMessage branch (which never redirects and must stay blockable) would silently
                // disable the unsaved-changes guard for the rest of this component's lifetime, even
                // with real unsaved changes still on the page (OPS-6552 review, S1 follow-up).
                if (!partialSavePrefix && !backendMessage) {
                    isBypassingRef.current = true;
                }
                setAlert(
                    backendMessage
                        ? { type: "error", heading: "Error", message: escapeHtml(partialSavePrefix + backendMessage) }
                        : {
                              type: "error",
                              heading: "Error",
                              message: partialSavePrefix
                                  ? `${partialSavePrefix}An error occurred. Please try again.`
                                  : "An error occurred while saving. Please try again.",
                              redirectUrl: partialSavePrefix ? undefined : "/error"
                          }
                );
            } finally {
                scrollToTop();
            }
        },
        [
            agreement,
            handleSaveNewAgreement,
            handleSaveExistingAgreementBudget,
            setAlert,
            setIsEditMode,
            showSuccessMessage,
            resetForm
        ]
    );

    const hasFinancialSnapshotChanges = tempBudgetLines
        .filter((b) => !b.in_review)
        .some((b) => b.financialSnapshotChanged);
    // An Awarded agreement's financial edits are tracked for the next contract modification
    // (requiresContractModification below), never routed to the generic Division-Director
    // financial-approval flow.
    const requiresFinancialApproval = !canEditDirectly && !awardedEditAppliesDirectly && hasFinancialSnapshotChanges;

    // OPS-3072/OPS-3268 (Modified LOE): on an Awarded agreement, saving a delete of a non-Draft BL,
    // an amount/CAN/date edit on a non-Draft BL, or a Services Component add/delete applies
    // directly and is recorded as an "Edit That Requires a Contract Modification" -- surfaced as
    // an informational confirmation, not an approval request (no Division Director approval of
    // any kind). Draft BLs are added, edited, and deleted freely; they only require a contract
    // modification once changed to Planned (on the Change BL Status page). New BLs are always
    // created as Draft, so adding one isn't counted here.
    // Only persisted BLs count: deleting a never-saved BL leaves its temp id in the deleted list.
    const hasDeletedNonDraftBLIs = deletedBudgetLines.some((id) => {
        const bli = budgetLines?.find((b) => b.id === id);
        return bli && bli.status !== BLI_STATUS.DRAFT;
    });
    // $0 puts the line back at its amount before this modification's de-obligation: it's still sent
    // to the de-obligation endpoint, which gives back any saved de-obligation and removes its edit,
    // but it needs no contract modification.
    const hasDeObligationsRequiringModification = tempBudgetLines.some((b) => {
        if (!b.deObligationChanged) return false;
        const stagedAmount = b.requested_de_obligation_amount ?? 0;
        const savedAmount = budgetLines?.find((bl) => bl.id === b.id)?.requested_de_obligation_amount ?? 0;
        return stagedAmount > 0 && stagedAmount !== savedAmount;
    });
    const requiresContractModification =
        awardedEditAppliesDirectly &&
        (hasFinancialSnapshotChanges ||
            hasDeletedNonDraftBLIs ||
            hasServicesComponentAdditionsOrDeletions ||
            hasDeObligationsRequiringModification ||
            hasServicesComponentPeriodEdits);

    useCreateBLIsAndSCsSaveBlocker({
        blocker,
        handleSave,
        isCreateMode,
        requiresFinancialApproval,
        requiresContractModification,
        navigate,
        setIsEditMode,
        setHasUnsavedChanges,
        setShowSaveChangesModal,
        setSaveModalProps
    });

    return {
        allowPastObligateByDates,
        blocker,
        budgetFormSuite,
        budgetLineBeingEdited,
        addButtonRef,
        budgetLinePageErrorsExist,
        budgetLines,
        budgetLinesForCards,
        datePickerSuite,
        scFormSuite,
        nonDraftBudgetLines,
        deletedBudgetLines,
        enteredAmount,
        enteredDescription,
        feesForCards,
        groupedBudgetLinesByServicesComponent,
        groupedBudgetLinesByGrantNumber,
        grantNumbers,
        handleAddBLI,
        handleCancel,
        handleDeleteBudgetLine,
        handleDuplicateBudgetLine,
        handleDeObligateBudgetLine,
        handleEditBLI,
        hasUnsavedChanges,
        setHasUnsavedChanges,
        handleGoBack,
        handleResetForm: resetForm,
        handleSave,
        handleSetBudgetLineForEditingById,
        isBudgetLineNotDraft,
        isDeObligating,
        isEditing,
        modalProps,
        saveModalProps,
        needByDate,
        pageErrors: budgetLinePageErrors,
        res,
        selectedCan,
        servicesComponents,
        servicesComponentNumber,
        grantNumberNumber,
        setGrantNumberNumber,
        setEnteredAmount,
        setEnteredDescription,
        setModalProps,
        setNeedByDate,
        setSelectedCan,
        setServicesComponentNumber,
        setShowModal,
        showSaveChangesModal,
        setShowSaveChangesModal,
        showModal,
        subTotalForCards,
        tempBudgetLines,
        totalsForCards,
        isAgreementNotYetDeveloped,
        requiresFinancialApproval,
        requiresContractModification,
        tracksContractModifications,
        canDeObligateBudgetLines,
        isSuperUser,
        // On an Awarded agreement a non-superuser can't change a saved SC's number or Optional
        // flag (OPS-3268); the backend rejects it too.
        locksServicesComponentNumbers: awardedEditAppliesDirectly,
        effectiveScStartDate,
        effectiveScEndDate
    };
};

export default useCreateBLIsAndSCs;
