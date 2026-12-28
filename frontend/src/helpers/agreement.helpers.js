import { omit } from "lodash";
import { AGREEMENT_TYPES } from "../components/ServicesComponents/ServicesComponents.constants";
import { NO_DATA } from "../constants";
import { AgreementFields, AgreementType } from "../pages/agreements/agreements.constants";
import { BLI_STATUS, getOriginalObligatedAmount } from "./budgetLines.helpers";
import { convertCodeForDisplay, escapeHtml, formatDate } from "./utils";

export const PARTNER_AGREEMENT_TYPES = [AGREEMENT_TYPES.AA, AGREEMENT_TYPES.IAA];
export const AGREEMENT_TYPE_ORDER = [
    AgreementType.CONTRACT,
    AgreementType.GRANT,
    AGREEMENT_TYPES.PARTNER,
    AgreementType.DIRECT_OBLIGATION,
    AgreementType.MISCELLANEOUS
];

/**
 * Validates if the given budget line is an object.
 * @param {Object} agreement - The agreement object.
 * @throws {Error} Will throw an error if the budget line is not an object.
 */
const handleAgreementProp = (agreement) => {
    if (typeof agreement !== "object") {
        throw new Error(`Agreement must be an object, but got ${typeof agreement}`);
    }
};

/**
 * Returns the first argument that isn't null/undefined. Centralizes the
 * precedence-selection mechanism shared by the agreement-name helpers below, so each one
 * only has to state its own field order (documented beside its export) instead of
 * reimplementing the `??`/`?.` chain ad hoc — the three orders differ intentionally, but
 * should all live here where they're easy to compare. Ref: issue #6144.
 * @param {...(string | undefined | null)} values
 * @returns {string | undefined}
 */
const firstDefined = (...values) => values.find((value) => value !== null && value !== undefined);

/**
 * Nickname-preferred display label for an agreement. Prefers the server-computed
 * `display_name` (which itself prefers `nick_name`); falls back to a local
 * `nick_name`/`name` computation when `display_name` is absent (e.g. ~30 fixtures in
 * `src/tests/data.js` set `name`/`nick_name` but not `display_name`).
 *
 * Deliberately lenient on null/undefined input — unlike most helpers in this file, this
 * does NOT route through `handleAgreementProp` (which throws), because it is called on
 * `budgetLine.agreement`, which can legitimately be absent. Ref: issue #6144.
 * @param {import("../types/AgreementTypes").Agreement | null | undefined} agreement - The agreement object.
 * @returns {string} - The nickname-preferred display label, or "" when agreement is absent.
 */
export const getAgreementDisplayName = (agreement) =>
    firstDefined(agreement?.display_name, agreement?.nick_name?.trim() || agreement?.name) ?? "";

/**
 * Resolves the raw full name from an agreement-title filter option (e.g. an
 * AgreementNameComboBox selection), for sending to backend endpoints whose `name`/
 * `agreement_name` query params match `Agreement.name` only — never the nickname. Falls
 * back to `display_name`/`title` only for option shapes that don't carry a raw `name`.
 * Used by both `getAgreements` and `getBudgetLines` query builders in opsAPI.js — keep
 * them in sync by calling this instead of re-deriving inline. Ref: issue #6144 F5.
 * @param {{name?: string, display_name?: string, title?: string} | null | undefined} option
 * @returns {string | undefined}
 */
export const getAgreementFilterFullName = (option) => firstDefined(option?.name, option?.display_name, option?.title);

/**
 * Resolves the nickname-preferred tag text for an agreement-title filter option, used to
 * both render a filter tag and match it for removal. The tag-rendering and tag-removal
 * call sites must resolve to the same value or the remove ("x") button silently stops
 * working — call this from both instead of re-deriving inline. Ref: issue #6144 F4.
 * @param {{title?: string, display_name?: string, name?: string} | null | undefined} option
 * @returns {string | undefined}
 */
export const getAgreementFilterTagText = (option) => firstDefined(option?.title, option?.display_name, option?.name);

/**
 * Calculates the agreement subtotal based on the agreement and non-DRAFT budget lines.
 * @param {import("../types/AgreementTypes").Agreement} agreement - The agreement object.
 * @returns {number} - The agreement subtotal.
 */
export const getAgreementSubTotal = (agreement) => {
    handleAgreementProp(agreement);

    return (
        agreement.budget_line_items
            ?.filter(({ status, is_obe }) => is_obe || status !== BLI_STATUS.DRAFT)
            .reduce((n, { amount }) => n + amount, 0) || 0
    );
};

