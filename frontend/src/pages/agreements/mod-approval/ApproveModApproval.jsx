import { useParams } from "react-router-dom";
import App from "../../../App";
import PageHeader from "../../../components/UI/PageHeader";
import AgreementMetaAccordion from "../../../components/Agreements/AgreementMetaAccordion";
import AgreementCANReviewAccordion from "../../../components/Agreements/AgreementCANReviewAccordion";
import ContractModificationEditCard from "../../../components/Agreements/ContractModificationEdits/ContractModificationEditCard";
import ExecuteBudgetLineModCard from "../../../components/Agreements/ContractModificationEdits/ExecuteBudgetLineModCard";
import Accordion from "../../../components/UI/Accordion";
import TextArea from "../../../components/UI/Form/TextArea";
import SimpleAlert from "../../../components/UI/Alert/SimpleAlert";
import ConfirmationModal from "../../../components/UI/Modals/ConfirmationModal";
import { convertCodeForDisplay } from "../../../helpers/utils";
import { getAgreementDisplayName } from "../../../helpers/agreement.helpers";
import { agreementCrumb } from "../../../helpers/breadcrumb.helpers";
import useApproveModApproval from "./ApproveModApproval.hooks";
import { BudgetLinesReviewAccordion } from "../pre-award-approval/BudgetLinesReviewAccordion";

/**
 * @component - The Division Director's Mod Approval review page (OPS-6489): one dedicated page
 * for every Contract Modification Request type (Modified LOE, Admin/COR, As-Is, De-obligation)
 * -- they all render the same generic layout for now. Reached from the For Review list's
 * "Review agreement" link.
 * @returns {React.ReactElement}
 */
