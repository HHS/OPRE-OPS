import { renderHook, act, waitFor } from "@testing-library/react";
import { describe, it, expect, beforeEach, vi } from "vitest";
import useApproveAgreement from "./ApproveAgreement.hooks";
import { CHANGE_REQUEST_ACTION } from "../../../components/ChangeRequests/ChangeRequests.constants";

const useSelectorMock = vi.fn();
const useParamsMock = vi.fn();
const useSearchParamsMock = vi.fn();
const navigateMock = vi.fn();
const setAlertMock = vi.fn();
const reviewCRMock = vi.fn();

const useGetAgreementByIdQueryMock = vi.fn();
const useGetProcurementShopsQueryMock = vi.fn();
const useGetServicesComponentsListQueryMock = vi.fn();
const useUpdateChangeRequestMutationMock = vi.fn();
// Stable reference so any grantNumbers-dependent memo/effect doesn't loop.
const EMPTY_GRANT_NUMBERS_RESULT = { data: [] };
const useGetAllCansMock = vi.fn();
const useChangeRequestsForBudgetLinesMock = vi.fn();
const useChangeRequestsForProcurementShopMock = vi.fn();
const getUserFullNameFromIdMock = vi.fn();
const checkAuthMock = vi.fn();

vi.mock("react-redux", () => ({
    useSelector: (selector) => useSelectorMock(selector)
}));

const mockUseBlocker = vi.fn(() => ({ state: "unblocked", proceed: vi.fn(), reset: vi.fn() }));

vi.mock("react-router-dom", async (importOriginal) => {
    const actual = await importOriginal();
    return {
        ...actual,
        useNavigate: () => navigateMock,
        useParams: () => useParamsMock(),
        useSearchParams: () => useSearchParamsMock(),
        useBlocker: (...args) => mockUseBlocker(...args)
    };
});

vi.mock("../../../api/opsAPI", () => ({
    useGetAgreementByIdQuery: (...args) => useGetAgreementByIdQueryMock(...args),
    useGetProcurementShopsQuery: (...args) => useGetProcurementShopsQueryMock(...args),
    useGetServicesComponentsListQuery: (...args) => useGetServicesComponentsListQueryMock(...args),
    useGetGrantNumbersListQuery: () => EMPTY_GRANT_NUMBERS_RESULT,
    useUpdateChangeRequestMutation: (...args) => useUpdateChangeRequestMutationMock(...args)
}));

vi.mock("../../../hooks/use-alert.hooks.js", () => ({
    __esModule: true,
    default: () => ({ setAlert: setAlertMock })
}));

vi.mock("../../../hooks/useGetAllCans", () => ({
    useGetAllCans: () => useGetAllCansMock()
}));

vi.mock("../../../hooks/useChangeRequests.hooks", () => ({
    useChangeRequestsForBudgetLines: (...args) => useChangeRequestsForBudgetLinesMock(...args),
    useChangeRequestsForProcurementShop: (...args) => useChangeRequestsForProcurementShopMock(...args)
}));

vi.mock("../../../hooks/user.hooks", () => ({
    __esModule: true,
    default: (...args) => getUserFullNameFromIdMock(...args)
}));

vi.mock("../../../components/Auth/auth", () => ({
    CheckAuth: () => checkAuthMock()
}));

const baseAgreement = {
    id: 1,
    name: "Agreement One",
    display_name: "AGR-001",
    is_awarded: false,
    project_officer_id: 1,
    alternate_project_officer_id: 2,
    procurement_shop: { id: 1, fee_percentage: 5, abbr: "OLD" },
    change_requests_in_review: [],
    budget_line_items: [
        {
            id: 101,
            in_review: true,
            amount: 1000,
            status: "PLANNED",
            services_component_id: 11,
            can: {
                id: 1,
                number: "CAN-001",
                active_period: 2026,
                portfolio: {
                    division: {
                        division_director_id: 1,
                        deputy_division_director_id: 2
                    }
                }
            },
            change_requests_in_review: [
                {
                    id: 9001,
                    has_status_change: true,
                    has_budget_change: false,
                    has_proc_shop_change: false,
                    requested_change_data: { status: "IN_EXECUTION" },
                    requestor_notes: "Please expedite"
                }
            ]
        }
    ]
};

