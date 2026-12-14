import { useSelector } from "react-redux";

/**
 * Hidden live regions that are on the page before any toast appears, so screen readers reliably announce it.
 * Success toasts are read politely and errors interrupt.
 * @component
 * @returns {JSX.Element}
 */
const ToastAnnouncer = () => {
    const { isActive, isToastMessage, type, heading, message, id } = useSelector((state) => state.alert);
    const isUrgent = type === "error" || type === "emergency";
    const announcement =
        isActive && isToastMessage ? (
            // A new key per alert makes a repeated message a new node, so it is read again.
            <span key={id}>
                {heading && `${heading}. `}
                {/* Same trusted HTML as the visible toast (see Alert.jsx) */}
                <span dangerouslySetInnerHTML={{ __html: message }} />
            </span>
        ) : null;

    return (
        <>
            <div
                role="status"
                aria-live="polite"
                aria-atomic="true"
                className="usa-sr-only"
            >
                {!isUrgent && announcement}
            </div>
            <div
                role="alert"
                aria-live="assertive"
                aria-atomic="true"
                className="usa-sr-only"
            >
                {isUrgent && announcement}
            </div>
        </>
    );
};

export default ToastAnnouncer;
