import {
    buildNewAgreementPayload,
    calculateAgreementTotal,
    calculateFeeTotal,
    cleanAgreementForApi,
    cleanBudgetLineItemForApi,
    getProcurementShopSubTotal,
    getProcurementShopFees,
    getAgreementType,
    getAgreementDisplayName,
    groupAndSortAgreementTypeCounts,
    getPartnerType,
    getFundingMethod,
    isFieldVisible,
    isNotDevelopedYet,
    isContractOrAaAgreement,
    getEditDisabledTooltip,
    EDIT_DISABLED_TOOLTIPS
} from "./agreement.helpers";
import { BLI_STATUS } from "./budgetLines.helpers";
import { AGREEMENT_TYPES } from "../components/ServicesComponents/ServicesComponents.constants";
import { AgreementType, AgreementFields } from "../pages/agreements/agreements.constants";
import { NO_DATA } from "../constants";
import { agreement, agreementWithoutNickname } from "../tests/data";

describe("getProcurementShopSubTotal", () => {
    /** @type {import("../types/AgreementTypes").Agreement} */
    let agreement;
    /** @type {import("../types/BudgetLineTypes").BudgetLine[]} */
    let budgetLines;

    beforeEach(() => {
        agreement = {
            procurement_shop: {
                fee_percentage: 10
            },
            budget_line_items: [
                { amount: 100, status: BLI_STATUS.DRAFT },
                { amount: 200, status: BLI_STATUS.PLANNED }
            ]
        };
        budgetLines = [
            { amount: 50, status: BLI_STATUS.DRAFT },
            { amount: 150, status: BLI_STATUS.PLANNED }
        ];
    });

    it("returns 0 if procurement_shop is not present", () => {
        agreement.procurement_shop = null;
        const result = getProcurementShopSubTotal(agreement);
        expect(result).toBe(0);
    });

    it("excludes DRAFT budget lines before approval", () => {
        const result = getProcurementShopSubTotal(agreement, budgetLines, false);
        // Only the PLANNED budget line: 150 + (150 * 10 / 100) = 150 + 15 = 165
        expect(result).toBe(165);
    });

    it("includes all budget lines after approval", () => {
        const result = getProcurementShopSubTotal(agreement, budgetLines, true);
        // Both DRAFT and PLANNED budget lines: (50 + 150) + (50 + 150) * 10 / 100 = 200 + 20 = 220
        expect(result).toBe(220);
    });

    it("handles empty or undefined amounts", () => {
        budgetLines = [
            { amount: undefined, status: BLI_STATUS.DRAFT },
            { amount: 100, status: BLI_STATUS.PLANNED }
        ];
        const result = getProcurementShopSubTotal(agreement, budgetLines, true);
        // Should treat undefined amount as 0: (0 + 100) + (0 + 100) * 10 / 100 = 100 + 10 = 110
        expect(result).toBe(110);
    });

    it("calculates total based on agreement.budget_line_items if budgetLines not provided", () => {
        const result = getProcurementShopSubTotal(agreement, [], true);
        // Both DRAFT and PLANNED budget lines from agreement: (100 + 200) + (100 + 200) * 10 / 100 = 300 + 30 = 330
        expect(result).toBe(330);
    });
});

describe("getAgreementDisplayName", () => {
    it("prefers the server-computed display_name when present", () => {
        expect(getAgreementDisplayName({ display_name: "AACFRC", nick_name: "AACFRC", name: "Full Title" })).toBe(
            "AACFRC"
        );
    });

    it("falls back to nick_name when display_name is absent", () => {
        expect(getAgreementDisplayName({ nick_name: "HS", name: "Head Start Contract" })).toBe("HS");
    });

    it("trims a nick_name fallback with surrounding whitespace", () => {
        expect(getAgreementDisplayName({ nick_name: "  HS  ", name: "Head Start Contract" })).toBe("HS");
    });

    it("falls back to name when nick_name is null", () => {
        expect(getAgreementDisplayName({ nick_name: null, name: "Full Title" })).toBe("Full Title");
    });

    it("falls back to name when nick_name is an empty string", () => {
        expect(getAgreementDisplayName({ nick_name: "", name: "Full Title" })).toBe("Full Title");
    });

    it("falls back to name when nick_name is whitespace-only", () => {
        expect(getAgreementDisplayName({ nick_name: "   ", name: "Full Title" })).toBe("Full Title");
    });

    it("returns '' for a null agreement without throwing", () => {
        expect(() => getAgreementDisplayName(null)).not.toThrow();
        expect(getAgreementDisplayName(null)).toBe("");
    });

    it("returns '' for an undefined agreement without throwing", () => {
        expect(() => getAgreementDisplayName(undefined)).not.toThrow();
        expect(getAgreementDisplayName(undefined)).toBe("");
    });

    it("returns '' for an empty object with no name/nick_name/display_name", () => {
        expect(getAgreementDisplayName({})).toBe("");
    });

    it("uses the fixture's nickname for the shared agreement fixture", () => {
        expect(getAgreementDisplayName(agreement)).toBe("AACFRC");
    });

    it("falls back to the full name for the whitespace-nickname fixture", () => {
        expect(getAgreementDisplayName(agreementWithoutNickname)).toBe(agreement.name);
    });
});

