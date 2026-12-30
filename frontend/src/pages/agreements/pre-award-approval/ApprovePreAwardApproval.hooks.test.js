import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { Provider } from "react-redux";
import { MemoryRouter } from "react-router-dom";
import { setupStore } from "../../../store";
import useApprovePreAwardApproval from "./ApprovePreAwardApproval.hooks";

// Mock the API hooks
vi.mock("../../../api/opsAPI", () => ({
    useGetAgreementByIdQuery: vi.fn(),
    useGetServicesComponentsListQuery: vi.fn(),
    useGetGrantNumbersListQuery: vi.fn(),
    useUpdateProcurementTrackerStepMutation: vi.fn(),
    useGetDocumentsByAgreementIdQuery: vi.fn(),
    useGetAgreementAwardHistoryByIdQuery: () => ({ data: undefined }),
    useGetProcurementTrackersByAgreementIdQuery: vi.fn()
}));

// Mock other hooks
vi.mock("../../../hooks/user.hooks", () => ({
    default: vi.fn()
}));

vi.mock("../../../hooks/use-alert.hooks", () => ({
    default: vi.fn()
}));

vi.mock("../../../helpers/budgetLines.helpers", () => ({
    groupByServicesComponent: vi.fn(),
    groupByGrantNumber: vi.fn(),
    budgetLinesTotal: vi.fn()
}));

const mockUseBlocker = vi.fn(() => ({ state: "unblocked", proceed: vi.fn(), reset: vi.fn() }));

vi.mock("react-router-dom", async () => {
    const actual = await vi.importActual("react-router-dom");
    return {
        ...actual,
        useNavigate: () => vi.fn(),
        useBlocker: (...args) => mockUseBlocker(...args)
    };
});

import {
    useGetAgreementByIdQuery,
    useGetServicesComponentsListQuery,
    useGetGrantNumbersListQuery,
    useUpdateProcurementTrackerStepMutation,
    useGetDocumentsByAgreementIdQuery,
    useGetProcurementTrackersByAgreementIdQuery
} from "../../../api/opsAPI";
import useGetUserFullNameFromId from "../../../hooks/user.hooks";
import useAlert from "../../../hooks/use-alert.hooks";
import { groupByGrantNumber, groupByServicesComponent, budgetLinesTotal } from "../../../helpers/budgetLines.helpers";

// Helper to create test store with auth state
const createTestStore = (authState = {}) => {
    return setupStore({
        auth: {
            activeUser: authState.activeUser || null,
            ...authState
        }
    });
};

const createWrapper = (store) => {
    const Wrapper = ({ children }) => (
        <Provider store={store}>
            <MemoryRouter>{children}</MemoryRouter>
        </Provider>
    );
    Wrapper.displayName = "TestWrapper";
    return Wrapper;
};

