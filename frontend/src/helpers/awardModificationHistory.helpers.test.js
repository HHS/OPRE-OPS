import { describe, expect, it } from "vitest";
import {
    displayCurrency,
    displayDate,
    displayText,
    displayVendorType,
    getAwardModificationFields,
    getAwardModificationSections
} from "./awardModificationHistory.helpers";
import { NO_DATA } from "../constants";

describe("awardModificationHistory helpers", () => {
    describe("displayText", () => {
        it("returns the value when present", () => {
            expect(displayText("Mod 1")).toBe("Mod 1");
        });
        it("returns NO_DATA for null/undefined", () => {
            expect(displayText(null)).toBe(NO_DATA);
            expect(displayText(undefined)).toBe(NO_DATA);
        });
        it("keeps an empty string distinct from null (renders NO_DATA only for nullish)", () => {
            expect(displayText("")).toBe("");
        });
    });

    describe("displayDate", () => {
        it("formats an ISO date", () => {
            expect(displayDate("2024-06-26")).toBe("June 26, 2024");
        });
        it("returns NO_DATA for null", () => {
            expect(displayDate(null)).toBe(NO_DATA);
        });
    });

    describe("displayCurrency", () => {
        it("formats a decimal string with two decimals", () => {
            expect(displayCurrency("1000000.00")).toBe("$1,000,000.00");
        });
        it("returns NO_DATA for null/undefined (not $0)", () => {
            expect(displayCurrency(null)).toBe(NO_DATA);
            expect(displayCurrency(undefined)).toBe(NO_DATA);
        });
        it("renders a zero value as '$0', distinct from NO_DATA (OPS-5379)", () => {
            // The backend deliberately never stores a $0.00 agreement-total snapshot —
            // it leaves contract_total null instead — because a zero renders here with no
            // decimals and no "TBD", which would misleadingly read as "this award was
            // worth nothing" rather than "unknown". This pins that distinction so a
            // future change can't quietly start sending "0.00".
            expect(displayCurrency("0.00")).toBe("$0");
            expect(displayCurrency(0)).toBe("$0");
        });
    });

    describe("displayVendorType", () => {
        it("humanizes a vendor type enum name", () => {
            expect(displayVendorType("SMALL_BUSINESS")).toBe("Small Business");
        });
        it("returns NO_DATA when empty", () => {
            expect(displayVendorType(null)).toBe(NO_DATA);
        });
    });

    describe("getAwardModificationFields", () => {
        const awardRecord = {
            is_modification: false,
            award_date: "2024-06-26",
            award_amount: "1000000.00",
            contract_total: "5000000.00",
            obligated_to_date: "5000000.00",
            original_obligated_amount: null,
            total_de_obligated_to_date: null,
            contract_number: "C-1",
            modification_number: "Base",
            requisition_approval_date: "2024-06-20",
            requisition_number: "R-1",
            vendor_name: "Flexion Inc.",
            vendor_unique_entity_id: "123456789",
            vendor_type: "SMALL_BUSINESS",
            purchase_order_number: "PO-1",
            task_order_number: "TO-1"
        };

        it("returns 15 fields in the mockup order, with Award-flavored labels for the initial award", () => {
            const fields = getAwardModificationFields(awardRecord);
            expect(fields).toHaveLength(15);
            expect(fields.map((f) => f.label)).toEqual([
                "Award Date",
                "Award Amount",
                "Contract Total",
                "Obligated to Date",
                "Original Obligated Amount",
                "Total De-obligated to Date",
                "Contract #",
                "Modification #",
                "Requisition Approval Date",
                "Requisition #",
                "Vendor",
                "Unique Entity ID (SAM.gov ID)",
                "Vendor Type",
                "Purchase Order #",
                "Task Order #"
            ]);
            expect(fields[0].value).toBe("June 26, 2024");
            expect(fields[1].value).toBe("$1,000,000.00");
            expect(fields.find((f) => f.dataCy === "vendor-type").value).toBe("Small Business");
        });

        it("uses Modification-flavored labels for a modification record", () => {
            const fields = getAwardModificationFields({ ...awardRecord, is_modification: true });
            const byDataCy = Object.fromEntries(fields.map((f) => [f.dataCy, f]));
            expect(byDataCy["award-date"].label).toBe("Modification Date");
            expect(byDataCy["award-amount"].label).toBe("Modification Amount");
            expect(byDataCy["contract-total"].label).toBe("Contract Total to Date");
        });

        it("groups the initial award into the four mockup sections across two columns, with no modification-only fields", () => {
            const columns = getAwardModificationSections(awardRecord);
            expect(columns).toHaveLength(2);

            const groups = columns.flat();
            expect(groups.map((g) => g.title)).toEqual([
                "Award Information",
                "Vendor Information",
                "Contract Information",
                "Requisition Information"
            ]);

            // Every award-specific field lands in exactly one section; the modification-only
            // fields (Obligated to Date, Original Obligated Amount, Total De-obligated to
            // Date) are not shown for the initial award.
            const grouped = groups.flatMap((g) => g.fields);
            expect(grouped).toHaveLength(12);
            expect(new Set(grouped.map((f) => f.dataCy)).size).toBe(12);
            expect(grouped.map((f) => f.dataCy)).not.toContain("obligated-to-date");
            expect(grouped.map((f) => f.dataCy)).not.toContain("original-obligated-amount");
            expect(grouped.map((f) => f.dataCy)).not.toContain("total-de-obligated-to-date");

            const requisition = groups.find((g) => g.title === "Requisition Information");
            expect(requisition.fields.map((f) => f.label)).toEqual(["Requisition #", "Requisition Approval Date"]);
        });

        it("groups a modification record into Modification/Contract/Requisition Information, with no Vendor Information", () => {
            const columns = getAwardModificationSections({ ...awardRecord, is_modification: true });
            expect(columns).toHaveLength(2);

            const groups = columns.flat();
            expect(groups.map((g) => g.title)).toEqual([
                "Modification Information",
                "Contract Information",
                "Requisition Information"
            ]);

            const modificationInformation = groups.find((g) => g.title === "Modification Information");
            expect(modificationInformation.fields.map((f) => f.dataCy)).toEqual([
                "award-date",
                "modification-number",
                "award-amount",
                "obligated-to-date",
                "contract-total"
            ]);

            // Modification # shows once (above), not again in Contract Information.
            const contractInformation = groups.find((g) => g.title === "Contract Information");
            expect(contractInformation.fields.map((f) => f.dataCy)).toEqual([
                "contract-number",
                "purchase-order-number",
                "task-order-number"
            ]);
        });

        it("adds Original Obligated Amount / Total De-obligated to Date only when populated (the de-obligation Pending record)", () => {
            const pendingRecord = {
                ...awardRecord,
                is_modification: true,
                fiscal_year_label: "Pending",
                modification_number: null,
                original_obligated_amount: "500000.00",
                total_de_obligated_to_date: "100000.00"
            };
            const columns = getAwardModificationSections(pendingRecord);
            const modificationInformation = columns.flat().find((g) => g.title === "Modification Information");
            expect(modificationInformation.fields.map((f) => f.dataCy)).toEqual([
                "award-date",
                "modification-number",
                "award-amount",
                "obligated-to-date",
                "contract-total",
                "original-obligated-amount",
                "total-de-obligated-to-date"
            ]);
        });

        it("applies NO_DATA to every missing field", () => {
            const record = {
                is_modification: false,
                award_date: null,
                award_amount: null,
                contract_total: null,
                obligated_to_date: null,
                original_obligated_amount: null,
                total_de_obligated_to_date: null,
                contract_number: null,
                modification_number: null,
                requisition_approval_date: null,
                requisition_number: null,
                vendor_name: null,
                vendor_unique_entity_id: null,
                vendor_type: null,
                purchase_order_number: null,
                task_order_number: null
            };
            const fields = getAwardModificationFields(record);
            expect(fields.every((f) => f.value === NO_DATA)).toBe(true);
        });
    });
});
