import React from "react";
import { useSelector } from "react-redux";
import { useBlocker } from "react-router-dom";
import { useTrailNavigate } from "../../../hooks/useBreadcrumbTrail.hooks";
import {
    useAddAgreementMutation,
    useAddBudgetLineItemMutation,
    useAddGrantNumberMutation,
    useAddServicesComponentMutation,
    useDeleteAgreementMutation,
    useDeleteBudgetLineItemMutation,
    useDeleteGrantNumberMutation,
    useDeleteServicesComponentMutation,
    useSubmitDeObligationMutation,
    useGetServicesComponentsListQuery,
    useGetVersionQuery,
    useUpdateBudgetLineItemMutation,
    useUpdateGrantNumberMutation,
    useUpdateServicesComponentMutation
} from "../../../api/opsAPI";
import {
    cleanBudgetLineItemForApi,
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
    buildEditedBudgetLinePayload,
    buildNewAgreementBudgetPayload,
    buildNewBudgetLineItem,
    buildSaveSuccessAlert,
    clearDeletedServicesComponentLink,
    getServicesComponentAdditionsTrackedForModification,
    getServicesComponentsWithPeriodEdits,
    computeBudgetLinePageErrors,
    feesForCards,
    getBudgetLinesUrl,
    getEffectiveScDateRange,
    isDeletionRoutedToApproval,
    linkBudgetLinesToApi,
    partitionNewAndChanged,
    stripFormOnlyFields,
    subTotalForCards,
    totalsForCards
} from "./CreateBLIsAndSCs.helpers";
import useCreateBLIsAndSCsSaveBlocker from "./useCreateBLIsAndSCsSaveBlocker";

// Statuses whose budget-detail edits apply immediately (no Change Request) when the
// SKIP_CR_FOR_DRAFT_PLANNED capability is ON. Mirrors the backend's DIRECT_BUDGET_EDIT_STATUSES.
const DIRECT_APPLY_STATUSES = [BLI_STATUS.PLANNED, BLI_STATUS.EXECUTING];

/**
 * Create and update services components / grant numbers, returning the newly-created items
 * and the already-persisted items. Takes the RTK mutation trigger functions as parameters since
 * new vs. changed items are persisted via different endpoints depending on entity type
 * (services components vs. grant numbers).
 * @template T
 * @param {T[]} items - Services components or grant numbers.
 * @param {Function} addMutation - The RTK "add" mutation trigger (e.g. addServicesComponent).
 * @param {Function} updateMutation - The RTK "update" mutation trigger (e.g. updateServicesComponent).
 * @param {Map<string, T>} [alreadyCreatedCache] - Items already created by an earlier call in this
 *   edit session, keyed by `.number` (OPS-1081 review round 3, S0; re-keyed from `.id` in round 8,
 *   another S0): a new, not-yet-persisted item has no `id` at all -- neither the add-form hooks
 *   (ServicesComponents.hooks.js, GrantNumbers.hooks.js) nor AgreementEditorContext's reducers ever
 *   stamp one, unlike buildNewBudgetLineItem's client-side id for BLIs -- so keying on `.id` collapsed
 *   every new item of a type onto the single Map key `undefined`, silently dropping all but the last
 *   one's created response on a retried save and nulling any BLI's link to the lost ones. `.number` is
 *   the identifier AgreementEditorContext's own update-reducers already match new items on, and is
 *   unique per agreement for both services components and grant numbers. The editor's local state is
 *   never updated with server-assigned ids after a successful create, so a second call for the same
 *   snapshot would otherwise re-POST (and duplicate) them. Skips those, reusing their cached created
 *   response, and caches any newly-created item for next time.
 * @returns {Promise<{createdItems: T[], existingItems: T[]}>}
 */