describe("useApprovePreAwardApproval", () => {
    const mockAgreement = {
        id: 1,
        name: "Test Agreement",
        display_name: "Agreement 001",
        budget_line_items: [
            {
                id: 1,
                status: "IN_EXECUTION",
                can: {
                    portfolio: {
                        division: {
                            division_director_id: 100,
                            deputy_division_director_id: 101
                        }
                    }
                }
            }
        ]
    };

    const mockStep5 = {
        id: 5,
        step_number: 5,
        approval_requested: true,
        requestor_notes: "Please review",
        approval_status: null
    };

    const mockTrackerData = {
        data: [
            {
                status: "ACTIVE",
                steps: [{ step_number: 1 }, { step_number: 2 }, mockStep5]
            }
        ]
    };

    beforeEach(() => {
        vi.clearAllMocks();

        // Setup default mocks
        useGetAgreementByIdQuery.mockReturnValue({
            data: mockAgreement,
            isLoading: false
        });

        useGetServicesComponentsListQuery.mockReturnValue({
            data: []
        });

        useGetGrantNumbersListQuery.mockReturnValue({ data: [] });

        useUpdateProcurementTrackerStepMutation.mockReturnValue([vi.fn(), {}]);

        useGetDocumentsByAgreementIdQuery.mockReturnValue({
            data: { documents: [] }
        });

        useGetProcurementTrackersByAgreementIdQuery.mockReturnValue({
            data: mockTrackerData
        });

        useGetUserFullNameFromId.mockReturnValue("John Doe");

        useAlert.mockReturnValue({
            setAlert: vi.fn()
        });

        groupByServicesComponent.mockReturnValue([]);

        groupByGrantNumber.mockReturnValue([]);

        budgetLinesTotal.mockReturnValue(0);
    });

    it("should return initial state correctly", () => {
        const store = createTestStore();
        const wrapper = createWrapper(store);
        const { result } = renderHook(() => useApprovePreAwardApproval(1), { wrapper });

        expect(result.current.agreement).toEqual(mockAgreement);
        expect(result.current.isLoading).toBe(false);
        expect(result.current.reviewerNotes).toBe("");
        expect(result.current.showModal).toBe(false);
        expect(result.current.isSubmitting).toBe(false);
        expect(result.current.submitError).toBe("");
    });

    it("should return all budget lines regardless of status", () => {
        const store = createTestStore();
        const wrapper = createWrapper(store);
        const { result } = renderHook(() => useApprovePreAwardApproval(1), { wrapper });

        expect(result.current.allBudgetLines).toHaveLength(1);
        expect(result.current.allBudgetLines[0].status).toBe("IN_EXECUTION");
    });

    it("should extract step 5 data correctly", () => {
        const store = createTestStore();
        const wrapper = createWrapper(store);
        const { result } = renderHook(() => useApprovePreAwardApproval(1), { wrapper });

        expect(result.current.requestorNotes).toBe("Please review");
    });

    it("should identify approval as not processed when status is null", () => {
        const store = createTestStore();
        const wrapper = createWrapper(store);
        const { result } = renderHook(() => useApprovePreAwardApproval(1), { wrapper });

        expect(result.current.approvalAlreadyProcessed).toBe(false);
    });

    it("should identify approval as already processed when status is APPROVED", () => {
        const processedStep5 = { ...mockStep5, approval_status: "APPROVED" };
        useGetProcurementTrackersByAgreementIdQuery.mockReturnValue({
            data: {
                data: [
                    {
                        status: "ACTIVE",
                        steps: [processedStep5]
                    }
                ]
            }
        });

        const store = createTestStore();
        const wrapper = createWrapper(store);
        const { result } = renderHook(() => useApprovePreAwardApproval(1), { wrapper });

        expect(result.current.approvalAlreadyProcessed).toBe(true);
    });

    it("should NOT grant permission to BUDGET_TEAM users (they only enter requisitions after DD approval)", () => {
        const store = createTestStore({
            activeUser: {
                id: 200,
                roles: [{ name: "BUDGET_TEAM" }]
            }
        });
        const wrapper = createWrapper(store);

        const { result } = renderHook(() => useApprovePreAwardApproval(1), { wrapper });

        expect(result.current.hasPermission).toBe(false);
    });

    it("should grant permission to SYSTEM_OWNER users", () => {
        const store = createTestStore({
            activeUser: {
                id: 200,
                roles: [{ name: "SYSTEM_OWNER" }]
            }
        });
        const wrapper = createWrapper(store);

        const { result } = renderHook(() => useApprovePreAwardApproval(1), { wrapper });

        expect(result.current.hasPermission).toBe(true);
    });

    it("should grant permission to REVIEWER_APPROVER who is division director", () => {
        const store = createTestStore({
            activeUser: {
                id: 100, // matches division_director_id
                roles: [{ name: "REVIEWER_APPROVER" }]
            }
        });
        const wrapper = createWrapper(store);

        const { result } = renderHook(() => useApprovePreAwardApproval(1), { wrapper });

        expect(result.current.hasPermission).toBe(true);
    });

    it("should grant permission to REVIEWER_APPROVER who is deputy division director", () => {
        const store = createTestStore({
            activeUser: {
                id: 101, // matches deputy_division_director_id
                roles: [{ name: "REVIEWER_APPROVER" }]
            }
        });
        const wrapper = createWrapper(store);

        const { result } = renderHook(() => useApprovePreAwardApproval(1), { wrapper });

        expect(result.current.hasPermission).toBe(true);
    });

    it("should deny permission to users without required roles", () => {
        const store = createTestStore({
            activeUser: {
                id: 999,
                roles: [{ name: "VIEWER" }]
            }
        });
        const wrapper = createWrapper(store);

        const { result } = renderHook(() => useApprovePreAwardApproval(1), { wrapper });

        expect(result.current.hasPermission).toBe(false);
    });

    it("should filter pre-award memo documents correctly", () => {
        useGetDocumentsByAgreementIdQuery.mockReturnValue({
            data: {
                documents: [
                    { id: 1, document_type: "PRE_AWARD_CONSENSUS_MEMO", document_name: "Memo.pdf" },
                    { id: 2, document_type: "OTHER", document_name: "Other.pdf" }
                ]
            }
        });

        const store = createTestStore();
        const wrapper = createWrapper(store);
        const { result } = renderHook(() => useApprovePreAwardApproval(1), { wrapper });

        expect(result.current.preAwardMemoDocuments).toHaveLength(1);
        expect(result.current.preAwardMemoDocuments[0].document_type).toBe("PRE_AWARD_CONSENSUS_MEMO");
    });

    it("should call groupByServicesComponent with all budget lines", () => {
        const store = createTestStore();
        const wrapper = createWrapper(store);
        renderHook(() => useApprovePreAwardApproval(1), { wrapper });

        expect(groupByServicesComponent).toHaveBeenCalledWith(
            expect.arrayContaining([expect.objectContaining({ status: "IN_EXECUTION" })]),
            []
        );
    });

    describe("alert message escaping", () => {
        const confirmAction = async (result, action) => {
            act(() => {
                result.current.setReviewerNotes("Check R&D <i>first</i>");
            });
            act(() => {
                result.current[action]();
            });
            await act(async () => {
                await result.current.modalProps.handleConfirm();
            });
        };

        it.each([
            ["handleApprove", "has been successfully approved for Pre-Award."],
            ["handleDecline", "has been declined for Pre Award."]
        ])("escapes the agreement display name and reviewer notes: %s", async (action, outcome) => {
            const setAlert = vi.fn();
            useAlert.mockReturnValue({ setAlert });
            useGetAgreementByIdQuery.mockReturnValue({
                data: { ...mockAgreement, display_name: "Study <b>pilot</b> & Co" },
                isLoading: false
            });
            useUpdateProcurementTrackerStepMutation.mockReturnValue([
                vi.fn(() => ({ unwrap: () => Promise.resolve({}) })),
                {}
            ]);
            const wrapper = createWrapper(createTestStore());
            const { result } = renderHook(() => useApprovePreAwardApproval(1), { wrapper });

            await confirmAction(result, action);

            const { message } = setAlert.mock.calls[0][0];
            expect(message).toContain(`The "Study &lt;b&gt;pilot&lt;/b&gt; &amp; Co" agreement ${outcome}`);
            expect(message).toContain("\n\nNotes: Check R&amp;D &lt;i&gt;first&lt;/i&gt;");
        });
    });

    describe("Final Consensus Memo copy", () => {
        const confirm = async (action) => {
            const setAlert = vi.fn();
            useAlert.mockReturnValue({ setAlert });
            useUpdateProcurementTrackerStepMutation.mockReturnValue([
                vi.fn(() => ({ unwrap: () => Promise.resolve({}) })),
                {}
            ]);
            const { result } = renderHook(() => useApprovePreAwardApproval(1), {
                wrapper: createWrapper(createTestStore())
            });
            act(() => {
                result.current[action]();
            });
            const heading = result.current.modalProps.heading;
            await act(async () => {
                await result.current.modalProps.handleConfirm();
            });
            return { heading, message: setAlert.mock.calls[0][0].message };
        };

        it.each(["handleApprove", "handleDecline"])("leaves the memo out for a contract mod: %s", async (action) => {
            useGetProcurementTrackersByAgreementIdQuery.mockReturnValue({
                data: {
                    data: [{ status: "ACTIVE", award_type: "MODIFICATION", agreement_mod_id: 1, steps: [mockStep5] }]
                }
            });

            const { heading, message } = await confirm(action);

            expect(heading).not.toContain("Final Consensus Memo");
            expect(message).not.toContain("Final Consensus Memo");
            expect(message).toContain(
                action === "handleApprove"
                    ? "Next, the Budget Team will submit the requisition. The agreement will be locked"
                    : "The budget team will not submit the requisition until changes have been addressed"
            );
        });

        it.each(["handleApprove", "handleDecline"])("keeps the memo for the initial award: %s", async (action) => {
            const { heading, message } = await confirm(action);

            expect(heading).toContain("Final Consensus Memo");
            expect(message).toContain("Final Consensus Memo");
        });
    });
});

