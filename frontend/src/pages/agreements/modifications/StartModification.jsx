import React from "react";
import { useNavigate, useParams } from "react-router-dom";
import App from "../../../App";
import AgreementBLIAccordion from "../../../components/Agreements/AgreementBLIAccordion";
import AgreementCANReviewAccordion from "../../../components/Agreements/AgreementCANReviewAccordion";
import AgreementMetaAccordion from "../../../components/Agreements/AgreementMetaAccordion";
import ContractModificationEditCard from "../../../components/Agreements/ContractModificationEdits/ContractModificationEditCard";
import ExecuteBudgetLineModCard from "../../../components/Agreements/ContractModificationEdits/ExecuteBudgetLineModCard";
import ModificationDocumentUploads from "../../../components/Agreements/ModificationDocumentUploads";
import AgreementBLIReviewTable from "../../../components/BudgetLineItems/BLIReviewTable";
import ServicesComponentAccordion from "../../../components/ServicesComponents/ServicesComponentAccordion";
import Accordion from "../../../components/UI/Accordion";
import SimpleAlert from "../../../components/UI/Alert/SimpleAlert";
import TextArea from "../../../components/UI/Form/TextArea";
import ConfirmationModal from "../../../components/UI/Modals/ConfirmationModal";
import PageHeader from "../../../components/UI/PageHeader";
import DisabledButtonWithTooltip from "../../../components/UI/Button/DisabledButtonWithTooltip";
import {
    findDescription,
    findIfOptional,
    findPeriodEnd,
    findPeriodStart
} from "../../../helpers/servicesComponent.helpers";
import { convertCodeForDisplay } from "../../../helpers/utils";
import { useGetLoggedInUserFullName } from "../../../hooks/user.hooks";
import { AgreementType } from "../agreements.constants";
import { actionOptions, selectedAction } from "../review/ReviewAgreement.constants";
import useStartModification from "./StartModification.hooks";

const CAN_REVIEW_INSTRUCTIONS =
    "The budget lines you are executing are using funds from the CANs displayed below. If you have not selected any budget lines, there will be no CANs to review.";

/**
 * @component - Start a Contract Modification (#3268, #3269): review the edits that require a
 * modification (Modified LOE edits and Admin Changes such as a COR change), pick Planned budget
 * lines to execute, and send it to approval.
 * @returns {React.ReactElement}
 */