/**
 * Calculates the total cost of a list of items, taking into account a fee per item and non-DRAFT budgetlines.
 * @param {import("../types/BudgetLineTypes").BudgetLine[]} budgetLines - The list of items to calculate the total cost for.
 * @param {number | null} feeRate - The fee rate as a percentage (e.g., 5 for 5%).
 * @param {boolean} [includeDraftBLIs] - Whether to include DRAFT budget lines or not.
 * @returns {number} The total cost of the items.
 */
export const calculateAgreementTotal = (budgetLines, feeRate = null, includeDraftBLIs = false) => {
    return (
        budgetLines
            ?.filter(({ status, is_obe }) => (is_obe || includeDraftBLIs ? true : status !== BLI_STATUS.DRAFT))
            .reduce(
                (acc, budgetLine) =>
                    acc +
                    (budgetLine.amount ?? 0) +
                    // When feeRate is provided, calculate fees dynamically from the rate, on the
                    // original obligated amount (a de-obligation doesn't change the fee, OPS-6489).
                    // When feeRate is null, use pre-calculated fees from the budget line
                    (feeRate !== null
                        ? getOriginalObligatedAmount(budgetLine) * (feeRate / 100)
                        : (budgetLine.fees ?? 0)),
                0
            ) || 0
    );
};

/**
 * Calculates the procurement shop fee total based on the budget lines and fee rate.
 * @param {import("../types/BudgetLineTypes").BudgetLine[]} budgetLines - The array of budget line items.
 * @param {number} feeRate - The procurement shop fee rate as a percentage (e.g., 5 for 5%).
 * @returns {number} - The procurement shop fee amount only.
 */
export const calculateFeeTotal = (budgetLines, feeRate) => {
    if (feeRate === null || feeRate === 0 || !budgetLines || budgetLines.length === 0) {
        return 0;
    }

    return (
        budgetLines
            ?.filter(({ status }) => status !== BLI_STATUS.DRAFT)
            .reduce((acc, budgetLine) => acc + getOriginalObligatedAmount(budgetLine) * (feeRate / 100), 0) || 0
    );
};

/**
 * Calculates the procurement shop fees based on the agreement and budget lines.
 * @param {import("../types/AgreementTypes").Agreement} agreement - The agreement object.
 * @param {import("../types/BudgetLineTypes").BudgetLine[]} [budgetLines=[]] - The array of budget line items.
 * @param {boolean} [isAfterApproval=false] - Whether to include DRAFT budget lines or not.
 * @param {number | null} [feeRate=null] - The fee rate as a percentage (e.g., 5 for 5%). If null, uses the agreement's procurement shop fee percentage.
 * @returns {number} - The procurement shop fees.
 */
export const getProcurementShopFees = (agreement, budgetLines = [], isAfterApproval = false, feeRate = null) => {
    handleAgreementProp(agreement);
    if (!agreement.procurement_shop && feeRate === null) {
        return 0;
    }

    const actualFeeRate = feeRate !== null ? feeRate : (agreement.procurement_shop?.fee_percentage ?? 0);

    const lines = budgetLines.length > 0 ? budgetLines : agreement.budget_line_items;

    return (
        lines
            ?.filter(({ status }) => (isAfterApproval ? true : status !== BLI_STATUS.DRAFT))
            .reduce((acc, budgetLine) => acc + getOriginalObligatedAmount(budgetLine) * (actualFeeRate / 100), 0) || 0
    );
};

/**
 * Gets the total fees from backend-calculated BLI fees property.
 * This should be used for displaying current agreement totals (not what-if calculations).
 * OBE BLI fees are also included in the total fees.
 * @param {import("../types/AgreementTypes").Agreement} agreement - The agreement object.
 * @param {boolean} [isAfterApproval=false] - Whether to include DRAFT budget lines or not.
 * @returns {number} - The total fees from backend calculations.
 */
export const getAgreementFeesFromBackend = (agreement, isAfterApproval = false) => {
    handleAgreementProp(agreement);

    return (
        agreement.budget_line_items
            ?.filter(({ status, is_obe }) => (isAfterApproval ? true : is_obe || status !== BLI_STATUS.DRAFT))
            .reduce((acc, { fees = 0 }) => acc + fees, 0) || 0
    );
};

