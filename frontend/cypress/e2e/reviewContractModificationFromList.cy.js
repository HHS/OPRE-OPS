/// <reference types="cypress" />

import { BACKEND_DOMAIN, terminalLog, testLogin } from "./utils";

// Seeded Awarded contracts with an Obligated budget line and no contract mod (OPS-6513 E2E
// fixtures). An agreement takes one Start Modification at a time and E2E can't finish a mod's
// award, so the approve test has its own contract (528), and the decline test runs before the
// de-obligation test on another (529). Each test adds its own current-FY Planned line to execute.
const CAN_ID = 504;
// Set by each nested describe's before(), read by the shared hooks and the tests.
let AGREEMENT_ID;
let SERVICES_COMPONENT_ID;
const API = `${BACKEND_DOMAIN}/api/v1`;

/** Request with the signed-in user's token, read when the command runs (not when it's queued). */
const apiRequest = (options) =>
    cy.window().then((win) =>
        cy.request({
            ...options,
            url: `${API}${options.url}`,
            headers: { Authorization: `Bearer ${win.localStorage.getItem("access_token")}`, Accept: "application/json" }
        })
    );

/** Decline any contract modification left in review, so the one-at-a-time rule doesn't block a rerun. */
const declineOpenContractModifications = () => {
    testLogin("division-director");
    apiRequest({ url: `/agreements/${AGREEMENT_ID}/contract-modifications/` }).then((response) => {
        response.body.data
            .filter((request) => request.status === "IN_REVIEW")
            .forEach((request) =>
                apiRequest({
                    method: "PATCH",
                    url: `/contract-modification-requests/${request.id}/`,
                    body: { action: "DECLINE", reviewer_notes: "E2E cleanup" }
                })
            );
    });
};

