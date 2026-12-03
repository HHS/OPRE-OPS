import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import useCanFunding from "./CanFunding.hooks";

const setAlertMock = vi.fn();
const toggleEditModeMock = vi.fn();
const resetWelcomeModalMock = vi.fn();
const scrollToTopMock = vi.fn();
const useSelectorMock = vi.fn();
const cryptoRandomStringMock = vi.fn();

const addCanFundingBudgetMock = vi.fn();
const updateCanFundingBudgetMock = vi.fn();
const addCanFundingReceivedMock = vi.fn();
const updateCanFundingReceivedMock = vi.fn();
const deleteCanFundingReceivedMock = vi.fn();

const useAddCanFundingBudgetsMutationMock = vi.fn();
const useUpdateCanFundingBudgetMutationMock = vi.fn();
const useAddCanFundingReceivedMutationMock = vi.fn();
const useUpdateCanFundingReceivedMutationMock = vi.fn();
const useDeleteCanFundingReceivedMutationMock = vi.fn();

vi.mock("crypto-random-string", () => ({
    __esModule: true,
    default: (...args) => cryptoRandomStringMock(...args)
}));

vi.mock("react-redux", () => ({
    useSelector: (selector) => useSelectorMock(selector)
}));

vi.mock("../../../hooks/useNavigationBlocker.hooks", () => ({
    default: () => ({
        showBlockerModal: false,
        setShowBlockerModal: vi.fn(),
        blockerModalProps: {},
        setIsCancelling: vi.fn()
    })
}));

vi.mock("../../../api/opsAPI.js", () => ({
    useAddCanFundingBudgetsMutation: (...args) => useAddCanFundingBudgetsMutationMock(...args),
    useUpdateCanFundingBudgetMutation: (...args) => useUpdateCanFundingBudgetMutationMock(...args),
    useAddCanFundingReceivedMutation: (...args) => useAddCanFundingReceivedMutationMock(...args),
    useUpdateCanFundingReceivedMutation: (...args) => useUpdateCanFundingReceivedMutationMock(...args),
    useDeleteCanFundingReceivedMutation: (...args) => useDeleteCanFundingReceivedMutationMock(...args)
}));

vi.mock("../../../hooks/use-alert.hooks", () => ({
    __esModule: true,
    default: () => ({ setAlert: setAlertMock })
}));

vi.mock("../../../helpers/scrollToTop.helper.js", () => ({
    scrollToTop: () => scrollToTopMock()
}));

vi.mock("../../../helpers/utils.js", async (importOriginal) => {
    const actual = await importOriginal();
    return {
        ...actual,
        getCurrentFiscalYear: () => 2026
    };
});

const baseFundingReceived = [
    { id: 5, funding: 250, notes: "Initial", fiscal_year: 2026 },
    { id: 6, funding: 125, notes: "Keep", fiscal_year: 2026 }
];

const renderUseCanFunding = (overrides = {}) => {
    const args = {
        canId: 1,
        canNumber: "CAN-001",
        totalFunding: 1000,
        fiscalYear: 2026,
        isBudgetTeamMember: true,
        isEditMode: false,
        toggleEditMode: toggleEditModeMock,
        resetWelcomeModal: resetWelcomeModalMock,
        receivedFunding: 375,
        fundingReceived: baseFundingReceived,
        currentFiscalYearFundingId: 9,
        isExpired: false,
        ...overrides
    };

    return renderHook(() =>
        useCanFunding(
            args.canId,
            args.canNumber,
            args.totalFunding,
            args.fiscalYear,
            args.isBudgetTeamMember,
            args.isEditMode,
            args.toggleEditMode,
            args.resetWelcomeModal,
            args.receivedFunding,
            args.fundingReceived,
            args.currentFiscalYearFundingId,
            args.isExpired
        )
    );
};

