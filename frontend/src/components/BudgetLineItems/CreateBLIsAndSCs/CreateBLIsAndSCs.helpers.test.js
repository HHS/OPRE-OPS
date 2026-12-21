import { describe, expect, it } from "vitest";
import { BLI_STATUS } from "../../../helpers/budgetLines.helpers";
import {
    buildEditBundleSlice,
    buildEditedBudgetLinePayload,
    buildSaveSuccessAlert,
    clearDeletedServicesComponentLink,
    computeBudgetLinePageErrors,
    feesForCards,
    getEffectiveScDateRange,
    getServicesComponentAdditionsTrackedForModification,
    subTotalForCards,
    getServicesComponentsWithPeriodEdits,
    totalsForCards
} from "./CreateBLIsAndSCs.helpers";

describe("getEffectiveScDateRange", () => {
    it("returns null start/end when no services components have a PoP window", () => {
        expect(getEffectiveScDateRange([{ period_start: null, period_end: null }])).toEqual({
            start: null,
            end: null
        });
    });

    it("returns the earliest start and latest end across all services components", () => {
        const servicesComponents = [
            { period_start: "2026-03-01", period_end: "2026-06-30" },
            { period_start: "2026-01-01", period_end: "2026-05-31" },
            { period_start: "2026-02-01", period_end: "2026-12-31" }
        ];
        expect(getEffectiveScDateRange(servicesComponents)).toEqual({
            start: "2026-01-01",
            end: "2026-12-31"
        });
    });

    it("ignores services components with a missing period_start or period_end", () => {
        const servicesComponents = [
            { period_start: null, period_end: "2026-06-30" },
            { period_start: "2026-01-01", period_end: null }
        ];
        expect(getEffectiveScDateRange(servicesComponents)).toEqual({
            start: "2026-01-01",
            end: "2026-06-30"
        });
    });
});

describe("feesForCards / totalsForCards", () => {
    it("sums each budget line's fees, treating a missing fees field as 0", () => {
        const budgetLines = [{ fees: 100 }, { fees: 50 }, {}];
        expect(feesForCards(budgetLines)).toBe(150);
    });

    it("returns 0 for an empty array", () => {
        expect(feesForCards([])).toBe(0);
    });

    it("adds the sub total and the summed fees", () => {
        const budgetLines = [{ fees: 100 }, { fees: 25 }];
        expect(totalsForCards(1000, budgetLines)).toBe(1125);
    });
});

describe("computeBudgetLinePageErrors", () => {
    it("surfaces a consolidated message when a grant BLI has a page error", () => {
        const result = computeBudgetLinePageErrors({
            pageErrors: { "Budget line item (1)": ["This is required information"] },
            isGrant: true,
            groupedByGrantNumber: [{ grantNumberNumber: 1, budgetLines: [{ id: 1 }] }],
            groupedByServicesComponent: [],
            isReviewMode: false
        });
        expect(result).toEqual({
            budgetLinePageErrors: [["This is required information"]],
            budgetLinePageErrorsExist: true
        });
    });

    it("returns no errors when there are no Budget line item entries", () => {
        const result = computeBudgetLinePageErrors({
            pageErrors: { "Some other error": ["message"] },
            isGrant: true,
            groupedByGrantNumber: [],
            groupedByServicesComponent: [],
            isReviewMode: false
        });
        expect(result).toEqual({ budgetLinePageErrors: [], budgetLinePageErrorsExist: false });
    });

    it("in review mode, excludes errors from BLIs in the unassociated (grant number 0) bucket", () => {
        const result = computeBudgetLinePageErrors({
            pageErrors: { "Budget line item (1)": ["This is required information"] },
            isGrant: true,
            groupedByGrantNumber: [{ grantNumberNumber: 0, budgetLines: [{ id: 1 }] }],
            groupedByServicesComponent: [],
            isReviewMode: true
        });
        expect(result).toEqual({ budgetLinePageErrors: [], budgetLinePageErrorsExist: false });
    });

    it("outside review mode, still surfaces errors from the unassociated (grant number 0) bucket", () => {
        const result = computeBudgetLinePageErrors({
            pageErrors: { "Budget line item (1)": ["This is required information"] },
            isGrant: true,
            groupedByGrantNumber: [{ grantNumberNumber: 0, budgetLines: [{ id: 1 }] }],
            groupedByServicesComponent: [],
            isReviewMode: false
        });
        expect(result).toEqual({
            budgetLinePageErrors: [["This is required information"]],
            budgetLinePageErrorsExist: true
        });
    });
});

