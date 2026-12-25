import { describe, expect, it } from "vitest";
import {
    getCurrentProcurementTracker,
    getTrackerModificationLabel,
    getViewableProcurementTrackers,
    getCurrentTrackerPerAgreement,
    getNextModificationNumber,
    getUsedModificationNumbers,
    getRequiredStepTypes,
    getRequiredSteps,
    getTrackerAwardRecords,
    getTrackerBudgetLines,
    isContractModTracker,
    getProcurementStepLabels,
    MOD_PROCUREMENT_STEP_LABELS,
    PROCUREMENT_STEP_LABELS
} from "./procurementTracker.helpers";

const initialAward = { id: 1, status: "COMPLETED", award_type: "NEW_AWARD", created_on: "2025-01-01T00:00:00" };
const modTracker = (overrides = {}) => ({
    id: 2,
    status: "ACTIVE",
    award_type: "MODIFICATION",
    agreement_mod_id: 7,
    created_on: "2026-11-02T00:00:00",
    steps: [],
    ...overrides
});

describe("isContractModTracker", () => {
    it("is true only for a MODIFICATION tracker linked to a mod", () => {
        expect(isContractModTracker(modTracker())).toBe(true);
        expect(isContractModTracker(modTracker({ agreement_mod_id: null }))).toBe(false);
        expect(isContractModTracker(initialAward)).toBe(false);
        expect(isContractModTracker(undefined)).toBe(false);
    });
});

describe("getCurrentProcurementTracker", () => {
    it("returns the newest tracker, whatever order the list is in", () => {
        expect(getCurrentProcurementTracker([initialAward, modTracker()])?.id).toBe(2);
        expect(getCurrentProcurementTracker([modTracker(), initialAward])?.id).toBe(2);
    });

    it("returns the newest tracker even when it is completed and an older one is active", () => {
        const olderActive = modTracker({ id: 3, created_on: "2026-01-01T00:00:00" });
        const newerCompleted = modTracker({ id: 4, status: "COMPLETED", created_on: "2026-06-01T00:00:00" });
        expect(getCurrentProcurementTracker([olderActive, newerCompleted])?.id).toBe(4);
    });

    it("ignores inactive trackers", () => {
        const inactive = modTracker({ id: 5, status: "INACTIVE", created_on: "2027-01-01T00:00:00" });
        expect(getCurrentProcurementTracker([initialAward, inactive])?.id).toBe(1);
    });

    it("prefers the active tracker when dates tie", () => {
        const completed = { id: 9, status: "COMPLETED" };
        const active = { id: 8, status: "ACTIVE" };
        expect(getCurrentProcurementTracker([completed, active])?.id).toBe(8);
    });

    it("returns undefined for no trackers", () => {
        expect(getCurrentProcurementTracker(undefined)).toBeUndefined();
        expect(getCurrentProcurementTracker([])).toBeUndefined();
    });
});

describe("getCurrentTrackerPerAgreement", () => {
    it("keeps each agreement's current tracker, or its first one when none is active or completed", () => {
        const trackers = [
            { id: 3, agreement_id: 1, status: "ACTIVE", created_on: "2026-11-02T00:00:00" },
            { id: 1, agreement_id: 1, status: "COMPLETED", created_on: "2025-01-01T00:00:00" },
            { id: 2, agreement_id: 2, status: "INACTIVE", created_on: "2025-06-01T00:00:00" }
        ];
        expect(getCurrentTrackerPerAgreement(trackers).map((tracker) => tracker.id)).toEqual([3, 2]);
        expect(getCurrentTrackerPerAgreement(undefined)).toEqual([]);
    });
});

describe("getRequiredStepTypes / getRequiredSteps", () => {
    const asIsSteps = [
        { step_number: 6, step_type: "AWARD", status: "PENDING" },
        { step_number: 1, step_type: "ACQUISITION_PLANNING", status: "ACTIVE" },
        { step_number: 2, step_type: "PRE_SOLICITATION", status: "SKIPPED" },
        { step_number: 3, step_type: "SOLICITATION", status: "SKIPPED" },
        { step_number: 4, step_type: "EVALUATION", status: "SKIPPED" },
        { step_number: 5, step_type: "PRE_AWARD", status: "PENDING" }
    ];

    it("drops the skipped steps of an As-Is mod, in step order", () => {
        const tracker = modTracker({ steps: asIsSteps });
        expect(getRequiredStepTypes(tracker)).toEqual(["ACQUISITION_PLANNING", "PRE_AWARD", "AWARD"]);
        expect(getRequiredSteps(tracker).map((step) => step.step_number)).toEqual([1, 5, 6]);
    });

    it("keeps all six steps when none are skipped, or with no tracker", () => {
        expect(getRequiredStepTypes({ steps: [] })).toHaveLength(6);
        expect(getRequiredStepTypes(undefined)).toHaveLength(6);
    });
});

describe("getTrackerBudgetLines", () => {
    const lines = [{ id: 1 }, { id: 2 }, { id: 3 }];

    it("returns only a contract mod's own budget lines", () => {
        expect(getTrackerBudgetLines(modTracker({ budget_line_item_ids: [2, 3] }), lines)).toEqual([
            { id: 2 },
            { id: 3 }
        ]);
    });

    it("returns every budget line for the initial award or no tracker", () => {
        expect(getTrackerBudgetLines(initialAward, lines)).toEqual(lines);
        expect(getTrackerBudgetLines(undefined, lines)).toEqual(lines);
        expect(getTrackerBudgetLines(modTracker(), undefined)).toEqual([]);
    });
});

