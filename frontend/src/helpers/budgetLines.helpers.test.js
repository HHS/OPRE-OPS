import { vi } from "vitest";
import {
    BLI_STATUS,
    budgetLinesTotal,
    getBudgetLineCreatedDate,
    getBudgetByStatus,
    getNonDRAFTBudgetLines,
    hasBlIsInReview,
    hasAnyBliInSelectedStatus,
    groupByServicesComponent,
    groupByGrantNumber,
    findGrantPeriodStart,
    findGrantPeriodEnd,
    findGrantDescription,
    findGrantee,
    findGrantOrganizationType,
    findGrantState,
    isBLIPermanent,
    canLabel,
    BLILabel,
    getAgreementTypesCount,
    areAllBudgetLinesInReview,
    getTooltipLabel,
    getProcurementShopFeeTooltip,
    getProcurementShopLabel,
    calculateProcShopFeePercentage,
    handleExport,
    getAmountBeforeDeObligation,
    getNetAmount,
    getTotalDeObligated,
    getOriginalObligatedAmount
} from "./budgetLines.helpers";
import { budgetLine, agreement } from "../tests/data";
import { formatDateNeeded } from "./utils";

describe("budgetLinesTotal", () => {
    it("adds numeric amounts", () => {
        expect(budgetLinesTotal([{ amount: 1000 }, { amount: 2000 }])).toBe(3000);
    });

    // Regression guard: ContractModificationBudgetLineSummarySchema dumps `amount` as a decimal
    // STRING, not a number. `n + amount` would silently concatenate ("01000.002000.00") instead
    // of adding, which CurrencyWithSmallCents then renders as $0 (Number(...) is NaN).
    it("adds decimal-string amounts instead of concatenating them", () => {
        expect(budgetLinesTotal([{ amount: "1000.00" }, { amount: "2000.00" }])).toBe(3000);
    });

    it("treats a null or missing amount as 0", () => {
        expect(budgetLinesTotal([{ amount: 1000 }, { amount: null }, {}])).toBe(1000);
    });
});