describe("getAgreementType", () => {
    it("returns the correct agreement type label", () => {
        const result = getAgreementType(AgreementType.CONTRACT);
        expect(result).toBe("Contract");
    });

    it("returns 'Partner (IAA, AA, IDDA, IPA)' for AA when showAllPartners is false", () => {
        const result = getAgreementType(AGREEMENT_TYPES.AA, false);
        expect(result).toBe("Partner (IAA, AA, IDDA, IPA)");
    });

    it("returns 'Partner (IAA, AA, IDDA, IPA)' for IAA when showAllPartners is false", () => {
        const result = getAgreementType(AGREEMENT_TYPES.IAA, false);
        expect(result).toBe("Partner (IAA, AA, IDDA, IPA)");
    });

    it("returns the standard label for AA when showAllPartners is true", () => {
        const result = getAgreementType(AGREEMENT_TYPES.AA, true);
        expect(result).toBe("Partner - AA");
    });

    it("returns NO_DATA when agreementType is null", () => {
        const result = getAgreementType(null);
        expect(result).toBe(NO_DATA);
    });

    it("returns NO_DATA when agreementType is undefined", () => {
        const result = getAgreementType(undefined);
        expect(result).toBe(NO_DATA);
    });
});

describe("groupAndSortAgreementTypeCounts", () => {
    it("groups AA and IAA into Partner", () => {
        const result = groupAndSortAgreementTypeCounts([
            { type: "AA", count: 1 },
            { type: "IAA", count: 2 },
            { type: "CONTRACT", count: 3 }
        ]);

        expect(result).toEqual([
            { type: "CONTRACT", count: 3 },
            { type: AGREEMENT_TYPES.PARTNER, count: 3 }
        ]);
    });

    it("sorts agreement types in display order", () => {
        const result = groupAndSortAgreementTypeCounts([
            { type: "DIRECT_OBLIGATION", count: 1 },
            { type: "IAA", count: 1 },
            { type: "GRANT", count: 1 },
            { type: "CONTRACT", count: 1 },
            { type: "MISCELLANEOUS", count: 1 }
        ]);

        expect(result.map(({ type }) => type)).toEqual([
            "CONTRACT",
            "GRANT",
            AGREEMENT_TYPES.PARTNER,
            "DIRECT_OBLIGATION",
            "MISCELLANEOUS"
        ]);
    });
});

describe("getPartnerType", () => {
    it("returns the abbreviation by default", () => {
        const result = getPartnerType(AGREEMENT_TYPES.AA);
        expect(result).toBe("Partner - AA");
    });

    it("returns 'Assisted Acquisition (AA)' for AA when abbr is false", () => {
        const result = getPartnerType(AGREEMENT_TYPES.AA, false);
        expect(result).toBe("Assisted Acquisition (AA)");
    });

    it("returns 'Inter-Agency Agreements (IAA)' for IAA when abbr is false", () => {
        const result = getPartnerType(AGREEMENT_TYPES.IAA, false);
        expect(result).toBe("Inter-Agency Agreements (IAA)");
    });

    it("returns NO_DATA when agreementType is null", () => {
        const result = getPartnerType(null);
        expect(result).toBe(NO_DATA);
    });

    it("returns NO_DATA when agreementType is undefined", () => {
        const result = getPartnerType(undefined);
        expect(result).toBe(NO_DATA);
    });
});

describe("getFundingMethod", () => {
    it("returns 'Advanced Funding' for AA agreement type", () => {
        const result = getFundingMethod(AgreementType.AA);
        expect(result).toBe("Advanced Funding");
    });

    it("returns NO_DATA for non-AA agreement types", () => {
        const result = getFundingMethod(AgreementType.CONTRACT);
        expect(result).toBe(NO_DATA);
    });

    it("returns NO_DATA for undefined agreement type", () => {
        const result = getFundingMethod(undefined);
        expect(result).toBe(NO_DATA);
    });
});

