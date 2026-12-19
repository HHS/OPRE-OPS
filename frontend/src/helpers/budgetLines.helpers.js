import { NO_DATA } from "../constants";
import { getTypesCounts } from "../pages/cans/detail/Can.helpers";
import { convertCodeForDisplay, formatDateNeeded, formatDateToMonthDayYear } from "./utils";
import { setAlert } from "../components/UI/Alert/alertSlice.js";
import { getAgreementDisplayName } from "./agreement.helpers";
/** @typedef {import("../types/BudgetLineTypes").BudgetLine} BudgetLine */

/**
 * Enum representing the possible statuses of a budget line item.
 * @readonly
 * @enum {string}
 * @property {string} DRAFT - Initial status for newly created budget lines.
 * @property {string} PLANNED - Status for budget lines that have been planned but not yet executed.
 * @property {string} EXECUTING - Status for budget lines currently in execution phase.
 * @property {string} OBLIGATED - Status for budget lines that have been fully obligated.
 * @property {string} IN_REVIEW - Pseudo-status for budget lines with a pending change request.
 */
export const BLI_STATUS = {
    DRAFT: "DRAFT",
    PLANNED: "PLANNED",
    EXECUTING: "IN_EXECUTION",
    OBLIGATED: "OBLIGATED",
    IN_REVIEW: "IN_REVIEW"
};

/**
 * Validates if the given budget line is an object.
 * @param {BudgetLine} budgetLine - The budget line to validate.
 * @throws {Error} Will throw an error if the budget line is not an object.
 */
const handleBLIProp = (budgetLine) => {
    if (typeof budgetLine !== "object") {
        throw new Error(`BudgetLine must be an object, but got ${typeof budgetLine}`);
    }
};

/**
 * Validates if the given budget lines parameter is an array.
 * @param {BudgetLine[]} budgetLines - The budget lines array to validate.
 * @throws {Error} Will throw an error if the budget lines parameter is not an array.
 */
const handleBLIArrayProp = (budgetLines) => {
    if (!Array.isArray(budgetLines)) {
        throw new Error(`BudgetLines must be an array, but got ${typeof budgetLines}`);
    }
};

/**
 * Returns the created date of a budget line in a formatted string.
 * If the budget line does not have a created_on property, returns today's date in a formatted string.
 *
 * @param {BudgetLine} budgetLine - The budget line object to get the created date from.
 * @returns {string} The formatted created date of the budget line.
 */
export const getBudgetLineCreatedDate = (budgetLine) => {
    handleBLIProp(budgetLine);
    const today = new Date();
    const formattedToday = formatDateToMonthDayYear(today);

    return budgetLine?.created_on ? formatDateToMonthDayYear(budgetLine.created_on) : formattedToday;
};

/**
 * The de-obligation already saved on a budget line in its current modification, and so already
 * taken off `amount` (OPS-6672). The editor stages a new amount in `requested_de_obligation_amount`
 * and keeps the saved one in `_savedDeObligationAmount`; an unstaged line's two are the same.
 * @param {BudgetLine} budgetLine
 * @returns {number}
 */
const getSavedDeObligationAmount = (budgetLine) =>
    Number(budgetLine?._savedDeObligationAmount ?? budgetLine?.requested_de_obligation_amount ?? 0);

/**
 * A budget line's amount before its current modification's de-obligation: the most that
 * modification's de-obligation can be.
 * @param {BudgetLine} budgetLine
 * @returns {number}
 */
export const getAmountBeforeDeObligation = (budgetLine) =>
    Number(budgetLine?.amount ?? 0) + getSavedDeObligationAmount(budgetLine);

/**
 * A budget line's amount after its de-obligation, including one staged in the editor but not yet
 * saved. Saved de-obligations are already taken off `amount` (OPS-6672), so for a line with nothing
 * staged this is just `amount`.
 * @param {BudgetLine} budgetLine
 * @returns {number}
 */
export const getNetAmount = (budgetLine) =>
    getAmountBeforeDeObligation(budgetLine) - Number(budgetLine?.requested_de_obligation_amount ?? 0);