describe("getBudgetLineCreatedDate", () => {
    it("should return a human readable date", () => {
        const result = getBudgetLineCreatedDate(budgetLine);

        expect(result).toBe("May 27, 2024");
    });
    it("should return today's date if no created date is provided", () => {
        const result = getBudgetLineCreatedDate({});
        const today = new Date();

        expect(result).toBe(
            `${today.toLocaleString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" })}`
        );
    });
    it("should return today's date if created date is null", () => {
        const result = getBudgetLineCreatedDate({ created_on: null });
        const today = new Date();

        expect(result).toBe(
            `${today.toLocaleString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" })}`
        );
    });
});
describe("getBudgetByStatus", () => {
    it("should return an array of budget lines filtered by status", () => {
        const result = getBudgetByStatus(agreement.budget_line_items, [BLI_STATUS.DRAFT]);

        expect(result).toHaveLength(2);

        for (const bli of result) {
            expect(bli.status).toBe(BLI_STATUS.DRAFT);
        }
    });
    it("should return an empty array if no budget lines match the status", () => {
        const result = getBudgetByStatus(agreement.budget_line_items, ["NOT_A_STATUS"]);

        expect(result).toHaveLength(0);
    });
    it("should return budget lines with the given status", () => {
        const budgetLines = [
            { status: "DRAFT" },
            { status: "PLANNED" },
            { status: "EXECUTING" },
            { status: "OBLIGATED" }
        ];
        const result = getBudgetByStatus(budgetLines, [BLI_STATUS.DRAFT, BLI_STATUS.PLANNED]);
        expect(result).toEqual([{ status: "DRAFT" }, { status: "PLANNED" }]);
    });
});
describe("getNonDRAFTBudgetLines", () => {
    it("should return an array of budget lines that are not in draft status", () => {
        const budgetLines = [
            { status: "DRAFT" },
            { status: "PLANNED" },
            { status: "EXECUTING" },
            { status: "OBLIGATED" }
        ];

        const result = getNonDRAFTBudgetLines(budgetLines);
        expect(result).toHaveLength(3);
    });
    it("should return an empty array if all budget lines are in draft status", () => {
        const result = getNonDRAFTBudgetLines(agreement.budget_line_items); // they are all in draft status
        expect(result).toHaveLength(0);
    });
    it("should return an empty array if no budget lines are provided", () => {
        const result = getNonDRAFTBudgetLines([]);
        expect(result).toHaveLength(0);
    });
    it.fails("should throw an error if no budget lines are provided", () => {
        const result = getNonDRAFTBudgetLines(null);
        expect(result).toThrowError(/budgetLine must be an object/i);
    });
});
describe("hasBlIsInReview", () => {
    it("should return false if none of the budget lines is in_review", () => {
        const budgetLines = agreement.budget_line_items.map((bli) => ({ ...bli, in_review: false }));
        const result = hasBlIsInReview(budgetLines);

        expect(result).toBe(false);
    });
    it("should return true if at least one of the budget lines is in_review", () => {
        const budgetLines = agreement.budget_line_items.map((bli) => ({ ...bli, in_review: true }));

        const result = hasBlIsInReview(budgetLines);

        expect(result).toBe(true);
    });
    it("should return false if no budget lines are provided", () => {
        const result = hasBlIsInReview([]);

        expect(result).toBe(false);
    });
    it.fails("should throw an error if no budget lines are provided", () => {
        const result = hasBlIsInReview(null);

        expect(result).toThrowError(/budgetLine must be an object/i);
    });
});
describe("groupByServicesComponent", () => {
    it("should group budget lines by services component", () => {
        const budgetLines = [
            { services_component_id: 1, services_component_number: 10, serviceComponentGroupingLabel: "10-1.1" },
            { services_component_id: 2, services_component_number: 20, serviceComponentGroupingLabel: "20-1.1" },
            { services_component_id: 1, services_component_number: 10, serviceComponentGroupingLabel: "10-1.1" },
            { services_component_id: 3, services_component_number: 30, serviceComponentGroupingLabel: "30-1.1" },
            { services_component_id: 1, services_component_number: 10, serviceComponentGroupingLabel: "10-1.1" }
        ];
        const result = groupByServicesComponent(budgetLines);

        expect(result).toEqual([
            {
                servicesComponentNumber: 10,
                serviceComponentGroupingLabel: "10-1.1",
                budgetLines: [
                    {
                        services_component_id: 1,
                        services_component_number: 10,
                        serviceComponentGroupingLabel: "10-1.1"
                    },
                    {
                        services_component_id: 1,
                        services_component_number: 10,
                        serviceComponentGroupingLabel: "10-1.1"
                    },
                    { services_component_id: 1, services_component_number: 10, serviceComponentGroupingLabel: "10-1.1" }
                ]
            },
            {
                servicesComponentNumber: 20,
                serviceComponentGroupingLabel: "20-1.1",
                budgetLines: [
                    { services_component_id: 2, services_component_number: 20, serviceComponentGroupingLabel: "20-1.1" }
                ]
            },
            {
                servicesComponentNumber: 30,
                serviceComponentGroupingLabel: "30-1.1",
                budgetLines: [
                    { services_component_id: 3, services_component_number: 30, serviceComponentGroupingLabel: "30-1.1" }
                ]
            }
        ]);
    });

    it("should include services component without budget lines", () => {
        const budgetLines = [
            { services_component_id: 1, services_component_number: 10, serviceComponentGroupingLabel: "10" }
        ];
        const servicesComponents = [
            { id: 1, number: 10, sub_component: null },
            { id: 2, number: 20, sub_component: null }
        ];
        const result = groupByServicesComponent(budgetLines, servicesComponents);

        expect(result).toEqual([
            {
                servicesComponentNumber: 10,
                serviceComponentGroupingLabel: "10",
                budgetLines: [
                    { services_component_id: 1, services_component_number: 10, serviceComponentGroupingLabel: "10" }
                ]
            },
            {
                servicesComponentNumber: 20,
                serviceComponentGroupingLabel: "20",
                budgetLines: []
            }
        ]);
    });

    it("should return an empty array if no budget lines are provided", () => {
        const result = groupByServicesComponent([]);

        expect(result).toEqual([]);
    });

    it.fails("should throw an error if no budget lines are provided", () => {
        const result = groupByServicesComponent(null);

        expect(result).toThrowError(/budgetLine must be an object/i);
    });

    it("should lookup service component number by ID when services_component_number is missing", () => {
        const budgetLines = [
            // BLI with both ID and number (should use number directly)
            { id: 1, services_component_id: 1, services_component_number: 10 },
            // BLI with only ID (should lookup number from servicesComponents array)
            { id: 2, services_component_id: 2, services_component_number: null },
            // BLI with only ID (should lookup number from servicesComponents array)
            { id: 3, services_component_id: 1 },
            // BLI with no ID or number (should default to 0)
            { id: 4 }
        ];
        const servicesComponents = [
            { id: 1, number: 10 },
            { id: 2, number: 20 }
        ];

        const result = groupByServicesComponent(budgetLines, servicesComponents);

        expect(result).toEqual([
            {
                servicesComponentNumber: 10,
                serviceComponentGroupingLabel: "10",
                budgetLines: [
                    { id: 1, services_component_id: 1, services_component_number: 10 },
                    { id: 3, services_component_id: 1 }
                ]
            },
            {
                servicesComponentNumber: 20,
                serviceComponentGroupingLabel: "20",
                budgetLines: [{ id: 2, services_component_id: 2, services_component_number: null }]
            },
            {
                servicesComponentNumber: 0,
                serviceComponentGroupingLabel: "0",
                budgetLines: [{ id: 4 }]
            }
        ]);
    });

    it("should lookup service component number by ID when services_component_id is a string", () => {
        const budgetLines = [
            // BLI with string ID (can occur from form submissions)
            { id: 1, services_component_id: "1" },
            // BLI with string ID
            { id: 2, services_component_id: "2" }
        ];
        const servicesComponents = [
            { id: 1, number: 10 },
            { id: 2, number: 20 }
        ];

        const result = groupByServicesComponent(budgetLines, servicesComponents);

        expect(result).toEqual([
            {
                servicesComponentNumber: 10,
                serviceComponentGroupingLabel: "10",
                budgetLines: [{ id: 1, services_component_id: "1" }]
            },
            {
                servicesComponentNumber: 20,
                serviceComponentGroupingLabel: "20",
                budgetLines: [{ id: 2, services_component_id: "2" }]
            }
        ]);
    });

    it("should include sub_component in fallback label when serviceComponentGroupingLabel is missing", () => {
        const budgetLines = [
            // BLI with explicit label (should use as-is)
            { id: 1, services_component_id: 1, serviceComponentGroupingLabel: "10-A" },
            // BLI with missing label and SC with sub_component (should reconstruct "10-A")
            { id: 2, services_component_id: 1 },
            // BLI with missing label and SC without sub_component (should use "20")
            { id: 3, services_component_id: 2 }
        ];
        const servicesComponents = [
            { id: 1, number: 10, sub_component: "A" },
            { id: 2, number: 20, sub_component: null }
        ];

        const result = groupByServicesComponent(budgetLines, servicesComponents);

        expect(result).toEqual([
            {
                servicesComponentNumber: 10,
                serviceComponentGroupingLabel: "10-A",
                budgetLines: [
                    { id: 1, services_component_id: 1, serviceComponentGroupingLabel: "10-A" },
                    { id: 2, services_component_id: 1 }
                ]
            },
            {
                servicesComponentNumber: 20,
                serviceComponentGroupingLabel: "20",
                budgetLines: [{ id: 3, services_component_id: 2 }]
            }
        ]);
    });
});
describe("groupByGrantNumber", () => {
    it("should group budget lines by grant number", () => {
        const budgetLines = [
            { id: 1, grant_number_number: 1 },
            { id: 2, grant_number_number: 2 },
            { id: 3, grant_number_number: 1 }
        ];
        const result = groupByGrantNumber(budgetLines);

        expect(result).toEqual([
            {
                grantNumberNumber: 1,
                budgetLines: [
                    { id: 1, grant_number_number: 1 },
                    { id: 3, grant_number_number: 1 }
                ]
            },
            {
                grantNumberNumber: 2,
                budgetLines: [{ id: 2, grant_number_number: 2 }]
            }
        ]);
    });

    it("should resolve grant number by id when grant_number_number is missing", () => {
        const budgetLines = [
            { id: 1, grant_number_id: 10 },
            { id: 2, grant_number_id: 20 },
            { id: 3 } // no link -> unassociated bucket (0)
        ];
        const grantNumbers = [
            { id: 10, number: 1 },
            { id: 20, number: 2 }
        ];
        const result = groupByGrantNumber(budgetLines, grantNumbers);

        expect(result).toEqual([
            { grantNumberNumber: 1, budgetLines: [{ id: 1, grant_number_id: 10 }] },
            { grantNumberNumber: 2, budgetLines: [{ id: 2, grant_number_id: 20 }] },
            { grantNumberNumber: 0, budgetLines: [{ id: 3 }] }
        ]);
    });

    it("should include grant numbers without budget lines and keep the unassociated bucket last", () => {
        const budgetLines = [{ id: 1, grant_number_number: 0 }];
        const grantNumbers = [
            { id: 10, number: 1 },
            { id: 20, number: 2 }
        ];
        const result = groupByGrantNumber(budgetLines, grantNumbers);

        expect(result).toEqual([
            { grantNumberNumber: 1, budgetLines: [] },
            { grantNumberNumber: 2, budgetLines: [] },
            { grantNumberNumber: 0, budgetLines: [{ id: 1, grant_number_number: 0 }] }
        ]);
    });

    it("should return an empty array if no budget lines are provided", () => {
        expect(groupByGrantNumber([])).toEqual([]);
    });

    it("should return an empty array (not throw) for invalid input", () => {
        expect(groupByGrantNumber(null)).toEqual([]);
    });
});
describe("isBLIPermanent", () => {
    it("should return true if the budget line is permanent", () => {
        const result = isBLIPermanent(budgetLine);

        expect(result).toBe(true);
    });
    it("should return false if the budget line is not permanent", () => {
        const result = isBLIPermanent({});

        expect(result).toBe(false);
    });
    it("should return false if no budget line is provided", () => {
        const result = isBLIPermanent(null);

        expect(result).toBe(false);
    });
});
describe("canLabel", () => {
    it("should return the can label of the budget line", () => {
        const result = canLabel(budgetLine);

        expect(result).toBe("G994426");
    });
    it("should return TBD if the budget line has no can", () => {
        const result = canLabel({});

        expect(result).toBe("TBD");
    });
    it.fails("should throw an error if no budget line is provided", () => {
        const result = canLabel(null);

        expect(result).toThrowError(/budgetLine must be an object/i);
    });
});
describe("BLILabel", () => {
    it("should return the BLI label (id) of the budget line", () => {
        const result = BLILabel(budgetLine);

        expect(result).toBe(1);
    });
    it("should return the BLI label (id) with different id value", () => {
        const updatedBLI = { ...budgetLine, id: 2 };
        const result = BLILabel(updatedBLI);

        expect(result).toBe(2);
    });
    it("should return TBD if the budget line has no id", () => {
        const result = BLILabel({});

        expect(result).toBe("TBD");
    });
    it.fails("should throw an error if no budget line is provided", () => {
        const result = BLILabel(null);

        expect(result).toThrowError(/budgetLine must be an object/i);
    });
});