describe("buildSaveSuccessAlert", () => {
    const baseArgs = {
        tempBudgetLines: [],
        deletedBudgetLines: [],
        budgetLines: [],
        cans: [],
        selectedAgreement: { id: 1, display_name: "Test Agreement" },
        savedViaModal: false,
        blockerLocationPathname: undefined
    };

    // Regression coverage for a budget-team user: deletions gate on isSuperUser, financial
    // edits gate on canEditDirectly, and these can disagree for the same user (OPS-6254 review).
    it("does not route a financial-only edit to approval for a budget-team user (canEditDirectly, not a super user)", () => {
        const alert = buildSaveSuccessAlert({
            ...baseArgs,
            canEditDirectly: true,
            isSuperUser: false,
            isThereAnyBLIsFinancialSnapshotChanged: true
        });
        expect(alert.heading).toBe("Agreement Updated");
    });

    it("still routes a PLANNED-line deletion to approval for a budget-team user (canEditDirectly, not a super user)", () => {
        const deletedBudgetLine = { id: 501, status: BLI_STATUS.PLANNED };
        const alert = buildSaveSuccessAlert({
            ...baseArgs,
            deletedBudgetLines: [501],
            budgetLines: [deletedBudgetLine],
            canEditDirectly: true,
            isSuperUser: false,
            isThereAnyBLIsFinancialSnapshotChanged: false
        });
        expect(alert.heading).toBe("Changes Sent to Approval");
        expect(alert.message).toContain("BL 501 Deletion");
    });

    it("escapes the agreement name in the updated alert", () => {
        const alert = buildSaveSuccessAlert({
            ...baseArgs,
            selectedAgreement: { id: 1, display_name: "Study <b>pilot</b> & Co" },
            canEditDirectly: true,
            isSuperUser: false,
            isThereAnyBLIsFinancialSnapshotChanged: false
        });
        expect(alert.message).toBe(
            "The agreement Study &lt;b&gt;pilot&lt;/b&gt; &amp; Co has been successfully updated."
        );
    });

    it("escapes the CAN names in the pending changes of the sent to approval alert", () => {
        const alert = buildSaveSuccessAlert({
            ...baseArgs,
            tempBudgetLines: [
                {
                    id: 77,
                    financialSnapshot: { originalCanID: 1 },
                    tempChangeRequest: { can_id: 2 }
                }
            ],
            cans: [
                { id: 1, display_name: "CAN <b>1</b> & 2" },
                { id: 2, display_name: "CAN <b>3</b> & 4" }
            ],
            canEditDirectly: false,
            isSuperUser: false,
            isThereAnyBLIsFinancialSnapshotChanged: true
        });
        expect(alert.heading).toBe("Changes Sent to Approval");
        expect(alert.message).toContain(
            "• BL 77 CAN: CAN &lt;b&gt;1&lt;/b&gt; &amp; 2 to CAN &lt;b&gt;3&lt;/b&gt; &amp; 4"
        );
    });

    it("keeps Unknown for a CAN that is not in the list in the sent to approval alert", () => {
        const alert = buildSaveSuccessAlert({
            ...baseArgs,
            tempBudgetLines: [
                {
                    id: 77,
                    financialSnapshot: { originalCanID: 1 },
                    tempChangeRequest: { can_id: 2 }
                }
            ],
            canEditDirectly: false,
            isSuperUser: false,
            isThereAnyBLIsFinancialSnapshotChanged: true
        });
        expect(alert.message).toContain("• BL 77 CAN: Unknown to Unknown");
    });

    it('does not print "undefined" when the agreement has no display name', () => {
        const alert = buildSaveSuccessAlert({
            ...baseArgs,
            selectedAgreement: { id: 1 },
            canEditDirectly: true,
            isSuperUser: false,
            isThereAnyBLIsFinancialSnapshotChanged: false
        });
        expect(alert.message).not.toContain("undefined");
    });
});

