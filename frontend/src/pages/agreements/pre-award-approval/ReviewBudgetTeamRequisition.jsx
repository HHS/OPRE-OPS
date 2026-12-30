import { useParams } from "react-router-dom";
import App from "../../../App";
import PageHeader from "../../../components/UI/PageHeader";
import AgreementMetaAccordion from "../../../components/Agreements/AgreementMetaAccordion";
import AgreementCANReviewAccordion from "../../../components/Agreements/AgreementCANReviewAccordion";
import Accordion from "../../../components/UI/Accordion";
import SimpleAlert from "../../../components/UI/Alert/SimpleAlert";
import { convertCodeForDisplay, formatDateToMonthDayYear } from "../../../helpers/utils";
import { getAgreementDisplayName } from "../../../helpers/agreement.helpers";
import icons from "../../../uswds/img/sprite.svg";
import { BudgetLinesReviewAccordion } from "./BudgetLinesReviewAccordion";
import FileUploadButton from "../../../components/UI/Button/FileUploadButton";
import SaveChangesAndExitModal from "../../../components/UI/Modals/SaveChangesAndExitModal";
import useReviewBudgetTeamRequisition from "./ReviewBudgetTeamRequisition.hooks";
import { agreementCrumb } from "../../../helpers/breadcrumb.helpers";

/**
 * @component - Budget Team Requisition Review page with full functionality
 * Phase 4: Form fields enabled with validation and submission
 * @returns {React.ReactElement} - The rendered component
 */
