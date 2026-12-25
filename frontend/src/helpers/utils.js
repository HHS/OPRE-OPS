import { NO_DATA } from "../constants";
import { BLI_STATUS } from "./budgetLines.helpers";

export const getCurrentFiscalYear = (today = new Date()) => {
    const currentMonth = today.getMonth();

    let fiscalYear;
    currentMonth < 9
        ? (fiscalYear = today.getFullYear().toString())
        : (fiscalYear = (today.getFullYear() + 1).toString());

    return fiscalYear;
};

/** `?fy=` value meaning "All fiscal years", for pages whose FY selector offers that option. */
export const ALL_FISCAL_YEARS_PARAM = "all";

/**
 * Parse a fiscal-year URL param (e.g. `?fy=2025`).
 * @param {string | null} value - The raw param value.
 * @returns {number | null} The fiscal year, or null when the value isn't a four-digit year (e.g. "0000").
 */
export const parseFiscalYearParam = (value) => (value && /^[1-9]\d{3}$/.test(value) ? Number(value) : null);

/**
 * Add a `?fy=` param to a link, so the page it opens starts on the fiscal year
 * selected where the link was clicked. Without a specific year (e.g. "All"),
 * the path is returned as is and the destination keeps its default.
 * @param {string} path - The link's path, without a query.
 * @param {number | string | null | undefined} fiscalYear - The selected fiscal year.
 * @returns {string}
 */
export const withFiscalYearParam = (path, fiscalYear) =>
    parseFiscalYearParam(String(fiscalYear ?? "")) ? `${path}?fy=${Number(fiscalYear)}` : path;

/**
 * This function calculate a percent based on a numerator and denominator.
 * @param {number} numerator - The numerator. This parameter is required.
 * @param {number} denominator - The denominator. This parameter is required.
 * @returns {number} The calculated percent.
 */
export const calculatePercent = (numerator, denominator) => {
    if (!numerator || !denominator) return 0;
    if (typeof numerator !== "number" || typeof denominator !== "number") {
        numerator = +numerator;
        denominator = +denominator;
        console.warn("calculatePercent: numerator and denominator must be numbers");
    }

    if (denominator === 0 || numerator === 0) return 0;

    return Math.round((numerator / denominator) * 100);
};

/**
 * This function formats a date into a string in the format MM/DD/YYYY.
 * @param {Date} date - The date to format. This parameter is required.
 * @returns {string} The formatted date string.
 */
export const formatDate = (date) => {
    const options = { timeZone: "UTC" };

    return date.toLocaleDateString("en-US", options);
};

/**
 * Formats a date string into a date string in the format MM/DD/YYYY.
 * @param {string | null} dateNeeded - The date string to format. This parameter is required.
 * @returns {string} The formatted date string or undefined if input is invalid.
 */
export const formatDateNeeded = (dateNeeded, isObe = false) => {
    let formatted_date_needed = NO_DATA;

    if (isObe) {
        return "None";
    }

    if (dateNeeded !== "--" && dateNeeded !== null) {
        let date_needed = new Date(dateNeeded);
        formatted_date_needed = formatDate(date_needed);
    }
    return formatted_date_needed;
};

/**
 * Formats a date string into a date string in the format MMM DD, YYYY ie May 19, 2023.
 * A plain date ("2023-05-19") is shown as written. A timestamp ("2023-05-19T21:05:52") is a UTC
 * moment from the backend, so it's shown on the user's local calendar day; one with no timezone is
 * read as UTC.
 * @param {string} date - The date string to format. This parameter is required.
 * @returns {string|null} The formatted date string or null if date is null/undefined.
 * @example formatDateToMonthDayYear("2023-05-19")
 */