/**
 * Everything de-obligated from a budget line to date, including a staged (unsaved) change.
 * @param {BudgetLine} budgetLine
 * @returns {number}
 */
export const getTotalDeObligated = (budgetLine) =>
    Number(budgetLine?.total_de_obligated_to_date ?? 0) -
    getSavedDeObligationAmount(budgetLine) +
    Number(budgetLine?.requested_de_obligation_amount ?? 0);

/**
 * A budget line's original obligated amount, before any de-obligation. Fees are charged on this
 * amount: a de-obligation doesn't change the fee (OPS-6489). A staged de-obligation doesn't change
 * it either, since the editor never changes `amount` for one.
 * @param {BudgetLine} budgetLine
 * @returns {number}
 */
export const getOriginalObligatedAmount = (budgetLine) =>
    Number(budgetLine?.amount ?? 0) + Number(budgetLine?.total_de_obligated_to_date ?? 0);

/**
 * Returns the total amount of a budget line.
 * @param {BudgetLine[]} budgetLines - The budget line to get the total amount from.
 * @returns {number} The total amount of the budget line.
 */
export const budgetLinesTotal = (budgetLines) => {
    handleBLIArrayProp(budgetLines);
    // Number(amount) first: some API responses dump amount as a decimal STRING (e.g.
    // ContractModificationBudgetLineSummarySchema), and `n + amount` would silently concatenate
    // those instead of adding them.
    return budgetLines.reduce((n, { amount }) => n + (Number(amount) || 0), 0);
};

/**
 * Returns an array of budget lines filtered by status.
 * @param {BudgetLine[]} budgetLines - The budget lines to filter.
 * @param {string[]} status - The status to filter by.
 * @returns {BudgetLine[]} An array of budget lines filtered by status.
 */
export const getBudgetByStatus = (budgetLines, status) => {
    handleBLIArrayProp(budgetLines);
    return budgetLines?.filter((bli) => status.includes(bli.status));
};

/**
 * Returns an array of budget lines that are OBE or not in draft status.
 * @param {BudgetLine[]} budgetLines - The budget lines to filter.
 * @returns {BudgetLine[]} An array of budget lines that are OBE or not in draft status.
 */
export const getNonDRAFTBudgetLines = (budgetLines) => {
    handleBLIArrayProp(budgetLines);
    return budgetLines?.filter((bli) => bli.is_obe || bli.status !== BLI_STATUS.DRAFT);
};

/**
 * Returns a boolean indicating if any of the budget lines are in review.
 * @param {BudgetLine[]} budgetLines - The budget lines to check.
 * @returns {boolean} Whether any of the budget lines are in review.
 */
export const hasBlIsInReview = (budgetLines) => {
    handleBLIArrayProp(budgetLines);
    return budgetLines?.some((bli) => bli.in_review);
};

/**
 * Returns a boolean indicating if any of the budget lines are obligated.
 * @param {BudgetLine[]} budgetLines - The budget lines to check.
 * @param {BLI_STATUS} status - The status to check.
 * @returns {boolean} Whether any of the budget lines are obligated.
 */
export const hasAnyBliInSelectedStatus = (budgetLines, status) => {
    if (!budgetLines?.length) {
        return false;
    }

    return budgetLines?.some((bli) => bli.status === status);
};

/**
 * Returns an array of budget lines grouped by services component.
 * @param {BudgetLine[]} budgetLines - The budget lines to group.
 * @param {import("../types/ServicesComponents").ServicesComponents[]} [servicesComponents] - The services components to group by.
 * @returns {Array<{serviceComponentGroupingLabel: string, servicesComponentNumber: number, budgetLines: BudgetLine[]}>} An array of grouped budget line objects.
 */