describe("getAgreementTypesCount helpers", () => {
    test("Should handle budgetLines without agreements", () => {
        const budgetlines = [{ ...budgetLine, agreement: null }];
        const result = getAgreementTypesCount(budgetlines);
        expect(result).toEqual([]);
    });

    test("getAgreementTypesCount should return correct counts", () => {
        const budgetlines = [
            { agreement: { name: "Agreement 1", agreement_type: "Type A" } },
            { agreement: { name: "Agreement 2", agreement_type: "Type B" } },
            { agreement: { name: "Agreement 1", agreement_type: "Type A" } },
            { agreement: { name: "", agreement_type: "Type C" } }
        ];
        const expectedCounts = [
            {
                count: 1,
                type: "Type A"
            },
            {
                count: 1,
                type: "Type B"
            }
        ];
        const result = getAgreementTypesCount(budgetlines);
        expect(result).toEqual(expectedCounts);
    });
});

describe("areAllBudgetLinesInReview helpers", () => {
    const allBudgetlinesInReview = [{ in_review: true }, { in_review: true }, { in_review: true }, { in_review: true }];
    const notAllBudgetlinesInReview = [
        { in_review: true },
        { in_review: true },
        { in_review: false },
        { in_review: false }
    ];

    test("Should return true if all budgetLines are in review", () => {
        const result = areAllBudgetLinesInReview(allBudgetlinesInReview);
        expect(result).toBe(true);
    });
    test("Should return false if not all budgetLines are in review", () => {
        const result = areAllBudgetLinesInReview(notAllBudgetlinesInReview);
        expect(result).toBe(false);
    });
    test("Should return false if no budgetLines are provided", () => {
        const result = areAllBudgetLinesInReview([]);
        expect(result).toBe(false);
    });
});

