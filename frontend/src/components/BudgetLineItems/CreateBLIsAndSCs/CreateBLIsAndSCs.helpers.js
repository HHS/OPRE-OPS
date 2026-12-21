import cryptoRandomString from "crypto-random-string";
import {
    cleanAgreementForApi,
    cleanBudgetLineItemForApi,
    cleanBudgetLineItemsForApi,
    formatTeamMember
} from "../../../helpers/agreement.helpers";
import { BLI_STATUS, budgetLinesTotal, getNetAmount } from "../../../helpers/budgetLines.helpers";
import { escapeHtml, formatDateForApi, renderField } from "../../../helpers/utils";

/**
 * Strip UI-only fields from a services component or grant number before sending it to the API.
 * @param entity - A services component or grant number, possibly carrying form-only fields.
 */
export const stripFormOnlyFields = (entity) => {
    // eslint-disable-next-line no-unused-vars
    const { display_title, has_changed, popStartDate, popEndDate, mode, ...clean } = entity;
    return clean;
};

/**
 * Split services components / grant numbers into not-yet-persisted (new), persisted (existing),
 * and persisted-but-edited (changed) groups, ahead of sending create/update requests for each.
 * @param items - Services components or grant numbers.
 */
export const partitionNewAndChanged = (items) => {
    const newItems = items.filter((item) => !("created_on" in item));
    const existingItems = items.filter((item) => "created_on" in item);
    const changedItems = existingItems.filter((item) => item.has_changed);
    return { newItems, existingItems, changedItems };
};

/**
 * Get the total fees for the cards
 * @param {import("../../../types/BudgetLineTypes").BudgetLine[]} budgetLines - The budget lines
 * @returns {number} - The total fees
 */
export const feesForCards = (budgetLines) =>
    budgetLines.reduce((totalFees, budgetLine) => totalFees + (budgetLine.fees || 0), 0);

/**
 * Get the sub total for the cards, net of any de-obligation staged but not saved yet (saved ones are
 * already off amount, OPS-6672)
 * @param {import("../../../types/BudgetLineTypes").BudgetLine[]} budgetLines - The budget lines
 * @returns {number} - The sub total
 */
export const subTotalForCards = (budgetLines) =>
    budgetLinesTotal(budgetLines.map((bli) => ({ ...bli, amount: getNetAmount(bli) })));

/**
 * Get the totals for the cards
 * @param {number} subTotal - The sub total
 * @param {import("../../../types/BudgetLineTypes").BudgetLine[]} budgetLines - The budget lines
 * @returns {number} - The total
 */
export const totalsForCards = (subTotal, budgetLines) => subTotal + feesForCards(budgetLines);

/**
 * Attach each BLI's current services-component PoP window (sc_period_start/sc_period_end) for the
 * "Obligate By must fall within PoP" validation. Prefers services_component_number over
 * services_component_id when resolving the SC — the same precedence groupByServicesComponent uses —
 * so the validated PoP window always matches the SC the BLI is grouped under. Grant BLIs have no SC,
 * so they get null and the PoP rule skips them.
 * @param {import("../../../types/BudgetLineTypes").BudgetLine[]} tempBudgetLines
 * @param {Array<import("../../../types/ServicesComponents").ServicesComponents>} servicesComponents
 * @returns {import("../../../types/BudgetLineTypes").BudgetLine[]}
 */
export const attachScPeriodToBudgetLines = (tempBudgetLines, servicesComponents) =>
    tempBudgetLines.map((bli) => {
        const sc =
            bli.services_component_number != null
                ? servicesComponents.find((sc) => sc.number === bli.services_component_number)
                : servicesComponents.find((sc) => sc.id === bli.services_component_id);
        return {
            ...bli,
            sc_period_start: sc?.period_start ?? null,
            sc_period_end: sc?.period_end ?? null
        };
    });

/**
 * The services component additions in this save that are tracked for the next contract
 * modification (OPS-3072/OPS-3268 UX feedback item 5): on an Awarded agreement, a new SC, or one
 * still pending recording, is tracked on its own -- no budget line is required. No Division
 * Director approval is involved -- it applies directly. The caller applies the awarded /
 * non-superuser gate.
 * @param {Object} args
 * @param {Array<import("../../../types/ServicesComponents").ServicesComponents>} args.servicesComponents
 * @returns {Array<import("../../../types/ServicesComponents").ServicesComponents>}
 */
export const getServicesComponentAdditionsTrackedForModification = ({ servicesComponents }) =>
    servicesComponents.filter((sc) => (!("created_on" in sc) || sc.awaiting_add_approval) && !sc.in_review);

/**
 * A saved budget line as it looks once a deleted Services Component's link is cleared, for the
 * "has this line changed?" check. Deleting an SC clears its link on every budget line locally
 * (editor reducer's DELETE_SERVICE_COMPONENT), including lines the user never otherwise touched.
 * That alone isn't an edit to send: the backend's SC -> BLI foreign key nulls the link
 * (ON DELETE SET NULL) as part of the SC delete itself, and sending it would run the line's
 * editability checks for no reason, failing the whole save, including the SC delete that was
 * the actual intent (OPS-3268). A genuine edit elsewhere on the same line still counts.
 * @param {Object | undefined} budgetLine - The saved budget line.
 * @param {number[]} deletedServicesComponentsIds
 * @returns {Object | undefined}
 */