export const ApproveModApproval = () => {
    const { id } = useParams();
    const agreementId = Number(id);

    const {
        agreement,
        isLoading,
        request,
        hasPermission,
        awardRecord,
        awardTotal,
        allBudgetLines,
        servicesComponents,
        groupedBudgetLinesByServicesComponent,
        totalGrantNumbers,
        executingTotal,
        showCLINColumn,
        highlightedFieldByBudgetLineId,
        projectOfficerName,
        alternateProjectOfficerName,
        requestorName,
        reviewerNotes,
        setReviewerNotes,
        showModal,
        setShowModal,
        modalProps,
        handleApprove,
        handleDecline,
        handleCancel,
        isSubmitDisabled,
        submitError
    } = useApproveModApproval(agreementId);

    if (isLoading) {
        return <p>Loading...</p>;
    }

    if (!request || !hasPermission) {
        return (
            <App
                breadCrumbName="Modification Approval"
                breadCrumbParent={agreementCrumb(agreement)}
            >
                <SimpleAlert
                    type="error"
                    heading={request ? "Access Denied" : "Nothing to Review"}
                    message={
                        request
                            ? "You do not have permission to review this contract modification."
                            : "There is no contract modification currently awaiting review on this agreement."
                    }
                    headingLevel={2}
                />
            </App>
        );
    }

    return (
        <App
            breadCrumbName="Modification Approval"
            breadCrumbParent={agreementCrumb(agreement)}
        >
            <PageHeader
                title="Modification Approval"
                subTitle={getAgreementDisplayName(agreement)}
            />

            <p className="margin-y-3">
                Review the agreement details and confirm that the CLINs have been entered correctly and that all the
                agreement details match the modification exactly. Make any final edits, as needed.
            </p>

            {/* Review Contract Modification */}
            <Accordion
                heading="Review Contract Modification"
                level={2}
            >
                <p>Please review the requested modification below.</p>
                {(request.edits.length > 0 || request.budget_line_items?.length > 0) && (
                    <ul
                        className="usa-list--unstyled display-flex flex-column margin-top-3"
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
                                    requestedByName={requestorName}
                                    requestedOn={request.created_on}
                                />
                            </li>
                        ))}
                    </ul>
                )}
            </Accordion>

            {/* Agreement Details */}
            <AgreementMetaAccordion
                agreement={agreement}
                projectOfficerName={projectOfficerName}
                alternateProjectOfficerName={alternateProjectOfficerName}
                convertCodeForDisplay={convertCodeForDisplay}
                instructions="Please review the agreement details below."
                changeRequestType=""
                isAgreementAwarded={true}
                awardRecord={awardRecord}
                awardTotal={awardTotal}
            />

            {/* Budget Lines and Executing Total */}
            <BudgetLinesReviewAccordion
                budgetLineItems={allBudgetLines}
                agreement={agreement}
                servicesComponents={servicesComponents}
                groupedBudgetLines={groupedBudgetLinesByServicesComponent}
                totalGrantNumbers={totalGrantNumbers}
                executingTotal={executingTotal}
                showCLINColumn={showCLINColumn}
                clinReadOnly={true}
                highlightedFieldByBudgetLineId={highlightedFieldByBudgetLineId}
                // executingTotal (see the hook) is this request's own selected-to-execute lines,
                // not every Executing-status line on the agreement -- unlike the award/pre-award
                // approval pages, which show the latter. The shared accordion's default copy
                // describes that agreement-wide total, so it's always overridden here to describe
                // what this page actually totals; a pure de-obligation (or Admin/COR-only)
                // request has nothing to execute, so budget_line_items is always empty then.
                executingTotalInstructions={
                    request?.budget_line_items?.length
                        ? "Review the total of the budget lines this modification will move from Planned to Executing. This will be the amount of the Requisition Request from the Budget Team."
                        : "This modification does not move any budget lines from Planned to Executing."
                }
            />

            {/* CAN Impact */}
            <AgreementCANReviewAccordion
                instructions="The budget lines on this agreement have allocated funds from the CANs displayed below. Review to confirm everything looks good."
                selectedBudgetLines={allBudgetLines}
                afterApproval={false}
                setAfterApproval={() => {}}
                action=""
                changeRequestType=""
            />

            {/* Notes Section */}
            <Accordion
                heading="Notes"
                level={2}
            >
                <p>Notes can be shared between the Submitter and Reviewer, if needed.</p>

                {request.requestor_notes && (
                    <section className="margin-top-4">
                        <h3 className="font-sans-lg text-bold margin-0">Submitter&apos;s Notes</h3>
                        <p
                            className="font-12px text-semibold margin-top-4 margin-bottom-0"
                            // overflowWrap: a pasted URL or other long unbroken string still wraps (WCAG 1.4.10).
                            style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere", maxWidth: "25rem" }}
                        >
                            {request.requestor_notes}
                        </p>
                    </section>
                )}

                <section className={request.requestor_notes ? "margin-top-6" : "margin-top-4"}>
                    {/* margin-bottom-1 + the text area's own 24px top margin = Figma's 32px. */}
                    <h3 className="font-sans-lg text-bold margin-top-0 margin-bottom-1">Reviewer&apos;s Notes</h3>
                    <TextArea
                        name="reviewer-notes"
                        label="Notes (optional)"
                        maxLength={150}
                        value={reviewerNotes}
                        onChange={(_name, value) => setReviewerNotes(value)}
                        textAreaStyle={{ height: "8.5rem", maxWidth: "40rem" }}
                    />
                </section>
            </Accordion>

            {submitError && (
                <SimpleAlert
                    type="error"
                    heading="Action Failed"
                    message={submitError}
                    headingLevel={2}
                />
            )}

            {/* Action Buttons */}
            <div className="grid-row flex-justify-end margin-top-8 margin-bottom-8">
                <button
                    className="usa-button usa-button--unstyled margin-right-2"
                    onClick={handleCancel}
                    disabled={isSubmitDisabled}
                    data-cy="cancel-mod-approval-btn"
                >
                    Cancel
                </button>

                <button
                    className="usa-button usa-button--outline margin-right-2"
                    onClick={handleDecline}
                    disabled={isSubmitDisabled}
                    data-cy="decline-mod-approval-btn"
                >
                    Decline
                </button>

                <button
                    className="usa-button"
                    onClick={handleApprove}
                    disabled={isSubmitDisabled}
                    data-cy="approve-mod-approval-btn"
                >
                    Approve modification
                </button>
            </div>

            {showModal && (
                <ConfirmationModal
                    heading={modalProps.heading}
                    setShowModal={setShowModal}
                    actionButtonText={modalProps.actionButtonText}
                    secondaryButtonText={modalProps.secondaryButtonText}
                    handleConfirm={modalProps.handleConfirm}
                />
            )}
        </App>
    );
};
