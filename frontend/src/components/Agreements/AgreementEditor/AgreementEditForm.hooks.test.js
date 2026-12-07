import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const addAgreementMock = vi.fn();
const triggerGetAgreementsMock = vi.fn();
const unwrapMock = vi.fn();
const updateAgreementMock = vi.fn();
const deleteAgreementMock = vi.fn();
const navigateMock = vi.fn();
const setAlertMock = vi.fn();
const useEditAgreementMock = vi.fn();
const useEditAgreementDispatchMock = vi.fn();
const useSetStateMock = vi.fn();
const useUpdateAgreementMock = vi.fn();
const useSelectorMock = vi.fn();
const useLocationMock = vi.fn();
const hasStateChangedMock = vi.fn();
const scrollToCenterMock = vi.fn();
const setIsCancellingMock = vi.fn();
const useGetVersionQueryMock = vi.fn();

vi.mock("react-router-dom", async (importOriginal) => {
    const actual = await importOriginal();
    return {
        ...actual,
        useLocation: () => useLocationMock(),
        useNavigate: () => navigateMock
    };
});

vi.mock("react-redux", () => ({
    useSelector: (selector) => useSelectorMock(selector)
}));

vi.mock("../../../api/opsAPI", () => ({
    useAddAgreementMutation: () => [addAgreementMock],
    useDeleteAgreementMutation: () => [deleteAgreementMock],
    useGetAllProjectsQuery: () => ({ data: [], error: null, isLoading: false }),
    useGetProductServiceCodesQuery: () => ({ data: [], error: null, isLoading: false }),
    useLazyGetAgreementsQuery: () => [triggerGetAgreementsMock],
    useUpdateAgreementMutation: () => [updateAgreementMock],
    // Default to an empty result (flag off) so vi.clearAllMocks() between tests never
    // leaves this returning undefined, which would break the hook's destructuring.
    useGetVersionQuery: () => useGetVersionQueryMock() ?? { data: undefined }
}));

vi.mock("../../../helpers/scrollToCenter.helper", () => ({
    scrollToCenter: (...args) => scrollToCenterMock(...args)
}));

vi.mock("../../../hooks/use-alert.hooks", () => ({
    __esModule: true,
    default: () => ({ setAlert: setAlertMock })
}));

vi.mock("../../../hooks/useHasStateChanged.hooks", () => ({
    __esModule: true,
    default: (...args) => hasStateChangedMock(...args)
}));

const navigationBlockerOptionsMock = vi.fn();
// Lets a test flip the blocker's own modal to "showing" on a rerender, to simulate the browser-
// back blocker engaging while an unrelated showModal confirmation (e.g. handleCancel's) is still
// open (OPS-1081, review round 4).
let mockShowBlockerModal = false;
vi.mock("../../../hooks/useNavigationBlocker.hooks", () => ({
    __esModule: true,
    default: (options) => ({
        ...navigationBlockerOptionsMock(options),
        showBlockerModal: mockShowBlockerModal,
        setShowBlockerModal: vi.fn(),
        blockerModalProps: {},
        setIsCancelling: setIsCancellingMock
    })
}));

vi.mock("../../../hooks/user.hooks", () => ({
    useIsUserBudgetTeam: () => false
}));

vi.mock("./AgreementEditorContext.hooks", () => ({
    useEditAgreement: () => useEditAgreementMock(),
    useEditAgreementDispatch: () => useEditAgreementDispatchMock(),
    useSetState: (key) => useSetStateMock(key),
    useUpdateAgreement: (key) => useUpdateAgreementMock(key)
}));

import useAgreementEditForm from "./AgreementEditForm.hooks";
import suite from "./AgreementEditFormSuite";

const makeAgreement = (overrides = {}) => ({
    id: undefined,
    agreement_type: "CONTRACT",
    name: "",
    nick_name: undefined,
    project_id: undefined,
    team_members: [],
    ...overrides
});

const makeEditState = (agreementOverrides = {}) => ({
    agreement: makeAgreement(agreementOverrides),
    selected_project: {},
    selected_procurement_shop: {},
    selected_product_service_code: {},
    selected_project_officer: {},
    selected_alternate_project_officer: {}
});

const renderUseAgreementEditForm = (args = {}) => {
    const defaults = {
        isAgreementAwarded: false,
        areAnyBudgetLinesPlanned: false,
        setHasAgreementChanged: vi.fn(),
        goBack: vi.fn(),
        goToNext: vi.fn(),
        isReviewMode: false,
        isEditMode: false,
        setIsEditMode: vi.fn(),
        selectedAgreementId: undefined,
        cancelHeading: undefined,
        exitHeading: undefined
    };
    const merged = { ...defaults, ...args };
    return renderHook(() =>
        useAgreementEditForm(
            merged.isAgreementAwarded,
            merged.areAnyBudgetLinesPlanned,
            merged.setHasAgreementChanged,
            merged.goBack,
            merged.goToNext,
            merged.isReviewMode,
            merged.isEditMode,
            merged.setIsEditMode,
            merged.selectedAgreementId,
            merged.cancelHeading,
            merged.exitHeading
        )
    );
};

const setLazyQueryResult = (count) => {
    unwrapMock.mockResolvedValueOnce({ count, agreements: [] });
    triggerGetAgreementsMock.mockReturnValueOnce({ unwrap: unwrapMock });
};

afterEach(() => {
    mockShowBlockerModal = false;
});

describe("useAgreementEditForm uniqueness checks", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        useLocationMock.mockReturnValue({ pathname: "/agreements/create" });
        useSelectorMock.mockReturnValue(false);
        hasStateChangedMock.mockReturnValue(false);
        useEditAgreementDispatchMock.mockReturnValue(vi.fn());
        useSetStateMock.mockReturnValue(vi.fn());
        useUpdateAgreementMock.mockReturnValue(vi.fn());
        useEditAgreementMock.mockReturnValue(makeEditState());
    });

    it("clears the title error when the value is empty", async () => {
        useEditAgreementMock.mockReturnValue(makeEditState({ agreement_type: "CONTRACT" }));
        const { result } = renderUseAgreementEditForm();

        await act(async () => {
            result.current.checkUniqueOnBlur("name", "   ");
        });

        // No API call for empty/whitespace input
        expect(triggerGetAgreementsMock).not.toHaveBeenCalled();
        expect(result.current.uniquenessErrors.name).toEqual([]);
    });

    it("skips the title check when no agreement_type is selected", async () => {
        useEditAgreementMock.mockReturnValue(makeEditState({ agreement_type: undefined }));
        const { result } = renderUseAgreementEditForm();

        await act(async () => {
            result.current.checkUniqueOnBlur("name", "Some Title");
        });

        expect(triggerGetAgreementsMock).not.toHaveBeenCalled();
    });

    it("sets a duplicate-title error when a conflict is found in create mode", async () => {
        useEditAgreementMock.mockReturnValue(makeEditState({ agreement_type: "CONTRACT" }));
        setLazyQueryResult(1);

        const { result } = renderUseAgreementEditForm();

        await act(async () => {
            await result.current.checkUniqueOnBlur.flush();
            result.current.checkUniqueOnBlur("name", "Existing Title");
            await result.current.checkUniqueOnBlur.flush();
        });

        await waitFor(() => {
            expect(result.current.uniquenessErrors.name).toEqual(["This title already exists. Try a different one"]);
        });
        expect(triggerGetAgreementsMock).toHaveBeenCalledWith({
            filters: {
                agreementName: [{ name: "Existing Title" }],
                agreementType: [{ type: "CONTRACT" }]
            },
            page: 0,
            limit: 1
        });
    });

    it("does not flag the current agreement as a duplicate of itself in edit mode", async () => {
        useEditAgreementMock.mockReturnValue(
            makeEditState({
                id: 42,
                agreement_type: "CONTRACT",
                name: "My Title"
            })
        );
        setLazyQueryResult(1);

        const { result } = renderUseAgreementEditForm({ isEditMode: true });

        await act(async () => {
            result.current.checkUniqueOnBlur("name", "My Title");
            await result.current.checkUniqueOnBlur.flush();
        });

        await waitFor(() => {
            expect(result.current.uniquenessErrors.name).toEqual([]);
        });
    });

    it("flags a conflict in edit mode when the title matches a different agreement", async () => {
        useEditAgreementMock.mockReturnValue(
            makeEditState({
                id: 42,
                agreement_type: "CONTRACT",
                name: "Original Title"
            })
        );
        setLazyQueryResult(1);

        const { result } = renderUseAgreementEditForm({ isEditMode: true });

        await act(async () => {
            result.current.checkUniqueOnBlur("name", "Different Existing Title");
            await result.current.checkUniqueOnBlur.flush();
        });

        await waitFor(() => {
            expect(result.current.uniquenessErrors.name).toEqual(["This title already exists. Try a different one"]);
        });
    });

    it("sets a duplicate-nickname error when a conflict is found", async () => {
        useEditAgreementMock.mockReturnValue(makeEditState({ agreement_type: "CONTRACT" }));
        setLazyQueryResult(1);

        const { result } = renderUseAgreementEditForm();

        await act(async () => {
            result.current.checkUniqueOnBlur("nick_name", "Taken");
            await result.current.checkUniqueOnBlur.flush();
        });

        await waitFor(() => {
            expect(result.current.uniquenessErrors.nick_name).toEqual([
                "This nickname already exists. Try a different one"
            ]);
        });
        expect(triggerGetAgreementsMock).toHaveBeenCalledWith({
            filters: { nickName: ["Taken"] },
            page: 0,
            limit: 1
        });
    });

    it("skips the nickname uniqueness check when the value is only whitespace", async () => {
        useEditAgreementMock.mockReturnValue(makeEditState({ agreement_type: "CONTRACT" }));
        const { result } = renderUseAgreementEditForm();

        await act(async () => {
            result.current.checkUniqueOnBlur("nick_name", "   ");
            await result.current.checkUniqueOnBlur.flush();
        });

        expect(triggerGetAgreementsMock).not.toHaveBeenCalled();
        expect(result.current.uniquenessErrors.nick_name).toEqual([]);
    });

    it("clears errors and does not throw when the API call fails", async () => {
        useEditAgreementMock.mockReturnValue(makeEditState({ agreement_type: "CONTRACT" }));
        unwrapMock.mockRejectedValueOnce(new Error("network down"));
        triggerGetAgreementsMock.mockReturnValueOnce({ unwrap: unwrapMock });

        const { result } = renderUseAgreementEditForm();

        await act(async () => {
            result.current.checkUniqueOnBlur("name", "Anything");
            await result.current.checkUniqueOnBlur.flush();
        });

        await waitFor(() => {
            expect(result.current.uniquenessErrors.name).toEqual([]);
        });
    });

    it("disables the Continue button while uniqueness errors exist", async () => {
        useEditAgreementMock.mockReturnValue(
            makeEditState({
                agreement_type: "CONTRACT",
                name: "Existing Title",
                project_id: 5
            })
        );
        setLazyQueryResult(1);

        const { result } = renderUseAgreementEditForm();

        await act(async () => {
            result.current.checkUniqueOnBlur("name", "Existing Title");
            await result.current.checkUniqueOnBlur.flush();
        });

        await waitFor(() => {
            expect(result.current.shouldDisableBtn).toBe(true);
        });
    });
});