describe("Review a Contract Modification from the For Review list (#6546)", () => {
    let budgetLineId;
    // Set only by the de-obligation test below; cleaned up here too so a successful run doesn't
    // leave its $800 line (and its CAN allocation) behind for later test runs.
    let obligatedBliId;

    before(function () {
        // Behind ENABLE_MODIFIED_LOE_EDITS, which is off in CI's E2E stack today.
        testLogin("system-owner");
        apiRequest({ url: "/version/" }).then((response) => {
            if (!response.body.enable_modified_loe_edits) {
                this.skip();
            }
        });
    });

    beforeEach(() => {
        obligatedBliId = undefined;
        declineOpenContractModifications();
        testLogin("system-owner");
        apiRequest({
            method: "POST",
            url: "/budget-line-items/",
            body: {
                agreement_id: AGREEMENT_ID,
                services_component_id: SERVICES_COMPONENT_ID,
                can_id: CAN_ID,
                line_description: "E2E mod approval from list",
                amount: 1000,
                status: "PLANNED",
                date_needed: new Date().toISOString().slice(0, 10),
                proc_shop_fee_percentage: 0
            }
        }).then((response) => {
            expect(response.status).to.eq(201);
            budgetLineId = response.body.id;
        });
    });

    afterEach(() => {
        cy.injectAxe();
        cy.checkA11y(null, null, terminalLog);
        declineOpenContractModifications();
        testLogin("system-owner");
        apiRequest({ method: "DELETE", url: `/budget-line-items/${budgetLineId}` });
        if (obligatedBliId) {
            // Obligated lines can only be deleted by a superuser (Power User), regardless of
            // modification/review state -- system-owner's delete above would 400.
            testLogin("power-user");
            apiRequest({ method: "DELETE", url: `/budget-line-items/${obligatedBliId}` });
        }
    });

    describe("on a contract with no mod (528)", () => {
        before(() => {
            AGREEMENT_ID = 528;
            SERVICES_COMPONENT_ID = 73;
        });

        it("approves from the Mod Approval page via the list's Review Agreement link (OPS-6489)", () => {
            // Submit the modification via the API -- the UI submission flow is already covered by
            // startContractModification.cy.js; this spec is about the review side.
            testLogin("system-owner");
            apiRequest({
                method: "POST",
                url: `/agreements/${AGREEMENT_ID}/contract-modifications/`,
                body: { budget_line_item_ids: [budgetLineId], requestor_notes: "E2E mod approval from list" }
            })
                .its("status")
                .should("eq", 201);

            testLogin("division-director");
            cy.visit("/agreements?filter=change-requests").wait(1000);

            cy.get('[data-cy="contract-modification-review-card"]').should("exist").as("modCard");
            cy.get("@modCard").contains("Contract Modification");
            cy.get("@modCard").contains("As-Is");
            // The real review page exists now (#3331/OPS-6489): the list card links to it instead of
            // acting inline.
            cy.get("@modCard").find('[data-cy="review-agreement-button"]').click();

            cy.url().should("match", new RegExp(`/agreements/${AGREEMENT_ID}/review-modification$`));
            cy.contains("h1", "Modification Approval").should("be.visible");
            cy.get('[data-cy="approve-mod-approval-btn"]').click();
            cy.get(".usa-modal__content").should("exist");
            cy.get(".usa-modal__content").contains("This will start the procurement process for the modification.");
            cy.get("[data-cy='confirm-action']").click();

            cy.get(".usa-alert__body").contains(/agreement approved for contract modification/i);

            // The requester sees the existing outcome alert on the agreement, on the main tab --
            // not only on Award & Modifications (#6546 follow-up: the alert used to be tab-specific).
            testLogin("system-owner");
            cy.visit(`/agreements/${AGREEMENT_ID}`);
            cy.contains("Contract Modification Approved").should("be.visible");
        });
    });

    describe("on a contract with no mod (529): decline, then de-obligate", () => {
        before(() => {
            AGREEMENT_ID = 529;
            SERVICES_COMPONENT_ID = 74;
        });

        it("declines from the Mod Approval page via the list's Review Agreement link", () => {
            testLogin("system-owner");
            apiRequest({
                method: "POST",
                url: `/agreements/${AGREEMENT_ID}/contract-modifications/`,
                body: { budget_line_item_ids: [budgetLineId], requestor_notes: "E2E mod decline from list" }
            })
                .its("status")
                .should("eq", 201);

            testLogin("division-director");
            cy.visit("/agreements?filter=change-requests").wait(1000);

            cy.get('[data-cy="contract-modification-review-card"]').should("exist").as("modCard");
            cy.get("@modCard").find('[data-cy="review-agreement-button"]').click();

            cy.url().should("match", new RegExp(`/agreements/${AGREEMENT_ID}/review-modification$`));
            cy.get('[data-cy="decline-mod-approval-btn"]').click();
            cy.get(".usa-modal__content").should("exist");
            cy.get(".usa-modal__content").contains(
                "The agreement will remain as it was before the change was requested."
            );
            cy.get("[data-cy='confirm-action']").click();

            cy.get(".usa-alert__body").contains(/agreement declined for contract modification/i);

            testLogin("system-owner");
            cy.visit(`/agreements/${AGREEMENT_ID}`);
            cy.contains("Contract Modification Declined").should("be.visible");
        });

        it("de-obligates a line, which applies on save, and approves its modification from the Mod Approval page (OPS-6672)", () => {
            testLogin("system-owner");
            // An Obligated line needs a future Need By Date; the shared beforeEach's budgetLineId
            // uses today's (fine for the Planned-execute flow in the other two tests), so this test
            // creates its own -- cleaned up by afterEach via the describe-scope obligatedBliId.
            apiRequest({
                method: "POST",
                url: "/budget-line-items/",
                body: {
                    agreement_id: AGREEMENT_ID,
                    services_component_id: SERVICES_COMPONENT_ID,
                    can_id: CAN_ID,
                    line_description: "E2E de-obligation approval",
                    amount: 1000,
                    status: "OBLIGATED",
                    date_needed: "2044-01-01",
                    proc_shop_fee_percentage: 0
                }
            })
                .then((response) => {
                    expect(response.status).to.eq(201);
                    obligatedBliId = response.body.id;
                    return apiRequest({
                        method: "POST",
                        url: `/budget-line-items/${obligatedBliId}/de-obligation/`,
                        body: { requested_amount: "200" }
                    });
                })
                .its("status")
                .should("eq", 200);
            // Applied when saved, before any approval (OPS-6672).
            cy.then(() =>
                apiRequest({ url: `/budget-line-items/${obligatedBliId}` }).then((response) => {
                    expect(Number(response.body.amount)).to.eq(800);
                })
            );
            apiRequest({
                method: "POST",
                url: `/agreements/${AGREEMENT_ID}/contract-modifications/`,
                body: { requestor_notes: "E2E de-obligation approval from list" }
            })
                .its("status")
                .should("eq", 201);

            testLogin("division-director");
            cy.visit("/agreements?filter=change-requests").wait(1000);

            cy.get('[data-cy="contract-modification-review-card"]').should("exist").as("modCard");
            cy.get("@modCard").contains("De-obligation");
            cy.get("@modCard").find('[data-cy="review-agreement-button"]').click();

            cy.url().should("match", new RegExp(`/agreements/${AGREEMENT_ID}/review-modification$`));
            // Earlier tests' cleanup deletes leave their own pending "Deleted" cards on this contract.
            cy.contains('[data-cy="contract-modification-edit-card"]', "De-obligation").within(() => {
                cy.contains("Change To").should("be.visible");
                cy.contains("$1,000.00").should("be.visible");
                cy.contains("$800.00").should("be.visible");
            });
            cy.get('[data-cy="approve-mod-approval-btn"]').click();
            cy.get("[data-cy='confirm-action']").click();
            cy.get(".usa-alert__body").contains(/agreement approved for contract modification/i);

            testLogin("system-owner");
            // Approval doesn't apply it again. Wrapped so obligatedBliId is read when this runs, not
            // when the test body queues it.
            cy.then(() =>
                apiRequest({ url: `/budget-line-items/${obligatedBliId}` }).then((response) => {
                    expect(Number(response.body.amount)).to.eq(800);
                })
            );

            // A de-obligation approved this way shows on Award & Modifications like any other mod
            // awaiting its own Award step (OPS-6513), with the original/cumulative de-obligated
            // amounts AC27 requires stay viewable. Its Modification Date/Amount/Obligated to Date
            // are TBD until that Award step is approved -- a de-obligation never goes through one.
            // Find this run's own record by its edit on obligatedBliId (unique to this run).
            apiRequest({ url: `/agreements/${AGREEMENT_ID}/award-history/` }).then((response) => {
                const record = response.body.data.find((r) =>
                    r.edits.some((edit) => edit.budget_line_item_id === obligatedBliId)
                );
                expect(record, "this run's own de-obligation record").to.exist;
                expect(record.original_obligated_amount).to.eq("1000.00");
                expect(record.total_de_obligated_to_date).to.eq("200.00");
                cy.wrap(record.fiscal_year_label).as("modHeading");
            });

            cy.visit(`/agreements/${AGREEMENT_ID}/award-modifications`);
            const modAccordion = (heading) => cy.contains('[data-cy^="award-mod-accordion-"]', heading);
            cy.get("@modHeading").then((heading) => {
                // Only the first (newest) entry starts expanded, so click only if this one is collapsed.
                modAccordion(heading)
                    .find("button.usa-accordion__button")
                    .first()
                    .then(($btn) => {
                        if ($btn.attr("aria-expanded") === "false") cy.wrap($btn).click();
                    });
            });
            // Re-query fresh rather than reusing a DOM alias: expanding the accordion re-renders
            // its content, and the alias's cached element can be stale by the time this runs.
            cy.get("@modHeading").then((heading) => {
                modAccordion(heading).within(() => {
                    cy.contains("Modification Information").should("be.visible");
                    cy.contains("Modification Date").should("be.visible");
                    cy.contains("Modification Amount").should("be.visible");
                    cy.contains("Original Obligated Amount").should("be.visible");
                    cy.contains("$1,000.00").should("be.visible");
                    cy.contains("Total De-obligated to Date").should("be.visible");
                    cy.contains("$200.00").should("be.visible");
                    // TBD, not a stand-in value: this mod never goes through its own Award step.
                    cy.contains("Obligated to Date").should("be.visible");
                    cy.contains("TBD").should("be.visible");
                    cy.contains("Vendor Information").should("not.exist");
                });
            });
        });
    });
});
