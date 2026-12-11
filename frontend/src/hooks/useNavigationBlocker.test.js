import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import useNavigationBlocker from "./useNavigationBlocker.hooks";

vi.mock("./proceedIfBlocked", () => ({
    proceedIfBlocked: vi.fn().mockResolvedValue(undefined)
}));

let blockerCallback;
const mockReset = vi.fn();
const mockProceed = vi.fn();
let blockerState = "unblocked";
// A factory (not a fixed object) so each call can return a fresh location object, mirroring
// real react-router behavior: useBlocker returns a new location reference on every render even
// when the pending navigation attempt hasn't changed (OPS-1081 regression coverage below).
let blockerLocationFactory = () => undefined;

vi.mock("react-router-dom", () => ({
    useBlocker: (cb) => {
        blockerCallback = cb;
        return { state: blockerState, reset: mockReset, proceed: mockProceed, location: blockerLocationFactory() };
    }
}));

describe("useNavigationBlocker", () => {
    const defaultProps = {
        hasChanged: true,
        saveChanges: vi.fn().mockResolvedValue(undefined),
        onExit: vi.fn(),
        onSaveError: vi.fn()
    };

    beforeEach(() => {
        vi.clearAllMocks();
        blockerState = "unblocked";
        blockerLocationFactory = () => undefined;
    });

    it("returns initial state with modal hidden", () => {
        const { result } = renderHook(() => useNavigationBlocker(defaultProps));

        expect(result.current.showBlockerModal).toBe(false);
        expect(result.current.blockerModalProps).toEqual({});
    });

    // [S1] fix (OPS-1081, review round 6 accessibility finding): isBlocked must track
    // blocker.state directly -- callers (AgreementEditForm.jsx) rely on it having no commit
    // lag, unlike showBlockerModal, which is only set by this hook's own effect one render
    // after blocker.state actually changes. Asserted on its own, independent of
    // showBlockerModal, so a future change that makes isBlocked derive from showBlockerModal
    // instead of blocker.state (reintroducing the lag) fails this test even though it would
    // leave showBlockerModal's own value unchanged.
    it("exposes isBlocked tracking blocker.state directly, independent of showBlockerModal", () => {
        const { result, rerender } = renderHook(() => useNavigationBlocker(defaultProps));
        expect(result.current.isBlocked).toBe(false);

        blockerState = "blocked";
        rerender();
        expect(result.current.isBlocked).toBe(true);

        blockerState = "unblocked";
        rerender();
        expect(result.current.isBlocked).toBe(false);
    });

    it("blocks navigation when hasChanged is true and not cancelling", () => {
        renderHook(() => useNavigationBlocker(defaultProps));

        const shouldBlock = blockerCallback({
            currentLocation: { pathname: "/cans/1" },
            nextLocation: { pathname: "/cans/1/funding" }
        });

        expect(shouldBlock).toBe(true);
    });

    it("does not block navigation when hasChanged is false", () => {
        renderHook(() => useNavigationBlocker({ ...defaultProps, hasChanged: false }));

        const shouldBlock = blockerCallback({
            currentLocation: { pathname: "/cans/1" },
            nextLocation: { pathname: "/cans/1/funding" }
        });

        expect(shouldBlock).toBe(false);
    });

    it("does not block navigation when isCancelling is true", () => {
        const { result } = renderHook(() => useNavigationBlocker(defaultProps));

        act(() => {
            result.current.setIsCancelling(true);
        });

        const shouldBlock = blockerCallback({
            currentLocation: { pathname: "/cans/1" },
            nextLocation: { pathname: "/cans/1/funding" }
        });

        expect(shouldBlock).toBe(false);
    });

    it("does not block same-path navigation", () => {
        renderHook(() => useNavigationBlocker(defaultProps));

        const shouldBlock = blockerCallback({
            currentLocation: { pathname: "/cans/1" },
            nextLocation: { pathname: "/cans/1" }
        });

        expect(shouldBlock).toBe(false);
    });

    it("does not block navigation to the /error page even with unsaved changes", () => {
        renderHook(() => useNavigationBlocker(defaultProps));

        const shouldBlock = blockerCallback({
            currentLocation: { pathname: "/agreements/1" },
            nextLocation: { pathname: "/error" }
        });

        expect(shouldBlock).toBe(false);
    });

    it("shows modal with correct props when blocked", () => {
        blockerState = "blocked";

        const { result } = renderHook(() => useNavigationBlocker(defaultProps));

        expect(result.current.showBlockerModal).toBe(true);
        expect(result.current.blockerModalProps.heading).toBe("Save changes before leaving?");
        expect(result.current.blockerModalProps.description).toBe(
            "You have unsaved changes. If you leave without saving, these changes will be lost."
        );
        expect(result.current.blockerModalProps.actionButtonText).toBe("Save");
        expect(result.current.blockerModalProps.secondaryButtonText).toBe("Leave without saving");
    });

    it("shows approval-variant modal copy when requiresApproval is true", () => {
        blockerState = "blocked";

        const { result } = renderHook(() => useNavigationBlocker({ ...defaultProps, requiresApproval: true }));

        expect(result.current.showBlockerModal).toBe(true);
        expect(result.current.blockerModalProps.heading).toBe("Save changes before leaving?");
        expect(result.current.blockerModalProps.description).toBe(
            "You have unsaved changes and some will require approval from your Division Director if you save. If you leave without saving, these changes will be lost."
        );
        expect(result.current.blockerModalProps.actionButtonText).toBe("Save & send to approval");
        expect(result.current.blockerModalProps.secondaryButtonText).toBe("Leave without saving");
    });

    it("says a COR change will be tracked as a contract modification (OPS-3153)", () => {
        blockerState = "blocked";

        const { result } = renderHook(() => useNavigationBlocker({ ...defaultProps, requiresCorModification: true }));

        expect(result.current.blockerModalProps.description).toBe(
            "You have unsaved changes. This agreement has already been awarded and any changes will require a contract modification. Changes on Awarded Agreements will be tracked on the Award & Modifications Tab where you can take further action. If you leave without saving, these changes will be lost."
        );
        expect(result.current.blockerModalProps.actionButtonText).toBe("Save");
    });

    it("uses the approval copy when edits also need approval", () => {
        blockerState = "blocked";

        const { result } = renderHook(() =>
            useNavigationBlocker({ ...defaultProps, requiresApproval: true, requiresCorModification: true })
        );

        expect(result.current.blockerModalProps.actionButtonText).toBe("Save & send to approval");
    });

    it("saves and proceeds on confirm", async () => {
        blockerState = "blocked";
        mockProceed.mockResolvedValue(undefined);

        const { result } = renderHook(() => useNavigationBlocker(defaultProps));

        await act(async () => {
            await result.current.blockerModalProps.handleConfirm();
        });

        expect(defaultProps.saveChanges).toHaveBeenCalled();
        expect(defaultProps.onExit).toHaveBeenCalled();
        expect(result.current.showBlockerModal).toBe(false);
    });

    it("calls onSaveError and resets blocker when save fails", async () => {
        blockerState = "blocked";
        const error = new Error("save failed");
        const failingSave = vi.fn().mockRejectedValue(error);

        const { result } = renderHook(() => useNavigationBlocker({ ...defaultProps, saveChanges: failingSave }));

        await act(async () => {
            await result.current.blockerModalProps.handleConfirm();
        });

        expect(defaultProps.onSaveError).toHaveBeenCalledWith(error);
        expect(mockReset).toHaveBeenCalled();
        expect(defaultProps.onExit).not.toHaveBeenCalled();
    });

    it("exits without saving on secondary action", async () => {
        blockerState = "blocked";
        mockProceed.mockResolvedValue(undefined);

        const { result } = renderHook(() => useNavigationBlocker(defaultProps));

        await act(async () => {
            await result.current.blockerModalProps.handleSecondary();
        });

        expect(defaultProps.saveChanges).not.toHaveBeenCalled();
        expect(defaultProps.onExit).toHaveBeenCalled();
        expect(result.current.showBlockerModal).toBe(false);
    });

    it("resets blocker and hides modal on closeModal", () => {
        blockerState = "blocked";

        const { result } = renderHook(() => useNavigationBlocker(defaultProps));

        act(() => {
            result.current.blockerModalProps.closeModal();
        });

        expect(result.current.showBlockerModal).toBe(false);
        expect(mockReset).toHaveBeenCalled();
    });

    it("handles known React Router blocker state transition error gracefully", async () => {
        blockerState = "blocked";
        mockProceed.mockRejectedValue(new Error("Invalid blocker state transition from proceeding"));

        const { result } = renderHook(() => useNavigationBlocker(defaultProps));

        await act(async () => {
            await result.current.blockerModalProps.handleSecondary();
        });

        expect(defaultProps.onExit).toHaveBeenCalled();
    });

    // OPS-1081 regression: useBlocker returns a new blocker.location object on every render even
    // when the pending navigation attempt hasn't changed. Depending on that object directly (as
    // opposed to a primitive derived from it) re-runs the blocked-navigation effect — and
    // therefore setShowBlockerModal/setBlockerModalProps, which always create new values — on
    // every re-render while blocked, an infinite update loop. This stayed latent until something
    // repeatedly re-rendered a blocked page for unrelated reasons.
    it("does not re-trigger the modal setters across rerenders with a new location object at the same pathname", () => {
        blockerState = "blocked";
        blockerLocationFactory = () => ({ pathname: "/agreements/1", search: "", hash: "" });

        const { result, rerender } = renderHook(() => useNavigationBlocker(defaultProps));

        expect(result.current.showBlockerModal).toBe(true);
        const firstProps = result.current.blockerModalProps;

        // A fresh location object literal with the same pathname/search/hash — mirrors what
        // useBlocker actually returns on an unrelated re-render while still blocked.
        blockerLocationFactory = () => ({ pathname: "/agreements/1", search: "", hash: "" });
        rerender();

        expect(result.current.blockerModalProps).toBe(firstProps);
    });

    // OPS-1081: warnOnly (the agreement-creation wizard) always shows a fixed "Save changes
    // before leaving" / "Go back" / "Leave without saving" warning instead of the generic
    // save-prompt content, and never calls saveChanges.
    describe("warnOnly", () => {
        it("shows the fixed warning content instead of the save content when enabled and blocked", () => {
            blockerState = "blocked";

            const { result } = renderHook(() => useNavigationBlocker({ ...defaultProps, warnOnly: true }));

            expect(result.current.showBlockerModal).toBe(true);
            expect(result.current.blockerModalProps.heading).toBe("Save changes before leaving");
            expect(result.current.blockerModalProps.description).toBe(
                "You have unsaved changes for creating a new agreement. If you leave, these changes will be lost."
            );
            expect(result.current.blockerModalProps.actionButtonText).toBe("Go back");
            expect(result.current.blockerModalProps.secondaryButtonText).toBe("Leave without saving");
        });

        it("still shows the save content when warnOnly is false", () => {
            blockerState = "blocked";

            const { result } = renderHook(() => useNavigationBlocker({ ...defaultProps, warnOnly: false }));

            expect(result.current.blockerModalProps.heading).toBe("Save changes before leaving?");
            expect(result.current.blockerModalProps.actionButtonText).toBe("Save");
        });

        it("resets the blocker (stays put) without calling saveChanges when the primary (Go back) action is confirmed", () => {
            blockerState = "blocked";

            const { result } = renderHook(() => useNavigationBlocker({ ...defaultProps, warnOnly: true }));

            act(() => {
                result.current.blockerModalProps.handleConfirm();
            });

            expect(mockReset).toHaveBeenCalled();
            expect(defaultProps.saveChanges).not.toHaveBeenCalled();
            expect(result.current.showBlockerModal).toBe(false);
        });

        it("discards and proceeds without calling saveChanges when the secondary (Leave without saving) action is clicked", async () => {
            blockerState = "blocked";
            mockProceed.mockResolvedValue(undefined);

            const { result } = renderHook(() => useNavigationBlocker({ ...defaultProps, warnOnly: true }));

            await act(async () => {
                await result.current.blockerModalProps.handleSecondary();
            });

            expect(defaultProps.saveChanges).not.toHaveBeenCalled();
            expect(defaultProps.onExit).toHaveBeenCalled();
            expect(result.current.showBlockerModal).toBe(false);
        });

        it("resets the blocker on closeModal", () => {
            blockerState = "blocked";

            const { result } = renderHook(() => useNavigationBlocker({ ...defaultProps, warnOnly: true }));

            act(() => {
                result.current.blockerModalProps.closeModal();
            });

            expect(mockReset).toHaveBeenCalled();
            expect(result.current.showBlockerModal).toBe(false);
        });
    });
});