describe("isFieldVisible", () => {
    it("returns true for fields visible in CONTRACT agreements", () => {
        expect(isFieldVisible(AgreementType.CONTRACT, AgreementFields.DescriptionAndNotes)).toBe(true);
        expect(isFieldVisible(AgreementType.CONTRACT, AgreementFields.ContractType)).toBe(true);
        expect(isFieldVisible(AgreementType.CONTRACT, AgreementFields.ContractNumber)).toBe(true);
        expect(isFieldVisible(AgreementType.CONTRACT, AgreementFields.Vendor)).toBe(true);
        expect(isFieldVisible(AgreementType.CONTRACT, AgreementFields.NickName)).toBe(true);
    });

    it("returns false for fields not visible in CONTRACT agreements", () => {
        expect(isFieldVisible(AgreementType.CONTRACT, AgreementFields.PartnerType)).toBe(false);
        expect(isFieldVisible(AgreementType.CONTRACT, AgreementFields.FundingMethod)).toBe(false);
        expect(isFieldVisible(AgreementType.CONTRACT, AgreementFields.RequestingAgency)).toBe(false);
    });

    it("returns true for AA-specific fields in AA agreements", () => {
        expect(isFieldVisible(AgreementType.AA, AgreementFields.PartnerType)).toBe(true);
        expect(isFieldVisible(AgreementType.AA, AgreementFields.FundingMethod)).toBe(true);
        expect(isFieldVisible(AgreementType.AA, AgreementFields.RequestingAgency)).toBe(true);
        expect(isFieldVisible(AgreementType.AA, AgreementFields.ServicingAgency)).toBe(true);
        expect(isFieldVisible(AgreementType.AA, AgreementFields.Methodologies)).toBe(true);
        expect(isFieldVisible(AgreementType.AA, AgreementFields.SpecialTopic)).toBe(true);
    });

    it("returns true for common fields in AA agreements", () => {
        expect(isFieldVisible(AgreementType.AA, AgreementFields.DescriptionAndNotes)).toBe(true);
        expect(isFieldVisible(AgreementType.AA, AgreementFields.ContractType)).toBe(true);
        expect(isFieldVisible(AgreementType.AA, AgreementFields.ContractNumber)).toBe(true);
        expect(isFieldVisible(AgreementType.AA, AgreementFields.Vendor)).toBe(true);
        expect(isFieldVisible(AgreementType.AA, AgreementFields.NickName)).toBe(true);
    });

    it("returns false for unsupported agreement types", () => {
        expect(isFieldVisible(AgreementType.IAA, AgreementFields.ContractType)).toBe(false);
    });

    it("returns true for GRANT DescriptionAndNotes and NickName fields", () => {
        expect(isFieldVisible(AgreementType.GRANT, AgreementFields.DescriptionAndNotes)).toBe(true);
        expect(isFieldVisible(AgreementType.GRANT, AgreementFields.NickName)).toBe(true);
    });

    it("returns false for GRANT contract-only fields", () => {
        expect(isFieldVisible(AgreementType.GRANT, AgreementFields.ProcurementShop)).toBe(false);
        expect(isFieldVisible(AgreementType.GRANT, AgreementFields.ContractType)).toBe(false);
        expect(isFieldVisible(AgreementType.GRANT, AgreementFields.Vendor)).toBe(false);
    });

    it("returns false for unknown fields", () => {
        expect(isFieldVisible(AgreementType.CONTRACT, "UNKNOWN_FIELD")).toBe(false);
    });

    it("returns true for ContractNumber field in CONTRACT agreements", () => {
        expect(isFieldVisible(AgreementType.CONTRACT, AgreementFields.ContractNumber)).toBe(true);
    });

    it("returns true for ContractNumber field in AA agreements", () => {
        expect(isFieldVisible(AgreementType.AA, AgreementFields.ContractNumber)).toBe(true);
    });

    it("returns false for ContractNumber field in non-developed agreement types", () => {
        expect(isFieldVisible(AgreementType.GRANT, AgreementFields.ContractNumber)).toBe(false);
        expect(isFieldVisible(AgreementType.IAA, AgreementFields.ContractNumber)).toBe(false);
        expect(isFieldVisible(AgreementType.DIRECT_OBLIGATION, AgreementFields.ContractNumber)).toBe(false);
        expect(isFieldVisible(AgreementType.MISCELLANEOUS, AgreementFields.ContractNumber)).toBe(false);
    });
});