/**
 * Calculates the procurement shop subtotal based on the agreement and budget lines.
 * @param {import("../types/AgreementTypes").Agreement} agreement - The agreement object.
 * @param {import("../types/BudgetLineTypes").BudgetLine[]} [budgetLines] - The array of budget line items.
 * @returns {number} - The procurement shop subtotal.
 */
export const getProcurementShopSubTotal = (agreement, budgetLines = [], isAfterApproval = false) => {
    handleAgreementProp(agreement);
    if (!agreement.procurement_shop) {
        return 0;
    }

    const feeRate = agreement.procurement_shop.fee_percentage;
    if (budgetLines.length > 0) {
        return calculateAgreementTotal(budgetLines, feeRate, isAfterApproval);
    }

    return calculateAgreementTotal(agreement.budget_line_items, feeRate, isAfterApproval);
};

/**
 * Determines if the agreement is not developed yet based on the agreement type and procurement shop.
 * @param {string} agreementType - The type of the agreement.
 * @returns {boolean} - True if the agreement is not developed yet, otherwise false.
 */
export const isNotDevelopedYet = (agreementType) => {
    if (agreementType === AgreementType.DIRECT_OBLIGATION || agreementType === AgreementType.IAA) {
        return true;
    }

    return false;
};

/**
 * Determines if the agreement type is Contract or AA — the only types the Award &
 * Modifications tab/endpoint supports. Mirrors backend's _SUPPORTED_AGREEMENT_TYPES
 * in ops_api/ops/services/agreement_award_history.py; keep both in sync.
 * @param {string} agreementType - The type of the agreement.
 * @returns {boolean} - True if the agreement type is Contract or AA.
 */
export const isContractOrAaAgreement = (agreementType) =>
    agreementType === AgreementType.CONTRACT || agreementType === AgreementType.AA;

/**
 * @param {AgreementType} agreementType
 * @param {boolean} showAllPartners - Whether to show all partner types or not.
 * @returns {string} - The label for the agreement type.
 */

export const getAgreementType = (agreementType, showAllPartners = true) => {
    if (!agreementType) {
        console.error("Agreement type is undefined or null");
        return NO_DATA;
    }

    let agreementTypeLabel = convertCodeForDisplay("agreementType", agreementType);

    if ((agreementType === AGREEMENT_TYPES.AA || agreementType === AGREEMENT_TYPES.IAA) && showAllPartners === false) {
        agreementTypeLabel = "Partner (IAA, AA, IDDA, IPA)";
    }

    return agreementTypeLabel;
};

/**
 * Merges AA and IAA into a single Partner bucket and sorts agreement types for display.
 * @param {Array<{type: string, count: number}>} items
 * @returns {Array<{type: string, count: number}>}
 */
export const groupAndSortAgreementTypeCounts = (items) => {
    if (!items || items.length === 0) {
        return [];
    }

    const merged = {};

    for (const { type, count } of items) {
        const key = PARTNER_AGREEMENT_TYPES.includes(type) ? AGREEMENT_TYPES.PARTNER : type;
        merged[key] = (merged[key] || 0) + count;
    }

    return Object.entries(merged)
        .map(([type, count]) => ({ type, count }))
        .sort((a, b) => {
            const aIndex = AGREEMENT_TYPE_ORDER.indexOf(a.type);
            const bIndex = AGREEMENT_TYPE_ORDER.indexOf(b.type);

            return (
                (aIndex === -1 ? Number.MAX_SAFE_INTEGER : aIndex) - (bIndex === -1 ? Number.MAX_SAFE_INTEGER : bIndex)
            );
        });
};

/**
 * @param {AgreementType} agreementType
 * @param {boolean} abbr - Whether to show the abbreviation or not.
 * @returns {string} - The label for the agreement type.
 */

export const getPartnerType = (agreementType, abbr = true) => {
    if (!agreementType) {
        console.error("Agreement type is undefined or null");
        return NO_DATA;
    }

    let agreementTypeLabel = convertCodeForDisplay("agreementType", agreementType);

    if (agreementType === AGREEMENT_TYPES.AA && abbr === false) {
        agreementTypeLabel = "Assisted Acquisition (AA)";
    }

    if (agreementType === AGREEMENT_TYPES.IAA && abbr === false) {
        agreementTypeLabel = "Inter-Agency Agreements (IAA)";
    }

    return agreementTypeLabel;
};

/**
 *
 * @param {AgreementType} agreementType
 * @returns {string}
 */
