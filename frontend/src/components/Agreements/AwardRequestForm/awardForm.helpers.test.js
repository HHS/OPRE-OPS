import { describe, expect, it } from "vitest";
import {
    canEditEarlierLineClin,
    DEFAULT_MODIFICATION_NUMBER,
    getModificationNumberOptions,
    getSeededAwardFields,
    hasAwardFieldChanges,
    hasMissingClins,
    MODIFICATION_NUMBER_OPTIONS
} from "./awardForm.helpers";

describe("MODIFICATION_NUMBER_OPTIONS", () => {
    // The backend validates modification_number with validate.OneOf(AWARD_MODIFICATION_NUMBERS).
    // If this list drifts from that one, valid dropdown selections start returning 400.
    it("matches the server-side vocabulary: Base plus P00001..P00020", () => {
        expect(MODIFICATION_NUMBER_OPTIONS).toEqual([
            "Base",
            ...Array.from({ length: 20 }, (_, i) => `P${String(i + 1).padStart(5, "0")}`)
        ]);
    });

    it("is a stable module-level constant so it is not rebuilt per render", () => {
        expect(Object.isFrozen(MODIFICATION_NUMBER_OPTIONS)).toBe(true);
    });
});

describe("getModificationNumberOptions", () => {
    it("offers Base and every P number for the initial award", () => {
        expect(getModificationNumberOptions(false)).toEqual(MODIFICATION_NUMBER_OPTIONS);
    });

    it("leaves out Base for a contract mod's award (OPS-6513)", () => {
        expect(getModificationNumberOptions(true)).toEqual(MODIFICATION_NUMBER_OPTIONS.slice(1));
        expect(getModificationNumberOptions(true)).not.toContain("Base");
    });
});

describe("getSeededAwardFields", () => {
    it("starts on the given default Modification # when none is stored (a contract mod, OPS-6513)", () => {
        expect(getSeededAwardFields(undefined, { name: "Title" }, "P00002").modificationNumber).toBe("P00002");
        expect(getSeededAwardFields({ modification_number: "" }, { name: "Title" }, "").modificationNumber).toBe("");
        expect(getSeededAwardFields({ modification_number: "P00004" }, {}, "P00002").modificationNumber).toBe("P00004");
    });

    it("prefers step 6 values over the agreement name", () => {
        const seeded = getSeededAwardFields(
            {
                agreement_title: "Signed Award Title",
                modification_number: "P00003",
                purchase_order_number: "ODN-77",
                task_order_number: "TO-88"
            },
            { name: "Working Title" }
        );
        expect(seeded).toEqual({
            agreementTitle: "Signed Award Title",
            modificationNumber: "P00003",
            purchaseOrderNumber: "ODN-77",
            taskOrderNumber: "TO-88"
        });
    });

    it("falls back to the agreement name and defaults when step 6 has no values", () => {
        expect(getSeededAwardFields(undefined, { name: "Working Title" })).toEqual({
            agreementTitle: "Working Title",
            modificationNumber: DEFAULT_MODIFICATION_NUMBER,
            purchaseOrderNumber: "",
            taskOrderNumber: ""
        });
    });

    it("treats stored empty strings as not provided", () => {
        // A blank stored Modification # must never leave the <select> on a value it has no option for.
        const seeded = getSeededAwardFields(
            { agreement_title: "", modification_number: "", purchase_order_number: "", task_order_number: "" },
            { name: "Working Title" }
        );
        expect(seeded.agreementTitle).toBe("Working Title");
        expect(seeded.modificationNumber).toBe(DEFAULT_MODIFICATION_NUMBER);
    });

    it("returns empty strings when neither step 6 nor the agreement has loaded", () => {
        expect(getSeededAwardFields(undefined, undefined)).toEqual({
            agreementTitle: "",
            modificationNumber: DEFAULT_MODIFICATION_NUMBER,
            purchaseOrderNumber: "",
            taskOrderNumber: ""
        });
    });
});

describe("hasAwardFieldChanges", () => {
    const seeded = {
        agreementTitle: "Signed Award Title",
        modificationNumber: "P00003",
        purchaseOrderNumber: "ODN-77",
        taskOrderNumber: "TO-88"
    };

    it("is false for a pristine form", () => {
        expect(hasAwardFieldChanges({ ...seeded }, seeded)).toBe(false);
    });

    it("ignores whitespace-only differences, matching the trimmed values that get submitted", () => {
        expect(hasAwardFieldChanges({ ...seeded, agreementTitle: "  Signed Award Title  " }, seeded)).toBe(false);
        expect(hasAwardFieldChanges({ ...seeded, purchaseOrderNumber: "ODN-77 " }, seeded)).toBe(false);
        expect(hasAwardFieldChanges({ ...seeded, taskOrderNumber: " TO-88" }, seeded)).toBe(false);
    });

    it.each([
        ["agreementTitle", "A Different Title"],
        ["modificationNumber", "P00004"],
        ["purchaseOrderNumber", "ODN-99"],
        ["taskOrderNumber", "TO-99"]
    ])("is true when %s changes", (field, value) => {
        expect(hasAwardFieldChanges({ ...seeded, [field]: value }, seeded)).toBe(true);
    });
});

describe("hasMissingClins", () => {
    it("is true when a non-Draft line has no saved or picked CLIN", () => {
        expect(hasMissingClins([{ id: 1, status: "IN_EXECUTION", clin_id: null }], {})).toBe(true);
    });

    it("counts a CLIN picked on the form but not saved yet", () => {
        expect(hasMissingClins([{ id: 1, status: "IN_EXECUTION", clin_id: null }], { 1: 5 })).toBe(false);
    });

    it("counts a CLIN already saved on the line", () => {
        expect(hasMissingClins([{ id: 1, status: "PLANNED", clin_id: 5 }], {})).toBe(false);
    });

    it("ignores Draft lines", () => {
        expect(hasMissingClins([{ id: 1, status: "DRAFT", clin_id: null }], {})).toBe(false);
    });

    it("is false when there are no lines", () => {
        expect(hasMissingClins([], {})).toBe(false);
    });
});

describe("canEditEarlierLineClin (OPS-6513)", () => {
    const budgetTeam = { isBudgetTeam: true, isSuperUser: false };
    const superUser = { isBudgetTeam: false, isSuperUser: true };
    const otherUser = { isBudgetTeam: false, isSuperUser: false };

    it.each(["PLANNED", "IN_EXECUTION"])("lets the Budget Team edit a %s line's CLIN", (status) => {
        expect(canEditEarlierLineClin({ status }, budgetTeam)).toBe(true);
    });

    it("keeps an Obligated line's CLIN from the Budget Team", () => {
        expect(canEditEarlierLineClin({ status: "OBLIGATED" }, budgetTeam)).toBe(false);
    });

    it.each(["PLANNED", "IN_EXECUTION", "OBLIGATED"])("lets a super user edit a %s line's CLIN", (status) => {
        expect(canEditEarlierLineClin({ status }, superUser)).toBe(true);
    });

    it.each(["PLANNED", "IN_EXECUTION", "OBLIGATED"])("keeps a %s line's CLIN from anyone else", (status) => {
        expect(canEditEarlierLineClin({ status }, otherUser)).toBe(false);
    });
});