export const clearDeletedServicesComponentLink = (budgetLine, deletedServicesComponentsIds) => {
    if (budgetLine?.services_component_id == null) return budgetLine;
    if (!deletedServicesComponentsIds.includes(budgetLine.services_component_id)) return budgetLine;
    return {
        ...budgetLine,
        services_component_id: null,
        services_component_number: undefined,
        serviceComponentGroupingLabel: undefined
    };
};

/**
 * Saved Services Components whose period of performance is being changed. On an Awarded agreement
 * each change is tracked as a Modified LOE edit for the next contract modification (OPS-3268).
 * Compared with the saved SCs, so a change that is put back doesn't count (the backend drops it).
 * @param {Object} args
 * @param {Array<import("../../../types/ServicesComponents").ServicesComponents>} args.servicesComponents - The SCs being edited.
 * @param {Array<import("../../../types/ServicesComponents").ServicesComponents>} [args.savedServicesComponents] - The SCs as saved.
 * @returns {Array<import("../../../types/ServicesComponents").ServicesComponents>}
 */
export const getServicesComponentsWithPeriodEdits = ({ servicesComponents, savedServicesComponents = [] }) =>
    servicesComponents.filter((sc) => {
        const saved = savedServicesComponents.find((savedSc) => savedSc.id === sc.id);
        return (
            saved !== undefined &&
            ((sc.period_start ?? null) !== (saved.period_start ?? null) ||
                (sc.period_end ?? null) !== (saved.period_end ?? null))
        );
    });

/**
 * Derive the effective SC window across all services components (saved and unsaved).
 * @param {Array<import("../../../types/ServicesComponents").ServicesComponents>} servicesComponents
 * @returns {{start: string|null, end: string|null}}
 */
export const getEffectiveScDateRange = (servicesComponents) => {
    const startDates = servicesComponents.map((sc) => sc.period_start).filter(Boolean);
    const endDates = servicesComponents.map((sc) => sc.period_end).filter(Boolean);
    return {
        start: startDates.length > 0 ? startDates.reduce((min, d) => (d < min ? d : min)) : null,
        end: endDates.length > 0 ? endDates.reduce((max, d) => (d > max ? d : max)) : null
    };
};

/**
 * Filter page-level suite errors down to "Budget line item" errors from associated BLIs, and
 * consolidate them into a single message. Excludes BLIs in the "unassociated" (SC/grant number 0)
 * bucket in review mode, since that bucket already renders its own "This is required information"
 * message above its accordion, and would otherwise duplicate it (OPS-6094).
 * @param {Object} args
 * @param {Object} args.pageErrors - The suite's getErrors() result.
 * @param {boolean} args.isGrant
 * @param {Array<Object>} args.groupedByGrantNumber
 * @param {Array<Object>} args.groupedByServicesComponent
 * @param {boolean} args.isReviewMode
 * @returns {{budgetLinePageErrors: Array, budgetLinePageErrorsExist: boolean}}
 */
export const computeBudgetLinePageErrors = ({
    pageErrors,
    isGrant,
    groupedByGrantNumber,
    groupedByServicesComponent,
    isReviewMode
}) => {
    const unassociatedGroup = isGrant
        ? groupedByGrantNumber.find((group) => group.grantNumberNumber === 0)
        : groupedByServicesComponent.find((group) => group.servicesComponentNumber === 0);
    const unassociatedBliIds = new Set(
        isReviewMode ? (unassociatedGroup?.budgetLines ?? []).map((bli) => String(bli.id)) : []
    );
    const bliIdFromErrorKey = (key) => key.match(/^Budget line item \((.+)\)$/)?.[1] ?? null;
    const budgetLineErrors = Object.entries(pageErrors).filter(
        (error) => error[0].includes("Budget line item") && !unassociatedBliIds.has(bliIdFromErrorKey(error[0]))
    );
    const budgetLinePageErrors = budgetLineErrors.length > 0 ? [["This is required information"]] : [];
    return { budgetLinePageErrors, budgetLinePageErrorsExist: budgetLinePageErrors.length > 0 };
};

/**
 * Whether deleting this budget line routes through an approval change request instead of an
 * immediate hard delete. Mirrors the backend delete contract: DRAFT (or a super user) is hard-
 * deleted (HTTP 200); a non-super delete of a PLANNED/IN_EXECUTION line creates a deletion change
 * request (HTTP 202) and the line is left intact until approved. We infer this from the line's
 * status + the user's role (the same way the edit-via-change-request messaging is inferred), since
 * the delete mutation response does not surface the HTTP status code.
 *
 * Only PLANNED and IN_EXECUTION are approval-routed. Other statuses can't reach the delete control
 * here (deletability mirrors editability — EDITABLE_STATUSES is DRAFT/PLANNED/IN_EXECUTION — so
 * OBLIGATED, in-review, and OBE lines are not deletable in the wizard), so this returns
 * false for them, matching the DRAFT/super immediate-delete branch. On an Awarded, tracked
 * agreement a delete always applies directly instead (OPS-3072/OPS-3268), so this also returns
 * false there.
 * @param {import("../../../types/BudgetLineTypes").BudgetLine} budgetLine - The budget line being deleted.
 * @param {boolean} isSuperUser - Whether the acting user is a super user.
 * @param {boolean} [tracksContractModifications] - Whether the agreement is Awarded and tracked (OPS-3072).
 * @returns {boolean} True if the deletion routes to an approval change request.
 */
