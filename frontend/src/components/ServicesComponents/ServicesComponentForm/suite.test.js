import { beforeEach, describe, expect, it } from "vitest";
import suite from "./suite";

describe("ServicesComponentForm Validation Suite", () => {
    beforeEach(() => {
        suite.reset();
    });

    describe("servicesComponentSelect required field", () => {
        it("passes when a SC number is selected", () => {
            const result = suite.run({ servicesComponentSelect: 1 });
            expect(result.getErrors("servicesComponentSelect")).toHaveLength(0);
        });

        it("fails when servicesComponentSelect is 0 (nothing selected)", () => {
            const result = suite.run({ servicesComponentSelect: 0 });
            expect(result.getErrors("servicesComponentSelect")).toContain("This is required information");
        });
    });

    describe("popStartDate format", () => {
        it("passes when blank", () => {
            const result = suite.run({ servicesComponentSelect: 1, popStartDate: "" });
            expect(result.getErrors("popStartDate")).toHaveLength(0);
        });

        it("passes when well-formed", () => {
            const result = suite.run({ servicesComponentSelect: 1, popStartDate: "10/01/2025" });
            expect(result.getErrors("popStartDate")).toHaveLength(0);
        });

        it("fails when missing leading zeros / a 4-digit year", () => {
            const result = suite.run({ servicesComponentSelect: 1, popStartDate: "10/1/25" });
            expect(result.getErrors("popStartDate")).toContain("Date must be MM/DD/YYYY");
        });
    });

    describe("popEndDate format", () => {
        it("passes when blank", () => {
            const result = suite.run({ servicesComponentSelect: 1, popEndDate: "" });
            expect(result.getErrors("popEndDate")).toHaveLength(0);
        });

        it("passes when well-formed", () => {
            const result = suite.run({ servicesComponentSelect: 1, popEndDate: "10/01/2025" });
            expect(result.getErrors("popEndDate")).toHaveLength(0);
        });

        it("fails when missing leading zeros / a 4-digit year", () => {
            const result = suite.run({ servicesComponentSelect: 1, popEndDate: "10/1/25" });
            expect(result.getErrors("popEndDate")).toContain("Date must be MM/DD/YYYY");
        });
    });
});
