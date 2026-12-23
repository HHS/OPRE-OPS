import React from "react";
import { faClose } from "@fortawesome/free-solid-svg-icons";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import ReactMarkdown from "react-markdown";
import MarkdownLink from "../Markdown/MarkdownLink";

const FOCUSABLE_SELECTOR =
    'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Where keyboard focus can go when the alert closes: its close button unmounts, so focus would
 * otherwise drop to <body> (WCAG 2.4.3). The focusable elements after the alert, in order, then
 * the page's main content.
 * @param {HTMLElement | null} alertElement
 * @returns {HTMLElement[]}
 */
const getFocusCandidatesAfterClose = (alertElement) => {
    const following = alertElement
        ? Array.from(document.querySelectorAll(FOCUSABLE_SELECTOR)).filter(
              (element) =>
                  !alertElement.contains(element) &&
                  Boolean(alertElement.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING)
          )
        : [];
    return [...following, document.getElementById("main-content")].filter((element) => element instanceof HTMLElement);
};

/**
 * True when focus has nowhere to be: the close button that had it is gone. A user who has already
 * moved on to another control keeps their place.
 * @returns {boolean}
 */
const isFocusLost = () => !document.activeElement || document.activeElement === document.body;

/**
 * Move focus only if it was lost, to the first candidate that actually takes it (a hidden or inert element matches the
 * selector but can't).
 * @param {HTMLElement[]} candidates
 */
const restoreFocus = (candidates) => {
    if (!isFocusLost()) return;
    for (const candidate of candidates) {
        // Keep the page where it is: only the focus moves.
        candidate.focus({ preventScroll: true });
        if (document.activeElement === candidate) return;
    }
};

/**
    @typedef {Object} SimpleAlertProps
    @property {React.ReactNode} [children] - The child elements to render inside the alert. - optional
    @property {string} [heading] - The heading text for the alert. - optional
    @property {string} message - The message text for the alert.
    @property {"success" | "warning" | "error" | "emergency" | "info"} type - The type of alert to display.
    @property {boolean} [isClosable] - Whether the alert is closable. - optional
    @property {boolean} [isAlertVisible] - Whether the alert is visible.
    @property {Function} [setIsAlertVisible] - The function to set the alert visibility.
    @property {number} [headingLevel=4] - Heading level (1-6), defaults to 4
*/

/**
 * Keeps the line breaks inside a paragraph (e.g. multi-line notes). Applied per paragraph, not to the
 * whole message, so the newline Markdown leaves between paragraphs doesn't add an extra blank line.
 * @param {Object} props
 * @param {React.ReactNode} props.children
 */
// eslint-disable-next-line no-unused-vars
const MarkdownParagraph = ({ node, ...props }) => (
    <p
        style={{ whiteSpace: "pre-wrap" }}
        {...props}
    />
);

/**
 * @component - A simple alert component.
 * @param {SimpleAlertProps} props - The props for the component.
 * @returns {React.ReactElement | null} - The rendered alert component.
 */
const SimpleAlert = ({
    children,
    heading,
    message,
    type,
    isClosable = false,
    isAlertVisible = true,
    setIsAlertVisible,
    headingLevel = 4
}) => {
    // Validate heading level (1-6)
    const parsedLevel = typeof headingLevel === "number" ? headingLevel : parseInt(headingLevel);
    const level = isNaN(parsedLevel) ? 4 : Math.max(1, Math.min(6, parsedLevel));
    const headingTag = `h${level}`;
    const alertRef = React.useRef(null);
    // Where focus goes once the alert has actually closed. Set on close, and used only if the alert
    // then hides or unmounts while focus is lost. A caller with no setter keeps the alert on screen,
    // so nothing is saved and focus stays on the close button.
    const pendingFocusRef = React.useRef(/** @type {HTMLElement[] | null} */ (null));
    React.useEffect(() => {
        if (!isAlertVisible && pendingFocusRef.current) {
            restoreFocus(pendingFocusRef.current);
            pendingFocusRef.current = null;
        }
    }, [isAlertVisible]);
    React.useEffect(
        () => () => {
            if (pendingFocusRef.current) restoreFocus(pendingFocusRef.current);
        },
        []
    );

    let classNames = "usa-alert margin-left-neg-4 margin-right-neg-4 margin-top-2 margin-bottom-2";

    switch (type) {
        case "info":
            classNames += " usa-alert--info";
            break;
        case "success":
            classNames += " usa-alert--success";
            break;
        case "warning":
            classNames += " usa-alert--warning";
            break;
        case "error":
            classNames += " usa-alert--error";
            break;
        case "emergency":
            classNames += " usa-alert--emergency";
            break;
        default:
    }

    const handleRole = () => {
        if (type === "emergency" || type === "error") {
            return "alert";
        }
        if (type === "success") {
            return "status";
        }
        return "";
    };

    return isAlertVisible ? (
        <div
            className={classNames}
            ref={alertRef}
            role={handleRole()}
            data-cy="alert"
            data-testid="alert"
        >
            <div
                className="usa-alert__body"
                style={{ flexDirection: "row", justifyContent: "space-between" }}
            >
                <div>
                    {heading && React.createElement(headingTag, { className: "usa-alert__heading" }, heading)}
                    <div className="usa-alert__text">
                        <ReactMarkdown
                            components={{
                                a: MarkdownLink,
                                p: MarkdownParagraph
                            }}
                        >
                            {message}
                        </ReactMarkdown>
                    </div>
                    {children}
                </div>
                {isClosable && (
                    <button
                        type="button"
                        className="usa-button usa-button--unstyled height-2 width-2 margin-right-1 cursor-pointer usa-tooltip"
                        aria-label="close"
                        data-position="top"
                        data-cy="close-alert"
                        onClick={() => {
                            if (!setIsAlertVisible) return;
                            pendingFocusRef.current = getFocusCandidatesAfterClose(alertRef.current);
                            setIsAlertVisible(false);
                        }}
                    >
                        <FontAwesomeIcon
                            icon={faClose}
                            aria-hidden={true}
                        />
                    </button>
                )}
            </div>
        </div>
    ) : null;
};

export default SimpleAlert;