export const isDeletionRoutedToApproval = (budgetLine, isSuperUser, tracksContractModifications = false) => {
    if (isSuperUser || tracksContractModifications) return false;
    return budgetLine?.status === BLI_STATUS.PLANNED || budgetLine?.status === BLI_STATUS.EXECUTING;
};

/**
 * @param {number} agreementId - The id of the agreement.
 * @returns {string} The path to the agreement's budget lines page.
 */
export const getBudgetLinesUrl = (agreementId) => `/agreements/${agreementId}/budget-lines`;

/**
 * Build the message(s) describing pending financial change requests for an alert, in bullet points.
 * @param {import("../../../types/BudgetLineTypes").BudgetLine[]} tempBudgetLines - The temporary budget lines
 * @param {import("../../../types/CANTypes").CAN[]} cans - The CANs, used to resolve CAN display names
 * @returns {string} - The message(s) to display in the Alert in bullet points
 */
export const buildBudgetChangeMessages = (tempBudgetLines, cans) => {
    const budgetChangeMessages = new Set();
    const fieldsToCheck = ["date_needed", "can_id", "amount"];

    tempBudgetLines.forEach((tempBudgetLine) => {
        const bliId = `• BL ${tempBudgetLine?.id || "Unknown"}`;
        const { financialSnapshot, tempChangeRequest } = tempBudgetLine;

        fieldsToCheck.forEach((field) => {
            if (tempChangeRequest && tempChangeRequest[field] !== undefined) {
                let oldValue, newValue;

                switch (field) {
                    case "amount":
                        oldValue = renderField("ContractBudgetLineItem", "amount", financialSnapshot.originalAmount);
                        newValue = renderField("ContractBudgetLineItem", "amount", tempChangeRequest.amount);
                        budgetChangeMessages.add(`${bliId} Amount: ${oldValue} to ${newValue}`);
                        break;
                    case "date_needed":
                        oldValue = renderField(
                            "ContractBudgetLineItem",
                            "date_needed",
                            financialSnapshot.originalDateNeeded
                        );
                        newValue = renderField("ContractBudgetLineItem", "date_needed", tempChangeRequest.date_needed);
                        budgetChangeMessages.add(`${bliId} Obligate By Date: ${oldValue} to ${newValue}`);
                        break;
                    case "can_id":
                        oldValue = escapeHtml(
                            cans?.find((can) => can.id === financialSnapshot.originalCanID)?.display_name || "Unknown"
                        );
                        newValue = escapeHtml(
                            cans?.find((can) => can.id === tempChangeRequest.can_id)?.display_name || "Unknown"
                        );
                        budgetChangeMessages.add(`${bliId} CAN: ${oldValue} to ${newValue}`);
                        break;
                }
            }
        });
    });

    return Array.from(budgetChangeMessages).join("\n");
};

/**
 * Build the `setAlert(...)` payload for a successful save.
 * @param {Object} args
 * @param {import("../../../types/BudgetLineTypes").BudgetLine[]} args.tempBudgetLines - The temporary budget lines
 * @param {Array<number>} args.deletedBudgetLines - Ids of deleted budget lines
 * @param {import("../../../types/BudgetLineTypes").BudgetLine[]} args.budgetLines - The original (pre-edit) budget lines, used to look up deleted lines' authoritative status
 * @param {boolean} args.canEditDirectly
 * @param {boolean} args.isSuperUser
 * @param {import("../../../types/CANTypes").CAN[]} args.cans - Used to resolve CAN display names
 * @param {import("../../../types/AgreementTypes").Agreement} args.selectedAgreement
 * @param {boolean} args.savedViaModal - Whether this save was triggered from the unsaved-changes blocker modal
 * @param {string|undefined} args.blockerLocationPathname - Where the blocker was navigating to, when `savedViaModal` is true
 * @param {boolean} args.isThereAnyBLIsFinancialSnapshotChanged
 * @param {boolean} [args.tracksContractModifications] - Whether the agreement is Awarded and tracked (OPS-3072): its edits apply directly, never "sent to approval".
 * @returns {import("../../../hooks/use-alert.hooks").AlertData} The `setAlert(...)` payload.
 */
