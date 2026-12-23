import { useId } from "react";
import { NO_DATA } from "../../../constants";
import { isFieldVisible } from "../../../helpers/agreement.helpers";
import { displayCurrency, displayText, displayVendorType } from "../../../helpers/awardModificationHistory.helpers";
import { formatDateNeeded } from "../../../helpers/utils";
import { AGREEMENT_NICKNAME_LABEL, AgreementFields } from "../../../pages/agreements/agreements.constants";
import { CHANGE_REQUEST_SLUG_TYPES } from "../../ChangeRequests/ChangeRequests.constants";
import Accordion from "../../UI/Accordion";
import Term from "../../UI/Term";

/**
 * Renders an accordion component that displays the details of an agreement.
 * @component
 * @param {Object} props - The component props.
 * @param {import("../../../types/AgreementTypes").Agreement} props.agreement - The agreement object to display.
 * @param {CHANGE_REQUEST_SLUG_TYPES} props.changeRequestType - The type of change request
 * @param {string} props.projectOfficerName - The name of the project officer.
 * @param {string} props.alternateProjectOfficerName - The name of the alternate project officer.
 * @param {Object} [props.agreementValidationResults] - The agreement validation response object.
 * @param {Object} [props.cn] - The classnames object.
 * @param {Function} props.convertCodeForDisplay - The function to convert codes for display.
 * @param {string} props.instructions - The instruction text of the agreement.
 * @param {import("../../../types/AgreementTypes").ProcurementShop|null} [props.newAwardingEntity] - The new awarding entity information.
 * @param {boolean} [props.isAgreementAwarded] - if the agreement is awarded
 * @param {Object|null} [props.awardRecord] - The agreement's original award record from the award history
 * (optional). When given, the award information (Contract #, Award Date, Award Total, Vendor, Vendor ID,
 * Vendor Type) is shown in the left column, as on Start Modification (#3269).
 * @param {number|null} [props.awardTotal] - The Award Total shown with the award information: the
 * agreement total from the page's Agreement Total card, not the award record's Award Amount (UX, #3269).
 * @param {Object|null} [props.modificationRecord] - The award history record of the contract mod a
 * modification approval page is for (optional, needs `awardRecord`). When given, the agreement details keep
 * only the agreement's own fields, and a "Review Award and Modifications Details" accordion below shows the
 * initial award's record (Award Information) and this mod's (Modification Information), as in the product
 * owner's "Option 2" design (OPS-6513). Each group shows its own record's values, so the mod's read TBD
 * until known.
 * @returns {React.ReactElement} - The rendered component.
 */