describe("getTooltipLabel", () => {
    it("prefers the backend-supplied lockedMessage when present", () => {
        const result = getTooltipLabel({
            status: BLI_STATUS.EXECUTING,
            _meta: { lockedMessage: "This budget line can't be edited because the agreement has reached Pre-Award." }
        });
        expect(result).toBe("This budget line can't be edited because the agreement has reached Pre-Award.");
    });
    it("returns an empty string for an executing budget line with no lockedMessage (now editable)", () => {
        const result = getTooltipLabel({ status: BLI_STATUS.EXECUTING });
        expect(result).toBe("");
    });
    it("returns the obligated-status tooltip", () => {
        const result = getTooltipLabel({ status: BLI_STATUS.OBLIGATED });
        expect(result).toBe("Obligated budget lines cannot be edited");
    });
    it("returns the OBE tooltip", () => {
        const result = getTooltipLabel({ status: BLI_STATUS.PLANNED, is_obe: true });
        expect(result).toBe("Budget lines that are overcome by events (OBE) cannot be edited");
    });
    it("gives lockedMessage precedence over the OBLIGATED branch", () => {
        const result = getTooltipLabel({ status: BLI_STATUS.OBLIGATED, _meta: { lockedMessage: "Locked X" } });
        expect(result).toBe("Locked X");
    });
    it("gives lockedMessage precedence over the OBE branch", () => {
        const result = getTooltipLabel({
            status: BLI_STATUS.PLANNED,
            is_obe: true,
            _meta: { lockedMessage: "Locked Y" }
        });
        expect(result).toBe("Locked Y");
    });
    it("returns an empty string for any other status", () => {
        const result = getTooltipLabel({ status: "SOMETHING_ELSE" });
        expect(result).toBe("");
    });
    it("returns an empty string if passed null or undefined", () => {
        expect(getTooltipLabel(null)).toBe("");
        expect(getTooltipLabel(undefined)).toBe("");
    });
});

describe("getProcurementShopFeeTooltip", () => {
    const obligatedBLI = {
        status: BLI_STATUS.OBLIGATED,
        procurement_shop_fee: { fee: 5, procurement_shop: { abbr: "ABC" } },
        fiscal_year: 2024
    };
    const plannedBLI = {
        status: BLI_STATUS.PLANNED,
        agreement: { procurement_shop: { abbr: "DEF", current_fee: { fee: 3 } } }
    };

    it("returns correct tooltip for obligated with procurement_shop_fee", () => {
        expect(getProcurementShopFeeTooltip(obligatedBLI)).toBe("FY 2024 Fee Rate: ABC 5%");
    });
    it("returns correct tooltip for planned with agreement", () => {
        expect(getProcurementShopFeeTooltip(plannedBLI)).toBe("Current Fee Rate: DEF 3%");
    });
    it("returns correct tooltip for obligated with null procurement_shop_fee", () => {
        const bli = {
            status: BLI_STATUS.OBLIGATED,
            procurement_shop_fee: null,
            agreement: { procurement_shop: { abbr: "XYZ", current_fee: { fee: 3 } } },
            fiscal_year: 2023
        };
        expect(getProcurementShopFeeTooltip(bli)).toBe("FY 2023 Fee Rate: XYZ 3%");
    });
    it("returns correct tooltip for missing agreement and procurement_shop_fee", () => {
        const bli = { status: BLI_STATUS.PLANNED };
        expect(getProcurementShopFeeTooltip(bli)).toBe("Current Fee Rate:  0%");
    });
});