export const buildSaveSuccessAlert = ({
    tempBudgetLines,
    deletedBudgetLines,
    budgetLines,
    canEditDirectly,
    isSuperUser,
    cans,
    selectedAgreement,
    savedViaModal,
    blockerLocationPathname,
    isThereAnyBLIsFinancialSnapshotChanged,
    tracksContractModifications = false
}) => {
    const budgetChangeMessages = buildBudgetChangeMessages(tempBudgetLines, cans);
    // Deletions of PLANNED/IN_EXECUTION lines route to an approval change request rather than
    // deleting immediately, so a save containing any of them was "sent to approval" too — even
    // when there were no financial-snapshot edits. Deleted lines are already out of
    // tempBudgetLines, so this signal is derived from deletedBudgetLines separately.
    // Financial edits write directly for super users AND budget team (canEditDirectly);
    // only other users route them to approval. Deletions are different: the backend hard-
    // deletes only for super users / DRAFT, so a budget-team delete of a PLANNED/IN_EXECUTION
    // line STILL routes to a change request — hence the deletion signal gates on super-user
    // only (via isDeletionRoutedToApproval), not canEditDirectly.
    // deletedBudgetLines holds bare ids. Look each up in the original budgetLines prop
    // to get the authoritative status isDeletionRoutedToApproval needs.
    const deletionsRoutedToApproval = deletedBudgetLines
        .map((id) => budgetLines.find((bl) => bl.id === id))
        .filter((bl) => isDeletionRoutedToApproval(bl, isSuperUser, tracksContractModifications));
    const deletionChangeMessages = deletionsRoutedToApproval
        .map((bl) => `• BL ${bl?.id || "Unknown"} Deletion`)
        .join("\n");
    // An Awarded, tracked agreement's edits apply directly and are simply recorded for the next
    // contract modification -- never "sent to approval" (OPS-3072/OPS-3268).
    const anyChangeSentToApproval =
        !tracksContractModifications &&
        ((isThereAnyBLIsFinancialSnapshotChanged && !canEditDirectly) || deletionsRoutedToApproval.length > 0);
    const pendingChanges = [budgetChangeMessages, deletionChangeMessages].filter(Boolean).join("\n");
    const redirectUrl = savedViaModal ? blockerLocationPathname : getBudgetLinesUrl(selectedAgreement?.id);

    if (anyChangeSentToApproval) {
        return {
            type: "success",
            heading: "Changes Sent to Approval",
            message:
                `Your changes have been successfully sent to your Division Director to review. Once approved, they will update on the agreement.\n\n` +
                `<strong>Pending Changes:</strong>\n` +
                ` ${pendingChanges}`,
            redirectUrl
        };
    }
    return {
        type: "success",
        heading: "Agreement Updated",
        message: `The agreement ${escapeHtml(selectedAgreement?.display_name)} has been successfully updated.`,
        redirectUrl
    };
};

/**
 * Shape the payload sent to POST /agreements when creating a new agreement, including its
 * not-yet-persisted services components / grant numbers / budget line items.
 * @param {Object} args
 * @param {import("../../../types/AgreementTypes").Agreement} args.agreement - The in-progress agreement.
 * @param {Array<import("../../../types/ServicesComponents").ServicesComponents>} args.servicesComponents
 * @param {Array<import("../../../types/GrantNumbers").GrantNumber>} args.grantNumbers
 * @param {import("../../../types/BudgetLineTypes").BudgetLine[]} args.tempBudgetLines
 * @param {boolean} args.isGrant - Whether the agreement is a grant (links BLIs by grant number instead of SC).
 * @returns {Object} The payload for the create-agreement API call.
 */
export const buildNewAgreementBudgetPayload = ({
    agreement,
    servicesComponents,
    grantNumbers,
    tempBudgetLines,
    isGrant
}) => {
    const newServicesComponents = partitionNewAndChanged(servicesComponents).newItems.map((sc) => ({
        ...stripFormOnlyFields(sc),
        ref: sc.display_title
    }));

    const newGrantNumbers = partitionNewAndChanged(grantNumbers).newItems.map((gn) => ({
        ...stripFormOnlyFields(gn),
        ref: gn.display_title
    }));

    const newBudgetLineItems = tempBudgetLines
        .filter((budgetLineItem) => !("created_on" in budgetLineItem))
        .map((bli) => {
            if (isGrant) {
                // Link the new grant BLI to a not-yet-persisted grant number by ref.
                const matchedGrantNumber = newGrantNumbers.find((gn) => gn.number === bli.grant_number_number);
                // eslint-disable-next-line no-unused-vars
                const { grant_number_number, ...bliWithoutGnNumber } = bli;
                return {
                    ...bliWithoutGnNumber,
                    grant_number_ref: matchedGrantNumber?.ref ?? null
                };
            }

            const matchedServiceComponent = newServicesComponents.find(
                (sc) => sc.number === bli.services_component_number
            );

            // Create new object without services_component_number
            // eslint-disable-next-line no-unused-vars
            const { services_component_number, ...bliWithoutScNumber } = bli;

            return {
                ...bliWithoutScNumber,
                services_component_ref: matchedServiceComponent?.ref ?? null
            };
        });

    const data = {
        ...agreement,
        team_members: (agreement.team_members ?? []).map((team_member) => formatTeamMember(team_member)),
        requesting_agency_id: agreement.requesting_agency?.id ?? null,
        servicing_agency_id: agreement.servicing_agency?.id ?? null
    };
    // Remove unnecessary fields from data to cut down on payload size and reduce potential errors
    const { cleanData } = cleanAgreementForApi(data);
    const cleanBudgetLines = cleanBudgetLineItemsForApi(newBudgetLineItems);

    return {
        ...cleanData,
        budget_line_items: cleanBudgetLines,
        services_components: newServicesComponents,
        grant_numbers: newGrantNumbers
    };
};

