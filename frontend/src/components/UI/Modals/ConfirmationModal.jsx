import PropTypes from "prop-types";
import { useCallback, useEffect, useRef } from "react";
import LogItem from "../LogItem";

/**
 * A modal component that can be used to display a message or prompt the user for confirmation.
 * @component
 * @param {Object} props - The component props.
 * @param {string} props.heading - The heading text to display in the modal.
 * @param {string | Array<any>} [props.description=""] - The description text to display in the modal.
 * @param {Function} [props.setShowModal=() => {}] - A function to set the visibility of the modal.
 * @param {string} props.actionButtonText - The text to display on the primary action button.
 * @param {string} [props.secondaryButtonText="Cancel"] - The text to display on the secondary action button.
 * @param {Function} [props.handleConfirm=() => {}] - A function to handle the primary action button click.
 * @param {string} [props.tertiaryButtonText] - When set, renders a third button (between the primary and secondary) for a 3-way choice.
 * @param {Function} [props.handleTertiary=() => {}] - A function to handle the tertiary button click.
 * @returns {JSX.Element} - The modal component JSX.
 */
export const ConfirmationModal = ({
    heading,
    description = "",
    setShowModal = () => {},
    actionButtonText,
    secondaryButtonText = "Cancel",
    handleConfirm = () => {},
    tertiaryButtonText,
    handleTertiary = () => {}
}) => {
    const modalRef = useRef(null);

    const getFocusableElements = useCallback(() => {
        if (!modalRef.current) return [];
        return Array.from(
            modalRef.current.querySelectorAll(
                'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'
            )
        );
    }, []);

    const handleKeyDown = useCallback(
        (event) => {
            const focusableElements = getFocusableElements();
            const firstElement = focusableElements[0];
            const lastElement = focusableElements[focusableElements.length - 1];

            if (event.key === "Tab") {
                if (event.shiftKey && document.activeElement === firstElement) {
                    event.preventDefault();
                    lastElement.focus();
                } else if (!event.shiftKey && document.activeElement === lastElement) {
                    event.preventDefault();
                    firstElement.focus();
                }
            }
            if (event.key === "Escape") {
                const activeEl = document.activeElement;
                const focusIsInsideModal = modalRef.current?.contains(activeEl);
                const focusIsOutsideDocument = !activeEl || activeEl === document.body;
                if (focusIsInsideModal || focusIsOutsideDocument) {
                    setShowModal(false);
                }
            }
        },
        [getFocusableElements, setShowModal]
    );

    useEffect(() => {
        const previouslyFocusedElement = document.activeElement;

        const focusableElements = getFocusableElements();
        if (focusableElements.length > 0) {
            focusableElements[0].focus();
        }

        document.addEventListener("keydown", handleKeyDown);

        return () => {
            document.removeEventListener("keydown", handleKeyDown);
            previouslyFocusedElement?.focus();
        };
    }, [getFocusableElements, handleKeyDown]);

    const hasStringDescription = Boolean(description) && typeof description === "string";

    return (
        <div
            className="usa-modal-wrapper is-visible"
            role="dialog"
            aria-modal="true"
            id="ops-modal"
            aria-labelledby="ops-modal-heading"
            aria-describedby={hasStringDescription ? "ops-modal-description" : undefined}
        >
            <div className="usa-modal-overlay">
                <div
                    className="usa-modal"
                    ref={modalRef}
                    style={{ maxWidth: "32rem" }}
                >
                    <div className="usa-modal__content">
                        <div className="usa-modal__main padding-top-0">
                            <h2
                                className="usa-modal__heading font-family-sans line-height-sans-2"
                                id="ops-modal-heading"
                                style={{ fontSize: "1.2188rem", whiteSpace: "pre-line" }}
                            >
                                {heading}
                            </h2>
                            {description && description instanceof Array && description.length > 0 && (
                                <ul>
                                    {description.map((item) => (
                                        <LogItem
                                            key={item.id}
                                            title={item.title}
                                            createdOn={item.created_on}
                                            message={item.message}
                                            variant="large"
                                            withSeparator={true}
                                        />
                                    ))}
                                </ul>
                            )}
                            {hasStringDescription && (
                                <div className="usa-prose">
                                    <p id="ops-modal-description">{description}</p>
                                </div>
                            )}
                            <div className="usa-modal__footer margin-top-4">
                                <ul
                                    className="usa-button-group margin-x-0"
                                    style={{ gap: "1.25rem" }}
                                >
                                    <li className="usa-button-group__item margin-0">
                                        <button
                                            type="button"
                                            className="usa-button"
                                            data-cy="confirm-action"
                                            onClick={() => {
                                                setShowModal(false);
                                                handleConfirm();
                                            }}
                                        >
                                            {actionButtonText}
                                        </button>
                                    </li>
                                    {tertiaryButtonText && (
                                        <li className="usa-button-group__item margin-0">
                                            <button
                                                type="button"
                                                className="usa-button usa-button--outline"
                                                data-cy="tertiary-action"
                                                onClick={() => {
                                                    setShowModal(false);
                                                    handleTertiary();
                                                }}
                                            >
                                                {tertiaryButtonText}
                                            </button>
                                        </li>
                                    )}
                                    <li className="usa-button-group__item margin-0">
                                        <button
                                            type="button"
                                            data-cy="cancel-action"
                                            className="usa-button usa-button--unstyled padding-105 text-center"
                                            onClick={() => setShowModal(false)}
                                        >
                                            {secondaryButtonText}
                                        </button>
                                    </li>
                                </ul>
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        </div>
    );
};

export default ConfirmationModal;

ConfirmationModal.propTypes = {
    heading: PropTypes.string.isRequired,
    description: PropTypes.oneOfType([PropTypes.string, PropTypes.array]),
    setShowModal: PropTypes.func.isRequired,
    actionButtonText: PropTypes.string.isRequired,
    secondaryButtonText: PropTypes.string,
    handleConfirm: PropTypes.func.isRequired,
    tertiaryButtonText: PropTypes.string,
    handleTertiary: PropTypes.func
};
