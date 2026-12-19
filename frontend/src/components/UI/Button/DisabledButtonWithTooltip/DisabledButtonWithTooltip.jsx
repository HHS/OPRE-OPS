import Tooltip from "../../USWDS/Tooltip";

/**
 * A button that is visually and functionally disabled while still showing a tooltip on
 * hover/focus. A plain `disabled` button swallows pointer and focus events, so the tooltip
 * never fires. This component wraps the button in a focusable `div` (role="button",
 * aria-disabled, tabIndex=0) that receives the events, while the inner button carries
 * `pointerEvents: none` so clicks do not reach it.
 *
 * This pattern is also used by FileUploadButton for its disabled+tooltip state.
 *
 * @component
 * @param {Object} props
 * @param {string} props.label - Tooltip label text shown on hover/focus.
 * @param {string} [props.tooltipPosition="top"] - Tooltip position passed to `<Tooltip>`.
 * @param {string} [props.tooltipMaxWidth] - Tooltip `maxWidth` passed to `<Tooltip>`, to wrap a long label (centered, like USWDS's auto-wrapped tooltips).
 * @param {string} [props.className="usa-button"] - CSS class for the inner `<button>`.
 * @param {string} [props.dataCy] - data-cy selector for the inner `<button>`.
 * @param {React.CSSProperties} [props.wrapperStyle] - Extra inline styles for the focusable wrapper div.
 * @param {string} [props.ariaLabel] - Accessible name for the wrapper and button, when the visible text alone
 *     doesn't tell several similar buttons apart (e.g. "Upload file: Certificate of Funding").
 * @param {string} [props.ariaCurrent] - `aria-current` value for the focusable wrapper, e.g. "page" when the
 *     button is a disabled navigation tab for the page the user is on.
 * @param {React.ReactNode} props.children - Button label content.
 * @returns {React.ReactElement}
 */
const DisabledButtonWithTooltip = ({
    label,
    tooltipPosition = "top",
    tooltipMaxWidth,
    className = "usa-button",
    dataCy,
    wrapperStyle,
    ariaLabel,
    ariaCurrent,
    children
}) => (
    <Tooltip
        label={label}
        position={tooltipPosition}
        maxWidth={tooltipMaxWidth}
        centerText={Boolean(tooltipMaxWidth)}
    >
        {/* Focusable wrapper so tooltip events fire despite the inner button being disabled */}
        <div
            tabIndex={0}
            role="button"
            aria-disabled="true"
            aria-label={ariaLabel}
            aria-current={ariaCurrent}
            style={{ ...wrapperStyle, display: "inline-block", cursor: "not-allowed" }}
        >
            <button
                type="button"
                className={className}
                data-cy={dataCy}
                aria-label={ariaLabel}
                disabled={true}
                style={{ pointerEvents: "none" }}
            >
                {children}
            </button>
        </div>
    </Tooltip>
);

export default DisabledButtonWithTooltip;
