import React from "react";
import { useBlocker } from "react-router-dom";
import {
    CONTINUE_EDITING_BUTTON_TEXT,
    CONTRACT_MODIFICATION_NOTICE_HEADING,
    LEAVE_WITHOUT_SAVING_BUTTON_TEXT,
    SAVE_CHANGES_BEFORE_LEAVING_HEADING,
    UNSAVED_CHANGES_WILL_BE_LOST_MESSAGE
} from "../helpers/agreement.helpers";
import { proceedIfBlocked } from "./proceedIfBlocked";

/**
 * @param {Object} options
 * @param {boolean} options.hasChanged - Whether the form has unsaved changes
 * @param {(destination: string | null) => Promise<void>} options.saveChanges - Async function to
 *   save changes (should throw on failure). Receives the destination pathname the user was
 *   navigating to, so the save can redirect there instead of a fixed returnTo URL.
 * @param {() => void} options.onExit - Function to call when exiting edit mode
 * @param {(error: unknown) => void} [options.onSaveError] - Optional error handler for save failures
 * @param {boolean} [options.requiresApproval=false] - When true, shows the approval-variant modal
 *   ("Save & send to approval") instead of the plain "Save Changes" variant.
 * @param {boolean} [options.requiresCorModification=false] - When true (and no approval is needed),
 *   the description says the changes will be tracked as a contract modification: a COR change on an
 *   Awarded agreement (OPS-3153).
 * @param {Object|null} [options.exitConfig=null] - When `enabled` is true at block time, shows this
 *   "are you sure you want to exit" content instead of the save-changes content, and treats the
 *   primary action as a confirmed exit (calls `onConfirm`, then `onExit`) rather than a save. Used
 *   by the agreement creation wizard (OPS-1081) when no title has been entered yet, so there's
 *   nothing meaningful to offer to save.
 * @param {boolean} [options.exitConfig.enabled]
 * @param {string} [options.exitConfig.heading]
 * @param {string} [options.exitConfig.actionButtonText]
 * @param {string} [options.exitConfig.secondaryButtonText]
 * @param {() => void|Promise<void>} [options.exitConfig.onConfirm]
 * @param {Object|null} [options.saveConfig=null] - When `enabled` is true at block time, overrides
 *   the default Save-changes heading/description/actionButtonText and adds a third
 *   `tertiaryButtonText` button (styled like the secondary button) that cancels out of the modal
 *   instead of saving or discarding. Used by the agreement creation wizard (OPS-1081) once a title
 *   has been entered, so leaving still offers to save, but with wording specific to a brand-new,
 *   never-yet-saved agreement rather than the generic "Save changes" copy every other caller
 *   (CAN Funding, Project Detail, editing an existing agreement) keeps using.
 * @param {boolean} [options.saveConfig.enabled]
 * @param {string} [options.saveConfig.heading]
 * @param {string} [options.saveConfig.description]
 * @param {string} [options.saveConfig.actionButtonText]
 * @param {string} [options.saveConfig.tertiaryButtonText]
 */