describe("useAgreementEditForm scrolls to first conflicting field on submit", () => {
    let rafSpy;

    beforeEach(() => {
        vi.clearAllMocks();
        useLocationMock.mockReturnValue({ pathname: "/agreements/create" });
        useSelectorMock.mockReturnValue(false);
        hasStateChangedMock.mockReturnValue(false);
        useEditAgreementDispatchMock.mockReturnValue(vi.fn());
        useSetStateMock.mockReturnValue(vi.fn());
        useUpdateAgreementMock.mockReturnValue(vi.fn());
        useEditAgreementMock.mockReturnValue(makeEditState());
        rafSpy = vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => {
            cb();
            return 0;
        });
    });

    afterEach(() => {
        rafSpy.mockRestore();
    });

    it("handleContinue scrolls to the title field when the title is a duplicate", async () => {
        useEditAgreementMock.mockReturnValue(makeEditState({ agreement_type: "CONTRACT", name: "Existing Title" }));
        setLazyQueryResult(1);

        const goToNext = vi.fn();
        const { result } = renderUseAgreementEditForm({ goToNext });

        await act(async () => {
            await result.current.handleContinue();
        });

        expect(scrollToCenterMock).toHaveBeenCalledWith("name");
        expect(goToNext).not.toHaveBeenCalled();
        expect(updateAgreementMock).not.toHaveBeenCalled();
    });

    it("handleDraft scrolls to the nickname field when only the nickname is a duplicate", async () => {
        useEditAgreementMock.mockReturnValue(
            makeEditState({ agreement_type: "CONTRACT", name: "Unique Title", nick_name: "Taken" })
        );
        // First call resolves the title check (no conflict), second resolves the nickname check (conflict).
        unwrapMock.mockResolvedValueOnce({ count: 0, agreements: [] });
        unwrapMock.mockResolvedValueOnce({ count: 1, agreements: [] });
        triggerGetAgreementsMock.mockReturnValue({ unwrap: unwrapMock });

        const { result } = renderUseAgreementEditForm();

        await act(async () => {
            await result.current.handleDraft();
        });

        expect(scrollToCenterMock).toHaveBeenCalledWith("nickname");
        expect(navigateMock).not.toHaveBeenCalledWith("/agreements");
    });

    it("does not scroll when both title and nickname pass uniqueness checks", async () => {
        useEditAgreementMock.mockReturnValue(
            makeEditState({ agreement_type: "CONTRACT", name: "Unique Title", nick_name: "UniqueNick" })
        );
        unwrapMock.mockResolvedValueOnce({ count: 0, agreements: [] });
        unwrapMock.mockResolvedValueOnce({ count: 0, agreements: [] });
        triggerGetAgreementsMock.mockReturnValue({ unwrap: unwrapMock });

        const { result } = renderUseAgreementEditForm();

        await act(async () => {
            await result.current.handleContinue();
        });

        expect(scrollToCenterMock).not.toHaveBeenCalled();
    });

    it("handleContinue treats whitespace-only nickname as empty and does not block submission", async () => {
        useEditAgreementMock.mockReturnValue(
            makeEditState({ agreement_type: "CONTRACT", name: "Valid Title", nick_name: "   " })
        );
        // Title check passes (no conflict), nickname is whitespace so no API call for it
        unwrapMock.mockResolvedValueOnce({ count: 0, agreements: [] });
        triggerGetAgreementsMock.mockReturnValue({ unwrap: unwrapMock });

        const goToNext = vi.fn();
        const { result } = renderUseAgreementEditForm({ goToNext });

        await act(async () => {
            await result.current.handleContinue();
        });

        expect(scrollToCenterMock).not.toHaveBeenCalled();
        expect(result.current.uniquenessErrors.nick_name).toEqual([]);
    });

    it("handleDraft treats whitespace-only nickname as empty and does not block submission", async () => {
        useEditAgreementMock.mockReturnValue(
            makeEditState({ agreement_type: "CONTRACT", name: "Valid Title", nick_name: "\t\n" })
        );
        unwrapMock.mockResolvedValueOnce({ count: 0, agreements: [] });
        triggerGetAgreementsMock.mockReturnValue({ unwrap: unwrapMock });

        const { result } = renderUseAgreementEditForm();

        await act(async () => {
            await result.current.handleDraft();
        });

        expect(scrollToCenterMock).not.toHaveBeenCalled();
        expect(result.current.uniquenessErrors.nick_name).toEqual([]);
    });
});