describe("services component additions tracked for modification (OPS-6440/OPS-3072/OPS-3268)", () => {
    const sc2 = { id: 21, number: 2, created_on: "2026-01-01" };
    const sc3 = { number: 3 };

    it("tracks a new SC and a still-pending SC on their own, with no budget lines required", () => {
        const pendingSc2 = { ...sc2, awaiting_add_approval: true };
        const additions = getServicesComponentAdditionsTrackedForModification({
            servicesComponents: [pendingSc2, sc3]
        });

        expect(additions).toEqual([pendingSc2, sc3]);
    });

    it("does not track an already-added SC that isn't pending", () => {
        const additions = getServicesComponentAdditionsTrackedForModification({
            servicesComponents: [sc2]
        });

        expect(additions).toEqual([]);
    });

    it("does not track an SC whose addition is in review", () => {
        const additions = getServicesComponentAdditionsTrackedForModification({
            servicesComponents: [{ ...sc3, in_review: true }]
        });

        expect(additions).toEqual([]);
    });
});

describe("buildEditedBudgetLinePayload — Modified LOE amount edit (OPS-3072)", () => {
    const baseArgs = {
        servicesComponentNumber: 1,
        grantNumberNumber: null,
        grantNumbers: [],
        enteredDescription: "",
        selectedCan: { id: 500 },
        selectedProcurementShop: { fee_percentage: 0 },
        enteredAmount: 600000,
        needByDate: "01/01/2043",
        isGrant: false
    };
    const currentBudgetLine = {
        status: BLI_STATUS.OBLIGATED,
        amount: 500000,
        date_needed: "2043-01-01",
        can_id: 500,
        services_component_number: 1
    };
    const originalBudgetLine = { amount: 500000, date_needed: "2043-01-01", can_id: 500 };

    it.each([true, false])(
        "does NOT flag financialSnapshotChanged for an OBLIGATED BLI's amount edit (is_awarded=%s)",
        (isAwarded) => {
            const payload = buildEditedBudgetLinePayload({
                ...baseArgs,
                currentBudgetLine,
                originalBudgetLine,
                selectedAgreement: { is_awarded: isAwarded }
            });
            expect(payload.financialSnapshotChanged).toBeUndefined();
            expect(payload.tempChangeRequest).toBeUndefined();
        }
    );

    it.each([true, false])(
        "flags financialSnapshotChanged for a PLANNED BLI's amount edit (is_awarded=%s)",
        (isAwarded) => {
            const plannedBudgetLine = { ...currentBudgetLine, status: BLI_STATUS.PLANNED };
            const payload = buildEditedBudgetLinePayload({
                ...baseArgs,
                currentBudgetLine: plannedBudgetLine,
                originalBudgetLine,
                selectedAgreement: { is_awarded: isAwarded }
            });
            expect(payload.financialSnapshotChanged).toBe(true);
            expect(payload.tempChangeRequest).toEqual({ amount: 600000 });
        }
    );
});

// OPS-6672: the editor's Agreement Subtotal and Total reflect de-obligations, saved (already off
// `amount`) or staged; fees don't change.
describe("subTotalForCards with a de-obligation", () => {
    const budgetLines = [
        {
            id: 1,
            status: "OBLIGATED",
            amount: 400000,
            requested_de_obligation_amount: 100000,
            total_de_obligated_to_date: 100000,
            fees: 25000
        },
        { id: 2, status: "PLANNED", amount: 50000, fees: 2500 }
    ];

    it("counts a saved de-obligation once, from the reduced amount", () => {
        expect(subTotalForCards(budgetLines)).toBe(450000);
    });

    it("shows a staged correction to a saved de-obligation", () => {
        const corrected = [
            { ...budgetLines[0], _savedDeObligationAmount: 100000, requested_de_obligation_amount: 150000 }
        ];
        expect(subTotalForCards(corrected)).toBe(350000);
    });

    it("carries the netted subtotal into the total, with fees unchanged", () => {
        expect(totalsForCards(subTotalForCards(budgetLines), budgetLines)).toBe(477500);
    });
});

