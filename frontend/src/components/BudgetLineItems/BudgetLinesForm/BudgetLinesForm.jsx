import { faAdd, faWarning } from "@fortawesome/free-solid-svg-icons";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import React from "react";
import { useSelector } from "react-redux";
import classnames from "vest/classnames";
import CanComboBox from "../../CANs/CanComboBox";
import AllGrantNumberSelect from "../../GrantNumbers/AllGrantNumberSelect";
import AllServicesComponentSelect from "../../ServicesComponents/AllServicesComponentSelect";
import CurrencyInput from "../../UI/Form/CurrencyInput";
import TextArea from "../../UI/Form/TextArea/TextArea";
import DatePicker from "../../UI/USWDS/DatePicker";
import { formatCurrency } from "../../../helpers/currencyFormat.helpers";
import deObligationSuite from "./deObligationSuite";

/**
 * @component A form for creating or editing a budget line.
 * @param {Object} props - The component props
 * @param {number} props.agreementId - The agreement ID.
 * @param {Object | null} props.selectedCan - The currently selected CAN.
 * @param {Function} props.setSelectedCan - A function to set the selected CAN.
 * @param {number | null} props.servicesComponentNumber - The selected services component number.
 * @param {Function} props.setServicesComponentNumber - A function to set the selected services component number.
 * @param {number | null} [props.grantNumberNumber] - The selected grant number (grant agreements).
 * @param {Function} [props.setGrantNumberNumber] - A function to set the selected grant number.
 * @param {boolean} [props.isGrant] - Whether the agreement is a grant (renders the grant-number select instead of the services-component select).
 * @param {number | null} props.enteredAmount - The entered budget line amount.
 * @param {Function} props.setEnteredAmount - A function to set the entered budget line amount.
 * @param {string | null} props.enteredDescription - The entered budget line description.
 * @param {Function} props.setEnteredDescription - A function to set the entered budget line description.
 * @param {string | null} props.needByDate - The entered budget line need by date.
 * @param {Function} props.setNeedByDate - A function to set the entered budget line need by date.
 * @param {Function} props.handleEditBLI - A function to handle editing the budget line form.
 * @param {Function} props.handleAddBLI - A function to handle submitting the budget line form.
 * @param {Function} props.handleResetForm - A function to handle resetting the budget line form.
 * @param {React.RefObject<HTMLButtonElement | null>} [props.addButtonRef] - Ref to the "Add Budget Line" button.
 * @param {boolean} props.isEditing - Whether the form is in edit mode.
 * @param {boolean} props.isReviewMode - Whether the form is in review mode.
 * @param {import('vest').Suite<any, any>} props.budgetFormSuite - The budget form validation suite.
 * @param {import('vest').Suite<any, any>} props.datePickerSuite - The date picker validation suite.
 * @param {boolean} props.hasUnsavedChanges - if there any unsaved BLI changes
 * @param {boolean} props.isBudgetLineNotDraft - Whether the budget line is not in draft mode.
 * @param {"agreement" | "none"} props.workflow - The workflow type.
 * @param {string | null} [props.scStartDate] - The earliest SC start date (YYYY-MM-DD) from the agreement.
 * @param {string | null} [props.scEndDate] - The latest SC end date (YYYY-MM-DD) from the agreement.
 * @param {boolean} [props.allowPastObligateByDates] - ALLOW_PAST_OBLIGATE_BY_DATES from /version/; skips the future-date rule.
 * @param {boolean} [props.isDeObligating] - Editing an Obligated line: Services Component, Obligate By Date and CAN are locked, and the amount holds the amount to de-obligate (OPS-6488).
 * @param {number} [props.deObligationMaxAmount] - The line's amount before this modification's de-obligation: the most that can be de-obligated.
 * @returns {React.ReactElement} - The rendered component.
 */
