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

    // OPS-1081: exitConfig lets a caller (the agreement creation wizard) show an "are you sure
    // you want to exit" confirmation instead of the Save-changes content when blocked.
    describe("exitConfig", () => {
        const exitConfig = {
            enabled: true,
            heading: "Are you sure you want to exit creating a new agreement?",
            actionButtonText: "Exit Agreement Creation",
            onConfirm: vi.fn().mockResolvedValue(undefined)
        };

        it("shows the exit content instead of the save content when enabled and blocked", () => {
            blockerState = "blocked";

            const { result } = renderHook(() => useNavigationBlocker({ ...defaultProps, exitConfig }));

            expect(result.current.showBlockerModal).toBe(true);
            expect(result.current.blockerModalProps.heading).toBe(exitConfig.heading);
            expect(result.current.blockerModalProps.actionButtonText).toBe("Exit Agreement Creation");
            expect(result.current.blockerModalProps.secondaryButtonText).toBe("Continue Editing");
        });

        it("defaults secondaryButtonText to Continue Editing when not provided", () => {
            blockerState = "blocked";

            const { result } = renderHook(() => useNavigationBlocker({ ...defaultProps, exitConfig }));

            expect(result.current.blockerModalProps.secondaryButtonText).toBe("Continue Editing");
        });

        it("still shows the save content when exitConfig.enabled is false", () => {
            blockerState = "blocked";

            const { result } = renderHook(() =>
                useNavigationBlocker({ ...defaultProps, exitConfig: { ...exitConfig, enabled: false } })
            );

            expect(result.current.blockerModalProps.heading).toBe("Save changes before leaving?");
            expect(result.current.blockerModalProps.actionButtonText).toBe("Save");
        });

        it("calls onConfirm and onExit (not saveChanges) when the exit primary action is confirmed", async () => {
            blockerState = "blocked";

            const { result } = renderHook(() => useNavigationBlocker({ ...defaultProps, exitConfig }));

            await act(async () => {
                await result.current.blockerModalProps.handleConfirm();
            });

            expect(exitConfig.onConfirm).toHaveBeenCalled();
            expect(defaultProps.saveChanges).not.toHaveBeenCalled();
            expect(defaultProps.onExit).toHaveBeenCalled();
            expect(result.current.showBlockerModal).toBe(false);
        });

        // OPS-1081 regression: onConfirm (e.g. cancelAgreementCreation) issues its own independent
        // navigate via Alert's redirectUrl rather than resuming this blocked transition. Without
        // bypassing first, react-router's still-"blocked" predicate (only cleared by an effect,
        // not synchronously) can silently re-block that redirect.
        it("bypasses the blocker before calling onConfirm, so a subsequent navigate isn't re-blocked", async () => {
            blockerState = "blocked";

            const { result } = renderHook(() => useNavigationBlocker({ ...defaultProps, exitConfig }));

            expect(result.current.isBypassingRef.current).toBe(false);

            await act(async () => {
                await result.current.blockerModalProps.handleConfirm();
            });

            expect(result.current.isBypassingRef.current).toBe(true);
        });

        it("resets the blocker (stays put) instead of proceeding when the secondary action is clicked", () => {
            blockerState = "blocked";

            const { result } = renderHook(() => useNavigationBlocker({ ...defaultProps, exitConfig }));

            act(() => {
                result.current.blockerModalProps.handleSecondary();
            });

            expect(mockReset).toHaveBeenCalled();
            expect(mockProceed).not.toHaveBeenCalled();
            expect(result.current.showBlockerModal).toBe(false);
        });

        it("resets the blocker on closeModal", () => {
            blockerState = "blocked";

            const { result } = renderHook(() => useNavigationBlocker({ ...defaultProps, exitConfig }));

            act(() => {
                result.current.blockerModalProps.closeModal();
            });

            expect(mockReset).toHaveBeenCalled();
            expect(result.current.showBlockerModal).toBe(false);
        });
    });

    // OPS-1081: saveConfig overrides the default Save-changes content for a caller (the agreement
    // creation wizard) that needs its own wording once a title has been entered, without affecting
    // any other useNavigationBlocker caller that never passes it.
    describe("saveConfig", () => {
        const saveConfig = {
            enabled: true,
            heading: "Save a draft before leaving?",
            description:
                "Are you sure you want to exit creating a new agreement? If you leave without saving, this information will be lost.",
            actionButtonText: "Save Draft",
            tertiaryButtonText: "Continue Editing"
        };

        it("overrides the default save content when enabled and blocked", () => {
            blockerState = "blocked";

            const { result } = renderHook(() => useNavigationBlocker({ ...defaultProps, saveConfig }));

            expect(result.current.showBlockerModal).toBe(true);
            expect(result.current.blockerModalProps.heading).toBe(saveConfig.heading);
            expect(result.current.blockerModalProps.description).toBe(saveConfig.description);
            expect(result.current.blockerModalProps.actionButtonText).toBe(saveConfig.actionButtonText);
            expect(result.current.blockerModalProps.tertiaryButtonText).toBe(saveConfig.tertiaryButtonText);
            expect(result.current.blockerModalProps.secondaryButtonText).toBe("Leave without saving");
        });

        it("keeps the default save content when saveConfig.enabled is false", () => {
            blockerState = "blocked";

            const { result } = renderHook(() =>
                useNavigationBlocker({ ...defaultProps, saveConfig: { ...saveConfig, enabled: false } })
            );

            expect(result.current.blockerModalProps.heading).toBe("Save changes before leaving?");
            expect(result.current.blockerModalProps.actionButtonText).toBe("Save");
            expect(result.current.blockerModalProps.tertiaryButtonText).toBeUndefined();
        });

        it("still saves and proceeds on confirm, same as the default path", async () => {
            blockerState = "blocked";
            mockProceed.mockResolvedValue(undefined);

            const { result } = renderHook(() => useNavigationBlocker({ ...defaultProps, saveConfig }));

            await act(async () => {
                await result.current.blockerModalProps.handleConfirm();
            });

            expect(defaultProps.saveChanges).toHaveBeenCalled();
            expect(defaultProps.onExit).toHaveBeenCalled();
            expect(result.current.showBlockerModal).toBe(false);
        });

        it("does not render a tertiary button when no caller enables saveConfig or exitConfig", () => {
            blockerState = "blocked";

            const { result } = renderHook(() => useNavigationBlocker(defaultProps));

            expect(result.current.blockerModalProps.tertiaryButtonText).toBeUndefined();
        });
    });
});
