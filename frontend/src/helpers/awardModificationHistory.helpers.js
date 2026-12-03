import { formatVendorType } from "../components/Agreements/AwardRequestForm/awardForm.helpers";
import { NO_DATA } from "../constants";
import { formatCurrency } from "./currencyFormat.helpers";
import { formatDateToMonthDayYear } from "./utils";

/**
 * Award & Modification History field formatters.
 *
 * The backend returns raw values (null when a field has no data); these apply the
 * shared NO_DATA ("TBD") fallback at render time, matching the rest of the app.
 */

/**
 * @param {string|null|undefined} value
 * @returns {string} The value, or NO_DATA when empty.
 */
export const displayText = (value) => value ?? NO_DATA;

/**
 * @param {string|null|undefined} value - ISO date string.
 * @returns {string} Formatted date (e.g. "June 26, 2024"), or NO_DATA when empty.
 */
export const displayDate = (value) => (value ? formatDateToMonthDayYear(value) : NO_DATA);

/**
 * @param {string|number|null|undefined} value
 * @returns {string} Formatted currency, or NO_DATA when null/undefined.
 */
export const displayCurrency = (value) => (value == null ? NO_DATA : formatCurrency(value));

/**
 * @param {string|null|undefined} value - VendorType enum name (e.g. "SMALL_BUSINESS").
 * @returns {string} Human-readable vendor type, or NO_DATA when empty.
 */
export const displayVendorType = (value) => (value ? formatVendorType(value) : NO_DATA);

/**
 * Build the ordered label/value field list for one award/modification record. A
 * modification record (`is_modification: true`, including a synthesized "Pending"
 * de-obligation record, OPS-6489 follow-up) uses "Modification"-flavored labels for
 * the date/amount/contract-total fields and adds an "Obligated to Date" field; the
 * initial award keeps the original "Award"-flavored labels.
 *
 * @param {Object} record - A single award-history record from the API.
 * @returns {{label: string, value: string, dataCy: string}[]}
 */
export const getAwardModificationFields = (record) => [
    {
        label: record.is_modification ? "Modification Date" : "Award Date",
        value: displayDate(record.award_date),
        dataCy: "award-date"
    },
    {
        label: record.is_modification ? "Modification Amount" : "Award Amount",
        value: displayCurrency(record.award_amount),
        dataCy: "award-amount"
    },
    {
        label: record.is_modification ? "Contract Total to Date" : "Contract Total",
        value: displayCurrency(record.contract_total),
        dataCy: "contract-total"
    },
    { label: "Obligated to Date", value: displayCurrency(record.obligated_to_date), dataCy: "obligated-to-date" },
    {
        label: "Original Obligated Amount",
        value: displayCurrency(record.original_obligated_amount),
        dataCy: "original-obligated-amount"
    },
    {
        label: "Total De-obligated to Date",
        value: displayCurrency(record.total_de_obligated_to_date),
        dataCy: "total-de-obligated-to-date"
    },
    { label: "Contract #", value: displayText(record.contract_number), dataCy: "contract-number" },
    { label: "Modification #", value: displayText(record.modification_number), dataCy: "modification-number" },
    {
        label: "Requisition Approval Date",
        value: displayDate(record.requisition_approval_date),
        dataCy: "requisition-approval-date"
    },
    { label: "Requisition #", value: displayText(record.requisition_number), dataCy: "requisition-number" },
    { label: "Vendor", value: displayText(record.vendor_name), dataCy: "vendor" },
    {
        label: "Unique Entity ID (SAM.gov ID)",
        value: displayText(record.vendor_unique_entity_id),
        dataCy: "unique-entity-id"
    },
    { label: "Vendor Type", value: displayVendorType(record.vendor_type), dataCy: "vendor-type" },
    { label: "Purchase Order #", value: displayText(record.purchase_order_number), dataCy: "purchase-order-number" },
    { label: "Task Order #", value: displayText(record.task_order_number), dataCy: "task-order-number" }
];

/**
 * @typedef {Object} AwardModificationGroup
 * @property {string} title - Section heading (e.g. "Award Information").
 * @property {string} dataCy - Stable data-cy for the section.
 * @property {{label: string, value: string, dataCy: string}[]} fields - Fields in this section.
 */

/**
 * Group the award/modification fields into the labeled sections shown in the mockup,
 * arranged as two columns. Each column is a list of groups stacked vertically.
 *
 * The initial award (`is_modification: false`):
 *
 *   Column 1: Award Information,   Vendor Information
 *   Column 2: Contract Information, Requisition Information
 *
 * A modification record (`is_modification: true`, per the Figma redesign applied to
 * every modification-type record, OPS-6489 follow-up) has no Vendor Information and
 * uses a "Modification Information" group instead of "Award Information", with its
 * Original Obligated Amount / Total De-obligated to Date fields included only when
 * populated (the de-obligation "Pending" record). Its Contract Information has no
 * "Modification #" -- that already shows once, in Modification Information:
 *
 *   Column 1: Modification Information
 *   Column 2: Contract Information (no Modification #), Requisition Information
 *
 * @param {Object} record - A single award-history record from the API.
 * @returns {AwardModificationGroup[][]} Columns of grouped fields.
 */
export const getAwardModificationSections = (record) => {
    const byDataCy = Object.fromEntries(getAwardModificationFields(record).map((field) => [field.dataCy, field]));
    const group = (title, dataCy, dataCys) => ({
        title,
        dataCy,
        fields: dataCys.map((cy) => byDataCy[cy])
    });

    const requisitionColumn = group("Requisition Information", "requisition-information", [
        "requisition-number",
        "requisition-approval-date"
    ]);

    if (record.is_modification) {
        const modificationFieldDataCys = [
            "award-date",
            "modification-number",
            "award-amount",
            "obligated-to-date",
            "contract-total"
        ];
        if (record.original_obligated_amount != null) {
            modificationFieldDataCys.push("original-obligated-amount");
        }
        if (record.total_de_obligated_to_date != null) {
            modificationFieldDataCys.push("total-de-obligated-to-date");
        }

        return [
            [group("Modification Information", "modification-information", modificationFieldDataCys)],
            [
                // No "Modification #" here -- it already shows once, in Modification
                // Information above.
                group("Contract Information", "contract-information", [
                    "contract-number",
                    "purchase-order-number",
                    "task-order-number"
                ]),
                requisitionColumn
            ]
        ];
    }

    return [
        [
            group("Award Information", "award-information", ["award-date", "award-amount", "contract-total"]),
            group("Vendor Information", "vendor-information", ["vendor", "unique-entity-id", "vendor-type"])
        ],
        [
            group("Contract Information", "contract-information", [
                "contract-number",
                "modification-number",
                "purchase-order-number",
                "task-order-number"
            ]),
            requisitionColumn
        ]
    ];
};
