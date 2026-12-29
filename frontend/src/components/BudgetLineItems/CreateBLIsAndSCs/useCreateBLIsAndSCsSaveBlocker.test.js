import { renderHook, act } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import useCreateBLIsAndSCsSaveBlocker from "./useCreateBLIsAndSCsSaveBlocker";

const setAlertMock = vi.fn();
// Mirrors the real useAlert hook (../../../hooks/use-alert.hooks): it returns a brand-new
// setAlert closure on every call, not a memoized one. Depending on that directly in a dependency
// array -- rather than via a ref -- causes the exact infinite-update-loop class this file already
// guards against for blocker.location (OPS-1081 regression, caught by CI's saveChangesToEdits.cy.js).
vi.mock("../../../hooks/use-alert.hooks", () => ({
    __esModule: true,
    default: () => ({ setAlert: (...args) => setAlertMock(...args) })
}));

beforeEach(() => {
    setAlertMock.mockClear();
});

const getBlockerModalProps = ({
    isCreateMode = false,
    requiresFinancialApproval = false,
    requiresContractModification = false
} = {}) => {
    const setSaveModalProps = vi.fn();
    const setShowSaveChangesModal = vi.fn();
    renderHook(() =>
        useCreateBLIsAndSCsSaveBlocker({
            blocker: { state: "blocked", location: { pathname: "/agreements/1" }, reset: vi.fn() },
            handleSave: vi.fn(),
            isCreateMode,
            requiresFinancialApproval,
            requiresContractModification,
            navigate: vi.fn(),
            setIsEditMode: vi.fn(),
            setHasUnsavedChanges: vi.fn(),
            setShowSaveChangesModal,
            setSaveModalProps
        })
    );
    expect(setShowSaveChangesModal).toHaveBeenCalledWith(true);
    return setSaveModalProps.mock.calls.at(-1)[0];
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

    // Per UX, step 3 of the new-agreement creation wizard never offers to save on browser-Back --
    // only warns, regardless of requiresFinancialApproval/requiresContractModification (neither
    // is reachable before an agreement has ever been saved, so isCreateMode always wins).
    it("uses the fixed Go-back/Leave-without-saving copy in create mode, with no save action", () => {
        const modalProps = getBlockerModalProps({ isCreateMode: true });
        expect(modalProps.heading).toBe("Save changes before leaving");
        expect(modalProps.description).toBe(
            "You have unsaved changes for creating a new agreement. If you leave, these changes will be lost."
        );
        expect(modalProps.actionButtonText).toBe("Go back");
        expect(modalProps.secondaryButtonText).toBe("Leave without saving");
        expect(modalProps.tertiaryButtonText).toBeUndefined();
    });

    it("confirming Go back in create mode resets the blocker without calling handleSave", () => {
        const reset = vi.fn();
        const handleSave = vi.fn();
        const setSaveModalProps = vi.fn();
        renderHook(() =>
            useCreateBLIsAndSCsSaveBlocker({
                blocker: { state: "blocked", location: { pathname: "/agreements/create" }, reset },
                handleSave,
                isCreateMode: true,
                requiresFinancialApproval: false,
                requiresContractModification: false,
                navigate: vi.fn(),
                setIsEditMode: vi.fn(),
                setHasUnsavedChanges: vi.fn(),
                setShowSaveChangesModal: vi.fn(),
                setSaveModalProps
            })
        );
        const { handleConfirm } = setSaveModalProps.mock.calls.at(-1)[0];

        act(() => {
            handleConfirm();
        });

        expect(reset).toHaveBeenCalled();
        expect(handleSave).not.toHaveBeenCalled();
    });

    it("confirming Leave without saving in create mode proceeds without calling handleSave", async () => {
        const proceed = vi.fn().mockResolvedValue(undefined);
        const handleSave = vi.fn();
        const setHasUnsavedChanges = vi.fn();
        const setIsEditMode = vi.fn();
        const setSaveModalProps = vi.fn();
        renderHook(() =>
            useCreateBLIsAndSCsSaveBlocker({
                blocker: { state: "blocked", location: { pathname: "/agreements/create" }, reset: vi.fn(), proceed },
                handleSave,
                isCreateMode: true,
                requiresFinancialApproval: false,
                requiresContractModification: false,
                navigate: vi.fn(),
                setIsEditMode,
                setHasUnsavedChanges,
                setShowSaveChangesModal: vi.fn(),
                setSaveModalProps
            })
        );
        const { handleSecondary } = setSaveModalProps.mock.calls.at(-1)[0];

        await act(async () => {
            await handleSecondary();
        });

        expect(handleSave).not.toHaveBeenCalled();
        expect(setHasUnsavedChanges).toHaveBeenCalledWith(false);
        expect(setIsEditMode).toHaveBeenCalledWith(false);
        expect(proceed).toHaveBeenCalled();
    });

    // OPS-1081 regression: useBlocker returns a new object reference on every render regardless
    // of whether its state actually changed. If the effect depends on the whole `blocker` object
    // instead of blocker.state/blocker.location, a parent re-render while blocked (for any
    // unrelated reason) re-triggers setShowSaveChangesModal/setModalProps, which always create
    // new values, causing another re-render — an infinite update loop. This stayed latent until
    // the real creation wizard's step 3 blocker was enabled, since blocker.state never reached
    // "blocked" there before.
    it("does not re-trigger the modal setters when re-rendered with a new blocker wrapper object of the same state/location", () => {
        const setSaveModalProps = vi.fn();
        const setShowSaveChangesModal = vi.fn();
        const baseProps = {
            handleSave: vi.fn(),
            requiresFinancialApproval: false,
            requiresContractModification: false,
            navigate: vi.fn(),
            setIsEditMode: vi.fn(),
            setHasUnsavedChanges: vi.fn(),
            setShowSaveChangesModal,
            setSaveModalProps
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
        expect(setSaveModalProps).toHaveBeenCalledTimes(1);

        // A fresh blocker wrapper object literal — same state and location reference, but a
        // different outer reference — mirrors what useBlocker actually returns on an unrelated
        // re-render while still blocked.
        rerender({
            blocker: { state: "blocked", location, reset: vi.fn() }
        });

        expect(setShowSaveChangesModal).toHaveBeenCalledTimes(1);
        expect(setSaveModalProps).toHaveBeenCalledTimes(1);
    });

    // [S1] fix regression: useAlert() returns a new setAlert closure on every render (see the
    // mock above). Depending on it directly in the blocked-navigation effect's dependency array
    // re-runs that effect -- and therefore setSaveModalProps, which always creates a new object --
    // on every render while blocked, an infinite update loop. This caused saveChangesToEdits.cy.js
    // to fail in CI (the modal's own focus-trap effect kept tearing down and re-running as its
    // closeModal/handleConfirm props churned, so Escape/confirm never settled).
    it("does not re-trigger the modal setters across rerenders even though setAlert is a new reference every time", () => {
        const setSaveModalProps = vi.fn();
        const setShowSaveChangesModal = vi.fn();
        const location = { pathname: "/agreements/1" };
        const baseProps = {
            handleSave: vi.fn(),
            requiresFinancialApproval: false,
            requiresContractModification: false,
            navigate: vi.fn(),
            setIsEditMode: vi.fn(),
            setHasUnsavedChanges: vi.fn(),
            setShowSaveChangesModal,
            setSaveModalProps
        };

        const { rerender } = renderHook(
            (props) =>
                useCreateBLIsAndSCsSaveBlocker({
                    ...baseProps,
                    blocker: { state: "blocked", location, reset: vi.fn() },
                    ...props
                }),
            { initialProps: {} }
        );
        expect(setSaveModalProps).toHaveBeenCalledTimes(1);

        // Re-render with everything else unchanged. The mocked useAlert() above still returns a
        // brand-new setAlert wrapper on this render, same as the real hook does on every render.
        rerender({});

        expect(setSaveModalProps).toHaveBeenCalledTimes(1);
    });

    // [S1] fix: handleConfirm previously called handleSave(true) with no try/catch. handleSave
    // swallows its own rejection (toast, no rethrow) when called that way, so the promise always
    // resolved and handleConfirm unconditionally navigated away -- discarding the user's unsaved
    // draft even when the save failed (OPS-1081).
    describe("when the save fails", () => {
        const getFailingConfirm = async () => {
            const navigate = vi.fn();
            const reset = vi.fn();
            const handleSave = vi.fn().mockRejectedValue(new Error("save failed"));
            const setSaveModalProps = vi.fn();
            renderHook(() =>
                useCreateBLIsAndSCsSaveBlocker({
                    blocker: { state: "blocked", location: { pathname: "/agreements/1" }, reset },
                    handleSave,
                    requiresFinancialApproval: false,
                    requiresContractModification: false,
                    navigate,
                    setIsEditMode: vi.fn(),
                    setHasUnsavedChanges: vi.fn(),
                    setShowSaveChangesModal: vi.fn(),
                    setSaveModalProps
                })
            );
            const { handleConfirm } = setSaveModalProps.mock.calls.at(-1)[0];
            await act(async () => {
                await handleConfirm();
            });
            return { navigate, reset, handleSave };
        };

        it("calls handleSave with suppressErrorAlert so the failure isn't swallowed", async () => {
            const { handleSave } = await getFailingConfirm();
            expect(handleSave).toHaveBeenCalledWith(true, true);
        });

        it("does not navigate away when the save fails", async () => {
            const { navigate } = await getFailingConfirm();
            expect(navigate).not.toHaveBeenCalled();
        });

        it("shows an error alert and resets the blocker instead, so the draft isn't lost", async () => {
            const { reset } = await getFailingConfirm();
            expect(setAlertMock).toHaveBeenCalledWith(expect.objectContaining({ type: "error", heading: "Error" }));
            expect(reset).toHaveBeenCalled();
        });

        // Regression (OPS-6552 review, S2): this path used to show only the backend's rejection
        // reason, with no indication that the edit-bundle itself had already committed -- same
        // bug as handleSave's own alert, just not fixed here too.
        it("discloses that the edit-bundle already saved when that error is set on the rejection", async () => {
            const navigate = vi.fn();
            const reset = vi.fn();
            const rtkError = {
                editBundleAlreadySaved: true,
                data: { errors: { requested_de_obligation_amount: ["Amount too large"] } }
            };
            const handleSave = vi.fn().mockRejectedValue(rtkError);
            const setSaveModalProps = vi.fn();
            renderHook(() =>
                useCreateBLIsAndSCsSaveBlocker({
                    blocker: { state: "blocked", location: { pathname: "/agreements/1" }, reset },
                    handleSave,
                    requiresFinancialApproval: false,
                    requiresContractModification: false,
                    navigate,
                    setIsEditMode: vi.fn(),
                    setHasUnsavedChanges: vi.fn(),
                    setShowSaveChangesModal: vi.fn(),
                    setSaveModalProps
                })
            );
            const { handleConfirm } = setSaveModalProps.mock.calls.at(-1)[0];
            await act(async () => {
                await handleConfirm();
            });

            expect(setAlertMock).toHaveBeenCalledWith({
                type: "error",
                heading: "Error",
                message:
                    "Some of your agreement edits were saved. However, the de-obligation request could not be processed: Amount too large"
            });
        });
    });
});