describe("useAgreementEditForm - handleDraft creates new agreements", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        useLocationMock.mockReturnValue({ pathname: "/agreements/create" });
        useSelectorMock.mockReturnValue(false);
        hasStateChangedMock.mockReturnValue(true);
        useEditAgreementDispatchMock.mockReturnValue(vi.fn());
        useSetStateMock.mockReturnValue(vi.fn());
        useUpdateAgreementMock.mockReturnValue(vi.fn());
        addAgreementMock.mockReturnValue({ unwrap: () => Promise.resolve({ id: 1 }) });
        updateAgreementMock.mockReturnValue({ unwrap: () => Promise.resolve({}) });
        unwrapMock.mockResolvedValue({ count: 0, agreements: [] });
        triggerGetAgreementsMock.mockReturnValue({ unwrap: unwrapMock });
    });

    it("calls addAgreement when agreement has no id (new draft)", async () => {
        useEditAgreementMock.mockReturnValue(
            makeEditState({
                name: "Test Agreement",
                agreement_type: "CONTRACT",
                team_members: [{ id: 1, full_name: "Test User" }]
            })
        );

        const { result } = renderUseAgreementEditForm();

        await act(async () => {
            await result.current.handleDraft();
        });

        expect(addAgreementMock).toHaveBeenCalled();
        // Bypasses the navigation blocker and defers navigation to the success alert's
        // redirectUrl instead of calling navigate() directly, so the "unsaved changes"
        // modal does not appear (issue #5910).
        expect(setIsCancellingMock).toHaveBeenCalledWith(true);
        expect(setAlertMock).toHaveBeenCalledWith(
            expect.objectContaining({
                type: "success",
                heading: "Agreement Draft Saved",
                redirectUrl: "/agreements"
            })
        );
        expect(navigateMock).not.toHaveBeenCalledWith("/agreements");
    });

    it("does NOT call addAgreement when agreement has an id (existing agreement)", async () => {
        useEditAgreementMock.mockReturnValue(
            makeEditState({
                id: 123,
                name: "Existing Agreement",
                agreement_type: "CONTRACT",
                team_members: [{ id: 1, full_name: "Test User" }]
            })
        );

        const { result } = renderUseAgreementEditForm();

        await act(async () => {
            await result.current.handleDraft();
        });

        expect(addAgreementMock).not.toHaveBeenCalled();
        // Existing draft with changes: saveAgreement("/agreements") updates it and carries the
        // redirectUrl on its own success alert, so navigate() is not called directly.
        expect(setIsCancellingMock).toHaveBeenCalledWith(true);
        expect(setAlertMock).toHaveBeenCalledWith(
            expect.objectContaining({
                type: "success",
                heading: "Agreement Updated",
                redirectUrl: "/agreements"
            })
        );
        expect(navigateMock).not.toHaveBeenCalledWith("/agreements");
    });

    it("shows error alert when addAgreement fails", async () => {
        useEditAgreementMock.mockReturnValue(
            makeEditState({
                name: "Test Agreement",
                agreement_type: "CONTRACT",
                team_members: []
            })
        );
        addAgreementMock.mockReturnValue({ unwrap: () => Promise.reject(new Error("API error")) });

        const { result } = renderUseAgreementEditForm();

        await act(async () => {
            await result.current.handleDraft();
        });

        expect(addAgreementMock).toHaveBeenCalled();
        expect(setAlertMock).toHaveBeenCalledWith(
            expect.objectContaining({
                type: "error",
                heading: "Error",
                message: "An error occurred while saving the agreement."
            })
        );
        expect(navigateMock).not.toHaveBeenCalledWith("/agreements");
    });

    it("does not set error alert when updateAgreement fails (saveAgreement handles it)", async () => {
        useEditAgreementMock.mockReturnValue(
            makeEditState({
                id: 123,
                name: "Existing Agreement",
                agreement_type: "CONTRACT",
                team_members: [{ id: 1, full_name: "Test User" }]
            })
        );
        updateAgreementMock.mockReturnValue({ unwrap: () => Promise.reject(new Error("Update failed")) });

        const { result } = renderUseAgreementEditForm();

        await act(async () => {
            await result.current.handleDraft();
        });

        expect(addAgreementMock).not.toHaveBeenCalled();
        expect(setAlertMock).toHaveBeenCalledTimes(1);
        expect(setAlertMock).toHaveBeenCalledWith(
            expect.objectContaining({
                type: "error",
                heading: "Error",
                redirectUrl: "/error"
            })
        );
        expect(navigateMock).not.toHaveBeenCalledWith("/agreements");
    });

    it("says why a COR change was refused and stays on the form (#3269)", async () => {
        const reason =
            "The COR change is in a contract modification that is in review, so the COR can't be changed until the modification is approved or declined.";
        useEditAgreementMock.mockReturnValue(
            makeEditState({
                id: 123,
                name: "Existing Agreement",
                agreement_type: "CONTRACT",
                team_members: [{ id: 1, full_name: "Test User" }]
            })
        );
        updateAgreementMock.mockReturnValue({
            unwrap: () => Promise.reject({ status: 400, data: { errors: { project_officer_id: [reason] } } })
        });

        const { result } = renderUseAgreementEditForm();

        await act(async () => {
            await result.current.handleDraft();
        });

        expect(setAlertMock).toHaveBeenCalledTimes(1);
        expect(setAlertMock).toHaveBeenCalledWith({
            type: "error",
            heading: "Error",
            message:
                "The COR change is in a contract modification that is in review, so the COR can&#39;t be changed until the modification is approved or declined."
        });
    });

    it("escapes backend error text shown in the alert", async () => {
        useEditAgreementMock.mockReturnValue(
            makeEditState({
                id: 123,
                name: "Existing Agreement",
                agreement_type: "CONTRACT",
                team_members: [{ id: 1, full_name: "Test User" }]
            })
        );
        updateAgreementMock.mockReturnValue({
            unwrap: () =>
                Promise.reject({ status: 400, data: { errors: { project_officer_id: ["Name <b>x</b> & y"] } } })
        });

        const { result } = renderUseAgreementEditForm();

        await act(async () => {
            await result.current.handleDraft();
        });

        expect(setAlertMock).toHaveBeenCalledWith({
            type: "error",
            heading: "Error",
            message: "Name &lt;b&gt;x&lt;/b&gt; &amp; y"
        });
    });
});

describe("useAgreementEditForm - isGrant and handleAgreementFilterChange", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        useLocationMock.mockReturnValue({ pathname: "/agreements/create" });
        useSelectorMock.mockReturnValue(false);
        hasStateChangedMock.mockReturnValue(false);
        useEditAgreementDispatchMock.mockReturnValue(vi.fn());
        useSetStateMock.mockReturnValue(vi.fn());
        useUpdateAgreementMock.mockReturnValue(vi.fn());
    });

    it("isGrant is true when agreement_type is GRANT", () => {
        useEditAgreementMock.mockReturnValue(makeEditState({ agreement_type: "GRANT" }));
        const { result } = renderUseAgreementEditForm();
        expect(result.current.isGrant).toBe(true);
    });

    it("isGrant is false when agreement_type is CONTRACT", () => {
        useEditAgreementMock.mockReturnValue(makeEditState({ agreement_type: "CONTRACT" }));
        const { result } = renderUseAgreementEditForm();
        expect(result.current.isGrant).toBe(false);
    });

    it("handleAgreementFilterChange clears contract-only state when switching to GRANT", () => {
        const dispatchMock = vi.fn();
        useEditAgreementDispatchMock.mockReturnValue(dispatchMock);

        const setContractTypeMock = vi.fn();
        const setServiceReqTypeMock = vi.fn();
        const setAgreementReasonMock = vi.fn();
        const setAgreementVendorMock = vi.fn();
        const setAgreementNotesMock = vi.fn();
        const setAgreementTypeMock = vi.fn();
        const setSelectedProductServiceCodeMock = vi.fn();
        const setSelectedProjectOfficerMock = vi.fn();
        const setSelectedAlternateProjectOfficerMock = vi.fn();

        useUpdateAgreementMock.mockImplementation((key) => {
            if (key === "contract_type") return setContractTypeMock;
            if (key === "service_requirement_type") return setServiceReqTypeMock;
            if (key === "agreement_reason") return setAgreementReasonMock;
            if (key === "vendor") return setAgreementVendorMock;
            if (key === "notes") return setAgreementNotesMock;
            if (key === "agreement_type") return setAgreementTypeMock;
            return vi.fn();
        });
        useSetStateMock.mockImplementation((key) => {
            if (key === "selected_product_service_code") return setSelectedProductServiceCodeMock;
            if (key === "selected_project_officer") return setSelectedProjectOfficerMock;
            if (key === "selected_alternate_project_officer") return setSelectedAlternateProjectOfficerMock;
            return vi.fn();
        });

        useEditAgreementMock.mockReturnValue(makeEditState({ agreement_type: "CONTRACT" }));
        const { result } = renderUseAgreementEditForm();

        act(() => {
            result.current.handleAgreementFilterChange("GRANT");
        });

        expect(setAgreementTypeMock).toHaveBeenCalledWith("GRANT");
        expect(setContractTypeMock).toHaveBeenCalledWith(null);
        expect(setServiceReqTypeMock).toHaveBeenCalledWith(null);
        expect(setAgreementReasonMock).toHaveBeenCalledWith(null);
        expect(setAgreementVendorMock).toHaveBeenCalledWith(null);
        expect(setAgreementNotesMock).toHaveBeenCalledWith(null);
        expect(setSelectedProductServiceCodeMock).toHaveBeenCalledWith(null);
        expect(setSelectedProjectOfficerMock).toHaveBeenCalledWith(null);
        expect(setSelectedAlternateProjectOfficerMock).toHaveBeenCalledWith(null);
        expect(dispatchMock).toHaveBeenCalledWith({ type: "UPDATE_AGREEMENT", key: "team_members", value: [] });
        expect(dispatchMock).toHaveBeenCalledWith({ type: "SET_RESEARCH_METHODOLOGIES", payload: [] });
        expect(dispatchMock).toHaveBeenCalledWith({ type: "SET_SPECIAL_TOPICS", payload: [] });
        // issue #6230 — a component added under the previous type must not ride along.
        expect(dispatchMock).toHaveBeenCalledWith({ type: "CLEAR_SERVICES_COMPONENTS" });
    });

    it("handleAgreementFilterChange clears grant-only fields when switching away from GRANT", () => {
        const dispatchMock = vi.fn();
        useEditAgreementDispatchMock.mockReturnValue(dispatchMock);

        const setNofoNumberMock = vi.fn();
        const setFundingPeriodMonthsMock = vi.fn();
        const setSelectedAlternateProjectOfficerMock = vi.fn();
        const setAlternateProjectOfficerIdMock = vi.fn();
        const setServiceReqTypeMock = vi.fn();

        useUpdateAgreementMock.mockImplementation((key) => {
            if (key === "nofo_number") return setNofoNumberMock;
            if (key === "funding_period_months") return setFundingPeriodMonthsMock;
            if (key === "alternate_project_officer_id") return setAlternateProjectOfficerIdMock;
            if (key === "service_requirement_type") return setServiceReqTypeMock;
            return vi.fn();
        });
        useSetStateMock.mockImplementation((key) => {
            if (key === "selected_alternate_project_officer") return setSelectedAlternateProjectOfficerMock;
            return vi.fn();
        });

        useEditAgreementMock.mockReturnValue(makeEditState({ agreement_type: "GRANT" }));
        const { result } = renderUseAgreementEditForm();

        act(() => {
            result.current.handleAgreementFilterChange("CONTRACT");
        });

        expect(setNofoNumberMock).toHaveBeenCalledWith(null);
        expect(dispatchMock).toHaveBeenCalledWith({ type: "SET_ALN_NUMBERS", payload: [] });
        expect(setFundingPeriodMonthsMock).toHaveBeenCalledWith(null);
        // Alternate PO / Project Specialist is a SHARED field — must NOT be cleared on this transition.
        expect(setSelectedAlternateProjectOfficerMock).not.toHaveBeenCalled();
        expect(setAlternateProjectOfficerIdMock).not.toHaveBeenCalled();
        // issue #6230 — GRANT nulled service_requirement_type; switching back to CONTRACT must
        // restore the Non-Severable default rather than leaving it null.
        expect(setServiceReqTypeMock).toHaveBeenCalledWith("NON_SEVERABLE");
        // Services Components cannot be added while the agreement was GRANT (step 3 shows the
        // grant-numbers form instead), so nothing to clear on the way back out.
        expect(dispatchMock).not.toHaveBeenCalledWith({ type: "CLEAR_SERVICES_COMPONENTS" });
        // issue #6230 — a grant number added under the previous GRANT selection must not ride
        // along in the non-grant create payload.
        expect(dispatchMock).toHaveBeenCalledWith({ type: "CLEAR_GRANT_NUMBERS" });
    });

    it("handleAgreementFilterChange restores the Non-Severable default when switching to PARTNER", () => {
        const dispatchMock = vi.fn();
        useEditAgreementDispatchMock.mockReturnValue(dispatchMock);

        const setServiceReqTypeMock = vi.fn();
        useUpdateAgreementMock.mockImplementation((key) => {
            if (key === "service_requirement_type") return setServiceReqTypeMock;
            return vi.fn();
        });

        useEditAgreementMock.mockReturnValue(makeEditState({ agreement_type: "CONTRACT" }));
        const { result } = renderUseAgreementEditForm();

        act(() => {
            result.current.handleAgreementFilterChange("PARTNER");
        });

        expect(setServiceReqTypeMock).toHaveBeenCalledWith("NON_SEVERABLE");
        expect(dispatchMock).not.toHaveBeenCalledWith({ type: "CLEAR_SERVICES_COMPONENTS" });
    });

    it("preserves an explicit SEVERABLE selection when toggling between non-grant types", () => {
        // Regression guard: CONTRACT/DIRECT_OBLIGATION/PARTNER never null
        // service_requirement_type themselves (only the GRANT branch does), so restoring the
        // default here must not clobber a value the user already set. (issue #6230)
        const dispatchMock = vi.fn();
        useEditAgreementDispatchMock.mockReturnValue(dispatchMock);

        const setServiceReqTypeMock = vi.fn();
        useUpdateAgreementMock.mockImplementation((key) => {
            if (key === "service_requirement_type") return setServiceReqTypeMock;
            return vi.fn();
        });

        useEditAgreementMock.mockReturnValue(
            makeEditState({ agreement_type: "CONTRACT", service_requirement_type: "SEVERABLE" })
        );
        const { result } = renderUseAgreementEditForm();

        act(() => {
            result.current.handleAgreementFilterChange("DIRECT_OBLIGATION");
        });

        expect(setServiceReqTypeMock).not.toHaveBeenCalled();
        expect(dispatchMock).not.toHaveBeenCalledWith({ type: "CLEAR_SERVICES_COMPONENTS" });
    });
});

