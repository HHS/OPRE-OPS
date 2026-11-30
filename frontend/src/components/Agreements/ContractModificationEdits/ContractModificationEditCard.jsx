import { faClock } from "@fortawesome/free-regular-svg-icons";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { renderChangeValues } from "../../../helpers/changeRequests.helpers";
import { formatCurrency } from "../../../helpers/currencyFormat.helpers";
import { convertCodeForDisplay, formatDateToMonthDayYear, renderField } from "../../../helpers/utils";
import { useGetNameForCanId } from "../../../hooks/lookup.hooks";
import TermTag from "../../ChangeRequests/TermTag";
import Tag from "../../UI/Tag";
import styles from "./ContractModificationEditCard.module.scss";

/**
 * @typedef {Object} ContractModificationEdit
 * @property {number} id
 * @property {string} [modification_type] - "MODIFIED_LOE" or "ADMIN_CHANGE". Omitted for a budget
 *   line selected to execute (Planned -> Executing): that's the approval action itself, not a
 *   tracked edit, so there's no modification type to show.
 * @property {number | null} budget_line_item_id
 * @property {number | null} [services_component_id] - Set for a Services Component addition
 * @property {number | string | null} [amount] - The budget line's total, shown for an execute card
 * @property {string} field - The edited field ("amount", "can_id", "date_needed", "delete", "services_component_create", a Services Component's "period_start" / "period_end", or "project_officer_id" for a COR change)
 * @property {*} old_value
 * @property {*} new_value
 * @property {string | null} [old_display_name] - The "From" user's name for a COR change
 * @property {string | null} [new_display_name] - The "To" user's name for a COR change
 * @property {number | null} [budget_line_original_obligated_amount] - A de-obligation edit's
 *   budget line's true lifetime original obligated amount (OPS-6489) -- unlike old_value, this
 *   stays correct across a second or later de-obligation of the same line.
 * @property {number | null} [budget_line_total_de_obligated_to_date] - A de-obligation edit's
 *   budget line's cumulative total de-obligated across every approved de-obligation to date.
 * @property {string | null} [services_component_display_name] - The SC's name for its period-of-performance edits
 * @property {{id: number, full_name: string, display_name?: string} | null} requested_by
 * @property {string | null} requested_on
 * @property {boolean} [in_review] - Part of the contract modification that is in review
 */

// Services Component add/delete (OPS-6440/OPS-3072) show the SC and what happened to it, with no
// From/To, per the design. "delete" is shared with a budget-line delete; which branch renders is
// decided by edit.services_component_id, not the field name.
const SERVICES_COMPONENT_CHANGE_LABELS = {
    services_component_create: "Add SC",
    delete: "Delete SC"
};

// A Services Component's period-of-performance edit (OPS-3268): one card per date, with the SC and
// From/To dates, per the design.
const SERVICES_COMPONENT_PERIOD_FIELDS = ["period_start", "period_end"];

// A de-obligation edit (OPS-6488/OPS-6489): new_value is the requested de-obligation delta, and
// old_value is the amount before THIS request -- the right basis for "what would remain", but
// only the line's true original the first time it's de-obligated. budget_line_original_obligated_
// amount/budget_line_total_de_obligated_to_date come from the budget line itself, so they stay
// correct across a second or later round too. The generic From/To pair isn't enough here -- the
// Director needs to see original, requested, what would remain, and the running total (AC2/AC10).
const DE_OBLIGATION_AMOUNT_FIELD = "requested_de_obligation_amount";

/**
 * One edit on an Awarded agreement that requires a contract modification.
 *
 * @component
 * @param {Object} props
 * @param {ContractModificationEdit} props.edit
 * @returns {React.ReactElement}
 */
