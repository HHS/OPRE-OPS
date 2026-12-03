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
    useGetAgreementAwardHistoryByIdQuery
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
});