export const groupByServicesComponent = (budgetLines, servicesComponents = []) => {
    try {
        handleBLIArrayProp(budgetLines);

        const groupedBudgetLinesBySc = budgetLines.reduce((acc, budgetLine) => {
            // Try to get services_component_number from the BLI, or look it up by ID
            let servicesComponentNumber = budgetLine.services_component_number;
            let sc = null;
            if (servicesComponentNumber == null && budgetLine.services_component_id) {
                // Use loose equality to handle both numeric and string IDs from form submissions
                sc = servicesComponents.find((sc) => sc.id == budgetLine.services_component_id);
                servicesComponentNumber = sc?.number ?? 0;
            } else {
                servicesComponentNumber = servicesComponentNumber ?? 0;
            }

            // Reconstruct label from service component data if missing, including sub_component
            let serviceComponentGroupingLabel = budgetLine.serviceComponentGroupingLabel;
            if (!serviceComponentGroupingLabel) {
                // If we haven't looked up the SC yet, do it now
                if (!sc && budgetLine.services_component_id) {
                    sc = servicesComponents.find((sc) => sc.id == budgetLine.services_component_id);
                }
                // Create label matching the pattern used elsewhere: number or "number-sub_component"
                serviceComponentGroupingLabel = sc?.sub_component
                    ? `${servicesComponentNumber}-${sc.sub_component}`
                    : String(servicesComponentNumber);
            }

            const index = acc.findIndex((item) => item.serviceComponentGroupingLabel === serviceComponentGroupingLabel);

            if (index === -1) {
                acc.push({ serviceComponentGroupingLabel, servicesComponentNumber, budgetLines: [budgetLine] });
            } else {
                acc[index].budgetLines.push(budgetLine);
            }
            return acc;
        }, []);

        if (servicesComponents.length > 0) {
            servicesComponents.forEach((sc) => {
                const serviceComponentGroupingLabel = sc?.sub_component
                    ? `${sc.number}-${sc?.sub_component}`
                    : `${sc.number}`;
                // if serviceComponentGroupingLabel not in groupedBudgetLinesBySc, add it with empty budgetLines array
                if (
                    !groupedBudgetLinesBySc.some(
                        (item) => item.serviceComponentGroupingLabel === serviceComponentGroupingLabel
                    )
                ) {
                    groupedBudgetLinesBySc.push({
                        serviceComponentGroupingLabel,
                        servicesComponentNumber: sc.number,
                        budgetLines: []
                    });
                }
            });
        }

        groupedBudgetLinesBySc.sort((a, b) => {
            if (a.serviceComponentGroupingLabel === "0") return 1;
            if (b.serviceComponentGroupingLabel === "0") return -1;
            // Use localeCompare with numeric option for natural sorting
            return a.serviceComponentGroupingLabel.localeCompare(b.serviceComponentGroupingLabel, undefined, {
                numeric: true,
                sensitivity: "base"
            });
        });
        return groupedBudgetLinesBySc;
    } catch (error) {
        console.error("Error in groupByServicesComponent:", error);
        return [];
    }
};

/**
 * Returns an array of budget lines grouped by grant number.
 * Grant analog of {@link groupByServicesComponent}. Grant numbers have no
 * sub-component, so the grouping key is simply the grant number `number`
 * (as a string). Budget lines with no grant number fall into group "0"
 * ("BLs not associated with a Grant Number").
 * @param {BudgetLine[]} budgetLines - The budget lines to group.
 * @param {import("../types/GrantNumbers").GrantNumber[]} [grantNumbers] - The grant numbers to group by / resolve ids against.
 * @returns {Array<{grantNumberNumber: number, budgetLines: BudgetLine[]}>} An array of grouped budget line objects.
 */
