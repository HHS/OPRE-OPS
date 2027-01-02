import { faClose } from "@fortawesome/free-solid-svg-icons";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { useCallback, useEffect, useEffectEvent, useRef, useState } from "react";
import { useDispatch, useSelector } from "react-redux";
import { useTrailNavigate } from "../../../hooks/useBreadcrumbTrail.hooks";
import { clearState, setIsActive } from "./alertSlice";
import { getFocusCandidatesAfterClose, restoreFocus } from "./focusAfterClose";
import styles from "./Alert.module.scss";

/**
 * @component A component that displays an alert and optionally navigates after a delay.
 * @param {Object} props - The component props.
 * @param {React.ReactNode} [props.children] - The alert content.
 * @returns {JSX.Element | null} The JSX element to render.
 */
const Alert = ({ children }) => {
    const dispatch = useDispatch();
    // Keeps the breadcrumb trail when redirecting back into the same agreement
    // (e.g. award approval → that agreement's procurement tracker).
    const navigate = useTrailNavigate();
    /**
     * @type {import('../../../hooks/use-alert.hooks').AlertData}
     */
    const { heading, message, type, redirectUrl, isCloseable, isToastMessage } = useSelector((state) => state.alert);
    const [isFromRedirect, setIsFromRedirect] = useState(false);
    const [isAlertVisible, setIsAlertVisible] = useState(true);
    const waitTime = 6000;
    const alertRef = useRef(null);
    // Focus goes back here when the alert closes.
    const cameFromRef = useRef(/** @type {HTMLElement | null} */ (null));
    const pendingFocusRef = useRef(/** @type {HTMLElement[] | null} */ (null));
    // Toasts have no timer, so they always need a close button.
    const showCloseButton = isCloseable || isToastMessage;
    // Reads the latest navigate (and the trail it carries) without re-running the effect.
    const redirect = useEffectEvent((url) => navigate(url));

    // Handle navigation without blocking user interactions
    useEffect(() => {
        if (redirectUrl) {
            setIsFromRedirect(true);
            redirect(redirectUrl);
        }

        return () => {
            setIsFromRedirect(false);
        };
    }, [redirectUrl]);

    // A banner auto-dismisses, but waits while the pointer or keyboard focus is in it.
    // Toasts skip the timer (WCAG 2.2.1, Timing Adjustable).
    const timerRef = useRef(/** @type {ReturnType<typeof setTimeout> | undefined} */ (undefined));
    const isHoveredRef = useRef(false);
    const hasFocusRef = useRef(false);

    const stopTimer = useCallback(() => clearTimeout(timerRef.current), []);

    // Always a fresh wait, so the user gets the full time again after leaving the banner.
    const startTimer = useCallback(() => {
        clearTimeout(timerRef.current);
        timerRef.current = setTimeout(() => {
            dispatch(clearState());
            setIsAlertVisible(false);
        }, waitTime);
    }, [dispatch]);

    const isMountedRef = useRef(false);

    // A late blur while the alert is being removed must not start a timer that would clear the next alert.
    const resumeTimerIfIdle = () => {
        if (!isMountedRef.current || isToastMessage || isHoveredRef.current || hasFocusRef.current) return;
        startTimer();
    };

    useEffect(() => {
        isMountedRef.current = true;
        if (!isToastMessage) startTimer();
        return () => {
            isMountedRef.current = false;
            stopTimer();
        };
    }, [isToastMessage, startTimer, stopTimer]);

    const closeAlert = useCallback(() => {
        // Only hand focus back if it was in the alert; focus elsewhere (or already lost) isn't ours to move.
        if (alertRef.current?.contains(document.activeElement)) {
            const cameFrom = cameFromRef.current;
            if (cameFrom?.isConnected) {
                pendingFocusRef.current = [cameFrom];
            } else {
                // A banner sits above the page, so the next control is the page content.
                // No fallback for a toast: the next control after it is near the top of the page.
                pendingFocusRef.current = isToastMessage ? null : getFocusCandidatesAfterClose(alertRef.current);
            }
        }
        dispatch(setIsActive(false));
        setIsAlertVisible(false);
    }, [dispatch, isToastMessage]);

    useEffect(() => {
        if (!isToastMessage) return undefined;
        /** @param {KeyboardEvent} event */
        const handleKeyDown = (event) => {
            if (event.key !== "Escape" || event.defaultPrevented) return;
            if (document.querySelector('[role="dialog"]')) return;
            closeAlert();
        };
        document.addEventListener("keydown", handleKeyDown);
        return () => document.removeEventListener("keydown", handleKeyDown);
    }, [isToastMessage, closeAlert]);

    useEffect(
        () => () => {
            if (pendingFocusRef.current) restoreFocus(pendingFocusRef.current);
        },
        []
    );

    const typeClass =
        {
            success: "usa-alert--success",
            warning: "usa-alert--warning",
            error: "usa-alert--error",
            emergency: "usa-alert--emergency",
            info: "usa-alert--info"
        }[type] || "";

    const handleRole = () => {
        // ToastAnnouncer reads toasts out, so a toast is a named landmark instead of a live region.
        if (isToastMessage) return "region";
        if (type === "emergency" || type === "error" || type === "warning") {
            return "alert";
        }
        return "status";
    };

    return isAlertVisible ? (
        <>
            {isFromRedirect && (
                <div
                    style={{
                        position: "fixed",
                        top: 0,
                        left: 0,
                        width: "100%",
                        height: "100%",
                        backgroundColor: "rgba(255, 255, 255, 0.6)",
                        zIndex: 999
                    }}
                />
            )}
            {/* A toast stays below z-top, where USWDS modals sit, so an open dialog covers it */}
            <div
                className={`grid-container usa-alert ${typeClass} margin-top-0 position-fixed ${isToastMessage ? `${styles.toast} z-500` : "pin-x z-top"}`}
                role={handleRole()}
                aria-label={isToastMessage ? "Notifications" : undefined}
                ref={alertRef}
                data-cy="alert"
                data-testid="alert"
                onMouseEnter={() => {
                    isHoveredRef.current = true;
                    stopTimer();
                }}
                onMouseLeave={() => {
                    isHoveredRef.current = false;
                    resumeTimerIfIdle();
                }}
                onFocus={(event) => {
                    hasFocusRef.current = true;
                    stopTimer();
                    const cameFromOutside =
                        event.relatedTarget instanceof HTMLElement && !alertRef.current?.contains(event.relatedTarget);
                    if (cameFromOutside) cameFromRef.current = event.relatedTarget;
                }}
                onBlur={(event) => {
                    // Moving between controls inside the alert isn't leaving it.
                    if (alertRef.current?.contains(/** @type {Node | null} */ (event.relatedTarget))) return;
                    hasFocusRef.current = false;
                    resumeTimerIfIdle();
                }}
                style={{
                    ...(isToastMessage && {
                        bottom: "2rem",
                        left: "50%",
                        transform: "translateX(-50%)",
                        padding: "0%",
                        // Fit the window at 320px / 400% zoom (WCAG 1.4.10) so the text and close button stay visible.
                        width: "max-content",
                        maxWidth: "min(64rem, calc(100vw - 2rem))",
                        maxHeight: "calc(100vh - 4rem)",
                        overflowY: "auto"
                    })
                }}
            >
                <div
                    className="usa-alert__body"
                    style={{ flexDirection: "row", justifyContent: "space-between" }}
                >
                    <div>
                        {heading && <h1 className="usa-alert__heading">{heading}</h1>}
                        {/* message is trusted HTML: callers must escapeHtml any user-entered or backend text (see frontend/CLAUDE.md "Alert Messages Render as HTML") */}
                        <p
                            className="usa-alert__text"
                            style={{ whiteSpace: "pre-wrap" }}
                            dangerouslySetInnerHTML={{ __html: message }}
                        />
                        {children}
                    </div>
                    {showCloseButton && (
                        <button
                            type="button"
                            className="usa-button usa-button--unstyled height-2 width-2 margin-right-1 cursor-pointer"
                            aria-label="Close notification"
                            data-cy="close-alert"
                            onClick={closeAlert}
                        >
                            <FontAwesomeIcon
                                icon={faClose}
                                aria-hidden={true}
                            />
                        </button>
                    )}
                </div>
            </div>
        </>
    ) : null;
};

export default Alert;
