import deObligationIcon from "../../../images/de-obligation-icon.svg";
import { formatCurrency } from "../../../helpers/currencyFormat.helpers";
import Tooltip from "../../UI/USWDS/Tooltip";
import { getOriginalObligatedAmount, getTotalDeObligated } from "../../../helpers/budgetLines.helpers";

/**
 * The "D" badge next to the amount of a budget line that has been de-obligated (OPS-6488). It stays
 * once the de-obligation is saved, through approval and after (OPS-6672).
 * @param {Object} props
 * @param {import("../../../types/BudgetLineTypes").BudgetLine} props.budgetLine
 * @returns {React.ReactElement | null}
 */
const PendingDeObligationIcon = ({ budgetLine }) => {
    // Includes a staged (unsaved) change; a staged $0 that undoes the only de-obligation hides it.
    const totalDeObligated = getTotalDeObligated(budgetLine);
    if (!(totalDeObligated > 0)) {
        return null;
    }
    const originalAmount = getOriginalObligatedAmount(budgetLine);
    return (
        <Tooltip
            position="right"
            // Line breaks placed as in Figma; the bubble shrinks to fit, so it never splits
            // "de-obligated" whatever the amounts' lengths.
            label={`Original obligated amount was\n${formatCurrency(originalAmount)} with ${formatCurrency(
                totalDeObligated
            )}\nde-obligated in a modification`}
        >
            <img
                src={deObligationIcon}
                width={16}
                height={16}
                alt="De-obligated"
                className="margin-left-1 text-middle"
                data-testid="pending-de-obligation-icon"
            />
        </Tooltip>
    );
};

export default PendingDeObligationIcon;