describe("getServicesComponentsWithPeriodEdits (OPS-3268)", () => {
    const saved = { id: 1, number: 1, period_start: "2043-01-01", period_end: "2043-12-31" };

    it.each([
        ["a changed start", { period_start: "2043-02-01" }, true],
        ["a changed end", { period_end: "2044-01-31" }, true],
        ["a cleared end", { period_end: null }, true],
        ["the saved dates", {}, false],
        ["a description-only edit", { description: "new" }, false]
    ])("with %s → %s", (_label, change, expected) => {
        const result = getServicesComponentsWithPeriodEdits({
            servicesComponents: [{ ...saved, ...change }],
            savedServicesComponents: [saved]
        });

        expect(result.length > 0).toBe(expected);
    });

    it("ignores an SC that isn't saved yet", () => {
        const result = getServicesComponentsWithPeriodEdits({
            servicesComponents: [{ number: 2, period_start: "2043-01-01" }],
            savedServicesComponents: [saved]
        });

        expect(result).toEqual([]);
    });
});

describe("clearDeletedServicesComponentLink", () => {
    const line = {
        id: 9,
        services_component_id: 5,
        services_component_number: 2,
        serviceComponentGroupingLabel: "SC2"
    };

    it("clears the link when the line's SC is being deleted", () => {
        expect(clearDeletedServicesComponentLink(line, [5])).toEqual({
            id: 9,
            services_component_id: null,
            services_component_number: undefined,
            serviceComponentGroupingLabel: undefined
        });
    });

    it.each([
        ["another SC is deleted", line, [6]],
        ["the line has no SC", { id: 9, services_component_id: null }, [5]],
        ["there's no saved line", undefined, [5]]
    ])("leaves the line as-is when %s", (_label, budgetLine, deletedIds) => {
        expect(clearDeletedServicesComponentLink(budgetLine, deletedIds)).toBe(budgetLine);
    });
});