describe("calculateAgreementTotal", () => {
    /** @type {import("../types/BudgetLineTypes").BudgetLine[]} */
    let budgetLines;

    beforeEach(() => {
        budgetLines = [
            { amount: 100, status: BLI_STATUS.DRAFT },
            { amount: 200, status: BLI_STATUS.PLANNED },
            { amount: 300, status: BLI_STATUS.EXECUTING }
        ];
    });

    it("calculates correct total with typical fee rate (4.8%)", () => {
        const result = calculateAgreementTotal(budgetLines, 4.8, false);
        // Only non-DRAFT: (200 + 300) + (200 + 300) * 0.048 = 500 + 24 = 524
        expect(result).toBe(524);
    });

    it("calculates correct total with higher fee rate (10%)", () => {
        const result = calculateAgreementTotal(budgetLines, 10, false);
        // Only non-DRAFT: (200 + 300) + (200 + 300) * 0.10 = 500 + 50 = 550
        expect(result).toBe(550);
    });

    it("calculates correct total with decimal fee rate (2.5%)", () => {
        const result = calculateAgreementTotal(budgetLines, 2.5, false);
        // Only non-DRAFT: (200 + 300) + (200 + 300) * 0.025 = 500 + 12.5 = 512.5
        expect(result).toBe(512.5);
    });

    it("excludes DRAFT budget lines when includeDraftBLIs is false", () => {
        const result = calculateAgreementTotal(budgetLines, 5, false);
        // Only non-DRAFT: (200 + 300) + (200 + 300) * 0.05 = 500 + 25 = 525
        expect(result).toBe(525);
    });

    it("includes all budget lines when includeDraftBLIs is true", () => {
        const result = calculateAgreementTotal(budgetLines, 5, true);
        // All lines: (100 + 200 + 300) + (100 + 200 + 300) * 0.05 = 600 + 30 = 630
        expect(result).toBe(630);
    });

    it("handles zero fee rate", () => {
        const result = calculateAgreementTotal(budgetLines, 0, false);
        // Only non-DRAFT: (200 + 300) + (200 + 300) * 0 = 500 + 0 = 500
        expect(result).toBe(500);
    });

    it("handles undefined amounts as 0", () => {
        const budgetLinesWithUndefined = [
            { amount: undefined, status: BLI_STATUS.PLANNED },
            { amount: 100, status: BLI_STATUS.PLANNED }
        ];
        const result = calculateAgreementTotal(budgetLinesWithUndefined, 10, false);
        // Only the defined amount: (0 + 100) + (0 + 100) * 0.10 = 100 + 10 = 110
        expect(result).toBe(110);
    });

    it("handles null amounts as 0", () => {
        const budgetLinesWithNull = [
            { amount: null, status: BLI_STATUS.PLANNED },
            { amount: 100, status: BLI_STATUS.PLANNED }
        ];
        const result = calculateAgreementTotal(budgetLinesWithNull, 10, false);
        // Only the defined amount: (0 + 100) + (0 + 100) * 0.10 = 100 + 10 = 110
        expect(result).toBe(110);
    });

    it("returns 0 for empty budget lines array", () => {
        const result = calculateAgreementTotal([], 5, false);
        expect(result).toBe(0);
    });

    it("returns 0 for null budget lines", () => {
        const result = calculateAgreementTotal(null, 5, false);
        expect(result).toBe(0);
    });

    it("returns 0 for undefined budget lines", () => {
        const result = calculateAgreementTotal(undefined, 5, false);
        expect(result).toBe(0);
    });

    it("handles very small fee rates (0.1%)", () => {
        const result = calculateAgreementTotal([{ amount: 1000, status: BLI_STATUS.PLANNED }], 0.1, false);
        // 1000 + 1000 * 0.001 = 1000 + 1 = 1001
        expect(result).toBe(1001);
    });

    it("handles large amounts with typical fee rate", () => {
        const largeBudgetLines = [
            { amount: 1000000, status: BLI_STATUS.PLANNED },
            { amount: 2000000, status: BLI_STATUS.EXECUTING }
        ];
        const result = calculateAgreementTotal(largeBudgetLines, 4.8, false);
        // (1000000 + 2000000) + (1000000 + 2000000) * 0.048 = 3000000 + 144000 = 3144000
        expect(result).toBe(3144000);
    });

    it("uses budget line fees when feeRate is null", () => {
        const budgetLinesWithFees = [
            { amount: 100, fees: 10, status: BLI_STATUS.PLANNED },
            { amount: 200, fees: 15, status: BLI_STATUS.EXECUTING }
        ];
        const result = calculateAgreementTotal(budgetLinesWithFees, null, false);
        // amount + fees: (100 + 200) + (10 + 15) = 300 + 25 = 325
        expect(result).toBe(325);
    });

    it("uses budget line fees when feeRate is undefined", () => {
        const budgetLinesWithFees = [
            { amount: 150, fees: 5, status: BLI_STATUS.PLANNED },
            { amount: 250, fees: 12, status: BLI_STATUS.EXECUTING }
        ];
        const result = calculateAgreementTotal(budgetLinesWithFees, undefined, false);
        // amount + fees: (150 + 250) + (5 + 12) = 400 + 17 = 417
        expect(result).toBe(417);
    });

    it("handles missing fees property when feeRate is null", () => {
        const budgetLinesWithoutFees = [
            { amount: 100, status: BLI_STATUS.PLANNED },
            { amount: 200, status: BLI_STATUS.EXECUTING }
        ];
        const result = calculateAgreementTotal(budgetLinesWithoutFees, null, false);
        // amount + fees (defaults to 0): (100 + 200) + (0 + 0) = 300
        expect(result).toBe(300);
    });
});