export const getFundingMethod = (agreementType) => {
    if (agreementType === AgreementType.AA) {
        return "Advanced Funding";
    }
    return NO_DATA;
};

/**
 * Formats an agreement's period of performance (sc_start_date - sc_end_date) for display.
 * Both dates must be present since they are expected to always be set together in practice.
 * @param {string|null|undefined} startDate - ISO 8601 date string (agreement.sc_start_date)
 * @param {string|null|undefined} endDate - ISO 8601 date string (agreement.sc_end_date)
 * @returns {string} The formatted "MM/DD/YYYY - MM/DD/YYYY" range, or NO_DATA if either date is missing.
 */
export const formatPeriodOfPerformance = (startDate, endDate) => {
    if (!startDate || !endDate) {
        return NO_DATA;
    }
    const start = formatDate(new Date(startDate + "T00:00:00Z"));
    const end = formatDate(new Date(endDate + "T00:00:00Z"));
    return `${start} - ${end}`;
};

// Mapping of AgreementType to the set of visible AgreementFields
const AGREEMENT_TYPE_VISIBLE_FIELDS = {
    [AgreementType.CONTRACT]: new Set([
        AgreementFields.DescriptionAndNotes,
        AgreementFields.PeriodOfPerformance,
        AgreementFields.ContractType,
        AgreementFields.ContractNumber,
        AgreementFields.ServiceRequirementType,
        AgreementFields.ProductServiceCode,
        AgreementFields.ProcurementShop,
        AgreementFields.ProgramSupportCode,
        AgreementFields.AgreementReason,
        AgreementFields.DivisionDirectors,
        AgreementFields.TeamLeaders,
        AgreementFields.Vendor,
        AgreementFields.NickName,
        AgreementFields.Methodologies,
        AgreementFields.SpecialTopic
    ]),
    [AgreementType.AA]: new Set([
        AgreementFields.DescriptionAndNotes,
        AgreementFields.PeriodOfPerformance,
        AgreementFields.ContractType,
        AgreementFields.ContractNumber,
        AgreementFields.ServiceRequirementType,
        AgreementFields.ProductServiceCode,
        AgreementFields.ProcurementShop,
        AgreementFields.ProgramSupportCode,
        AgreementFields.AgreementReason,
        AgreementFields.DivisionDirectors,
        AgreementFields.TeamLeaders,
        AgreementFields.Vendor,
        AgreementFields.PartnerType,
        AgreementFields.FundingMethod,
        AgreementFields.RequestingAgency,
        AgreementFields.ServicingAgency,
        AgreementFields.Methodologies,
        AgreementFields.SpecialTopic,
        AgreementFields.NickName,
        AgreementFields.SpecialTopic,
        AgreementFields.Methodologies
    ]),
    [AgreementType.GRANT]: new Set([
        AgreementFields.DescriptionAndNotes,
        AgreementFields.NickName,
        AgreementFields.NofoNumber,
        AgreementFields.GrantFundingPeriod,
        AgreementFields.NofoPeriod,
        AgreementFields.AlnNumber,
        AgreementFields.DivisionDirectors,
        AgreementFields.TeamLeaders
    ])
    // Add new AgreementTypes here
};

/**
 * @param {AgreementType} agreementType
 * @param {AgreementFields} field
 * @returns
 */
export const isFieldVisible = (agreementType, field) => {
    const visibleFields = AGREEMENT_TYPE_VISIBLE_FIELDS[agreementType];
    return visibleFields ? visibleFields.has(field) : false;
};

/**
 *
 * @param {import("../types/AgreementTypes").Agreement} data
 * @returns
 */

export const cleanAgreementForApi = (data) => {
    const fieldsToRemove = [
        "_meta",
        "budget_line_items",
        "change_requests_in_review",
        "id",
        "in_review",
        "procurement_shop",
        "requesting_agency",
        "servicing_agency", // These two agency objects are not used in the backend. No need to pass them
        "services_components",
        "grant_numbers",
        "created_by",
        "created_on",
        "updated_by",
        "updated_on"
    ];

    const cleanData = omit(data, fieldsToRemove);
    if (typeof cleanData.nick_name === "string") {
        cleanData.nick_name = cleanData.nick_name.trim() || null;
    }

    return {
        id: data.id,
        cleanData
    };
};