export const formatDateToMonthDayYear = (date) => {
    if (!date) return null;
    const options = { month: "long", day: "numeric", year: "numeric" };
    if (typeof date === "string" && date.includes("T")) {
        const hasTimezone = /(Z|[+-]\d{2}:?\d{2})$/.test(date);
        return new Date(hasTimezone ? date : `${date}Z`).toLocaleString("en-US", options);
    }
    return new Date(date).toLocaleString("en-US", { ...options, timeZone: "UTC" });
};

// List of BLI statuses which are considered Draft, this used to include UNDER_REVIEW which no longer exists
export const draftBudgetLineStatuses = ["DRAFT"];

/**
 * Object containing display text for various codes.
 * @typedef {Object} CodesToDisplayText
 * @property {Object.<string, string>} agreement - Display text for agreement types.
 * @property {Object.<string, string>} agreementType - Display text for agreement types.
 * @property {Object.<string, string>} partnerAgreementTypes - Display text for partner agreement types.
 * @property {Object.<string, string>} agreementReason - Display text for agreement reasons.
 * @property {Object.<string, string>} budgetLineStatus - Display text for budget line types.
 * @property {Object.<string, string>} validation - Display text for validation errors.
 * @property {Object.<string, string>} classNameLabels - Display text for class names.
 * @property {Object.<string, string>} baseClassNameLabels - Display text for base class names.
 * @property {Object.<string, string>} agreementPropertyLabels - Display text for agreement property names.
 * @property {Object.<string, string>} budgetLineItemPropertyLabels - Display text for budget line item property names.
 * @property {Object.<string, string>} contractType - Display text for contract types.
 * @property {Object.<string, string>} serviceRequirementType - Display text for service requirement types.
 * @property {Object.<string, string>} changeToTypes - Display text for change to types.
 * @property {Object.<string, string>} modificationEditType - Display text for contract modification edit types.
 * @property {Object.<string, string>} methodOfTransfer - Display text for change to statuses.
 * @property {Object.<string, string>} project - Display text for project types.
 * @property {Object.<string, string>} projectOfficer - Display text for project types.
 *
 */

/**
 * Object containing display text for various codes.
 * @type {CodesToDisplayText}
 */