export const groupByGrantNumber = (budgetLines, grantNumbers = []) => {
    try {
        handleBLIArrayProp(budgetLines);

        const groupedBudgetLinesByGn = budgetLines.reduce((acc, budgetLine) => {
            // Prefer the editor-state key; otherwise resolve from grant_number_id.
            let grantNumberNumber = budgetLine.grant_number_number;
            if (grantNumberNumber == null && budgetLine.grant_number_id) {
                // Loose equality to handle both numeric and string ids from form submissions.
                const gn = grantNumbers.find((gn) => gn.id == budgetLine.grant_number_id);
                grantNumberNumber = gn?.number ?? 0;
            } else {
                grantNumberNumber = grantNumberNumber ?? 0;
            }

            const groupingLabel = String(grantNumberNumber);
            const index = acc.findIndex((item) => String(item.grantNumberNumber) === groupingLabel);

            if (index === -1) {
                acc.push({ grantNumberNumber, budgetLines: [budgetLine] });
            } else {
                acc[index].budgetLines.push(budgetLine);
            }
            return acc;
        }, []);

        if (grantNumbers.length > 0) {
            grantNumbers.forEach((gn) => {
                // Ensure grant numbers with no budget lines still render as an empty accordion.
                if (!groupedBudgetLinesByGn.some((item) => String(item.grantNumberNumber) === String(gn.number))) {
                    groupedBudgetLinesByGn.push({ grantNumberNumber: gn.number, budgetLines: [] });
                }
            });
        }

        groupedBudgetLinesByGn.sort((a, b) => {
            // Keep the "unassociated" bucket (0) last.
            if (String(a.grantNumberNumber) === "0") return 1;
            if (String(b.grantNumberNumber) === "0") return -1;
            return String(a.grantNumberNumber).localeCompare(String(b.grantNumberNumber), undefined, {
                numeric: true,
                sensitivity: "base"
            });
        });
        return groupedBudgetLinesByGn;
    } catch (error) {
        console.error("Error in groupByGrantNumber:", error);
        return [];
    }
};

const findGrantNumberByNumber = (grantNumbers, number) => {
    if (!grantNumbers) return undefined;
    // Coerce both sides to string: grouping keys (grant_number_number) can arrive as
    // strings from editor/form state while GrantNumber.number is numeric, so a strict
    // === comparison would fail to resolve and metadata would silently render blank.
    return grantNumbers.find((gn) => String(gn.number) === String(number));
};

export const findGrantPeriodStart = (grantNumbers, number) => {
    return findGrantNumberByNumber(grantNumbers, number)?.period_start;
};

export const findGrantPeriodEnd = (grantNumbers, number) => {
    return findGrantNumberByNumber(grantNumbers, number)?.period_end;
};

export const findGrantDescription = (grantNumbers, number) => {
    return findGrantNumberByNumber(grantNumbers, number)?.description;
};

// Award-time grant-number fields. These are not captured until the grant is awarded, and the
// backend does not yet serialize them on a grant number, so today they resolve to undefined and
// the display falls back to "TBD". Binding here (rather than hardcoding "TBD") means the values
// render automatically once the API starts returning them — same pattern as the find helpers above.
export const findGrantee = (grantNumbers, number) => {
    return findGrantNumberByNumber(grantNumbers, number)?.grantee_name;
};

export const findGrantOrganizationType = (grantNumbers, number) => {
    return findGrantNumberByNumber(grantNumbers, number)?.organization_type;
};

export const findGrantState = (grantNumbers, number) => {
    return findGrantNumberByNumber(grantNumbers, number)?.state;
};

/**
 * Returns whether the given budget line is permanent.
 * @param {BudgetLine} budgetLine - The budget line to check.
 * @returns {boolean} Whether the budget line is permanent.
 */
export const isBLIPermanent = (budgetLine) => {
    handleBLIProp(budgetLine);

    return budgetLine?.created_on ? true : false;
};

/**
 * Returns the display can label of a budget line.
 * @param {BudgetLine} budgetLine - The budget line to get the can label from.
 * @returns {string} The can label of the budget line.
 * canDisplayName is for temporary BLIs, can.number is for permanent BLIs
 */

export const canLabel = (budgetLine) =>
    isBLIPermanent(budgetLine) && budgetLine?.can?.display_name
        ? budgetLine?.can?.display_name
        : (budgetLine?.canDisplayName ?? NO_DATA);
/**
 * Returns display label of a budget line.
 * @param {BudgetLine} budgetLine - The budget line to get the BLI label from.
 * @returns {string} The BLI label of the budget line.
 */
export const BLILabel = (budgetLine) => (isBLIPermanent(budgetLine) ? budgetLine?.id : NO_DATA);