export const ReviewBudgetTeamRequisition = () => {
    const { id } = useParams();
    const agreementId = Number(id);

    const {
        agreement,
        isContractMod,
        isLoading,
        executingBudgetLines,
        executingTotal,
        projectOfficerName,
        alternateProjectOfficerName,
        servicesComponents,
        grantNumbers,
        groupedExecutingBudgetLinesByServicesComponent,
        preAwardMemoDocuments,
        requestorNotes,
        reviewerNotes,
        preAwardRequestorName,
        preAwardApprovalRequestedDate,
        requisitionNumber,
        setRequisitionNumber,
        requisitionDate,
        handleDateChange,
        requisitionDateError,
        attestationChecked,
        setAttestationChecked,
        MemoizedDatePicker,
        showModal,
        setShowModal,
        modalProps,
        isSubmitting,
        submitError,
        setSubmitError,
        handleApprove,
        handleSaveDraft,
        handleCancel,
        isFormValid,
        hasPermission,
        approvalAlreadyProcessed,
        canSaveDraft
    } = useReviewBudgetTeamRequisition(agreementId);

    if (isLoading) {
        return <p>Loading...</p>;
    }

    if (!hasPermission) {
        return (
            <App
                breadCrumbName="Pre-Award Requisition"
                breadCrumbParent={agreementCrumb(agreement)}
            >
                <SimpleAlert
                    type="error"
                    heading="Access Denied"
                    message="You do not have permission to review this pre-award requisition request."
                    headingLevel={2}
                />
            </App>
        );
    }

    return (
        <App
            breadCrumbName="Pre-Award Requisition"
            breadCrumbParent={agreementCrumb(agreement)}
        >
            <PageHeader
                title="Pre-Award Requisition"
                subTitle={getAgreementDisplayName(agreement)}
            />

            {/* A contract mod has no Final Consensus Memo at Pre-Award: a full mod sends it at Evaluation, and an
                As-Is mod has none (OPS-6513). */}
            {isContractMod ? (
                <p className="margin-y-3">
                    Review the agreement details below. This agreement has been approved by the Division Director for
                    Pre-Award. Complete the Requisition Request outside of OPS and then enter the Requisition # and Date
                    below.
                </p>
            ) : (
                <p className="margin-y-3">
                    Review the agreement details and Final Consensus Memo attached below. This agreement has been
                    approved by the Division Director for Pre-Award. After the Budget Team completes the requisition,
                    the COR will upload the Final Consensus Memo to the HHS Consolidated Acquisition Solution (HCAS).
                    Complete the Requisition Request outside of OPS and then enter the Requisition # and Date below.
                </p>
            )}

            {submitError && (
                <SimpleAlert
                    type="error"
                    heading="Submission Error"
                    message={submitError}
                    isClosable={true}
                    setIsAlertVisible={(visible) => {
                        if (!visible) setSubmitError("");
                    }}
                    headingLevel={2}
                />
            )}

            {approvalAlreadyProcessed && (
                <SimpleAlert
                    type="info"
                    heading="Already Processed"
                    message="This budget team requisition has already been processed."
                    isClosable={false}
                    headingLevel={2}
                />
            )}

            {/* Agreement Details */}
            <AgreementMetaAccordion
                agreement={agreement}
                projectOfficerName={projectOfficerName}
                alternateProjectOfficerName={alternateProjectOfficerName}
                convertCodeForDisplay={convertCodeForDisplay}
                instructions="Please review the agreement details below to ensure everything is up to date."
                changeRequestType={agreement?.change_request_type}
            />

            {/* Budget Lines and Executing Total (only budget lines in Executing status are
                relevant to the requisition, so limit the review to those) */}
            <BudgetLinesReviewAccordion
                budgetLineItems={executingBudgetLines}
                showCLINColumn={isContractMod}
                clinReadOnly={isContractMod}
                agreement={agreement}
                servicesComponents={servicesComponents}
                groupedBudgetLines={groupedExecutingBudgetLinesByServicesComponent}
                totalGrantNumbers={(grantNumbers ?? []).length}
                executingTotal={executingTotal}
            />

            {/* CAN Impact */}
            <AgreementCANReviewAccordion
                instructions="The budget lines on this agreement have allocated funds from the CANs displayed below. Review to confirm everything looks good and click on each CAN to view more details."
                selectedBudgetLines={executingBudgetLines}
                afterApproval={false}
                setAfterApproval={() => {}}
                action=""
                changeRequestType=""
            />

            {/* Review Final Consensus Memo */}
            {!isContractMod && (
                <Accordion
                    heading="Review Final Consensus Memo"
                    level={2}
                >
                    <p>Please review the Final Consensus Memo below to ensure everything is up to date.</p>

                    {preAwardMemoDocuments && preAwardMemoDocuments.length > 0 ? (
                        preAwardMemoDocuments.map((/** @type {any} */ doc) => (
                            <div
                                key={doc.id}
                                className="bg-base-lightest border-1px border-base-light padding-3 margin-top-3"
                                style={{
                                    maxWidth: "540px",
                                    display: "flex",
                                    justifyContent: "space-between",
                                    alignItems: "center"
                                }}
                            >
                                <div style={{ flexGrow: 1 }}>
                                    <div style={{ fontSize: "0.875rem", color: "#757575", marginBottom: "0.5rem" }}>
                                        Final Consensus Memo
                                    </div>
                                    <div
                                        className="text-bold"
                                        style={{ marginBottom: "0.25rem" }}
                                    >
                                        {doc.document_name}
                                    </div>
                                    <div style={{ fontSize: "0.875rem", color: "#757575" }}>
                                        Uploaded by {preAwardRequestorName || "Team Member"} on{" "}
                                        {formatDateToMonthDayYear(preAwardApprovalRequestedDate) || "Unknown Date"}{" "}
                                        {doc.document_size} MB
                                    </div>
                                </div>
                                <button
                                    type="button"
                                    className="usa-button--unstyled"
                                    style={{ padding: "0.5rem", cursor: "not-allowed", opacity: 0.5 }}
                                    title="Download not yet available"
                                    aria-label={`Download ${doc.document_name} (not yet available)`}
                                    disabled
                                >
                                    <svg
                                        className="usa-icon"
                                        aria-hidden="true"
                                        focusable="false"
                                        style={{ fill: "#757575", width: "24px", height: "24px" }}
                                    >
                                        <use href={`${icons}#file_download`}></use>
                                    </svg>
                                </button>
                            </div>
                        ))
                    ) : (
                        <div className="margin-top-3">
                            <FileUploadButton
                                id="consensus-memo-download"
                                variant="download"
                                label="Final Consensus Memo"
                                disabled={true}
                                disabledTooltip="Upload Documents is coming soon! For now, please review within the OPRE preferred tool to share documents"
                                buttonText="Download File"
                            />
                        </div>
                    )}
                </Accordion>
            )}

            {/* Enter Requisition Information */}
            <Accordion
                heading="Enter Requisition Information"
                level={2}
            >
                <p>Complete the requisition outside of OPS and then enter the requisition information below.</p>

                <div className="grid-row grid-gap margin-top-3">
                    <div className="grid-col-4 margin-top-3">
                        <label
                            className="usa-label margin-top-3"
                            htmlFor="requisition-number"
                        >
                            Requisition #
                        </label>
                        <input
                            id="requisition-number"
                            name="requisition-number"
                            className="usa-input"
                            value={requisitionNumber}
                            onChange={(e) => setRequisitionNumber(e.target.value)}
                            maxLength={100}
                            disabled={isSubmitting || approvalAlreadyProcessed}
                            required
                            aria-required="true"
                        />
                    </div>

                    <div className="grid-col-4">
                        <MemoizedDatePicker
                            id="requisition-date"
                            name="requisitionDate"
                            label="Requisition Approval Date"
                            hint="mm/dd/yyyy"
                            value={requisitionDate}
                            onChange={handleDateChange}
                            isDisabled={isSubmitting || approvalAlreadyProcessed}
                            messages={requisitionDateError}
                            isRequiredNoShow={true}
                        />
                    </div>
                </div>
            </Accordion>

            {/* Notes Section (Read-Only) */}
            <Accordion
                heading="Notes"
                level={2}
            >
                <p className="margin-bottom-5">Notes can be shared between the Submitter and Reviewer, if needed.</p>

                <div className="grid-row grid-gap">
                    <div className="grid-col-6">
                        <h3 className="font-sans-lg text-semibold margin-bottom-3">Submitter&apos;s Notes</h3>
                        <div style={{ whiteSpace: "pre-wrap" }}>{requestorNotes || "No notes provided"}</div>
                    </div>

                    <div className="grid-col-6">
                        <h3 className="font-sans-lg text-semibold margin-bottom-3">Division Director Notes</h3>
                        <div style={{ whiteSpace: "pre-wrap" }}>{reviewerNotes || "No notes provided"}</div>
                    </div>
                </div>
            </Accordion>

            {/* Attestation Checkbox */}
            <div className="margin-top-2">
                <div className="usa-checkbox">
                    <input
                        className="usa-checkbox__input"
                        id="attestation"
                        type="checkbox"
                        name="attestation"
                        checked={attestationChecked}
                        onChange={(e) => setAttestationChecked(e.target.checked)}
                        disabled={isSubmitting || approvalAlreadyProcessed}
                    />
                    <label
                        className="usa-checkbox__label"
                        htmlFor="attestation"
                    >
                        {isContractMod
                            ? "I understand that approving Pre-Award Requisition means the requisition has been submitted outside of OPS"
                            : "I understand that approving Pre-Award Requisition means the requisition has been submitted outside of OPS and the Final Consensus Memo can be sent to the Procurement Shop"}
                    </label>
                </div>
            </div>

            {/* Action Buttons */}
            <div className="grid-row flex-justify-end margin-top-8 margin-bottom-8">
                <button
                    className="usa-button usa-button--unstyled margin-right-2"
                    type="button"
                    onClick={handleCancel}
                    disabled={isSubmitting}
                    data-cy="cancel-requisition-btn"
                >
                    Cancel
                </button>

                {/* Save Draft Button */}
                <button
                    className="usa-button usa-button--outline margin-right-2"
                    type="button"
                    onClick={() => handleSaveDraft()}
                    disabled={isSubmitting || approvalAlreadyProcessed || !canSaveDraft}
                    data-cy="save-draft-btn"
                >
                    Save Draft
                </button>

                <button
                    className="usa-button"
                    type="button"
                    onClick={handleApprove}
                    disabled={isSubmitting || !isFormValid() || approvalAlreadyProcessed}
                    data-cy="approve-requisition-btn"
                >
                    {isSubmitting ? "Submitting..." : "Approve Pre-Award Requisition"}
                </button>
            </div>

            {/* Confirmation Modal */}
            {showModal && (
                <SaveChangesAndExitModal
                    heading={modalProps.heading}
                    description={modalProps.description}
                    setShowModal={setShowModal}
                    actionButtonText={modalProps.actionButtonText}
                    secondaryButtonText={modalProps.secondaryButtonText}
                    handleConfirm={modalProps.handleConfirm}
                    handleSecondary={modalProps.handleSecondary}
                    closeModal={modalProps.closeModal || (() => setShowModal(false))}
                />
            )}
        </App>
    );
};

export default ReviewBudgetTeamRequisition;