export const codesToDisplayText = {
    agreementType: {
        CONTRACT: "Contract",
        GRANT: "Grant",
        DIRECT_OBLIGATION: "Direct Obligation",
        "DIRECT OBLIGATION": "Direct Obligation",
        AA: "Partner - AA",
        IAA: "Partner - IAA",
        MISCELLANEOUS: "Misc"
    },
    partnerAgreementTypes: {
        CONTRACT: "Contract",
        GRANT: "Grant",
        DIRECT_OBLIGATION: "Direct Obligation",
        AA: "Assisted Acquisition (AA)",
        IAA: "Inter-Agency Agreement (IAA)",
        MISCELLANEOUS: "Misc"
    },
    agreementReason: {
        NEW_REQ: "New Requirement",
        RECOMPETE: "Recompete",
        LOGICAL_FOLLOW_ON: "Logical Follow On"
    },
    budgetLineStatus: {
        DRAFT: "Draft",
        PLANNED: "Planned",
        IN_EXECUTION: "Executing",
        OBLIGATED: "Obligated",
        IN_REVIEW: "In Review"
    },
    validation: {
        name: "Name",
        type: "Type",
        description: "Description",
        psc: "Product Service Code",
        naics: "NAICS Code",
        "program-support-code": "Program Support Code",
        "procurement-shop": "Procurement Shop",
        reason: "Reason for Creating the Agreement",
        vendor: "Vendor",
        "project-officer": "Project Officer",
        cor: "COR",
        "team-member": "Team Members",
        "budget-line-items": "Budget Line Items",
        "contract-type": "Contract Type",
        // BLI-level validation keys (normalized from budgetLineSuite test strings)
        amount: "Amount",
        can: "CAN",
        services_component: "Services Component",
        grant_number: "Grant Number",
        date_needed: "Obligate By Date",
        // POP_RANGE_ERROR_KEY (see suite.js) — shown as a single generic line regardless
        // of how many budget lines violate the PoP window.
        date_needed_pop_range: "Obligate By Date Outside Period of Performance"
    },
    classNameLabels: {
        ContractAgreement: "Contract Agreement",
        ContractBudgetLineItem: "Budget Line"
    },
    baseClassNameLabels: {
        ContractAgreement: "Agreement",
        ContractBudgetLineItem: "Budget Line"
    },
    agreementPropertyLabels: {
        agreement_reason: "Reason for Creating the Agreement",
        agreement_type: "Agreement Type",
        description: "Agreement Description",
        vendor: "Vendor",
        name: "Agreement Title",
        notes: "Agreement Notes",
        number: "Number",
        procurement_shop: "Procurement Shop",
        product_service_code: "Product Service Code",
        project_officer: "Project Officer",
        alternate_project_officer: "Alternate Project Officer",
        cor_id: "COR",
        alternate_cor_id: "Alternate COR",
        project: "Project",
        team_members: "Team Members",
        team_members_item: "Team Member",
        contract_number: "Contract Number",
        delivered_status: "Delivered Status",
        contract_type: "Contract Type",
        support_contacts: "Support Contacts",
        support_contacts_item: "Support Contact"
    },
    budgetLineItemPropertyLabels: {
        amount: "Amount",
        can: "CAN",
        comments: "Notes",
        date_needed: "Obligate Date",
        line_description: "Description",
        proc_shop_fee_percentage: "Shop Fee",
        status: "Status",
        services_component: "Services Component",
        grant_number: "Grant Number"
    },
    contractType: {
        FIRM_FIXED_PRICE: "Firm Fixed Price (FFP)",
        TIME_AND_MATERIALS: "Time & Materials (T&M)",
        COST_PLUS_FIXED_FEE: "Cost Plus Fixed Fee (CPFF)",
        COST_PLUS_AWARD_FEE: "Cost Plus Award Fee (CPAF)",
        HYBRID: "Hybrid"
    },
    serviceRequirementType: {
        SEVERABLE: "Severable",
        NON_SEVERABLE: "Non-Severable"
    },
    changeToTypes: {
        amount: "Amount",
        can_id: "CAN",
        date_needed: "Obligate By Date",
        status: "Status",
        delete: "Deleted",
        services_component_create: "Add Services Component",
        period_start: "PoP-Start",
        period_end: "PoP-End",
        project_officer_id: "COR",
        requested_de_obligation_amount: "Amount"
    },
    modificationEditType: {
        MODIFIED_LOE: "Modified Level of Effort",
        AGREEMENT_POP: "Agreement PoP",
        ADMIN_CHANGE: "Admin Change",
        DE_OBLIGATION: "De-obligation"
    },
    methodOfTransfer: {
        DIRECT: "Direct",
        COST_SHARE: "Cost Share",
        IAA: "IAA",
        IDDA: "IDDA",
        OTHER: "Other"
    },
    project: {
        ADMINISTRATIVE: "Administrative",
        RESEARCH: "Research",
        TECHNICAL_ASSISTANCE: "Technical Assistance"
    },
    projectOfficer: {
        AA: "COR",
        CONTRACT: "COR",
        GRANT: "FPO",
        DIRECT_OBLIGATION: "Project Officer",
        IAA: "COR",
        MISCELLANEOUS: "Project Officer"
    },
    // Label for the alternate-project-officer slot. For GRANT this column is relabeled
    // "Project Specialist" (not "Alternate Federal Project Officer") per the design. Other
    // types keep their existing "Alternate ${...}" wording, enumerated here explicitly so the
    // straight-lookup convertCodeForDisplay doesn't need string interpolation.
    alternateProjectOfficer: {
        AA: "Alternate COR",
        CONTRACT: "Alternate COR",
        GRANT: "Project Specialist",
        DIRECT_OBLIGATION: "Alternate Project Officer",
        IAA: "Alternate COR",
        MISCELLANEOUS: "Alternate Project Officer"
    },
    agreement: {
        "AgreementType.CONTRACT": "Contract",
        "AgreementType.GRANT": "Grant",
        "AgreementType.DIRECT_OBLIGATION": "Direct Obligation",
        "AgreementType.IAA": "IAA",
        "AgreementType.MISCELLANEOUS": "Misc"
    }
};

