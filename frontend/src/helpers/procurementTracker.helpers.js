import {
    PROCUREMENT_STEP_STATUS,
    PROCUREMENT_TRACKER_STATUS
} from "../components/Agreements/ProcurementTracker/ProcurementTracker.constants";

/**
 * Display names for the procurement tracker steps, by step type.
 * @type {Readonly<Record<string, string>>}
 */
export const PROCUREMENT_STEP_LABELS = Object.freeze({
    ACQUISITION_PLANNING: "Acquisition Planning",
    PRE_SOLICITATION: "Pre-Solicitation",
    SOLICITATION: "Solicitation",
    EVALUATION: "Evaluation",
    PRE_AWARD: "Pre-Award",
    AWARD: "Award"
});

/**
 * Every procurement tracker step type, in step-number order (step 1 first).
 * @type {readonly string[]}
 */
export const PROCUREMENT_STEP_ORDER = Object.freeze(Object.keys(PROCUREMENT_STEP_LABELS));

/**
 * Display names for a contract mod's tracker steps, by step type (OPS-6712). A mod reuses the award
 * step rows but has its own five steps; it always skips EVALUATION, which has no mod step.
 * @type {Readonly<Record<string, string>>}
 */
export const MOD_PROCUREMENT_STEP_LABELS = Object.freeze({
    ACQUISITION_PLANNING: "Modification Planning",
    PRE_SOLICITATION: "Review & Submit to Vendor",
    SOLICITATION: "Clarification & Review",
    EVALUATION: "Evaluation",
    PRE_AWARD: "Pre-Execution",
    AWARD: "Execution"
});

/** A contract mod's Modification #: P00001 to P00020 (OPS-5892). */
const MOD_NUMBER_PATTERN = /^P(\d{5})$/;
const MAX_MOD_NUMBER = 20;

/**
 * @typedef {import("../types/ProcurementTrackerTypes").ProcurementTracker} ProcurementTracker
 */

// Newest first; on a tie, an ACTIVE tracker before a COMPLETED one, then the higher id.
const newestFirst = (/** @type {ProcurementTracker} */ a, /** @type {ProcurementTracker} */ b) => {
    const byDate = String(b.created_on ?? "").localeCompare(String(a.created_on ?? ""));
    if (byDate !== 0) return byDate;
    const isActive = (/** @type {ProcurementTracker} */ t) => (t.status === PROCUREMENT_TRACKER_STATUS.ACTIVE ? 1 : 0);
    const byStatus = isActive(b) - isActive(a);
    return byStatus !== 0 ? byStatus : (b.id ?? 0) - (a.id ?? 0);
};

/**
 * Whether a tracker is a contract mod's own procurement cycle (OPS-6513), rather than the
 * agreement's initial award.
 * @param {ProcurementTracker | undefined | null} tracker
 * @returns {boolean}
 */
export const isContractModTracker = (tracker) =>
    tracker?.award_type === "MODIFICATION" && tracker?.agreement_mod_id != null;

/**
 * The tracker the Procurement Tracker tab (and the approval pages reached from it) shows: the most
 * recent one, which is the latest contract mod's once there is one (OPS-6513). Inactive trackers
 * are ignored.
 * @param {ProcurementTracker[] | undefined | null} trackers
 * @returns {ProcurementTracker | undefined}
 */
export const getCurrentProcurementTracker = (trackers) => getViewableProcurementTrackers(trackers)[0];

/**
 * The trackers the Procurement Tracker tab's Modification # select offers, newest first: every
 * active or completed one (the initial award's and each contract mod's, OPS-6513).
 * @param {ProcurementTracker[] | undefined | null} trackers
 * @returns {ProcurementTracker[]}
 */
export const getViewableProcurementTrackers = (trackers) =>
    [...(trackers ?? [])]
        .filter(
            (tracker) =>
                tracker.status === PROCUREMENT_TRACKER_STATUS.ACTIVE ||
                tracker.status === PROCUREMENT_TRACKER_STATUS.COMPLETED
        )
        .sort(newestFirst);

/**
 * A tracker's name in the Modification # select: "Base" for the initial award's, and a contract
 * mod's Modification # (P00001…). The COR picks the number when requesting the mod's award approval,
 * which saves it on the Award step; it's copied to the mod (`mod_number`) at award approval. Until
 * the request is sent the mod has no number, so it shows "TBD".
 * @param {ProcurementTracker} tracker
 * @returns {string}
 */
export const getTrackerModificationLabel = (tracker) => {
    if (!isContractModTracker(tracker)) {
        return "Base";
    }
    const awardStepNumber = (tracker.steps ?? [])
        .map((step) => /** @type {any} */ (step).modification_number ?? "")
        .find((number) => MOD_NUMBER_PATTERN.test(number));
    return awardStepNumber || tracker.mod_number || "TBD";
};

/**
 * One tracker per agreement, for views that list agreements by tracker (the procurement
 * dashboard): each agreement's current tracker ({@link getCurrentProcurementTracker}), or its first
 * listed one when none is active or completed. An agreement with a contract mod has more than one
 * tracker (OPS-6513).
 * @param {ProcurementTracker[] | undefined | null} trackers
 * @returns {ProcurementTracker[]}
 */
