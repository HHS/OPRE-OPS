import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
    useGetAgreementAwardHistoryByIdQuery,
    useGetAgreementByIdQuery,
    useGetAgreementContractModificationsByIdQuery,
    useGetGrantNumbersListQuery,
    useGetServicesComponentsListQuery
} from "../../../api/opsAPI";
import { getAgreementTotalCardValues } from "../../../components/Agreements/AgreementBLIAccordion/AgreementBLIAccordion.helpers";
import { budgetLinesTotal, groupByGrantNumber, groupByServicesComponent } from "../../../helpers/budgetLines.helpers";
import useGetUserFullNameFromId from "../../../hooks/user.hooks";
import useContractModificationReview from "../../../hooks/useContractModificationReview.hooks";
import { AgreementType } from "../agreements.constants";

const MODIFIED_LOE_STATUS_FIELD = "status";
// With no award record yet the award fields still show, as TBD, so they don't silently go
// missing (matches StartModification.hooks.js's own EMPTY_AWARD_RECORD).
const EMPTY_AWARD_RECORD = {};

/**
 * A mod's changed field per budget line id (OPS-6489): "status" for a Planned<->Executing
 * status edit, "amount" for a de-obligation -- the two cells the Mod Approval page's budget
 * lines table highlights (see BLIReviewRow's `highlightedField`). Other edit fields (CAN,
 * Obligate By, Services Component changes, COR changes) aren't tied to a single highlightable
 * table cell, so they're left alone here -- they're still shown in full on the "Review Contract
 * Modification" edit cards above the table.
 * @param {any[]} edits
 * @returns {Object.<number, "status"|"amount">}
 */
const buildHighlightedFieldByBudgetLineId = (edits) => {
    /** @type {Object.<number, "status"|"amount">} */
    const highlighted = {};
    for (const edit of edits ?? []) {
        if (edit.budget_line_item_id == null) continue;
        if (edit.modification_type === "DE_OBLIGATION") {
            highlighted[edit.budget_line_item_id] = "amount";
        } else if (edit.field === MODIFIED_LOE_STATUS_FIELD) {
            highlighted[edit.budget_line_item_id] = "status";
        }
    }
    return highlighted;
};

/**
 * Data and actions for the Mod Approval review page (OPS-6489): the single dedicated review
 * page for every Contract Modification Request type (Modified LOE, Admin/COR, As-Is, and
 * De-obligation) -- they all render the same generic layout for now.
 * @param {number} agreementId
 */
export default function useApproveModApproval(agreementId) {
    const navigate = useNavigate();

    const { data: agreement, isLoading: isLoadingAgreement } = useGetAgreementByIdQuery(agreementId, {
        skip: !agreementId,
        refetchOnMountOrArgChange: true
    });
    const { data: servicesComponents } = useGetServicesComponentsListQuery(agreementId, { skip: !agreementId });
    const { data: grantNumbers } = useGetGrantNumbersListQuery(agreementId, { skip: !agreementId });
    const { data: modificationRequests = [], isLoading: isLoadingRequests } =
        useGetAgreementContractModificationsByIdQuery(agreementId, {
            skip: !agreementId,
            refetchOnMountOrArgChange: true
        });
    // The original award (not a modification) for the agreement details, same as
    // StartModification.jsx's own "Agreement Details" section (#3269). Not awardHistory[0]: the
    // API's own oldest-first sort puts an undated record last (OPS-6489's synthesized Pending
    // de-obligation record always has a real date, so it would otherwise sort before an undated
    // initial award), so index 0 isn't reliably the award (OPS-6489 follow-up review finding).
    const { data: awardHistory = [], isLoading: isLoadingAwardHistory } = useGetAgreementAwardHistoryByIdQuery(
        agreementId,
        { skip: !agreementId }
    );
    const awardRecord = awardHistory.find((record) => !record.is_modification) ?? EMPTY_AWARD_RECORD;

    const request = useMemo(
        () => modificationRequests.find((modRequest) => modRequest.status === "IN_REVIEW"),
        [modificationRequests]
    );

    const isGrant = agreement?.agreement_type === AgreementType.GRANT;
    // CLIN column is contract-only and only meaningful once the agreement is awarded (matches
    // ReviewAgreement.jsx's Award & Modifications tab, the Figma "Mod Approval" frame's own BLI
    // table columns).
    const showCLINColumn = Boolean(agreement?.is_awarded) && agreement?.agreement_type === AgreementType.CONTRACT;
    const allBudgetLines = useMemo(() => agreement?.budget_line_items ?? [], [agreement?.budget_line_items]);
    const groupedBudgetLinesByServicesComponent = useMemo(
        () =>
            isGrant
                ? groupByGrantNumber(allBudgetLines, grantNumbers ?? [])
                : groupByServicesComponent(allBudgetLines, servicesComponents || []),
        [isGrant, allBudgetLines, grantNumbers, servicesComponents]
    );
    // The lines this request would move from Planned to Executing -- not every IN_EXECUTION
    // line on the agreement, which is what the award/pre-award approval pages show instead.
    const executingTotal = useMemo(() => budgetLinesTotal(request?.budget_line_items ?? []), [request]);
    // Award Total in the agreement details is the Agreement Total card's total, afterApproval
    // false the same way the CAN Impact section below already treats this page (nothing here is
    // mid-approval yet) -- matches StartModification.hooks.js's own awardTotal (#3269).
    const awardTotal = useMemo(
        () => (agreement ? getAgreementTotalCardValues(agreement, [], false).total : null),
        [agreement]
    );

    const highlightedFieldByBudgetLineId = useMemo(
        () => buildHighlightedFieldByBudgetLineId(request?.edits),
        [request]
    );

    const projectOfficerName = useGetUserFullNameFromId(agreement?.project_officer_id);
    const alternateProjectOfficerName = useGetUserFullNameFromId(agreement?.alternate_project_officer_id);
    const requestorName = useGetUserFullNameFromId(request?.created_by);

    const [reviewerNotes, setReviewerNotes] = useState("");
    const { showModal, setShowModal, modalProps, setModalProps, handleReview, isSubmitDisabled, submitError } =
        useContractModificationReview(request ?? { id: null, agreement_id: agreementId, budget_line_items: [] });

    // Reuses the Approve/Decline modal state: only one modal is ever open, and each opener
    // replaces modalProps whole, so no field carries over between them.
    const handleCancel = () => {
        setModalProps({
            heading:
                "Are you sure you want to cancel? This will exit the review process and you can come back to it later.",
            actionButtonText: "Cancel",
            secondaryButtonText: "Continue reviewing",
            handleConfirm: () => navigate("/agreements?filter=change-requests")
        });
        setShowModal(true);
    };

    return {
        agreement,
        isLoading: isLoadingAgreement || isLoadingRequests || isLoadingAwardHistory,
        request,
        hasPermission: Boolean(request?.can_review),
        awardRecord,
        awardTotal,
        allBudgetLines,
        servicesComponents,
        groupedBudgetLinesByServicesComponent,
        totalGrantNumbers: (grantNumbers ?? []).length,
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
        handleApprove: () => handleReview("APPROVE", reviewerNotes || null),
        handleDecline: () => handleReview("DECLINE", reviewerNotes || null),
        handleCancel,
        isSubmitDisabled,
        submitError
    };
}