const AgreementMetaAccordion = ({
    agreement,
    changeRequestType,
    projectOfficerName,
    alternateProjectOfficerName,
    agreementValidationResults,
    cn,
    convertCodeForDisplay,
    instructions,
    newAwardingEntity,
    isAgreementAwarded = false,
    awardRecord = null,
    awardTotal = null,
    modificationRecord = null
}) => {
    // A contract mod's approval pages show the award and the mod in their own accordion (OPS-6513).
    const isModificationDetails = Boolean(awardRecord && modificationRecord);
    const awardHeadingId = useId();
    const modificationHeadingId = useId();
    const MORE_THAN_THREE_RESEARCH_METHODS =
        agreement?.research_methodologies && agreement?.research_methodologies.length > 3;
    const MORE_THAN_THREE_SPECIAL_TOPICS = agreement?.special_topics && agreement?.special_topics.length > 3;
    const MORE_THAN_THREE_DIVISION_DIRECTORS =
        agreement?.division_directors && agreement?.division_directors.length > 3;
    const MORE_THAN_THREE_TEAM_LEADERS = agreement?.team_leaders && agreement?.team_leaders.length > 3;
    /**
     * Renders a Term component.
     * @component
     * @param {string} name - The name of the input field.
     * @param {string} [label] - The label to display for the input field (optional)..
     * @param {string|number} [value] - The value of the input field (optional).
     * @param {string} [className=""] - The optional classnames for styles
     * @returns {React.ReactElement} - The rendered Term component.
     * @private
     */
    const renderTerm = (name, label, value = NO_DATA, className = "") => (
        <Term
            name={name}
            label={label}
            value={value}
            messages={agreementValidationResults ? agreementValidationResults.getErrors(name) : undefined}
            className={className || (cn ? cn(name) : undefined)}
            dataCy={`agreement-meta-${name}`}
        />
    );

    const agreementDetails = (
        <Accordion
            heading="Review Agreement Details"
            level={2}
        >
            <p>{instructions}</p>
            <div className="grid-row grid-gap">
                {/* NOTE: This is the left column*/}
                <div className="margin-0 font-12px grid-col">
                    <dl className="margin-0">
                        {renderTerm("project", "Project", agreement?.project?.title)}
                        {/* Must stay raw agreement.name / agreement.nick_name (never nickname-preferred) —
                            this is the labeled Name/Nickname side-by-side pair the issue explicitly
                            protects. Ref: issue #6144 F7. */}
                        {renderTerm("name", "Agreement", agreement?.name)}
                        {renderTerm("nickname", AGREEMENT_NICKNAME_LABEL, agreement?.nick_name ?? NO_DATA)}
                        {renderTerm("description", "Description", agreement?.description || NO_DATA)}
                    </dl>
                    {awardRecord && !isModificationDetails && (
                        <>
                            <dl className="margin-0">
                                {renderTerm(
                                    "contract-number",
                                    "Contract #",
                                    displayText(awardRecord.contract_number ?? agreement?.contract_number)
                                )}
                            </dl>
                            <div className="display-flex">
                                <dl className="grid-col-4 margin-0">
                                    {renderTerm(
                                        "award-date",
                                        "Award Date",
                                        formatDateNeeded(awardRecord.award_date ?? null)
                                    )}
                                </dl>
                                <dl className="grid-col-4 margin-0">
                                    {renderTerm("award-total", "Award Total", displayCurrency(awardTotal))}
                                </dl>
                            </div>
                            <div className="display-flex">
                                <dl className="grid-col-4 margin-0">
                                    {renderTerm(
                                        "vendor",
                                        "Vendor",
                                        displayText(awardRecord.vendor_name ?? agreement?.vendor)
                                    )}
                                </dl>
                                <dl className="grid-col-4 margin-0">
                                    {renderTerm(
                                        "vendor-id",
                                        "Vendor ID",
                                        displayText(awardRecord.vendor_unique_entity_id)
                                    )}
                                </dl>
                                <dl className="grid-col-4 margin-0">
                                    {renderTerm(
                                        "vendor-type",
                                        "Vendor Type",
                                        displayVendorType(awardRecord.vendor_type)
                                    )}
                                </dl>
                            </div>
                        </>
                    )}
                </div>
                {/* NOTE: This is the right column*/}
                <div className="margin-0 font-12px grid-col">
                    <dl className="margin-0">
                        {renderTerm(
                            "type",
                            "Agreement Type",
                            convertCodeForDisplay("agreementType", agreement?.agreement_type)
                        )}
                        {renderTerm(
                            "contract-type",
                            "Contract Type",
                            convertCodeForDisplay("contractType", agreement?.contract_type) ?? NO_DATA
                        )}
                        {isAgreementAwarded &&
                            !awardRecord &&
                            isFieldVisible(agreement?.agreement_type ?? "", AgreementFields.ContractNumber) &&
                            renderTerm("contract-number", "Contract #", agreement?.contract_number ?? NO_DATA)}
                        {renderTerm(
                            "service-requirement-type",
                            "Service Requirement Type",
                            convertCodeForDisplay("serviceRequirementType", agreement?.service_requirement_type)
                        )}
                        {renderTerm("psc", "Product Service Code", agreement?.product_service_code?.name)}
                    </dl>
                    <div className="display-flex margin-top-neg-1">
                        <dl className="grid-col-4">
                            {renderTerm("naics", "NAICS Code", agreement?.product_service_code?.naics)}
                        </dl>
                        <dl className="grid-col-4">
                            {renderTerm(
                                "program-support-code",
                                "Program Support Code",
                                agreement?.product_service_code?.support_code
                            )}
                        </dl>
                    </div>
                    {isFieldVisible(agreement?.agreement_type, AgreementFields.ProcurementShop) &&
                        (newAwardingEntity && changeRequestType === CHANGE_REQUEST_SLUG_TYPES.PROCUREMENT_SHOP ? (
                            <div className="padding-left-1 border-left-05 text-brand-portfolio-budget-graph-3">
                                <dl>
                                    {renderTerm(
                                        "procurement-shop",
                                        "Procurement Shop",
                                        newAwardingEntity?.abbr,
                                        "text-brand-portfolio-budget-graph-3"
                                    )}
                                </dl>
                            </div>
                        ) : (
                            <dl>
                                {renderTerm("procurement-shop", "Procurement Shop", agreement?.procurement_shop?.abbr)}
                            </dl>
                        ))}
                    <dl className="margin-0">
                        {renderTerm(
                            "reason",
                            "Reason for creating the agreement",
                            convertCodeForDisplay("agreementReason", agreement?.agreement_reason) ?? NO_DATA
                        )}
                        {/* With award information, the Vendor is shown in the left column instead. */}
                        {agreement?.vendor && !awardRecord && renderTerm("vendor", "Vendor", agreement?.vendor)}
                    </dl>
                    {agreement?.research_methodologies && agreement?.research_methodologies.length > 0 ? (
                        <dl className="margin-top-2">
                            <dt className="margin-0 text-base-dark grid-col-12">Research Methodologies</dt>
                            {agreement?.research_methodologies?.map((research_methodology) => (
                                <dd
                                    key={research_methodology.id}
                                    className={`text-semibold margin-0 margin-top-05 ${
                                        MORE_THAN_THREE_RESEARCH_METHODS ? "grid-col-6" : "grid-col-12"
                                    }`}
                                    data-cy={`agreement-meta-${research_methodology.name}`}
                                >
                                    {research_methodology.name}
                                </dd>
                            ))}
                        </dl>
                    ) : (
                        <dl className="text-semibold margin-0 grid-col-12">
                            {renderTerm("research-methodologies", "Research Methodology", NO_DATA)}
                        </dl>
                    )}
                    {agreement?.special_topics && agreement?.special_topics.length > 0 ? (
                        <dl className="margin-0">
                            <dt className="margin-0 text-base-dark margin-top-2 grid-col-12">
                                Special Topic/Populations
                            </dt>
                            {agreement?.special_topics?.map((special_topic) => (
                                <dd
                                    key={special_topic.id}
                                    className={`text-semibold margin-0 margin-top-05 ${
                                        MORE_THAN_THREE_SPECIAL_TOPICS ? "grid-col-6" : "grid-col-12"
                                    }`}
                                    data-cy={`agreement-meta-${special_topic.name}`}
                                >
                                    {special_topic.name}
                                </dd>
                            ))}
                        </dl>
                    ) : (
                        <dl className="text-semibold margin-0 margin-top-05 grid-col-12">
                            {renderTerm("special-topics", "Special Topic/Populations", NO_DATA)}
                        </dl>
                    )}
                    <div className="display-flex">
                        {agreement?.division_directors && agreement?.division_directors.length > 0 ? (
                            <dl
                                className="grid-col-4 margin-0 margin-top-2"
                                data-cy="agreement-meta-division-directors"
                            >
                                <dt className="margin-0 text-base-dark grid-col-12">Division Director(s)</dt>
                                {agreement.division_directors.map((director, index) => (
                                    <dd
                                        key={index}
                                        className={`text-semibold margin-0 margin-top-05 ${
                                            MORE_THAN_THREE_DIVISION_DIRECTORS ? "grid-col-6" : "grid-col-12"
                                        }`}
                                        data-cy={`agreement-meta-division-director-${index}`}
                                    >
                                        {director}
                                    </dd>
                                ))}
                            </dl>
                        ) : (
                            <dl className="grid-col-4 margin-0">
                                {renderTerm("division-directors", "Division Director(s)", NO_DATA)}
                            </dl>
                        )}
                        {agreement?.team_leaders && agreement?.team_leaders.length > 0 ? (
                            <dl
                                className="grid-col-4 margin-0 margin-top-2"
                                data-cy="agreement-meta-team-leaders"
                            >
                                <dt className="margin-0 text-base-dark grid-col-12">Team Leader(s)</dt>
                                {agreement.team_leaders.map((leader, index) => (
                                    <dd
                                        key={index}
                                        className={`text-semibold margin-0 margin-top-05 ${
                                            MORE_THAN_THREE_TEAM_LEADERS ? "grid-col-6" : "grid-col-12"
                                        }`}
                                        data-cy={`agreement-meta-team-leader-${index}`}
                                    >
                                        {leader}
                                    </dd>
                                ))}
                            </dl>
                        ) : (
                            <dl className="grid-col-4 margin-0">
                                {renderTerm("team-leaders", "Team Leader(s)", NO_DATA)}
                            </dl>
                        )}
                    </div>
                    <div className="display-flex">
                        <dl className="grid-col-4 margin-0">
                            {renderTerm(
                                "project-officer",
                                convertCodeForDisplay("projectOfficer", agreement?.agreement_type),
                                projectOfficerName
                            )}
                        </dl>
                        <dl className="grid-col-4 margin-0">
                            {renderTerm(
                                "alternate-project-officer",
                                `Alternate ${convertCodeForDisplay("projectOfficer", agreement?.agreement_type)}`,
                                alternateProjectOfficerName
                            )}
                        </dl>
                    </div>
                    <TeamMembers
                        teamMembers={agreement?.team_members ?? []}
                        renderTerm={renderTerm}
                    />
                </div>
            </div>
        </Accordion>
    );

    if (!isModificationDetails) {
        return agreementDetails;
    }

    /**
     * Renders a row of terms, each a sixth of the width from tablet up. Narrower screens show
     * two terms per line so labels and values don't overlap at 320 CSS px (WCAG 1.4.10).
     * @param {[string, string, string|number][]} terms - [name, label, value] for each term.
     * @returns {React.ReactElement}
     * @private
     */
    const renderRow = (terms) => (
        <div className="grid-row">
            {terms.map(([name, label, value]) => (
                <dl
                    key={name}
                    className="grid-col-6 tablet:grid-col-2 margin-0"
                >
                    {renderTerm(name, label, value)}
                </dl>
            ))}
        </div>
    );
    const contractNumber = awardRecord.contract_number ?? agreement?.contract_number;

    return (
        <>
            {agreementDetails}
            <Accordion
                heading="Review Award and Modifications Details"
                level={2}
            >
                <p>Please review the award and modifications details below.</p>
                <section
                    className="font-12px"
                    aria-labelledby={awardHeadingId}
                    data-cy="award-information"
                >
                    <h3
                        id={awardHeadingId}
                        className="font-12px text-bold margin-top-3 margin-bottom-0"
                    >
                        Award Information
                    </h3>
                    {renderRow([
                        ["award-contract-number", "Contract #", displayText(contractNumber)],
                        ["award-modification-number", "Modification #", displayText(awardRecord.modification_number)],
                        [
                            "award-purchase-order-number",
                            "Purchase Order #",
                            displayText(awardRecord.purchase_order_number)
                        ],
                        ["award-task-order-number", "Task Order #", displayText(awardRecord.task_order_number)]
                    ])}
                    {renderRow([
                        ["award-date", "Award Date", formatDateNeeded(awardRecord.award_date ?? null)],
                        ["award-total", "Award Total", displayCurrency(awardRecord.award_amount)],
                        ["award-requisition-number", "Requisition #", displayText(awardRecord.requisition_number)],
                        [
                            "award-requisition-approval-date",
                            "Requisition Approval Date",
                            formatDateNeeded(awardRecord.requisition_approval_date ?? null)
                        ]
                    ])}
                    {renderRow([
                        ["vendor", "Vendor", displayText(awardRecord.vendor_name ?? agreement?.vendor)],
                        ["vendor-id", "Vendor ID", displayText(awardRecord.vendor_unique_entity_id)],
                        ["vendor-type", "Vendor Type", displayVendorType(awardRecord.vendor_type)]
                    ])}
                </section>
                <section
                    className="font-12px"
                    aria-labelledby={modificationHeadingId}
                    data-cy="modification-information"
                >
                    <h3
                        id={modificationHeadingId}
                        className="font-12px text-bold margin-top-3 margin-bottom-0"
                    >
                        Modification Information
                    </h3>
                    {renderRow([
                        [
                            "modification-contract-number",
                            "Contract #",
                            displayText(modificationRecord.contract_number ?? contractNumber)
                        ],
                        ["modification-number", "Modification #", displayText(modificationRecord.modification_number)],
                        [
                            "modification-purchase-order-number",
                            "Purchase Order #",
                            displayText(modificationRecord.purchase_order_number)
                        ],
                        [
                            "modification-task-order-number",
                            "Task Order #",
                            displayText(modificationRecord.task_order_number)
                        ]
                    ])}
                    {renderRow([
                        [
                            "modification-date",
                            "Modification Date",
                            formatDateNeeded(modificationRecord.award_date ?? null)
                        ],
                        ["modification-total", "Modification Total", displayCurrency(modificationRecord.award_amount)],
                        [
                            "modification-requisition-number",
                            "Requisition #",
                            displayText(modificationRecord.requisition_number)
                        ],
                        [
                            "modification-requisition-approval-date",
                            "Requisition Approval Date",
                            formatDateNeeded(modificationRecord.requisition_approval_date ?? null)
                        ]
                    ])}
                </section>
            </Accordion>
        </>
    );
};

