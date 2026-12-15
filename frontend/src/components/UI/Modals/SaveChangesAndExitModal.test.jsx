import { render, screen, fireEvent } from "@testing-library/react";
import { vi } from "vitest";
import SaveChangesAndExitModal from "./SaveChangesAndExitModal";

vi.mock("../LogItem", () => ({
    default: ({ title }) => <div>{title}</div>
}));

describe("SaveChangesAndExitModal", () => {
    const mockSetShowModal = vi.fn();
    const mockHandleConfirm = vi.fn();
    const mockHandleSecondary = vi.fn();
    const mockCloseModal = vi.fn();

    beforeEach(() => {
        vi.clearAllMocks();
    });

    it("should render the modal with heading", () => {
        render(
            <SaveChangesAndExitModal
                heading="Save Changes?"
                actionButtonText="Save"
                setShowModal={mockSetShowModal}
            />
        );

        expect(screen.getByText("Save Changes?")).toBeInTheDocument();
    });

    it("should render with string description", () => {
        render(
            <SaveChangesAndExitModal
                heading="Save Changes?"
                description="You have unsaved changes"
                actionButtonText="Save"
                setShowModal={mockSetShowModal}
            />
        );

        expect(screen.getByText("You have unsaved changes")).toBeInTheDocument();
    });

    it("should render with array description using LogItems", () => {
        const description = [
            { id: 1, title: "Change 1", created_on: "2024-01-01", message: "Message 1" },
            { id: 2, title: "Change 2", created_on: "2024-01-02", message: "Message 2" }
        ];

        render(
            <SaveChangesAndExitModal
                heading="Save Changes?"
                description={description}
                actionButtonText="Save"
                setShowModal={mockSetShowModal}
            />
        );

        expect(screen.getByText("Change 1")).toBeInTheDocument();
        expect(screen.getByText("Change 2")).toBeInTheDocument();
    });

    it("omits aria-describedby when the description is a list of log items", () => {
        const description = [{ id: 1, title: "Change 1", created_on: "2024-01-01", message: "Message 1" }];
        render(
            <SaveChangesAndExitModal
                heading="Save Changes?"
                description={description}
                actionButtonText="Save"
                setShowModal={mockSetShowModal}
            />
        );

        expect(screen.getByText("Change 1")).toBeInTheDocument();
        expect(screen.getByRole("dialog")).not.toHaveAttribute("aria-describedby");
    });

    it("should render action button with correct text", () => {
        render(
            <SaveChangesAndExitModal
                heading="Save Changes?"
                actionButtonText="Save and Exit"
                setShowModal={mockSetShowModal}
            />
        );

        expect(screen.getByText("Save and Exit")).toBeInTheDocument();
    });

    it("should render secondary button with default text", () => {
        render(
            <SaveChangesAndExitModal
                heading="Save Changes?"
                actionButtonText="Save"
                setShowModal={mockSetShowModal}
            />
        );

        expect(screen.getByText("Cancel")).toBeInTheDocument();
    });

    it("should render secondary button with custom text", () => {
        render(
            <SaveChangesAndExitModal
                heading="Save Changes?"
                actionButtonText="Save"
                secondaryButtonText="Discard"
                setShowModal={mockSetShowModal}
            />
        );

        expect(screen.getByText("Discard")).toBeInTheDocument();
    });

    it("should call setShowModal and handleConfirm when action button is clicked", () => {
        render(
            <SaveChangesAndExitModal
                heading="Save Changes?"
                actionButtonText="Save"
                setShowModal={mockSetShowModal}
                handleConfirm={mockHandleConfirm}
            />
        );

        const saveButton = screen.getByText("Save");
        fireEvent.click(saveButton);

        expect(mockSetShowModal).toHaveBeenCalledWith(false);
        expect(mockHandleConfirm).toHaveBeenCalled();
    });

    it("should call handleSecondary when secondary button is clicked", () => {
        render(
            <SaveChangesAndExitModal
                heading="Save Changes?"
                actionButtonText="Save"
                setShowModal={mockSetShowModal}
                handleSecondary={mockHandleSecondary}
            />
        );

        const cancelButton = screen.getByText("Cancel");
        fireEvent.click(cancelButton);

        expect(mockHandleSecondary).toHaveBeenCalled();
    });

    it("should call closeModal and setShowModal when Escape key is pressed", () => {
        render(
            <SaveChangesAndExitModal
                heading="Save Changes?"
                actionButtonText="Save"
                setShowModal={mockSetShowModal}
                closeModal={mockCloseModal}
            />
        );

        fireEvent.keyDown(document, { key: "Escape" });

        expect(mockCloseModal).toHaveBeenCalled();
        expect(mockSetShowModal).toHaveBeenCalledWith(false);
    });

    it("should have dialog role", () => {
        render(
            <SaveChangesAndExitModal
                heading="Save Changes?"
                actionButtonText="Save"
                setShowModal={mockSetShowModal}
            />
        );

        expect(screen.getByRole("dialog")).toBeInTheDocument();
    });

    it("marks the dialog as modal and omits aria-describedby without a description", () => {
        render(
            <SaveChangesAndExitModal
                heading="Save Changes?"
                actionButtonText="Save"
                setShowModal={mockSetShowModal}
            />
        );

        const dialog = screen.getByRole("dialog");
        expect(dialog).toHaveAttribute("aria-modal", "true");
        expect(dialog).not.toHaveAttribute("aria-describedby");
    });

    it("describes the dialog by a string description", () => {
        render(
            <SaveChangesAndExitModal
                heading="Save Changes?"
                description="You have unsaved changes"
                actionButtonText="Save"
                setShowModal={mockSetShowModal}
            />
        );

        expect(screen.getByRole("dialog")).toHaveAccessibleDescription("You have unsaved changes");
    });

    it("does not render a third button when tertiaryButtonText is not provided", () => {
        render(
            <SaveChangesAndExitModal
                heading="Save Changes?"
                actionButtonText="Save"
                setShowModal={mockSetShowModal}
            />
        );

        expect(screen.getAllByRole("button")).toHaveLength(2);
    });

    it("renders a third button with the same styling as the secondary button when tertiaryButtonText is provided", () => {
        render(
            <SaveChangesAndExitModal
                heading="Save Changes?"
                actionButtonText="Save"
                secondaryButtonText="Leave without saving"
                tertiaryButtonText="Continue Editing"
                setShowModal={mockSetShowModal}
            />
        );

        const secondaryButton = screen.getByText("Leave without saving");
        const tertiaryButton = screen.getByText("Continue Editing");
        expect(tertiaryButton).toBeInTheDocument();
        expect(tertiaryButton.className).toBe(secondaryButton.className);
    });

    it("calls closeModal and setShowModal, but not handleConfirm/handleSecondary, when the tertiary button is clicked", () => {
        render(
            <SaveChangesAndExitModal
                heading="Save Changes?"
                actionButtonText="Save"
                tertiaryButtonText="Continue Editing"
                setShowModal={mockSetShowModal}
                handleConfirm={mockHandleConfirm}
                handleSecondary={mockHandleSecondary}
                closeModal={mockCloseModal}
            />
        );

        fireEvent.click(screen.getByText("Continue Editing"));

        expect(mockCloseModal).toHaveBeenCalled();
        expect(mockSetShowModal).toHaveBeenCalledWith(false);
        expect(mockHandleConfirm).not.toHaveBeenCalled();
        expect(mockHandleSecondary).not.toHaveBeenCalled();
    });
});
