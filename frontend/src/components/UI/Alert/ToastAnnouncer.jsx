import { useSelector } from "react-redux";

/**
 * Hidden live regions that are on the page before any toast appears, so screen readers reliably announce it.
 * Every toast is announced assertively: VoiceOver drops a polite message that arrives while it is still describing
 * the button just pressed. There are two regions, used in turn, because VoiceOver skips a message that repeats the
 * last one in the same region.
 * @component
 * @returns {JSX.Element}
 */
const ToastAnnouncer = () => {
    const { isActive, isToastMessage, heading, message, screenReaderMessage, id } = useSelector((state) => state.alert);
    let announcement = null;
    if (isActive && isToastMessage) {
        announcement = screenReaderMessage ? (
            <span>{screenReaderMessage}</span>
        ) : (
            <span>
                {heading && `${heading}. `}
                {/* Same trusted HTML as the visible toast (see Alert.jsx) */}
                <span dangerouslySetInnerHTML={{ __html: message }} />
            </span>
        );
    }

    return (
        <>
            {[0, 1].map((slot) => (
                <div
                    key={slot}
                    role="alert"
                    aria-live="assertive"
                    aria-atomic="true"
                    className="usa-sr-only"
                >
                    {id % 2 === slot && announcement}
                </div>
            ))}
        </>
    );
};

export default ToastAnnouncer;