describe("getUsedModificationNumbers", () => {
    const withAwardNumber = (id, modificationNumber) =>
        modTracker({ id, steps: [{ step_type: "AWARD", modification_number: modificationNumber }] });

    it("lists the P numbers on the agreement's other trackers, not Base or the current tracker's own", () => {
        const current = withAwardNumber(10, "P00004");
        const trackers = [
            withAwardNumber(1, "Base"),
            withAwardNumber(2, "P00003"),
            withAwardNumber(3, "P00001"),
            current
        ];
        expect(getUsedModificationNumbers(trackers, current)).toEqual(["P00003", "P00001"]);
        expect(getUsedModificationNumbers(undefined, current)).toEqual([]);
    });
});

describe("getNextModificationNumber", () => {
    const withAwardNumber = (id, modificationNumber) =>
        modTracker({ id, steps: [{ step_type: "AWARD", modification_number: modificationNumber }] });

    it("starts the first mod on P00001 (the initial award's Base doesn't count)", () => {
        const current = modTracker({ id: 10 });
        expect(getNextModificationNumber([withAwardNumber(1, "Base"), current], current)).toBe("P00001");
    });

    it("continues after the highest number used by the agreement's other trackers", () => {
        const current = withAwardNumber(10, null);
        const trackers = [
            withAwardNumber(1, "Base"),
            withAwardNumber(2, "P00003"),
            withAwardNumber(3, "P00001"),
            current
        ];
        expect(getNextModificationNumber(trackers, current)).toBe("P00004");
    });

    it("ignores the current tracker's own stored number", () => {
        const current = withAwardNumber(10, "P00005");
        expect(getNextModificationNumber([withAwardNumber(2, "P00001"), current], current)).toBe("P00002");
    });

    it("returns blank once every number is used", () => {
        const current = modTracker({ id: 10 });
        expect(getNextModificationNumber([withAwardNumber(2, "P00020"), current], current)).toBe("");
    });
});

describe("getTrackerAwardRecords", () => {
    const initialAward = { is_modification: false, agreement_mod_id: null, award_date: "2024-06-20" };
    const awardedMod = { is_modification: true, agreement_mod_id: 1, modification_number: "P00001" };
    const modInProcurement = { is_modification: true, agreement_mod_id: 2, modification_number: null };
    const history = [initialAward, awardedMod, modInProcurement];

    it("gives the initial award and no modification record for the initial award's tracker", () => {
        expect(getTrackerAwardRecords(history, { id: 1, award_type: "NEW_AWARD" })).toEqual({
            awardRecord: initialAward,
            modificationRecord: null
        });
    });

    it("gives a contract mod's tracker its own mod's entry, not the latest awarded mod's", () => {
        expect(getTrackerAwardRecords(history, modTracker({ id: 10, agreement_mod_id: 2 }))).toEqual({
            awardRecord: initialAward,
            modificationRecord: modInProcurement
        });
    });

    it("falls back to empty records while the history hasn't loaded", () => {
        expect(getTrackerAwardRecords(undefined, modTracker({ id: 10, agreement_mod_id: 2 }))).toEqual({
            awardRecord: {},
            modificationRecord: {}
        });
    });
});

describe("getViewableProcurementTrackers", () => {
    it("lists active and completed trackers newest first, leaving out inactive ones", () => {
        const trackers = [
            { id: 1, status: "COMPLETED", created_on: "2024-01-01" },
            { id: 2, status: "INACTIVE", created_on: "2026-12-01" },
            { id: 3, status: "ACTIVE", created_on: "2026-11-01" }
        ];

        expect(getViewableProcurementTrackers(trackers).map((tracker) => tracker.id)).toEqual([3, 1]);
        expect(getViewableProcurementTrackers(undefined)).toEqual([]);
    });
});

describe("getTrackerModificationLabel", () => {
    const awardStep = (number) => ({ step_type: "AWARD", modification_number: number });
    const base = { id: 1, award_type: "NEW_AWARD", agreement_mod_id: null, steps: [awardStep("Base")] };
    const mod = (extra = {}) => ({
        id: 2,
        award_type: "MODIFICATION",
        agreement_mod_id: 20,
        steps: [awardStep(null)],
        ...extra
    });

    it("names the initial award's tracker Base", () => {
        expect(getTrackerModificationLabel(base)).toBe("Base");
    });

    it("shows TBD before the mod's award approval is requested", () => {
        expect(getTrackerModificationLabel(mod())).toBe("TBD");
    });

    it("uses the number saved on the Award step once award approval is requested", () => {
        expect(getTrackerModificationLabel(mod({ steps: [awardStep("P00002")] }))).toBe("P00002");
    });

    it("uses an awarded mod's number", () => {
        expect(getTrackerModificationLabel(mod({ mod_number: "P00003" }))).toBe("P00003");
    });
});

describe("getProcurementStepLabels", () => {
    it("gives a contract mod's tracker the 5 modification step names (OPS-6712)", () => {
        const labels = getProcurementStepLabels(modTracker());

        expect(labels).toBe(MOD_PROCUREMENT_STEP_LABELS);
        expect(
            ["ACQUISITION_PLANNING", "PRE_SOLICITATION", "SOLICITATION", "PRE_AWARD", "AWARD"].map(
                (stepType) => labels[stepType]
            )
        ).toEqual([
            "Modification Planning",
            "Review & Submit to Vendor",
            "Clarification & Review",
            "Pre-Execution",
            "Execution"
        ]);
    });

    it("keeps the award step names for an initial award's tracker or no tracker", () => {
        expect(getProcurementStepLabels(initialAward)).toBe(PROCUREMENT_STEP_LABELS);
        expect(getProcurementStepLabels(undefined)).toBe(PROCUREMENT_STEP_LABELS);
    });
});