describe("getProcurementShopFees", () => {
    /** @type {import("../types/AgreementTypes").Agreement} */
    let agreement;
    /** @type {import("../types/BudgetLineTypes").BudgetLine[]} */
    let budgetLines;

    beforeEach(() => {
        agreement = {
            procurement_shop: {
                fee_percentage: 10
            },
            budget_line_items: [
                { amount: 100, status: BLI_STATUS.DRAFT },
                { amount: 200, status: BLI_STATUS.PLANNED }
            ]
        };
        budgetLines = [
            { amount: 50, status: BLI_STATUS.DRAFT },
            { amount: 150, status: BLI_STATUS.PLANNED }
        ];
    });

    it("returns 0 if procurement_shop is not present", () => {
        agreement.procurement_shop = null;
        const result = getProcurementShopFees(agreement);
        expect(result).toBe(0);
    });

    // OPS-6672: a de-obligation doesn't change the fee, which stays on the original obligated amount.
    it("charges the fee on a de-obligated line's original amount", () => {
        const deObligated = [{ amount: 400, total_de_obligated_to_date: 100, status: BLI_STATUS.OBLIGATED }];
        expect(getProcurementShopFees(agreement, deObligated)).toBe(50);
        expect(calculateAgreementTotal(deObligated, 10)).toBe(450);
    });

    it("returns only fees (not total) for non-DRAFT budget lines", () => {
        const result = getProcurementShopFees(agreement, budgetLines, false);
        // Only the PLANNED budget line fees: 150 * 10 / 100 = 15
        expect(result).toBe(15);
    });

    it("includes fees for all budget lines when includeDraftBLIs is true", () => {
        const result = getProcurementShopFees(agreement, budgetLines, true);
        // Both DRAFT and PLANNED budget line fees: (50 + 150) * 10 / 100 = 20
        expect(result).toBe(20);
    });

    it("calculates fees based on agreement.budget_line_items if budgetLines not provided", () => {
        const result = getProcurementShopFees(agreement, [], true);
        // Both DRAFT and PLANNED budget lines from agreement: (100 + 200) * 10 / 100 = 30
        expect(result).toBe(30);
    });

    it("handles zero fee rate", () => {
        agreement.procurement_shop.fee_percentage = 0;
        const result = getProcurementShopFees(agreement, budgetLines, false);
        expect(result).toBe(0);
    });
});

describe("isNotDevelopedYet", () => {
    it("returns false for GRANT agreement type (grants are now creatable)", () => {
        const result = isNotDevelopedYet(AgreementType.GRANT);
        expect(result).toBe(false);
    });

    it("returns true for DIRECT_OBLIGATION agreement type", () => {
        const result = isNotDevelopedYet(AgreementType.DIRECT_OBLIGATION);
        expect(result).toBe(true);
    });

    it("returns true for IAA agreement type", () => {
        const result = isNotDevelopedYet(AgreementType.IAA);
        expect(result).toBe(true);
    });

    it("returns false for AA agreement type", () => {
        const result = isNotDevelopedYet(AgreementType.AA);
        expect(result).toBe(false);
    });

    it("returns false for CONTRACT agreement type", () => {
        const result = isNotDevelopedYet(AgreementType.CONTRACT);
        expect(result).toBe(false);
    });

    it("returns false for MISCELLANEOUS agreement type", () => {
        const result = isNotDevelopedYet(AgreementType.MISCELLANEOUS);
        expect(result).toBe(false);
    });

    it("returns false for undefined agreement type", () => {
        const result = isNotDevelopedYet(undefined);
        expect(result).toBe(false);
    });

    it("returns false for null agreement type", () => {
        const result = isNotDevelopedYet(null);
        expect(result).toBe(false);
    });

    it("returns false for empty string agreement type", () => {
        const result = isNotDevelopedYet("");
        expect(result).toBe(false);
    });

    it("returns false for unknown agreement type", () => {
        const result = isNotDevelopedYet("UNKNOWN_TYPE");
        expect(result).toBe(false);
    });
});