/**
 * A list of codes that are used in both the front end and back end to sort tabular data.
 */
export const tableSortCodes = {
    budgetLineCodes: {
        BL_ID_NUMBER: "ID_NUMBER",
        AGREEMENT_NAME: "AGREEMENT_NAME",
        AGREEMENT_TYPE: "AGREEMENT_TYPE",
        SERVICES_COMPONENT: "SERVICE_COMPONENT",
        CLIN: "CLIN",
        OBLIGATE_BY: "OBLIGATE_BY",
        CAN_NUMBER: "CAN_NUMBER",
        PORTFOLIO: "PORTFOLIO",
        TOTAL: "TOTAL",
        STATUS: "STATUS",
        AMOUNT: "AMOUNT",
        FEES: "FEES",
        PERCENT_OF_CAN: "PERCENT_OF_CAN",
        PERCENT_OF_BUDGET: "PERCENT_OF_BUDGET"
    },
    agreementCodes: {
        AGREEMENT: "AGREEMENT",
        TYPE: "TYPE",
        START: "START",
        END: "END",
        TOTAL: "AGREEMENT_TOTAL",
        FY_OBLIGATED: "FY_OBLIGATED"
    },
    canFundingReceivedCodes: {
        FUNDING_ID: "FUNDING_ID",
        FISCAL_YEAR: "FISCAL_YEAR",
        FUNDING_RECEIVED: "FUNDING_RECEIVED",
        BUDGET_PERCENT: "BUDGET_PERCENT"
    },
    canCodes: {
        CAN_NAME: "CAN_NAME",
        PORTFOLIO: "PORTFOLIO",
        ACTIVE_PERIOD: "ACTIVE_PERIOD",
        OBLIGATE_BY: "OBLIGATE_BY",
        FY_BUDGET: "FY_BUDGET",
        FUNDING_RECEIVED: "FUNDING_RECEIVED",
        AVAILABLE_BUDGET: "AVAILABLE_BUDGET"
    },
    portfolioCodes: {
        PORTFOLIO_NAME: "PORTFOLIO_NAME",
        DIVISION: "DIVISION",
        FY_BUDGET: "FY_BUDGET",
        FY_SPENDING: "FY_SPENDING",
        FY_AVAILABLE: "FY_AVAILABLE",
        STATIC_ORDER: "STATIC_ORDER"
    }
};

/**
 * Converts a code value into a display text value based on a predefined mapping.
 * @param {("agreementType" | "partnerAgreementTypes" | "agreementReason" | "budgetLineStatus" | "validation" | "classNameLabels" | "baseClassNameLabels"| "agreementPropertyLabels" | "budgetLineItemPropertyLabels" | "changeToTypes" | "methodOfTransfer" | 'project' | 'projectOfficer' | "contractType" | "serviceRequirementType")} listName - The name of the list to retrieve the mapping from the codesToDisplayText object. This parameter is required.
 * @param {string} code - The code value to convert. This parameter is required.
 * @returns {string} The display text value for the code, or the original code value if no mapping is found.
 * @throws {Error} If either the listName or code parameter is not provided.
 * @example convertCodeForDisplay("agreementReason", reason)
 * @example convertCodeForDisplay("budgetLineStatus", budgetLineStatus)
 * @example convertCodeForDisplay("validation", "name")
 */
export const convertCodeForDisplay = (listName, code) => {
    if (!codesToDisplayText[listName]) {
        throw new Error("Invalid list name");
    }

    // Retrieve the mapping for the list name
    const codeMap = codesToDisplayText[listName];

    // Return the display text for the code, or the original code value if no mapping is found
    return codeMap[code] ? codeMap[code] : code;
};

