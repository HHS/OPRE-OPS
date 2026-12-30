import PropTypes from "prop-types";
import { faClock } from "@fortawesome/free-regular-svg-icons";
import { faEye } from "@fortawesome/free-solid-svg-icons";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { useNavigate } from "react-router-dom";
import { formatDateToMonthDayYear } from "../../../helpers/utils";
import { useGetAgreementName } from "../../../hooks/lookup.hooks";
import useGetUserFullNameFromId from "../../../hooks/user.hooks";
import Tag from "../../UI/Tag";

// Keyed by ContractModificationEdit.modification_type, in the fixed display order the design
// uses regardless of the edits' order in the request -- not request-level ModType, which
// collapses a mixed request down to a single classification for other purposes (e.g. history
// text). This card shows every distinct type actually present, grouped by agreement.
const EDIT_TYPE_LABEL = {
    MODIFIED_LOE: "Modified Level of Effort",
    AGREEMENT_POP: "Agreement PoP",
    ADMIN_CHANGE: "Admin Change",
    DE_OBLIGATION: "De-obligation"
};
const EDIT_TYPE_ORDER = Object.keys(EDIT_TYPE_LABEL);

/**
 * The modification type tags to render for a request: one per distinct
 * `edit.modification_type` present among its edits, in a fixed display order. A request with no
 * edits at all (pure execution of already-approved budget lines) falls back to "As-Is".
 *
 * @param {Object} request
 * @param {Array<{modification_type: string}>} [request.edits]
 * @returns {string[]}
 */
function getModificationTypeLabels(request) {
    const presentTypes = new Set((request.edits ?? []).map((edit) => edit.modification_type));
    const labels = EDIT_TYPE_ORDER.filter((type) => presentTypes.has(type)).map((type) => EDIT_TYPE_LABEL[type]);
    return labels.length > 0 ? labels : ["As-Is"];
}

/**
 * ContractModificationReviewCard — For Review card for a Contract Modification request pending
 * the current user's review (#6546), for any modification type including de-obligation
 * (OPS-6489). Mod changes are grouped into one card per agreement, showing every modification
 * type the in-review request carries as its own tag -- a request can mix Modified Level of
 * Effort, Agreement PoP, Admin Change, and De-obligation edits together. A "Review agreement" link takes the
 * Director to the dedicated Mod Approval page (`ApproveModApproval`,
 * `/agreements/:id/review-modification`), which carries the approve/decline interaction that
 * this card's own quick icons used to -- the review page ships, so per this card's own prior doc
 * comment, the icons are replaced by the link, not kept alongside it.
 *
 * @component
 * @param {Object} props
 * @param {Object} props.request - A serialized ContractModificationRequest, as returned by
 *   GET /contract-modification-requests/pending-review/ (needs at least `id`, `agreement_id`,
 *   `created_by`, `created_on`, `edits`, `budget_line_items`).
 */
function ContractModificationReviewCard({ request }) {
    const navigate = useNavigate();
    const agreementName = useGetAgreementName(request.agreement_id);
    const requestorName = useGetUserFullNameFromId(request.created_by);

    const handleViewClick = (e) => {
        e.preventDefault();
        navigate(`/agreements/${request.agreement_id}/review-modification`);
    };

    return (
        <div
            className="width-full padding-2 margin-top-4 bg-white hover:bg-base-lightest border-2px radius-lg border-base-light hover:border-base-lighter"
            data-cy="contract-modification-review-card"
            data-testid="contract-modification-review-card"
            style={{
                minHeight: "8.375rem",
                display: "grid",
                gridTemplateColumns: "repeat(6, 1fr)",
                gridTemplateRows: "auto auto auto",
                gap: "1rem"
            }}
        >
            {/* Row 1, Col 1: Heading -- wraps over two lines in its narrow column, per Figma */}
            <div
                className="grid-col-1"
                style={{ gridColumn: "1 / 2", gridRow: "1" }}
            >
                <h2 className="margin-0 font-sans-sm">Contract Modification</h2>
            </div>

            {/* Row 1, Cols 2-6: Agreement name */}
            <dl
                className="font-12px margin-0 display-flex flex-column"
                style={{ gridColumn: "2 / 7", gridRow: "1", gap: "0.5rem" }}
            >
                <dt className="text-base-dark">Agreement</dt>
                <dd className="margin-0 text-bold">{agreementName}</dd>
            </dl>

            {/* Row 2, Col 1: Requested by -- sits under the heading, not Modification Type */}
            <dl
                className="font-12px margin-0 display-flex flex-column"
                style={{ gridColumn: "1 / 2", gridRow: "2", gap: "0.5rem" }}
            >
                <dt className="text-base-dark">Requested by</dt>
                <dd className="margin-0">{requestorName || "Unknown"}</dd>
            </dl>

            {/* Row 2, Cols 2-6: Modification Type(s) -- sits under Agreement */}
            <dl
                className="font-12px margin-0 display-flex flex-column"
                style={{ gridColumn: "2 / 7", gridRow: "2", gap: "0.5rem" }}
            >
                <dt className="text-base-dark">Modification Type(s)</dt>
                <dd
                    className="margin-0 display-flex flex-wrap"
                    style={{ gap: "0.5rem" }}
                >
                    {getModificationTypeLabels(request).map((label) => (
                        <Tag
                            key={label}
                            tagStyle="primaryDarkTextLightBackground"
                            text={label}
                        />
                    ))}
                </dd>
            </dl>

            {/* Footer Row: Date and Review agreement link */}
            <footer
                className="font-12px display-flex flex-justify flex-align-center"
                style={{ gridColumn: "1 / 7", gridRow: "3" }}
            >
                <div className="text-base-dark display-flex flex-align-center">
                    <FontAwesomeIcon
                        icon={faClock}
                        className="height-2 width-2 margin-right-1"
                        aria-hidden="true"
                    />
                    {formatDateToMonthDayYear(request.created_on)}
                </div>
                <button
                    type="button"
                    onClick={handleViewClick}
                    className="usa-button--unstyled text-primary font-12px cursor-pointer"
                    data-cy="review-agreement-button"
                    aria-label={`Review agreement ${agreementName}`}
                >
                    Review agreement
                    <FontAwesomeIcon
                        icon={faEye}
                        size="3x"
                        className="height-2 width-2 margin-left-1"
                    />
                </button>
            </footer>
        </div>
    );
}

ContractModificationReviewCard.propTypes = {
    request: PropTypes.shape({
        id: PropTypes.number.isRequired,
        agreement_id: PropTypes.number.isRequired,
        created_by: PropTypes.number,
        created_on: PropTypes.string,
        edits: PropTypes.arrayOf(PropTypes.shape({ modification_type: PropTypes.string })),
        budget_line_items: PropTypes.array
    }).isRequired
};

export default ContractModificationReviewCard;
