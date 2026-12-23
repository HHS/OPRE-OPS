import { NO_DATA } from "../../../constants";
import { getProcurementShopFees } from "../../../helpers/agreement.helpers";
import {
    BLI_STATUS,
    budgetLinesTotal,
    getNetAmount,
    getNonDRAFTBudgetLines
} from "../../../helpers/budgetLines.helpers";
import { selectedAction } from "../../../pages/agreements/review/ReviewAgreement.constants";
import { CHANGE_REQUEST_SLUG_TYPES } from "../../ChangeRequests/ChangeRequests.constants";
import Accordion from "../../UI/Accordion";
import ToggleButton from "../../UI/ToggleButton";
import AgreementTotalCard from "../AgreementDetailsCards/AgreementTotalCard";
import BLIsByFYSummaryCard from "../AgreementDetailsCards/BLIsByFYSummaryCard";
import { getAgreementTotalCardValues } from "./AgreementBLIAccordion.helpers";

// Net of any de-obligation staged but not saved yet (saved ones are already off amount, OPS-6672),
// like getAgreementTotalCardValues and the FY card beside it; fees stay on the original amount.
const netSubtotal = (budgetLines) =>
    budgetLinesTotal(budgetLines.map((bli) => ({ ...bli, amount: getNetAmount(bli) })));

/**
    @typedef {import('../../../types/BudgetLineTypes').BudgetLine} BudgetLine
    @typedef {import('../../../types/AgreementTypes').Agreement} Agreement
*/

/**
@typedef AgreementBLIAccordionProps
@property {string} title - The title of the accordion.
@property {string} instructions - The instructions for the accordion.
@property {BudgetLine[]} budgetLineItems - The budget line items.
@property {React.ReactNode} children - The children to render.
@property {Agreement} agreement - The agreement object.
@property {boolean} afterApproval - Flag indicating whether to show remaining budget after approval.
@property {Function} setAfterApproval - Function to set the afterApproval flag.
@property {string} action - The action to perform.
@property {boolean} [isApprovePage=false] - Flag indicating if the page is the approve page.
@property {BudgetLine[]} [updatedBudgetLines=[]] - The updated budget lines.
@property {CHANGE_REQUEST_SLUG_TYPES} [changeRequestType]
@property { import("../../../types/AgreementTypes").ProcurementShop | null | undefined }[newAwardingEntity]
@property { import("../../../types/AgreementTypes").ProcurementShop | null | undefined }[oldAwardingEntity]
*/

/**
 * @component - an accordion component for reviewing budget line items
 * @param {AgreementBLIAccordionProps} props - The props for the component.
 * @returns {React.ReactElement} The AgreementBLIAccordion component.
 */
function AgreementBLIAccordion({
    title,
    instructions,
    budgetLineItems: selectedBudgetLineItems = [],
    children,
    agreement,
    afterApproval,
    setAfterApproval,
    action,
    isApprovePage = false,
    updatedBudgetLines = [],
    changeRequestType = undefined,
    newAwardingEntity = undefined,
    oldAwardingEntity = undefined
}) {
    const showToggle = action === selectedAction.DRAFT_TO_PLANNED || action === BLI_STATUS.PLANNED || isApprovePage;
    const isDraftToPlanned = isApprovePage && action === BLI_STATUS.PLANNED;

    // Use the same logic for both !isApprovePage and isDraftToPlanned scenarios
    const notDraftBLIs = getNonDRAFTBudgetLines(agreement.budget_line_items || []);
    const updatedBudgetLinesWithoutDrafts = !isDraftToPlanned
        ? updatedBudgetLines.filter((bli) => bli.status !== BLI_STATUS.DRAFT)
        : updatedBudgetLines;
    let budgetLinesForCards, subTotalForCards, feesForCards, totalsForCards;
    let procurementShopAbbr = agreement.procurement_shop?.abbr;
    let currentProcShopFeePercentage = agreement.procurement_shop?.fee_percentage;

    if (!isApprovePage || isDraftToPlanned) {
        // handle not approval page or BLI status changes from draft to planned scenarios
        ({
            budgetLines: budgetLinesForCards,
            subtotal: subTotalForCards,
            fees: feesForCards,
            total: totalsForCards
        } = getAgreementTotalCardValues(agreement, selectedBudgetLineItems, afterApproval));
    } else if (changeRequestType !== CHANGE_REQUEST_SLUG_TYPES.PROCUREMENT_SHOP) {
        // handle BLI changes with status planned or higher
        budgetLinesForCards = afterApproval ? updatedBudgetLinesWithoutDrafts : notDraftBLIs;
        feesForCards = getProcurementShopFees(agreement, budgetLinesForCards, afterApproval);
        subTotalForCards = netSubtotal(budgetLinesForCards);
        totalsForCards = subTotalForCards + feesForCards;
    } else {
        // handle procurement shop change request
        budgetLinesForCards = afterApproval ? updatedBudgetLinesWithoutDrafts : notDraftBLIs;
        const feeRate = afterApproval
            ? (newAwardingEntity?.fee_percentage ?? 0)
            : (oldAwardingEntity?.fee_percentage ?? 0);
        feesForCards = getProcurementShopFees(agreement, budgetLinesForCards, afterApproval, feeRate);
        subTotalForCards = netSubtotal(budgetLinesForCards);
        totalsForCards = subTotalForCards + feesForCards;
        procurementShopAbbr = afterApproval
            ? (newAwardingEntity?.abbr ?? NO_DATA)
            : (oldAwardingEntity?.abbr ?? NO_DATA);
        currentProcShopFeePercentage = afterApproval
            ? (newAwardingEntity?.fee_percentage ?? 0)
            : (oldAwardingEntity?.fee_percentage ?? 0);
    }

    return (
        <Accordion
            heading={title}
            level={2}
        >
            <p>{instructions}</p>
            <div className="display-flex flex-justify-end margin-top-3 margin-bottom-2">
                {showToggle && (
                    <ToggleButton
                        btnText="After Change"
                        handleToggle={() => setAfterApproval(!afterApproval)}
                        isToggleOn={afterApproval}
                    />
                )}
            </div>
            <div className="display-flex flex-justify margin-bottom-3">
                <AgreementTotalCard
                    total={totalsForCards}
                    subtotal={subTotalForCards}
                    fees={feesForCards}
                    procurementShopAbbr={procurementShopAbbr}
                />
                <BLIsByFYSummaryCard
                    budgetLineItems={budgetLinesForCards}
                    currentProcShopFeePercentage={currentProcShopFeePercentage ?? 0}
                />
            </div>
            {children}
        </Accordion>
    );
}

export default AgreementBLIAccordion;
