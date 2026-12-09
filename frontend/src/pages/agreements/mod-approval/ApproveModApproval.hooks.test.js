import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import useApproveModApproval from "./ApproveModApproval.hooks";

vi.mock("../../../api/opsAPI", () => ({
    useGetAgreementByIdQuery: vi.fn(),
    useGetServicesComponentsListQuery: vi.fn(() => ({ data: [] })),
    useGetGrantNumbersListQuery: vi.fn(() => ({ data: [] })),
    useGetAgreementContractModificationsByIdQuery: vi.fn(),
    useGetAgreementAwardHistoryByIdQuery: vi.fn(),
    useReviewContractModificationMutation: vi.fn(() => [vi.fn(), { isLoading: false }])
}));

vi.mock("../../../hooks/user.hooks", () => ({ default: vi.fn(() => "Some User") }));
vi.mock("../../../hooks/use-alert.hooks", () => ({ default: () => ({ setAlert: vi.fn() }) }));
vi.mock("../../../hooks/lookup.hooks", () => ({ useGetAgreementName: () => "Agreement Name B" }));

const mockNavigate = vi.fn();
vi.mock("react-router-dom", async () => ({
    ...(await vi.importActual("react-router-dom")),
    useNavigate: () => mockNavigate
}));

import {
    useGetAgreementByIdQuery,
    useGetAgreementContractModificationsByIdQuery,
    useGetAgreementAwardHistoryByIdQuery,
    useReviewContractModificationMutation
} from "../../../api/opsAPI";

const inReviewRequest = {
    id: 9,
    agreement_id: 42,
    status: "IN_REVIEW",
    can_review: true,
    edits: [],
    budget_line_items: []
};

describe("useApproveModApproval", () => {
    beforeEach(() => {
        mockNavigate.mockClear();
        useGetAgreementByIdQuery.mockReturnValue({ data: { id: 42, budget_line_items: [] }, isLoading: false });
        useGetAgreementContractModificationsByIdQuery.mockReturnValue({ data: [inReviewRequest], isLoading: false });
        useGetAgreementAwardHistoryByIdQuery.mockReturnValue({ data: [], isLoading: false });
    });

    it("asks to confirm Cancel before leaving the review, and only navigates on confirm", () => {
        const { result } = renderHook(() => useApproveModApproval(42));

        act(() => result.current.handleCancel());

        expect(result.current.showModal).toBe(true);
        expect(result.current.modalProps.heading).toMatch(/^Are you sure you want to cancel\?/);
        expect(result.current.modalProps.actionButtonText).toBe("Cancel");
        expect(result.current.modalProps.secondaryButtonText).toBe("Continue reviewing");
        expect(mockNavigate).not.toHaveBeenCalled();

        act(() => result.current.modalProps.handleConfirm());

        expect(mockNavigate).toHaveBeenCalledWith("/agreements?filter=change-requests");
    });

    it("replaces the Cancel modal with the Decline confirmation when Decline is opened next", () => {
        const { result } = renderHook(() => useApproveModApproval(42));

        act(() => result.current.handleCancel());
        act(() => result.current.handleDecline());

        expect(result.current.modalProps.actionButtonText).toBe("Decline");
        expect(result.current.modalProps.secondaryButtonText).toBeUndefined();
    });

    it("stays loading until the award history has loaded", () => {
        useGetAgreementAwardHistoryByIdQuery.mockReturnValue({ data: undefined, isLoading: true });

        const { result } = renderHook(() => useApproveModApproval(42));

        expect(result.current.isLoading).toBe(true);
    });

    it("gives the agreement details the original award, not a Pending de-obligation record that sorts first (OPS-6489 follow-up)", () => {
        // The API's own oldest-first sort puts an undated record last; a real award with no
        // date_awarded_obligated (a legitimate, tested scenario -- see
        // test_undated_cycle_sorts_last) sorts AFTER a Pending record, which always has a real
        // date. awardHistory[0] would then be the Pending record, not the award.
        const pending = { fiscal_year_label: "Pending", is_modification: true, vendor_name: null };
        const award = { fiscal_year_label: "FY 2044 Award", is_modification: false, vendor_name: "Flexion Inc." };
        useGetAgreementAwardHistoryByIdQuery.mockReturnValue({ data: [pending, award], isLoading: false });

        const { result } = renderHook(() => useApproveModApproval(42));

        expect(result.current.awardRecord).toBe(award);
    });

    it.each([
        ["APPROVE", "handleApprove", "Looks right", "Looks right"],
        ["DECLINE", "handleDecline", "Wrong amount", "Wrong amount"],
        ["APPROVE", "handleApprove", "", null]
    ])("sends the reviewer's notes with %s (%s, notes %j)", async (action, handler, notes, sentNotes) => {
        const reviewContractModification = vi.fn(() => ({ unwrap: () => Promise.resolve({}) }));
        useReviewContractModificationMutation.mockReturnValue([reviewContractModification, { isLoading: false }]);
        const { result } = renderHook(() => useApproveModApproval(42));

        act(() => result.current.setReviewerNotes(notes));
        act(() => result.current[handler]());
        // Nothing is sent until the Director confirms in the modal.
        expect(reviewContractModification).not.toHaveBeenCalled();
        await act(async () => result.current.modalProps.handleConfirm());

        expect(reviewContractModification).toHaveBeenCalledWith({
            requestId: inReviewRequest.id,
            action,
            reviewerNotes: sentNotes
        });
    });

    it.each([
        ["the request is in review and the user can review it", [inReviewRequest], true],
        ["the user can't review the in-review request", [{ ...inReviewRequest, can_review: false }], false],
        ["no request is in review", [{ ...inReviewRequest, status: "APPROVED" }], false]
    ])("only grants permission when %s", (_label, requests, expected) => {
        useGetAgreementContractModificationsByIdQuery.mockReturnValue({ data: requests, isLoading: false });

        const { result } = renderHook(() => useApproveModApproval(42));

        expect(result.current.hasPermission).toBe(expected);
    });

    it("highlights the Amount cell for a de-obligation and the Status cell for a status change, and nothing else", () => {
        useGetAgreementContractModificationsByIdQuery.mockReturnValue({
            data: [
                {
                    ...inReviewRequest,
                    edits: [
                        { modification_type: "DE_OBLIGATION", field: "amount", budget_line_item_id: 1 },
                        { modification_type: "MODIFIED_LOE", field: "status", budget_line_item_id: 2 },
                        { modification_type: "MODIFIED_LOE", field: "can_id", budget_line_item_id: 3 },
                        {
                            modification_type: "MODIFIED_LOE",
                            field: "services_component_create",
                            budget_line_item_id: null
                        }
                    ]
                }
            ],
            isLoading: false
        });

        const { result } = renderHook(() => useApproveModApproval(42));

        expect(result.current.highlightedFieldByBudgetLineId).toEqual({ 1: "amount", 2: "status" });
    });
});
