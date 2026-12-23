import { useNavigate } from "react-router-dom";
import {
    useGetAgreementContractModificationEditsByIdQuery,
    useGetAgreementContractModificationsByIdQuery
} from "../../../api/opsAPI";
import { useCanEditByRole, useGetUserDisplayNameFromId } from "../../../hooks/user.hooks";
import DisabledButtonWithTooltip from "../../UI/Button/DisabledButtonWithTooltip";
import ContractModificationEditCard from "./ContractModificationEditCard";
import ExecuteBudgetLineModCard from "./ExecuteBudgetLineModCard";

/**
 * "Contract Modifications" section of the Award & Modifications tab. Lists the edits made in
 * OPS since the agreement was awarded that still require a contract modification to update the
 * actual contract: approved Modified LOE edits (OPS-3072), COR changes recorded on save as
 * pending Admin Changes (OPS-3153), and -- while a modification is in review -- the Planned
 * budget lines it would execute as-is (OPS-1008), rendered via `ExecuteBudgetLineModCard`, the
 * same card the Start Modification wizard previews before submission, just with the request's
 * actual submitter and submission date instead of the current viewer. Starts the modification (#3268).
 * Edits stay listed, marked In Review, until the Division Director reviews the modification, for
 * every viewer regardless of role; approving or declining is #3331's job, not shown here. A
 * decline leaves every edit listed and pending, a COR change included, so the modification can be
 * started again (OPS-6673).
 * The submitter's Approved/Declined outcome alert lives at the agreement level
 * (`ContractModificationApprovalAlert`, #6546) so it's visible regardless of which tab is active,
 * not just here.
 *
 * @component
 * @param {Object} props
 * @param {number} props.agreementId
 * @param {boolean} [props.isAgreementEditable] - The agreement's `_meta.isEditable` (team membership)
 * @param {boolean} [props.isActiveContractModLocked] - A new contract mod can't start yet: a mod is in
 *   procurement (from the Division Director's approval), a mod's award is unapproved, or another
 *   tracker is still active (OPS-6513)
 * @returns {React.ReactElement | null}
 */
const ContractModificationEdits = ({ agreementId, isAgreementEditable = false, isActiveContractModLocked = false }) => {
    const navigate = useNavigate();
    const {
        data: edits,
        isLoading,
        isError
    } = useGetAgreementContractModificationEditsByIdQuery(agreementId, {
        skip: !agreementId,
        refetchOnMountOrArgChange: true
    });
    const { data: modificationRequests = [] } = useGetAgreementContractModificationsByIdQuery(agreementId, {
        skip: !agreementId,
        refetchOnMountOrArgChange: true
    });
    const canEditByRole = useCanEditByRole();
    const inReviewRequest = modificationRequests.find((request) => request.status === "IN_REVIEW");
    // Unlike the wizard's own preview (current user, nothing submitted yet), "Requested by" here
    // is whoever actually submitted this modification.
    const requestedByName = useGetUserDisplayNameFromId(inReviewRequest?.created_by);

    if (isLoading) {
        return null;
    }

    const isInReview = Boolean(inReviewRequest);
    const executeCards = (inReviewRequest?.budget_line_items ?? []).map((budgetLineItem) => (
        <li key={`execute-${budgetLineItem.id}`}>
            <ExecuteBudgetLineModCard
                budgetLineId={budgetLineItem.id}
                amount={budgetLineItem.amount}
                requestedByName={requestedByName}
                requestedOn={inReviewRequest.created_on}
                inReview={true}
            />
        </li>
    ));

    let content;
    if (isError) {
        content = <div>Error loading edits that require a contract modification.</div>;
    } else if (edits?.length || executeCards.length) {
        content = (
            <ul
                className="usa-list--unstyled display-flex flex-column"
                style={{ gap: "1rem" }}
            >
                {edits?.map((edit) => (
                    <li key={edit.id}>
                        <ContractModificationEditCard edit={edit} />
                    </li>
                ))}
                {executeCards}
            </ul>
        );
    }

    // Only team members with an editing role can start one (the page itself requires it).
    let disabledReason = null;
    if (!isAgreementEditable || !canEditByRole) {
        disabledReason = "Only team members on this agreement can start a Contract Modification";
    } else if (isInReview) {
        disabledReason = "A Contract Modification is already in review for this agreement";
    } else if (isActiveContractModLocked) {
        disabledReason =
            "A Contract Modification can't start until this agreement's current Procurement Tracker is complete and its award is approved";
    }

    return (
        <section
            className="margin-bottom-6"
            data-cy="contract-modifications-section"
        >
            <h2 className="font-sans-lg">Contract Modifications</h2>
            <p className="font-sans-sm line-height-body-5 margin-bottom-3">
                After an agreement has been awarded, it will require a Contract Modification in order to make changes or
                to execute planned budget lines as-is. If edits have been made in OPS since the agreement was awarded,
                they will be displayed below as a reference. When you are ready to execute a modification, click Start
                Modification below.
            </p>
            {content && (
                <>
                    <h3 className="font-sans-3xs text-normal text-base-dark margin-top-0 margin-bottom-3">
                        Edits That Require a Contract Modification
                    </h3>
                    {content}
                </>
            )}
            <div className="display-flex flex-justify-end margin-top-8">
                {disabledReason ? (
                    // Focusable wrapper so keyboard users can reach the reason (a disabled button can't take focus).
                    <DisabledButtonWithTooltip
                        label={disabledReason}
                        tooltipMaxWidth="mobile-lg"
                        dataCy="start-modification-btn"
                    >
                        Start modification
                    </DisabledButtonWithTooltip>
                ) : (
                    <button
                        type="button"
                        className="usa-button"
                        data-cy="start-modification-btn"
                        onClick={() => navigate(`/agreements/${agreementId}/start-modification`)}
                    >
                        Start modification
                    </button>
                )}
            </div>
        </section>
    );
};

export default ContractModificationEdits;