describe("useApproveAgreement", () => {
    beforeEach(() => {
        vi.clearAllMocks();

        useSelectorMock.mockImplementation((selector) =>
            selector({
                auth: {
                    activeUser: {
                        id: 1,
                        roles: [{ name: "REVIEWER_APPROVER" }]
                    }
                }
            })
        );

        useParamsMock.mockReturnValue({ id: "1" });
        useSearchParamsMock.mockReturnValue([new URLSearchParams("type=status-change&to=EXECUTING")]);
        checkAuthMock.mockReturnValue(false);

        useGetAgreementByIdQueryMock.mockReturnValue({
            data: baseAgreement,
            error: null,
            isLoading: false,
            isSuccess: true
        });
        useGetProcurementShopsQueryMock.mockReturnValue({
            data: [
                { id: 1, fee_percentage: 5, abbr: "OLD" },
                { id: 2, fee_percentage: 7, abbr: "NEW" }
            ]
        });
        useGetServicesComponentsListQueryMock.mockReturnValue({
            data: [{ id: 11, number: 1 }]
        });
        reviewCRMock.mockReturnValue({ unwrap: () => Promise.resolve({ ok: true }) });
        useUpdateChangeRequestMutationMock.mockReturnValue([reviewCRMock]);

        useGetAllCansMock.mockReturnValue({ cans: [{ id: 1, number: "CAN-001", active_period: 2026 }] });
        useChangeRequestsForBudgetLinesMock.mockReturnValue("Budget change msg");
        useChangeRequestsForProcurementShopMock.mockReturnValue("Proc shop msg");
        getUserFullNameFromIdMock.mockReturnValue("Alex Reviewer");
    });

    it("builds executing status title and checkbox text from URL params", () => {
        const { result } = renderHook(() => useApproveAgreement());

        expect(result.current.title).toBe("Approval for Status Change - Executing");
        expect(result.current.checkBoxText).toContain("start the Procurement Process");
        expect(result.current.hasPermissionToViewPage).toBe(true);
    });

    it("uses budget-change checkbox messaging", () => {
        useSearchParamsMock.mockReturnValue([new URLSearchParams("type=budget-change")]);
        const { result } = renderHook(() => useApproveAgreement());

        expect(result.current.changeRequestType).toBe("budget-change");
        expect(result.current.checkBoxText).toContain("affect my CANs balance");
    });

    it("skips services components query until agreement data exists", () => {
        useGetAgreementByIdQueryMock.mockReturnValue({
            data: undefined,
            error: null,
            isLoading: true,
            isSuccess: false
        });

        renderHook(() => useApproveAgreement());

        expect(useGetServicesComponentsListQueryMock).toHaveBeenCalledWith(undefined, { skip: true });
    });

    it("keeps loading while auth token exists but active user is not hydrated", () => {
        checkAuthMock.mockReturnValue(true);
        useSelectorMock.mockImplementation((selector) =>
            selector({
                auth: {
                    activeUser: null
                }
            })
        );

        const { result } = renderHook(() => useApproveAgreement());

        expect(result.current.isHydratingActiveUser).toBe(true);
        expect(result.current.hasPermissionToViewPage).toBe(false);
    });

    it("opens cancel modal and navigates on confirm", () => {
        const { result } = renderHook(() => useApproveAgreement());

        act(() => {
            result.current.handleCancel();
        });

        expect(result.current.showModal).toBe(true);
        expect(result.current.modalProps.heading).toContain("exit the review process");

        act(() => {
            result.current.modalProps.handleConfirm();
        });

        expect(navigateMock).toHaveBeenCalledWith("/agreements?filter=change-requests");
    });

    it("approves executing status change requests and sets success alert", async () => {
        const { result } = renderHook(() => useApproveAgreement());

        act(() => {
            result.current.setNotes("Looks good");
            result.current.handleApproveChangeRequests(CHANGE_REQUEST_ACTION.APPROVE);
        });

        expect(result.current.showModal).toBe(true);
        expect(result.current.modalProps.actionButtonText).toBe("Approve");

        await act(async () => {
            result.current.modalProps.handleConfirm();
            await Promise.resolve();
            await Promise.resolve();
        });

        expect(reviewCRMock).toHaveBeenCalledWith({
            id: 9001,
            data: {
                action: "APPROVE",
                reviewer_notes: ""
            }
        });
        expect(setAlertMock).toHaveBeenCalledWith(
            expect.objectContaining({
                type: "success",
                heading: "Changes Approved"
            })
        );
    });

    it("reviews Services Component requests on the budget-change page and lists them (OPS-6440)", async () => {
        useSearchParamsMock.mockReturnValue([new URLSearchParams("type=budget-change")]);
        useGetAgreementByIdQueryMock.mockReturnValue({
            data: {
                ...baseAgreement,
                change_requests_in_review: [
                    {
                        id: 9100,
                        has_services_component_change: true,
                        has_proc_shop_change: false,
                        requested_change_data: { services_component_create: true },
                        requested_change_diff: { services_component_create: { old: null, new: "SC2" } },
                        requested_change_info: { target_display_name: "SC2", linked_budget_line_item_ids: [15010] }
                    }
                ]
            },
            error: null,
            isLoading: false,
            isSuccess: true
        });
        const { result } = renderHook(() => useApproveAgreement());

        act(() => {
            result.current.handleApproveChangeRequests(CHANGE_REQUEST_ACTION.APPROVE);
        });
        await act(async () => {
            result.current.modalProps.handleConfirm();
            await Promise.resolve();
            await Promise.resolve();
        });

        expect(reviewCRMock).toHaveBeenCalledWith({ id: 9100, data: { action: "APPROVE", reviewer_notes: "" } });
        expect(setAlertMock).toHaveBeenCalledWith(
            expect.objectContaining({
                message: expect.stringContaining("Adding: SC2 BL 15010")
            })
        );
    });

    describe("alert message escaping", () => {
        const confirmReview = async (result, action) => {
            act(() => {
                result.current.setNotes("Check R&D <i>first</i>");
            });
            act(() => {
                result.current.handleApproveChangeRequests(action);
            });
            await act(async () => {
                result.current.modalProps.handleConfirm();
                await Promise.resolve();
                await Promise.resolve();
            });
            return setAlertMock.mock.calls[0][0].message;
        };

        beforeEach(() => {
            useGetAgreementByIdQueryMock.mockReturnValue({
                data: { ...baseAgreement, display_name: "Study <b>pilot</b> & Co" },
                error: null,
                isLoading: false,
                isSuccess: true
            });
        });

        it.each([
            ["budget approve", "type=budget-change", CHANGE_REQUEST_ACTION.APPROVE, "updated", "Approved"],
            ["budget decline", "type=budget-change", CHANGE_REQUEST_ACTION.REJECT, "declined", "Declined"],
            ["planned approve", "type=status-change&to=PLANNED", CHANGE_REQUEST_ACTION.APPROVE, "updated", "Approved"],
            ["planned decline", "type=status-change&to=PLANNED", CHANGE_REQUEST_ACTION.REJECT, "declined", "Declined"],
            [
                "executing approve",
                "type=status-change&to=EXECUTING",
                CHANGE_REQUEST_ACTION.APPROVE,
                "updated",
                "Approved"
            ],
            [
                "executing decline",
                "type=status-change&to=EXECUTING",
                CHANGE_REQUEST_ACTION.REJECT,
                "declined",
                "Declined"
            ]
        ])(
            "escapes agreement name and reviewer notes and keeps the strong tags: %s",
            async (_name, query, action, verb, label) => {
                useSearchParamsMock.mockReturnValue([new URLSearchParams(query)]);
                const { result } = renderHook(() => useApproveAgreement());

                const message = await confirmReview(result, action);

                expect(message).toContain(
                    `have been ${verb} on the Study &lt;b&gt;pilot&lt;/b&gt; &amp; Co agreement.`
                );
                expect(message).toContain(`<strong>Changes ${label}:</strong>`);
                expect(message).toContain("<strong>Notes:</strong> Check R&amp;D &lt;i&gt;first&lt;/i&gt;");
            }
        );

        it("does not double-escape the pre-built change fragment", async () => {
            useSearchParamsMock.mockReturnValue([new URLSearchParams("type=budget-change")]);
            const fragment = " \u2022 BL 10 CAN: A &amp; B to C<br> \u2022 BL 11 CAN: D to E";
            useChangeRequestsForBudgetLinesMock.mockReturnValue(fragment);
            const { result } = renderHook(() => useApproveAgreement());

            const message = await confirmReview(result, CHANGE_REQUEST_ACTION.APPROVE);

            expect(message).toContain(`<strong>Changes Approved:</strong>\n${fragment}\n\n`);
            expect(message).not.toContain("&amp;amp;");
            expect(message).not.toContain("&lt;br&gt;");
        });
    });
});