/**
 * Build the object-construction half of adding a new budget line item from the current form state.
 * @param {Object} args
 * @param {number|null} args.servicesComponentNumber
 * @param {number|null} args.grantNumberNumber
 * @param {string|null} args.enteredDescription
 * @param {import("../../../types/CANTypes").CAN|null} args.selectedCan
 * @param {import("../../../types/AgreementTypes").Agreement} args.selectedAgreement
 * @param {import("../../../types/AgreementTypes").ProcurementShop} args.selectedProcurementShop
 * @param {number|null} args.enteredAmount
 * @param {string|null} args.needByDate
 * @returns {import("../../../types/BudgetLineTypes").BudgetLine} The new budget line item.
 */
export const buildNewBudgetLineItem = ({
    servicesComponentNumber,
    grantNumberNumber,
    enteredDescription,
    selectedCan,
    selectedAgreement,
    selectedProcurementShop,
    enteredAmount,
    needByDate
}) => ({
    id: cryptoRandomString({ length: 10 }),
    services_component_number: servicesComponentNumber,
    grant_number_number: grantNumberNumber,
    line_description: enteredDescription || "",
    can_id: selectedCan?.id || null,
    can: selectedCan || null,
    canDisplayName: selectedCan?.display_name || null,
    agreement_id: selectedAgreement?.id || null,
    agreement: {
        procurement_shop: {
            ...selectedProcurementShop,
            current_fee: { fee: selectedProcurementShop?.fee_percentage ?? 0 }
        }
    },
    amount: enteredAmount || 0,
    status: BLI_STATUS.DRAFT,
    date_needed: formatDateForApi(needByDate),
    proc_shop_fee_percentage: selectedProcurementShop?.fee_percentage || null,
    fees: (enteredAmount ?? 0) * ((selectedProcurementShop?.fee_percentage ?? 0) / 100),
    _meta: { isEditable: true }
});

/**
 * Build the object-construction half of editing a budget line item from the current form state.
 * @param {Object} args
 * @param {import("../../../types/BudgetLineTypes").BudgetLine} args.currentBudgetLine - The BLI being edited (from tempBudgetLines).
 * @param {import("../../../types/BudgetLineTypes").BudgetLine|undefined} args.originalBudgetLine - The BLI's pre-edit values (from the original budgetLines prop).
 * @param {number|null} args.servicesComponentNumber
 * @param {number|null} args.grantNumberNumber
 * @param {Array<import("../../../types/GrantNumbers").GrantNumber>} args.grantNumbers
 * @param {string|null} args.enteredDescription
 * @param {import("../../../types/CANTypes").CAN|null} args.selectedCan
 * @param {import("../../../types/AgreementTypes").Agreement} args.selectedAgreement
 * @param {import("../../../types/AgreementTypes").ProcurementShop} args.selectedProcurementShop
 * @param {number|null} args.enteredAmount
 * @param {string|null} args.needByDate
 * @param {boolean} args.isGrant
 * @returns {import("../../../types/BudgetLineTypes").BudgetLine} The updated budget line item payload.
 */