const ContractModificationEditCard = ({ edit }) => {
    const changeTo = { [edit.field]: { old: edit.old_value, new: edit.new_value } };
    const oldCan = useGetNameForCanId(edit.field === "can_id" ? edit.old_value : undefined);
    const newCan = useGetNameForCanId(edit.field === "can_id" ? edit.new_value : undefined);
    const { oldValue, newValue } = renderChangeValues(edit.field, changeTo, oldCan, newCan);
    const servicesComponentChange =
        edit.services_component_id != null ? SERVICES_COMPONENT_CHANGE_LABELS[edit.field] : undefined;
    const isServicesComponentPeriodEdit =
        edit.services_component_id != null && SERVICES_COMPONENT_PERIOD_FIELDS.includes(edit.field);
    // The SC's display name, frozen on the row: the new SC for an addition, the deleted one otherwise.
    const servicesComponentName = edit.field === "services_component_create" ? edit.new_value : edit.old_value;
    // A COR change (OPS-3153) is agreement-level: no budget line, and From/To are user names.
    const isAgreementLevel = edit.field === "project_officer_id";
    const isDeObligation = edit.field === DE_OBLIGATION_AMOUNT_FIELD;
    // A budget line selected to execute (Planned -> Executing, Start Modification) isn't a
    // tracked edit -- it's the approval action itself -- so it carries no modification_type.
    const isExecuteSelection =
        edit.modification_type == null &&
        !isAgreementLevel &&
        !servicesComponentChange &&
        !isServicesComponentPeriodEdit;

    return (
        <div
            className={`padding-205 bg-base-lightest border-1px border-base-light radius-md ${styles.card} ${
                isExecuteSelection ? styles.executeCard : ""
            }`}
            data-cy="contract-modification-edit-card"
        >
            <div className="font-12px">
                <dl className="margin-0">
                    <dt className="text-base-dark">Requested by</dt>
                    <dd className="margin-0 text-bold">
                        {edit.requested_by?.display_name ?? edit.requested_by?.full_name}
                    </dd>
                </dl>
                <div className="text-base-dark display-flex flex-align-center margin-top-2">
                    <FontAwesomeIcon
                        icon={faClock}
                        className="height-2 width-2 margin-right-1"
                        aria-hidden={true}
                    />
                    {formatDateToMonthDayYear(edit.requested_on)}
                </div>
            </div>
            {!isExecuteSelection && (
                <TermTag
                    label="Modification Type"
                    value={convertCodeForDisplay("modificationEditType", edit.modification_type)}
                    className="margin-0"
                />
            )}
            {isAgreementLevel ? (
                <>
                    <TermTag
                        label="Change To"
                        value={convertCodeForDisplay("changeToTypes", edit.field)}
                        className="margin-0"
                    />
                    <TermTag
                        label="From"
                        value={edit.old_display_name ?? "TBD"}
                        className="margin-0"
                    />
                    <TermTag
                        label="To"
                        value={edit.new_display_name ?? "TBD"}
                        className="margin-0"
                    />
                </>
            ) : isServicesComponentPeriodEdit ? (
                <>
                    <TermTag
                        label="SC"
                        value={edit.services_component_display_name ?? "TBD"}
                        className="margin-0"
                    />
                    <TermTag
                        label="Change To"
                        value={convertCodeForDisplay("changeToTypes", edit.field)}
                        className="margin-0"
                    />
                    <TermTag
                        label="From"
                        value={edit.old_value ? formatDateToMonthDayYear(edit.old_value) : "TBD"}
                        className="margin-0"
                    />
                    <TermTag
                        label="To"
                        value={edit.new_value ? formatDateToMonthDayYear(edit.new_value) : "TBD"}
                        className="margin-0"
                    />
                </>
            ) : servicesComponentChange ? (
                <>
                    <TermTag
                        label="SC"
                        value={servicesComponentName}
                        className="margin-0"
                    />
                    <TermTag
                        label="Change To"
                        value={servicesComponentChange}
                        className="margin-0"
                    />
                </>
            ) : isExecuteSelection ? (
                <>
                    <div
                        className="display-flex"
                        style={{ gap: "1.5rem" }}
                    >
                        <TermTag
                            label="BL ID"
                            value={edit.budget_line_item_id}
                            className="margin-0"
                        />
                        {/* "Amount", not "Total": edit.amount is the budget line's gross amount, with no
                            fee data available here (see ExecuteBudgetLineModCard) -- labeling it "Total"
                            would misrepresent it as amount+fees. */}
                        <TermTag
                            label="Amount"
                            value={renderField("amount", "amount", edit.amount)}
                            className="margin-0"
                        />
                    </div>
                    <TermTag
                        label="Change To"
                        value={convertCodeForDisplay("changeToTypes", edit.field)}
                        className="margin-0"
                    />
                    <TermTag
                        label="From"
                        bliStatus={edit.old_value}
                        className="margin-0"
                    />
                    <TermTag
                        label="To"
                        bliStatus={edit.new_value}
                        className="margin-0"
                    />
                </>
            ) : isDeObligation ? (
                <>
                    {/* BL ID and Original Amount render together as one flex group, like
                        isExecuteSelection's BL ID/Total pair -- this branch has one more field
                        than the card's 6 content tracks (the 7th is reserved for In Review), and
                        fr-based tracks can't shrink a short BL ID without fighting the others. */}
                    <div
                        className="display-flex"
                        style={{ gap: "1.5rem" }}
                    >
                        <TermTag
                            label="BL ID"
                            value={edit.budget_line_item_id}
                            className="margin-0"
                        />
                        <TermTag
                            label="Original Amount"
                            value={formatCurrency(edit.budget_line_original_obligated_amount ?? edit.old_value)}
                            className="margin-0"
                        />
                    </div>
                    <TermTag
                        label="Requested De-obligation"
                        value={formatCurrency(edit.new_value)}
                        className="margin-0"
                    />
                    <TermTag
                        label="Remaining Amount"
                        value={formatCurrency(Number(edit.old_value) - Number(edit.new_value))}
                        className="margin-0"
                    />
                    <TermTag
                        label="Total De-obligated to Date"
                        value={formatCurrency(edit.budget_line_total_de_obligated_to_date ?? 0)}
                        className="margin-0"
                    />
                </>
            ) : (
                <>
                    <TermTag
                        label="BL ID"
                        value={edit.budget_line_item_id}
                        className="margin-0"
                    />
                    <TermTag
                        label="Change To"
                        value={convertCodeForDisplay("changeToTypes", edit.field)}
                        className="margin-0"
                    />
                    {edit.field === "status" ? (
                        <>
                            <TermTag
                                label="From"
                                bliStatus={edit.old_value}
                                className="margin-0"
                            />
                            <TermTag
                                label="To"
                                bliStatus={edit.new_value}
                                className="margin-0"
                            />
                        </>
                    ) : (
                        <>
                            <TermTag
                                label="From"
                                value={oldValue}
                                className="margin-0"
                            />
                            <TermTag
                                label="To"
                                value={newValue}
                                className="margin-0"
                            />
                        </>
                    )}
                </>
            )}
            {edit.in_review && (
                // Mirrors TermTag's own dt/dd structure (font-12px label, dd pushed down by
                // margin-top-105) so this tag lines up with the other columns' value row, not
                // their label row -- align-items: start on the grid otherwise aligns it with the
                // "Change To"/"From"/"To" labels above the [Status]/[Planned]/[Executing] tags.
                <dl
                    className="font-12px margin-0"
                    style={{ gridColumn: "-2 / -1", justifySelf: "end" }}
                >
                    <dt
                        className="text-base-dark"
                        aria-hidden="true"
                    >
                        &nbsp;
                    </dt>
                    <dd className="margin-left-0 margin-top-105">
                        <Tag
                            tagStyle="lightTextRedBackground"
                            // Inline nowrap: Tag's own inline whiteSpace would override a class.
                            style={{ whiteSpace: "nowrap" }}
                            text="In Review"
                            dataCy="contract-modification-edit-in-review"
                        />
                    </dd>
                </dl>
            )}
        </div>
    );
};

export default ContractModificationEditCard;