describe("getProcurementShopLabel", () => {
    const obligatedBLI = {
        status: BLI_STATUS.OBLIGATED,
        procurement_shop_fee: { fee: 5, procurement_shop: { abbr: "ABC" } },
        fiscal_year: 2024,
        agreement: { procurement_shop: { abbr: "ABC", current_fee: { fee: 5 } } }
    };
    const plannedBLI = {
        status: BLI_STATUS.PLANNED,
        agreement: { procurement_shop: { abbr: "DEF", current_fee: { fee: 7 } } }
    };

    it("returns correct label for obligated BLI", () => {
        expect(getProcurementShopLabel(obligatedBLI)).toBe("ABC - FY 2024 Fee Rate : 5%");
    });
    it("returns correct label for planned BLI", () => {
        expect(getProcurementShopLabel(plannedBLI)).toBe("DEF - Current Fee Rate : 7%");
    });
    it("returns correct label for obligated with no agreement procurement_shop", () => {
        const bli = {
            status: BLI_STATUS.OBLIGATED,
            procurement_shop_fee: { fee: 5, procurement_shop: { abbr: "ABC" } },
            fiscal_year: 2024,
            agreement: {}
        };
        expect(getProcurementShopLabel(bli)).toBe("ABC - FY 2024 Fee Rate : 5%");
    });
    it("returns correct label for planned with no agreement procurement_shop", () => {
        const bli = {
            status: BLI_STATUS.PLANNED,
            agreement: {}
        };
        expect(getProcurementShopLabel(bli)).toBe("TBD - Current Fee Rate : 0%");
    });
    it("returns TBD if no agreement", () => {
        expect(getProcurementShopLabel({})).toBe("TBD - Current Fee Rate : 0%");
    });
});

describe("hasAnyBliInSelectedStatus", () => {
    it("should return true when any budget line has the selected status", () => {
        const budgetLines = [
            { id: 1, status: BLI_STATUS.DRAFT },
            { id: 2, status: BLI_STATUS.PLANNED },
            { id: 3, status: BLI_STATUS.OBLIGATED }
        ];
        const result = hasAnyBliInSelectedStatus(budgetLines, BLI_STATUS.OBLIGATED);
        expect(result).toBe(true);
    });

    it("should return false when no budget line has the selected status", () => {
        const budgetLines = [
            { id: 1, status: BLI_STATUS.DRAFT },
            { id: 2, status: BLI_STATUS.PLANNED },
            { id: 3, status: BLI_STATUS.EXECUTING }
        ];
        const result = hasAnyBliInSelectedStatus(budgetLines, BLI_STATUS.OBLIGATED);
        expect(result).toBe(false);
    });

    it("should return false when budget lines array is empty", () => {
        const result = hasAnyBliInSelectedStatus([], BLI_STATUS.OBLIGATED);
        expect(result).toBe(false);
    });

    it("should return false when budget lines is null", () => {
        const result = hasAnyBliInSelectedStatus(null, BLI_STATUS.OBLIGATED);
        expect(result).toBe(false);
    });

    it("should return false when budget lines is undefined", () => {
        const result = hasAnyBliInSelectedStatus(undefined, BLI_STATUS.OBLIGATED);
        expect(result).toBe(false);
    });

    it("should handle all BLI_STATUS values correctly", () => {
        const budgetLines = [
            { id: 1, status: BLI_STATUS.DRAFT },
            { id: 2, status: BLI_STATUS.PLANNED },
            { id: 3, status: BLI_STATUS.EXECUTING },
            { id: 4, status: BLI_STATUS.OBLIGATED }
        ];

        expect(hasAnyBliInSelectedStatus(budgetLines, BLI_STATUS.DRAFT)).toBe(true);
        expect(hasAnyBliInSelectedStatus(budgetLines, BLI_STATUS.PLANNED)).toBe(true);
        expect(hasAnyBliInSelectedStatus(budgetLines, BLI_STATUS.EXECUTING)).toBe(true);
        expect(hasAnyBliInSelectedStatus(budgetLines, BLI_STATUS.OBLIGATED)).toBe(true);
    });

    it("should return true when multiple budget lines have the selected status", () => {
        const budgetLines = [
            { id: 1, status: BLI_STATUS.OBLIGATED },
            { id: 2, status: BLI_STATUS.PLANNED },
            { id: 3, status: BLI_STATUS.OBLIGATED }
        ];
        const result = hasAnyBliInSelectedStatus(budgetLines, BLI_STATUS.OBLIGATED);
        expect(result).toBe(true);
    });

    // NOTE: For determining if an agreement is awarded, use the agreement.is_awarded property
    // instead of checking if any BLI has OBLIGATED status. The tests above are still valid
    // for other use cases like checking individual BLI statuses.
    it("should not be used to determine if agreement is awarded - use agreement.is_awarded instead", () => {
        // This test documents the old pattern that should not be used anymore
        const budgetLines = [{ id: 1, status: BLI_STATUS.OBLIGATED }];

        // Old pattern (deprecated for award status):
        const oldPatternResult = hasAnyBliInSelectedStatus(budgetLines, BLI_STATUS.OBLIGATED);

        // New pattern (recommended for award status):
        const mockAgreement = { is_awarded: true };
        const newPatternResult = mockAgreement.is_awarded;

        // Both might be true, but agreement.is_awarded is the authoritative source
        expect(oldPatternResult).toBe(true);
        expect(newPatternResult).toBe(true);

        // The key difference is that agreement.is_awarded is calculated by the backend
        // and considers more than just BLI status (e.g., contract execution, etc.)
    });
});

