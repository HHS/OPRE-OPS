import AgreementDetailHeader from "../../../components/Agreements/AgreementDetailHeader";
import { useIsUserSuperUser, useCanEditByRole } from "../../../hooks/user.hooks";
import { useEditorSeedGate } from "../../../hooks/useEditorSeedGate.hooks";
import EditorLoadingStatus from "../../../components/Agreements/AgreementEditor/EditorLoadingStatus";
import { AgreementType } from "../agreements.constants";
import AgreementDetailsEdit from "./AgreementDetailsEdit";
import AgreementDetailsView from "./AgreementDetailsView";

/**
 * Renders the details of an agreement, including budget lines, spending, and other information.
 * @param {object} props - The component props.
 * @param {import("../../../types/AgreementTypes").Agreement} props.agreement - The agreement object to display details for.
 * @param {function} props.setHasAgreementChanged - The function to set the agreement changed state.
 * @param {import("../../../types/UserTypes").SafeUser} props.projectOfficer - The project officer object for the agreement.
 * @param {import("../../../types/UserTypes").SafeUser} props.alternateProjectOfficer - The alternate project officer object for the agreement.
 * @param {boolean} props.isEditMode - Whether the edit mode is on.
 * @param {boolean} props.isAgreementNotDeveloped - Whether the agreement is not yet developed.
 * @param {function} props.setIsEditMode - The function to set the edit mode.
 * @param {boolean} [props.isAgreementAwarded] - if the agreement is awarded
 * @param {boolean} [props.hasAgreementChanged] - if the agreement properties has changed
 * @param {boolean} [props.isPreAwardInReview] - if the agreement is in review for pre-award approval
 * @param {boolean} [props.isContractMod] - if the active tracker is a contract mod's
 * @param {boolean} [props.isAwardInReview] - if the agreement is in review for award approval
 * @param {boolean} [props.isPostPreAwardLocked] - if the agreement is permanently locked after full pre-award approval
 * @param {boolean} [props.isAgreementFetching] - Whether the agreement query is (re)fetching, e.g. right after a save.
 * @returns {React.ReactElement} - The rendered component.
 */
const AgreementDetails = ({
    agreement,
    setHasAgreementChanged,
    projectOfficer,
    alternateProjectOfficer,
    isEditMode,
    setIsEditMode,
    isAgreementNotDeveloped,
    isAgreementAwarded = false,
    hasAgreementChanged = false,
    isPreAwardInReview = false,
    isContractMod = false,
    isAwardInReview = false,
    isPostPreAwardLocked = false,
    isAgreementFetching = false
}) => {
    const isSuperUser = useIsUserSuperUser();
    const canEditByRole = useCanEditByRole();
    const isGrant = agreement?.agreement_type === AgreementType.GRANT;
    const grantNumbers = isGrant ? (agreement?.grant_numbers ?? []) : [];

    const { nofoPeriodStart, nofoPeriodEnd } = grantNumbers.reduce(
        (acc, gn) => ({
            nofoPeriodStart:
                gn.period_start && (!acc.nofoPeriodStart || gn.period_start < acc.nofoPeriodStart)
                    ? gn.period_start
                    : acc.nofoPeriodStart,
            nofoPeriodEnd:
                gn.period_end && (!acc.nofoPeriodEnd || gn.period_end > acc.nofoPeriodEnd)
                    ? gn.period_end
                    : acc.nofoPeriodEnd
        }),
        { nofoPeriodStart: null, nofoPeriodEnd: null }
    );

    // eslint-disable-next-line no-unused-vars
    let { budget_line_items: _, ...agreement_details } = agreement;
    // Intentionally blocks the Details edit form during all procurement locks (pre-award review,
    // award review, and post-pre-award lock), not just post-pre-award. This is broader than the
    // OPS-2280 PR scope but correct: if the header already shows editing as disabled for those
    // states, the form should not be reachable via URL params either.
    // The role gate belongs here, not only on the button: `isEditMode` comes from the `?mode=edit`
    // URL param (see Agreement.jsx) with no role check, so without it a read-only team member could
    // reach the live edit form by URL even with the Edit button hidden.
    const isEditable =
        canEditByRole &&
        !isPreAwardInReview &&
        !isAwardInReview &&
        !isPostPreAwardLocked &&
        (isSuperUser || (agreement?._meta.isEditable && !isAgreementNotDeveloped));
    // `isEditMode` comes from the `?mode=edit` URL param with no permission check, so every piece of
    // edit chrome (heading, "Editing..." indicator, form) must follow this, not the raw flag.
    const showEditMode = isEditMode && isEditable;
    // The editor seeds once on mount and its save PATCHes the whole draft, so wait for any agreement refetch
    // (and any held refetch) before mounting it; see useEditorSeedGate.
    const { isEditorOpen, isWaitingForEditor, isEditorLoadSlow } = useEditorSeedGate({
        isEditing: showEditMode,
        isDataFetching: isAgreementFetching
    });

    return (
        <article>
            <AgreementDetailHeader
                heading={showEditMode ? "Edit Agreement Details" : "Agreement Details"}
                details=""
                isEditMode={showEditMode}
                setIsEditMode={setIsEditMode}
                isEditable={isEditable}
                canUserEdit={isSuperUser || (agreement?._meta?.isEditable ?? false)}
                isAgreementNotDeveloped={isAgreementNotDeveloped}
                hasUnsavedChanges={hasAgreementChanged}
                isPreAwardInReview={isPreAwardInReview}
                isContractMod={isContractMod}
                isAwardInReview={isAwardInReview}
                isPostPreAwardLocked={isPostPreAwardLocked}
                showEditButton={canEditByRole}
            />

            {/* Always on the page, so entering edit mode puts the loading text into an existing live region. */}
            <EditorLoadingStatus
                isWaiting={isWaitingForEditor}
                isSlow={isEditorLoadSlow}
                waitingText="Loading the latest agreement details..."
                slowMessage="The latest agreement details are still loading. If this doesn't finish, refresh the page or choose another tab."
            />
            {showEditMode && isEditorOpen && (
                <AgreementDetailsEdit
                    agreement={agreement}
                    setHasAgreementChanged={setHasAgreementChanged}
                    projectOfficer={projectOfficer}
                    alternateProjectOfficer={alternateProjectOfficer}
                    isEditMode={isEditMode}
                    setIsEditMode={setIsEditMode}
                />
            )}
            {!showEditMode && (
                <AgreementDetailsView
                    agreement={agreement}
                    projectOfficer={projectOfficer}
                    alternateProjectOfficer={alternateProjectOfficer}
                    isAgreementAwarded={isAgreementAwarded}
                    nofoPeriodStart={nofoPeriodStart}
                    nofoPeriodEnd={nofoPeriodEnd}
                />
            )}
        </article>
    );
};

export default AgreementDetails;