/**
 * Returns the display value for a budget line's CLIN column (awarded contract agreements only).
 * @param {BudgetLine} budgetLine - The budget line to get the CLIN display value from.
 * @returns {string|number} "N/A" for draft budget lines, the CLIN number if assigned, or "TBD" when a
 * non-draft (planned/executing/obligated) budget line has no CLIN yet.
 */
export const getClinDisplayValue = (budgetLine) => {
    if (budgetLine?.status === BLI_STATUS.DRAFT) {
        return "N/A";
    }
    return budgetLine?.clin?.number != null ? budgetLine.clin.number : "TBD";
};

/**
 * @typedef ItemCount
 * @property {string} type
 * @property {number} count
 */
/**
 * @param {import("../types/BudgetLineTypes").BudgetLine[]} budgetlines
 * @returns {ItemCount[]}
 */
export const getAgreementTypesCount = (budgetlines) => {
    const budgetLinesAgreements = budgetlines?.filter((item) => item.agreement).map((item) => item.agreement);
    const uniqueBudgetLineAgreements =
        budgetLinesAgreements?.reduce((acc, item) => {
            // Skip if item is null or doesn't have a name
            if (!item?.name) return acc;

            if (!acc.some((existingItem) => existingItem?.name === item.name)) {
                acc.push(item);
            }
            return acc;
        }, []) ?? [];
    const agreementTypesCount = getTypesCounts(uniqueBudgetLineAgreements ?? [], "agreement_type");
    return agreementTypesCount;
};

/**
 * @param {BudgetLine[]} budgetlines
 * @returns {boolean}
 */
export const areAllBudgetLinesInReview = (budgetlines) => {
    if (budgetlines.length === 0) {
        return false;
    }
    return budgetlines.every((bl) => bl.in_review);
};

/**
 * Returns a tooltip label for a budget line.
 * @param {BudgetLine} budgetLine - The budget line to get the tooltip label from.
 * @returns {string} The tooltip label of the budget line.
 */
export const getTooltipLabel = (budgetLine) => {
    let label = "";
    // The backend computes a human-readable reason a BLI is locked when the frontend cannot derive
    // it on its own (e.g. the agreement has reached Pre-Award/Award). Prefer it when present.
    if (budgetLine?._meta?.lockedMessage) {
        label = budgetLine._meta.lockedMessage;
    } else if (budgetLine?.status === BLI_STATUS.OBLIGATED) {
        label = "Obligated budget lines cannot be edited";
    } else if (budgetLine?.is_obe === true) {
        label = "Budget lines that are overcome by events (OBE) cannot be edited";
    }
    return label;
};

/**
 * Returns the fee percentage of a budget line.
 * @param {BudgetLine} budgetLine - The budget line to get the fee percentage from.
 * @returns {number} The fee percentage of the budget line.
 */
export const calculateProcShopFeePercentage = (budgetLine) => {
    handleBLIProp(budgetLine);
    if (budgetLine.procurement_shop_fee != null) {
        return budgetLine.procurement_shop_fee?.fee ?? 0;
    } else {
        return budgetLine.agreement?.procurement_shop?.current_fee?.fee ?? 0;
    }
};
/**
 * Returns a description of the fee rate based on the budget line status.
 * @private
 * @param {BudgetLine} budgetLine - The budget line to get the fee rate description from.
 * @returns {string} The fee rate description of the budget line.
 */
const feeRateDescription = (budgetLine) => {
    handleBLIProp(budgetLine);

    return budgetLine.status === BLI_STATUS.OBLIGATED ? `FY ${budgetLine.fiscal_year} Fee Rate` : "Current Fee Rate";
};
/**
 * Returns a tooltip for the procurement shop fee of a budget line.
 * @param {BudgetLine} budgetLine - The budget line to get the tooltip from.
 * @returns {string} The tooltip for the procurement shop fee of the budget line.
 */
