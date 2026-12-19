import { describe, expect, it } from "vitest";
import { summaryCard } from "./BLIsFYSummaryCard.helpers";

// date_needed in FY2045 (Oct 2044 - Sep 2045)
const fy2045Line = (overrides) => ({ date_needed: "2045-01-15", amount: 500000, ...overrides });

describe("BLIsByFYSummaryCard summaryCard", () => {
    it("takes a saved de-obligation out of its fiscal year's total, keeping fees on the original amount", () => {
        // $500,000 obligated with $100,000 de-obligated (already off `amount`, OPS-6672): $400,000
        // plus 5% of $500,000, plus a $200,000 line.
        const { chartData } = summaryCard(
            [
                fy2045Line({
                    amount: 400000,
                    requested_de_obligation_amount: 100000,
                    total_de_obligated_to_date: 100000
                }),
                fy2045Line({ amount: 200000 })
            ],
            5
        );

        expect(chartData).toEqual([expect.objectContaining({ FY: "2045", total: 425000 + 210000 })]);
    });

    it("takes a staged, unsaved de-obligation out of its fiscal year's total the same way", () => {
        const { chartData } = summaryCard(
            [fy2045Line({ _savedDeObligationAmount: 0, requested_de_obligation_amount: 100000 })],
            5
        );

        expect(chartData[0].total).toBe(425000);
    });

    it("leaves a line with no pending de-obligation at amount plus fees", () => {
        const { chartData } = summaryCard([fy2045Line({ requested_de_obligation_amount: null })], 5);

        expect(chartData[0].total).toBe(525000);
    });
});