describe("calculateProcShopFeePercentage", () => {
    it("returns fee from procurement_shop_fee when present", () => {
        const bli = { procurement_shop_fee: { fee: 5 } };
        expect(calculateProcShopFeePercentage(bli)).toBe(5);
    });

    it("returns 0 when procurement_shop_fee is present but fee is null", () => {
        const bli = { procurement_shop_fee: { fee: null } };
        expect(calculateProcShopFeePercentage(bli)).toBe(0);
    });

    it("returns 0 when procurement_shop_fee has fee of 0", () => {
        const bli = { procurement_shop_fee: { fee: 0 } };
        expect(calculateProcShopFeePercentage(bli)).toBe(0);
    });

    it("falls back to agreement.procurement_shop.current_fee.fee when procurement_shop_fee is null", () => {
        const bli = {
            procurement_shop_fee: null,
            agreement: { procurement_shop: { current_fee: { fee: 3 } } }
        };
        expect(calculateProcShopFeePercentage(bli)).toBe(3);
    });

    it("falls back to agreement.procurement_shop.current_fee.fee when procurement_shop_fee is undefined", () => {
        const bli = {
            agreement: { procurement_shop: { current_fee: { fee: 7 } } }
        };
        expect(calculateProcShopFeePercentage(bli)).toBe(7);
    });

    it("returns 0 when agreement has no current_fee", () => {
        const bli = { agreement: { procurement_shop: {} } };
        expect(calculateProcShopFeePercentage(bli)).toBe(0);
    });

    it("returns 0 when agreement.procurement_shop.current_fee is null", () => {
        const bli = { agreement: { procurement_shop: { current_fee: null } } };
        expect(calculateProcShopFeePercentage(bli)).toBe(0);
    });

    it("returns 0 when no procurement_shop_fee, no agreement, and no fallback", () => {
        expect(calculateProcShopFeePercentage({})).toBe(0);
    });

    it("returns 0 when agreement is null", () => {
        const bli = { procurement_shop_fee: null, agreement: null };
        expect(calculateProcShopFeePercentage(bli)).toBe(0);
    });
});

describe("findGrantPeriodStart / findGrantPeriodEnd / findGrantDescription", () => {
    const grantNumbers = [
        { number: 1, period_start: "2026-01-01", period_end: "2026-12-31", description: "First grant" },
        { number: 2, period_start: "2027-01-01", period_end: "2027-12-31", description: "Second grant" },
        { number: 3, period_start: null, period_end: null, description: null }
    ];

    describe("findGrantPeriodStart", () => {
        it("returns period_start for a matching grant number", () => {
            expect(findGrantPeriodStart(grantNumbers, 1)).toBe("2026-01-01");
        });

        it("returns undefined for an unknown grant number", () => {
            expect(findGrantPeriodStart(grantNumbers, 99)).toBeUndefined();
        });

        it("returns undefined when grantNumbers is null", () => {
            expect(findGrantPeriodStart(null, 1)).toBeUndefined();
        });

        it("returns undefined when grantNumbers is undefined", () => {
            expect(findGrantPeriodStart(undefined, 1)).toBeUndefined();
        });

        it("returns null (not undefined) when period_start is null on the matched grant", () => {
            expect(findGrantPeriodStart(grantNumbers, 3)).toBeNull();
        });

        it("returns undefined for the unassociated bucket (number 0)", () => {
            expect(findGrantPeriodStart(grantNumbers, 0)).toBeUndefined();
        });

        it("resolves a string grouping key against a numeric grant number", () => {
            // Grouping keys (grant_number_number) can arrive as strings from editor/form state
            // while GrantNumber.number is numeric; the lookup must still resolve.
            expect(findGrantPeriodStart(grantNumbers, "1")).toBe("2026-01-01");
        });
    });

    describe("findGrantPeriodEnd", () => {
        it("returns period_end for a matching grant number", () => {
            expect(findGrantPeriodEnd(grantNumbers, 2)).toBe("2027-12-31");
        });

        it("returns undefined for an unknown grant number", () => {
            expect(findGrantPeriodEnd(grantNumbers, 99)).toBeUndefined();
        });

        it("returns undefined when grantNumbers is null", () => {
            expect(findGrantPeriodEnd(null, 1)).toBeUndefined();
        });
    });

    describe("findGrantDescription", () => {
        it("returns description for a matching grant number", () => {
            expect(findGrantDescription(grantNumbers, 1)).toBe("First grant");
        });

        it("returns undefined for an unknown grant number", () => {
            expect(findGrantDescription(grantNumbers, 99)).toBeUndefined();
        });

        it("returns undefined when grantNumbers is null", () => {
            expect(findGrantDescription(null, 1)).toBeUndefined();
        });

        it("returns null (not undefined) when description is null on the matched grant", () => {
            expect(findGrantDescription(grantNumbers, 3)).toBeNull();
        });
    });
});