describe("useAgreementEditForm - grant details pre-populate and save", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        useLocationMock.mockReturnValue({ pathname: "/agreements/1" });
        useSelectorMock.mockReturnValue(false);
        // hasAgreementChanged must be true so saveAgreement doesn't short-circuit.
        hasStateChangedMock.mockReturnValue(true);
        useEditAgreementDispatchMock.mockReturnValue(vi.fn());
        useSetStateMock.mockReturnValue(vi.fn());
        useUpdateAgreementMock.mockReturnValue(vi.fn());
        updateAgreementMock.mockReturnValue({ unwrap: () => Promise.resolve({}) });
    });

    it("pre-populates grant detail fields from the existing agreement", () => {
        useEditAgreementMock.mockReturnValue(
            makeEditState({
                id: 42,
                agreement_type: "GRANT",
                name: "Existing Grant",
                nofo_number: "NOFO-2026-01",
                aln_numbers: ["93.600"],
                funding_period_months: 18
            })
        );

        const { result } = renderUseAgreementEditForm();

        expect(result.current.isGrant).toBe(true);
        expect(result.current.nofoNumber).toBe("NOFO-2026-01");
        expect(result.current.alnNumbers).toEqual(["93.600"]);
        expect(result.current.fundingPeriodMonths).toBe(18);
    });

    it("includes grant detail fields in the updateAgreement payload on save", async () => {
        useEditAgreementMock.mockReturnValue(
            makeEditState({
                id: 42,
                agreement_type: "GRANT",
                name: "Existing Grant",
                nofo_number: "NOFO-UPDATED",
                aln_numbers: ["93.600"],
                funding_period_months: 24,
                team_members: []
            })
        );

        const { result } = renderUseAgreementEditForm();

        await act(async () => {
            await result.current.saveAgreement();
        });

        expect(updateAgreementMock).toHaveBeenCalledWith(
            expect.objectContaining({
                id: 42,
                data: expect.objectContaining({
                    nofo_number: "NOFO-UPDATED",
                    aln_numbers: ["93.600"],
                    funding_period_months: 24
                })
            })
        );
    });
});

describe("useAgreementEditForm - runValidate project_officer validation", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        useLocationMock.mockReturnValue({ pathname: "/agreements/1/edit" });
        useSelectorMock.mockReturnValue(false);
        hasStateChangedMock.mockReturnValue(false);
        useEditAgreementDispatchMock.mockReturnValue(vi.fn());
        useSetStateMock.mockReturnValue(vi.fn());
        useUpdateAgreementMock.mockReturnValue(vi.fn());
    });

    it("clears project_officer validation error when a valid officer id is provided via override", () => {
        useEditAgreementMock.mockReturnValue(
            makeEditState({
                agreement_type: "CONTRACT",
                project_officer_id: null
            })
        );

        const { result, rerender } = renderUseAgreementEditForm({ isReviewMode: true });

        act(() => {
            result.current.runValidate("project_officer", 5, { project_officer_id: 5 });
        });
        rerender();

        const errors = result.current.res.getErrors("project_officer");
        expect(errors).toEqual([]);
    });

    it("shows project_officer validation error when value is null (cleared)", () => {
        useEditAgreementMock.mockReturnValue(
            makeEditState({
                agreement_type: "CONTRACT",
                project_officer_id: 5
            })
        );

        const { result, rerender } = renderUseAgreementEditForm({ isReviewMode: true });

        act(() => {
            result.current.runValidate("project_officer", null, { project_officer_id: null });
        });
        rerender();

        const errors = result.current.res.getErrors("project_officer");
        expect(errors).toContain("This is required information");
    });

    it("isReviewMode effect flags a new unsaved agreement so the required service_requirement_type check fires", () => {
        // Regression guard: this effect's suite.run() must pass isNewAgreement like runValidate
        // does, or the AgreementEditFormSuite required-field rule (gated on data.isNewAgreement)
        // silently never runs for it. Uses a non-CONTRACT/AA type so this only passes via the
        // isNewAgreement branch, not the separately-required CONTRACT/AA branch. (issue #6230)
        useEditAgreementMock.mockReturnValue(
            makeEditState({
                id: undefined,
                agreement_type: "DIRECT_OBLIGATION",
                service_requirement_type: null
            })
        );

        const { result, rerender } = renderUseAgreementEditForm({ isReviewMode: true });
        rerender();

        const errors = result.current.res.getErrors("service_requirement_type");
        expect(errors).toContain("This is required information");
    });
});

describe("useAgreementEditForm - procurement-shop change request gating (SKIP_CR_FOR_DRAFT_PLANNED)", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        useLocationMock.mockReturnValue({ pathname: "/agreements/1/edit" });
        useSelectorMock.mockReturnValue(false); // not superuser
        // useHasStateChanged is used for both the agreement and the selected procurement shop;
        // returning true makes hasProcurementShopChanged true (the proc-shop change condition).
        hasStateChangedMock.mockReturnValue(true);
        useEditAgreementDispatchMock.mockReturnValue(vi.fn());
        useSetStateMock.mockReturnValue(vi.fn());
        useUpdateAgreementMock.mockReturnValue(vi.fn());
        useEditAgreementMock.mockReturnValue(
            makeEditState({ id: 42, agreement_type: "CONTRACT", name: "Proc Shop Agreement" })
        );
        // No title/nickname uniqueness conflict so handleContinue reaches the save/modal branch.
        setLazyQueryResult(0);
        setLazyQueryResult(0);
        updateAgreementMock.mockReturnValue({ unwrap: vi.fn().mockResolvedValue({ id: 42 }) });
    });

    it("requires a change request (shows modal) when the flag is OFF and a planned BL exists", async () => {
        useGetVersionQueryMock.mockReturnValue({ data: { version: "1.0.0", skip_cr_for_draft_planned: false } });

        const { result } = renderUseAgreementEditForm({ areAnyBudgetLinesPlanned: true });

        expect(result.current.shouldRequestChange).toBe(true);

        await act(async () => {
            await result.current.handleContinue();
        });

        expect(result.current.showModal).toBe(true);
        expect(result.current.modalProps.heading).toContain("Procurement Shop");
        expect(result.current.modalProps.actionButtonText).toBe("Send to Approval");
    });

    it("skips the change request (no modal, saves directly) when the flag is ON", async () => {
        useGetVersionQueryMock.mockReturnValue({ data: { version: "1.0.0", skip_cr_for_draft_planned: true } });

        const { result } = renderUseAgreementEditForm({ areAnyBudgetLinesPlanned: true, goToNext: vi.fn() });

        expect(result.current.shouldRequestChange).toBe(false);

        await act(async () => {
            await result.current.handleContinue();
        });

        // No approval modal — the change is saved directly.
        expect(result.current.showModal).toBe(false);
        expect(updateAgreementMock).toHaveBeenCalled();
    });
});

