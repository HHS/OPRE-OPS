import { useCallback, useEffect, useRef, useState } from "react";
import { useSelector } from "react-redux";
import { Navigate, Route, Routes, useLocation, useNavigate, useParams } from "react-router-dom";
import { useCarriedPageLabel, useForwardedTrailState } from "../../../hooks/useBreadcrumbTrail.hooks";
import App from "../../../App";
import { getUser } from "../../../api/getUser";
import {
    useGetAgreementByIdQuery,
    useGetAgreementContractModificationsByIdQuery,
    useGetNotificationsByUserIdAndAgreementIdQuery,
    useGetProcurementShopByIdQuery,
    useGetProcurementTrackersByAgreementIdQuery
} from "../../../api/opsAPI";
import AgreementChangesAlert from "../../../components/Agreements/AgreementChangesAlert";
import AgreementChangesResponseAlert from "../../../components/Agreements/AgreementChangesResponseAlert";
import AwardApprovalAlert from "../../../components/Agreements/AwardApprovalAlert/AwardApprovalAlert";
import ContractModificationApprovalAlert from "../../../components/Agreements/ContractModificationApprovalAlert/ContractModificationApprovalAlert";
import PreAwardApprovalAlert from "../../../components/Agreements/PreAwardApprovalAlert/PreAwardApprovalAlert";
import DetailsTabs from "../../../components/Agreements/DetailsTabs";
import DocumentView from "../../../components/Agreements/Documents/DocumentView";
import SimpleAlert from "../../../components/UI/Alert/SimpleAlert";
import Tag from "../../../components/UI/Tag";
import {
    calculateFeeTotal,
    getAgreementDisplayName,
    isContractOrAaAgreement,
    isNotDevelopedYet
} from "../../../helpers/agreement.helpers";
import { hasBlIsInReview } from "../../../helpers/budgetLines.helpers";
import { getAwardingEntityIds } from "../../../helpers/procurementShop.helpers";
import { isContractModTracker } from "../../../helpers/procurementTracker.helpers";
import { convertToCurrency } from "../../../helpers/utils";
import { getServicesComponentChangeMessages } from "../../../components/ServicesComponents/ServicesComponents.helpers";
import { useChangeRequestsForAgreement } from "../../../hooks/useChangeRequests.hooks";
import { useIsUserSuperUser, useIsUserOnlyProcurementTeam } from "../../../hooks/user.hooks";
import icons from "../../../uswds/img/sprite.svg";
import { AgreementType } from "../agreements.constants";
import AgreementAwardModifications from "./AgreementAwardModifications";
import AgreementBudgetLines from "./AgreementBudgetLines";
import AgreementDetails from "./AgreementDetails";
import AgreementProcurementTracker from "./AgreementProcurementTracker";

