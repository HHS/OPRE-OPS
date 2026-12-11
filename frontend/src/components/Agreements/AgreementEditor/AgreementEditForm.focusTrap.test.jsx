import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import AgreementEditForm from "./AgreementEditForm";
import useAgreementEditForm from "./AgreementEditForm.hooks";

// [S1] fix (OPS-1081, review round 6): unlike CreateBLIsAndSCs.jsx and StepSelectProject.jsx,
// round 5's fix for AgreementEditForm.jsx reacted to showBlockerModal -- state set by a SEPARATE
// effect inside useNavigationBlocker.hooks.js, one commit after blocker.state actually changes --
// so ConfirmationModal and SaveChangesAndExitModal still briefly mounted together, and
// ConfirmationModal's later unmount stole focus back out of the still-open SaveChangesAndExitModal.
// isBlocked (derived straight from blocker.state, no separate effect/commit) closes that gap.
// Exercises the REAL ConfirmationModal/SaveChangesAndExitModal (unlike AgreementEditForm.project/
// uniqueness/awardedFields.test.jsx, which stub both) specifically to prove the render condition
// -- not just a hook-level boolean -- keeps the two mutually exclusive within one render.

vi.mock("./AgreementEditForm.hooks", () => ({
    default: vi.fn()
}));

vi.mock("../../ServicesComponents/ContractTypeSelect", () => ({ default: () => <div /> }));
vi.mock("../../ServicesComponents/ServiceReqTypeSelect", () => ({ default: () => <div /> }));
vi.mock("../../UI/Button/GoBackButton", () => ({ default: () => <div /> }));
vi.mock("../../UI/Cards/DefinitionListCard", () => ({ default: () => <div /> }));
vi.mock("../../UI/Form/Input", () => ({ default: () => <div /> }));
vi.mock("../../UI/Form/Select", () => ({ default: () => <div /> }));
vi.mock("../../UI/Form/TextArea/TextArea", () => ({ default: () => <div /> }));
vi.mock("../AgencySelect", () => ({ default: () => <div /> }));
vi.mock("../AgreementReasonSelect", () => ({ default: () => <div /> }));
vi.mock("../AgreementTypeSelect", () => ({ default: () => <div /> }));
vi.mock("../ProcurementShopSelectWithFee", () => ({ default: () => <div /> }));
vi.mock("../ProductServiceCodeSelect", () => ({ default: () => <div /> }));
vi.mock("../SummaryBox", () => ({ default: () => <div /> }));
vi.mock("../ProjectOfficerComboBox", () => ({ default: () => <div /> }));
vi.mock("../ResearchMethodologyComboBox", () => ({ default: () => <div /> }));
vi.mock("../SpecialTopicComboBox", () => ({ default: () => <div /> }));
vi.mock("../AlnNumbersComboBox", () => ({ default: () => <div /> }));
vi.mock("../TeamMemberComboBox", () => ({ default: () => <div /> }));
vi.mock("../TeamMemberList", () => ({ default: () => <div /> }));
vi.mock("../../Projects/ProjectComboBox", () => ({ default: () => <div /> }));

const baseHookState = {
    cn: () => "",
    isWizardMode: false,
    isAgreementCreated: true,
    agreement: { id: 1 },
    agreementNotes: "",
    agreementVendor: "",
    agreementType: "CONTRACT",
    agreementTitle: "Agreement",
    agreementNickName: "Nickname",
    agreementDescription: "Description",
    agreementReason: "NEW_REQ",
    selectedTeamMembers: [],
    projects: [],
    selectedProject: null,
    contractType: "FIRM_FIXED_PRICE",
    serviceReqType: "NON_SEVERABLE",
    servicingAgency: null,
    requestingAgency: null,
    specialTopics: [],
    researchMethodologies: [],
    productServiceCodes: [],
    selectedProductServiceCode: null,
    selectedProcurementShop: null,
    selectedProjectOfficer: null,
    selectedAlternateProjectOfficer: null,
    isGrant: false,
    nofoNumber: "",
    alnNumbers: [],
    fundingPeriodMonths: null,
    setNofoNumber: vi.fn(),
    addAlnNumber: vi.fn(),
    removeAlnNumber: vi.fn(),
    setFundingPeriodMonths: vi.fn(),
    showModal: false,
    setShowModal: vi.fn(),
    modalProps: {},
    selectedAgreementFilter: "CONTRACT",
    vendorDisabled: false,
    immutableFields: [],
    isAgreementAA: false,
    isSuperUser: false,
    shouldDisableBtn: false,
    changeSelectedProject: vi.fn(),
    changeSelectedProductServiceCode: vi.fn(),
    changeSelectedProjectOfficer: vi.fn(),
    changeSelectedAlternateProjectOfficer: vi.fn(),
    setSelectedTeamMembers: vi.fn(),
    removeTeamMember: vi.fn(),
    setResearchMethodology: vi.fn(),
    setSpecialTopics: vi.fn(),
    handleContinue: vi.fn(),
    handleDraft: vi.fn(),
    handleCancel: vi.fn(),
    handleOnChangeSelectedProcurementShop: vi.fn(),
    runValidate: vi.fn(),
    checkUniqueOnBlur: vi.fn(),
    uniquenessErrors: { name: [], nick_name: [] },
    isProcurementShopDisabled: false,
    disabledMessage: vi.fn(),
    fundingMethod: [],
    agreementFilterOptions: [],
    handleAgreementFilterChange: vi.fn(),
    setAgreementDescription: vi.fn(),
    setAgreementNickName: vi.fn(),
    setAgreementReason: vi.fn(),
    setAgreementTitle: vi.fn(),
    setContractType: vi.fn(),
    setServiceReqType: vi.fn(),
    setRequestingAgency: vi.fn(),
    setServicingAgency: vi.fn(),
    setAgreementVendor: vi.fn(),
    setAgreementNotes: vi.fn(),
    setAgreementType: vi.fn(),
    res: { getErrors: () => [] },
    showBlockerModal: false,
    setShowBlockerModal: vi.fn(),
    isBlocked: false,
    blockerModalProps: {},
    saveAgreement: vi.fn(),
    verifyUniquenessBeforeSubmit: vi.fn().mockResolvedValue(null),
    isLoadingProductServiceCodes: false,
    isLoadingProjects: false
};