describe("useAgreementEditForm - procurement shop lock from backend _meta (OPS-6312)", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        useGetVersionQueryMock.mockReturnValue({ data: { skip_cr_for_draft_planned: false } });
        useLocationMock.mockReturnValue({ pathname: "/agreements/1/edit" });
        hasStateChangedMock.mockReturnValue(false);
        useEditAgreementDispatchMock.mockReturnValue(vi.fn());
        useSetStateMock.mockReturnValue(vi.fn());
        useUpdateAgreementMock.mockReturnValue(vi.fn());
    });

    it("disables the dropdown and shows the backend's message when procurementShopLockedMessage is set, even though isAgreementAwarded is false (the production shape — agreements with no is_awarded but a locking budget line)", () => {
        useSelectorMock.mockReturnValue(false); // not superuser
        useEditAgreementMock.mockReturnValue(
            makeEditState({
                id: 522,
                awarding_entity_id: null,
                _meta: {
                    procurementShopLockedMessage:
                        "The Procurement Shop cannot be edited because this agreement has budget lines in Executing or Obligated status."
                }
            })
        );

        const { result } = renderUseAgreementEditForm({ isAgreementAwarded: false });

        expect(result.current.isProcurementShopDisabled).toBe(true);
        expect(result.current.disabledMessage()).toBe(
            "The Procurement Shop cannot be edited because this agreement has budget lines in Executing or Obligated status."
        );
    });

    it("stays disabled with the same message for a superuser — the backend rule has no superuser exemption", () => {
        useSelectorMock.mockReturnValue(true); // superuser
        useEditAgreementMock.mockReturnValue(
            makeEditState({
                id: 10,
                _meta: {
                    procurementShopLockedMessage: "The Procurement Shop cannot be edited on an awarded agreement."
                }
            })
        );

        const { result } = renderUseAgreementEditForm({ isAgreementAwarded: true });

        expect(result.current.isProcurementShopDisabled).toBe(true);
        expect(result.current.disabledMessage()).toBe("The Procurement Shop cannot be edited on an awarded agreement.");
    });

    it("is enabled, with disabledMessage() falling back to 'Disabled', when procurementShopLockedMessage is null", () => {
        useSelectorMock.mockReturnValue(false);
        useEditAgreementMock.mockReturnValue(makeEditState({ id: 7, _meta: { procurementShopLockedMessage: null } }));

        const { result } = renderUseAgreementEditForm({ isAgreementAwarded: false });

        expect(result.current.isProcurementShopDisabled).toBe(false);
        expect(result.current.disabledMessage()).toBe("Disabled");
    });

    it("is enabled when _meta is entirely absent (the create-agreement wizard flow)", () => {
        useSelectorMock.mockReturnValue(false);
        useEditAgreementMock.mockReturnValue(makeEditState({ id: undefined }));

        const { result } = renderUseAgreementEditForm({ isAgreementAwarded: false });

        expect(result.current.isProcurementShopDisabled).toBe(false);
    });

    it("locks the COR with the backend's message while its change is in a contract modification in review (#3269)", () => {
        const message =
            "The COR change is in a contract modification that is in review, so the COR can't be changed until the modification is approved or declined.";
        useSelectorMock.mockReturnValue(true); // superuser: no exemption
        useEditAgreementMock.mockReturnValue(
            makeEditState({ id: 523, _meta: { projectOfficerLockedMessage: message } })
        );

        const { result } = renderUseAgreementEditForm({ isAgreementAwarded: true });

        expect(result.current.isProjectOfficerDisabled).toBe(true);
        expect(result.current.projectOfficerLockedMessage).toBe(message);
    });

    it("leaves the COR editable when projectOfficerLockedMessage is absent", () => {
        useSelectorMock.mockReturnValue(false);
        useEditAgreementMock.mockReturnValue(makeEditState({ id: 523, _meta: {} }));

        const { result } = renderUseAgreementEditForm({ isAgreementAwarded: true });

        expect(result.current.isProjectOfficerDisabled).toBe(false);
    });

    it("no longer depends on agreement.in_review — an unrelated BLI change request in review does not disable the field or show the proc-shop tooltip", () => {
        // Before #6312, disabledMessage() branched on agreement.in_review (true for ANY in-review
        // change request, including BLI-only ones), independent of isProcurementShopDisabled's
        // own gate. That let an awarded agreement with only a BLI CR in review show the
        // "pending edits...for the Procurement Shop" tooltip for the wrong reason. The backend
        // message is now the only source, so an unrelated in-review flag has no effect.
        useSelectorMock.mockReturnValue(false);
        useEditAgreementMock.mockReturnValue(
            makeEditState({
                id: 99,
                in_review: true,
                change_requests_in_review: [{ has_proc_shop_change: false }],
                _meta: { procurementShopLockedMessage: null }
            })
        );

        const { result } = renderUseAgreementEditForm({ isAgreementAwarded: false });

        expect(result.current.isProcurementShopDisabled).toBe(false);
        expect(result.current.disabledMessage()).toBe("Disabled");
    });

    it("keeps shouldRequestChange false when locked, even on the mixed-status shape (areAnyBudgetLinesPlanned true) where useHasStateChanged(null) would otherwise report a change at mount", () => {
        // Guards the fix to shouldRequestChange's `&& !procurementShopLockedMessage` conjunct.
        // Without it, this assertion would still pass vacuously unless areAnyBudgetLinesPlanned
        // is true (it's a required conjunct of shouldRequestChange) — so this must set it true
        // to actually exercise parity gap #4's shape.
        useSelectorMock.mockReturnValue(false); // not superuser/budget-team, so canEditDirectly is false
        hasStateChangedMock.mockReturnValue(true); // simulates useHasStateChanged(null) === true at mount
        useEditAgreementMock.mockReturnValue(
            makeEditState({
                id: 525,
                awarding_entity_id: null,
                _meta: {
                    procurementShopLockedMessage:
                        "The Procurement Shop cannot be edited because this agreement has budget lines in Executing or Obligated status."
                }
            })
        );

        const { result } = renderUseAgreementEditForm({
            isAgreementAwarded: false,
            areAnyBudgetLinesPlanned: true
        });

        expect(result.current.shouldRequestChange).toBe(false);
    });
});

describe("useAgreementEditForm - service_requirement_type on load for existing agreements", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        useSelectorMock.mockReturnValue(false);
        hasStateChangedMock.mockReturnValue(false);
        useEditAgreementDispatchMock.mockReturnValue(vi.fn());
        useSetStateMock.mockReturnValue(vi.fn());
        useUpdateAgreementMock.mockReturnValue(vi.fn());
    });

    it.each([
        ["agreement details edit", "/agreements/123", true],
        ["edit wizard", "/agreements/edit/123", undefined]
    ])("flags a null value on an existing CONTRACT and disables Save (%s)", (_label, pathname, isEditMode) => {
        useLocationMock.mockReturnValue({ pathname });
        useEditAgreementMock.mockReturnValue(
            makeEditState({
                id: 123,
                name: "Legacy Contract",
                project_id: 1,
                agreement_type: "CONTRACT",
                service_requirement_type: null
            })
        );

        const { result, rerender } = renderUseAgreementEditForm({ isEditMode });
        rerender();

        expect(result.current.res.getErrors("service_requirement_type")).toContain("This is required information");
        expect(result.current.shouldDisableBtn).toBe(true);
    });

    it("does not flag an existing CONTRACT that has a value", () => {
        useLocationMock.mockReturnValue({ pathname: "/agreements/123" });
        useEditAgreementMock.mockReturnValue(
            makeEditState({
                id: 123,
                name: "Contract",
                project_id: 1,
                agreement_type: "CONTRACT",
                service_requirement_type: "SEVERABLE"
            })
        );

        const { result, rerender } = renderUseAgreementEditForm({ isEditMode: true });
        rerender();

        expect(result.current.res.getErrors("service_requirement_type")).toEqual([]);
        expect(result.current.res.isTested("service_requirement_type")).toBe(true);
        expect(result.current.shouldDisableBtn).toBe(false);
    });

    it("clears the error and enables Save once the user picks a value", () => {
        useLocationMock.mockReturnValue({ pathname: "/agreements/123" });
        useEditAgreementMock.mockReturnValue(
            makeEditState({
                id: 123,
                name: "Legacy Contract",
                project_id: 1,
                agreement_type: "CONTRACT",
                service_requirement_type: null
            })
        );

        const { result, rerender } = renderUseAgreementEditForm({ isEditMode: true });
        rerender();

        expect(result.current.res.getErrors("service_requirement_type")).toContain("This is required information");
        expect(result.current.shouldDisableBtn).toBe(true);

        useEditAgreementMock.mockReturnValue(
            makeEditState({
                id: 123,
                name: "Legacy Contract",
                project_id: 1,
                agreement_type: "CONTRACT",
                service_requirement_type: "SEVERABLE"
            })
        );
        // The on-load effect's forceServiceReqTypeValidationRerender() call schedules a
        // follow-up render after runValidate mutates the suite's internal state, so a single
        // rerender() (to commit the new agreement) is enough to observe the update.
        rerender();

        expect(result.current.res.getErrors("service_requirement_type")).toEqual([]);
        expect(result.current.res.isTested("service_requirement_type")).toBe(true);
        expect(result.current.shouldDisableBtn).toBe(false);
    });

    it("does not flag a new unsaved agreement on load before the user interacts", () => {
        useLocationMock.mockReturnValue({ pathname: "/agreements/create" });
        useEditAgreementMock.mockReturnValue(
            makeEditState({ id: undefined, agreement_type: "CONTRACT", service_requirement_type: null })
        );

        const { result, rerender } = renderUseAgreementEditForm();
        rerender();

        expect(result.current.res.getErrors("service_requirement_type")).toEqual([]);
    });

    it("does not re-validate service_requirement_type when an unrelated field changes", () => {
        useLocationMock.mockReturnValue({ pathname: "/agreements/123" });
        useEditAgreementMock.mockReturnValue(
            makeEditState({
                id: 123,
                name: "Legacy Contract",
                project_id: 1,
                agreement_type: "CONTRACT",
                service_requirement_type: "SEVERABLE"
            })
        );

        const runSpy = vi.spyOn(suite, "run");
        const { rerender } = renderUseAgreementEditForm({ isEditMode: true });
        rerender();

        const srtRunCalls = () => runSpy.mock.calls.filter(([, field]) => field === "service_requirement_type").length;
        const callsAfterMount = srtRunCalls();
        expect(callsAfterMount).toBeGreaterThan(0);

        // Renaming the agreement produces a new `agreement` object (and thus a new `runValidate`
        // reference), but id and service_requirement_type are unchanged, so the on-load check
        // should not run again.
        useEditAgreementMock.mockReturnValue(
            makeEditState({
                id: 123,
                name: "Legacy Contract Renamed",
                project_id: 1,
                agreement_type: "CONTRACT",
                service_requirement_type: "SEVERABLE"
            })
        );
        rerender();

        expect(srtRunCalls()).toBe(callsAfterMount);

        runSpy.mockRestore();
    });
});