const Agreement = () => {
    const navigate = useNavigate();
    const location = useLocation();
    // Keep the breadcrumb trail when returning to this agreement's pages.
    const trailState = useForwardedTrailState();
    // The name the opening link showed, so the breadcrumb leaf doesn't wait for the agreement to load.
    const carriedName = useCarriedPageLabel();
    // TODO: move logic into a custom hook aka Agreement.hooks.js
    const urlPathParams = useParams();
    const agreementId = urlPathParams?.id ? +urlPathParams.id : -1;
    const [isEditMode, setIsEditMode] = useState(false);

    const [projectOfficer, setProjectOfficer] = useState({ email: "", full_name: "", id: 0 });
    const [alternateProjectOfficer, setAlternateProjectOfficer] = useState({ email: "", full_name: "", id: 0 });
    const [hasAgreementChanged, setHasAgreementChanged] = useState(false);

    // Memoize setHasAgreementChanged to prevent infinite loops in child components
    const memoizedSetHasAgreementChanged = useCallback((hasChanged) => {
        setHasAgreementChanged(hasChanged);
    }, []);
    const [isAlertVisible, setIsAlertVisible] = useState(true);
    const [isTempUiAlertVisible, setIsTempUiAlertVisible] = useState(true);
    const [isApproveAlertVisible, setIsApproveAlertVisible] = useState(true);
    const [isDeclinedAlertVisible, setIsDeclinedAlertVisible] = useState(true);
    const [isPreAwardInReviewAlertVisible, setIsPreAwardInReviewAlertVisible] = useState(true);
    const [isAwardInReviewAlertVisible, setIsAwardInReviewAlertVisible] = useState(true);
    const [isContractModInReviewAlertVisible, setIsContractModInReviewAlertVisible] = useState(true);

    // Set edit mode based on URL query parameter
    useEffect(() => {
        const searchParams = new URLSearchParams(window.location.search);
        const mode = searchParams.get("mode");
        if (mode === "edit" && !isEditMode) {
            setIsEditMode(true);
        }
    }, [isEditMode]);

    // Exit edit mode when navigating between tabs
    const previousPathnameRef = useRef(location.pathname);
    useEffect(() => {
        if (previousPathnameRef.current !== location.pathname) {
            previousPathnameRef.current = location.pathname;
            setIsEditMode((prev) => (prev ? false : prev));
        }
    }, [location.pathname]);

    /** @type {{data?: import("../../../types/AgreementTypes").Agreement | undefined, error?: Object, isLoading: boolean, isFetching: boolean, isSuccess: boolean}} */
    const {
        data: agreement,
        error: errorAgreement,
        isLoading: isLoadingAgreement,
        isFetching: isFetchingAgreement,
        isSuccess
    } = useGetAgreementByIdQuery(agreementId, {
        refetchOnMountOrArgChange: true,
        skip: !agreementId
    });
    let doesAgreementHaveBlIsInReview = false;
    const activeUser = useSelector((state) => state.auth.activeUser);

    let procurementShopChanges = [];
    let newAwardingEntityId = -1;
    let oldAwardingEntityId = -1;

    let user_agreement_notifications = [];
    const query_response = useGetNotificationsByUserIdAndAgreementIdQuery(
        { user_oidc_id: activeUser?.oidc_id, agreement_id: agreementId },
        { skip: !activeUser?.oidc_id || !agreementId }
    );

    if (query_response) {
        user_agreement_notifications = query_response.data;
    }

    // Query procurement tracker to check for pre-award approval status.
    // Refetch on mount so the "In Review" banner reflects fresh tracker state after a
    // Division Director approves/declines (e.g. when the COR reopens the page). Without this,
    // a stale cached tracker can keep the banner visible even though the decline persisted.
    const { data: procurementTrackers } = useGetProcurementTrackersByAgreementIdQuery(agreementId, {
        refetchOnMountOrArgChange: true,
        skip: !agreementId
    });

    // Contract Modification "In Review" status, shown agreement-wide (not just on the Award &
    // Modifications tab) so a submitter/reviewer sees it from any sub-tab (OPS-3268). Only
    // Contract/AA agreements support contract modifications. The Division Director who can
    // review it sees the review card instead (Award & Modifications tab), not this warning.
    // Refetch on mount for the same reason as the procurement tracker query above: without it, a
    // stale cached IN_REVIEW request keeps this banner visible after a decline/approve on the Mod
    // Approval page (a separate route), since this query had no active subscriber to pick up the
    // mutation's tag invalidation while that page was open.
    const { data: contractModificationRequests = [] } = useGetAgreementContractModificationsByIdQuery(agreementId, {
        refetchOnMountOrArgChange: true,
        skip: !agreementId || !isContractOrAaAgreement(agreement?.agreement_type)
    });
    const inReviewContractModRequest = contractModificationRequests.find((request) => request.status === "IN_REVIEW");
    const isContractModInReview = Boolean(inReviewContractModRequest) && !inReviewContractModRequest?.can_review;

    if (isSuccess && agreement) {
        doesAgreementHaveBlIsInReview = hasBlIsInReview(agreement.budget_line_items ?? []);
        procurementShopChanges = getAwardingEntityIds(agreement?.change_requests_in_review ?? []);
        [{ old: oldAwardingEntityId, new: newAwardingEntityId }] =
            procurementShopChanges.length > 0 ? procurementShopChanges : [{ old: -1, new: -1 }];
    }

    // Only make procurement shop API calls if there are change requests with procurement shop changes
    const shouldFetchProcurementShops =
        procurementShopChanges.length > 0 && newAwardingEntityId !== -1 && oldAwardingEntityId !== -1;

    /** @type {{data?: import("../../../types/AgreementTypes").ProcurementShop | undefined}} */
    const { data: oldProcurementShop } = useGetProcurementShopByIdQuery(oldAwardingEntityId, {
        skip: !shouldFetchProcurementShops
    });

    /** @type {{data?: import("../../../types/AgreementTypes").ProcurementShop | undefined}} */
    const { data: newProcurementShop } = useGetProcurementShopByIdQuery(newAwardingEntityId, {
        skip: !shouldFetchProcurementShops
    });

    /** @type string[] */
    let changeRequests = [];

    let budgetLineChangeRequests = useChangeRequestsForAgreement(agreement?.id ?? 0);
    if (budgetLineChangeRequests.length > 0) {
        changeRequests = [...budgetLineChangeRequests];
    }
    // Services Component additions in review (OPS-6440). They have no "In Review" tag in
    // the SC list, so the banner is where they show.
    changeRequests = [
        ...changeRequests,
        ...getServicesComponentChangeMessages(agreement?.change_requests_in_review ?? [])
    ];
    /** @type string[] */
    let allChangeRequests = [...changeRequests];

    if (shouldFetchProcurementShops) {
        const newTotal = calculateFeeTotal(agreement?.budget_line_items ?? [], newProcurementShop?.fee_percentage ?? 0);
        const oldTotal = calculateFeeTotal(agreement?.budget_line_items ?? [], oldProcurementShop?.fee_percentage ?? 0);

        const procurementShopNameChange = `Procurement Shop: ${oldProcurementShop?.name} (${oldProcurementShop?.abbr}) to ${newProcurementShop?.name} (${newProcurementShop?.abbr})`;
        const procurementFeePercentageChange = `Fee Rate: ${oldProcurementShop?.fee_percentage}% to ${newProcurementShop?.fee_percentage}%`;
        const procurementShopFeeTotalChange = `Fee Total: ${convertToCurrency(oldTotal)} to ${convertToCurrency(newTotal)}`;
        allChangeRequests = [
            ...changeRequests,
            procurementShopNameChange,
            procurementFeePercentageChange,
            procurementShopFeeTotalChange
        ];
    }

    const isAgreementNotDeveloped = isNotDevelopedYet(agreement?.agreement_type ?? "");
    const isGrant = agreement?.agreement_type === AgreementType.GRANT;
    // The Award & Modifications tab/endpoint only supports Contract and AA agreements.
    // Guards the route against direct/manually-typed URLs for other types (incl. Miscellaneous).
    const isContractOrAa = isContractOrAaAgreement(agreement?.agreement_type);
    const isSuperUser = useIsUserSuperUser();
    const isProcurementTeamOnly = useIsUserOnlyProcurementTeam();
    const isEditableForProcurementTracker =
        isSuperUser || isProcurementTeamOnly || (agreement?._meta?.isEditable ?? false);

    useEffect(() => {
        /**
         * @param {number} id
         * @param {boolean} isProjectOfficer
         */

        const getProjectOfficerSetState = async (id, isProjectOfficer) => {
            const results = await getUser(id);
            if (isProjectOfficer) {
                setProjectOfficer(results);
            } else {
                setAlternateProjectOfficer(results);
            }
        };

        if (agreement?.project_officer_id) {
            getProjectOfficerSetState(agreement?.project_officer_id, true).catch(console.error);
        }

        if (agreement?.alternate_project_officer_id) {
            getProjectOfficerSetState(agreement?.alternate_project_officer_id, false).catch(console.error);
        }

        return () => {
            setProjectOfficer({ email: "", full_name: "", id: 0 });
            setAlternateProjectOfficer({ email: "", full_name: "", id: 0 });
        };
    }, [agreement]);

    if (isLoadingAgreement) {
        return (
            <App breadCrumbName={carriedName ?? ""}>
                <h1>Loading...</h1>
            </App>
        );
    }
    if (errorAgreement) {
        navigate("/error");
        return;
    }

    const showReviewAlert = (doesAgreementHaveBlIsInReview || agreement?.in_review) && isAlertVisible;
    const showNonContractAlert = isAgreementNotDeveloped && isTempUiAlertVisible;

    // Check if pre-award approval is in review (approval_requested but not yet fully approved)
    // Keep agreement locked through DD approval until Budget Team approves requisition
    const trackers = procurementTrackers?.data || [];
    const activeTracker = trackers.find((tracker) => tracker.status === "ACTIVE");
    const preAwardStep = activeTracker?.steps?.find((step) => step.step_type === "PRE_AWARD");
    const isActiveContractMod = isContractModTracker(activeTracker);
    const preAwardApprovalStatus = preAwardStep?.approval_status;
    const isPreAwardInReview =
        preAwardStep?.approval_requested &&
        (preAwardApprovalStatus == null ||
            preAwardApprovalStatus === "PENDING" ||
            (preAwardApprovalStatus === "APPROVED" && !preAwardStep?.requisition_approved_by));

    // Keep agreement locked when Award approval has been requested but not yet approved by Budget Team.
    // Use the backend-derived field so this stays correct regardless of tracker status.
    const isAwardInReview = agreement?.is_award_approval_requested === true;

    // Lock BLI editing permanently once pre-award is fully approved (DD + requisition submitted).
    // Role-blind on purpose: Budget Team's budget-line financial edits still go through change
    // requests during the lock.
    const isPostPreAwardLocked = agreement?.is_post_pre_award_locked === true;

    // Agreement-level edits (Agreement Details tab) use the role-aware flag, because the backend
    // exempts Budget Team from the lock for those.
    const isAgreementPostPreAwardLocked = agreement?._meta?.isPostPreAwardLocked === true;

    const isAgreementAwarded = agreement?.is_awarded;
    // Nickname-preferred, matching every other read-only agreement surface (OPS-6144). The
    // meta accordion still shows the raw full title in its own "Agreement" field, so the
    // full title stays visible on this page even though the heading/breadcrumb don't show it.
    const agreementDisplayName = getAgreementDisplayName(agreement);
    return (
        <App breadCrumbName={agreementDisplayName}>
            {showReviewAlert && (
                <AgreementChangesAlert
                    changeRequests={allChangeRequests}
                    isAlertVisible={isAlertVisible}
                    setIsAlertVisible={setIsAlertVisible}
                />
            )}
            {isPreAwardInReview && isPreAwardInReviewAlertVisible && (
                <SimpleAlert
                    type="warning"
                    heading={
                        isActiveContractMod
                            ? "Modification Pre-Execution Approval In Review"
                            : "Pre-Award Approval In Review"
                    }
                    isClosable={true}
                    message={
                        isActiveContractMod
                            ? "This agreement modification is In Review for Pre-Execution Approval. Edits or changes cannot be made at this time."
                            : "This agreement is In Review for Pre-Award Approval. This includes an approval from the Division Director, as well as a requisition from the Budget Team. Edits or changes cannot be made at this time."
                    }
                    setIsAlertVisible={setIsPreAwardInReviewAlertVisible}
                />
            )}
            {isAwardInReview && isAwardInReviewAlertVisible && (
                <SimpleAlert
                    type="warning"
                    heading={isActiveContractMod ? "Modification Award Approval In Review" : "Award Approval In Review"}
                    isClosable={true}
                    message={
                        isActiveContractMod
                            ? "This agreement modification is In Review for Award Approval. Edits or changes cannot be made at this time."
                            : "This agreement is In Review for Award Approval. Edits or changes cannot be made at this time."
                    }
                    setIsAlertVisible={setIsAwardInReviewAlertVisible}
                />
            )}
            {isContractModInReview && isContractModInReviewAlertVisible && (
                <SimpleAlert
                    type="warning"
                    heading="Contract Modification In Review"
                    isClosable={true}
                    message="There is a Contract Modification pending approval from the Division Director. After it is approved, the procurement process will start and progress can be followed on the Procurement Tracker Tab."
                    setIsAlertVisible={setIsContractModInReviewAlertVisible}
                />
            )}
            {showNonContractAlert && (
                <SimpleAlert
                    type="warning"
                    heading="This page is in progress"
                    isClosable={true}
                    message="Agreements that are grants, other partner agreements (IAAs, IPAs, IDDAs), or direct obligations have not been developed yet, but are coming soon. You can view the budget lines for this agreement, but they are not currently editable. Some data or information might be missing from this view, but will be added as we work to develop this page. In order to update something on this agreement, please contact the Budget Team. If you want to be involved in the design for these pages, please let us know by submitting a Budget Support Request through ORBIT. Thank you for your patience."
                    setIsAlertVisible={setIsTempUiAlertVisible}
                />
            )}
            {user_agreement_notifications?.length > 0 && (
                <>
                    <AgreementChangesResponseAlert
                        changeRequestNotifications={user_agreement_notifications}
                        isApproveAlertVisible={isApproveAlertVisible}
                        isDeclineAlertVisible={isDeclinedAlertVisible}
                        setIsApproveAlertVisible={setIsApproveAlertVisible}
                        setIsDeclineAlertVisible={setIsDeclinedAlertVisible}
                        budgetLines={agreement?.budget_line_items ?? []}
                    />
                    <PreAwardApprovalAlert
                        notifications={user_agreement_notifications}
                        isVisible={true}
                    />
                    <AwardApprovalAlert
                        notifications={user_agreement_notifications}
                        isVisible={true}
                    />
                    <ContractModificationApprovalAlert
                        agreementId={agreement?.id}
                        notifications={user_agreement_notifications}
                        isVisible={true}
                    />
                </>
            )}
            {isAgreementAwarded && agreement?.agreement_type !== AgreementType.DIRECT_OBLIGATION && (
                <Tag
                    className="bg-brand-secondary margin-top-105 margin-bottom-1"
                    display="inline-flex"
                >
                    Awarded
                    <svg
                        className="usa-icon margin-left-05"
                        aria-hidden="true"
                        focusable="false"
                    >
                        <use href={`${icons}#verified`}></use>
                    </svg>
                </Tag>
            )}
            <h1 className={`font-sans-2xl margin-0 text-brand-primary`}>{agreementDisplayName}</h1>
            <h2 className={`font-sans-3xs text-normal margin-top-1 margin-bottom-2`}>
                {`${agreement?.project?.title ?? ""}${agreement?.project?.short_title ? ` (${agreement.project.short_title})` : ""}`}
            </h2>

            <div>
                <section className="display-flex flex-justify margin-top-3">
                    <DetailsTabs
                        agreementId={agreement?.id ?? 0}
                        isAgreementNotDeveloped={isAgreementNotDeveloped}
                        isAgreementAwarded={isAgreementAwarded ?? false}
                        isEditableForProcurementTracker={isEditableForProcurementTracker}
                        isGrant={isGrant}
                        isContractOrAa={isContractOrAa}
                    />
                </section>

                <Routes>
                    <Route
                        path=""
                        element={
                            <AgreementDetails
                                agreement={agreement}
                                setHasAgreementChanged={memoizedSetHasAgreementChanged}
                                hasAgreementChanged={hasAgreementChanged}
                                projectOfficer={projectOfficer}
                                alternateProjectOfficer={alternateProjectOfficer}
                                isEditMode={isEditMode}
                                setIsEditMode={setIsEditMode}
                                isAgreementNotDeveloped={isAgreementNotDeveloped}
                                isAgreementAwarded={isAgreementAwarded ?? false}
                                isPreAwardInReview={isPreAwardInReview}
                                isContractMod={isActiveContractMod}
                                isAwardInReview={isAwardInReview}
                                isPostPreAwardLocked={isAgreementPostPreAwardLocked}
                                isAgreementFetching={isFetchingAgreement}
                            />
                        }
                    />
                    <Route
                        path="budget-lines"
                        element={
                            <AgreementBudgetLines
                                agreement={agreement}
                                isEditMode={isEditMode}
                                setIsEditMode={setIsEditMode}
                                isAgreementNotDeveloped={isAgreementNotDeveloped}
                                isAgreementAwarded={isAgreementAwarded ?? false}
                                isPreAwardInReview={isPreAwardInReview}
                                isContractMod={isActiveContractMod}
                                isAwardInReview={isAwardInReview}
                                isPostPreAwardLocked={isPostPreAwardLocked}
                                isAgreementFetching={isFetchingAgreement}
                            />
                        }
                    />
                    <Route
                        path="award-modifications"
                        element={
                            isContractOrAa ? (
                                <AgreementAwardModifications agreement={agreement} />
                            ) : (
                                <Navigate
                                    to={`/agreements/${agreement?.id}`}
                                    state={trailState}
                                    replace
                                />
                            )
                        }
                    />
                    <Route
                        path="procurement-tracker"
                        element={
                            isGrant ? (
                                <Navigate
                                    to={`/agreements/${agreement?.id}`}
                                    state={trailState}
                                    replace
                                />
                            ) : (
                                <AgreementProcurementTracker agreement={agreement} />
                            )
                        }
                    />
                    <Route
                        path="documents"
                        element={
                            <DocumentView
                                isEditMode={isEditMode}
                                setIsEditMode={setIsEditMode}
                            />
                        }
                    />
                </Routes>
            </div>
        </App>
    );
};

export default Agreement;
