// TODO: consider Cypress component testing to project
/// <reference types="cypress" />
import { terminalLog, testLogin } from "./utils";

beforeEach(() => {
    testLogin("system-owner");
    cy.visit("/agreements/9/budget-lines");
});

afterEach(() => {
    cy.injectAxe();
    cy.checkA11y(null, null, terminalLog);
});

describe("DateRangePicker", () => {
    it("should error if end date is not before the start date", () => {
        cy.get("#edit").click();
        cy.get("#servicesComponentSelect").select("4");
        cy.get("#pop-start-date").type("01/01/2020");
        cy.get("#pop-start-date").blur();
        cy.get("#pop-end-date").type("01/01/2010");
        cy.get("#pop-end-date").blur();
        cy.get('[data-cy="add-services-component-btn"]').click();
        cy.get("h2").contains("Services Component 4").should("not.exist");
    });
    it('should error if date is not in the format "MM/DD/YYYY"', () => {
        cy.get("#edit").click();
        cy.get("#servicesComponentSelect").select("4");
        cy.get("#pop-start-date").type("tacocat");
        cy.get("#pop-start-date").blur();
        cy.get('[data-cy="add-services-component-btn"]').click();
        cy.get("h2").contains("Services Component 4").should("not.exist");
        cy.get("#pop-start-date").clear();
        cy.get("#pop-start-date").type("01/01/2020");
        cy.get("#pop-start-date").blur();
        cy.get("#pop-end-date").type("tacocat");
        cy.get("#pop-end-date").blur();
        cy.get('[data-cy="add-services-component-btn"]').click();
        cy.get("h2").contains("Services Component 4").should("not.exist");
    });
});

describe("Toast", () => {
    it("sits behind an open dialog", () => {
        cy.viewport(640, 360);
        cy.get("#edit").click();
        cy.waitForEditingState(true);
        cy.get('[data-testid^="budget-line-row-"]').first().as("row");
        cy.get("@row").trigger("mouseover");
        cy.get("@row").find("[data-cy='edit-row']").click();
        cy.get("#enteredAmount").clear();
        cy.get("#enteredAmount").type("1000");
        cy.get("[data-cy='update-budget-line']").click();
        cy.get('[aria-label="Notifications"]').should("be.visible");

        cy.get("@row").trigger("mouseover");
        cy.get("@row").find("[data-cy='delete-row']").click();
        cy.get("#ops-modal-heading").should("contain", "Are you sure you want to delete budget line");
        // The dialog's backdrop covers the whole window, so the toast's centre must hit the backdrop, not the toast
        cy.get('[aria-label="Notifications"]').then(([toast]) => {
            const box = toast.getBoundingClientRect();
            const hit = toast.ownerDocument.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
            expect(toast.contains(hit), "toast is on top of the open dialog").to.equal(false);
            expect(hit?.closest(".usa-modal-wrapper"), "the dialog covers the toast").to.exist;
        });
        cy.contains("#ops-modal button", "Cancel").click();
        cy.waitForModalToClose();
    });
});
