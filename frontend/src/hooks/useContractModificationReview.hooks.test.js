import { renderHook, act, waitFor } from "@testing-library/react";
import { describe, it, expect, vi, afterEach } from "vitest";
import { useReviewContractModificationMutation } from "../api/opsAPI";
import useContractModificationReview from "./useContractModificationReview.hooks";

const mockReview = vi.fn();
const mockSetAlert = vi.fn();

vi.mock("../api/opsAPI", () => ({
    useReviewContractModificationMutation: vi.fn()
}));

vi.mock("./use-alert.hooks", () => ({
    __esModule: true,
    default: () => ({ setAlert: mockSetAlert })
}));

let mockAgreementName = "Agreement Name B";
vi.mock("./lookup.hooks", () => ({
    useGetAgreementName: () => mockAgreementName
}));

const baseRequest = { id: 9, agreement_id: 42, budget_line_items: [] };

describe("useContractModificationReview", () => {
    afterEach(() => {
        vi.clearAllMocks();
        mockAgreementName = "Agreement Name B";
    });

    it("escapes the agreement name in the outcome alert, which Alert.jsx renders as HTML", async () => {
        mockAgreementName = `<img src=x onerror="alert(1)">`;
        const unwrap = vi.fn().mockResolvedValue({});
        mockReview.mockReturnValue({ unwrap });
        useReviewContractModificationMutation.mockReturnValue([mockReview, { isLoading: false }]);
        const { result } = renderHook(() => useContractModificationReview(baseRequest));

        act(() => result.current.handleReview("DECLINE"));
        act(() => result.current.modalProps.handleConfirm());

        await waitFor(() => expect(mockSetAlert).toHaveBeenCalled());
        const { message } = mockSetAlert.mock.calls[0][0];
        expect(message).toContain("&lt;img src=x onerror=&quot;alert(1)&quot;&gt;");
        expect(message).not.toContain("<img");
    });

    it("handleReview opens the modal without calling the mutation until confirmed", () => {
        useReviewContractModificationMutation.mockReturnValue([mockReview, { isLoading: false }]);
        const { result } = renderHook(() => useContractModificationReview(baseRequest));

        act(() => {
            result.current.handleReview("APPROVE");
        });

        expect(result.current.showModal).toBe(true);
        expect(result.current.modalProps.heading).toBe("Are you sure you want to approve this Contract Modification?");
        expect(mockReview).not.toHaveBeenCalled();
    });

    it("uses the budget-line-specific approve heading when the request has budget lines to execute", () => {
        useReviewContractModificationMutation.mockReturnValue([mockReview, { isLoading: false }]);
        const request = { id: 9, agreement_id: 42, budget_line_items: [{ id: 1 }] };
        const { result } = renderHook(() => useContractModificationReview(request));

        act(() => {
            result.current.handleReview("APPROVE");
        });

        expect(result.current.modalProps.heading).toBe(
            "Are you sure you want to approve this contract modification? This will start the procurement process for budget lines selected to change status from Planned to Executing."
        );
    });

    it("confirming APPROVE calls the mutation and alerts the approval with the agreement name", async () => {
        const unwrap = vi.fn().mockResolvedValue({});
        mockReview.mockReturnValue({ unwrap });
        useReviewContractModificationMutation.mockReturnValue([mockReview, { isLoading: false }]);
        const request = { id: 9, agreement_id: 42, budget_line_items: [{ id: 1 }] };
        const { result } = renderHook(() => useContractModificationReview(request));

        act(() => {
            result.current.handleReview("APPROVE", "Looks fine");
        });
        act(() => {
            result.current.modalProps.handleConfirm();
        });

        expect(mockReview).toHaveBeenCalledWith({ requestId: 9, action: "APPROVE", reviewerNotes: "Looks fine" });
        await waitFor(() =>
            expect(mockSetAlert).toHaveBeenCalledWith({
                type: "success",
                heading: "Agreement Approved for Contract Modification",
                message: 'Agreement "Agreement Name B" has been successfully approved for Contract Modification.',
                redirectUrl: "/agreements?filter=change-requests"
            })
        );
    });

    it("confirming DECLINE calls the mutation with null notes by default and alerts the decline", async () => {
        const unwrap = vi.fn().mockResolvedValue({});
        mockReview.mockReturnValue({ unwrap });
        useReviewContractModificationMutation.mockReturnValue([mockReview, { isLoading: false }]);
        const { result } = renderHook(() => useContractModificationReview(baseRequest));

        act(() => {
            result.current.handleReview("DECLINE");
        });

        expect(result.current.modalProps.heading).toBe(
            "Are you sure you want to decline this contract modification? The agreement will remain as it was before the change was requested."
        );

        act(() => {
            result.current.modalProps.handleConfirm();
        });

        expect(mockReview).toHaveBeenCalledWith({ requestId: 9, action: "DECLINE", reviewerNotes: null });
        await waitFor(() =>
            expect(mockSetAlert).toHaveBeenCalledWith({
                type: "error",
                heading: "Agreement Declined for Contract Modification",
                message: 'Agreement "Agreement Name B" has been declined for Contract Modification.',
                redirectUrl: "/agreements?filter=change-requests"
            })
        );
    });

    it("sets submitError when the mutation rejects", async () => {
        const unwrap = vi.fn().mockRejectedValue({ data: { error: "Budget line changed" } });
        mockReview.mockReturnValue({ unwrap });
        useReviewContractModificationMutation.mockReturnValue([mockReview, { isLoading: false }]);
        const { result } = renderHook(() => useContractModificationReview(baseRequest));

        act(() => {
            result.current.handleReview("APPROVE");
        });
        act(() => {
            result.current.modalProps.handleConfirm();
        });

        await waitFor(() => expect(result.current.submitError).toBeTruthy());
    });
});