describe("isContractOrAaAgreement", () => {
    it("returns true for CONTRACT agreement type", () => {
        expect(isContractOrAaAgreement(AgreementType.CONTRACT)).toBe(true);
    });

    it("returns true for AA agreement type", () => {
        expect(isContractOrAaAgreement(AgreementType.AA)).toBe(true);
    });

    it("returns false for GRANT agreement type", () => {
        expect(isContractOrAaAgreement(AgreementType.GRANT)).toBe(false);
    });

    it("returns false for MISCELLANEOUS agreement type", () => {
        expect(isContractOrAaAgreement(AgreementType.MISCELLANEOUS)).toBe(false);
    });

    it("returns false for undefined agreement type", () => {
        expect(isContractOrAaAgreement(undefined)).toBe(false);
    });
});

describe("calculateFeeTotal", () => {
    /** @type {import("../types/BudgetLineTypes").BudgetLine[]} */
    let budgetLines;

    beforeEach(() => {
        budgetLines = [
            { amount: 100, status: BLI_STATUS.DRAFT },
            { amount: 200, status: BLI_STATUS.PLANNED },
            { amount: 300, status: BLI_STATUS.EXECUTING }
        ];
    });

    it("calculates correct fees with typical fee rate (5%)", () => {
        const result = calculateFeeTotal(budgetLines, 5);
        // Only non-DRAFT: (200 + 300) * 5 / 100 = 500 * 0.05 = 25
        expect(result).toBe(25);
    });

    it("calculates correct fees with decimal fee rate (4.8%)", () => {
        const result = calculateFeeTotal(budgetLines, 4.8);
        // Only non-DRAFT: (200 + 300) * 4.8 / 100 = 500 * 0.048 = 24
        expect(result).toBe(24);
    });

    it("calculates correct fees with higher fee rate (10%)", () => {
        const result = calculateFeeTotal(budgetLines, 10);
        // Only non-DRAFT: (200 + 300) * 10 / 100 = 500 * 0.10 = 50
        expect(result).toBe(50);
    });

    it("returns 0 when fee rate is 0", () => {
        const result = calculateFeeTotal(budgetLines, 0);
        expect(result).toBe(0);
    });

    it("returns 0 when fee rate is null", () => {
        const result = calculateFeeTotal(budgetLines, null);
        expect(result).toBe(0);
    });

    it("returns 0 when budgetLines is empty", () => {
        const result = calculateFeeTotal([], 5);
        expect(result).toBe(0);
    });

    it("returns 0 when budgetLines is null", () => {
        const result = calculateFeeTotal(null, 5);
        expect(result).toBe(0);
    });

    it("returns 0 when budgetLines is undefined", () => {
        const result = calculateFeeTotal(undefined, 5);
        expect(result).toBe(0);
    });

    it("excludes DRAFT budget lines from fee calculation", () => {
        const result = calculateFeeTotal(budgetLines, 5);
        // Only PLANNED and EXECUTING: (200 + 300) * 5 / 100 = 25
        expect(result).toBe(25);
    });

    it("handles undefined amounts as 0", () => {
        const budgetLinesWithUndefined = [
            { amount: undefined, status: BLI_STATUS.PLANNED },
            { amount: 100, status: BLI_STATUS.PLANNED }
        ];
        const result = calculateFeeTotal(budgetLinesWithUndefined, 10);
        // Only the defined amount: (0 + 100) * 10 / 100 = 10
        expect(result).toBe(10);
    });

    it("handles null amounts as 0", () => {
        const budgetLinesWithNull = [
            { amount: null, status: BLI_STATUS.PLANNED },
            { amount: 100, status: BLI_STATUS.PLANNED }
        ];
        const result = calculateFeeTotal(budgetLinesWithNull, 10);
        // Only the defined amount: (0 + 100) * 10 / 100 = 10
        expect(result).toBe(10);
    });

    it("handles very small fee rates (0.1%)", () => {
        const result = calculateFeeTotal([{ amount: 1000, status: BLI_STATUS.PLANNED }], 0.1);
        // 1000 * 0.1 / 100 = 1
        expect(result).toBe(1);
    });

    it("handles large amounts with typical fee rate", () => {
        const largeBudgetLines = [
            { amount: 1000000, status: BLI_STATUS.PLANNED },
            { amount: 2000000, status: BLI_STATUS.EXECUTING }
        ];
        const result = calculateFeeTotal(largeBudgetLines, 4.8);
        // (1000000 + 2000000) * 4.8 / 100 = 3000000 * 0.048 = 144000
        expect(result).toBe(144000);
    });

    it("returns 0 when all budget lines are DRAFT", () => {
        const draftOnlyLines = [
            { amount: 100, status: BLI_STATUS.DRAFT },
            { amount: 200, status: BLI_STATUS.DRAFT }
        ];
        const result = calculateFeeTotal(draftOnlyLines, 5);
        expect(result).toBe(0);
    });

    it("handles mixed status budget lines correctly", () => {
        const mixedStatusLines = [
            { amount: 100, status: BLI_STATUS.DRAFT },
            { amount: 200, status: BLI_STATUS.PLANNED },
            { amount: 300, status: BLI_STATUS.EXECUTING },
            { amount: 400, status: BLI_STATUS.OBLIGATED }
        ];
        const result = calculateFeeTotal(mixedStatusLines, 5);
        // Only non-DRAFT: (200 + 300 + 400) * 5 / 100 = 900 * 0.05 = 45
        expect(result).toBe(45);
    });

    it("handles precision correctly with decimal results", () => {
        const result = calculateFeeTotal([{ amount: 333, status: BLI_STATUS.PLANNED }], 3.3);
        // 333 * 3.3 / 100 = 10.989
        expect(result).toBe(10.989);
    });
});