const renderComponent = (hookOverrides = {}) => {
    useAgreementEditForm.mockReturnValue({ ...baseHookState, ...hookOverrides });
    return render(
        <AgreementEditForm
            isEditMode={true}
            setIsEditMode={vi.fn()}
        />
    );
};

describe("AgreementEditForm dual-modal mutual exclusion", () => {
    it("never mounts ConfirmationModal and SaveChangesAndExitModal together, even when both their triggers are true in the same render", () => {
        renderComponent({
            showModal: true,
            modalProps: {
                heading: "Are you sure you want to cancel editing? Your changes will not be saved.",
                actionButtonText: "Cancel Edits"
            },
            showBlockerModal: true,
            isBlocked: true,
            blockerModalProps: {
                heading: "Save changes before leaving?",
                description: "You have unsaved changes. If you leave without saving, these changes will be lost.",
                actionButtonText: "Save and Leave"
            }
        });

        expect(
            screen.queryByText("Are you sure you want to cancel editing? Your changes will not be saved.")
        ).not.toBeInTheDocument();
        expect(screen.getByText("Save changes before leaving?")).toBeInTheDocument();
        expect(screen.queryByRole("button", { name: "Cancel Edits" })).not.toBeInTheDocument();
        expect(screen.getByRole("button", { name: "Save and Leave" })).toBeInTheDocument();
    });

    it("renders the Cancel confirmation on its own when the blocker is not engaged", () => {
        renderComponent({
            showModal: true,
            modalProps: {
                heading: "Are you sure you want to cancel editing? Your changes will not be saved.",
                actionButtonText: "Cancel Edits"
            },
            showBlockerModal: false,
            isBlocked: false
        });

        expect(
            screen.getByText("Are you sure you want to cancel editing? Your changes will not be saved.")
        ).toBeInTheDocument();
        expect(screen.queryByText("Save changes before leaving?")).not.toBeInTheDocument();
    });

    it("hides the Cancel confirmation once the blocker engages, even if showModal has not yet been reset by the state-hygiene effect", () => {
        // isBlocked flips true in the same render as blocker.state -- before the separate
        // state-hygiene effect gets a chance to reset showModal. This is exactly the commit
        // the previous (round 5) fix got wrong by keying off showBlockerModal instead.
        renderComponent({
            showModal: true,
            modalProps: { heading: "Are you sure you want to cancel editing?", actionButtonText: "Cancel Edits" },
            showBlockerModal: true,
            isBlocked: true,
            blockerModalProps: { heading: "Save changes before leaving?", actionButtonText: "Save Changes" }
        });

        expect(screen.queryByText("Are you sure you want to cancel editing?")).not.toBeInTheDocument();
        expect(screen.getByText("Save changes before leaving?")).toBeInTheDocument();
    });

    // [S1] test gap (OPS-1081, review round 6 accessibility finding): every fixture above pairs
    // isBlocked/showBlockerModal as (true, true) or (false, false) -- never the real mid-
    // transition value. useNavigationBlocker's own showBlockerModal effect only runs one commit
    // AFTER blocker.state (and therefore isBlocked) actually changes, so isBlocked: true,
    // showBlockerModal: false is exactly the state that exists in the real app during the
    // commit this fix targets, before SaveChangesAndExitModal has even mounted yet. Without this
    // case, swapping the render condition back to the broken `!showBlockerModal` would still pass
    // every test above (both are false in the (false,false) fixture, both are true in the
    // (true,true) ones) -- this is the one case that actually tells the two implementations apart.
    it("hides the Cancel confirmation as soon as isBlocked is true, even before showBlockerModal (which lags by one commit) has caught up", () => {
        renderComponent({
            showModal: true,
            modalProps: { heading: "Are you sure you want to cancel editing?", actionButtonText: "Cancel Edits" },
            showBlockerModal: false,
            isBlocked: true,
            blockerModalProps: {}
        });

        expect(screen.queryByText("Are you sure you want to cancel editing?")).not.toBeInTheDocument();
        expect(screen.queryByText("Save changes before leaving?")).not.toBeInTheDocument();
    });
});