const persistPartitionedEntities = async (items, addMutation, updateMutation, alreadyCreatedCache) => {
    const { newItems, existingItems, changedItems } = partitionNewAndChanged(items);
    const itemsToCreate = alreadyCreatedCache
        ? newItems.filter((item) => !alreadyCreatedCache.has(item.number))
        : newItems;
    const alreadyCreatedItems = alreadyCreatedCache
        ? newItems
              .filter((item) => alreadyCreatedCache.has(item.number))
              .map((item) => alreadyCreatedCache.get(item.number))
        : [];
    const createPromise = Promise.all(itemsToCreate.map((item) => addMutation(stripFormOnlyFields(item)).unwrap()));
    const updatePromise = Promise.all(
        changedItems.map((item) => updateMutation({ id: item.id, data: stripFormOnlyFields(item) }).unwrap())
    );
    const [newlyCreatedItems] = await Promise.all([createPromise, updatePromise]);
    if (alreadyCreatedCache) {
        itemsToCreate.forEach((item, index) => alreadyCreatedCache.set(item.number, newlyCreatedItems[index]));
    }
    return { createdItems: [...newlyCreatedItems, ...alreadyCreatedItems], existingItems };
};

/**
 * Waits for every promise to settle, then rejects with the first failure, if any. Unlike Promise.all,
 * a failure doesn't end the save while sibling requests are still running: leaving edit mode then
 * would let the budget-lines page read the API as idle while RTK Query still holds those requests'
 * cache invalidations, and reopening the editor could seed it with stale data.
 * @param {Promise<any>[]} promises
 * @returns {Promise<any[]>} The fulfilled values, in order.
 */