describe("findGrantee / findGrantOrganizationType / findGrantState", () => {
    // Award-time fields. Present on grant 1, absent on grant 2 (the common case today, where the
    // backend does not yet serialize them), so the caller falls back to "TBD" for grant 2.
    const grantNumbers = [
        { number: 1, grantee_name: "University of Example", organization_type: "Educational Institution", state: "NY" },
        { number: 2 }
    ];

    it("returns the grantee name when present", () => {
        expect(findGrantee(grantNumbers, 1)).toBe("University of Example");
    });

    it("returns the organization type when present", () => {
        expect(findGrantOrganizationType(grantNumbers, 1)).toBe("Educational Institution");
    });

    it("returns the state when present", () => {
        expect(findGrantState(grantNumbers, 1)).toBe("NY");
    });

    it("returns undefined when the field is absent on the matched grant", () => {
        expect(findGrantee(grantNumbers, 2)).toBeUndefined();
        expect(findGrantOrganizationType(grantNumbers, 2)).toBeUndefined();
        expect(findGrantState(grantNumbers, 2)).toBeUndefined();
    });

    it("returns undefined for an unknown grant number", () => {
        expect(findGrantee(grantNumbers, 99)).toBeUndefined();
        expect(findGrantOrganizationType(grantNumbers, 99)).toBeUndefined();
        expect(findGrantState(grantNumbers, 99)).toBeUndefined();
    });

    it("returns undefined when grantNumbers is null", () => {
        expect(findGrantee(null, 1)).toBeUndefined();
        expect(findGrantOrganizationType(null, 1)).toBeUndefined();
        expect(findGrantState(null, 1)).toBeUndefined();
    });
});

describe("handleExport", () => {
    /** Build a minimal fetched BLI shaped like the export's paginated response. */
    const makeBli = (overrides = {}) => ({
        id: 100,
        status: "PLANNED",
        services_component_id: 1,
        portfolio_id: 1,
        fiscal_year: 2044,
        amount: 1000,
        fees: 50,
        proc_shop_fee_percentage: 5,
        line_description: "desc",
        comments: "note",
        in_review: false,
        date_needed: "2044-06-01",
        can: { display_name: "CAN-1" },
        clin: { id: 9, number: 42 },
        agreement: {
            name: "Agreement 1",
            agreement_type: "CONTRACT",
            project: { title: "Project 1", project_type: "RESEARCH" },
            procurement_shop: { abbr: "GCS" }
        },
        ...overrides
    });

    /** Run handleExport with mocked triggers and return the object passed to exportTableToXlsx. */
    const runExport = async (fetchedBlis, includeClin) => {
        const exportTableToXlsx = vi.fn().mockResolvedValue(undefined);
        const setIsExporting = vi.fn();
        const budgetLineTrigger = vi.fn(() => Promise.resolve({ data: fetchedBlis }));
        const serviceComponentTrigger = vi.fn((id) => ({
            unwrap: () => Promise.resolve({ id, display_name: `SC ${id}` })
        }));
        const portfolioTrigger = vi.fn((id) => ({
            unwrap: () => Promise.resolve({ id, name: `Portfolio ${id}` })
        }));

        await handleExport(
            exportTableToXlsx,
            setIsExporting,
            { agreementIds: [1] },
            fetchedBlis,
            budgetLineTrigger,
            serviceComponentTrigger,
            portfolioTrigger,
            fetchedBlis.length,
            includeClin
        );

        expect(exportTableToXlsx).toHaveBeenCalledTimes(1);
        return exportTableToXlsx.mock.calls[0][0];
    };

    it("omits the CLIN column and uses currencyColumns [11, 13] by default", async () => {
        const args = await runExport([makeBli()], false);

        expect(args.headers).not.toContain("CLIN");
        expect(args.currencyColumns).toEqual([11, 13]);
        // SubTotal / Procurement shop fee sit at the unshifted indices.
        expect(args.headers[11]).toBe("SubTotal");
        expect(args.headers[13]).toBe("Procurement shop fee");
    });

    it("shows the nickname in the Agreement column when present (issue #6144 AC 5)", async () => {
        const args = await runExport([makeBli({ agreement: { name: "Full Legal Title", nick_name: "NICK" } })], false);
        const row = args.rowMapper(makeBli({ agreement: { name: "Full Legal Title", nick_name: "NICK" } }));
        expect(row[4]).toBe("NICK");
    });

    it("falls back to the full name in the Agreement column when there is no nickname", async () => {
        const args = await runExport([makeBli({ agreement: { name: "Full Legal Title", nick_name: null } })], false);
        const row = args.rowMapper(makeBli({ agreement: { name: "Full Legal Title", nick_name: null } }));
        expect(row[4]).toBe("Full Legal Title");
    });

    it("labels the Agreement column header 'Agreement Nickname' regardless of nickname preference", async () => {
        const args = await runExport([makeBli()], false);
        expect(args.headers[4]).toBe("Agreement Nickname");
    });

    it("inserts the CLIN column after SC and shifts currencyColumns to [12, 14] when includeClin is true", async () => {
        const args = await runExport([makeBli()], true);

        expect(args.headers[5]).toBe("SC");
        expect(args.headers[6]).toBe("CLIN");
        expect(args.currencyColumns).toEqual([12, 14]);
        expect(args.headers[12]).toBe("SubTotal");
        expect(args.headers[14]).toBe("Procurement shop fee");
    });

    it("exports 'N/A' in the CLIN column for a DRAFT budget line", async () => {
        const args = await runExport([makeBli({ status: "DRAFT" })], true);
        const row = args.rowMapper(makeBli({ status: "DRAFT" }));
        expect(row[6]).toBe("N/A");
    });

    it("exports the CLIN number for a non-DRAFT budget line with an assigned CLIN", async () => {
        const args = await runExport([makeBli()], true);
        const row = args.rowMapper(makeBli({ clin: { id: 9, number: 42 } }));
        expect(row[6]).toBe(42);
    });

    it("exports 'TBD' for a non-DRAFT budget line with no CLIN", async () => {
        const args = await runExport([makeBli()], true);
        const row = args.rowMapper(makeBli({ clin: null }));
        expect(row[6]).toBe("TBD");
    });

    const cell = (args, row, header) => row[args.headers.indexOf(header)];

    it("exports 'None', 'None' and 'OBE' for Obligate By, CAN and Status on an OBE budget line", async () => {
        const obe = {
            is_obe: true,
            date_needed: null,
            fiscal_year: null,
            can: { display_name: "CAN-1" },
            status: "DRAFT"
        };
        const args = await runExport([makeBli(obe)], false);
        const row = args.rowMapper(makeBli(obe));
        expect(cell(args, row, "Obligate By")).toBe("None");
        expect(cell(args, row, "CAN")).toBe("None");
        expect(cell(args, row, "Status")).toBe("OBE");
    });

    it("exports 'In Review' rather than 'OBE' for an OBE budget line that is in review", async () => {
        const obe = { is_obe: true, in_review: true, date_needed: null, fiscal_year: null };
        const args = await runExport([makeBli(obe)], false);
        const row = args.rowMapper(makeBli(obe));
        expect(cell(args, row, "Status")).toBe("In Review");
    });

    it("keeps the real Obligate By, FY, CAN and Status on a non-OBE budget line", async () => {
        const args = await runExport([makeBli()], false);
        const row = args.rowMapper(makeBli());
        expect(cell(args, row, "Obligate By")).toBe(formatDateNeeded("2044-06-01"));
        expect(cell(args, row, "FY")).toBe(2044);
        expect(cell(args, row, "CAN")).toBe("CAN-1");
        expect(cell(args, row, "Status")).toBe("PLANNED");
    });

    it("exports 'TBD' in the FY column when the budget line has no fiscal year", async () => {
        const args = await runExport([makeBli()], false);
        const row = args.rowMapper(makeBli({ fiscal_year: null }));
        expect(cell(args, row, "FY")).toBe("TBD");
    });

    /** Run handleExport with an observable budget-line trigger; return the trigger mock. */
    const runExportCapturingFetch = async (enableObe) => {
        const bli = makeBli();
        const budgetLineTrigger = vi.fn(() => Promise.resolve({ data: [bli] }));
        const unwrapTrigger = vi.fn((id) => ({ unwrap: () => Promise.resolve({ id }) }));

        await handleExport(
            vi.fn().mockResolvedValue(undefined),
            vi.fn(),
            { agreementIds: [1] },
            [bli],
            budgetLineTrigger,
            unwrapTrigger,
            unwrapTrigger,
            1,
            false, // includeClin
            enableObe
        );

        return budgetLineTrigger;
    };

    it("requests OBE budget lines when enableObe is true", async () => {
        const budgetLineTrigger = await runExportCapturingFetch(true);

        expect(budgetLineTrigger).toHaveBeenCalledWith(expect.objectContaining({ enableObe: true }));
    });

    it("does not request OBE budget lines by default", async () => {
        const budgetLineTrigger = await runExportCapturingFetch();

        expect(budgetLineTrigger).toHaveBeenCalledWith(expect.objectContaining({ enableObe: false }));
    });
});