export const buildEditedBudgetLinePayload = ({
    currentBudgetLine,
    originalBudgetLine,
    servicesComponentNumber,
    grantNumberNumber,
    grantNumbers,
    enteredDescription,
    selectedCan,
    selectedAgreement,
    selectedProcurementShop,
    enteredAmount,
    needByDate,
    isGrant
}) => {
    // Initialize financialSnapshot
    const financialSnapshot = {
        originalAmount: originalBudgetLine?.amount,
        originalDateNeeded: originalBudgetLine?.date_needed,
        originalCanID: originalBudgetLine?.can_id,
        enteredAmount: enteredAmount,
        needByDate: needByDate,
        selectedCanId: selectedCan?.id
    };

    // Initialize tempChangeRequest
    let tempChangeRequest = currentBudgetLine.tempChangeRequest || {};

    // Compare with the original values in financialSnapshot
    if (enteredAmount !== financialSnapshot.originalAmount) {
        tempChangeRequest.amount = enteredAmount;
    } else {
        delete tempChangeRequest.amount;
    }

    if (formatDateForApi(needByDate) !== financialSnapshot.originalDateNeeded) {
        tempChangeRequest.date_needed = formatDateForApi(needByDate);
    } else {
        delete tempChangeRequest.date_needed;
    }

    if (selectedCan?.id !== financialSnapshot.originalCanID) {
        tempChangeRequest.can_id = selectedCan?.id;
    } else {
        delete tempChangeRequest.can_id;
    }

    const financialSnapshotChanged = Object.keys(tempChangeRequest).length > 0;
    const BLIStatusIsPlannedOrExecuting =
        currentBudgetLine.status === BLI_STATUS.PLANNED || currentBudgetLine.status === BLI_STATUS.EXECUTING;

    // The SC dropdown only offers non-sub-component SCs, so an actual change here can only
    // ever land on a bare number. When the number is unchanged, preserve the original
    // grouping label as-is — it may carry a sub-component suffix (e.g. "2-A") that a bare
    // number would not match in buildEditBundleSlice's linkBliToSc, silently dropping the
    // BLI's SC link on save.
    const serviceComponentGroupingLabel =
        servicesComponentNumber === currentBudgetLine.services_component_number
            ? currentBudgetLine.serviceComponentGroupingLabel
            : (servicesComponentNumber ?? 0).toString();

    // Keep grant_number_id in sync with the dropdown selection. Spreading currentBudgetLine
    // alone would retain the BLI's original (stale) grant_number_id, and buildEditBundleSlice's
    // dirty-check compares grant_number_id directly (treating a reassignment as no change) before
    // its own linkBliToGrantNumber resolves the number to a ref/id. For an existing (persisted)
    // grant number we stamp its id now; for a not-yet-persisted in-session grant number there is
    // no id yet, so null it and let the save-time number/ref resolution link it.
    const selectedGrantNumber = grantNumbers?.find((gn) => gn.number === grantNumberNumber);
    const reassignedGrantNumberId =
        selectedGrantNumber && "created_on" in selectedGrantNumber ? selectedGrantNumber.id : null;

    const payload = {
        ...currentBudgetLine,
        // For grants, stamp the grant number key; do NOT re-stamp the SC fields (they would
        // rewrite the BLI as "SC 0" and break grouping). For contracts, keep the SC fields.
        ...(isGrant
            ? { grant_number_number: grantNumberNumber, grant_number_id: reassignedGrantNumberId }
            : {
                  services_component_number: servicesComponentNumber,
                  serviceComponentGroupingLabel
              }),
        line_description: enteredDescription || "",
        can_id: selectedCan?.id || null,
        can: selectedCan || null,
        canDisplayName: selectedCan?.display_name || null,
        agreement_id: selectedAgreement?.id || null,
        agreement: {
            ...currentBudgetLine.agreement,
            procurement_shop: {
                ...selectedProcurementShop,
                current_fee: { fee: selectedProcurementShop?.fee_percentage ?? 0 }
            }
        },
        amount: enteredAmount || 0,
        status: currentBudgetLine.status || BLI_STATUS.DRAFT,
        date_needed: formatDateForApi(needByDate),
        proc_shop_fee_percentage: selectedProcurementShop?.fee_percentage || null,
        financialSnapshot: {
            ...financialSnapshot,
            enteredAmount: enteredAmount,
            needByDate: formatDateForApi(needByDate),
            selectedCanId: selectedCan?.id
        },
        fees: ((enteredAmount ?? 0) * (selectedProcurementShop?.fee_percentage ?? 0)) / 100
    };

    if (financialSnapshotChanged && BLIStatusIsPlannedOrExecuting) {
        payload.financialSnapshotChanged = true;
        payload.tempChangeRequest = tempChangeRequest;
    } else {
        delete payload.financialSnapshotChanged;
        delete payload.tempChangeRequest;
    }

    return payload;
};

/**
 * Build the object-construction half of duplicating a budget line item.
 * @param {import("../../../types/BudgetLineTypes").BudgetLine} budgetLine - The budget line being duplicated.
 * @param {string} loggedInUserFullName - The full name of the logged-in user, stamped as created_by.
 * @param {boolean} isGrant - Whether the agreement is a grant; grant_number_id only exists on GrantBudgetLineItem.
 * @returns {import("../../../types/BudgetLineTypes").BudgetLine} The duplicated budget line item.
 */
export const buildDuplicatedBudgetLineItem = (budgetLine, loggedInUserFullName, isGrant) => {
    const {
        services_component_id,
        services_component_number,
        grant_number_id,
        grant_number_number,
        line_description,
        can_id,
        can,
        agreement_id,
        amount,
        date_needed,
        proc_shop_fee_percentage
    } = budgetLine;

    return {
        id: cryptoRandomString({ length: 10 }),
        services_component_id,
        services_component_number,
        // grant_number_id only exists on GrantBudgetLineItem; sending it for a
        // contract/other BLI includes an invalid kwarg in the create payload and
        // crashes the backend on save. Only carry it over for grant agreements. (issue #6163)
        ...(isGrant ? { grant_number_id, grant_number_number } : {}),
        line_description,
        can_id,
        can,
        canDisplayName: can?.display_name || null,
        agreement_id,
        agreement: budgetLine.agreement,
        amount,
        date_needed,
        proc_shop_fee_percentage,
        status: BLI_STATUS.DRAFT,
        created_by: loggedInUserFullName,
        // Mirror handleAddBLI: a duplicated draft BLI must be editable so its
        // edit/delete/duplicate icons stay enabled. Without this the row reads
        // _meta?.isEditable as undefined and renders the disabled icons. (issue #6020)
        _meta: { isEditable: true }
    };
};

/**
 * Prefix for the error message shown when the edit-bundle already committed before the
 * de-obligation bundle then failed (OPS-6552) -- otherwise the error reads like nothing was
 * saved, when some of it was. Kept agreement-type-agnostic (not "budget line / SC / grant
 * number") since services components and grant numbers don't exist on every agreement type.
 * Shared by both save pipelines' catch blocks so the wording can't drift between them.
 */
export const PARTIAL_SAVE_DE_OBLIGATION_FAILED_PREFIX =
    "Some of your agreement edits were saved. However, the de-obligation request could not be processed: ";