/**
 * Converts a date to a relative time string (e.g., "2 hours ago", "about a minute ago")
 * @param {(Date|string)} dateParam - The date to convert. Can be a Date object or an ISO string
 * @returns {string|null} A human-readable string representing relative time,
 *                        formatted date string for dates older than 24 hours,
 *                        or null if no date provided
 * @example
 * timeAgo("2023-05-20T15:00:00") // returns "about a minute ago"
 * timeAgo(new Date()) // returns "now"
 */
export const timeAgo = (dateParam) => {
    if (!dateParam) {
        return null;
    }
    // if there's no timezone info, assume it UTC and missing the "Z"
    if (typeof dateParam === "string" || dateParam instanceof String) {
        if (!dateParam.endsWith("Z") && !dateParam.includes("+")) {
            dateParam = dateParam + "Z";
        }
    }

    const date = typeof dateParam === "object" ? dateParam : new Date(dateParam);
    const today = new Date();
    const seconds = Math.round((today.getTime() - date.getTime()) / 1000);
    const minutes = Math.round(seconds / 60);
    const hours = Math.round(minutes / 60);

    if (seconds < 5) {
        return "now";
    } else if (seconds < 60) {
        return `${seconds} seconds ago`;
    } else if (seconds < 90) {
        return "about a minute ago";
    } else if (minutes < 60) {
        return `${minutes} minutes ago`;
    } else if (hours === 1) {
        return `${hours} hour ago`;
    } else if (hours < 24) {
        return `${hours} hours ago`;
    }

    return new Date(date).toLocaleString("en-US", {
        dateStyle: "long"
    });
};

/**
 * Find the fiscal year for a date, which is the same as it's year unless it's after
 * September 30th then it rolls over into the next FY.
 * @param {string} date - a date as string such as "2023-02-15" or a Date
 * @returns {number|string} the fiscal year
 */
export const fiscalYearFromDate = (date) => {
    if (date === "--" || date === null) return NO_DATA;
    if (!date) return NO_DATA;
    let dt = new Date(date);
    const month = dt.getUTCMonth();
    const year = dt.getUTCFullYear();
    return month > 8 ? year + 1 : year;
};

/**
 * This function takes an amount and fee and returns the total fee amount.
 * @param {number} amount - The amount to calculate the fee for.
 * @param {number} fee - The fee to calculate the fee for.
 * @returns {number} The total fee amount.
 * @example totalBudgetLineFeeAmount(100, 0.1)
 */
export const totalBudgetLineFeeAmount = (amount, fee) => {
    if (amount === 0) return 0;

    return Number((amount * fee).toFixed(2));
};

export const renderField = (className, fieldName, value) => {
    if (value == null) return value;
    switch (className) {
        // so far, this doesn't depend on className and the same field names are the same types for every class
        default:
            switch (fieldName) {
                case "date_needed":
                    return formatDateNeeded(value);
                case "amount":
                    return new Intl.NumberFormat("en-US", {
                        style: "currency",
                        currency: "USD",
                        minimumFractionDigits: 2,
                        maximumFractionDigits: 2
                    }).format(value);
                case "agreement_reason":
                    return convertCodeForDisplay("agreementReason", value);
                case "agreement_type":
                    return convertCodeForDisplay("agreementType", value);
                case "status":
                    return convertCodeForDisplay("budgetLineStatus", value);
                default:
                    return value;
            }
    }
};
/**
 * @param {string} status - The status to convert to a class name.
 * @param {string} styleType - The style type to apply. This parameter is optional.
 * @returns {string} The class name for the status.
 */
