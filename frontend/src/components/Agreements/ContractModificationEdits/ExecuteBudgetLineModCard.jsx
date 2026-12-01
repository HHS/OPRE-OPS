import { PLANNED_TO_EXECUTING } from "../../../pages/agreements/modifications/StartModification.hooks";
import ContractModificationEditCard from "./ContractModificationEditCard";

/**
 * A budget line selected to execute as-is (Planned -> Executing), rendered as a
 * `ContractModificationEditCard` "execute" variant (no Modification Type field -- see
 * `isExecuteSelection` there). Shared by the Start Modification wizard's pre-submission preview
 * (current user, nothing submitted yet) and the Award & Modifications tab's post-submission
 * views (the request's actual submitter and submission date), which differ only in whose name/
 * date to show and whether the request is already in review.
 *
 * @component
 * @param {Object} props
 * @param {number} props.budgetLineId
 * @param {number | string | null} [props.amount]
 * @param {string} [props.requestedByName]
 * @param {string | null} [props.requestedOn]
 * @param {boolean} [props.inReview] - Part of the contract modification that is in review.
 * @returns {React.ReactElement}
 */
const ExecuteBudgetLineModCard = ({ budgetLineId, amount, requestedByName, requestedOn, inReview = false }) => (
    <ContractModificationEditCard
        edit={{
            id: `execute-${budgetLineId}`,
            budget_line_item_id: budgetLineId,
            amount,
            field: "status",
            old_value: PLANNED_TO_EXECUTING.status.old,
            new_value: PLANNED_TO_EXECUTING.status.new,
            requested_by: { full_name: requestedByName },
            requested_on: requestedOn,
            in_review: inReview
        }}
    />
);

export default ExecuteBudgetLineModCard;