export const getProcurementShopFeeTooltip = (budgetLine) => {
    handleBLIProp(budgetLine);

    if (budgetLine?.procurement_shop_fee != null) {
        const abbr = budgetLine.procurement_shop_fee?.procurement_shop?.abbr ?? "";
        return `${feeRateDescription(budgetLine)}: ${abbr} ${budgetLine.procurement_shop_fee?.fee ?? 0}%`;
    } else {
        const abbr = budgetLine?.agreement?.procurement_shop?.abbr ?? "";
        return `${feeRateDescription(budgetLine)}: ${abbr} ${budgetLine.agreement?.procurement_shop?.current_fee?.fee ?? 0}%`;
    }
};

/**
 * Returns a formatted label for the procurement shop based on the budget line status and fee.
 * @param {BudgetLine} budgetLine - The budget line to get the tooltip from.
 * @returns {string} The formatted procurement shop label.
 */
export const getProcurementShopLabel = (budgetLine) => {
    handleBLIProp(budgetLine);

    if (budgetLine?.procurement_shop_fee != null) {
        const procShopCode = budgetLine.procurement_shop_fee?.procurement_shop?.abbr ?? NO_DATA;
        return `${procShopCode} - ${feeRateDescription(budgetLine)} : ${budgetLine.procurement_shop_fee?.fee ?? 0}%`;
    } else {
        const procShopCode = budgetLine.agreement?.procurement_shop?.abbr ?? NO_DATA;
        return `${procShopCode} - ${feeRateDescription(budgetLine)} : ${budgetLine.agreement?.procurement_shop?.current_fee?.fee ?? 0}%`;
    }
};

/** Handles the export of budget line items to an Excel file.
 * Fetches all necessary data, including service components and portfolios,
 * and maps them to the corresponding budget lines before exporting.
 *
 * @param {function} exportTableToXlsx - Function to export data to an Excel file.
 * @param {function} setIsExporting - Function to set the exporting state.
 * @param {object} filters - Filters to apply when fetching budget lines.
 * @param {BudgetLine[]} budgetLineItems - The initial list of budget line items.
 * @param {function} budgetLineTrigger - Function to fetch budget lines with pagination.
 * @param {function} serviceComponentTrigger - Function to fetch service component details by ID.
 * @param {function} portfolioTrigger - Function to fetch portfolio details by ID.
 * @param {number} [bliCount] - Total budget line count (fallback when _meta is absent).
 * @param {boolean} [includeClin] - Whether to include a CLIN column (awarded contract agreements only).
 * @param {boolean} [enableObe] - Whether to include OBE budget lines in the export.
 */