describe("buildEditBundleSlice (OPS-6552)", () => {
    const sc1 = { id: 11, number: 1, created_on: "2026-01-01" };
    const sc2Changed = {
        id: 12,
        number: 2,
        created_on: "2026-01-01",
        has_changed: true,
        description: "updated desc",
        display_title: "SC 2",
        popStartDate: "2026-01-01",
        popEndDate: "2026-06-30",
        mode: "edit"
    };
    const sc3New = { number: 3, display_title: "SC 3", description: "new sc" };

    const baseArgs = {
        servicesComponents: [],
        grantNumbers: [],
        tempBudgetLines: [],
        budgetLines: [],
        deletedServicesComponentsIds: [],
        deletedGrantNumbersIds: [],
        deletedBudgetLines: [],
        isGrant: false
    };

    it("strips UI-only fields from a new SC and assigns it a ref for in-bundle BLI linking", () => {
        const bundle = buildEditBundleSlice({ ...baseArgs, servicesComponents: [sc3New] });

        expect(bundle.services_components.create).toEqual([{ number: 3, description: "new sc", ref: "SC 3" }]);
    });

    it("strips UI-only fields from a changed, already-persisted SC and keeps its id", () => {
        const bundle = buildEditBundleSlice({ ...baseArgs, servicesComponents: [sc1, sc2Changed] });

        expect(bundle.services_components.update).toEqual([
            { id: 12, number: 2, created_on: "2026-01-01", description: "updated desc" }
        ]);
    });

    it("does not include an already-persisted SC that hasn't changed in create or update", () => {
        const bundle = buildEditBundleSlice({ ...baseArgs, servicesComponents: [sc1] });

        expect(bundle.services_components.create).toEqual([]);
        expect(bundle.services_components.update).toEqual([]);
    });

    it("applies the same create/update stripping rules to grant numbers", () => {
        const gn1 = { id: 21, number: 1, created_on: "2026-01-01" };
        const gn2Changed = {
            id: 22,
            number: 2,
            created_on: "2026-01-01",
            has_changed: true,
            description: "gn desc update",
            display_title: "GN 2"
        };
        const gn3New = { number: 3, display_title: "GN 3" };

        const bundle = buildEditBundleSlice({
            ...baseArgs,
            grantNumbers: [gn1, gn2Changed, gn3New]
        });

        expect(bundle.grant_numbers.create).toEqual([{ number: 3, ref: "GN 3" }]);
        expect(bundle.grant_numbers.update).toEqual([
            { id: 22, number: 2, created_on: "2026-01-01", description: "gn desc update" }
        ]);
    });

    it("links a new budget line to an already-persisted SC by id", () => {
        const newBli = {
            line_description: "new line",
            amount: 1000,
            can_id: 5,
            date_needed: "2026-01-01",
            services_component_number: 1
        };

        const bundle = buildEditBundleSlice({
            ...baseArgs,
            servicesComponents: [sc1],
            tempBudgetLines: [newBli]
        });

        expect(bundle.budget_line_items.create).toEqual([expect.objectContaining({ services_component_id: 11 })]);
        expect(bundle.budget_line_items.create[0].services_component_ref).toBeUndefined();
    });

    it("links a new budget line to a not-yet-persisted (in-bundle) SC by ref", () => {
        const newBli = {
            line_description: "new line",
            amount: 1000,
            can_id: 5,
            date_needed: "2026-01-01",
            services_component_number: 3
        };

        const bundle = buildEditBundleSlice({
            ...baseArgs,
            servicesComponents: [sc3New],
            tempBudgetLines: [newBli]
        });

        expect(bundle.budget_line_items.create).toEqual([expect.objectContaining({ services_component_ref: "SC 3" })]);
        expect(bundle.budget_line_items.create[0].services_component_id).toBeUndefined();
    });

    it("links a new grant budget line to an already-persisted grant number by id", () => {
        const gn1 = { id: 21, number: 1, created_on: "2026-01-01" };
        const newBli = {
            line_description: "new grant line",
            amount: 1000,
            can_id: 5,
            date_needed: "2026-01-01",
            grant_number_number: 1
        };

        const bundle = buildEditBundleSlice({
            ...baseArgs,
            isGrant: true,
            grantNumbers: [gn1],
            tempBudgetLines: [newBli]
        });

        expect(bundle.budget_line_items.create).toEqual([expect.objectContaining({ grant_number_id: 21 })]);
    });

    it("excludes an unchanged existing budget line from update (dirty check)", () => {
        const baseline = {
            id: 100,
            created_on: "2026-01-01",
            services_component_id: 11,
            amount: 5000,
            date_needed: "2026-01-01",
            can_id: 5,
            line_description: "line one"
        };
        const current = { ...baseline, services_component_number: 1 };

        const bundle = buildEditBundleSlice({
            ...baseArgs,
            servicesComponents: [sc1],
            tempBudgetLines: [current],
            budgetLines: [baseline]
        });

        expect(bundle.budget_line_items.update).toEqual([]);
    });

    it("includes an existing budget line in update when its amount changed", () => {
        const baseline = {
            id: 101,
            created_on: "2026-01-01",
            services_component_id: 11,
            amount: 5000,
            date_needed: "2026-01-01",
            can_id: 5,
            line_description: "line one"
        };
        const current = { ...baseline, amount: 6000, services_component_number: 1 };

        const bundle = buildEditBundleSlice({
            ...baseArgs,
            servicesComponents: [sc1],
            tempBudgetLines: [current],
            budgetLines: [baseline]
        });

        expect(bundle.budget_line_items.update).toEqual([expect.objectContaining({ id: 101, amount: 6000 })]);
    });

    it("re-links an existing budget line onto a not-yet-persisted SC, dropping the stale id", () => {
        const baseline = {
            id: 103,
            created_on: "2026-01-01",
            services_component_id: 11,
            amount: 5000,
            date_needed: "2026-01-01",
            can_id: 5,
            line_description: "line one"
        };
        const current = { ...baseline, services_component_number: 3 };

        const bundle = buildEditBundleSlice({
            ...baseArgs,
            servicesComponents: [sc1, sc3New],
            tempBudgetLines: [current],
            budgetLines: [baseline]
        });

        expect(bundle.budget_line_items.update).toEqual([
            expect.objectContaining({ id: 103, services_component_ref: "SC 3" })
        ]);
        expect(bundle.budget_line_items.update[0].services_component_id).toBeUndefined();
    });

    it("treats an existing line's own SC-link clearing as a no-op when nothing else changed", () => {
        const baseline = {
            id: 102,
            created_on: "2026-01-01",
            services_component_id: 11,
            amount: 5000,
            date_needed: "2026-01-01",
            can_id: 5,
            line_description: "line one"
        };
        // The editor has already cleared the link client-side because SC 11 is being deleted.
        const current = { ...baseline, services_component_id: null, services_component_number: undefined };

        const bundle = buildEditBundleSlice({
            ...baseArgs,
            tempBudgetLines: [current],
            budgetLines: [baseline],
            deletedServicesComponentsIds: [11]
        });

        expect(bundle.budget_line_items.update).toEqual([]);
    });

    it("excludes a de-obligation-changed budget line from both create and update", () => {
        const baseline = {
            id: 104,
            created_on: "2026-01-01",
            status: BLI_STATUS.OBLIGATED,
            amount: 5000,
            date_needed: "2026-01-01",
            can_id: 5,
            line_description: "line one"
        };
        const current = { ...baseline, deObligationChanged: true, requested_de_obligation_amount: 1000 };

        const bundle = buildEditBundleSlice({
            ...baseArgs,
            tempBudgetLines: [current],
            budgetLines: [baseline]
        });

        expect(bundle.budget_line_items.create).toEqual([]);
        expect(bundle.budget_line_items.update).toEqual([]);
    });

    it("excludes a new budget line already created by an earlier call this session (OPS-6552 follow-up, S0)", () => {
        const newBli = {
            id: "client-temp-id",
            line_description: "new line",
            amount: 1000,
            can_id: 5,
            date_needed: "2026-01-01",
            services_component_number: 1
        };

        const bundle = buildEditBundleSlice({
            ...baseArgs,
            servicesComponents: [sc1],
            tempBudgetLines: [newBli],
            alreadyCreatedBudgetLineItemIds: new Set(["client-temp-id"])
        });

        expect(bundle.budget_line_items.create).toEqual([]);
        expect(bundle.budget_line_items.update).toEqual([]);
    });

    it("still includes a new budget line not in alreadyCreatedBudgetLineItemIds", () => {
        const newBli = {
            id: "client-temp-id",
            line_description: "new line",
            amount: 1000,
            can_id: 5,
            date_needed: "2026-01-01",
            services_component_number: 1
        };

        const bundle = buildEditBundleSlice({
            ...baseArgs,
            servicesComponents: [sc1],
            tempBudgetLines: [newBli],
            alreadyCreatedBudgetLineItemIds: new Set(["some-other-id"])
        });

        expect(bundle.budget_line_items.create).toEqual([expect.objectContaining({ line_description: "new line" })]);
    });

    it("passes deleted SC, grant number, and budget line ids straight through", () => {
        const bundle = buildEditBundleSlice({
            ...baseArgs,
            deletedServicesComponentsIds: [11],
            deletedGrantNumbersIds: [22],
            deletedBudgetLines: [5, { id: 6 }]
        });

        expect(bundle.services_components.delete).toEqual([11]);
        expect(bundle.grant_numbers.delete).toEqual([22]);
        expect(bundle.budget_line_items.delete).toEqual([5, 6]);
    });
});