/**
 * Re-throw a de-obligation-bundle rejection tagged so the caller's catch block can disclose
 * that the edit-bundle above already committed (OPS-6552). RTK Query hands back its errors
 * frozen (Immer auto-freezes the state tree the rejection is read from before an awaiting
 * caller resumes) -- mutating `error` directly throws a TypeError in strict mode, silently
 * replacing the real error. Throws a fresh object instead. Shared by both save pipelines that
 * run the edit-bundle and de-obligation-bundle calls in sequence.
 * @param {*} error - The rejection from `submitDeObligationBundle(...).unwrap()`.
 * @returns {never}
 */
export const throwDeObligationErrorAfterEditBundleSaved = (error) => {
    throw { ...error, editBundleAlreadySaved: true };
};

/**
 * Build the payload for `PATCH /agreements/:id/edit-bundle` (services components, grant
 * numbers, and budget line items create/update/delete buckets) from the editor's current
 * state. Shared by `CreateBLIsAndSCs.jsx`'s `bundleSliceRef.getSlice` export (the review-flow
 * edit page) and `useCreateBLIsAndSCs.hooks.js`'s save pipeline (OPS-6552), so every caller of
 * the edit-bundle endpoint builds the exact same shape.
 *
 * De-obligation-changed budget lines are deliberately excluded from `budget_line_items.update`:
 * Obligated lines are never editable through the generic bundle, so they're always sent to the
 * separate, equally atomic de-obligation bundle endpoint instead (see `submitDeObligationBundle`
 * in opsAPI.js). Including one here -- even if cleaning makes it look unchanged -- would risk
 * double-applying a description edit that rode along with the de-obligation.
 * @param {Object} args
 * @param {Array<import("../../../types/ServicesComponents").ServicesComponents>} args.servicesComponents
 * @param {Array<import("../../../types/GrantNumbers").GrantNumber>} args.grantNumbers
 * @param {import("../../../types/BudgetLineTypes").BudgetLine[]} args.tempBudgetLines
 * @param {import("../../../types/BudgetLineTypes").BudgetLine[]} args.budgetLines - The original (pre-edit) budget lines, for the dirty check.
 * @param {number[]} args.deletedServicesComponentsIds
 * @param {number[]} args.deletedGrantNumbersIds
 * @param {Array<number|{id: number}>} args.deletedBudgetLines - Ids of deleted budget lines, or the deleted line objects themselves.
 * @param {boolean} args.isGrant
 * @param {Set<string|number>} [args.alreadyCreatedBudgetLineItemIds] - Client-side ids of budget
 *   lines whose create call already succeeded in an earlier call this session (OPS-6552 follow-up,
 *   S0): without this, a retry after a partial failure -- the edit-bundle commits, the separate
 *   de-obligation bundle then rejects, and the caller deliberately keeps the user in edit mode with
 *   local state untouched (AC2) -- would re-send the same "new" budget line and create a silent
 *   duplicate row, since `budget_line_item` has no unique constraint to catch it. Excluded entirely
 *   from `create` rather than moved to `update`: nothing further changed about it since the
 *   successful call, and its real server id isn't known locally until a reseed. Callers populate
 *   this from their own ref once the edit-bundle call that included it has actually succeeded.
 * @returns {Object} The edit-bundle payload.
 */
