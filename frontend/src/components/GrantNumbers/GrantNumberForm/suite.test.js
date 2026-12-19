import { beforeEach, describe, expect, it } from "vitest";
import suite from "./suite";

describe("GrantNumberForm Validation Suite", () => {
    beforeEach(() => {
        suite.reset();
    });

    describe("popStartDate format", () => {
        it("passes when blank", () => {
            const result = suite.run({ popStartDate: "" });
            expect(result.getErrors("popStartDate")).toHaveLength(0);
        });

        it("passes when well-formed", () => {
            const result = suite.run({ popStartDate: "10/01/2025" });
            expect(result.getErrors("popStartDate")).toHaveLength(0);
        });

        it("fails when missing leading zeros / a 4-digit year", () => {
            const result = suite.run({ popStartDate: "10/1/25" });
            expect(result.getErrors("popStartDate")).toContain("Date must be MM/DD/YYYY");
        });
    });

    describe("popEndDate format", () => {
        it("passes when blank", () => {
            const result = suite.run({ popEndDate: "" });
            expect(result.getErrors("popEndDate")).toHaveLength(0);
        });

        it("passes when well-formed", () => {
            const result = suite.run({ popEndDate: "10/01/2025" });
            expect(result.getErrors("popEndDate")).toHaveLength(0);
        });

        it("fails when missing leading zeros / a 4-digit year", () => {
            const result = suite.run({ popEndDate: "10/1/25" });
            expect(result.getErrors("popEndDate")).toContain("Date must be MM/DD/YYYY");
        });
    });
});
