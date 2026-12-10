import deObligationIcon from "../../../images/de-obligation-icon.svg";
import { formatCurrency } from "../../../helpers/currencyFormat.helpers";
import Tooltip from "../../UI/USWDS/Tooltip";

/**
 * The "D" badge next to an amount that has a pending de-obligation (OPS-6488).
 * @param {Object} props
 * @param {import("../../../types/BudgetLineTypes").BudgetLine} props.budgetLine
 * @returns {React.ReactElement | null}
 */
const PendingDeObligationIcon = ({ budgetLine }) => {
    const pendingAmount = budgetLine?.requested_de_obligation_amount;
    // A staged (unsaved) amount of exactly 0 means the user is undoing a pending de-obligation
    // (OPS-6488 $0 undo), not requesting a new one -- don't show the badge for that.
    if (pendingAmount == null || pendingAmount === 0) {
        return null;
    }
    // budgetLine.amount is the amount before this pending request, which is also the line's true
    // original obligated amount the first time it's de-obligated -- but not on a second or later
    // round, where original_obligated_amount (set once, on the first approval) is already known.
    const originalAmount = budgetLine.original_obligated_amount ?? budgetLine.amount;
    return (
        <Tooltip
            position="right"
            // Line breaks placed as in Figma; the bubble shrinks to fit, so it never splits
            // "de-obligated" whatever the amounts' lengths.
            label={`Original obligated amount was\n${formatCurrency(originalAmount)} with ${formatCurrency(
                pendingAmount
            )}\nde-obligated in a modification`}
        >
            <img
                src={deObligationIcon}
                width={16}
                height={16}
                alt="Pending de-obligation"
                className="margin-left-1 text-middle"
                data-testid="pending-de-obligation-icon"
            />
        </Tooltip>
    );
};

export default PendingDeObligationIcon;