describe("useAgreementEditForm - COR change on an Awarded agreement (OPS-3153)", () => {
    const SAVED_COR = 503;
    const SAVED_ALTERNATE = 520;
    const NEW_COR = 512;
    const savedCorAgreement = (overrides = {}) =>
        makeEditState({
            id: 42,
            agreement_type: "CONTRACT",
            name: "Awarded Agreement",
            project_officer_id: SAVED_COR,
            alternate_project_officer_id: SAVED_ALTERNATE,
            ...overrides
        });

    beforeEach(() => {
        vi.clearAllMocks();
        useLocationMock.mockReturnValue({ pathname: "/agreements/42" });
        useSelectorMock.mockReturnValue(false);
        hasStateChangedMock.mockReturnValue(true);
        useEditAgreementDispatchMock.mockReturnValue(vi.fn());
        useSetStateMock.mockReturnValue(vi.fn());
        useUpdateAgreementMock.mockReturnValue(vi.fn());
        useGetVersionQueryMock.mockReturnValue({ data: { enable_modified_loe_edits: true } });
        setLazyQueryResult(0);
        setLazyQueryResult(0);
        updateAgreementMock.mockReturnValue({ unwrap: vi.fn().mockResolvedValue({ id: 42 }) });
    });

    // Renders with the saved COR first (the hook captures it as the baseline), then with the form's COR.
    const renderWithCor = (formOverrides, args = { isAgreementAwarded: true }) => {
        useEditAgreementMock.mockReturnValue(savedCorAgreement());
        const view = renderUseAgreementEditForm(args);
        useEditAgreementMock.mockReturnValue(savedCorAgreement(formOverrides));
        view.rerender();
        return view;
    };

    it("asks to confirm, with no approval, before saving a COR change to someone other than the Alternate COR", async () => {
        const { result } = renderWithCor({ project_officer_id: NEW_COR });

        expect(result.current.requiresCorModification).toBe(true);

        await act(async () => {
            await result.current.handleContinue();
        });

        expect(result.current.showModal).toBe(true);
        expect(result.current.modalProps.heading).toBe(
            "This agreement has already been awarded and any changes will require a contract modification. Changes on Awarded Agreements will be tracked on the Award & Modifications Tab where you can take further action."
        );
        expect(result.current.modalProps.actionButtonText).toBe("Save Changes");
        expect(result.current.modalProps.secondaryButtonText).toBe("Continue Editing");
        expect(updateAgreementMock).not.toHaveBeenCalled();

        await act(async () => {
            await result.current.modalProps.handleConfirm();
        });

        expect(updateAgreementMock).toHaveBeenCalled();
        expect(setAlertMock).toHaveBeenCalledWith(expect.objectContaining({ heading: "Agreement Updated" }));
    });

    it("keeps the user on the form with the reason when Save Changes is refused because the COR locked (#3269)", async () => {
        const reason =
            "The COR change is in a contract modification that is in review, so the COR can't be changed until the modification is approved or declined.";
        updateAgreementMock.mockReturnValue({
            unwrap: vi.fn().mockRejectedValue({ status: 400, data: { errors: { project_officer_id: [reason] } } })
        });
        const goToNext = vi.fn();
        const setIsEditMode = vi.fn();
        const { result } = renderWithCor(
            { project_officer_id: NEW_COR },
            { isAgreementAwarded: true, isEditMode: true, setIsEditMode, goToNext }
        );

        await act(async () => {
            await result.current.handleContinue();
        });
        await act(async () => {
            await result.current.modalProps.handleConfirm();
        });

        expect(updateAgreementMock).toHaveBeenCalled();
        expect(setAlertMock).toHaveBeenCalledTimes(1);
        expect(setAlertMock).toHaveBeenCalledWith({
            type: "error",
            heading: "Error",
            message:
                "The COR change is in a contract modification that is in review, so the COR can&#39;t be changed until the modification is approved or declined."
        });
        expect(setIsEditMode).not.toHaveBeenCalled();
        expect(goToNext).not.toHaveBeenCalled();
    });

    it("tells the unsaved-changes dialog that a COR change is pending", () => {
        renderWithCor({ project_officer_id: NEW_COR });

        expect(navigationBlockerOptionsMock).toHaveBeenLastCalledWith(
            expect.objectContaining({ requiresCorModification: true })
        );
    });

    it("applies superusers' COR changes the same way", () => {
        useSelectorMock.mockReturnValue(true);

        const { result } = renderWithCor({ project_officer_id: NEW_COR });

        expect(result.current.requiresCorModification).toBe(true);
    });

    it("confirms first when the COR is changed to the saved Alternate COR too (#3269)", async () => {
        const { result } = renderWithCor({ project_officer_id: SAVED_ALTERNATE });

        expect(result.current.requiresCorModification).toBe(true);

        await act(async () => {
            await result.current.handleContinue();
        });

        expect(result.current.showModal).toBe(true);
        expect(updateAgreementMock).not.toHaveBeenCalled();
    });

    it("still confirms when the new COR is an Alternate COR picked in the same edit", () => {
        const { result } = renderWithCor({ project_officer_id: NEW_COR, alternate_project_officer_id: NEW_COR });

        expect(result.current.requiresCorModification).toBe(true);
    });

    it.each([
        ["the agreement isn't awarded", { isAgreementAwarded: false }, { enable_modified_loe_edits: true }],
        ["the flag is off", { isAgreementAwarded: true }, { enable_modified_loe_edits: false }]
    ])("doesn't confirm when %s", (_, args, versionData) => {
        useGetVersionQueryMock.mockReturnValue({ data: versionData });

        const { result } = renderWithCor({ project_officer_id: NEW_COR }, args);

        expect(result.current.requiresCorModification).toBe(false);
    });

    it("clears the Alternate COR when the saved Alternate COR is picked as COR", () => {
        const setters = {};
        useSetStateMock.mockImplementation((key) => (setters[key] ??= vi.fn()));
        const updaters = {};
        useUpdateAgreementMock.mockImplementation((key) => (updaters[key] ??= vi.fn()));
        useEditAgreementMock.mockReturnValue(savedCorAgreement());
        const { result } = renderUseAgreementEditForm({ isAgreementAwarded: true });

        act(() => {
            result.current.changeSelectedProjectOfficer({ id: SAVED_ALTERNATE, full_name: "Alternate" });
        });

        expect(updaters.project_officer_id).toHaveBeenCalledWith(SAVED_ALTERNATE);
        expect(setters.selected_alternate_project_officer).toHaveBeenCalledWith(null);
        expect(updaters.alternate_project_officer_id).toHaveBeenCalledWith(null);
    });

    it.each([
        ["someone else", NEW_COR],
        ["the original COR", SAVED_COR]
    ])("restores the cleared Alternate COR when %s is picked as COR instead", (_, otherCor) => {
        const setters = {};
        useSetStateMock.mockImplementation((key) => (setters[key] ??= vi.fn()));
        const updaters = {};
        useUpdateAgreementMock.mockImplementation((key) => (updaters[key] ??= vi.fn()));
        const savedAlternate = { id: SAVED_ALTERNATE, full_name: "Alternate" };
        useEditAgreementMock.mockReturnValue({
            ...savedCorAgreement(),
            selected_alternate_project_officer: savedAlternate
        });
        const { result } = renderUseAgreementEditForm({ isAgreementAwarded: true });

        act(() => {
            result.current.changeSelectedProjectOfficer(savedAlternate);
        });
        expect(result.current.alternateCorStatusMessage).toBe(
            "Alternate COR cleared because this person is now the COR. You can select a new Alternate COR."
        );

        act(() => {
            result.current.changeSelectedProjectOfficer({ id: otherCor, full_name: "Other" });
        });

        expect(setters.selected_alternate_project_officer).toHaveBeenLastCalledWith(savedAlternate);
        expect(updaters.alternate_project_officer_id).toHaveBeenLastCalledWith(SAVED_ALTERNATE);
        expect(result.current.alternateCorStatusMessage).toBe("Alternate COR Alternate restored.");
    });

    it("still restores the Alternate COR when the promoted person is picked as COR twice", () => {
        const setters = {};
        useSetStateMock.mockImplementation((key) => (setters[key] ??= vi.fn()));
        const savedAlternate = { id: SAVED_ALTERNATE, full_name: "Alternate" };
        useEditAgreementMock.mockReturnValue({
            ...savedCorAgreement(),
            selected_alternate_project_officer: savedAlternate
        });
        const { result, rerender } = renderUseAgreementEditForm({ isAgreementAwarded: true });

        act(() => {
            result.current.changeSelectedProjectOfficer(savedAlternate);
        });
        // After the first pick the Alternate COR box is empty.
        useEditAgreementMock.mockReturnValue({
            ...savedCorAgreement({ project_officer_id: SAVED_ALTERNATE }),
            selected_alternate_project_officer: null
        });
        rerender();
        act(() => {
            result.current.changeSelectedProjectOfficer(savedAlternate);
        });
        act(() => {
            result.current.changeSelectedProjectOfficer({ id: NEW_COR, full_name: "New" });
        });

        expect(setters.selected_alternate_project_officer).toHaveBeenLastCalledWith(savedAlternate);
        expect(result.current.alternateCorStatusMessage).toBe("Alternate COR Alternate restored.");
    });

    it("clears the status message when the COR moves on and there's nothing to restore", () => {
        useEditAgreementMock.mockReturnValue({
            ...savedCorAgreement(),
            selected_alternate_project_officer: null
        });
        const { result } = renderUseAgreementEditForm({ isAgreementAwarded: true });

        act(() => {
            result.current.changeSelectedProjectOfficer({ id: SAVED_ALTERNATE, full_name: "Alternate" });
        });
        expect(result.current.alternateCorStatusMessage).toContain("Alternate COR cleared");

        act(() => {
            result.current.changeSelectedProjectOfficer({ id: NEW_COR, full_name: "New" });
        });

        expect(result.current.alternateCorStatusMessage).toBe("");
    });

    it("doesn't restore the cleared Alternate COR once the user picks a new one", () => {
        const updaters = {};
        useUpdateAgreementMock.mockImplementation((key) => (updaters[key] ??= vi.fn()));
        useEditAgreementMock.mockReturnValue(savedCorAgreement());
        const { result } = renderUseAgreementEditForm({ isAgreementAwarded: true });

        act(() => {
            result.current.changeSelectedProjectOfficer({ id: SAVED_ALTERNATE, full_name: "Alternate" });
        });
        act(() => {
            result.current.changeSelectedAlternateProjectOfficer({ id: 513, full_name: "New Alternate" });
        });
        act(() => {
            result.current.changeSelectedProjectOfficer({ id: NEW_COR, full_name: "New" });
        });

        expect(updaters.alternate_project_officer_id).toHaveBeenLastCalledWith(513);
    });

    it("keeps the Alternate COR when someone else is picked as COR", () => {
        const updaters = {};
        useUpdateAgreementMock.mockImplementation((key) => (updaters[key] ??= vi.fn()));
        useEditAgreementMock.mockReturnValue(savedCorAgreement());
        const { result } = renderUseAgreementEditForm({ isAgreementAwarded: true });

        act(() => {
            result.current.changeSelectedProjectOfficer({ id: NEW_COR, full_name: "New" });
        });

        expect(updaters.alternate_project_officer_id).not.toHaveBeenCalled();
    });
});