describe("useCanFunding", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        cryptoRandomStringMock.mockReturnValueOnce("abc").mockReturnValueOnce("def");

        useSelectorMock.mockImplementation((selector) =>
            selector({
                auth: {
                    activeUser: {
                        full_name: "Pat Budget"
                    }
                }
            })
        );

        addCanFundingBudgetMock.mockReturnValue({ unwrap: () => Promise.resolve({ ok: true }) });
        updateCanFundingBudgetMock.mockReturnValue({ unwrap: () => Promise.resolve({ ok: true }) });
        addCanFundingReceivedMock.mockReturnValue({ unwrap: () => Promise.resolve({ ok: true }) });
        updateCanFundingReceivedMock.mockReturnValue({ unwrap: () => Promise.resolve({ ok: true }) });
        deleteCanFundingReceivedMock.mockReturnValue({ unwrap: () => Promise.resolve({ ok: true }) });

        useAddCanFundingBudgetsMutationMock.mockReturnValue([addCanFundingBudgetMock]);
        useUpdateCanFundingBudgetMutationMock.mockReturnValue([updateCanFundingBudgetMock]);
        useAddCanFundingReceivedMutationMock.mockReturnValue([addCanFundingReceivedMock]);
        useUpdateCanFundingReceivedMutationMock.mockReturnValue([updateCanFundingReceivedMock]);
        useDeleteCanFundingReceivedMutationMock.mockReturnValue([deleteCanFundingReceivedMock]);
    });

    it("shows edit controls for the current fiscal year and updates the budget locally", () => {
        const { result } = renderUseCanFunding();

        expect(result.current.showButton).toBe(true);

        act(() => {
            result.current.handleEnteredBudgetAmount("1200");
        });

        act(() => {
            result.current.handleAddBudget();
        });

        expect(result.current.budgetForm).toEqual({ submittedAmount: 1200, isSubmitted: true });
        expect(result.current.budgetEnteredAmount).toBe("");
        expect(setAlertMock).toHaveBeenCalledWith(
            expect.objectContaining({
                type: "success",
                heading: "FY Budget Updated"
            })
        );
    });

    it("adds and edits funding received entries while recalculating totals", () => {
        const { result } = renderUseCanFunding({ isEditMode: true });

        act(() => {
            result.current.handleEnteredFundingReceivedAmount("100");
            result.current.handleEnteredNotes("New money");
        });

        act(() => {
            result.current.handleAddFundingReceived();
        });

        expect(result.current.totalReceived).toBe(475);
        expect(result.current.enteredFundingReceived).toHaveLength(3);
        expect(result.current.enteredFundingReceived[2]).toMatchObject({
            id: "TBD",
            tempId: "temp-abc",
            notes: "New money",
            funding: "100",
            created_by_user: { full_name: "Pat Budget" }
        });

        act(() => {
            result.current.populateFundingReceivedForm("temp-abc");
        });

        expect(result.current.fundingReceivedForm.isEditing).toBe(true);
        expect(result.current.fundingReceivedEnteredAmount).toBe("100");

        act(() => {
            result.current.handleEnteredFundingReceivedAmount("175");
            result.current.handleEnteredNotes("Updated money");
        });

        act(() => {
            result.current.handleAddFundingReceived();
        });

        expect(result.current.totalReceived).toBe(550);
        expect(result.current.enteredFundingReceived).toHaveLength(3);
        expect(result.current.enteredFundingReceived[2]).toMatchObject({
            tempId: "temp-abc",
            notes: "Updated money",
            funding: "175"
        });
    });

    it("deletes persisted funding entries through the modal confirm path", () => {
        const { result } = renderUseCanFunding({ isEditMode: true });

        act(() => {
            result.current.deleteFundingReceived(5);
        });

        expect(result.current.showModal).toBe(true);
        expect(result.current.modalProps.heading).toContain("delete this funding received");

        act(() => {
            result.current.modalProps.handleConfirm();
        });

        expect(result.current.enteredFundingReceived.map((item) => item.id)).toEqual([6]);
        expect(result.current.deletedFundingReceivedIds).toEqual([5]);
        expect(result.current.totalReceived).toBe(125);
        expect(setAlertMock).toHaveBeenCalledWith(
            expect.objectContaining({
                type: "success",
                heading: "Funding Received Deleted"
            })
        );
    });

    it("submits budget, funding received, and deletions before cleaning up on success", async () => {
        const { result } = renderUseCanFunding({ isEditMode: true });

        act(() => {
            result.current.handleEnteredBudgetAmount("1200");
        });

        act(() => {
            result.current.handleAddBudget();
        });

        act(() => {
            result.current.handleEnteredFundingReceivedAmount("100");
            result.current.handleEnteredNotes("Added row");
        });

        act(() => {
            result.current.handleAddFundingReceived();
        });

        await waitFor(() => {
            expect(result.current.enteredFundingReceived).toHaveLength(3);
        });

        act(() => {
            result.current.populateFundingReceivedForm(5);
        });

        act(() => {
            result.current.handleEnteredFundingReceivedAmount("275");
            result.current.handleEnteredNotes("Adjusted row");
        });

        act(() => {
            result.current.handleAddFundingReceived();
        });

        await waitFor(() => {
            expect(result.current.enteredFundingReceived.find((item) => item.id === 5)?.funding).toBe("275");
        });

        act(() => {
            result.current.deleteFundingReceived(6);
        });

        act(() => {
            result.current.modalProps.handleConfirm();
        });

        await act(async () => {
            await result.current.handleSubmit({ preventDefault: vi.fn() });
        });

        expect(updateCanFundingBudgetMock).toHaveBeenCalledWith({
            id: 9,
            data: {
                fiscal_year: 2026,
                can_id: 1,
                budget: 1200
            }
        });
        expect(addCanFundingReceivedMock).toHaveBeenCalledWith({
            data: {
                fiscal_year: 2026,
                can_id: 1,
                funding: "100",
                notes: "Added row"
            }
        });
        expect(updateCanFundingReceivedMock).toHaveBeenCalledWith({
            id: 5,
            data: {
                fiscal_year: 2026,
                can_id: 1,
                funding: "275",
                notes: "Adjusted row"
            }
        });
        expect(deleteCanFundingReceivedMock).toHaveBeenCalledWith(6);

        await waitFor(() => {
            expect(setAlertMock).toHaveBeenCalledWith(
                expect.objectContaining({
                    type: "success",
                    heading: "CAN Updated"
                })
            );
        });

        expect(toggleEditModeMock).toHaveBeenCalledTimes(1);
        expect(resetWelcomeModalMock).toHaveBeenCalledTimes(1);
        expect(scrollToTopMock).toHaveBeenCalledTimes(1);
        expect(result.current.enteredFundingReceived).toEqual(baseFundingReceived);
        expect(result.current.deletedFundingReceivedIds).toEqual([]);
        expect(result.current.showModal).toBe(false);
    });

    it("shows an error alert and preserves pending actions when submit fails", async () => {
        updateCanFundingBudgetMock.mockReturnValueOnce({
            unwrap: () => Promise.reject(new Error("budget failed"))
        });

        const { result } = renderUseCanFunding({ isEditMode: true });

        act(() => {
            result.current.handleEnteredBudgetAmount("1200");
        });

        act(() => {
            result.current.handleAddBudget();
        });

        await act(async () => {
            await result.current.handleSubmit({ preventDefault: vi.fn() });
        });

        await waitFor(() => {
            expect(setAlertMock).toHaveBeenCalledWith(
                expect.objectContaining({
                    type: "error",
                    heading: "Error"
                })
            );
        });

        expect(toggleEditModeMock).not.toHaveBeenCalled();
        expect(resetWelcomeModalMock).not.toHaveBeenCalled();
        expect(scrollToTopMock).not.toHaveBeenCalled();
    });

    it("dispatches mutations in the order the user took action", async () => {
        const callOrder = [];
        addCanFundingBudgetMock.mockImplementation(() => {
            callOrder.push("budget-add");
            return { unwrap: () => Promise.resolve({ ok: true }) };
        });
        updateCanFundingBudgetMock.mockImplementation(() => {
            callOrder.push("budget-update");
            return { unwrap: () => Promise.resolve({ ok: true }) };
        });
        addCanFundingReceivedMock.mockImplementation(() => {
            callOrder.push("received-add");
            return { unwrap: () => Promise.resolve({ ok: true }) };
        });

        const { result } = renderUseCanFunding({ isEditMode: true });

        act(() => {
            result.current.handleEnteredBudgetAmount("1200");
        });

        act(() => {
            result.current.handleAddBudget();
        });

        act(() => {
            result.current.handleEnteredFundingReceivedAmount("100");
            result.current.handleEnteredNotes("After budget");
        });

        act(() => {
            result.current.handleAddFundingReceived();
        });

        await act(async () => {
            await result.current.handleSubmit({ preventDefault: vi.fn() });
        });

        expect(callOrder).toEqual(["budget-update", "received-add"]);
    });

    it("collapses repeated edits of the same staged row into one add", async () => {
        const { result } = renderUseCanFunding({ isEditMode: true });

        act(() => {
            result.current.handleEnteredFundingReceivedAmount("100");
            result.current.handleEnteredNotes("first");
        });

        act(() => {
            result.current.handleAddFundingReceived();
        });

        const stagedTempId = result.current.enteredFundingReceived.find((f) => f.id === "TBD")?.tempId ?? "";

        act(() => {
            result.current.populateFundingReceivedForm(stagedTempId);
        });

        act(() => {
            result.current.handleEnteredFundingReceivedAmount("175");
            result.current.handleEnteredNotes("second");
        });

        act(() => {
            result.current.handleAddFundingReceived();
        });

        await act(async () => {
            await result.current.handleSubmit({ preventDefault: vi.fn() });
        });

        expect(addCanFundingReceivedMock).toHaveBeenCalledTimes(1);
        expect(addCanFundingReceivedMock).toHaveBeenCalledWith({
            data: {
                fiscal_year: 2026,
                can_id: 1,
                funding: "175",
                notes: "second"
            }
        });
        expect(updateCanFundingReceivedMock).not.toHaveBeenCalled();
    });

    it("drops an add + delete of the same staged row entirely", async () => {
        const { result } = renderUseCanFunding({ isEditMode: true });

        act(() => {
            result.current.handleEnteredFundingReceivedAmount("100");
            result.current.handleEnteredNotes("staged");
        });

        act(() => {
            result.current.handleAddFundingReceived();
        });

        const stagedTempId = result.current.enteredFundingReceived.find((f) => f.id === "TBD")?.tempId ?? "";

        act(() => {
            result.current.deleteFundingReceived(stagedTempId);
        });

        act(() => {
            result.current.modalProps.handleConfirm();
        });

        await act(async () => {
            await result.current.handleSubmit({ preventDefault: vi.fn() });
        });

        expect(addCanFundingReceivedMock).not.toHaveBeenCalled();
        expect(deleteCanFundingReceivedMock).not.toHaveBeenCalled();
    });

    describe("CAN number in alert messages", () => {
        const canNumberWithMarkup = "CAN <b>1</b> & 2";
        const escapedCanNumber = "CAN &lt;b&gt;1&lt;/b&gt; &amp; 2";

        it("escapes the can number in the FY budget alert", () => {
            const { result } = renderUseCanFunding({ canNumber: canNumberWithMarkup });

            act(() => {
                result.current.handleEnteredBudgetAmount("1200");
            });
            act(() => {
                result.current.handleAddBudget();
            });

            expect(setAlertMock).toHaveBeenCalledWith(
                expect.objectContaining({
                    heading: "FY Budget Updated",
                    message: `The CAN ${escapedCanNumber} FY Budget has been successfully updated.`
                })
            );
        });

        it("escapes the can number in the funding received added alert", () => {
            const { result } = renderUseCanFunding({ isEditMode: true, canNumber: canNumberWithMarkup });

            act(() => {
                result.current.handleEnteredFundingReceivedAmount("100");
                result.current.handleEnteredNotes("New money");
            });
            act(() => {
                result.current.handleAddFundingReceived();
            });

            expect(setAlertMock).toHaveBeenCalledWith(
                expect.objectContaining({
                    heading: "Funding Received Added",
                    message: `The CAN ${escapedCanNumber} funding received has been successfully added.`
                })
            );
        });

        it("escapes the can number in the funding received updated alert", () => {
            const { result } = renderUseCanFunding({ isEditMode: true, canNumber: canNumberWithMarkup });

            act(() => {
                result.current.populateFundingReceivedForm(5);
            });
            act(() => {
                result.current.handleEnteredFundingReceivedAmount("275");
            });
            act(() => {
                result.current.handleAddFundingReceived();
            });

            expect(setAlertMock).toHaveBeenCalledWith(
                expect.objectContaining({
                    heading: "Funding Received Updated",
                    message: `The CAN ${escapedCanNumber} funding received has been successfully updated.`
                })
            );
        });

        it("escapes the can number in the CAN updated alert", async () => {
            const { result } = renderUseCanFunding({ isEditMode: true, canNumber: canNumberWithMarkup });

            await act(async () => {
                await result.current.handleSubmit({ preventDefault: vi.fn() });
            });

            expect(setAlertMock).toHaveBeenCalledWith(
                expect.objectContaining({
                    heading: "CAN Updated",
                    message: `The CAN ${escapedCanNumber} has been successfully updated.`
                })
            );
        });
    });

    describe("validation", () => {
        it("runValidate flags budget below received funding and updates res", () => {
            const { result } = renderUseCanFunding();

            let validationResult;
            act(() => {
                validationResult = result.current.runValidate("budget-amount", "100");
            });

            expect(validationResult.hasErrors("budget-amount")).toBe(true);
            expect(result.current.res.getErrors("budget-amount")).toContain(
                "Amount must be greater than or equal to received funding"
            );
        });

        it("runValidate passes when budget is at or above received funding", () => {
            const { result } = renderUseCanFunding();

            let validationResult;
            act(() => {
                validationResult = result.current.runValidate("budget-amount", "1000");
            });

            expect(validationResult.hasErrors("budget-amount")).toBe(false);
            expect(result.current.res.getErrors("budget-amount")).toEqual([]);
        });

        it("clearValidationError removes errors for the field and updates res", () => {
            const { result } = renderUseCanFunding();

            act(() => {
                result.current.runValidate("budget-amount", "100");
            });
            expect(result.current.res.getErrors("budget-amount").length).toBeGreaterThan(0);

            act(() => {
                result.current.clearValidationError("budget-amount");
            });

            expect(result.current.res.getErrors("budget-amount")).toEqual([]);
        });

        it("runValidate flags funding received above remaining FY budget and updates res", () => {
            const { result } = renderUseCanFunding({ isEditMode: true });

            act(() => {
                result.current.handleEnteredBudgetAmount("1000");
            });
            act(() => {
                result.current.handleAddBudget();
            });

            let validationResult;
            act(() => {
                validationResult = result.current.runValidate("funding-received-amount", "10000");
            });

            expect(validationResult.hasErrors("funding-received-amount")).toBe(true);
            expect(result.current.res.getErrors("funding-received-amount")).toContain("Amount cannot exceed FY Budget");
        });

        it("runValidate passes when funding received is within remaining FY budget", () => {
            const { result } = renderUseCanFunding({ isEditMode: true });

            act(() => {
                result.current.handleEnteredBudgetAmount("1000");
            });
            act(() => {
                result.current.handleAddBudget();
            });

            let validationResult;
            act(() => {
                validationResult = result.current.runValidate("funding-received-amount", "100");
            });

            expect(validationResult.hasErrors("funding-received-amount")).toBe(false);
            expect(result.current.res.getErrors("funding-received-amount")).toEqual([]);
        });

        it("clearValidationError removes funding-received-amount errors", () => {
            const { result } = renderUseCanFunding({ isEditMode: true });

            act(() => {
                result.current.handleEnteredBudgetAmount("1000");
            });
            act(() => {
                result.current.handleAddBudget();
            });
            act(() => {
                result.current.runValidate("funding-received-amount", "10000");
            });
            expect(result.current.res.getErrors("funding-received-amount").length).toBeGreaterThan(0);

            act(() => {
                result.current.clearValidationError("funding-received-amount");
            });

            expect(result.current.res.getErrors("funding-received-amount")).toEqual([]);
        });
    });
});
