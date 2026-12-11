/// <reference types="cypress" />

import { testLogin } from "./utils";

// OPS-6513: when the Division Director approves a contract modification, the agreement's contract
// mod gets a Procurement Tracker, and the Procurement Tracker tab opens on the most recent one. An
// As-Is mod (budget lines moved from Planned to Executing, nothing else) needs only steps 1, 5 and
// 6, so the tab shows just those three; every other mod shows all six. An agreement has one
// contract mod in procurement at a time, and each mod is exactly the request that started it: Start
// Modification stays off until its award is approved, and changes made meanwhile stay pending for
// the next mod.
//
// Uses the seeded Awarded contract 523 (OPS-3072 manual-testing fixture), whose As-Is mod is in
// procurement on a fresh seed. Approving new mods is covered on their own fixtures by
// startContractModification.cy.js and reviewContractModificationFromList.cy.js.
const AGREEMENT_ID = 523;
const API = "http://localhost:8080/api/v1";
// Seeded users to change 523's COR to; the test uses one that isn't its COR or Alternate COR.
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

/** Change 523's COR, which leaves an Admin Change edit pending for the next contract mod. */
const changeCor = () => {
    testLogin("system-owner");
    apiRequest({ url: `/agreements/${AGREEMENT_ID}` }).then((response) => {
        const { project_officer_id: cor, alternate_project_officer_id: alternate } = response.body;
        const newCorId = CANDIDATE_COR_IDS.find((id) => id !== cor && id !== alternate);
        apiRequest({ method: "PATCH", url: `/agreements/${AGREEMENT_ID}`, body: { project_officer_id: newCorId } })
            .its("status")
            .should("eq", 200);
    });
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
    cy.get(".step-builder-accordion__step-total").each(($total) => {
        expect($total.text().trim()).to.eq(`of ${names.length}`);
    });
};

const AS_IS_STEPS = ["Acquisition Planning", "Pre-Award", "Award"];

const STEP_LABELS = {
    ACQUISITION_PLANNING: "Acquisition Planning",
    PRE_SOLICITATION: "Pre-Solicitation",
    SOLICITATION: "Solicitation",
    EVALUATION: "Evaluation",
    PRE_AWARD: "Pre-Award",
    AWARD: "Award"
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
                .map((step) => STEP_LABELS[step.step_type]);
            visitTracker();
            expectSteps(required);
        });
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

    it("the seeded As-Is mod's tracker shows Acquisition Planning, Pre-Award and Award, numbered 1-3 of 3", () => {
        getNewestTracker();
        cy.get("@newestTracker").then((tracker) => {
            expect(tracker.mod_type).to.eq("AS_IS");
            expect(
                tracker.steps.filter((step) => step.status === "SKIPPED").map((step) => step.step_number)
            ).to.deep.eq([2, 3, 4]);
        });
        visitTracker();
        expectSteps(AS_IS_STEPS);
        cy.get(".step-builder-accordion__step-number").then(($numbers) => {
            expect([...$numbers].map((number) => number.textContent.trim())).to.deep.eq(["1", "2", "3"]);
        });
        cy.contains('[data-cy^="step-builder-accordion-"]', "Pre Solicitation").should("not.exist");

        // Completing step 1 moves the tracker straight to Pre-Award, shown as step 2 of 3.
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
        cy.get('[data-cy="step-indicator"] .usa-step-indicator__segment--current').should("contain", "Pre-Award");
        cy.get('[data-cy="step-indicator"] .usa-step-indicator__segment--complete').should("have.length", 1);

        // Pre-Award approval can be requested: the skipped Evaluation step doesn't block it.
        cy.visit(`/agreements/${AGREEMENT_ID}/pre-award-approval`);
        cy.contains("Step 4 Not Completed").should("not.exist");
        cy.get('[data-cy="send-to-approval-btn"]').should("be.enabled");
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

    it("a change made while the mod is in procurement adds a pending card and leaves the tracker alone", () => {
        getNewestTracker();
        changeCor();

        testLogin("system-owner");
        cy.visit(`/agreements/${AGREEMENT_ID}/award-modifications`);
        cy.contains('[data-cy="contract-modification-edit-card"]', "Admin Change").should("be.visible");
        cy.get('[data-cy="start-modification-btn"]').should("be.disabled");
        cy.get("@newestTracker").then((before) => {
            apiRequest({ url: `/procurement-trackers/?agreement_id=${AGREEMENT_ID}&limit=50` }).then((response) => {
                const tracker = response.body.data[0];
                expect(tracker.id, "same tracker").to.eq(before.id);
                expect(tracker.mod_type, "mod type unchanged").to.eq(before.mod_type);
                expect(tracker.budget_line_item_ids).to.deep.eq(before.budget_line_item_ids);
            });
        });

        // Changing back to the card's From removes the card, so a rerun starts clean.
        apiRequest({ url: `/agreements/${AGREEMENT_ID}/contract-modification-edits/` }).then((response) => {
            const pending = response.body.data.find((edit) => edit.field === "project_officer_id");
            apiRequest({
                method: "PATCH",
                url: `/agreements/${AGREEMENT_ID}`,
                body: { project_officer_id: pending.old_value }
            })
                .its("status")
                .should("eq", 200);
        });
    });
});