export const handleExport = async (
    exportTableToXlsx,
    setIsExporting,
    filters,
    budgetLineItems,
    budgetLineTrigger,
    serviceComponentTrigger,
    portfolioTrigger,
    bliCount = 0,
    includeClin = false,
    enableObe = false
) => {
    try {
        if (!budgetLineItems || budgetLineItems.length === 0) {
            return;
        }

        setIsExporting(true);
        const totalCount = budgetLineItems[0]._meta?.total_count ?? bliCount;
        const fetchLimit = 50;
        const totalPages = Math.ceil(totalCount / fetchLimit);

        const budgetLinePromises = Array.from({ length: totalPages }, (_, page) =>
            budgetLineTrigger({
                filters,
                limit: fetchLimit,
                page,
                enableObe
            })
        );
        const budgetLineResponses = await Promise.all(budgetLinePromises);
        const flattenedBudgetLineResponses = budgetLineResponses.flatMap((page) => page.data);
        // Get the service component name for each budget line individually
        const serviceComponentPromises = flattenedBudgetLineResponses
            .filter((budgetLine) => budgetLine?.services_component_id)
            .map((budgetLine) => serviceComponentTrigger(budgetLine.services_component_id).unwrap());

        const serviceComponentResponses = await Promise.all(serviceComponentPromises);

        // Get the Portfolio name for each budget line individually
        const portfolioPromises = flattenedBudgetLineResponses
            .filter((budgetLine) => budgetLine?.portfolio_id)
            .map((budgetLine) => portfolioTrigger(budgetLine.portfolio_id).unwrap());

        const portfolioResponses = await Promise.all(portfolioPromises);

        /** @type {Record<number, {service_component_name: string, portfolio_name: string}>} */
        const budgetLinesDataMap = {};
        flattenedBudgetLineResponses.forEach((budgetLine) => {
            const serviceComponentResponse = serviceComponentResponses.find(
                (resp) => resp && resp.id === budgetLine?.services_component_id
            );

            const portfolioResponse = portfolioResponses.find((resp) => resp && resp.id === budgetLine?.portfolio_id);

            budgetLinesDataMap[budgetLine.id] = {
                service_component_name: serviceComponentResponse?.display_name || "TBD", // Use optional chaining and fallback
                portfolio_name: portfolioResponse?.name || NO_DATA
            };
        });

        const header = [
            "BL ID #",
            "Portfolio",
            "Project",
            "Project Type",
            "Agreement Nickname",
            "SC",
            // CLIN column (awarded contract agreements only) is inserted right after SC.
            ...(includeClin ? ["CLIN"] : []),
            "Agreement Type",
            "Description",
            "Obligate By",
            "FY",
            "CAN",
            "SubTotal",
            "Procurement shop",
            "Procurement shop fee",
            "Procurement shop fee rate",
            "Status",
            "Comments"
        ];

        await exportTableToXlsx({
            data: flattenedBudgetLineResponses,
            headers: header,
            rowMapper:
                /** @param {import("../../../types/BudgetLineTypes").BudgetLine} budgetLine */
                (budgetLine) => {
                    const feeRate = calculateProcShopFeePercentage(budgetLine) / 100;
                    // Use locked-in shop from procurement_shop_fee if available, otherwise use agreement's shop
                    const procShopAbbr =
                        budgetLine.procurement_shop_fee?.procurement_shop?.abbr ??
                        budgetLine.agreement?.procurement_shop?.abbr ??
                        "None";
                    return [
                        budgetLine.id,
                        budgetLinesDataMap[budgetLine.id]?.portfolio_name,
                        budgetLine.agreement?.project?.title ?? NO_DATA,
                        budgetLine.agreement?.project?.project_type
                            ? convertCodeForDisplay("project", budgetLine.agreement.project.project_type)
                            : NO_DATA,
                        getAgreementDisplayName(budgetLine.agreement) || NO_DATA,
                        // Grant BLIs show their grant number in the SC column (grant numbers are the
                        // grant analog of services components); other BLIs show the SC display name.
                        budgetLine.agreement?.agreement_type === "GRANT"
                            ? (budgetLine.grant_number?.display_title ??
                              (budgetLine.grant_number?.number ? `Grant ${budgetLine.grant_number.number}` : NO_DATA))
                            : budgetLinesDataMap[budgetLine.id]?.service_component_name,
                        // CLIN column (awarded contract agreements only), inserted right after SC.
                        ...(includeClin ? [getClinDisplayValue(budgetLine)] : []),
                        budgetLine.agreement?.agreement_type ?? NO_DATA,
                        budgetLine.line_description,
                        formatDateNeeded(budgetLine?.date_needed ?? "", budgetLine.is_obe),
                        budgetLine.fiscal_year ?? NO_DATA,
                        budgetLine.is_obe ? "None" : (budgetLine.can?.display_name ?? NO_DATA),
                        budgetLine.amount ?? 0,
                        procShopAbbr,
                        budgetLine.fees ?? 0,
                        feeRate,
                        budgetLine.in_review ? "In Review" : budgetLine.is_obe ? "OBE" : budgetLine?.status,
                        budgetLine.comments
                    ];
                },
            filename: "budget_lines",
            // A leading CLIN column shifts SubTotal and Procurement shop fee one column to the right.
            currencyColumns: includeClin ? [12, 14] : [11, 13]
        });
    } catch (error) {
        console.error("Failed to export data:", error);
        setAlert({
            type: "error",
            heading: "Error",
            message: "An error occurred while exporting the data.",
            redirectUrl: "/error"
        });
    } finally {
        setIsExporting(false);
    }
};
