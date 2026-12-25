/// <reference types="cypress" />

import { BACKEND_DOMAIN, testLogin } from "./utils";

// OPS-6513: when the Division Director approves a contract modification, the agreement's contract
// mod gets a Procurement Tracker, and the Procurement Tracker tab opens on the most recent one. A
// mod's tracker has its own 5 steps (OPS-6712): Modification Planning, Review & Submit to Vendor,
// Clarification & Review, Pre-Execution and Execution. A Modified LOE mod goes through all 5; any
// other mod (As-Is, Admin, De-obligation) only through Modification Planning, Pre-Execution and
// Execution, so the tab shows just those three. An agreement has one
// contract mod in procurement at a time: Start Modification stays off until its award is approved,
// and an edit saved meanwhile joins the mod (retyping it) until its Pre-Award approval is requested.
//
// Uses the seeded Awarded contract 523 (OPS-3072 manual-testing fixture), whose As-Is mod is in
// procurement on a fresh seed. Approving new mods is covered on their own fixtures by
// startContractModification.cy.js and reviewContractModificationFromList.cy.js.
const AGREEMENT_ID = 523;
const API = `${BACKEND_DOMAIN}/api/v1`;
// Seeded users to change a COR to; the test uses one that isn't the COR or Alternate COR.
const CANDIDATE_COR_IDS = [512, 513, 514];

/** Request with the signed-in user's token, read when the command runs (not when it's queued). */
const apiRequest = (options) =>
    cy.window().then((win) =>
        cy.request({
            ...options,
            url: `${API}${options.url}`,
            headers: { Authorization: `Bearer ${win.localStorage.getItem("access_token")}`, Accept: "application/json" }
        })
    );

/** 523's newest tracker from the API (trackers are listed newest first), aliased as @newestTracker. */
const getNewestTracker = () => {
    testLogin("system-owner");
    apiRequest({ url: `/procurement-trackers/?agreement_id=${AGREEMENT_ID}&limit=50` }).then((response) =>
        cy.wrap(response.body.data[0]).as("newestTracker")
    );
};

const visitTracker = () => {
    testLogin("system-owner");
    cy.visit(`/agreements/${AGREEMENT_ID}/procurement-tracker`);
    cy.contains("h2", "Procurement Tracker").should("be.visible");
};

const expectSteps = (names) => {
    cy.get('[data-cy="step-indicator"] .usa-step-indicator__segment-label').should(($labels) => {
        expect([...$labels].map((label) => label.textContent.trim())).to.deep.eq(names);
    });
    cy.get('[data-cy^="step-builder-accordion-"]').should("have.length", names.length);
    cy.get(".step-builder-accordion__step-number").should(($numbers) => {
        expect([...$numbers].map((number) => number.textContent.trim())).to.deep.eq(
            names.map((_, index) => String(index + 1))
        );
    });
    cy.get(".step-builder-accordion__step-total").each(($total) => {
        expect($total.text().trim()).to.eq(`of ${names.length}`);
    });
};

const SHORT_MOD_STEPS = ["Modification Planning", "Pre-Execution", "Execution"];

const MOD_STEP_LABELS = {
    ACQUISITION_PLANNING: "Modification Planning",
    PRE_SOLICITATION: "Review & Submit to Vendor",
    SOLICITATION: "Clarification & Review",
    PRE_AWARD: "Pre-Execution",
    AWARD: "Execution"
};

describe("Procurement Tracker tab on an agreement with a contract mod (OPS-6513)", () => {
    // Needs no feature flag. On a fresh seed, 523's newest tracker is its seeded As-Is mod's (steps
    // 2-4 skipped), so this checks the three-step view; after other runs it checks whichever is newest.
    it("opens on the newest tracker and shows only the steps it doesn't skip", () => {
        getNewestTracker();
        cy.get("@newestTracker").then((tracker) => {
            expect(tracker.award_type, "523's newest tracker is a contract mod's").to.eq("MODIFICATION");
            const required = [...tracker.steps]
                .sort((a, b) => a.step_number - b.step_number)
                .filter((step) => step.status !== "SKIPPED")
                .map((step) => MOD_STEP_LABELS[step.step_type]);
            visitTracker();
            expectSteps(required);
        });
    });

    // CONTRACT #533's seeded Modified LOE mod (OPS-6712), used only for manual testing and here.
    it("shows a Modified LOE mod's 5 steps in order, numbered 1-5 of 5", () => {
        testLogin("system-owner");
        cy.visit("/agreements/533/procurement-tracker");
        cy.contains("h2", "Procurement Tracker").should("be.visible");
        expectSteps(Object.values(MOD_STEP_LABELS));
        cy.contains('[data-cy^="step-builder-accordion-"]', "Evaluation").should("not.exist");
    });
});