export const getCurrentTrackerPerAgreement = (trackers) => {
    /** @type {Map<number, ProcurementTracker[]>} */
    const byAgreement = new Map();
    for (const tracker of trackers ?? []) {
        const group = byAgreement.get(tracker.agreement_id) ?? [];
        group.push(tracker);
        byAgreement.set(tracker.agreement_id, group);
    }
    return [...byAgreement.values()].map((group) => getCurrentProcurementTracker(group) ?? group[0]);
};

/**
 * The step names for a tracker, by step type: a contract mod's own names, or the award's.
 * @param {ProcurementTracker | undefined | null} tracker
 * @returns {Readonly<Record<string, string>>}
 */
export const getProcurementStepLabels = (tracker) =>
    isContractModTracker(tracker) ? MOD_PROCUREMENT_STEP_LABELS : PROCUREMENT_STEP_LABELS;

/**
 * The steps this tracker's procurement cycle needs, in order. A contract mod skips step 4, and
 * steps 2-3 too unless it's Modified LOE, so it has five or three (OPS-6712); an award has all six.
 * @param {ProcurementTracker | undefined | null} tracker
 * @returns {ProcurementTracker["steps"]}
 */
export const getRequiredSteps = (tracker) =>
    [...(tracker?.steps ?? [])]
        .filter((step) => step.status !== PROCUREMENT_STEP_STATUS.SKIPPED)
        .sort((a, b) => (a.step_number ?? 0) - (b.step_number ?? 0));

/**
 * The step types this tracker's procurement cycle needs, in order: every type except the ones the
 * tracker marks SKIPPED (step 4 of every contract mod, and 2-3 of all but Modified LOE, OPS-6712).
 * With no tracker, all six.
 * @param {ProcurementTracker | undefined | null} tracker
 * @returns {string[]}
 */
export const getRequiredStepTypes = (tracker) => {
    const skipped = new Set(
        (tracker?.steps ?? [])
            .filter((step) => step.status === PROCUREMENT_STEP_STATUS.SKIPPED)
            .map((step) => step.step_type)
    );
    return PROCUREMENT_STEP_ORDER.filter((stepType) => !skipped.has(stepType));
};

/**
 * The budget lines a tracker covers: a contract mod's own lines, or every line for the initial award.
 * @template {{ id: number }} T
 * @param {ProcurementTracker | undefined | null} tracker
 * @param {T[] | undefined | null} budgetLines
 * @returns {T[]}
 */
export const getTrackerBudgetLines = (tracker, budgetLines) => {
    const lines = budgetLines ?? [];
    if (!isContractModTracker(tracker)) {
        return lines;
    }
    const ids = new Set(tracker?.budget_line_item_ids ?? []);
    return lines.filter((line) => ids.has(line.id));
};

/**
 * The P numbers (Modification #) already used on the agreement's other trackers' Award steps. The
 * current tracker's own number isn't counted, so it stays selectable when its award is edited.
 * @param {ProcurementTracker[] | undefined | null} trackers
 * @param {ProcurementTracker | undefined | null} currentTracker
 * @returns {string[]}
 */
export const getUsedModificationNumbers = (trackers, currentTracker) =>
    (trackers ?? [])
        .filter((tracker) => tracker.id !== currentTracker?.id)
        .flatMap((tracker) => tracker.steps ?? [])
        .map((step) => /** @type {any} */ (step).modification_number ?? "")
        .filter((number) => MOD_NUMBER_PATTERN.test(number));

/**
 * The default Modification # for a contract mod's Award step: the number after the highest one
 * already used on the agreement's other trackers (P00001 for the first mod). Returns "" when every
 * number is used, so the user must pick one.
 * @param {ProcurementTracker[] | undefined | null} trackers
 * @param {ProcurementTracker | undefined | null} currentTracker
 * @returns {string}
 */
export const getNextModificationNumber = (trackers, currentTracker) => {
    const used = getUsedModificationNumbers(trackers, currentTracker).map((number) =>
        Number(/** @type {RegExpExecArray} */ (MOD_NUMBER_PATTERN.exec(number))[1])
    );
    const next = (used.length ? Math.max(...used) : 0) + 1;
    return next > MAX_MOD_NUMBER ? "" : `P${String(next).padStart(5, "0")}`;
};

/**
 * The Award & Modification History records an approval page's agreement details show for a tracker:
 * the initial award's (Contract #, Vendor), and for a contract mod's tracker that mod's own entry, whose
 * date, number and amount stay TBD until its award is approved (OPS-6513).
 * @param {any[] | undefined | null} awardHistory - The agreement's award history records
 * @param {ProcurementTracker | undefined | null} tracker
 * @returns {{ awardRecord: any, modificationRecord: any }} `modificationRecord` is null for the
 *   initial award's tracker, and an empty object when the mod's entry hasn't loaded.
 */
export const getTrackerAwardRecords = (awardHistory, tracker) => {
    const records = awardHistory ?? [];
    const awardRecord = records.find((record) => !record.is_modification) ?? {};
    if (!isContractModTracker(tracker)) {
        return { awardRecord, modificationRecord: null };
    }
    const modificationRecord = records.find((record) => record.agreement_mod_id === tracker?.agreement_mod_id) ?? {};
    return { awardRecord, modificationRecord };
};