const settleAllOrThrow = async (promises) => {
    const results = await Promise.allSettled(promises);
    const rejected = results.find((result) => result.status === "rejected");
    if (rejected) {
        throw rejected.reason;
    }
    return results.map((result) => result.value);
};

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
    // Budget lines / services components / grant numbers whose create API call has already
    // succeeded once in this edit session, keyed by their pre-creation client-side id (OPS-1081
    // review round 3, S0 continued): handleSaveExistingAgreementBudget can run a second time for
    // the same tempBudgetLines/servicesComponents/grantNumbers snapshot (e.g. the browser-back
    // save-changes modal re-invoking handleSave after an earlier attempt's financial-approval
    // confirmation never resolved) without the editor's local state ever being updated with the
    // server-assigned ids from the first attempt. Without this, a retry would re-POST the same
    // "new" items and create duplicate server-side rows -- silently for budget_line_items, which
    // has no unique constraint to catch it. Services components and grant numbers are cached by
    // their created response (needed to resolve new BLIs' services_component_id/grant_number_id);
    // budget line items only need their presence recorded, so a Set is enough for those.
    const alreadyCreatedServicesComponentsRef = React.useRef(new Map());
    const alreadyCreatedGrantNumbersRef = React.useRef(new Map());
    const alreadyCreatedBudgetLineItemIdsRef = React.useRef(new Set());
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
    const [updateBudgetLineItem] = useUpdateBudgetLineItemMutation();
    const [addBudgetLineItem] = useAddBudgetLineItemMutation();
    const [deleteBudgetLineItem] = useDeleteBudgetLineItemMutation();
    const [submitDeObligation] = useSubmitDeObligationMutation();
    const [hasUnsavedChanges, setHasUnsavedChanges] = React.useState(false);
    const [blockerDisabledForReviewScreen, setBlockerDisabledForReviewScreen] = React.useState(false);
    const [deleteServicesComponent] = useDeleteServicesComponentMutation();
    const [addServicesComponent] = useAddServicesComponentMutation();
    const [updateServicesComponent] = useUpdateServicesComponentMutation();
    const [addGrantNumber] = useAddGrantNumberMutation();
    const [updateGrantNumber] = useUpdateGrantNumberMutation();
    const [deleteGrantNumber] = useDeleteGrantNumberMutation();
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

    /**
     * NOTE: 1st useCallback in this file
     * Handle cleaning up BLIs and updating to the API
     * @param {import("../../../types/BudgetLineTypes").BudgetLine[]} existingBudgetLineItems - The existing budget line items
     * @returns {Promise<any>[]} - The promise
     */
    const handleUpdateBLIsToAPI = React.useCallback(
        (existingBudgetLineItems) => {
            const promises = existingBudgetLineItems.map(async (existingBudgetLineItem) => {
                const { id, data: cleanExistingBLI } = cleanBudgetLineItemForApi(existingBudgetLineItem);

                // A deleted SC's cleared link alone isn't an edit to send.
                const unchangedBudgetLineItem = clearDeletedServicesComponentLink(
                    budgetLines.find((bli) => bli.id === existingBudgetLineItem.id),
                    deletedServicesComponentsIds
                );
                let budgetLineHasChanged =
                    JSON.stringify(existingBudgetLineItem) !== JSON.stringify(unchangedBudgetLineItem); // We have to check every single property to see if there's ANY change
                if (budgetLineHasChanged) {
                    return updateBudgetLineItem({ id, data: cleanExistingBLI }).unwrap();
                }
            });
            return promises;
        },
        [budgetLines, deletedServicesComponentsIds, updateBudgetLineItem]
    );

    /**
     * NOTE: 2nd useCallback in this file
     * Handle deletions of budget lines and service components
     * @returns {Promise<void>} - The promise
     */
    const handleDeletions = React.useCallback(async () => {
        try {
            // BLIs first so a grant number / SC with a SET NULL FK isn't deleted out from under a BLI still
            // referencing it. Each group starts only after the previous one finishes.
            await settleAllOrThrow(deletedBudgetLines.map((id) => deleteBudgetLineItem(id).unwrap()));
            await settleAllOrThrow(deletedServicesComponentsIds.map((id) => deleteServicesComponent(id).unwrap()));
            await settleAllOrThrow((deletedGrantNumbersIds ?? []).map((id) => deleteGrantNumber(id).unwrap()));
        } catch (error) {
            console.error("Error deleting budget lines:", error);
            // e.g. an SC delete blocked on an Awarded agreement (OPS-6440) returns its reason in errors
            const backendMessage = extractBackendErrorMessage(error);
            setAlert({
                type: "error",
                heading: "Error",
                message:
                    backendMessage === undefined
                        ? "An error occurred while deleting budget lines. Please try again."
                        : escapeHtml(backendMessage)
            });
            // Rethrow so handleSave doesn't follow up with a success alert. RTK Query errors are frozen,
            // so wrap the error instead of marking it.
            throw { alertShown: true, cause: error };
        }
    }, [
        deletedServicesComponentsIds,
        deletedGrantNumbersIds,
        deletedBudgetLines,
        deleteServicesComponent,
        deleteGrantNumber,
        deleteBudgetLineItem,
        setAlert
    ]);

    /**
     * NOTE: 3rd useCallback in this file
     * Handle saving the budget lines without financial snapshot changes
     * @param {import("../../../types/BudgetLineTypes").BudgetLine[]} existingBudgetLineItems - The existing budget line items
     * @returns {Promise<void>} - The promise
     */
    const handleRegularUpdates = React.useCallback(
        async (existingBudgetLineItems) => {
            try {
                const updatePromises = handleUpdateBLIsToAPI(existingBudgetLineItems);

                const results = await Promise.all(updatePromises);
                console.log(`${results.filter(Boolean).length} budget lines updated successfully`);
            } catch (error) {
                console.error("Error updating budget lines:", error);
                setAlert({
                    type: "error",
                    heading: "Error",
                    message: "An error occurred while updating budget lines. Please try again."
                });
                throw error; // Re-throw the error to be caught in handleSave
            }
        },
        [handleUpdateBLIsToAPI, setAlert]
    );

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
     * NOTE: 4th useCallback in this file
     * Update the existing budget line items and send them to approval, throwing on any failure.
     * Shared by the two save paths below — the only thing that differs between them is the
     * redirect target and whether the call is gated behind a confirmation modal.
     * @param {import("../../../types/BudgetLineTypes").BudgetLine[]} existingBudgetLineItems - The existing budget line items
     * @param {string|undefined} redirectUrl - Where the success alert should redirect to
     * @returns {Promise<void>} - The promise
     */
    const sendExistingBLIsToApproval = React.useCallback(
        async (existingBudgetLineItems, redirectUrl) => {
            try {
                // Only genuinely unexpected errors (not the awaited-and-handled per-BLI
                // rejections below) should land here — otherwise the partial-failure alert
                // set further down gets immediately overwritten by the generic one here.
                let results;
                try {
                    const updatePromises = handleUpdateBLIsToAPI(existingBudgetLineItems);
                    results = await Promise.allSettled(updatePromises);
                    resetForm();
                } catch (error) {
                    console.error("Error updating budget lines:", error);
                    setAlert({
                        type: "error",
                        heading: "Error",
                        message: "An error occurred while updating budget lines. Please try again.",
                        redirectUrl: "/error"
                    });
                    throw error;
                }

                const rejected = results.filter((result) => result.status === "rejected");
                if (rejected.length > 0) {
                    console.error(rejected[0].reason);
                    setAlert({
                        type: "error",
                        heading: "Error Sending Agreement Edits",
                        message: "There was an error sending your edits for approval. Please try again.",
                        redirectUrl: "/error"
                    });
                    throw new Error("Error sending agreement edits");
                }

                setAlert({
                    type: "success",
                    heading: "Changes Sent to Approval",
                    message:
                        "Your changes have been successfully sent to your Division Director to review. Once approved, they will update on the agreement.",
                    redirectUrl
                });
            } finally {
                setIsEditMode(false);
                scrollToTop();
            }
        },
        [handleUpdateBLIsToAPI, resetForm, setAlert, setIsEditMode]
    );

    /**
     * NOTE: 5th useCallback in this file
     * Handle saving the budget lines with financial snapshot changes via the blocker
     * @param {import("../../../types/BudgetLineTypes").BudgetLine[]} existingBudgetLineItems - The existing budget line items
     * @returns {Promise<void>} - The promise
     */
    const handleFinancialSnapshotChangesViaBlocker = React.useCallback(
        (existingBudgetLineItems) => sendExistingBLIsToApproval(existingBudgetLineItems, blocker.location?.pathname),
        [sendExistingBLIsToApproval, blocker]
    );

    /**
     * NOTE: 6th useCallback in this file
     * Handle saving the budget lines with financial snapshot changes, gated behind a
     * confirmation modal. The modal/promise plumbing stays here (not in sendExistingBLIsToApproval)
     * since `handleSecondary` needs to resolve without sending anything to approval.
     * @param {import("../../../types/BudgetLineTypes").BudgetLine[]} existingBudgetLineItems - The existing budget line items
     * @returns {Promise<void>} - The promise
     */
    const handleFinancialSnapshotChanges = React.useCallback(
        async (existingBudgetLineItems) => {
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
                            await sendExistingBLIsToApproval(
                                existingBudgetLineItems,
                                getBudgetLinesUrl(selectedAgreement?.id)
                            );
                            resolve();
                        } catch (error) {
                            reject(error);
                        }
                    },
                    handleSecondary: abandon
                });
            });
        },
        [sendExistingBLIsToApproval, selectedAgreement?.id, setShowModal, setModalProps]
    );

    /**
     * NOTE: 7th useCallback in this file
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
            const { createdItems: createdServiceComponents, existingItems: existingServicesComponents } =
                await persistPartitionedEntities(
                    servicesComponents,
                    addServicesComponent,
                    updateServicesComponent,
                    alreadyCreatedServicesComponentsRef.current
                );

            // Grant numbers, mirroring the SC create/update above. They must be persisted
            // BEFORE the BLIs so grant BLIs can resolve grant_number_id. See plan §11.
            const { createdItems: createdGrantNumbers, existingItems: existingGrantNumbers } =
                await persistPartitionedEntities(
                    grantNumbers,
                    addGrantNumber,
                    updateGrantNumber,
                    alreadyCreatedGrantNumbersRef.current
                );

            const { newBudgetLineItemsWithIds, existingBudgetLineItemsWithIds } = linkBudgetLinesToApi({
                tempBudgetLines,
                isGrant,
                createdServiceComponents,
                existingServicesComponents,
                createdGrantNumbers,
                existingGrantNumbers
            });
            // Create new budget line items, skipping any already created by an earlier call in
            // this session (see alreadyCreatedBudgetLineItemIdsRef above) so a retry can't
            // duplicate them -- budget_line_items has no unique constraint to catch that.
            const budgetLineItemsToCreate = newBudgetLineItemsWithIds.filter(
                (newBLI) => !alreadyCreatedBudgetLineItemIdsRef.current.has(newBLI.id)
            );
            const creationPromises = budgetLineItemsToCreate.map((newBudgetLineItem) => {
                const { data: cleanNewBLI } = cleanBudgetLineItemForApi(newBudgetLineItem);
                return addBudgetLineItem(cleanNewBLI).unwrap();
            });

            await Promise.all(creationPromises);
            budgetLineItemsToCreate.forEach((newBLI) => alreadyCreatedBudgetLineItemIdsRef.current.add(newBLI.id));
            console.log(`${creationPromises.length} new budget lines created successfully`);

            // De-obligations have their own endpoint; the generic update rejects Obligated lines.
            await Promise.all(
                existingBudgetLineItemsWithIds
                    .filter((bli) => bli.deObligationChanged)
                    .map((bli) =>
                        submitDeObligation({
                            id: bli.id,
                            requestedAmount: bli.requested_de_obligation_amount,
                            lineDescription: bli.line_description
                        }).unwrap()
                    )
            );
            const existingBudgetLineItemsToUpdate = existingBudgetLineItemsWithIds.filter(
                (bli) => !bli.deObligationChanged
            );

            const isThereAnyBLIsFinancialSnapshotChanged = tempBudgetLines.some(
                (tempBudgetLine) => tempBudgetLine.financialSnapshotChanged
            );

            // An Awarded agreement's financial edits apply directly regardless of the modal/
            // blocker/approval flags below — there's no approval of any kind, only recording
            // (handled by the backend), so this always falls through to handleRegularUpdates.
            const needsGenericFinancialApproval =
                isThereAnyBLIsFinancialSnapshotChanged && !canEditDirectly && !awardedEditAppliesDirectly;
            if (needsGenericFinancialApproval && savedViaModal) {
                await handleFinancialSnapshotChangesViaBlocker(existingBudgetLineItemsToUpdate);
            } else if (needsGenericFinancialApproval && approvalConfirmed) {
                await sendExistingBLIsToApproval(
                    existingBudgetLineItemsToUpdate,
                    getBudgetLinesUrl(selectedAgreement?.id)
                );
            } else if (needsGenericFinancialApproval) {
                await handleFinancialSnapshotChanges(existingBudgetLineItemsToUpdate);
            } else {
                await handleRegularUpdates(existingBudgetLineItemsToUpdate);
            }
            await handleDeletions();

            return isThereAnyBLIsFinancialSnapshotChanged;
        },
        [
            servicesComponents,
            addServicesComponent,
            updateServicesComponent,
            grantNumbers,
            addGrantNumber,
            updateGrantNumber,
            tempBudgetLines,
            isGrant,
            addBudgetLineItem,
            submitDeObligation,
            canEditDirectly,
            awardedEditAppliesDirectly,
            handleFinancialSnapshotChanges,
            handleFinancialSnapshotChangesViaBlocker,
            sendExistingBLIsToApproval,
            selectedAgreement?.id,
            handleRegularUpdates,
            handleDeletions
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
                setIsEditMode(false);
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
                // A rejected save (e.g. a Services Component locked by a contract modification in
                // review, OPS-3268) says why; show that here rather than the generic error page.
                const backendMessage = extractBackendErrorMessage(error);
                setAlert(
                    backendMessage
                        ? { type: "error", heading: "Error", message: escapeHtml(backendMessage) }
                        : {
                              type: "error",
                              heading: "Error",
                              message: "An error occurred while saving. Please try again.",
                              redirectUrl: "/error"
                          }
                );
            } finally {
                setIsEditMode(false);
                setHasUnsavedChanges(false);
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
