import datePicker from "@uswds/uswds/js/usa-date-picker";
import cx from "clsx";
import React, { useEffect, useRef } from "react";
import IsRequiredHelper from "../../Form/IsRequiredHelper";
import styles from "./DatePicker.module.scss";

/**
 * DatePicker component for selecting dates.
 * Utilizes the USWDS (U.S. Web Design System) date picker component.
 *
 * @component
 * @param {Object} props - The props for the DatePicker component.
 * @param {string} props.id - The id for the date picker input element.
 * @param {string} props.name - The name attribute for the date picker input element.
 * @param {string} props.label - The label for the date picker.
 * @param {string} [props.hint] - Optional hint text for the date picker.
 * @param {string} [props.className] - Additional class names for the date picker container.
 * @param {Function} props.onChange - Callback function that is called when the date is changed.
 * @param {Date|string} [props.minDate] - The minimum date that can be selected.
 * @param {Date|string} [props.maxDate] - The maximum date that can be selected.
 * @param {string} [props.value] - The current value of the date picker.
 * @param {boolean} [props.pending=false] - If true, indicates that the date picker is in a pending state.
 * @param {Array<string>} [props.messages=[]] - Error messages to display.
 * @param {boolean} [props.isRequired=false] - If true, indicates that the date picker is required.
 * @param {boolean} [props.isRequiredNoShow=false] - If true, indicates that the date picker is required but does not visually show it.
 * @param {boolean} [props.isDisabled]
 * @param {boolean} [props.keepInputWidth=false] - Keep the input at its standard width when the hint is
 *   wider than it: the hint runs past the input on one line instead of stretching the input and
 *   pushing what's beside it (e.g. a Save link) to the right. Narrow screens wrap the hint as usual.
 * @returns {React.ReactElement} The rendered DatePicker component.
 */
function DatePicker({
    id,
    name,
    label,
    hint,
    className,
    onChange,
    minDate,
    maxDate,
    value,
    pending = false,
    messages = [],
    isRequired = false,
    isRequiredNoShow = false,
    isDisabled = false,
    keepInputWidth = false
}) {
    const datePickerRef = useRef(null);
    const inputRef = useRef(null);
    const onChangeRef = useRef(onChange);
    const nameRef = useRef(name);

    useEffect(() => {
        onChangeRef.current = onChange;
        nameRef.current = name;
    }, [onChange, name]);

    useEffect(() => {
        const datePickerElement = datePickerRef.current;
        datePicker.on(datePickerElement);
        inputRef.current = datePicker.getDatePickerContext(datePickerElement).externalInputEl;

        const handleInputChange = (event) => {
            onChangeRef.current({
                target: {
                    name: nameRef.current,
                    value: event.target.value
                }
            });
        };

        inputRef.current.addEventListener("change", handleInputChange);

        return () => {
            if (inputRef.current) {
                inputRef.current.removeEventListener("change", handleInputChange);
            }
            datePicker.off(datePickerElement);
        };
    }, []);

    // Sync external value into the uncontrolled input without re-initializing USWDS
    useEffect(() => {
        if (inputRef.current && inputRef.current.value !== (value || "")) {
            inputRef.current.value = value || "";
        }
    }, [value]);

    // USWDS clones the React-rendered input once at mount to build the visible
    // external input, so subsequent className changes on the React node don't
    // reach it. Toggle the error class directly on the cloned input.
    useEffect(() => {
        if (inputRef.current) {
            inputRef.current.classList.toggle("usa-input--error", messages.length > 0);
        }
    }, [messages.length]);

    // Sync disabled state to the cloned input and calendar button when isDisabled prop changes
    // USWDS clones elements at mount, so we must imperatively sync the disabled attribute
    useEffect(() => {
        if (!inputRef.current || !datePickerRef.current) return;

        // Update the cloned input
        inputRef.current.disabled = isDisabled;

        // Update the calendar toggle button
        const toggleButton = datePickerRef.current.querySelector(".usa-date-picker__button");
        if (toggleButton) {
            toggleButton.disabled = isDisabled;
        }
    }, [isDisabled]);

    const datePickerAttributes = {
        ...(minDate && { "data-min-date": getDateString(minDate) }),
        ...(maxDate && { "data-max-date": getDateString(maxDate) })
    };

    return (
        <fieldset
            className={cx(
                "usa-fieldset",
                pending && "pending",
                messages.length ? "usa-form-group--error" : "",
                className
            )}
            disabled={isDisabled}
        >
            <label
                htmlFor={id}
                className={`usa-label ${messages.length ? "usa-label--error margin-top-3" : ""} `}
                id={`${id}-label`}
            >
                {label}
            </label>
            {messages.length > 0 ? (
                <span
                    className="usa-error-message"
                    role="alert"
                >
                    {messages[0]}
                </span>
            ) : (
                <IsRequiredHelper
                    isRequired={isRequired}
                    isRequiredNoShow={isRequiredNoShow}
                />
            )}
            {hint && messages.length === 0 && (
                <div
                    className={cx("usa-hint", keepInputWidth && styles.hintPastInput)}
                    id={`${id}-hint`}
                >
                    {hint}
                </div>
            )}
            <div
                ref={datePickerRef}
                // Set once per instance: USWDS adds its own classes to this node, so it mustn't change.
                className={cx("usa-date-picker", keepInputWidth && "display-inline-block")}
                {...datePickerAttributes}
            >
                <input
                    ref={inputRef}
                    // Static on purpose: USWDS adds usa-date-picker__internal-input to this node,
                    // and a className change would make React wipe it. The error class is
                    // toggled on the visible cloned input by the effect above.
                    className="usa-input"
                    id={id}
                    name={name}
                    aria-labelledby={`${id}-label`}
                    aria-describedby={hint ? `${id}-hint` : undefined}
                    disabled={isDisabled}
                    required={isRequired || isRequiredNoShow}
                    aria-required={isRequired || isRequiredNoShow}
                    // Removed value and onChange to handle as uncontrolled
                />
            </div>
        </fieldset>
    );
}

function getDateString(date) {
    return date instanceof Date ? date.toISOString().substring(0, 10) : date;
}

export default React.memo(DatePicker);
