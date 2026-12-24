import { useSelector } from "react-redux";

/**
 * Hidden live regions that are on the page before any toast appears, so screen readers reliably announce it.
 * Every toast is announced assertively: VoiceOver drops a polite message that arrives while it is still describing
 * the button just pressed. There are two regions, used in turn, so each toast is new content in its region.
 * VoiceOver can still skip a sentence it has already read, even from the other region, so a toast that can
 * repeat (e.g. adding several budget lines) should pass a `screenReaderMessage` that differs each time.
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
