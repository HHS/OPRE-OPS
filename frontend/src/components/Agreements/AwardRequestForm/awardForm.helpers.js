/**
 * Format vendor type enum value for human-readable display.
 * @param {string} vendorType - e.g. "VendorType.SMALL_BUSINESS" or "SMALL_BUSINESS"
 * @returns {string}
 */
export const formatVendorType = (vendorType) => {
    if (!vendorType) return "";

    // Strip "VendorType." prefix if present
    const cleanType = vendorType.replace(/^VendorType\./, "");

    const typeMap = {
        SMALL_BUSINESS: "Small Business",
        EIGHT_A: "8(a)",
        HUBZONE: "HUBZone",
        WOMAN_OWNED: "Woman-Owned Small Business",
        VETERAN_OWNED: "Veteran-Owned Small Business",
        SERVICE_DISABLED_VETERAN_OWNED: "Service-Disabled Veteran-Owned Small Business",
        LARGE_BUSINESS: "Large Business",
        OTHER: "Other"
    };

    return typeMap[cleanType] || vendorType;
};

/**
 * Default Modification # value for a new award.
 * @type {string}
 */
export const DEFAULT_MODIFICATION_NUMBER = "Base";

/**
 * Modification # dropdown options for Step 6 (OPS-5892).
 * For a new award the value is "Base"; future modification versions are P00001..P00020.
 * Built once at module load — the list is static, so it must not be rebuilt on every render.
 * Mirrored server-side by AWARD_MODIFICATION_NUMBERS in backend/models/procurement_tracker.py.
 * @type {readonly string[]}
 */
export const MODIFICATION_NUMBER_OPTIONS = Object.freeze([
    DEFAULT_MODIFICATION_NUMBER,
    ...Array.from({ length: 20 }, (_, i) => `P${String(i + 1).padStart(5, "0")}`)
]);

/**
 * The Modification # options for a tracker's award. A contract mod comes after the initial award,
 * so its award can't be "Base" (OPS-6513); the backend rejects it too.
 * @param {boolean} isContractMod - Whether the tracker is a contract mod's.
 * @returns {readonly string[]}
 */
export const getModificationNumberOptions = (isContractMod) =>
    isContractMod
        ? MODIFICATION_NUMBER_OPTIONS.filter((option) => option !== DEFAULT_MODIFICATION_NUMBER)
        : MODIFICATION_NUMBER_OPTIONS;

/**
 * @typedef {Object} AwardFieldValues
 * @property {string} agreementTitle
 * @property {string} modificationNumber
 * @property {string} purchaseOrderNumber
 * @property {string} taskOrderNumber
 */

/**
 * Baseline values for the four OPS-5892 award fields.
 *
 * Used for BOTH the initial seeding of form state and the `hasChanged` comparison, so a pristine
 * form can never trip the navigation blocker. Values come from a prior step 6 submission when one
 * exists (the decline → resubmit path on the request page, and every visit to the edit page) and
 * otherwise fall back to the current agreement name / "Base" defaults.
 *
 * Empty strings are treated as "not provided" so a blank stored Modification # can never leave the
 * <select> on a value it has no option for.
 *
 * @param {any} step6 - The step 6 object from the active procurement tracker, if loaded.
 * @param {any} agreement - The agreement, if loaded.
 * @param {string} [defaultModificationNumber] - Modification # to start on when none is stored:
 *   "Base" for the initial award; the next P number (or "") for a contract mod (OPS-6513).
 * @returns {AwardFieldValues}
 */
export const getSeededAwardFields = (step6, agreement, defaultModificationNumber = DEFAULT_MODIFICATION_NUMBER) => ({
    agreementTitle: step6?.agreement_title || agreement?.name || "",
    modificationNumber: step6?.modification_number || defaultModificationNumber,
    purchaseOrderNumber: step6?.purchase_order_number || "",
    taskOrderNumber: step6?.task_order_number || ""
});

/**
 * Whether any of the four OPS-5892 award fields differ from their seeded baseline.
 *
 * Text fields are compared trimmed because trimmed values are what gets submitted — otherwise
 * adding a trailing space would mark the form dirty while saving nothing.
 *
 * @param {AwardFieldValues} current - Current form values.
 * @param {AwardFieldValues} seeded - Baseline from {@link getSeededAwardFields}.
 * @returns {boolean}
 */
export const hasAwardFieldChanges = (current, seeded) =>
    current.agreementTitle.trim() !== seeded.agreementTitle.trim() ||
    current.modificationNumber !== seeded.modificationNumber ||
    current.purchaseOrderNumber.trim() !== seeded.purchaseOrderNumber.trim() ||
    current.taskOrderNumber.trim() !== seeded.taskOrderNumber.trim();

/**
 * Whether any non-Draft budget line this award covers still has no CLIN, counting CLINs picked on
 * the form but not saved yet.
 *
 * Pass only the lines the award covers (`getTrackerBudgetLines`): a contract mod's award
 * needs CLINs on its own lines, not on the agreement's earlier Obligated lines or on Planned
 * lines that belong to no award yet (OPS-6513).
 *
 * @param {Array<{ id: number, status: string, clin_id?: number | null }>} budgetLines
 * @param {Record<number, number>} clinAssignments - Budget line id → CLIN id picked on the form.
 * @returns {boolean}
 */
export const hasMissingClins = (budgetLines, clinAssignments) =>
    budgetLines.some((bli) => bli.status !== "DRAFT" && !clinAssignments[bli.id] && !bli.clin_id);

/**
 * Whether the user can change the CLIN on one of the agreement's earlier lines on a contract mod's
 * award page, i.e. a line outside the mod (OPS-6513). Anyone can change the mod's own lines.
 *
 * The Budget Team can change a Planned or Executing line's CLIN. An Obligated line's CLIN is
 * awarded, so only a super user can change it, matching the backend's editable statuses.
 *
 * @param {{ status: string }} budgetLine
 * @param {{ isBudgetTeam: boolean, isSuperUser: boolean }} user
 * @returns {boolean}
 */
export const canEditEarlierLineClin = (budgetLine, { isBudgetTeam, isSuperUser }) =>
    isSuperUser || (isBudgetTeam && ["PLANNED", "IN_EXECUTION"].includes(budgetLine?.status));
