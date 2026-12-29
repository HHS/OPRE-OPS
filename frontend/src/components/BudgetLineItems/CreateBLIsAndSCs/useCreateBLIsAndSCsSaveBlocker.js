import React from "react";
import { proceedIfBlocked } from "../../../hooks/proceedIfBlocked";
import {
    CREATE_AGREEMENT_UNSAVED_CHANGES_HEADING,
    CREATE_AGREEMENT_UNSAVED_CHANGES_MESSAGE,
    GO_BACK_BUTTON_TEXT,
    LEAVE_WITHOUT_SAVING_BUTTON_TEXT,
    SAVE_CHANGES_BEFORE_LEAVING_HEADING,
    UNSAVED_CHANGES_WILL_BE_LOST_MESSAGE
} from "../../../helpers/agreement.helpers";
import useAlert from "../../../hooks/use-alert.hooks";
import { extractBackendErrorMessage } from "../../../helpers/utils";
import { PARTIAL_SAVE_DE_OBLIGATION_FAILED_PREFIX } from "./CreateBLIsAndSCs.helpers";

/**
 * Prompt to save (or discard) unsaved changes when the user navigates away mid-edit, via
 * react-router's useBlocker. Owns the handleSave/blocker refs needed to read their latest values
 * from the blocked-navigation effect without re-subscribing it on every render.
 * @param {Object} args
 * @param {import("react-router-dom").Blocker} args.blocker
 * @param {Function} args.handleSave
 * @param {boolean} [args.isCreateMode] - True on step 3 of the new-agreement creation wizard
 *   (OPS-1081): shows a fixed "Save changes before leaving" / "Go back" / "Leave without saving"
 *   warning instead of the generic save-prompt content, and never calls `handleSave` -- the user
 *   must take an explicit, intentional Create Agreement action elsewhere on the page. Never true
 *   alongside requiresFinancialApproval/requiresContractModification -- neither applies before an
 *   agreement has ever been saved -- so this never collides with those variants below.
 * @param {boolean} args.requiresFinancialApproval - Whether unsaved changes require Division Director approval.
 * @param {boolean} args.requiresContractModification - Whether unsaved changes on an Awarded agreement require a contract modification (OPS-3072).
 * @param {Function} args.navigate
 * @param {Function} args.setIsEditMode
 * @param {Function} args.setHasUnsavedChanges
 * @param {Function} args.setShowSaveChangesModal
 * @param {Function} args.setSaveModalProps - Modal-props setter dedicated to this blocker's
 *   own modal. Must be a different state slice than any `ConfirmationModal` trigger on the
 *   same page (e.g. Delete/Cancel) uses — otherwise this effect's writes race those triggers'
 *   `modalProps` and the two dialogs render simultaneously over shared DOM ids (OPS-1081).
 */