describe("cleanAgreementForApi", () => {
    it("converts empty nick_name string to null", () => {
        const data = { id: 1, name: "Test Agreement", nick_name: "" };
        const { cleanData } = cleanAgreementForApi(data);
        expect(cleanData.nick_name).toBeNull();
    });

    it("converts whitespace-only nick_name to null", () => {
        const data = { id: 1, name: "Test Agreement", nick_name: "   " };
        const { cleanData } = cleanAgreementForApi(data);
        expect(cleanData.nick_name).toBeNull();
    });

    it("converts tabs and newlines nick_name to null", () => {
        const data = { id: 1, name: "Test Agreement", nick_name: "\t\n\r" };
        const { cleanData } = cleanAgreementForApi(data);
        expect(cleanData.nick_name).toBeNull();
    });

    it("trims surrounding whitespace from nick_name", () => {
        const data = { id: 1, name: "Test Agreement", nick_name: "  My Nickname  " };
        const { cleanData } = cleanAgreementForApi(data);
        expect(cleanData.nick_name).toBe("My Nickname");
    });

    it("preserves non-empty nick_name", () => {
        const data = { id: 1, name: "Test Agreement", nick_name: "My Nickname" };
        const { cleanData } = cleanAgreementForApi(data);
        expect(cleanData.nick_name).toBe("My Nickname");
    });

    it("preserves null nick_name", () => {
        const data = { id: 1, name: "Test Agreement", nick_name: null };
        const { cleanData } = cleanAgreementForApi(data);
        expect(cleanData.nick_name).toBeNull();
    });

    it("strips grant_numbers from the cleaned payload", () => {
        const data = {
            id: 1,
            name: "Test Grant",
            grant_numbers: [{ id: 10, number: 1, display_title: "Grant 1" }]
        };
        const { cleanData } = cleanAgreementForApi(data);
        expect(cleanData).not.toHaveProperty("grant_numbers");
    });

    it("strips services_components from the cleaned payload", () => {
        const data = {
            id: 1,
            name: "Test Contract",
            services_components: [{ id: 10, number: 1, display_title: "SC 1" }]
        };
        const { cleanData } = cleanAgreementForApi(data);
        expect(cleanData).not.toHaveProperty("services_components");
    });
});