describe("Procurement Tracker for a contract mod (OPS-6513)", () => {
    before(function () {
        // Starting a contract mod is behind ENABLE_MODIFIED_LOE_EDITS, which may be off in the E2E stack.
        testLogin("system-owner");
        apiRequest({ url: "/version/" }).then((response) => {
            if (!response.body.enable_modified_loe_edits) {
                this.skip();
            }
        });
    });

    it("the seeded As-Is mod's tracker shows Modification Planning, Pre-Execution and Execution, numbered 1-3 of 3", () => {
        getNewestTracker();
        cy.get("@newestTracker").then((tracker) => {
            expect(tracker.mod_type).to.eq("AS_IS");
            expect(
                tracker.steps.filter((step) => step.status === "SKIPPED").map((step) => step.step_number)
            ).to.deep.eq([2, 3, 4]);
        });
        visitTracker();
        expectSteps(SHORT_MOD_STEPS);
        cy.contains('[data-cy^="step-builder-accordion-"]', "Review & Submit to Vendor").should("not.exist");

        // Completing step 1 moves the tracker straight to Pre-Execution, shown as step 2 of 3.
        cy.get("@newestTracker").then((tracker) => {
            const stepOne = tracker.steps.find((step) => step.step_number === 1);
            testLogin("system-owner");
            apiRequest({ url: `/agreements/${AGREEMENT_ID}` }).then((response) =>
                apiRequest({
                    method: "PATCH",
                    url: `/procurement-tracker-steps/${stepOne.id}`,
                    body: {
                        status: "COMPLETED",
                        date_completed: new Date().toISOString().slice(0, 10),
                        task_completed_by: response.body.project_officer_id
                    }
                })
                    .its("status")
                    .should("eq", 200)
            );
        });
        visitTracker();
        cy.get('[data-cy="step-indicator"] .usa-step-indicator__segment--current').should("contain", "Pre-Execution");
        cy.get('[data-cy="step-indicator"] .usa-step-indicator__segment--complete').should("have.length", 1);

        // Pre-Execution approval can be requested: the skipped Evaluation step doesn't block it.
        cy.visit(`/agreements/${AGREEMENT_ID}/pre-award-approval`);
        cy.contains("Step 4 Not Completed").should("not.exist");
        cy.get('[data-cy="send-to-approval-btn"]').should("be.enabled");

        // It's the page's modification version: the mod's own (still TBD) Modification terms, and no
        // Final Consensus Memo upload.
        cy.contains("h1", "Request Modification Pre-Execution Approval").should("be.visible");
        cy.get('[data-cy="agreement-meta-modification-date"]').should("contain", "TBD");
        cy.get('[data-cy="agreement-meta-modification-requisition-number"]').should("exist");
        cy.contains("Upload Final Consensus Memo").should("not.exist");
    });

    it("keeps Start Modification off while the mod is in procurement, and the API rejects a new one", () => {
        testLogin("system-owner");
        cy.visit(`/agreements/${AGREEMENT_ID}/award-modifications`);
        cy.get('[data-cy="start-modification-btn"]').should("be.disabled");
        cy.get('[data-cy="start-modification-btn"]').parent().focus();
        cy.contains(
            "A Contract Modification can't start until this agreement's current Procurement Tracker is complete and its award is approved"
        ).should("exist");

        apiRequest({
            method: "POST",
            url: `/agreements/${AGREEMENT_ID}/contract-modifications/`,
            body: { budget_line_item_ids: [], requestor_notes: "E2E mod in procurement" },
            failOnStatusCode: false
        }).then((response) => {
            expect(response.status).to.eq(400);
            expect(JSON.stringify(response.body)).to.include("is in procurement");
        });
    });
});

