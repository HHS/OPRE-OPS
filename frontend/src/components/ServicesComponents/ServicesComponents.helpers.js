import { BLI_STATUS } from "../../helpers/budgetLines.helpers";
import { SERVICE_REQ_TYPES, SEVERABLE_OPTIONS } from "./ServicesComponents.constants";

/**
 * Formats the service component string based on the provided parameters.
 *
 * @param {number} number - The service component number.
 * @param {boolean} optional - Indicates if the service component is optional.
 * @param { 'NON_SEVERABLE' | 'SEVERABLE'} serviceReqType - The type of service requirement (e.g., 'SEVERABLE' or 'NON_SEVERABLE').
 * @param {boolean} [abbr=false] - Whether to use an abbreviated format.
 * @param {string} [serviceComponentGroupingLabel] - serviceComponentGroupingLabel of the services component.
 * @returns {string | undefined} The formatted service component string.
 */
export function formatServiceComponent(
    number,
    optional,
    serviceReqType,
    abbr = false,
    serviceComponentGroupingLabel = ""
) {
    if (serviceReqType === SERVICE_REQ_TYPES.NON_SEVERABLE) {
        if (optional) {
            return `${abbr ? "OSC" : "Optional Services Component "}${serviceComponentGroupingLabel ? serviceComponentGroupingLabel : number}`;
        }
        return `${abbr ? "SC" : "Services Component "}${serviceComponentGroupingLabel ? serviceComponentGroupingLabel : number}`;
    }
    if (serviceReqType === SERVICE_REQ_TYPES.SEVERABLE) {
        return `${SEVERABLE_OPTIONS[number - 1]?.label}`;
    }

    console.error("Invalid serviceReqType");
}

export const dateToYearMonthDay = (date) => {
    if (date) {
        const [year, month, day] = date.split("-").map((d) => parseInt(d, 10));
        return { year, month, day };
    } else {
        return { year: "", month: "", day: "" };
    }
};

export const SERVICES_COMPONENT_IN_REVIEW_MODIFICATION_MESSAGE =
    "This Services Component has edits in a contract modification that is in review, so it can't be changed until the modification is approved or declined.";

const SERVICES_COMPONENT_PENDING_TITLE =
    "This services component has pending edits that will require a contract modification:";

/**
 * Describe a Services Component add change request (OPS-6440) as display lines, without bullets:
 * "Adding: SC3 BL 15012, BL 15013". Read from the request's frozen diff, so it works after the SC
 * itself is gone.
 *
 * @param {import("../../types/ChangeRequestsTypes").ChangeRequest} changeRequest
 * @returns {string[]}
 */
export function getServicesComponentChangeLines(changeRequest) {
    const diff = changeRequest?.requested_change_diff ?? {};
    const budgetLines = (changeRequest?.requested_change_info?.linked_budget_line_item_ids ?? []).map(
        (id) => `BL ${id}`
    );
    if (diff.services_component_create) {
        const name = diff.services_component_create.new;
        return [[`Adding: ${name}`, budgetLines.join(", ")].filter(Boolean).join(" ")];
    }
    return [];
}

/**
 * "Changes In Review" banner entries for an agreement's Services Component additions in review
 * (OPS-6440), e.g. "SC3 Addition".
 *
 * @param {Array<any>} changeRequests - The agreement's change_requests_in_review.
 * @returns {string[]}
 */
export const getServicesComponentChangeMessages = (changeRequests) =>
    (changeRequests ?? [])
        .filter((changeRequest) => changeRequest?.has_services_component_change)
        .map(
            (changeRequest) =>
                `${changeRequest.requested_change_info?.target_display_name ?? "Services Component"} Addition`
        );

/**
 * Tooltip for a services component whose addition is in review (OPS-6440), in the same
 * format as a budget line's pending-edits tooltip, or whose edits are in a contract modification
 * in review (OPS-3268).
 *
 * @param {object} servicesComponent - A services component as returned by the API.
 * @returns {string} The locked-icon tooltip, or "" when nothing is in review.
 */