describe("useApprovePreAwardApproval — navigation blocker", () => {
    let mockProceed;
    let mockReset;

    beforeEach(() => {
        vi.clearAllMocks();
        mockProceed = vi.fn();
        mockReset = vi.fn();
        mockUseBlocker.mockReturnValue({ state: "unblocked", proceed: mockProceed, reset: mockReset });

        // Default API mocks required by the hook
        useGetAgreementByIdQuery.mockReturnValue({
            data: { id: 1, name: "Test", budget_line_items: [] },
            isLoading: false
        });
        useGetServicesComponentsListQuery.mockReturnValue({ data: [] });
        useGetGrantNumbersListQuery.mockReturnValue({ data: [] });
        useUpdateProcurementTrackerStepMutation.mockReturnValue([vi.fn(), {}]);
        useGetDocumentsByAgreementIdQuery.mockReturnValue({ data: { documents: [] } });
        useGetProcurementTrackersByAgreementIdQuery.mockReturnValue({
            data: { data: [{ status: "ACTIVE", steps: [] }] }
        });
        useGetUserFullNameFromId.mockReturnValue("Test User");
        useAlert.mockReturnValue({ setAlert: vi.fn() });
        groupByServicesComponent.mockReturnValue([]);
        groupByGrantNumber.mockReturnValue([]);
        budgetLinesTotal.mockReturnValue(0);
    });

    const createWrapper = (store) => {
        const Wrapper = ({ children }) => (
            <Provider store={store}>
                <MemoryRouter>{children}</MemoryRouter>
            </Provider>
        );
        Wrapper.displayName = "TestWrapper";
        return Wrapper;
    };

    const setup = () => {
        const store = setupStore({ auth: { activeUser: null } });
        return renderHook(() => useApprovePreAwardApproval(1), { wrapper: createWrapper(store) });
    };

    it("does not block navigation when form is clean", async () => {
        let capturedCb;
        mockUseBlocker.mockImplementation((cb) => {
            capturedCb = cb;
            return { state: "unblocked", proceed: mockProceed, reset: mockReset };
        });

        const { result } = setup();
        await waitFor(() => expect(result.current).toBeDefined());

        const shouldBlock = capturedCb({
            currentLocation: { pathname: "/agreements/1/review-pre-award" },
            nextLocation: { pathname: "/agreements/1/details" }
        });
        expect(shouldBlock).toBe(false);
    });

    it("blocks navigation when reviewer notes are entered", async () => {
        let capturedCb;
        mockUseBlocker.mockImplementation((cb) => {
            capturedCb = cb;
            return { state: "unblocked", proceed: mockProceed, reset: mockReset };
        });

        const { result } = setup();
        await waitFor(() => expect(result.current).toBeDefined());

        result.current.setReviewerNotes("some notes");

        await waitFor(() => {
            const shouldBlock = capturedCb({
                currentLocation: { pathname: "/agreements/1/review-pre-award" },
                nextLocation: { pathname: "/agreements/1/details" }
            });
            expect(shouldBlock).toBe(true);
        });
    });

    it("blocks navigation when attestation checkbox is checked", async () => {
        let capturedCb;
        mockUseBlocker.mockImplementation((cb) => {
            capturedCb = cb;
            return { state: "unblocked", proceed: mockProceed, reset: mockReset };
        });

        const { result } = setup();
        await waitFor(() => expect(result.current).toBeDefined());

        result.current.setUnderstandsApproval(true);

        await waitFor(() => {
            const shouldBlock = capturedCb({
                currentLocation: { pathname: "/agreements/1/review-pre-award" },
                nextLocation: { pathname: "/agreements/1/details" }
            });
            expect(shouldBlock).toBe(true);
        });
    });

    it("shows correct copy when blocker fires", async () => {
        mockUseBlocker.mockReturnValue({ state: "blocked", proceed: mockProceed, reset: mockReset });

        const { result } = setup();

        await waitFor(() => {
            expect(result.current.showBlockerModal).toBe(true);
            expect(result.current.blockerModalProps.heading).toBe("Save changes before leaving?");
            expect(result.current.blockerModalProps.actionButtonText).toBe("Go back");
            expect(result.current.blockerModalProps.secondaryButtonText).toBe("Leave without saving");
        });
    });

    it("resets blocker and hides modal on handleConfirm (Go back)", async () => {
        mockUseBlocker.mockReturnValue({ state: "blocked", proceed: mockProceed, reset: mockReset });

        const { result } = setup();
        await waitFor(() => expect(result.current.showBlockerModal).toBe(true));

        result.current.blockerModalProps.handleConfirm();

        await waitFor(() => {
            expect(result.current.showBlockerModal).toBe(false);
            expect(mockReset).toHaveBeenCalled();
            expect(mockProceed).not.toHaveBeenCalled();
        });
    });

    it("proceeds with navigation and hides modal on handleSecondary (Leave without saving)", async () => {
        mockUseBlocker.mockReturnValue({ state: "blocked", proceed: mockProceed, reset: mockReset });

        const { result } = setup();
        await waitFor(() => expect(result.current.showBlockerModal).toBe(true));

        await result.current.blockerModalProps.handleSecondary();

        await waitFor(() => {
            expect(result.current.showBlockerModal).toBe(false);
            expect(mockProceed).toHaveBeenCalled();
            expect(mockReset).not.toHaveBeenCalled();
        });
    });

    it("resets blocker and hides modal on closeModal (Escape)", async () => {
        mockUseBlocker.mockReturnValue({ state: "blocked", proceed: mockProceed, reset: mockReset });

        const { result } = setup();
        await waitFor(() => expect(result.current.showBlockerModal).toBe(true));

        result.current.blockerModalProps.closeModal();

        await waitFor(() => {
            expect(result.current.showBlockerModal).toBe(false);
            expect(mockReset).toHaveBeenCalled();
            expect(mockProceed).not.toHaveBeenCalled();
        });
    });
});