describe("de-obligation amount helpers (OPS-6672)", () => {
    // A $500,000 line. A saved de-obligation is already off `amount`; the editor stages a change in
    // requested_de_obligation_amount and keeps the saved one in _savedDeObligationAmount.
    it.each([
        ["never de-obligated", { amount: 500000, total_de_obligated_to_date: 0 }, [500000, 500000, 0, 500000]],
        [
            "$100,000 saved",
            { amount: 400000, total_de_obligated_to_date: 100000, requested_de_obligation_amount: 100000 },
            [500000, 400000, 100000, 500000]
        ],
        [
            "saved $100,000 staged up to $150,000",
            {
                amount: 400000,
                total_de_obligated_to_date: 100000,
                requested_de_obligation_amount: 150000,
                _savedDeObligationAmount: 100000
            },
            [500000, 350000, 150000, 500000]
        ],
        [
            "saved $100,000 staged to $0",
            {
                amount: 400000,
                total_de_obligated_to_date: 100000,
                requested_de_obligation_amount: 0,
                _savedDeObligationAmount: 100000
            },
            [500000, 500000, 0, 500000]
        ],
        [
            "$100,000 final in an earlier modification",
            { amount: 400000, total_de_obligated_to_date: 100000, requested_de_obligation_amount: null },
            [400000, 400000, 100000, 500000]
        ]
    ])("%s", (_label, budgetLine, [before, net, totalDeObligated, original]) => {
        expect(getAmountBeforeDeObligation(budgetLine)).toBe(before);
        expect(getNetAmount(budgetLine)).toBe(net);
        expect(getTotalDeObligated(budgetLine)).toBe(totalDeObligated);
        expect(getOriginalObligatedAmount(budgetLine)).toBe(original);
    });
});