describe("useApproveAgreement — navigation blocker", () => {
    let mockProceed;
    let mockReset;

    beforeEach(() => {
        vi.clearAllMocks();
        mockProceed = vi.fn();
        mockReset = vi.fn();
        mockUseBlocker.mockReturnValue({ state: "unblocked", proceed: mockProceed, reset: mockReset });

        useSelectorMock.mockImplementation((selector) =>
            selector({
                auth: {
                    activeUser: { id: 1, roles: [{ name: "REVIEWER_APPROVER" }] }
                }
            })
        );
        useParamsMock.mockReturnValue({ id: "1" });
        useSearchParamsMock.mockReturnValue([new URLSearchParams("type=status-change&to=EXECUTING")]);
        checkAuthMock.mockReturnValue(false);
        useGetAgreementByIdQueryMock.mockReturnValue({
            data: baseAgreement,
            error: null,
            isLoading: false,
            isSuccess: true
        });
        useGetProcurementShopsQueryMock.mockReturnValue({ data: [] });
        useGetServicesComponentsListQueryMock.mockReturnValue({ data: [] });
        reviewCRMock.mockReturnValue({ unwrap: () => Promise.resolve({ ok: true }) });
        useUpdateChangeRequestMutationMock.mockReturnValue([reviewCRMock]);
        useGetAllCansMock.mockReturnValue({ cans: [] });
        useChangeRequestsForBudgetLinesMock.mockReturnValue("");
        useChangeRequestsForProcurementShopMock.mockReturnValue("");
        getUserFullNameFromIdMock.mockReturnValue("Alex Reviewer");
    });

    it("does not block navigation when form is clean", () => {
        let capturedCb;
        mockUseBlocker.mockImplementation((cb) => {
            capturedCb = cb;
            return { state: "unblocked", proceed: mockProceed, reset: mockReset };
        });

        renderHook(() => useApproveAgreement());

        const shouldBlock = capturedCb({
            currentLocation: { pathname: "/agreements/1/approve" },
            nextLocation: { pathname: "/agreements" }
        });
        expect(shouldBlock).toBe(false);
    });

    it("blocks navigation when notes are entered", async () => {
        let capturedCb;
        mockUseBlocker.mockImplementation((cb) => {
            capturedCb = cb;
            return { state: "unblocked", proceed: mockProceed, reset: mockReset };
        });

        const { result } = renderHook(() => useApproveAgreement());

        act(() => result.current.setNotes("some reviewer notes"));

        await waitFor(() => {
            const shouldBlock = capturedCb({
                currentLocation: { pathname: "/agreements/1/approve" },
                nextLocation: { pathname: "/agreements" }
            });
            expect(shouldBlock).toBe(true);
        });
    });

    it("blocks navigation when confirmation checkbox is checked", async () => {
        let capturedCb;
        mockUseBlocker.mockImplementation((cb) => {
            capturedCb = cb;
            return { state: "unblocked", proceed: mockProceed, reset: mockReset };
        });

        const { result } = renderHook(() => useApproveAgreement());

        act(() => result.current.setConfirmation(true));

        await waitFor(() => {
            const shouldBlock = capturedCb({
                currentLocation: { pathname: "/agreements/1/approve" },
                nextLocation: { pathname: "/agreements" }
            });
            expect(shouldBlock).toBe(true);
        });
    });

    it("shows correct copy when blocker fires", async () => {
        mockUseBlocker.mockReturnValue({ state: "blocked", proceed: mockProceed, reset: mockReset });

        const { result } = renderHook(() => useApproveAgreement());

        await waitFor(() => {
            expect(result.current.showBlockerModal).toBe(true);
            expect(result.current.blockerModalProps.heading).toBe("Save changes before leaving?");
            expect(result.current.blockerModalProps.actionButtonText).toBe("Go back");
            expect(result.current.blockerModalProps.secondaryButtonText).toBe("Leave without saving");
        });
    });

    it("resets blocker and hides modal on handleConfirm (Go back)", async () => {
        mockUseBlocker.mockReturnValue({ state: "blocked", proceed: mockProceed, reset: mockReset });

        const { result } = renderHook(() => useApproveAgreement());
        await waitFor(() => expect(result.current.showBlockerModal).toBe(true));

        result.current.blockerModalProps.handleConfirm();

        await waitFor(() => {
            expect(result.current.showBlockerModal).toBe(false);
            expect(mockReset).toHaveBeenCalled();
            expect(mockProceed).not.toHaveBeenCalled();
        });
    });

    it("proceeds with navigation on handleSecondary (Leave without saving)", async () => {
        mockUseBlocker.mockReturnValue({ state: "blocked", proceed: mockProceed, reset: mockReset });

        const { result } = renderHook(() => useApproveAgreement());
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

        const { result } = renderHook(() => useApproveAgreement());
        await waitFor(() => expect(result.current.showBlockerModal).toBe(true));

        result.current.blockerModalProps.closeModal();

        await waitFor(() => {
            expect(result.current.showBlockerModal).toBe(false);
            expect(mockReset).toHaveBeenCalled();
            expect(mockProceed).not.toHaveBeenCalled();
        });
    });
});