describe("useAgreementEditForm reports unsaved changes to its parent", () => {
    beforeEach(async () => {
        vi.clearAllMocks();
        const { default: useHasStateChanged } = await vi.importActual("../../../hooks/useHasStateChanged.hooks");
        hasStateChangedMock.mockImplementation(useHasStateChanged);
        useLocationMock.mockReturnValue({ pathname: "/agreements/create" });
        useSelectorMock.mockReturnValue(false);
        useEditAgreementDispatchMock.mockReturnValue(vi.fn());
        useSetStateMock.mockReturnValue(vi.fn());
        useUpdateAgreementMock.mockReturnValue(vi.fn());
        useEditAgreementMock.mockReturnValue(makeEditState());
    });

    it("reports no changes on load, then reports the change once the agreement is edited", async () => {
        const setHasAgreementChanged = vi.fn();
        const { rerender } = renderUseAgreementEditForm({ setHasAgreementChanged });
        await waitFor(() => expect(setHasAgreementChanged).toHaveBeenLastCalledWith(false));

        useEditAgreementMock.mockReturnValue(makeEditState({ name: "Edited agreement name" }));
        rerender();

        await waitFor(() => expect(setHasAgreementChanged).toHaveBeenLastCalledWith(true));
    });

    it("tracks only the agreement object, not the separate selected_procurement_shop state", async () => {
        const setHasAgreementChanged = vi.fn();
        const { rerender } = renderUseAgreementEditForm({ setHasAgreementChanged });
        await waitFor(() => expect(setHasAgreementChanged).toHaveBeenCalled());

        useEditAgreementMock.mockReturnValue({ ...makeEditState(), selected_procurement_shop: { id: 2 } });
        rerender();

        expect(setHasAgreementChanged).not.toHaveBeenCalledWith(true);
    });
});