// Matches by bare number, not grouping label: a legacy sub-component shares its parent's number,
// and deleting the parent removes the WHOLE same-number group together (AgreementEditorContext.
// hooks.js's makeDeleteCase filters by bare number), so a blocking line on either one must disable
// the parent's delete icon too (OPS-3268, caught in human review -- narrowing this to the grouping
// label let a parent with a blocking sibling sub-component line become wrongly deletable). Falls
// back to a direct id match for a budget line that hasn't been through decorateBudgetLinesForEditor
// (which always sets services_component_number alongside the id).
const isOnServicesComponent = (budgetLine, servicesComponent) =>
    budgetLine.services_component_number != null
        ? budgetLine.services_component_number === servicesComponent.number
        : budgetLine.services_component_id === servicesComponent.id;

/**
 * Whether a Services Component has any budget line in the given status. Shared by
 * hasObligatedBudgetLines and hasExecutingBudgetLines below -- they differ only in which status
 * disables the delete icon and why.
 *
 * @param {object} servicesComponent - A services component as returned by the API.
 * @param {import('../../types/BudgetLineTypes').BudgetLine[]} allBudgetLines - Every BLI on the agreement.
 * @param {string} status - A BLI_STATUS value.
 * @returns {boolean}
 */
const hasBudgetLineWithStatus = (servicesComponent, allBudgetLines, status) =>
    servicesComponent?.id != null &&
    allBudgetLines.some(
        (budgetLine) => isOnServicesComponent(budgetLine, servicesComponent) && budgetLine.status === status
    );

/**
 * Whether a Services Component has any Obligated budget line (OPS-3268 UX feedback item): if so,
 * it can't be deleted at all, so the delete icon should be disabled rather than reactively blocked
 * after a click.
 *
 * @param {object} servicesComponent - A services component as returned by the API.
 * @param {import('../../types/BudgetLineTypes').BudgetLine[]} allBudgetLines - Every BLI on the agreement.
 * @returns {boolean}
 */
export function hasObligatedBudgetLines(servicesComponent, allBudgetLines = []) {
    return hasBudgetLineWithStatus(servicesComponent, allBudgetLines, BLI_STATUS.OBLIGATED);
}

/**
 * Whether a Services Component has any Executing budget line (GitHub issue #3268: a BLI moved to
 * Executing status during the mod process): if so, it can't be deleted at all (its SC->BLI link is
 * ON DELETE SET NULL, which would silently unlink a line that's on the contract), so the delete
 * icon should be disabled rather than reactively blocked after a click.
 *
 * @param {object} servicesComponent - A services component as returned by the API.
 * @param {import('../../types/BudgetLineTypes').BudgetLine[]} allBudgetLines - Every BLI on the agreement.
 * @returns {boolean}
 */
export function hasExecutingBudgetLines(servicesComponent, allBudgetLines = []) {
    return hasBudgetLineWithStatus(servicesComponent, allBudgetLines, BLI_STATUS.EXECUTING);
}

/**
 * Whether a Services Component has any budget line in review (a pending change request): if so,
 * it can't be deleted -- deleting it would unassign a line the Division Director is reviewing --
 * so the delete icon should be disabled rather than reactively blocked after a click.
 *
 * @param {object} servicesComponent - A services component as returned by the API.
 * @param {import('../../types/BudgetLineTypes').BudgetLine[]} allBudgetLines - Every BLI on the agreement.
 * @returns {boolean}
 */
export function hasInReviewBudgetLines(servicesComponent, allBudgetLines = []) {
    return (
        servicesComponent?.id != null &&
        allBudgetLines.some(
            (budgetLine) => isOnServicesComponent(budgetLine, servicesComponent) && budgetLine.in_review === true
        )
    );
}

export function getServicesComponentLockedMessage(servicesComponent) {
    // Its own edits are in a contract modification in review: the API rejects changing or deleting
    // it until the modification is approved or declined (OPS-3268).
    if (servicesComponent?.in_review_modification) return SERVICES_COMPONENT_IN_REVIEW_MODIFICATION_MESSAGE;
    if (!servicesComponent?.in_review) return "";
    return (servicesComponent.change_requests_in_review ?? [])
        .flatMap(getServicesComponentChangeLines)
        .reduce((message, line) => `${message}\n \u2022 ${line}`, SERVICES_COMPONENT_PENDING_TITLE);
}