/**
 * Builds the clean payload for creating a brand-new agreement via the addAgreement mutation,
 * from the in-progress editor state (AgreementEditorContext). Shared by the Save Draft button
 * (step 2 of the creation wizard) and the "Save changes before leaving?" prompt shown when the
 * user has entered a title but the agreement has no id yet (OPS-1081) — both need the exact
 * same shape, and drifting would silently drop a field like an AA agreement's requesting/
 * servicing agency on one path but not the other.
 * @param {import("../types/AgreementTypes").Agreement} agreement - The in-progress agreement.
 * @returns {Object} - The cleaned payload ready for the addAgreement mutation.
 */
export const buildNewAgreementPayload = (agreement) => {
    const data = {
        ...agreement,
        team_members: (agreement.team_members ?? []).map(formatTeamMember),
        requesting_agency_id: agreement.requesting_agency ? agreement.requesting_agency.id : null,
        servicing_agency_id: agreement.servicing_agency ? agreement.servicing_agency.id : null
    };
    const { cleanData } = cleanAgreementForApi(data);
    return cleanData;
};

/**
 * Creates a brand-new agreement and returns the success alert to show for it. Shared by the
 * Save Draft button and the two "Save changes before leaving?" Save actions (step 1's
 * browser-Back guard and step 2's own navigation blocker) for an agreement that has no id yet —
 * i.e. was never explicitly Save-Drafted before the user tried to leave (OPS-1081).
 * @param {import("../types/AgreementTypes").Agreement} agreement - The in-progress agreement.
 * @param {Function} addAgreement - The addAgreement mutation trigger (useAddAgreementMutation()[0]).
 * @returns {Promise<Object>} - The success alert payload to pass to setAlert. Callers add their
 *   own `redirectUrl` if they're not separately resuming navigation (e.g. via proceedIfBlocked).
 */
export const createNewAgreementDraft = async (agreement, addAgreement) => {
    const cleanData = buildNewAgreementPayload(agreement);
    await addAgreement(cleanData).unwrap();
    return {
        type: "success",
        heading: "Agreement Draft Saved",
        message: `The agreement ${escapeHtml(agreement.name)} has been successfully created.`
    };
};

/**
 * A utility function to remove unnecessary fields from budget line items before sending to the API.
 * This will lower payload size and avoid potential App Gateway errors due to invalid characters.
 * @param {*} budgetLineItems
 * @returns
 */
export const cleanBudgetLineItemsForApi = (budgetLineItems) => {
    return budgetLineItems.map((bli) => {
        const { data: cleanedBLI } = cleanBudgetLineItemForApi(bli);
        return cleanedBLI;
    });
};

/**
 * A utility function to remove unnecessary fields from a budget line item before sending to the API.
 */
export const cleanBudgetLineItemForApi = (data) => {
    const cleanData = { ...data };
    if (data.services_component_id === 0) {
        cleanData.services_component_id = null;
    }
    if (data.grant_number_id === 0) {
        cleanData.grant_number_id = null;
    }
    if (cleanData.date_needed === "--") {
        cleanData.date_needed = null;
    }
    const budgetLineId = cleanData.id;
    delete cleanData.created_by;
    delete cleanData.created_on;
    delete cleanData.updated_on;
    delete cleanData.can;
    delete cleanData.id;
    delete cleanData.in_review;
    delete cleanData.canDisplayName;
    delete cleanData.versions;
    delete cleanData.clin;
    delete cleanData.agreement;
    delete cleanData.financialSnapshotChanged;
    // Response-only / UI-only de-obligation fields; a de-obligation is sent through its own endpoint.
    delete cleanData.requested_de_obligation_amount;
    delete cleanData.deObligationChanged;
    delete cleanData._savedDeObligationAmount;
    delete cleanData.fees;
    delete cleanData.display_title;
    delete cleanData.services_component_number;
    delete cleanData.grant_number_number;
    // UI-only PoP window that may be attached to the BLI for the Obligate By within-PoP
    // validation. Not a backend field — strip it so it never leaks into the API payload
    // (defensive; the edit flow derives it live and doesn't persist it on the BLI).
    delete cleanData.sc_period_start;
    delete cleanData.sc_period_end;
    delete cleanData._meta;
    delete cleanData.tempChangeRequest;
    delete cleanData.financialSnapshot;
    delete cleanData.serviceComponentGroupingLabel;
    delete cleanData._meta;

    return { id: budgetLineId, data: cleanData };
};