export const BudgetLinesForm = ({
    selectedCan,
    setSelectedCan,
    servicesComponentNumber,
    setServicesComponentNumber,
    grantNumberNumber,
    setGrantNumberNumber = () => {},
    isGrant = false,
    enteredAmount,
    setEnteredAmount,
    enteredDescription,
    setEnteredDescription,
    needByDate,
    setNeedByDate,
    handleEditBLI = () => {},
    handleAddBLI = () => {},
    handleResetForm = () => {},
    addButtonRef,
    isEditing,
    isReviewMode,
    budgetFormSuite,
    datePickerSuite,
    hasUnsavedChanges,
    isBudgetLineNotDraft = false,
    workflow,
    scStartDate = null,
    scEndDate = null,
    allowPastObligateByDates = false,
    isDeObligating = false,
    deObligationMaxAmount = 0
}) => {
    const isSuperUser = useSelector((state) => state.auth?.activeUser?.is_superuser) ?? false;

    // Re-run the suite whenever the SC window changes so the PoP boundary check
    // reflects unsaved service components without waiting for a user interaction.
    const [, forceUpdate] = React.useReducer((n) => n + 1, 0);
    React.useEffect(() => {
        datePickerSuite.run(
            { needByDate, scStartDate, scEndDate, isDraft: !isBudgetLineNotDraft },
            isSuperUser,
            allowPastObligateByDates
        );
        forceUpdate();
    }, [
        scStartDate,
        scEndDate,
        needByDate,
        isSuperUser,
        isBudgetLineNotDraft,
        datePickerSuite,
        allowPastObligateByDates
    ]);

    let dateRes = datePickerSuite.get();

    let scCn = "success";
    let canCn = "success";
    let enteredAmountCn = "success";
    let needByDateCn = "success";

    // validate all budget line fields if in review mode and is editing
    if (isEditing && !isDeObligating) {
        if (isReviewMode || isBudgetLineNotDraft) {
            const validationResult = budgetFormSuite.run(
                {
                    servicesComponentNumber,
                    grantNumberNumber,
                    selectedCan,
                    enteredAmount,
                    needByDate
                },
                isSuperUser,
                isGrant,
                allowPastObligateByDates
            );

            const budgetCn = classnames(validationResult, {
                invalid: "usa-form-group--error",
                valid: "success",
                warning: "warning"
            });

            scCn = isGrant ? budgetCn("allGrantNumberSelect") : budgetCn("allServicesComponentSelect");
            canCn = budgetCn("selectedCan");
            enteredAmountCn = budgetCn("enteredAmount");
            needByDateCn = budgetCn("needByDate");
        }
        if (!isBudgetLineNotDraft) {
            datePickerSuite.run(
                {
                    needByDate,
                    scStartDate,
                    scEndDate,
                    isDraft: true
                },
                isSuperUser,
                allowPastObligateByDates
            );
        }
    }

    const validateBudgetForm = (name, value) => {
        budgetFormSuite.run(
            {
                servicesComponentNumber,
                grantNumberNumber,
                selectedCan,
                enteredAmount,
                needByDate,
                ...{ [name]: value }
            },
            isSuperUser,
            isGrant,
            allowPastObligateByDates
        );
    };

    const validateDatePicker = (name, value) => {
        datePickerSuite.run(
            {
                needByDate,
                scStartDate,
                scEndDate,
                isDraft: !isBudgetLineNotDraft,
                ...{ [name]: value }
            },
            isSuperUser,
            allowPastObligateByDates
        );
    };
    const deObligationRes = deObligationSuite.get();
    const isFormNotValid = isDeObligating
        ? enteredAmount == null || deObligationRes.hasErrors()
        : dateRes.hasErrors() || budgetFormSuite.hasErrors();

    return (
        <form
            className="grid-row grid-gap margin-y-3"
            id="budget-line-form"
        >
            <div className="grid-col-8">
                <div className="grid-row grid-gap flex-align-end">
                    <div className="grid-col-6">
                        <div
                            className={scCn || ""}
                            data-testid="services-component-form-group"
                        >
                            {isGrant ? (
                                <AllGrantNumberSelect
                                    messages={budgetFormSuite.getErrors("allGrantNumberSelect")}
                                    value={grantNumberNumber || ""}
                                    onChange={(name, value) => {
                                        if (isReviewMode) {
                                            validateBudgetForm("grantNumberNumber", +value);
                                        }

                                        setGrantNumberNumber(+value);
                                    }}
                                />
                            ) : (
                                <AllServicesComponentSelect
                                    messages={budgetFormSuite.getErrors("allServicesComponentSelect")}
                                    value={servicesComponentNumber || ""}
                                    isDisabled={isDeObligating}
                                    onChange={(name, value) => {
                                        if (isReviewMode) {
                                            validateBudgetForm("servicesComponentNumber", +value);
                                        }

                                        setServicesComponentNumber(+value);
                                    }}
                                />
                            )}
                        </div>
                    </div>
                    <div className="grid-col-6">
                        <DatePicker
                            id="need-by-date"
                            name="needByDate"
                            label="Obligate by Date"
                            hint="mm/dd/yyyy"
                            messages={
                                isDeObligating
                                    ? []
                                    : [
                                          ...(budgetFormSuite.getErrors("needByDate") || []),
                                          ...(dateRes.getErrors("needByDate") || [])
                                      ]
                            }
                            isDisabled={isDeObligating}
                            className={needByDateCn}
                            value={needByDate}
                            onChange={(e) => {
                                setNeedByDate(e.target.value);
                                if (isReviewMode) {
                                    validateBudgetForm("needByDate", e.target.value);
                                } else {
                                    validateDatePicker("needByDate", e.target.value);
                                }
                            }}
                        />
                    </div>
                </div>
                <div className="grid-row grid-gap flex-align-end margin-top-105">
                    <div className="grid-col-6">
                        <div className="usa-form-group">
                            <CanComboBox
                                name="selectedCan"
                                label="CAN"
                                messages={budgetFormSuite.getErrors("selectedCan")}
                                className={canCn}
                                selectedCan={selectedCan}
                                setSelectedCan={setSelectedCan}
                                isDisabled={isDeObligating}
                                onChange={(name, value) => {
                                    if (isReviewMode) {
                                        validateBudgetForm(name, value);
                                    }
                                }}
                            />
                        </div>
                    </div>
                    <div className="grid-col-6">
                        {isDeObligating ? (
                            <CurrencyInput
                                name="enteredAmount"
                                label="De-obligated Amount"
                                hint={`$0 up to ${formatCurrency(deObligationMaxAmount)}`}
                                messages={deObligationRes.getErrors("requestedAmount")}
                                value={enteredAmount ?? ""}
                                setEnteredAmount={setEnteredAmount}
                                onChange={(_name, value) => {
                                    deObligationSuite.run(
                                        { requestedAmount: value === "" ? null : Number(value) },
                                        deObligationMaxAmount
                                    );
                                }}
                                dataCy="de-obligation-amount-input"
                            />
                        ) : (
                            <CurrencyInput
                                name="enteredAmount"
                                label="Amount"
                                messages={budgetFormSuite.getErrors("enteredAmount")}
                                className={enteredAmountCn}
                                value={enteredAmount ?? ""}
                                setEnteredAmount={setEnteredAmount}
                                onChange={(name, value) => {
                                    if (isReviewMode) {
                                        validateBudgetForm(name, value);
                                    }
                                }}
                            />
                        )}
                    </div>
                </div>
                {hasUnsavedChanges && workflow != "agreement" && (
                    <div
                        data-cy="unsaved-changes"
                        className="margin-top-3 radius-md usa-alert--warning"
                        style={{ display: "inline-block", width: "fit-content", padding: "4px" }}
                    >
                        <FontAwesomeIcon icon={faWarning}></FontAwesomeIcon> Unsaved Changes
                    </div>
                )}
            </div>
            <div className="grid-col-4">
                <TextArea
                    name="enteredDescription"
                    label="Description (optional)"
                    value={enteredDescription || ""}
                    maxLength={150}
                    onChange={(name, value) => {
                        setEnteredDescription(value);
                    }}
                    textAreaStyle={{ height: "9.6rem" }}
                />

                {isEditing ? (
                    <div className="display-flex flex-justify-end">
                        <button
                            type="button"
                            className="usa-button usa-button--unstyled margin-top-2 margin-right-2"
                            onClick={(e) => {
                                e.preventDefault();
                                handleResetForm();
                            }}
                        >
                            Cancel
                        </button>
                        <button
                            type="button"
                            className="usa-button usa-button--outline margin-top-2 margin-right-0"
                            data-cy="update-budget-line"
                            disabled={isFormNotValid}
                            onClick={handleEditBLI}
                        >
                            Update Budget Line
                        </button>
                    </div>
                ) : (
                    <button
                        type="button"
                        id="add-budget-line"
                        ref={addButtonRef}
                        className="usa-button usa-button--outline margin-top-2 float-right margin-right-0"
                        disabled={isFormNotValid}
                        onClick={handleAddBLI}
                    >
                        <FontAwesomeIcon
                            icon={faAdd}
                            className="height-2 width-2"
                        />
                        Add Budget Line
                    </button>
                )}
            </div>
        </form>
    );
};

export default BudgetLinesForm;