// OPS-1081: in create mode, a real navigation away from step 2 (browser Back/Forward, or any
// other attempt to leave /agreements/create) shows an "are you sure you want to exit"
// confirmation when no title has been entered, or a Save-changes prompt once one has. The
// page's own in-page Back button (goBack, wired directly to CreateAgreementFlow's local step
// state in AgreementEditForm.jsx) is a plain state change, not a react-router navigation, so it
// never reaches this guard at all — there's nothing in this hook left to test for that case.
describe("useAgreementEditForm - OPS-1081 exit vs save on browser Back (create mode)", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        useSelectorMock.mockReturnValue(false);
        useEditAgreementDispatchMock.mockReturnValue(vi.fn());
        useSetStateMock.mockReturnValue(vi.fn());
        useUpdateAgreementMock.mockReturnValue(vi.fn());
        updateAgreementMock.mockReturnValue({ unwrap: () => Promise.resolve({}) });
    });

    it("blocks every navigation attempt in create mode, even when nothing has changed yet", () => {
        useLocationMock.mockReturnValue({ pathname: "/agreements/create" });
        // hasAgreementChanged is false — nothing has been typed on step 2 yet (e.g. a user who
        // selected a project on step 1 and immediately presses browser Back on step 2).
        hasStateChangedMock.mockReturnValue(false);
        useEditAgreementMock.mockReturnValue(makeEditState({ name: "" }));

        renderUseAgreementEditForm();

        const lastCall = navigationBlockerOptionsMock.mock.calls.at(-1)[0];
        expect(lastCall.hasChanged).toBe(true);
    });

    it("still gates on hasAgreementChanged outside create mode", () => {
        useLocationMock.mockReturnValue({ pathname: "/agreements/1/edit" });
        hasStateChangedMock.mockReturnValue(false);
        useEditAgreementMock.mockReturnValue(makeEditState({ id: 1, name: "Existing Agreement" }));

        renderUseAgreementEditForm({ isEditMode: true });

        const lastCall = navigationBlockerOptionsMock.mock.calls.at(-1)[0];
        expect(lastCall.hasChanged).toBe(false);
    });

    it("enables the exit content in create mode when no title has been entered", () => {
        useLocationMock.mockReturnValue({ pathname: "/agreements/create" });
        hasStateChangedMock.mockReturnValue(false);
        useEditAgreementMock.mockReturnValue(makeEditState({ name: "" }));

        renderUseAgreementEditForm({ exitHeading: "Are you sure you want to exit?" });

        const lastCall = navigationBlockerOptionsMock.mock.calls.at(-1)[0];
        expect(lastCall.exitConfig.enabled).toBe(true);
        expect(lastCall.exitConfig.heading).toBe("Are you sure you want to exit?");
        expect(lastCall.exitConfig.actionButtonText).toBe("Exit");
    });

    it("disables the exit content once a title has been entered", () => {
        useLocationMock.mockReturnValue({ pathname: "/agreements/create" });
        hasStateChangedMock.mockReturnValue(true);
        useEditAgreementMock.mockReturnValue(makeEditState({ name: "My New Agreement" }));

        renderUseAgreementEditForm();

        const lastCall = navigationBlockerOptionsMock.mock.calls.at(-1)[0];
        expect(lastCall.exitConfig.enabled).toBe(false);
    });

    it("disables the exit content outside create mode even with no title", () => {
        useLocationMock.mockReturnValue({ pathname: "/agreements/create" });
        hasStateChangedMock.mockReturnValue(false);
        useEditAgreementMock.mockReturnValue(makeEditState({ name: "" }));

        renderUseAgreementEditForm({ isEditMode: true });

        const lastCall = navigationBlockerOptionsMock.mock.calls.at(-1)[0];
        expect(lastCall.exitConfig.enabled).toBe(false);
    });

    it("falls back to a default heading when no exitHeading prop is passed", () => {
        useLocationMock.mockReturnValue({ pathname: "/agreements/create" });
        hasStateChangedMock.mockReturnValue(false);
        useEditAgreementMock.mockReturnValue(makeEditState({ name: "" }));

        renderUseAgreementEditForm();

        const lastCall = navigationBlockerOptionsMock.mock.calls.at(-1)[0];
        expect(lastCall.exitConfig.heading).toBe(
            "Are you sure you want to exit creating a new agreement? Your progress will not be saved."
        );
    });

    // OPS-1081: once a title exists, the create wizard's save-before-leaving modal gets its own
    // "Save a draft" wording (and a Continue Editing tertiary button) instead of the generic
    // "Save changes" copy every other useNavigationBlocker caller (CAN Funding, Project Detail,
    // editing an existing agreement) keeps using.
    it("enables saveConfig with the draft-specific copy in create mode", () => {
        useLocationMock.mockReturnValue({ pathname: "/agreements/create" });
        hasStateChangedMock.mockReturnValue(true);
        useEditAgreementMock.mockReturnValue(makeEditState({ name: "My New Agreement" }));

        renderUseAgreementEditForm();

        const lastCall = navigationBlockerOptionsMock.mock.calls.at(-1)[0];
        expect(lastCall.saveConfig.enabled).toBe(true);
        expect(lastCall.saveConfig.heading).toBe("Save a draft before leaving?");
        expect(lastCall.saveConfig.description).toBe(
            "Are you sure you want to exit creating a new agreement? If you leave without saving, this information will be lost."
        );
        expect(lastCall.saveConfig.actionButtonText).toBe("Save Draft");
        expect(lastCall.saveConfig.tertiaryButtonText).toBe("Continue Editing");
    });

    it("disables saveConfig outside create mode", () => {
        useLocationMock.mockReturnValue({ pathname: "/agreements/1/edit" });
        hasStateChangedMock.mockReturnValue(true);
        useEditAgreementMock.mockReturnValue(makeEditState({ id: 1, name: "Existing Agreement" }));

        renderUseAgreementEditForm({ isEditMode: true });

        const lastCall = navigationBlockerOptionsMock.mock.calls.at(-1)[0];
        expect(lastCall.saveConfig.enabled).toBe(false);
    });

    // OPS-1081: saveAgreement only PATCHes an existing agreement — for a brand-new agreement
    // (no id yet, e.g. never explicitly Save-Drafted) it's a no-op, so confirming "Save" on the
    // browser-Back "Save changes before leaving?" prompt used to silently do nothing at all.
    describe("saveChanges passed to the blocker (blockerSaveChanges)", () => {
        it("creates the agreement when it has no id yet", async () => {
            useLocationMock.mockReturnValue({ pathname: "/agreements/create" });
            hasStateChangedMock.mockReturnValue(true);
            useEditAgreementMock.mockReturnValue(
                makeEditState({ id: undefined, name: "My New Agreement", agreement_type: "CONTRACT" })
            );

            renderUseAgreementEditForm();

            const { saveChanges } = navigationBlockerOptionsMock.mock.calls.at(-1)[0];
            await act(async () => {
                await saveChanges(null);
            });

            expect(updateAgreementMock).not.toHaveBeenCalled();
            expect(addAgreementMock).toHaveBeenCalledWith(expect.objectContaining({ name: "My New Agreement" }));
            expect(setAlertMock).toHaveBeenCalledWith(expect.objectContaining({ type: "success" }));
        });

        it("PATCHes instead of creating when the agreement already has an id", async () => {
            useLocationMock.mockReturnValue({ pathname: "/agreements/1/edit" });
            hasStateChangedMock.mockReturnValue(true);
            useEditAgreementMock.mockReturnValue(
                makeEditState({ id: 42, name: "Existing Agreement", agreement_type: "CONTRACT" })
            );
            updateAgreementMock.mockReturnValue({ unwrap: () => Promise.resolve({}) });

            renderUseAgreementEditForm({ isEditMode: true });

            const { saveChanges } = navigationBlockerOptionsMock.mock.calls.at(-1)[0];
            await act(async () => {
                await saveChanges(null);
            });

            expect(updateAgreementMock).toHaveBeenCalled();
            expect(addAgreementMock).not.toHaveBeenCalled();
        });
    });

    // OPS-1081 regression: a rejected addAgreement from blockerSaveChanges used to be silently
    // swallowed — useNavigationBlocker's own catch only surfaces it via onSaveError, and this
    // call previously never passed one.
    it("passes an onSaveError that surfaces an error alert when blockerSaveChanges's create fails", () => {
        useLocationMock.mockReturnValue({ pathname: "/agreements/create" });
        hasStateChangedMock.mockReturnValue(true);
        useEditAgreementMock.mockReturnValue(
            makeEditState({ id: undefined, name: "My New Agreement", agreement_type: "CONTRACT" })
        );

        renderUseAgreementEditForm();

        const { onSaveError } = navigationBlockerOptionsMock.mock.calls.at(-1)[0];
        expect(typeof onSaveError).toBe("function");

        act(() => {
            onSaveError(new Error("create failed"));
        });

        expect(setAlertMock).toHaveBeenCalledWith(
            expect.objectContaining({ type: "error", message: "An error occurred while saving the agreement." })
        );
    });
});

describe("useAgreementEditForm - agreement name in success alerts", () => {
    const NAME = "Study <b>pilot</b> & Co";
    const ESCAPED_NAME = "Study &lt;b&gt;pilot&lt;/b&gt; &amp; Co";

    beforeEach(() => {
        vi.clearAllMocks();
        useLocationMock.mockReturnValue({ pathname: "/agreements/create" });
        useSelectorMock.mockReturnValue(false);
        hasStateChangedMock.mockReturnValue(true);
        useEditAgreementDispatchMock.mockReturnValue(vi.fn());
        useSetStateMock.mockReturnValue(vi.fn());
        useUpdateAgreementMock.mockReturnValue(vi.fn());
        addAgreementMock.mockReturnValue({ unwrap: () => Promise.resolve({ id: 1 }) });
        updateAgreementMock.mockReturnValue({ unwrap: () => Promise.resolve({}) });
        unwrapMock.mockResolvedValue({ count: 0, agreements: [] });
        triggerGetAgreementsMock.mockReturnValue({ unwrap: unwrapMock });
    });

    it("escapes the agreement name in the updated alert", async () => {
        useEditAgreementMock.mockReturnValue(
            makeEditState({ id: 123, name: NAME, agreement_type: "CONTRACT", team_members: [{ id: 1 }] })
        );
        const { result } = renderUseAgreementEditForm();

        await act(async () => {
            await result.current.handleDraft();
        });

        expect(setAlertMock).toHaveBeenCalledWith(
            expect.objectContaining({ message: `The agreement ${ESCAPED_NAME} has been successfully updated.` })
        );
    });

    it("escapes the agreement name in the created alert", async () => {
        useEditAgreementMock.mockReturnValue(
            makeEditState({ name: NAME, agreement_type: "CONTRACT", team_members: [{ id: 1 }] })
        );
        const { result } = renderUseAgreementEditForm();

        await act(async () => {
            await result.current.handleDraft();
        });

        expect(setAlertMock).toHaveBeenCalledWith(
            expect.objectContaining({ message: `The agreement ${ESCAPED_NAME} has been successfully created.` })
        );
    });
});

// [S1] fix (OPS-1081, review round 4): showModal (opened directly by handleCancel/the
// procurement-shop-change confirmation) and showBlockerModal (useNavigationBlocker's own
// save-before-leaving/exit modal) were independent triggers -- pressing browser Back while a
// Cancel confirmation was still open left both ConfirmationModal and SaveChangesAndExitModal
// mounted at once, sharing the same hardcoded ops-modal/ops-modal-heading/ops-modal-description
// ids and each with its own Tab-trap.
describe("useAgreementEditForm - showModal / showBlockerModal mutual exclusion", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        useLocationMock.mockReturnValue({ pathname: "/agreements/1/edit" });
        useSelectorMock.mockReturnValue(false);
        hasStateChangedMock.mockReturnValue(false);
        useEditAgreementDispatchMock.mockReturnValue(vi.fn());
        useSetStateMock.mockReturnValue(vi.fn());
        useUpdateAgreementMock.mockReturnValue(vi.fn());
        useEditAgreementMock.mockReturnValue(
            makeEditState({ id: 42, agreement_type: "CONTRACT", name: "My Agreement" })
        );
        mockShowBlockerModal = false;
    });

    it("closes the Cancel confirmation once the blocker's own save modal takes over, instead of layering on top of it", () => {
        const { result, rerender } = renderUseAgreementEditForm();

        act(() => {
            result.current.handleCancel();
        });
        expect(result.current.showModal).toBe(true);

        mockShowBlockerModal = true;
        rerender();

        expect(result.current.showModal).toBe(false);
    });

    it("leaves showModal untouched when the blocker's own modal is not showing", () => {
        const { result, rerender } = renderUseAgreementEditForm();

        act(() => {
            result.current.handleCancel();
        });

        rerender();

        expect(result.current.showModal).toBe(true);
    });
});