// OPS-1081: shared by the Save Draft button (step 2) and the "Save changes before leaving?"
// prompt on step 1 — both must build the exact same payload for a brand-new agreement.
describe("buildNewAgreementPayload", () => {
    it("formats team members and derives the requesting/servicing agency ids", () => {
        const payload = buildNewAgreementPayload({
            name: "My New Agreement",
            agreement_type: "AA",
            team_members: [{ id: 5, full_name: "Jane Doe", email: "jane@example.com", extra: "dropped" }],
            requesting_agency: { id: 7, name: "Requesting Agency" },
            servicing_agency: { id: 9, name: "Servicing Agency" }
        });

        expect(payload.team_members).toEqual([{ id: 5, full_name: "Jane Doe", email: "jane@example.com" }]);
        expect(payload.requesting_agency_id).toBe(7);
        expect(payload.servicing_agency_id).toBe(9);
        expect(payload).not.toHaveProperty("requesting_agency");
        expect(payload).not.toHaveProperty("servicing_agency");
    });

    it("defaults to an empty team and null agency ids when none are set", () => {
        const payload = buildNewAgreementPayload({ name: "My New Agreement", agreement_type: "CONTRACT" });

        expect(payload.team_members).toEqual([]);
        expect(payload.requesting_agency_id).toBeNull();
        expect(payload.servicing_agency_id).toBeNull();
    });

    it("strips the id field, since this always builds a create payload", () => {
        const payload = buildNewAgreementPayload({ id: 42, name: "My New Agreement", team_members: [] });

        expect(payload).not.toHaveProperty("id");
    });
});

describe("getEditDisabledTooltip", () => {
    it("returns the team-member message when the user cannot edit", () => {
        expect(getEditDisabledTooltip({ canUserEdit: false })).toBe(EDIT_DISABLED_TOOLTIPS.notTeamMember);
    });

    it("prioritizes the team-member message over every other reason", () => {
        expect(
            getEditDisabledTooltip({
                canUserEdit: false,
                isAgreementNotDeveloped: true,
                isPreAwardInReview: true,
                isAwardInReview: true,
                isPostPreAwardLocked: true,
                allBudgetLinesInReview: true
            })
        ).toBe(EDIT_DISABLED_TOOLTIPS.notTeamMember);
    });

    it("returns the not-developed message for a team member on an undeveloped agreement", () => {
        expect(getEditDisabledTooltip({ canUserEdit: true, isAgreementNotDeveloped: true })).toBe(
            EDIT_DISABLED_TOOLTIPS.notDeveloped
        );
    });

    it("returns the pre-award message when pre-award is in review", () => {
        expect(getEditDisabledTooltip({ canUserEdit: true, isPreAwardInReview: true })).toBe(
            EDIT_DISABLED_TOOLTIPS.preAwardInReview
        );
    });

    it("returns the Pre-Execution message when a contract mod's approval is in review", () => {
        expect(getEditDisabledTooltip({ canUserEdit: true, isPreAwardInReview: true, isContractMod: true })).toBe(
            "This agreement is In Review for Pre-Execution Approval. Edits or changes cannot be made at this time"
        );
    });

    it("returns the award message when award is in review", () => {
        expect(getEditDisabledTooltip({ canUserEdit: true, isAwardInReview: true })).toBe(
            EDIT_DISABLED_TOOLTIPS.awardInReview
        );
    });

    it("returns the Pre-Execution locked message when a contract mod is post-approval locked", () => {
        expect(getEditDisabledTooltip({ canUserEdit: true, isPostPreAwardLocked: true, isContractMod: true })).toBe(
            "This agreement has completed Pre-Execution Approval and is locked from further edits"
        );
    });

    it("returns the locked message when post-pre-award locked", () => {
        expect(getEditDisabledTooltip({ canUserEdit: true, isPostPreAwardLocked: true })).toBe(
            EDIT_DISABLED_TOOLTIPS.postPreAwardLocked
        );
    });

    it("returns the all-budget-lines-in-review message when only that flag is set", () => {
        expect(getEditDisabledTooltip({ canUserEdit: true, allBudgetLinesInReview: true })).toBe(
            EDIT_DISABLED_TOOLTIPS.allBudgetLinesInReview
        );
    });

    // Defensive fallback only — not an expected user-facing state. A team member with no reason
    // flag set should never reach this branch in practice (see the guard comment in the helper);
    // this test just pins the current behavior so a future change to the fallback is deliberate.
    it("uses the defensive fallback message when canUserEdit is true but no reason flag is set", () => {
        expect(getEditDisabledTooltip({ canUserEdit: true })).toBe(EDIT_DISABLED_TOOLTIPS.notTeamMember);
    });
});

describe("cleanBudgetLineItemForApi", () => {
    it("drops the editor's saved de-obligation amount from the payload", () => {
        const { data: cleaned } = cleanBudgetLineItemForApi({
            id: 1,
            amount: 400000,
            requested_de_obligation_amount: 150000,
            _savedDeObligationAmount: 100000
        });
        expect(cleaned).not.toHaveProperty("_savedDeObligationAmount");
        expect(cleaned).not.toHaveProperty("requested_de_obligation_amount");
        expect(cleaned.amount).toBe(400000);
    });
});
