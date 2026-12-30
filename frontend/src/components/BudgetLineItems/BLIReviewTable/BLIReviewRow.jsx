import { faClock } from "@fortawesome/free-regular-svg-icons";
import { faPen } from "@fortawesome/free-solid-svg-icons";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import {
    getBudgetLineCreatedDate,
    getNetAmount,
    getOriginalObligatedAmount,
    getProcurementShopLabel
} from "../../../helpers/budgetLines.helpers";
import { useGetVersionQuery } from "../../../api/opsAPI";
import { formatCurrency } from "../../../helpers/currencyFormat.helpers";
import { fiscalYearFromDate, formatDateNeeded } from "../../../helpers/utils";
import useGetUserFullNameFromId, { useGetLoggedInUserFullName } from "../../../hooks/user.hooks";
import { useChangeRequestsForTooltip } from "../../../hooks/useChangeRequests.hooks";
import TableRowExpandable from "../../UI/TableRowExpandable";
import {
    expandedRowBGColor,
    removeBorderBottomIfExpanded,
    changeBgColorIfExpanded
} from "../../UI/TableRowExpandable/TableRowExpandable.helpers";
import { useTableRow } from "../../UI/TableRowExpandable/TableRowExpandable.hooks";
import TableTag from "../../UI/TableTag";
import PendingDeObligationIcon from "../PendingDeObligationIcon";
import {
    addErrorClassIfNotFound,
    futureDateErrorClass,
    isDateOutsidePopRange
} from "../BudgetLinesTable/BLIRow.helpers";
import { NO_DATA } from "../../../constants";
import Tooltip from "../../UI/USWDS/Tooltip";
import { actionOptions } from "../../../pages/agreements/review/ReviewAgreement.constants";
import { BUDGET_LINE_STATUSES } from "./BLIReviewTable.constants";
import React, { memo } from "react";
/**
 * @typedef {import('../../../types/BudgetLineTypes').BudgetLine} BudgetLine
 */

/**
 * @typedef {Object} BLIReviewClinConfig
 * CLIN column display mode for the review table. All fields optional; an empty object hides the column.
 * @property {boolean} [showColumn] - Whether to show the CLIN column (awarded contract agreements only).
 * @property {Object} [assignments] - Map of budgetLineId to locally-assigned CLIN number (Award Approval flow).
 * @property {Function} [onAddClick] - Callback when the "+ CLIN" button is clicked with budgetLine.id.
 * @property {boolean | ((budgetLine: BudgetLine) => boolean)} [readOnly] - Read-only CLIN display: missing non-draft CLIN renders "—" with no error styling (Change BL Status page). Default false keeps the Award Approval behavior ("TBD" + error styling to prompt CLIN assignment). A function decides per line (a contract mod's earlier lines, OPS-6513).
 * @property {(budgetLine: BudgetLine) => boolean} [canEdit] - Whether this line shows the "+ CLIN" button. Defaults to every line when `onAddClick` is set.
 */

/**
 * @typedef BLIReviewRowProps
 * @property {BudgetLine} budgetLine - The budget line object.
 * @property {boolean} [isReviewMode] - Whether the user is in review mode.
 * @property {boolean} [readOnly] - Whether the user is in read only mode.
 * @property {Function} [setSelectedBLIs] - The function to set the selected budget line items.
 * @property {string} action
 * @property {boolean} [showCheckbox] - Whether to show the checkbox for selection.
 * @property {string[]} [errorStatuses] - When provided, inline error styling applies to rows whose status is in this list (regardless of row selection). When omitted, the original selection-gated behavior is preserved: errors only show when the row is selected (Review Agreement page behavior).
 * @property {BLIReviewClinConfig} [clin] - CLIN column display configuration. Omit to hide the column.
 * @property {"status"|"amount"} [highlightedField] - A mod's changed field for this line
 *   (OPS-6489 Mod Approval page): highlights the Status or Amount cell with a blue bottom border
 *   and an "Updated" label (not color alone, per AC15).
 */