export const statusToClassName = (status, styleType = "text") => {
    // status color as foreground text
    if (styleType === "text") {
        switch (status) {
            case BLI_STATUS.DRAFT:
                return "text-brand-data-viz-bl-by-status-1";
            case BLI_STATUS.PLANNED:
                return "text-brand-data-viz-bl-by-status-2";
            case BLI_STATUS.EXECUTING:
                return "text-brand-data-viz-bl-by-status-3";
            case BLI_STATUS.OBLIGATED:
                return "text-brand-data-viz-bl-by-status-4";
            default:
                return "";
        }
    } else {
        // tag style with status color as the background and contrasting text
        switch (status) {
            case BLI_STATUS.DRAFT:
                return "bg-brand-brand-data-viz-bl-by-status-1";
            case BLI_STATUS.PLANNED:
                return "brand-data-viz-bl-by-status-2 text-white";
            case BLI_STATUS.EXECUTING:
                return "brand-data-viz-bl-by-status-3";
            case BLI_STATUS.OBLIGATED:
                return "brand-data-viz-bl-by-status-4 text-white";
            default:
                return "";
        }
    }
};

export const formatDateForApi = (date) => {
    if (!date) return null;

    const parts = date.split("/");
    if (parts.length !== 3) return null;

    const [month, day, year] = parts;
    if (!month || !day || !year) return null;

    return `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
};

export const formatDateForScreen = (date) => {
    if (date) {
        const [year, month, day] = date.split("-");
        return `${month}/${day}/${year}`;
    }
    return null;
};

export const getLocalISODate = (date = new Date()) => {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, "0");
    const day = String(date.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
};

/**
 * This function takes a string and returns a slug case version of the string.
 * @param {string} str - The string to convert to slug case.
 * @returns {string} The slug case version of the string.
 */
export function toSlugCase(str) {
    if (!str) return "";
    if (typeof str !== "string") {
        console.warn("toSlugCase: str must be a string");
        return "";
    }
    return str.toLowerCase().replace(/\s/g, "-");
}

/**
 * This function takes a slug and returns a title case version of the string.
 * @param {string} slug - The slug to convert to title case.
 * @returns {string} The title case version of the slug.

 */
export function toTitleCaseFromSlug(slug) {
    if (!slug) return "";
    if (typeof slug !== "string") {
        console.warn("toSlugCase: str must be a string");
        return "";
    }
    return slug
        .split("-")
        .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
        .join(" ");
}

/**
 * This function takes a slug and returns a lower case version of the string.
 * @param {string} slug - The slug to convert to lower case.
 * @returns {string} The lower case version of the slug.
 */
export function toLowerCaseFromSlug(slug) {
    if (!slug) return "";
    if (typeof slug !== "string") {
        console.warn("toSlugCase: str must be a string");
        return "";
    }
    return slug
        .split("-")
        .map((word) => word.charAt(0).toLowerCase() + word.slice(1))
        .join(" ");
}

/**
 * This function takes a string and returns a title case version of the string.
 * @param {string} string - The string to convert to title case.
 * @returns {string} The title case version of the string.
 */
export function fromUpperCaseToTitleCase(string) {
    if (!string) return "";
    if (typeof string !== "string") {
        console.warn("fromUpperCaseToTitleCase: string must be a string");
        return "";
    }
    return string
        .split(/[-_\s]/) // Split by hyphens, underscores, and spaces
        .filter(Boolean)
        .map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
        .join(" ");
}

/**
 *
 * @returns {string} Return the current timestamp in the format of YYYY-MM-DD_HH_MM_SS
 */
export function getCurrentLocalTimestamp() {
    /** @param {number} num */
    const padZero = (num) => String(num).padStart(2, "0");
    const now = new Date();
    const year = now.getFullYear();
    const month = padZero(now.getMonth() + 1);
    const day = padZero(now.getDate());
    const hours = padZero(now.getHours());
    const minutes = padZero(now.getMinutes());
    const seconds = padZero(now.getSeconds());
    const currentTimeStamp = `${year}-${month}-${day}-${hours}_${minutes}_${seconds}`;
    return currentTimeStamp;
}

/** * Converts a number to a currency string in USD format.
 * @param {number|null|undefined} value - The value to convert. If null, undefined, or an empty string, returns "$0".
 * @returns {string} The formatted currency string.
 * @example convertToCurrency(1234.56) // returns "$1,234.56"
 */

export function convertToCurrency(value) {
    if (value === null || value === undefined || value === 0) return "$0";

    return value.toLocaleString("en-US", {
        style: "currency",
        currency: "USD"
    });
}

// ---------------------------------------------------------------------------
// Data-visualization percentage helpers
// ---------------------------------------------------------------------------

/**
 * Computes a display-friendly percent string for a single item.
 *
 * - Returns 0 when value or total is zero.
 * - Returns "<1" when a non-zero value rounds down to 0% (i.e. the item is
 *   present but too small to show as 1%).
 * - Otherwise returns the rounded integer percent.
 *
 * @param {number} value - The slice value.
 * @param {number} total - The sum across all slices.
 * @returns {number|string} Rounded integer percent, "<1", or 0.
 */
export const computeDisplayPercent = (value, total) => {
    const numericValue = Number(value);
    const numericTotal = Number(total);

    if (!Number.isFinite(numericValue) || !Number.isFinite(numericTotal)) return 0;
    if (numericTotal === 0 || numericValue === 0) return 0;

    const exact = (numericValue / numericTotal) * 100;
    const rounded = Math.round(exact);
    return rounded === 0 ? "<1" : rounded;
};

/**
 * Computes cross-item-normalised display percents for an array of data items.
 *
 * Rules applied across the full set:
 * 1. Any non-zero item that rounds down to 0% is shown as "<1".
 * 2. If a dominant item would round to 100% while at least one other non-zero
 *    item exists, the dominant item is capped at 99 instead of 100.
 *    Per the Figma design spec, plain "99%" is shown — never ">99%".
 * 3. When all non-zero items can be displayed as whole numbers, use a
 *    largest-remainder pass so the displayed integer labels add up to 100.
 *
 * The returned array mirrors the input with a `percent` field added/replaced.
 * Original `value` fields are never modified.
 *
 * **Edge case — mixed display types**: When any item produces a string percent
 * (i.e. `"<1"` or a capped `99`), the largest-remainder integer-sum pass is
 * skipped for the entire set. In practice this means that when a tiny-slice
 * item is present, the remaining numeric labels may sum to 99 rather than 100.
 * This is an intentional tradeoff: fixing the misleading `0%` label is more
 * important than perfect summing in those rare edge cases.
 *
 * @param {Array<{value: number}>} items - Data items. Must all have a numeric `value`.
 * @returns {Array} Items with `percent` set to a number or the string "<1".
 */
export const computeDisplayPercents = (items) => {
    if (!items || items.length === 0) return items;

    const toFiniteNumber = (v) => {
        const n = Number(v ?? 0);
        return Number.isFinite(n) ? n : 0;
    };

    const total = items.reduce((sum, item) => sum + toFiniteNumber(item.value), 0);

    if (total === 0) {
        return items.map((item) => ({ ...item, percent: 0 }));
    }

    const nonZeroCount = items.filter((item) => toFiniteNumber(item.value) > 0).length;

    const annotated = items.map((item, index) => {
        const value = toFiniteNumber(item.value);
        const exact = total > 0 ? (value / total) * 100 : 0;

        return {
            item,
            index,
            value,
            exact,
            isZero: value === 0,
            isTiny: value > 0 && Math.round(exact) === 0,
            isDominantCap: Math.round(exact) === 100 && nonZeroCount > 1
        };
    });

    const hasStringDisplayPercent = annotated.some((entry) => entry.isTiny || entry.isDominantCap);

    if (hasStringDisplayPercent) {
        return annotated.map(({ item, value, exact }) => {
            const base = computeDisplayPercent(value, total);

            // Cap dominant item at 99 (not 100) when other non-zero items still exist.
            // Figma spec: show "99%" — never ">99%" — to avoid contradictory labels.
            if (Math.round(exact) === 100 && nonZeroCount > 1) {
                return { ...item, percent: 99 };
            }

            return { ...item, percent: base };
        });
    }

    const floored = annotated.map((entry) => ({
        ...entry,
        whole: Math.floor(entry.exact),
        remainder: entry.exact - Math.floor(entry.exact)
    }));

    let remaining = 100 - floored.reduce((sum, entry) => sum + entry.whole, 0);

    const extraPointIndexes = new Set(
        floored
            .filter((entry) => !entry.isZero)
            .sort((a, b) => {
                if (b.remainder !== a.remainder) return b.remainder - a.remainder;
                if (b.value !== a.value) return b.value - a.value;
                return a.index - b.index;
            })
            .slice(0, remaining)
            .map((entry) => entry.index)
    );

    return floored.map(({ item, index, whole }) => ({
        ...item,
        percent: whole + (remaining > 0 && extraPointIndexes.has(index) ? 1 : 0)
    }));
};

/**
 * Ensures every non-zero slice is at least 1% of the total so it remains
 * visible in a donut/arc chart, while preserving the original total used to
 * compute arc proportions by reducing the added amount from larger slices.
 *
 * Only affects chart rendering — legend values and percents should always
 * reflect the real amounts (pass legend data separately).
 *
 * @param {Array<{value: number}>} items - Data items with numeric `value`.
 * @param {number} total - Sum of all real values.
 * @returns {Array} Items with chart-safe `value` fields applied.
 */
export const applyMinimumArcValue = (items, total) => {
    if (!items || items.length === 0 || total === 0) return items;

    const minValue = total * 0.01;

    // Check if any slice needs flooring before allocating
    const needsAdjustment = items.some((item) => item.value > 0 && item.value < minValue);
    if (!needsAdjustment) return items;

    // Floor any non-zero slice that is below the minimum
    const adjustedItems = items.map((item) => ({
        ...item,
        value: item.value > 0 && item.value < minValue ? minValue : item.value
    }));

    // How much was added in total by flooring
    const addedValue = adjustedItems.reduce((sum, item, index) => sum + (item.value - items[index].value), 0);

    if (addedValue <= 0) return items;

    // Subtract the added amount proportionally from slices that are above the minimum
    const reducibleTotal = adjustedItems.reduce(
        (sum, item) => (item.value > minValue ? sum + (item.value - minValue) : sum),
        0
    );

    // If we cannot redistribute without pushing other slices below minimum, return as-is
    if (reducibleTotal < addedValue) return adjustedItems;

    let remaining = addedValue;

    return adjustedItems.map((item) => {
        if (item.value <= minValue || remaining <= 0) return item;
        const reducible = item.value - minValue;
        const reduction = Math.min(reducible, (reducible / reducibleTotal) * addedValue, remaining);
        remaining -= reduction;
        return { ...item, value: item.value - reduction };
    });
};

/**
 * Escapes HTML special characters so user-entered text renders literally in HTML sinks.
 * @param {string|null|undefined} value - The text to escape.
 * @returns {string} The escaped text.
 * @example escapeHtml("<b>Hi</b>") // returns "&lt;b&gt;Hi&lt;/b&gt;"
 */
export const escapeHtml = (value) =>
    String(value ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");

/**
 * Pulls the first human-readable message out of an RTK Query error's Marshmallow-shaped
 * `{errors: {field: [message, ...]}}` body (e.g. a blocked SC delete, or a budget line that
 * changed after a contract modification was sent).
 * @param {{data?: {errors?: Record<string, string[]>}}} [error] - The caught RTK Query error.
 * @returns {string|undefined} The first string message found, or undefined if there isn't one.
 */
export const extractBackendErrorMessage = (error) =>
    Object.values(error?.data?.errors ?? {})
        .flat()
        .find((message) => typeof message === "string");
