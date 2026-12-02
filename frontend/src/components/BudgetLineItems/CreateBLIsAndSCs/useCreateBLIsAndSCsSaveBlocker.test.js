import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import useCreateBLIsAndSCsSaveBlocker from "./useCreateBLIsAndSCsSaveBlocker";

const getBlockerModalProps = ({ requiresFinancialApproval = false, requiresContractModification = false } = {}) => {
    const setModalProps = vi.fn();
    const setShowSaveChangesModal = vi.fn();
    renderHook(() =>
        useCreateBLIsAndSCsSaveBlocker({
            blocker: { state: "blocked", location: { pathname: "/agreements/1" }, reset: vi.fn() },
            handleSave: vi.fn(),
            requiresFinancialApproval,
            requiresContractModification,
            navigate: vi.fn(),
            setIsEditMode: vi.fn(),
            setHasUnsavedChanges: vi.fn(),
            setShowSaveChangesModal,
            setModalProps
        })
    );
    expect(setShowSaveChangesModal).toHaveBeenCalledWith(true);
    return setModalProps.mock.calls.at(-1)[0];
};

describe("useCreateBLIsAndSCsSaveBlocker", () => {
    it("uses the neutral copy when nothing requires approval", () => {
        const modalProps = getBlockerModalProps();
        expect(modalProps.description).toBe(
            "You have unsaved changes. If you leave without saving, these changes will be lost."
        );
        expect(modalProps.actionButtonText).toBe("Save Changes");
    });

    it("uses the Division Director approval copy for financial changes", () => {
        const modalProps = getBlockerModalProps({ requiresFinancialApproval: true });
        expect(modalProps.description).toMatch(/require approval from your Division Director/);
        expect(modalProps.description).not.toMatch(/contract modification/);
        expect(modalProps.actionButtonText).toBe("Save & Send to Approval");
    });

    // OPS-3072/OPS-3268: e.g. deleting a Planned BL on an Awarded agreement has no financial
    // snapshot change, but still applies directly and is tracked for a contract modification
    // (no Division Director approval of any kind).
    it("uses the contract-modification copy when the changes require one, even without financial changes", () => {
        const modalProps = getBlockerModalProps({ requiresContractModification: true });
        expect(modalProps.description).toMatch(/require a contract modification/);
        expect(modalProps.description).not.toMatch(/approval/);
        expect(modalProps.actionButtonText).toBe("Save Changes");
    });

    // OPS-1081 regression: useBlocker returns a new object reference on every render regardless
    // of whether its state actually changed. If the effect depends on the whole `blocker` object
    // instead of blocker.state/blocker.location, a parent re-render while blocked (for any
    // unrelated reason) re-triggers setShowSaveChangesModal/setModalProps, which always create
    // new values, causing another re-render — an infinite update loop. This stayed latent until
    // the real creation wizard's step 3 blocker was enabled, since blocker.state never reached
    // "blocked" there before.
    it("does not re-trigger the modal setters when re-rendered with a new blocker wrapper object of the same state/location", () => {
        const setModalProps = vi.fn();
        const setShowSaveChangesModal = vi.fn();
        const baseProps = {
            handleSave: vi.fn(),
            requiresFinancialApproval: false,
            requiresContractModification: false,
            navigate: vi.fn(),
            setIsEditMode: vi.fn(),
            setHasUnsavedChanges: vi.fn(),
            setShowSaveChangesModal,
            setModalProps
        };
        // Mirrors real react-router behavior: the outer blocker wrapper is a new object on every
        // render, but `location` stays referentially stable for the duration of one blocked
        // transition (it's fixed to whatever the attempted navigation's destination is).
        const location = { pathname: "/agreements/1" };

        const { rerender } = renderHook(
            (props) =>
                useCreateBLIsAndSCsSaveBlocker({
                    ...baseProps,
                    blocker: { state: "blocked", location, reset: vi.fn() },
                    ...props
                }),
            { initialProps: {} }
        );
        expect(setShowSaveChangesModal).toHaveBeenCalledTimes(1);
        expect(setModalProps).toHaveBeenCalledTimes(1);

        // A fresh blocker wrapper object literal — same state and location reference, but a
        // different outer reference — mirrors what useBlocker actually returns on an unrelated
        // re-render while still blocked.
        rerender({
            blocker: { state: "blocked", location, reset: vi.fn() }
        });

        expect(setShowSaveChangesModal).toHaveBeenCalledTimes(1);
        expect(setModalProps).toHaveBeenCalledTimes(1);
    });
});