describe("An edit saved while a contract mod is in procurement joins it (OPS-6513)", () => {
    // Seeded Awarded contract with an Obligated line and no contract mod, used only here. Starting
    // its mod can't be undone (E2E can't finish a mod's award), so a rerun needs a fresh seed.
    const JOIN_AGREEMENT_ID = 530;
    const JOIN_SERVICES_COMPONENT_ID = 75;
    const CAN_ID = 504;

    before(function () {
        testLogin("system-owner");
        apiRequest({ url: "/version/" }).then((response) => {
            if (!response.body.enable_modified_loe_edits) {
                this.skip();
            }
        });
    });

    it("a COR change turns the As-Is mod into an Admin mod, still with 3 steps, with no Start Modification", () => {
        // Start an As-Is mod: execute one Planned line, approved by the Division Director.
        testLogin("system-owner");
        apiRequest({
            method: "POST",
            url: "/budget-line-items/",
            body: {
                agreement_id: JOIN_AGREEMENT_ID,
                services_component_id: JOIN_SERVICES_COMPONENT_ID,
                can_id: CAN_ID,
                line_description: "E2E mod join",
                amount: 1000,
                status: "PLANNED",
                date_needed: new Date().toISOString().slice(0, 10),
                proc_shop_fee_percentage: 0
            }
        }).then((bli) => {
            expect(bli.status).to.eq(201);
            apiRequest({
                method: "POST",
                url: `/agreements/${JOIN_AGREEMENT_ID}/contract-modifications/`,
                body: { budget_line_item_ids: [bli.body.id], requestor_notes: "E2E mod join" }
            }).then((request) => {
                expect(request.status).to.eq(201);
                testLogin("division-director");
                apiRequest({
                    method: "PATCH",
                    url: `/contract-modification-requests/${request.body.id}/`,
                    body: { action: "APPROVE" }
                })
                    .its("status")
                    .should("eq", 200);
            });
        });

        testLogin("system-owner");
        apiRequest({ url: `/procurement-trackers/?agreement_id=${JOIN_AGREEMENT_ID}&limit=50` }).then((response) => {
            const tracker = response.body.data[0];
            expect(tracker.mod_type).to.eq("AS_IS");
            cy.wrap(tracker).as("modTracker");
        });

        // Change the COR: an Admin Change, which joins the mod straight away.
        apiRequest({ url: `/agreements/${JOIN_AGREEMENT_ID}` }).then((response) => {
            const { project_officer_id: cor, alternate_project_officer_id: alternate } = response.body;
            const newCorId = CANDIDATE_COR_IDS.find((id) => id !== cor && id !== alternate);
            apiRequest({
                method: "PATCH",
                url: `/agreements/${JOIN_AGREEMENT_ID}`,
                body: { project_officer_id: newCorId }
            })
                .its("status")
                .should("eq", 200);
        });

        cy.get("@modTracker").then((before) => {
            apiRequest({ url: `/procurement-trackers/?agreement_id=${JOIN_AGREEMENT_ID}&limit=50` }).then(
                (response) => {
                    const tracker = response.body.data[0];
                    expect(tracker.id, "same tracker").to.eq(before.id);
                    expect(tracker.mod_type).to.eq("ADMIN");
                    // As-Is with an Admin change still needs only 3 steps (OPS-6712).
                    expect(
                        tracker.steps.filter((step) => step.status === "SKIPPED").map((step) => step.step_number)
                    ).to.deep.eq([2, 3, 4]);
                }
            );
        });
        apiRequest({ url: `/agreements/${JOIN_AGREEMENT_ID}/contract-modification-edits/` })
            .its("body.data")
            .should("have.length", 0);

        cy.visit(`/agreements/${JOIN_AGREEMENT_ID}/award-modifications`);
        cy.get('[data-cy="start-modification-btn"]').should("be.disabled");
        cy.visit(`/agreements/${JOIN_AGREEMENT_ID}/procurement-tracker`);
        cy.contains("h2", "Procurement Tracker").should("be.visible");
        expectSteps(SHORT_MOD_STEPS);
    });
});