const TeamMembers = ({ teamMembers, renderTerm }) => {
    if (!teamMembers?.length) {
        return (
            <dl className="text-semibold margin-0 margin-top-05 grid-col-12">
                {renderTerm("team-members", "Team Members", "No team members")}
            </dl>
        );
    }

    const MORE_THAN_THREE_TEAM_MEMBERS = teamMembers && teamMembers.length > 3;

    if (MORE_THAN_THREE_TEAM_MEMBERS) {
        // Group team members into rows of 2 for multi-column layout
        const teamMemberRows = [];
        for (let i = 0; i < teamMembers.length; i += 2) {
            teamMemberRows.push(teamMembers.slice(i, i + 2));
        }

        return (
            <dl
                className="margin-0 margin-top-2"
                data-cy="agreement-meta-team-members"
            >
                <dt className="margin-0 text-base-dark grid-col-12">Team Members</dt>
                {teamMemberRows.map((row, rowIndex) => (
                    <dd
                        key={`team-row-${rowIndex}`}
                        className="margin-0"
                    >
                        <div className="display-flex margin-0 margin-top-05">
                            {row.map((member) => (
                                <div
                                    key={member.id}
                                    className="grid-col-4"
                                >
                                    <span className="text-semibold margin-0">
                                        {member.display_name ?? member.full_name}
                                    </span>
                                </div>
                            ))}
                        </div>
                    </dd>
                ))}
            </dl>
        );
    }

    // Single column layout for 3 or fewer team members
    return (
        <dl
            className="margin-0 margin-top-2"
            data-cy="agreement-meta-team-members"
        >
            <dt className="margin-0 text-base-dark grid-col-12">Team Members</dt>
            {teamMembers.map((member) => (
                <dd
                    key={member.id}
                    className="text-semibold margin-0 margin-top-05 grid-col-12"
                >
                    {member.display_name ?? member.full_name}
                </dd>
            ))}
        </dl>
    );
};

export default AgreementMetaAccordion;
