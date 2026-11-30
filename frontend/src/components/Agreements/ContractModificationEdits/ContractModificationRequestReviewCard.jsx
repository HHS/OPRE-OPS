import * as React from "react";
import useContractModificationReview from "../../../hooks/useContractModificationReview.hooks";
import { useGetUserDisplayNameFromId } from "../../../hooks/user.hooks";
import SimpleAlert from "../../UI/Alert/SimpleAlert";
import TextArea from "../../UI/Form/TextArea";
import ConfirmationModal from "../../UI/Modals/ConfirmationModal";
import ContractModificationEditCard from "./ContractModificationEditCard";
import ExecuteBudgetLineModCard from "./ExecuteBudgetLineModCard";

/**
 * @typedef {Object} ContractModificationBudgetLineSummary
 * @property {number} id
 * @property {string | null} line_description
 * @property {string | null} amount
 * @property {number | null} fiscal_year
 * @property {string | null} can_display_name
 */

/**
 * @typedef {Object} ContractModificationRequest
 * @property {number} id
 * @property {number} agreement_id
 * @property {string} requestor_notes
 * @property {import("./ContractModificationEditCard").ContractModificationEdit[]} edits
 * @property {number[]} budget_line_item_ids
 * @property {ContractModificationBudgetLineSummary[]} budget_line_items
 * @property {number} [created_by] - Who submitted the request; shown as "Requested by" on its execute cards.
 * @property {string} [created_on] - When the request was submitted.
 */

/**
 * The Division Director's Approve/Decline card for the agreement's in-review contract
 * modification (#1008), for viewers authorized to review it (`request.can_review`). Not rendered
 * for now: the Award & Modifications tab shows everyone the read-only "In Review" alert plus the
 * same `ExecuteBudgetLineModCard`s (OPS-1008 follow-up) until the review UI ships (#3331) — a lo-fi quick-approve
 * version of that review UI now lives on the For Review list instead (`ContractModificationReviewCard`,
 * #6546), sharing this card's approve/decline logic via `useContractModificationReview`.
 *
 * @component
 * @param {Object} props
 * @param {ContractModificationRequest} props.request
 * @returns {React.ReactElement}
 */
const ContractModificationRequestReviewCard = ({ request }) => {
    const { showModal, setShowModal, modalProps, handleReview, isSubmitDisabled, submitError } =
        useContractModificationReview(request);
    const [reviewerNotes, setReviewerNotes] = React.useState("");
    const requestedByName = useGetUserDisplayNameFromId(request.created_by);

    return (
        <div
            className="ops-card bg-base-lightest border-1px border-base-light radius-md padding-2 margin-bottom-3"
            data-cy="contract-modification-request-review-card"
        >
            <h3 className="margin-top-0 font-sans-sm">Contract Modification Pending Your Review</h3>
            {request.requestor_notes && (
                <p className="font-12px">
                    <strong>Submitter notes:</strong> {request.requestor_notes}
                </p>
            )}
            {(request.edits.length > 0 || request.budget_line_items?.length > 0) && (
                <ul
                    className="usa-list--unstyled display-flex flex-column"
                    style={{ gap: "1rem" }}
                >
                    {request.edits.map((edit) => (
                        <li key={edit.id}>
                            <ContractModificationEditCard edit={edit} />
                        </li>
                    ))}
                    {(request.budget_line_items ?? []).map((budgetLineItem) => (
                        <li key={`execute-${budgetLineItem.id}`}>
                            <ExecuteBudgetLineModCard
                                budgetLineId={budgetLineItem.id}
                                amount={budgetLineItem.amount}
                                requestedByName={requestedByName}
                                requestedOn={request.created_on}
                                inReview={true}
                            />
                        </li>
                    ))}
                </ul>
            )}
            <div className="margin-top-2">
                <TextArea
                    name="contract-modification-reviewer-notes"
                    label="Notes (optional)"
                    maxLength={150}
                    value={reviewerNotes}
                    onChange={(_name, value) => setReviewerNotes(value)}
                />
            </div>
            {submitError && (
                <SimpleAlert
                    type="error"
                    heading="Error"
                    message={submitError}
                    headingLevel={4}
                />
            )}
            <div className="display-flex flex-justify-end margin-top-2">
                <button
                    className="usa-button usa-button--outline margin-right-2"
                    onClick={() => handleReview("DECLINE", reviewerNotes)}
                    disabled={isSubmitDisabled}
                    data-cy="decline-contract-modification-btn"
                >
                    Decline
                </button>
                <button
                    className="usa-button"
                    onClick={() => handleReview("APPROVE", reviewerNotes)}
                    disabled={isSubmitDisabled}
                    data-cy="approve-contract-modification-btn"
                >
                    Approve
                </button>
            </div>
            {showModal && (
                <ConfirmationModal
                    heading={modalProps.heading}
                    setShowModal={setShowModal}
                    actionButtonText={modalProps.actionButtonText}
                    handleConfirm={modalProps.handleConfirm}
                />
            )}
        </div>
    );
};

export default ContractModificationRequestReviewCard;