export const buildEditBundleSlice = ({
    servicesComponents,
    grantNumbers,
    tempBudgetLines,
    budgetLines,
    deletedServicesComponentsIds,
    deletedGrantNumbersIds,
    deletedBudgetLines,
    isGrant,
    alreadyCreatedBudgetLineItemIds = new Set()
}) => {
    // Capture each new SC's ref BEFORE stripping UI-only fields. The ref is used
    // by new BLIs to link to a not-yet-persisted SC via `services_component_ref`.
    const newScsRaw = servicesComponents.filter((sc) => !("created_on" in sc));
    const newScs = newScsRaw.map((sc) => ({
        ...stripFormOnlyFields(sc),
        ref: sc.display_title ?? String(sc.number ?? "")
    }));
    const changedScs = servicesComponents
        .filter((sc) => "created_on" in sc && sc.has_changed)
        .map((sc) => ({ id: sc.id, ...stripFormOnlyFields(sc) }));

    // Grant numbers, mirroring the SC create/update buckets. Defined before the BLI
    // link resolution so new grant BLIs can reference an in-bundle grant number's ref.
    const newGns = grantNumbers
        .filter((gn) => !("created_on" in gn))
        .map((gn) => ({
            ...stripFormOnlyFields(gn),
            ref: gn.display_title ?? String(gn.number ?? "")
        }));
    const changedGns = grantNumbers
        .filter((gn) => "created_on" in gn && gn.has_changed)
        .map((gn) => ({ id: gn.id, ...stripFormOnlyFields(gn) }));

    // For BLIs we need to resolve the SC link. New BLIs carry only
    // `services_component_number`; the link is either:
    //   - an existing persisted SC (use services_component_id directly), or
    //   - a new SC in the same bundle (use services_component_ref).
    const existingScByNumber = new Map(
        servicesComponents.filter((sc) => "created_on" in sc).map((sc) => [sc.number, sc])
    );
    const newScByNumber = new Map(newScs.map((sc) => [sc.number, sc]));

    const linkBliToSc = (bli) => {
        if (bli.services_component_number == null) return {};
        const existingSc = existingScByNumber.get(bli.services_component_number);
        if (existingSc) {
            return { services_component_id: existingSc.id };
        }
        const newSc = newScByNumber.get(bli.services_component_number);
        if (newSc) {
            return { services_component_ref: newSc.ref };
        }
        return {};
    };

    // Apply the SC link last so it wins over whatever services_component_id
    // was present on the cleaned payload — for an existing BLI reassigned to
    // a not-yet-persisted (in-bundle) SC, we must drop the stale id and emit
    // services_component_ref instead.
    const applyScLink = (cleaned, link) => {
        const out = { ...cleaned, ...link };
        if ("services_component_ref" in link) {
            delete out.services_component_id;
        }
        return out;
    };

    // Grant analog of the SC link resolution above. A grant BLI carries
    // grant_number_number in editor state; resolve it to either a persisted
    // grant number's id or a not-yet-persisted (in-bundle) grant number's ref.
    const existingGnByNumber = new Map(grantNumbers.filter((gn) => "created_on" in gn).map((gn) => [gn.number, gn]));
    const newGnByNumber = new Map(newGns.map((gn) => [gn.number, gn]));

    const linkBliToGrantNumber = (bli) => {
        if (bli.grant_number_number == null) return {};
        const existingGn = existingGnByNumber.get(bli.grant_number_number);
        if (existingGn) {
            return { grant_number_id: existingGn.id };
        }
        const newGn = newGnByNumber.get(bli.grant_number_number);
        if (newGn) {
            return { grant_number_ref: newGn.ref };
        }
        // The grant number was deleted mid-edit — disassociate the BLI by
        // explicitly nulling grant_number_id, mirroring the SC path.
        return { grant_number_id: null };
    };

    // Drop a stale grant_number_id when emitting a ref, mirroring applyScLink.
    // When disassociating (grant_number_id: null), spread the explicit null so
    // the cleaned payload doesn't keep a stale persisted id.
    const applyGnLink = (cleaned, link) => {
        const out = { ...cleaned, ...link };
        if ("grant_number_ref" in link) {
            delete out.grant_number_id;
        }
        return out;
    };

    // For grant agreements, link BLIs to grant numbers; otherwise to services components.
    const applyBliLink = (cleaned, bli) =>
        isGrant ? applyGnLink(cleaned, linkBliToGrantNumber(bli)) : applyScLink(cleaned, linkBliToSc(bli));

    // De-obligation-changed BLIs never appear in create — they're always existing,
    // persisted (Obligated) lines — but exclude them here too for symmetry with updatedBlis.
    // Also exclude any budget line already created by an earlier call this session (see
    // alreadyCreatedBudgetLineItemIds above) so a retry can't duplicate it.
    const newBlis = tempBudgetLines
        .filter(
            (bli) => !("created_on" in bli) && !bli.deObligationChanged && !alreadyCreatedBudgetLineItemIds.has(bli.id)
        )
        .map((bli) => {
            const { data: cleaned } = cleanBudgetLineItemForApi(bli);
            return applyBliLink(cleaned, bli);
        });

    // For the dirty check we compare cleaned-vs-cleaned so the UI-only
    // decorations (services_component_number, grant_number_number,
    // serviceComponentGroupingLabel, fees, _meta, etc.) don't make every existing
    // BLI look "changed". Apply the link to updates as well so an existing BLI moved
    // onto an in-bundle (newly-created) SC/grant number carries the appropriate ref.
    // Excludes de-obligation-changed lines entirely: Obligated lines are never editable
    // through the generic bundle, so they're always sent to the separate de-obligation
    // bundle endpoint instead (OPS-6552).
    const updatedBlis = tempBudgetLines
        .filter((bli) => "created_on" in bli && !bli.deObligationChanged)
        .map((bli) => {
            const baseline = budgetLines.find((b) => b.id === bli.id);
            const { id, data: cleaned } = cleanBudgetLineItemForApi(bli);
            // Resolve the SC/grant link BEFORE the dirty check. The edit form only
            // stamps services_component_number (a UI-only field clean() strips), not
            // services_component_id — so comparing the pre-link payload would treat a
            // newly-assigned SC as "unchanged" and silently drop it from the update.
            const linked = applyBliLink(cleaned, bli);
            if (baseline) {
                // A deleted SC's cleared link alone isn't an edit to send.
                const comparisonBaseline = clearDeletedServicesComponentLink(baseline, deletedServicesComponentsIds);
                const { data: cleanedBaseline } = cleanBudgetLineItemForApi(comparisonBaseline);
                if (JSON.stringify(linked) === JSON.stringify(cleanedBaseline)) {
                    return null;
                }
            }
            return { id, ...linked };
        })
        .filter(Boolean);

    return {
        services_components: {
            create: newScs,
            update: changedScs,
            delete: deletedServicesComponentsIds
        },
        grant_numbers: {
            create: newGns,
            update: changedGns,
            delete: deletedGrantNumbersIds
        },
        budget_line_items: {
            create: newBlis,
            update: updatedBlis,
            delete: (deletedBudgetLines ?? []).map((bl) => bl?.id ?? bl)
        }
    };
};