export const StartModification = () => {
    const agreementId = Number(useParams()?.id);
    const navigate = useNavigate();
    const requestedByName = useGetLoggedInUserFullName();
    const {
        agreement,
        errorAgreement,
        isPageReady,
        canStartModification,
        servicesComponents,
        edits,
        groupedBudgetLinesByServicesComponent,
        selectedBudgetLines,
        handleSelectBLI,
        toggleSelectActionableBLIs,
        toggleStates,
        setToggleStates,
        afterApproval,
        setAfterApproval,
        notes,
        setNotes,
        isSubmissionReady,
        handleSendToApproval,
        awardRecord,
        awardTotal,
        projectOfficerName,
        alternateProjectOfficerName,
        showModal,
        setShowModal,
        handleCancel,
        confirmCancel
    } = useStartModification(agreementId);

    React.useEffect(() => {
        if (!isPageReady) return;
        if (errorAgreement || (agreement && !agreement._meta?.isEditable)) {
            navigate("/error");
        } else if (agreement && !canStartModification) {
            navigate(`/agreements/${agreementId}/award-modifications`);
        }
    }, [isPageReady, errorAgreement, agreement, canStartModification, agreementId, navigate]);

    if (!isPageReady) {
        return (
            <App breadCrumbName="Start Modification">
                <h1>Loading...</h1>
            </App>
        );
    }

    const showCLINColumn = agreement?.agreement_type === AgreementType.CONTRACT;

    return (
        <App breadCrumbName="Start Modification">
            {showModal && (
                <ConfirmationModal
                    heading="Are you sure you want to cancel this contract modification? Your changes will not be saved."
                    setShowModal={setShowModal}
                    actionButtonText="Cancel Modification"
                    secondaryButtonText="Continue Editing"
                    handleConfirm={confirmCancel}
                />
            )}
            <PageHeader
                title="Start Modification"
                subTitle={agreement?.name}
            />
            <SimpleAlert
                type="warning"
                heading="Procurement Tracker Support Is Incomplete"
                message="You can start a Modification and send it for Division Director approval, but you can’t complete procurement steps until the Procurement Tracker for Modifications is available."
                isClosable={false}
                headingLevel={2}
            />
            <Accordion
                heading="Review Contract Modifications"
                level={2}
            >
                <p>
                    This is a list of changes you have made on the agreement that should be included in the Contract
                    Modification. If this Modification should include additional changes that are not listed, please
                    describe those changes in the Notes section below.
                </p>
                <ul
                    className="usa-list--unstyled display-flex flex-column"
                    style={{ gap: "1rem" }}
                    data-cy="mod-review-changes"
                >
                    {edits.map((edit) => (
                        <li key={edit.id}>
                            <ContractModificationEditCard edit={edit} />
                        </li>
                    ))}
                    {selectedBudgetLines.map((budgetLine) => (
                        <li key={`execute-${budgetLine.id}`}>
                            {/* "Requested by" is whoever is starting this modification right now, not the budget
                                line's own `created_by` -- selecting a line to execute is a request made at
                                submission time, by the current user, not an edit the line's original author made. */}
                            {/* amount, not total: the post-submission cards on the Award & Modifications
                                tab only ever have the fee-exclusive amount available (no fees field on
                                ContractModificationBudgetLineSummarySchema), so this preview must match
                                that, not the fee-inclusive total, or the figure would change between here
                                and the request being in review for the same budget line. */}
                            <ExecuteBudgetLineModCard
                                budgetLineId={budgetLine.id}
                                amount={budgetLine.amount}
                                requestedByName={requestedByName}
                                requestedOn={budgetLine.date_needed}
                            />
                        </li>
                    ))}
                </ul>
            </Accordion>
            <AgreementMetaAccordion
                agreement={agreement}
                instructions="Please review the agreement details below."
                projectOfficerName={projectOfficerName}
                alternateProjectOfficerName={alternateProjectOfficerName}
                convertCodeForDisplay={convertCodeForDisplay}
                isAgreementAwarded={true}
                awardRecord={awardRecord}
                awardTotal={awardTotal}
            />
            <AgreementBLIAccordion
                title="Select Budget Lines (if applicable)"
                instructions="Select the budget lines you’d like to execute for this modification. These budget lines will change to Executing Status after the Modification is approved by your Division Director. If you don’t need to Execute a Budget Line for this Modification, you can skip selecting budget lines and proceed to Upload Documents."
                budgetLineItems={selectedBudgetLines}
                agreement={agreement}
                afterApproval={afterApproval}
                setAfterApproval={setAfterApproval}
                action={selectedAction.PLANNED_TO_EXECUTING}
            >
                {groupedBudgetLinesByServicesComponent.map((group, index) => {
                    const scLabel = group.serviceComponentGroupingLabel || group.servicesComponentNumber;
                    return (
                        <ServicesComponentAccordion
                            key={`${group.servicesComponentNumber}-${index}`}
                            servicesComponentNumber={group.servicesComponentNumber}
                            serviceComponentGroupingLabel={group.serviceComponentGroupingLabel}
                            withMetadata={true}
                            periodStart={findPeriodStart(servicesComponents, scLabel)}
                            periodEnd={findPeriodEnd(servicesComponents, scLabel)}
                            description={findDescription(servicesComponents, scLabel)}
                            optional={findIfOptional(servicesComponents, scLabel)}
                            serviceRequirementType={agreement?.service_requirement_type}
                        >
                            {group.budgetLines.length > 0 ? (
                                <AgreementBLIReviewTable
                                    readOnly={false}
                                    budgetLines={group.budgetLines}
                                    isReviewMode={true}
                                    setSelectedBLIs={handleSelectBLI}
                                    toggleSelectActionableBLIs={() =>
                                        toggleSelectActionableBLIs(group.servicesComponentNumber)
                                    }
                                    mainToggleSelected={toggleStates[group.servicesComponentNumber] || false}
                                    setMainToggleSelected={(newState) =>
                                        setToggleStates((prev) => ({
                                            ...prev,
                                            [group.servicesComponentNumber]: newState
                                        }))
                                    }
                                    servicesComponentNumber={group.servicesComponentNumber}
                                    action={actionOptions.CHANGE_PLANNED_TO_EXECUTING}
                                    clin={{ showColumn: showCLINColumn, readOnly: true }}
                                />
                            ) : (
                                <p className="text-center margin-y-7">
                                    You have not added any budget lines to this services component yet.
                                </p>
                            )}
                        </ServicesComponentAccordion>
                    );
                })}
            </AgreementBLIAccordion>
            {selectedBudgetLines.length > 0 ? (
                <AgreementCANReviewAccordion
                    instructions={CAN_REVIEW_INSTRUCTIONS}
                    selectedBudgetLines={selectedBudgetLines}
                    afterApproval={afterApproval}
                    setAfterApproval={setAfterApproval}
                    action={selectedAction.PLANNED_TO_EXECUTING}
                    changeRequestType={agreement?.change_request_type}
                />
            ) : (
                // The shared accordion says "The budget lines you selected do not have a CAN." when
                // nothing is selected, which is wrong here: selecting budget lines is optional.
                <Accordion
                    heading="Review CANs"
                    level={2}
                >
                    <p>{CAN_REVIEW_INSTRUCTIONS}</p>
                </Accordion>
            )}
            <Accordion
                heading="Upload Documents"
                level={2}
            >
                <p>
                    Please coordinate documents related to modification via email until upload documents have been
                    developed in OPS.
                </p>
                <ModificationDocumentUploads />
            </Accordion>
            <Accordion
                heading="Notes"
                level={2}
            >
                <p>Notes can be shared between the Submitter and Reviewer, if needed.</p>
                <TextArea
                    name="submitter-notes"
                    label="Notes (optional)"
                    maxLength={150}
                    value={notes}
                    onChange={(name, value) => setNotes(value)}
                />
            </Accordion>
            <div className="grid-row flex-justify-end margin-top-1">
                <button
                    type="button"
                    className="usa-button usa-button--unstyled margin-right-2"
                    data-cy="cancel-modification-btn"
                    onClick={handleCancel}
                >
                    Cancel
                </button>
                {isSubmissionReady ? (
                    <button
                        type="button"
                        className="usa-button"
                        data-cy="send-to-approval-btn"
                        onClick={handleSendToApproval}
                    >
                        Send to Approval
                    </button>
                ) : (
                    <DisabledButtonWithTooltip
                        label="Select a budget line to execute, or make an edit that requires a contract modification"
                        dataCy="send-to-approval-btn"
                    >
                        Send to Approval
                    </DisabledButtonWithTooltip>
                )}
            </div>
        </App>
    );
};

export default StartModification;