export default function useNavigationBlocker({
    hasChanged,
    saveChanges,
    onExit,
    onSaveError,
    requiresApproval = false,
    requiresCorModification = false,
    exitConfig = null,
    saveConfig = null
}) {
    const [showBlockerModal, setShowBlockerModal] = React.useState(false);
    const [blockerModalProps, setBlockerModalProps] = React.useState({});
    const [isCancelling, setIsCancelling] = React.useState(false);

    // Ref-based bypass so a programmatic post-save navigate (from Alert's redirectUrl)
    // can skip the blocker without depending on async state updates. The ref is read
    // synchronously by the blocker predicate on every navigation attempt.
    const isBypassingRef = React.useRef(false);

    // Never block the error page: the app sends users there on failures (a failed save's Alert
    // redirectUrl, or a direct navigate("/error") on a query error) while hasChanged may still be true.
    // Memoized so react-router doesn't see a new predicate function (and re-register the
    // blocker) on every render — an inline arrow function here is a new reference every render.
    // isBypassingRef is a ref, not a dep: it's read fresh on every call regardless of when this
    // function was created, which is the point of using a ref here instead of state.
    const shouldBlockNavigation = React.useCallback(
        ({ currentLocation, nextLocation }) =>
            !isBypassingRef.current &&
            !isCancelling &&
            hasChanged &&
            nextLocation.pathname !== "/error" &&
            currentLocation.pathname !== nextLocation.pathname,
        [isCancelling, hasChanged]
    );
    const blocker = useBlocker(shouldBlockNavigation);

    const saveChangesRef = React.useRef(saveChanges);
    React.useEffect(() => {
        saveChangesRef.current = saveChanges;
    }, [saveChanges]);

    const onExitRef = React.useRef(onExit);
    React.useEffect(() => {
        onExitRef.current = onExit;
    }, [onExit]);

    const onSaveErrorRef = React.useRef(onSaveError);
    React.useEffect(() => {
        onSaveErrorRef.current = onSaveError;
    }, [onSaveError]);

    const exitConfigRef = React.useRef(exitConfig);
    React.useEffect(() => {
        exitConfigRef.current = exitConfig;
    }, [exitConfig]);

    const saveConfigRef = React.useRef(saveConfig);
    React.useEffect(() => {
        saveConfigRef.current = saveConfig;
    }, [saveConfig]);

    const blockerRef = React.useRef(blocker);
    React.useEffect(() => {
        blockerRef.current = blocker;
    }, [blocker]);

    // Capture the full destination (pathname + search + hash) when navigation is blocked so
    // saveChanges can redirect there instead of a fixed returnTo URL. Pathname-only would
    // drop query strings and hash fragments, sending users to a different route state than
    // the link they selected (e.g. losing filters or an anchor).
    const nextLocationRef = React.useRef(null);

    const proceedIfBlockedLocal = async () => {
        await proceedIfBlocked(blockerRef.current);
    };

    // A primitive key derived from blocker.location, used as the effect dependency below instead
    // of the location object itself: useBlocker returns a new location object on every render
    // regardless of whether the pending navigation attempt actually changed, so depending on the
    // object (compared by reference) re-runs the effect — and therefore setShowBlockerModal/
    // setBlockerModalProps, which always create new values — on every render while blocked. That
    // is an infinite update loop (OPS-1081), only exposed once something repeatedly re-renders a
    // blocked page for unrelated reasons.
    const blockerLocationKey = blocker.location
        ? `${blocker.location.pathname}${blocker.location.search ?? ""}${blocker.location.hash ?? ""}`
        : null;

    React.useEffect(() => {
        if (blocker.state === "blocked") {
            const loc = blocker.location;
            nextLocationRef.current = loc ? `${loc.pathname}${loc.search ?? ""}${loc.hash ?? ""}` : null;

            const activeExitConfig = exitConfigRef.current;
            if (activeExitConfig?.enabled) {
                setShowBlockerModal(true);
                setBlockerModalProps({
                    heading: activeExitConfig.heading,
                    actionButtonText: activeExitConfig.actionButtonText,
                    secondaryButtonText: activeExitConfig.secondaryButtonText ?? CONTINUE_EDITING_BUTTON_TEXT,
                    handleConfirm: async () => {
                        // Bypass the blocker before onConfirm's redirect fires: onConfirm (e.g.
                        // cancelAgreementCreation) issues its own independent navigate via
                        // Alert's redirectUrl rather than resuming this blocked transition, and
                        // react-router only re-registers an unblocked predicate inside an
                        // effect — without this, that redirect can land before the registration
                        // effect commits and get silently re-blocked by the still-"blocked"
                        // predicate (OPS-1081). isBypassingRef is read synchronously by the
                        // predicate, so setting it here takes effect immediately.
                        isBypassingRef.current = true;
                        await activeExitConfig.onConfirm();
                        setShowBlockerModal(false);
                        onExitRef.current();
                    },
                    handleSecondary: () => {
                        setShowBlockerModal(false);
                        blockerRef.current.reset();
                    },
                    closeModal: () => {
                        setShowBlockerModal(false);
                        blockerRef.current.reset();
                    }
                });
                return;
            }

            const activeSaveConfig = saveConfigRef.current;
            const approvalVariant = requiresApproval;
            let heading = SAVE_CHANGES_BEFORE_LEAVING_HEADING;
            let description = UNSAVED_CHANGES_WILL_BE_LOST_MESSAGE;
            if (approvalVariant) {
                description =
                    "You have unsaved changes and some will require approval from your Division Director if you save. If you leave without saving, these changes will be lost.";
            } else if (requiresCorModification) {
                description = `You have unsaved changes. ${CONTRACT_MODIFICATION_NOTICE_HEADING} If you leave without saving, these changes will be lost.`;
            }
            let actionButtonText = approvalVariant ? "Save & send to approval" : "Save";
            let tertiaryButtonText;
            // activeSaveConfig is only ever enabled in create mode, where neither approval nor a
            // contract modification is possible for a not-yet-saved agreement -- so overriding
            // unconditionally here never clobbers the variants above.
            if (activeSaveConfig?.enabled) {
                heading = activeSaveConfig.heading ?? heading;
                description = activeSaveConfig.description ?? description;
                actionButtonText = activeSaveConfig.actionButtonText ?? actionButtonText;
                tertiaryButtonText = activeSaveConfig.tertiaryButtonText;
            }

            setShowBlockerModal(true);
            setBlockerModalProps({
                heading,
                description,
                actionButtonText,
                secondaryButtonText: LEAVE_WITHOUT_SAVING_BUTTON_TEXT,
                tertiaryButtonText,
                handleConfirm: async () => {
                    try {
                        await saveChangesRef.current(nextLocationRef.current);
                        setShowBlockerModal(false);
                        onExitRef.current();
                        await proceedIfBlockedLocal();
                    } catch (error) {
                        console.error(error);
                        if (onSaveErrorRef.current) {
                            onSaveErrorRef.current(error);
                        }
                        blockerRef.current.reset();
                    }
                },
                handleSecondary: async () => {
                    setShowBlockerModal(false);
                    onExitRef.current();
                    await proceedIfBlockedLocal();
                },
                closeModal: () => {
                    setShowBlockerModal(false);
                    blockerRef.current.reset();
                }
            });
        }
        // blockerLocationKey stands in for blocker.location (read above via the closed-over
        // `blocker`) on purpose — see the comment where it's computed. saveConfig?.enabled stands
        // in for the whole saveConfig object for the same reason exitConfig isn't a dep: the rest
        // of saveConfig is read from saveConfigRef, not the closed-over variable, so it's current
        // without needing to be a dependency.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [blocker.state, blockerLocationKey, requiresApproval, requiresCorModification, saveConfig?.enabled]);

    // Derived directly from blocker.state in this same render (not a separate piece of state set
    // by the effect above) -- callers that need to hide their OWN modal exactly when this hook's
    // modal takes over must key off this, not off showBlockerModal, which lags blocker.state by
    // one commit (it's set by the effect above, which only runs after this render commits). Using
    // showBlockerModal for that purpose reopens the dual-modal/broken-focus-trap bug this hook's
    // own showBlockerModal effect otherwise causes (OPS-1081, review round 5).
    const isBlocked = blocker.state === "blocked";

    return { showBlockerModal, setShowBlockerModal, blockerModalProps, setIsCancelling, isBypassingRef, isBlocked };
}