/**
 * @component - BLIRow component that represents a single row in the review table
 * @param {BLIReviewRowProps} props - The props of the BLIRow component.
 * @returns {JSX.Element} The BLIRow component.
 **/
const BLIReviewRow = ({
    budgetLine,
    isReviewMode = false,
    setSelectedBLIs,
    action,
    showCheckbox = true,
    readOnly = false,
    errorStatuses,
    clin = {},
    highlightedField
}) => {
    const {
        showColumn: showCLINColumn = false,
        assignments: clinAssignments = {},
        onAddClick: onAddCLINClick = undefined,
        readOnly: clinReadOnlyRule = false,
        canEdit: canEditCLIN = undefined
    } = clin;
    const clinReadOnly = typeof clinReadOnlyRule === "function" ? clinReadOnlyRule(budgetLine) : clinReadOnlyRule;
    const showCLINButton = Boolean(onAddCLINClick) && (canEditCLIN ? canEditCLIN(budgetLine) : true);

    // When errorStatuses is provided, inline errors only apply to rows whose status is in the list.
    // Suppress by pretending we're not in review mode — the existing helpers gate all error styling on that flag.
    const rowInReviewMode = isReviewMode && (!errorStatuses || errorStatuses.includes(budgetLine?.status));

    // A missing services component (or, for grants, grant number) has no column in this table.
    // Its absence is surfaced as a red border on the enclosing accordion (see
    // ServicesComponentAccordion/GrantNumberAccordion isError), not as a row-level highlight.
    const statusScopedErrors = Array.isArray(errorStatuses);
    const showCellErrors = statusScopedErrors ? rowInReviewMode : budgetLine?.selected;

    // Tooltip for BLIs with pending change requests (in_review=true)
    const inReviewTooltip = useChangeRequestsForTooltip(budgetLine, "This budget line has pending edits:");

    const { isExpanded, setIsExpanded, isRowActive, setIsRowActive } = useTableRow();
    const budgetLineCreatorName = useGetUserFullNameFromId(budgetLine?.created_by);
    const loggedInUserFullName = useGetLoggedInUserFullName();
    const { data: versionData } = useGetVersionQuery();
    const allowPastObligateByDates = versionData?.allow_past_obligate_by_dates ?? false;

    const feeTotal = budgetLine?.fees;
    // Net of de-obligations, like BLIRow; fees stay on the original obligated amount (OPS-6672).
    const budgetLineTotalPlusFees = getNetAmount(budgetLine) + Number(feeTotal ?? 0);
    // A pending de-obligation expands to the same original/requested detail as BLIRow's own
    // expanded row (OPS-6489), so the Director reviewing it sees the same information the
    // submitter saw -- just without the edit/delete/de-obligate actions (this table is read-only).
    const pendingDeObligationAmount = budgetLine?.requested_de_obligation_amount;
    const hasPendingDeObligation = pendingDeObligationAmount != null && pendingDeObligationAmount !== 0;

    const toolTipMsg = React.useMemo(() => {
        if (budgetLine?.actionable) return "";
        // A page with its own selection rules (e.g. Start Modification) supplies the reason.
        if (budgetLine?.disabledReason) return budgetLine.disabledReason;

        // If no action is selected yet, return empty string to avoid showing misleading tooltip
        if (!action) {
            return "";
        }

        // Not actionable: derive message by action + status
        if (action === actionOptions.CHANGE_DRAFT_TO_PLANNED) {
            if (budgetLine?.status === BUDGET_LINE_STATUSES.DRAFT && budgetLine?.in_review) {
                return "Budget lines In Review Status cannot be changed until they have been approved or declined";
            }
            if (budgetLine?.status === BUDGET_LINE_STATUSES.PLANNED) {
                return "This budget line is already in Planned Status";
            }
            if (budgetLine?.status === BUDGET_LINE_STATUSES.IN_EXECUTION) {
                return "Budget lines in Executing Status cannot be changed to Planned Status";
            }
        } else if (action === actionOptions.CHANGE_PLANNED_TO_EXECUTING) {
            if (budgetLine?.status === BUDGET_LINE_STATUSES.PLANNED && budgetLine?.in_review) {
                return "Budget lines In Review Status cannot be changed until they have been approved or declined";
            }
            if (budgetLine?.status === BUDGET_LINE_STATUSES.IN_EXECUTION) {
                return "This budget line is already in Executing Status";
            }
        }
        if (budgetLine?.status === BUDGET_LINE_STATUSES.OBLIGATED) {
            return "Budget lines in Obligated Status cannot be changed to another Status";
        }
        // default return empty string
        return "";
    }, [budgetLine, action]);

    const renderCheckboxCell = () => {
        if (!showCheckbox) {
            return (
                <td
                    className={removeBorderBottomIfExpanded(isExpanded)}
                    style={changeBgColorIfExpanded(isExpanded)}
                >
                    {budgetLine?.id}
                </td>
            );
        }

        const checkboxId = budgetLine?.id.toString();
        const isDisabled = !budgetLine?.actionable;

        const input = (
            <input
                className="usa-checkbox__input"
                id={checkboxId}
                type="checkbox"
                name="budget-line-checkbox"
                value={budgetLine?.id}
                onChange={isDisabled ? undefined : (e) => setSelectedBLIs(e.target.value)}
                disabled={isDisabled}
                checked={budgetLine?.selected}
            />
        );

        const labelContent = (
            <label
                className={`usa-checkbox__label ${isDisabled && !readOnly ? "text-gray-50 checkbox-disabled" : ""}`}
                htmlFor={checkboxId}
                style={isDisabled ? { cursor: "not-allowed" } : undefined}
            >
                {budgetLine?.id}
            </label>
        );

        const label = toolTipMsg ? (
            <Tooltip
                label={toolTipMsg}
                position="right"
            >
                {labelContent}
            </Tooltip>
        ) : (
            labelContent
        );

        return (
            <td>
                {input}
                {label}
            </td>
        );
    };

    const TableRowData = (() => {
        // showCellErrors and statusScopedErrors are computed at the component level
        // (above the IIFE) so they are also available for the row className.

        const dateNeeded = budgetLine?.date_needed ?? null;
        const dateNeededFormatted = formatDateNeeded(dateNeeded);
        const dateNeededErrorValue = dateNeededFormatted === NO_DATA ? null : dateNeededFormatted;
        const isOutsidePopRange = isDateOutsidePopRange(budgetLine);
        const dateErrorClasses = `${futureDateErrorClass(dateNeededErrorValue, rowInReviewMode, allowPastObligateByDates)} ${addErrorClassIfNotFound(dateNeededErrorValue, rowInReviewMode)} ${isOutsidePopRange && rowInReviewMode ? "table-item-error" : ""}`;
        const dateNeededClasses = showCellErrors ? dateErrorClasses : "";

        const fiscalYear = fiscalYearFromDate(dateNeeded || "") ?? NO_DATA;

        // Use local assignment if available, otherwise fall back to backend clin.number
        const assignedClinNumber = clinAssignments[budgetLine.id];
        const isDraftStatus = budgetLine?.status === BUDGET_LINE_STATUSES.DRAFT;
        const backendClinNumber = budgetLine?.clin?.number;

        // Draft BLIs show "N/A". Non-Draft show "CLIN X" (local assignment), then:
        //  - Read-only display (Change BL Status page): the CLIN number or "—" if unassigned
        //    (!= null keeps a valid CLIN 0).
        //  - Award Approval flow (default): the CLIN number or "TBD", which is flagged as an error
        //    to prompt CLIN assignment before award.
        const clinNumber = isDraftStatus
            ? "N/A"
            : assignedClinNumber
              ? `CLIN ${assignedClinNumber}`
              : clinReadOnly
                ? backendClinNumber != null
                    ? backendClinNumber
                    : "—"
                : (backendClinNumber ?? NO_DATA);

        // Read-only display never flags a missing CLIN as an error.
        const clinErrorClasses =
            !isDraftStatus && !clinReadOnly ? `${addErrorClassIfNotFound(clinNumber, rowInReviewMode)}` : "";
        // For CLIN column, show error in review mode regardless of selection (Award Approval page)
        // For other columns, only show error when selected (Review Agreement page)
        const clinClasses = clinReadOnly
            ? ""
            : rowInReviewMode
              ? clinErrorClasses
              : budgetLine.selected
                ? clinErrorClasses
                : "";

        const canNumber = budgetLine?.can?.number ?? NO_DATA;
        const canNumberErrorClasses = `${addErrorClassIfNotFound(canNumber, rowInReviewMode)}`;
        const canNumberClasses = showCellErrors ? canNumberErrorClasses : "";

        const amount = budgetLine?.amount ?? null;
        const amountDisplay = amount != null ? formatCurrency(getNetAmount(budgetLine)) : NO_DATA;
        // Use explicit null check — 0 is a valid amount and must not be flagged as missing.
        const amountErrorClasses = rowInReviewMode && amount == null ? "table-item-error" : "";
        const amountHighlightClasses = highlightedField === "amount" ? "contract-modification-highlight" : "";
        const amountClasses = `${showCellErrors ? amountErrorClasses : ""} ${amountHighlightClasses}`.trim();
        const statusHighlightClasses = highlightedField === "status" ? "contract-modification-highlight" : "";

        const feeValue = feeTotal || 0;
        const totalWithFees = budgetLineTotalPlusFees || 0;

        return (
            <>
                {renderCheckboxCell()}
                {showCLINColumn && <td className={clinClasses}>{clinNumber}</td>}
                <td className={dateNeededClasses}>
                    {showCellErrors && isOutsidePopRange ? (
                        <Tooltip
                            label="Obligate By date is outside the agreement’s Period of Performance"
                            position="right"
                        >
                            <span>{dateNeededFormatted}</span>
                        </Tooltip>
                    ) : (
                        dateNeededFormatted
                    )}
                </td>
                <td>{fiscalYear}</td>
                <td className={canNumberClasses}>{canNumber}</td>
                <td className={amountClasses}>
                    {amountDisplay}
                    <PendingDeObligationIcon budgetLine={budgetLine} />
                    {highlightedField === "amount" && (
                        <span className="usa-sr-only"> (Updated by this modification)</span>
                    )}
                </td>
                <td>{formatCurrency(feeValue)}</td>
                <td>{formatCurrency(totalWithFees)}</td>
                <td className={statusHighlightClasses || undefined}>
                    {isRowActive && showCLINButton && showCLINColumn && !isDraftStatus ? (
                        <button
                            className="usa-button usa-button--unstyled text-primary"
                            onClick={() => onAddCLINClick(budgetLine.id)}
                            data-cy="add-clin-hover-button"
                        >
                            <FontAwesomeIcon
                                icon={faPen}
                                className="height-2 width-2"
                            />
                            CLIN
                        </button>
                    ) : (
                        <>
                            <TableTag
                                status={budgetLine?.status}
                                inReview={budgetLine?.in_review}
                                lockedMessage={inReviewTooltip}
                            />
                            {highlightedField === "status" && (
                                <span className="usa-sr-only"> (Updated by this modification)</span>
                            )}
                        </>
                    )}
                </td>
            </>
        );
    })();

    const createdByDetails = (
        <>
            <dt className="margin-0 text-base-dark">Created By</dt>
            <dd className="margin-0">
                <div id={`created-by-name-${budgetLine?.id}`}>
                    {/* NOTE: Show logged in user name when creating BLIs */}
                    {budgetLine?.created_by ? budgetLineCreatorName : loggedInUserFullName}
                </div>
                <div className="margin-top-2 display-flex flex-align-center text-base-dark text-normal">
                    <FontAwesomeIcon
                        icon={faClock}
                        className="height-2 width-2 margin-right-1"
                        aria-hidden={true}
                    />
                    {getBudgetLineCreatedDate(budgetLine)}
                </div>
            </dd>
        </>
    );

    // Same original/requested detail as BLIRow's own expanded row for a pending de-obligation
    // (OPS-6489) -- the line's true original once it's ever been de-obligated before, not the
    // already-reduced current amount, so a second-or-later round still shows the right figure.
    const DeObligationExpandedData = (
        <td
            colSpan={showCLINColumn ? 10 : 9}
            className="border-top-none"
            style={expandedRowBGColor}
        >
            <div className="grid-row grid-gap-4">
                <dl className="grid-col-2 margin-top-0 font-12px">{createdByDetails}</dl>
                <dl className="grid-col-5 margin-top-0 font-12px">
                    <dt className="margin-0 text-base-dark">Description</dt>
                    <dd className="margin-0 wrap-text">{budgetLine?.line_description}</dd>
                </dl>
                <dl className="grid-col-2 margin-top-0 font-12px">
                    <dt className="margin-0 text-base-dark">Procurement Shop</dt>
                    <dd className="margin-0">{getProcurementShopLabel(budgetLine)}</dd>
                </dl>
                <dl className="grid-col-3 margin-top-0 font-12px">
                    <dt className="margin-0 text-base-dark">Original Obligated Amount</dt>
                    <dd className="margin-0">{formatCurrency(getOriginalObligatedAmount(budgetLine))}</dd>
                </dl>
            </div>
            <div className="grid-row grid-gap-4 margin-top-1">
                <dl className="grid-col-2 grid-offset-5 margin-y-0 font-12px">
                    <dt className="margin-0 text-base-dark">Modification #</dt>
                    <dd className="margin-0">TBD</dd>
                </dl>
                <dl className="grid-col-2 margin-y-0 font-12px">
                    <dt className="margin-0 text-base-dark">Modification Date</dt>
                    <dd className="margin-0">TBD</dd>
                </dl>
                <dl className="grid-col-2 margin-y-0 font-12px">
                    <dt className="margin-0 text-base-dark">De-obligated Amount</dt>
                    <dd className="margin-0">{`-${formatCurrency(pendingDeObligationAmount)}`}</dd>
                </dl>
            </div>
        </td>
    );

    const ExpandedData = (
        <td
            colSpan={showCLINColumn ? 10 : 9}
            className="border-top-none"
            style={expandedRowBGColor}
        >
            <div className="grid-row grid-gap-4">
                <dl className="grid-col-auto margin-top-0 font-12px">{createdByDetails}</dl>
                <dl className="grid-col-4 margin-top-0 font-12px">
                    <dt className="margin-0 text-base-dark">Description</dt>
                    <dd className="margin-0 wrap-text">{budgetLine?.line_description}</dd>
                </dl>
                <dl className="grid-col-auto margin-top-0 font-12px">
                    <dt className="margin-0 text-base-dark">Procurement Shop</dt>
                    <dd className="margin-0">{getProcurementShopLabel(budgetLine)}</dd>
                </dl>
            </div>
        </td>
    );
    return (
        <>
            <TableRowExpandable
                tableRowData={TableRowData}
                expandedData={hasPendingDeObligation ? DeObligationExpandedData : ExpandedData}
                isExpanded={isExpanded}
                setIsExpanded={setIsExpanded}
                setIsRowActive={setIsRowActive}
                className={`${!readOnly && !budgetLine.actionable ? "text-gray-50" : ""}`.trim()}
            />
        </>
    );
};

// Memoize to prevent re-renders when parent table re-renders
export default memo(BLIReviewRow);