/**
 * Tooltip strings shown on a disabled Edit button, explaining why editing is blocked.
 * Kept here so the Details and Budget Lines headers stay in sync and don't drift.
 */
export const EDIT_DISABLED_TOOLTIPS = {
    notTeamMember: "Only team members can edit this agreement",
    notTeamMemberBLStatus: "Only team members listed on this agreement can change a BL status",
    notDeveloped:
        "Agreements that are grants, other partner agreements (IAAs, IPAs, IDDAs), \nor direct obligations have not been developed yet, but are coming soon",
    preAwardInReview:
        "This agreement is In Review for Pre-Award Approval. Edits or changes cannot be made at this time",
    modPreExecutionInReview:
        "This agreement is In Review for Pre-Execution Approval. Edits or changes cannot be made at this time",
    awardInReview: "This agreement is In Review for Award Approval. Edits or changes cannot be made at this time",
    postPreAwardLocked: "This agreement has completed Pre-Award Approval and is locked from further edits",
    modPostPreExecutionLocked: "This agreement has completed Pre-Execution Approval and is locked from further edits",
    allBudgetLinesInReview: "Budget lines In Review Status cannot be sent for status changes",
    awardedNoDraftBLIs: "Awarded agreements require a Contract Modification to execute Planned Budget Lines"
};

/**
 * Heading for the informational confirmation shown before saving edits on an Awarded agreement
 * (OPS-3072/OPS-3268): they apply directly, with no Division Director approval, and are tracked
 * on the Award & Modifications Tab for the next contract modification. Shared by every save path,
 * including a COR change (OPS-3153), which is recorded pending instead of applied.
 */
export const CONTRACT_MODIFICATION_NOTICE_HEADING =
    "This agreement has already been awarded and any changes will require a contract modification. Changes on Awarded Agreements will be tracked on the Award & Modifications Tab where you can take further action.";

export const CONTINUE_EDITING_BUTTON_TEXT = "Continue Editing";
export const SAVE_CHANGES_BEFORE_LEAVING_HEADING = "Save changes before leaving?";
export const UNSAVED_CHANGES_WILL_BE_LOST_MESSAGE =
    "You have unsaved changes. If you leave without saving, these changes will be lost.";
export const LEAVE_WITHOUT_SAVING_BUTTON_TEXT = "Leave without saving";
// Per UX: the agreement-creation wizard (steps 1-3) never offers to save on browser-Back -- only
// warns, since the user must take an explicit, intentional Save/Save Draft/Create Agreement
// action elsewhere on the page to persist anything. Distinct wording from
// SAVE_CHANGES_BEFORE_LEAVING_HEADING/UNSAVED_CHANGES_WILL_BE_LOST_MESSAGE above, which stay
// unchanged for every other caller (CAN Funding, Project Detail, editing an existing agreement).
export const CREATE_AGREEMENT_UNSAVED_CHANGES_HEADING = "Save changes before leaving";
export const CREATE_AGREEMENT_UNSAVED_CHANGES_MESSAGE =
    "You have unsaved changes for creating a new agreement. If you leave, these changes will be lost.";
export const GO_BACK_BUTTON_TEXT = "Go back";

/**
 * Whether a COR change on an agreement will be tracked as an "Edit That Requires a Contract
 * Modification" (OPS-3153, #3269): any COR change on an Awarded Contract/AA agreement with the
 * flag on, including promoting the Alternate COR. Mirrors
 * AgreementsService._tracks_project_officer_change; the backend enforces it, this only drives the
 * confirmation modal.
 *
 * @param {Object} params
 * @param {boolean} params.tracksContractModifications - Awarded Contract/AA with the flag on.
 * @param {number|null|undefined} params.savedProjectOfficerId - The COR saved on the agreement.
 * @param {number|null|undefined} params.projectOfficerId - The COR in the form.
 * @returns {boolean}
 */
export const isCorChangeTrackedAsContractModification = ({
    tracksContractModifications,
    savedProjectOfficerId,
    projectOfficerId
}) => Boolean(tracksContractModifications && projectOfficerId && projectOfficerId !== savedProjectOfficerId);