const useCreateBLIsAndSCsSaveBlocker = ({
    blocker,
    handleSave,
    isCreateMode = false,
    requiresFinancialApproval,
    requiresContractModification,
    navigate,
    setIsEditMode,
    setHasUnsavedChanges,
    setShowSaveChangesModal,
    setSaveModalProps
}) => {
    const { setAlert } = useAlert();
    // useAlert() returns a brand-new setAlert closure on every render (it's not memoized) --
    // depending on it directly in the blocked-navigation effect below would re-run that effect,
    // and therefore setSaveModalProps (which always creates a new object), on every render while
    // blocked. That's the exact infinite-update-loop class this file already guards against for
    // blocker.location (OPS-1081); a ref sidesteps it the same way handleSaveRef does below.
    const setAlertRef = React.useRef(setAlert);
    React.useEffect(() => {
        setAlertRef.current = setAlert;
    }, [setAlert]);

    const handleSaveRef = React.useRef(handleSave);

    React.useEffect(() => {
        handleSaveRef.current = handleSave;
    }, [handleSave]);

    const blockerRef = React.useRef(blocker);

    React.useEffect(() => {
        blockerRef.current = blocker;
    }, [blocker]);

    React.useEffect(() => {
        if (blocker.state === "blocked") {
            const destination = blocker.location?.pathname;

            // Per UX, the creation wizard never offers to save on browser-Back -- only warns.
            // "Go back" stays put; "Leave without saving" discards and proceeds. handleSave is
            // never called on this path.
            if (isCreateMode) {
                setShowSaveChangesModal(true);
                setSaveModalProps({
                    heading: CREATE_AGREEMENT_UNSAVED_CHANGES_HEADING,
                    description: CREATE_AGREEMENT_UNSAVED_CHANGES_MESSAGE,
                    actionButtonText: GO_BACK_BUTTON_TEXT,
                    secondaryButtonText: LEAVE_WITHOUT_SAVING_BUTTON_TEXT,
                    handleConfirm: () => {
                        setShowSaveChangesModal(false);
                        blockerRef.current.reset();
                    },
                    handleSecondary: async () => {
                        setHasUnsavedChanges(false);
                        setShowSaveChangesModal(false);
                        setIsEditMode(false);
                        await proceedIfBlocked(blockerRef.current);
                    },
                    closeModal: () => {
                        blockerRef.current.reset();
                    }
                });
                return;
            }

            // Only surface the "require approval" wording when the changes actually route for
            // review. With the capability ON (and the edits in the flag's scope) they apply
            // immediately, so fall through to the neutral "Save Changes" copy.
            // An Awarded agreement's changes (e.g. deleting a Planned BL) apply directly and are
            // tracked for the next contract modification, with no Division Director approval of
            // any kind — informational copy, not an approval prompt.
            const variantContent = requiresContractModification
                ? {
                      description:
                          "You have unsaved changes on an awarded agreement. If you save, they will require a contract modification and will be tracked on the Award & Modifications Tab. If you leave without saving, these changes will be lost.",
                      actionButtonText: "Save Changes"
                  }
                : requiresFinancialApproval
                  ? {
                        description:
                            "You have unsaved changes and some will require approval from your Division Director if you save. If you leave without saving, these changes will be lost.",
                        actionButtonText: "Save & Send to Approval"
                    }
                  : {
                        description: UNSAVED_CHANGES_WILL_BE_LOST_MESSAGE,
                        actionButtonText: "Save Changes"
                    };
            setShowSaveChangesModal(true);
            setSaveModalProps({
                heading: SAVE_CHANGES_BEFORE_LEAVING_HEADING,
                secondaryButtonText: LEAVE_WITHOUT_SAVING_BUTTON_TEXT,
                ...variantContent,
                handleConfirm: async () => {
                    try {
                        // suppressErrorAlert: a failed save must not navigate away with the
                        // draft lost (OPS-1081) — handleSave's own catch block would otherwise
                        // swallow the error and still let this proceed. Rethrowing here lets
                        // this handler show its own alert and keep the user on the page.
                        await handleSaveRef.current(true, true);
                        setShowSaveChangesModal(false);
                        blockerRef.current.reset();
                        if (destination) {
                            navigate(destination);
                        }
                    } catch (error) {
                        console.error("Error saving before leaving:", error);
                        const backendMessage = extractBackendErrorMessage(error);
                        // Set when the edit-bundle already committed before the de-obligation
                        // bundle then failed (OPS-6552 review, S2): say so here too, matching
                        // handleSave's own alert, instead of reading like nothing was saved.
                        const partialSavePrefix = error?.editBundleAlreadySaved
                            ? PARTIAL_SAVE_DE_OBLIGATION_FAILED_PREFIX
                            : "";
                        setAlertRef.current({
                            type: "error",
                            heading: "Error",
                            message: backendMessage
                                ? partialSavePrefix + backendMessage
                                : `${partialSavePrefix}An error occurred while saving. Please try again.`
                        });
                        blockerRef.current.reset();
                    }
                },
                handleSecondary: async () => {
                    setHasUnsavedChanges(false);
                    setShowSaveChangesModal(false);
                    setIsEditMode(false);
                    await proceedIfBlocked(blockerRef.current);
                },
                closeModal: () => {
                    blockerRef.current.reset();
                }
            });
        }
        // Depend on primitives derived from blocker (state, location's pathname), not blocker
        // itself or blocker.location: useBlocker returns a new object on every render regardless
        // of whether anything actually changed, and blocker.location is a new object too — object
        // dependencies compare by reference, so either one re-runs this effect (and therefore
        // setShowSaveChangesModal/setSaveModalProps, which always create new values) on every
        // render while blocked, which is an infinite update loop (OPS-1081). This stayed latent
        // before because this blocker was previously disabled during the actual creation wizard,
        // so blocker.state never reached "blocked" there to expose it.
    }, [
        blocker.state,
        blocker.location?.pathname,
        isCreateMode,
        requiresFinancialApproval,
        requiresContractModification,
        navigate,
        setIsEditMode,
        setHasUnsavedChanges,
        setShowSaveChangesModal,
        setSaveModalProps
    ]);
};

export default useCreateBLIsAndSCsSaveBlocker;
