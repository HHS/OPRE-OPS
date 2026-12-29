import React from "react";
import Accordion from "../../../UI/Accordion";
import { fromUpperCaseToTitleCase } from "../../../../helpers/utils";
import { PROCUREMENT_STEP_STATUS } from "../ProcurementTracker.constants";
import "./StepBuilderAccordion.css";

const STEP_STATUS_MAP = {
    [PROCUREMENT_STEP_STATUS.COMPLETED]: "completed",
    [PROCUREMENT_STEP_STATUS.ACTIVE]: "active"
};

const formatStepLabel = (stepType) => {
    if (typeof stepType !== "string") {
        return "";
    }

    const trimmedStepType = stepType.trim();
    if (!trimmedStepType) {
        return "";
    }

    return trimmedStepType.includes("_") || trimmedStepType === trimmedStepType.toUpperCase()
        ? fromUpperCaseToTitleCase(trimmedStepType)
        : trimmedStepType;
};

const getStepState = (step, activeStepNumber) => {
    const mappedState = STEP_STATUS_MAP[step?.status];
    if (mappedState) {
        return mappedState;
    }

    if (typeof activeStepNumber === "number" && typeof step?.step_number === "number") {
        if (step.step_number < activeStepNumber) {
            return "completed";
        }

        if (step.step_number === activeStepNumber) {
            return "active";
        }
    }

    return "not-started";
};

/**
 * @typedef {Object} ProcurementStep
 * @property {number | string} id
 * @property {number} step_number
 * @property {string} step_type
 * @property {string} [status]
 */

/**
 * @typedef {Object} StepBuilderAccordionProps
 * @property {ProcurementStep} step
 * @property {number} totalSteps
 * @property {string} [label] - The step's name; defaults to its title-cased step type. A contract
 *   mod's steps have their own names (OPS-6712), e.g. "Review & Submit to Vendor"
 * @property {number} [displayStepNumber] - The number shown in the heading, when it differs from the
 *   step's own number (an As-Is contract mod shows its steps 1, 5 and 6 as 1, 2 and 3 of 3)
 * @property {number} [activeStepNumber]
 * @property {import("react").ReactNode} [children]
 * @property {boolean} [isClosed=false]
 * @property {boolean} [isReadOnly=false]
 * @property {number} [level=3]
 */

/**
 * @param {StepBuilderAccordionProps} props
 * @param {React.Ref} ref - Forwarded ref to the accordion container
 * @returns {import("react").ReactElement}
 */
const StepBuilderAccordion = React.forwardRef(
    (
        {
            step,
            totalSteps,
            label,
            displayStepNumber,
            activeStepNumber,
            children,
            isClosed = false,
            isReadOnly = false,
            level = 3
        },
        ref
    ) => {
        const stepState = getStepState(step, activeStepNumber);
        const readOnlyClassName = isReadOnly ? "step-builder-accordion__heading--read-only" : "";

        const heading = (
            <div
                className={`step-builder-accordion__heading step-builder-accordion__heading--${stepState} ${readOnlyClassName}`}
                data-testid={`step-builder-heading-${step?.id}`}
            >
                <span className="step-builder-accordion__step-count">
                    <span className="step-builder-accordion__step-number">
                        {displayStepNumber ?? step?.step_number}
                    </span>{" "}
                    <span className="step-builder-accordion__step-total">of {totalSteps}</span>
                </span>{" "}
                <span className="step-builder-accordion__step-label">{label ?? formatStepLabel(step?.step_type)}</span>
            </div>
        );

        return (
            <Accordion
                ref={ref}
                heading={heading}
                dataCy={`step-builder-accordion-${step?.id}`}
                isClosed={isClosed}
                level={level}
            >
                {children}
            </Accordion>
        );
    }
);

StepBuilderAccordion.displayName = "StepBuilderAccordion";

export default StepBuilderAccordion;