/**
 * Selects the tooltip shown on a disabled Edit button based on why editing is blocked.
 * Consulted only when the button is disabled. Precedence (first match wins): not a team
 * member, then not developed, then the review/lock states, then all-budget-lines-in-review.
 * @param {Object} params
 * @param {boolean} params.canUserEdit - Whether the user has base edit permission (superuser or team member).
 * @param {boolean} [params.isAgreementNotDeveloped] - Whether the agreement type is not developed yet.
 * @param {boolean} [params.isPreAwardInReview] - Whether pre-award approval is in review.
 * @param {boolean} [params.isContractMod] - Whether that approval is a contract mod's, which calls it Pre-Execution.
 * @param {boolean} [params.isAwardInReview] - Whether award approval is in review.
 * @param {boolean} [params.isPostPreAwardLocked] - Whether the agreement is permanently locked after full pre-award approval.
 * @param {boolean} [params.allBudgetLinesInReview] - Whether all budget lines are in review (Budget Lines tab only).
 * @returns {string} - The tooltip label to display.
 */
export const getEditDisabledTooltip = ({
    canUserEdit = false,
    isAgreementNotDeveloped = false,
    isPreAwardInReview = false,
    isContractMod = false,
    isAwardInReview = false,
    isPostPreAwardLocked = false,
    allBudgetLinesInReview = false
}) => {
    switch (true) {
        case !canUserEdit:
            return EDIT_DISABLED_TOOLTIPS.notTeamMember;
        case isAgreementNotDeveloped:
            return EDIT_DISABLED_TOOLTIPS.notDeveloped;
        case isPreAwardInReview:
            return isContractMod
                ? EDIT_DISABLED_TOOLTIPS.modPreExecutionInReview
                : EDIT_DISABLED_TOOLTIPS.preAwardInReview;
        case isAwardInReview:
            return EDIT_DISABLED_TOOLTIPS.awardInReview;
        case isPostPreAwardLocked:
            return isContractMod
                ? EDIT_DISABLED_TOOLTIPS.modPostPreExecutionLocked
                : EDIT_DISABLED_TOOLTIPS.postPreAwardLocked;
        case allBudgetLinesInReview:
            return EDIT_DISABLED_TOOLTIPS.allBudgetLinesInReview;
        default:
            // Defensive fallback: this should be unreachable. Every parent code path that makes the
            // button disabled while `canUserEdit` is true also sets one of the reason flags above.
            // If a new blocking reason is added without a matching flag, it lands here — treat that
            // as a bug in the caller and add the flag rather than relying on this generic message.
            return EDIT_DISABLED_TOOLTIPS.notTeamMember;
    }
};

export const formatTeamMember = (team_member) => {
    return {
        id: team_member.id,
        full_name: team_member.full_name,
        email: team_member.email
    };
};

/**
 * Build the alert payload shown when a procurement-shop change is sent to the
 * Division Director for approval. The agreement edit form and the review-flow
 * edit page both render this same notice; keeping it here prevents the two
 * call sites from drifting.
 *
 * @param {Object} params
 * @param {Array}  params.budgetLines - The agreement's budget line items.
 * @param {Object} params.oldProcurementShop - The shop currently on the agreement.
 * @param {Object} params.newProcurementShop - The shop the user has selected.
 * @param {string} [params.redirectUrl] - Optional redirect attached to the alert.
 * @returns {{type: string, heading: string, message: string, redirectUrl?: string}}
 */
export const buildProcurementShopChangeAlert = ({
    budgetLines,
    oldProcurementShop,
    newProcurementShop,
    redirectUrl
}) => {
    const oldTotal = calculateAgreementTotal(budgetLines ?? [], oldProcurementShop?.fee_percentage ?? 0);
    const newTotal = calculateAgreementTotal(budgetLines ?? [], newProcurementShop?.fee_percentage ?? 0);
    const procurementShopChanges = `Procurement Shop: ${oldProcurementShop?.name} (${oldProcurementShop?.abbr}) to ${newProcurementShop?.name} (${newProcurementShop?.abbr})`;
    const feeRateChanges = `Fee Rate: ${oldProcurementShop?.fee_percentage}% to ${newProcurementShop?.fee_percentage}%`;
    const feeTotalChanges = `Fee Total: $${oldTotal} to $${newTotal}`;

    return {
        type: "success",
        heading: "Changes Sent to Approval",
        message:
            `Your changes have been successfully sent to your Division Director to review. Once approved, they will update on the agreement.\n\n` +
            `<strong>Pending Changes:</strong>\n` +
            `<ul><li>${procurementShopChanges}</li>` +
            `<li>${feeRateChanges}</li>` +
            `<li>${feeTotalChanges}</li></ul>`,
        ...(redirectUrl ? { redirectUrl } : {})
    };
};
