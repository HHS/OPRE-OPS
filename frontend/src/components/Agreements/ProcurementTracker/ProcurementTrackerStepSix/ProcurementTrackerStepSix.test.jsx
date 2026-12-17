import { render, screen, fireEvent, within } from "@testing-library/react";
import { vi, expect, describe, it, beforeEach } from "vitest";
import { buildTrailState } from "../../../../helpers/breadcrumb.helpers";
import ProcurementTrackerStepSix from "./ProcurementTrackerStepSix";
import useProcurementTrackerStepSix from "./ProcurementTrackerStepSix.hooks";

const mockNavigate = vi.fn();
vi.mock("react-router-dom", () => ({
    useNavigate: () => mockNavigate,
    useLocation: () => ({ pathname: "/agreements/123/procurement-tracker", state: null })
}));
vi.mock("./ProcurementTrackerStepSix.hooks");
vi.mock("../../../../helpers/utils", async (importOriginal) => {
    const actual = await importOriginal();
    return {
        ...actual,
        getLocalISODate: vi.fn(() => "2024-01-30")
    };
});
vi.mock("../../../UI/Term/TermTag", () => ({
    default: ({ term, description, label }) => (
        <div data-testid="term-tag">
            {label ? (
                <span>{label}</span>
            ) : (
                <>
                    <dt>{term}</dt>
                    <dd>{description}</dd>
                </>
            )}
        </div>
    )
}));
vi.mock("../../UsersComboBox", () => ({
    default: ({ label, selectedUser, setSelectedUser, users, className, isDisabled, messages, onChange }) => (
        <div
            data-testid="users-combobox"
            className={className}
            data-user-count={users?.length || 0}
        >
            <label>{label}</label>
            <select
                value={selectedUser?.id || ""}
                onChange={(e) => {
                    const selectedId = parseInt(e.target.value);
                    setSelectedUser({ id: selectedId });
                    onChange?.("users", selectedId);
                }}
                disabled={isDisabled}
            >
                <option value="">Select user</option>
                {users?.map((user) => (
                    <option
                        key={user.id}
                        value={user.id}
                    >
                        {user.full_name}
                    </option>
                ))}
            </select>
            {messages?.map((msg) => (
                <div key={msg}>{msg}</div>
            ))}
        </div>
    )
}));
vi.mock("../../../UI/USWDS/DatePicker", () => ({
    default: ({ label, hint, value, onChange, maxDate, minDate, id, name, messages, className, isDisabled }) => (
        <div
            data-testid="date-picker"
            data-picker-id={id}
            className={className}
        >
            <label htmlFor={id}>{label}</label>
            {hint && <div className="hint">{hint}</div>}
            <input
                type="text"
                id={id}
                name={name}
                value={value}
                onChange={onChange}
                data-max-date={maxDate}
                data-min-date={minDate}
                disabled={isDisabled}
            />
            {messages && messages.length > 0 && (
                <div className="error-messages">
                    {messages.map((msg, idx) => (
                        <div
                            key={idx}
                            className="error-message"
                        >
                            {msg}
                        </div>
                    ))}
                </div>
            )}
        </div>
    )
}));

vi.mock("../../../UI/Form/TextArea", () => ({
    default: ({ label, value, onChange, isDisabled, maxLength, name, className }) => (
        <div
            data-testid="text-area"
            className={className}
        >
            <label htmlFor={name}>{label}</label>
            <textarea
                id={name}
                name={name}
                value={value}
                onChange={(e) => onChange(name, e.target.value)}
                disabled={isDisabled}
                maxLength={maxLength}
            />
        </div>
    )
}));

vi.mock("../../../UI/Modals/ConfirmationModal", () => ({
    default: ({ heading, actionButtonText, secondaryButtonText, handleConfirm, setShowModal }) => (
        <div data-testid="confirmation-modal">
            <h2>{heading}</h2>
            <button onClick={handleConfirm}>{actionButtonText}</button>
            <button onClick={() => setShowModal(false)}>{secondaryButtonText}</button>
        </div>
    )
}));

describe("ProcurementTrackerStepSix", () => {
    const mockValidatorRes = {
        getErrors: vi.fn(() => []),
        hasErrors: vi.fn(() => false),
        isValid: vi.fn(() => true)
    };

    const mockHandleSetCompletedStepNumber = vi.fn();
    const mockSetIsAwardCheckboxChecked = vi.fn();
    const mockSetSelectedUser = vi.fn();
    const mockSetStepSixDateCompleted = vi.fn();
    const mockSetStepSixNotes = vi.fn();
    const mockResetStepSixNotes = vi.fn();
    const mockSetTargetCompletionDate = vi.fn();
    const mockRunValidate = vi.fn();
    const mockHandleStepSixComplete = vi.fn();
    const mockCancelModalStepSix = vi.fn();
    const mockHandleTargetCompletionDateSubmit = vi.fn();
    const mockHandleSaveNotes = vi.fn();

    const defaultHookReturn = {
        isAwardCheckboxChecked: false,
        setIsAwardCheckboxChecked: mockSetIsAwardCheckboxChecked,
        selectedUser: undefined,
        setSelectedUser: mockSetSelectedUser,
        targetCompletionDate: "",
        setTargetCompletionDate: mockSetTargetCompletionDate,
        stepSixCompletedByUserName: "",
        stepSixDateCompleted: "",
        setStepSixDateCompleted: mockSetStepSixDateCompleted,
        stepSixDateCompletedLabel: "",
        stepSixNotes: "",
        setStepSixNotes: mockSetStepSixNotes,
        resetStepSixNotes: mockResetStepSixNotes,
        stepSixNotesLabel: "",
        runValidate: mockRunValidate,
        validatorRes: mockValidatorRes,
        stepSixTargetCompletionDateLabel: "",
        MemoizedDatePicker: ({
            label,
            hint,
            value,
            onChange,
            maxDate,
            minDate,
            id,
            name,
            messages,
            className,
            isDisabled
        }) => (
            <div
                data-testid="date-picker"
                data-picker-id={id}
                className={className}
            >
                <label htmlFor={id}>{label}</label>
                {hint && <div className="hint">{hint}</div>}
                <input
                    type="text"
                    id={id}
                    name={name}
                    value={value}
                    onChange={onChange}
                    data-max-date={maxDate}
                    data-min-date={minDate}
                    disabled={isDisabled}
                />
                {messages && messages.length > 0 && (
                    <div className="error-messages">
                        {messages.map((msg, idx) => (
                            <div
                                key={idx}
                                className="error-message"
                            >
                                {msg}
                            </div>
                        ))}
                    </div>
                )}
            </div>
        ),
        handleTargetCompletionDateSubmit: mockHandleTargetCompletionDateSubmit,
        showModal: false,
        setShowModal: vi.fn(),
        modalProps: {},
        cancelModalStepSix: mockCancelModalStepSix,
        handleSaveNotes: mockHandleSaveNotes,
        handleStepSixComplete: mockHandleStepSixComplete,
        isStepPatchInFlight: false
    };

    const defaultProps = {
        stepStatus: "PENDING",
        isDisabled: false,
        stepSixData: {
            id: 6,
            approval_status: "APPROVED",
            approval_requested: false
        },
        isActiveStep: true,
        authorizedUsers: [
            { id: 1, full_name: "John Doe" },
            { id: 2, full_name: "Jane Smith" }
        ],
        agreementId: 123,
        budgetLineItems: [],
        handleSetCompletedStepNumber: mockHandleSetCompletedStepNumber,
        isReadOnly: false
    };

    beforeEach(() => {
        vi.clearAllMocks();
        useProcurementTrackerStepSix.mockReturnValue(defaultHookReturn);
    });

    describe("PENDING State Rendering", () => {
        it("renders all form fields when step is pending", () => {
            render(<ProcurementTrackerStepSix {...defaultProps} />);

            expect(screen.getByText(/Once you receive the signed award/i)).toBeInTheDocument();
            expect(screen.getByRole("checkbox")).toBeInTheDocument();
            expect(screen.getByTestId("users-combobox")).toBeInTheDocument();
            expect(screen.getByTestId("text-area")).toBeInTheDocument();
        });

        it("renders instructional paragraph", () => {
            render(<ProcurementTrackerStepSix {...defaultProps} />);

            const paragraph = screen.getByText(/Once you receive the signed award/i);
            expect(paragraph).toBeInTheDocument();
            expect(paragraph.textContent).toContain("Budget Team");
            expect(paragraph.textContent).toContain("CLINs");
            expect(paragraph.textContent).toContain("Vendor and Vendor Type");
        });

        it("renders award checkbox with correct label", () => {
            render(<ProcurementTrackerStepSix {...defaultProps} />);

            const checkbox = screen.getByRole("checkbox");
            expect(checkbox).toBeInTheDocument();
            expect(checkbox).toHaveAttribute("id", "award-checkbox-step-6");

            const label = screen.getByLabelText(/I received the signed award/i);
            expect(label).toBeInTheDocument();
        });

        it("renders Request Award Approval button", () => {
            render(<ProcurementTrackerStepSix {...defaultProps} />);

            const button = screen.getByRole("button", { name: /Request Award Approval/i });
            expect(button).toBeInTheDocument();
            expect(button).not.toBeDisabled();
        });

        it("renders Request Award Approval button as disabled when approval already requested", () => {
            const props = {
                ...defaultProps,
                stepSixData: {
                    ...defaultProps.stepSixData,
                    approval_requested: true,
                    approval_status: "PENDING"
                }
            };
            render(<ProcurementTrackerStepSix {...props} />);

            const button = screen.getByRole("button", { name: /Request Award Approval/i });
            expect(button).toBeDisabled();
        });

        it("renders Request Award Approval button as disabled when BLI is in review", () => {
            const props = {
                ...defaultProps,
                budgetLineItems: [{ id: 1, in_review: true }]
            };
            render(<ProcurementTrackerStepSix {...props} />);

            const button = screen.getByRole("button", { name: /Request Award Approval/i });
            expect(button).toBeDisabled();
        });

        it("renders Continue and Cancel buttons", () => {
            render(<ProcurementTrackerStepSix {...defaultProps} />);

            expect(screen.getByRole("button", { name: /Complete Step 6/i })).toBeInTheDocument();
            expect(screen.getByRole("button", { name: /Cancel/i })).toBeInTheDocument();
        });

        it("Target Completion Date field has correct props when not saved", () => {
            render(<ProcurementTrackerStepSix {...defaultProps} />);

            const datePicker = screen.getByLabelText(/Target Completion Date \(optional\)/i);
            expect(datePicker).toBeInTheDocument();
            expect(datePicker).toHaveAttribute("data-min-date", "2024-01-30");
        });

        it("Date Completed has correct props (label, hint, maxDate)", () => {
            render(<ProcurementTrackerStepSix {...defaultProps} />);

            const dateCompleted = screen.getByLabelText(/Date Completed/i);
            expect(dateCompleted).toBeInTheDocument();
            expect(dateCompleted).toHaveAttribute("data-max-date", "2024-01-30");

            // Find hint within the Date Completed picker by using the picker with that specific ID
            const dateCompletedPicker = screen
                .getAllByTestId("date-picker")
                .find((el) => el.getAttribute("data-picker-id") === "date-completed-step-6");
            const hint = within(dateCompletedPicker).getByText("mm/dd/yyyy");
            expect(hint).toBeInTheDocument();
        });
    });

    describe("ACTIVE State Rendering", () => {
        it("renders editable form fields when step status is ACTIVE", () => {
            const props = { ...defaultProps, stepStatus: "ACTIVE" };
            render(<ProcurementTrackerStepSix {...props} />);

            expect(screen.getByRole("checkbox")).toBeInTheDocument();
            expect(screen.getByTestId("users-combobox")).toBeInTheDocument();
            expect(screen.getByTestId("text-area")).toBeInTheDocument();
        });

        it("form fields are interactive when award checkbox is checked in ACTIVE state", () => {
            useProcurementTrackerStepSix.mockReturnValue({
                ...defaultHookReturn,
                isAwardCheckboxChecked: true,
                selectedUser: { id: 1, full_name: "John Doe" }
            });

            const props = { ...defaultProps, stepStatus: "ACTIVE" };
            render(<ProcurementTrackerStepSix {...props} />);

            const usersComboBox = screen.getByTestId("users-combobox");
            const select = within(usersComboBox).getByRole("combobox");
            expect(select).not.toBeDisabled();
        });
    });

    describe("COMPLETED State Rendering", () => {
        it("renders completed view when step status is COMPLETED", () => {
            useProcurementTrackerStepSix.mockReturnValue({
                ...defaultHookReturn,
                stepSixCompletedByUserName: "John Doe",
                stepSixDateCompletedLabel: "January 15, 2024",
                stepSixNotesLabel: "Award received and uploaded"
            });

            const props = { ...defaultProps, stepStatus: "COMPLETED" };
            render(<ProcurementTrackerStepSix {...props} />);

            expect(screen.getByText("Completed By")).toBeInTheDocument();
            expect(screen.getByText("John Doe")).toBeInTheDocument();
            expect(screen.getByText("Date Completed")).toBeInTheDocument();
            expect(screen.getByText(/January 15, 2024/i)).toBeInTheDocument();
            expect(screen.getByText("Notes")).toBeInTheDocument();
            const notesElements = screen.getAllByText(/Award received and uploaded/i);
            expect(notesElements.length).toBeGreaterThan(0);
        });

        it("displays completed status message with check icon", () => {
            useProcurementTrackerStepSix.mockReturnValue({
                ...defaultHookReturn,
                stepSixCompletedByUserName: "John Doe",
                stepSixDateCompletedLabel: "January 15, 2024"
            });

            const props = { ...defaultProps, stepStatus: "COMPLETED" };
            render(<ProcurementTrackerStepSix {...props} />);

            expect(
                screen.getByText("Award received and uploaded. CLINs entered and Award Approval requested.")
            ).toBeInTheDocument();
            expect(screen.getByText("Completed By")).toBeInTheDocument();
            expect(screen.getByText("John Doe")).toBeInTheDocument();
        });

        it("does not render form fields in completed view", () => {
            const props = { ...defaultProps, stepStatus: "COMPLETED" };
            render(<ProcurementTrackerStepSix {...props} />);

            expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
            expect(screen.queryByTestId("users-combobox")).not.toBeInTheDocument();
        });

        it("does not render checkbox in completed view", () => {
            const props = { ...defaultProps, stepStatus: "COMPLETED" };
            render(<ProcurementTrackerStepSix {...props} />);

            expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
        });
    });

    describe("Checkbox Behavior", () => {
        it("checkbox is initially unchecked", () => {
            render(<ProcurementTrackerStepSix {...defaultProps} />);

            const checkbox = screen.getByRole("checkbox");
            expect(checkbox).not.toBeChecked();
        });

        it("checkbox calls setIsAwardCheckboxChecked when clicked", () => {
            render(<ProcurementTrackerStepSix {...defaultProps} />);

            const checkbox = screen.getByRole("checkbox");
            fireEvent.click(checkbox);

            expect(mockSetIsAwardCheckboxChecked).toHaveBeenCalledWith(true);
        });

        it("checkbox is disabled when isActiveStep is false", () => {
            const props = { ...defaultProps, isActiveStep: false };
            render(<ProcurementTrackerStepSix {...props} />);

            const checkbox = screen.getByRole("checkbox");
            expect(checkbox).toBeDisabled();
        });

        it("checkbox is disabled when approval has not been requested", () => {
            const props = {
                ...defaultProps,
                stepSixData: {
                    ...defaultProps.stepSixData,
                    approval_requested: false,
                    approval_status: null
                }
            };
            render(<ProcurementTrackerStepSix {...props} />);

            const checkbox = screen.getByRole("checkbox");
            expect(checkbox).toBeDisabled();
        });

        it("checkbox is enabled when approval has been requested", () => {
            const props = {
                ...defaultProps,
                stepSixData: {
                    ...defaultProps.stepSixData,
                    approval_requested: true,
                    approval_status: "PENDING"
                }
            };
            render(<ProcurementTrackerStepSix {...props} />);

            const checkbox = screen.getByRole("checkbox");
            expect(checkbox).not.toBeDisabled();
        });

        it("checkbox is disabled when isDisabled is true", () => {
            const props = { ...defaultProps, isDisabled: true };
            render(<ProcurementTrackerStepSix {...props} />);

            const checkbox = screen.getByRole("checkbox");
            expect(checkbox).toBeDisabled();
        });
    });

    describe("Target Completion Date Field", () => {
        it("renders target completion date input when not yet saved", () => {
            render(<ProcurementTrackerStepSix {...defaultProps} />);

            const input = screen.getByLabelText(/Target Completion Date \(optional\)/i);
            expect(input).toBeInTheDocument();
        });

        it("target completion date onChange calls setTargetCompletionDate and runValidate", () => {
            render(<ProcurementTrackerStepSix {...defaultProps} />);

            const input = screen.getByLabelText(/Target Completion Date \(optional\)/i);
            fireEvent.change(input, { target: { value: "02/15/2024" } });

            expect(mockRunValidate).toHaveBeenCalledWith("targetCompletionDate", "02/15/2024");
            expect(mockSetTargetCompletionDate).toHaveBeenCalledWith("02/15/2024");
        });

        it("target completion date has minDate of today", () => {
            render(<ProcurementTrackerStepSix {...defaultProps} />);

            const input = screen.getByLabelText(/Target Completion Date \(optional\)/i);
            expect(input).toHaveAttribute("data-min-date", "2024-01-30");
        });

        it("target completion date is disabled when isDisabled is true", () => {
            const props = { ...defaultProps, isDisabled: true };
            render(<ProcurementTrackerStepSix {...props} />);

            const input = screen.getByLabelText(/Target Completion Date \(optional\)/i);
            expect(input).toBeDisabled();
        });

        it("renders TermTag when target completion date is already saved", () => {
            useProcurementTrackerStepSix.mockReturnValue({
                ...defaultHookReturn,
                stepSixTargetCompletionDateLabel: "February 20, 2024"
            });

            render(<ProcurementTrackerStepSix {...defaultProps} />);

            const termTag = screen.getByTestId("term-tag");
            expect(termTag).toBeInTheDocument();
            expect(within(termTag).getByText("Target Completion Date")).toBeInTheDocument();
            expect(within(termTag).getByText("February 20, 2024")).toBeInTheDocument();
        });
    });

    describe("Target Completion Date Save Button", () => {
        it("renders save button for target completion date", () => {
            render(<ProcurementTrackerStepSix {...defaultProps} />);

            const saveButton = screen.getByRole("button", { name: /^Save$/i });
            expect(saveButton).toBeInTheDocument();
            expect(saveButton).toHaveAttribute("data-cy", "save-target-completion-date-step-6");
        });

        it("save button is disabled when isDisabled is true", () => {
            const props = { ...defaultProps, isDisabled: true };
            render(<ProcurementTrackerStepSix {...props} />);

            const saveButton = screen.getByRole("button", { name: /^Save$/i });
            expect(saveButton).toBeDisabled();
        });

        it("save button is disabled when target completion date is empty", () => {
            useProcurementTrackerStepSix.mockReturnValue({
                ...defaultHookReturn,
                targetCompletionDate: ""
            });

            render(<ProcurementTrackerStepSix {...defaultProps} />);

            const saveButton = screen.getByRole("button", { name: /^Save$/i });
            expect(saveButton).toBeDisabled();
        });

        it("save button is disabled when validation has errors", () => {
            useProcurementTrackerStepSix.mockReturnValue({
                ...defaultHookReturn,
                targetCompletionDate: "02/15/2024",
                validatorRes: {
                    ...mockValidatorRes,
                    hasErrors: vi.fn((field) => field === "targetCompletionDate")
                }
            });

            render(<ProcurementTrackerStepSix {...defaultProps} />);

            const saveButton = screen.getByRole("button", { name: /^Save$/i });
            expect(saveButton).toBeDisabled();
        });

        it("save button calls handleTargetCompletionDateSubmit when clicked", () => {
            useProcurementTrackerStepSix.mockReturnValue({
                ...defaultHookReturn,
                targetCompletionDate: "02/15/2024"
            });

            render(<ProcurementTrackerStepSix {...defaultProps} />);

            const saveButton = screen.getByRole("button", { name: /^Save$/i });
            fireEvent.click(saveButton);

            expect(mockHandleTargetCompletionDateSubmit).toHaveBeenCalledWith(6);
        });

        it("save button has unstyled button class", () => {
            render(<ProcurementTrackerStepSix {...defaultProps} />);

            const saveButton = screen.getByRole("button", { name: /^Save$/i });
            expect(saveButton).toHaveClass("usa-button--unstyled");
        });
    });

    describe("Users ComboBox Field - Disabled State Bug Fix", () => {
        it("UsersComboBox is disabled when checkbox is unchecked", () => {
            useProcurementTrackerStepSix.mockReturnValue({
                ...defaultHookReturn,
                isAwardCheckboxChecked: false
            });

            render(<ProcurementTrackerStepSix {...defaultProps} />);

            const comboBox = screen.getByTestId("users-combobox");
            const select = within(comboBox).getByRole("combobox");
            expect(select).toBeDisabled();
        });

        it("UsersComboBox is enabled when checkbox is checked", () => {
            useProcurementTrackerStepSix.mockReturnValue({
                ...defaultHookReturn,
                isAwardCheckboxChecked: true
            });

            render(<ProcurementTrackerStepSix {...defaultProps} />);

            const comboBox = screen.getByTestId("users-combobox");
            const select = within(comboBox).getByRole("combobox");
            expect(select).not.toBeDisabled();
        });

        it("UsersComboBox has correct className for side-by-side layout", () => {
            render(<ProcurementTrackerStepSix {...defaultProps} />);

            const comboBox = screen.getByTestId("users-combobox");
            expect(comboBox).toHaveClass("width-card-lg");
            expect(comboBox).toHaveClass("margin-top-5");
        });
    });

    describe("Date Completed Field - Disabled State Bug Fix", () => {
        it("Date Completed is disabled when checkbox is unchecked", () => {
            useProcurementTrackerStepSix.mockReturnValue({
                ...defaultHookReturn,
                isAwardCheckboxChecked: false
            });

            render(<ProcurementTrackerStepSix {...defaultProps} />);

            const dateCompleted = screen.getByLabelText(/Date Completed/i);
            expect(dateCompleted).toBeDisabled();
        });

        it("Date Completed is enabled when checkbox is checked", () => {
            useProcurementTrackerStepSix.mockReturnValue({
                ...defaultHookReturn,
                isAwardCheckboxChecked: true
            });

            render(<ProcurementTrackerStepSix {...defaultProps} />);

            const dateCompleted = screen.getByLabelText(/Date Completed/i);
            expect(dateCompleted).not.toBeDisabled();
        });

        it("Date Completed onChange calls setStepSixDateCompleted and runValidate", () => {
            render(<ProcurementTrackerStepSix {...defaultProps} />);

            const input = screen.getByLabelText(/Date Completed/i);
            fireEvent.change(input, { target: { value: "02/15/2024" } });

            expect(mockRunValidate).toHaveBeenCalledWith("dateCompleted", "02/15/2024");
            expect(mockSetStepSixDateCompleted).toHaveBeenCalledWith("02/15/2024");
        });
    });

    describe("Notes Field - Disabled State Bug Fix", () => {
        it("Notes field remains editable regardless of checkbox state", () => {
            useProcurementTrackerStepSix.mockReturnValue({
                ...defaultHookReturn,
                isAwardCheckboxChecked: false
            });

            render(<ProcurementTrackerStepSix {...defaultProps} />);

            const notesField = screen.getByLabelText(/Notes \(optional\)/i);
            expect(notesField).not.toBeDisabled();
        });

        it("Notes field is enabled when checkbox is checked", () => {
            useProcurementTrackerStepSix.mockReturnValue({
                ...defaultHookReturn,
                isAwardCheckboxChecked: true
            });

            render(<ProcurementTrackerStepSix {...defaultProps} />);

            const notesField = screen.getByLabelText(/Notes \(optional\)/i);
            expect(notesField).not.toBeDisabled();
        });

        it("Notes field onChange calls setStepSixNotes", () => {
            render(<ProcurementTrackerStepSix {...defaultProps} />);

            const notesField = screen.getByLabelText(/Notes \(optional\)/i);
            fireEvent.change(notesField, { target: { value: "Test notes" } });

            expect(mockSetStepSixNotes).toHaveBeenCalledWith("Test notes");
        });

        it("Notes field has margin-top-2 class", () => {
            render(<ProcurementTrackerStepSix {...defaultProps} />);

            const textArea = screen.getByTestId("text-area");
            expect(textArea).toHaveClass("margin-top-2");
        });
    });

    describe("Complete Step 6 Button", () => {
        it("Complete button is disabled when checkbox is not checked", () => {
            useProcurementTrackerStepSix.mockReturnValue({
                ...defaultHookReturn,
                isAwardCheckboxChecked: false
            });

            render(<ProcurementTrackerStepSix {...defaultProps} />);

            const button = screen.getByRole("button", { name: /Complete Step 6/i });
            expect(button).toBeDisabled();
        });

        it("Complete button is disabled when selectedUser is not set", () => {
            useProcurementTrackerStepSix.mockReturnValue({
                ...defaultHookReturn,
                isAwardCheckboxChecked: true,
                selectedUser: undefined,
                stepSixDateCompleted: "02/15/2024"
            });

            render(<ProcurementTrackerStepSix {...defaultProps} />);

            const button = screen.getByRole("button", { name: /Complete Step 6/i });
            expect(button).toBeDisabled();
        });

        it("Complete button is disabled when date completed is not set", () => {
            useProcurementTrackerStepSix.mockReturnValue({
                ...defaultHookReturn,
                isAwardCheckboxChecked: true,
                selectedUser: { id: 1 },
                stepSixDateCompleted: ""
            });

            render(<ProcurementTrackerStepSix {...defaultProps} />);

            const button = screen.getByRole("button", { name: /Complete Step 6/i });
            expect(button).toBeDisabled();
        });

        it("Complete button is enabled when all requirements are met", () => {
            useProcurementTrackerStepSix.mockReturnValue({
                ...defaultHookReturn,
                isAwardCheckboxChecked: true,
                selectedUser: { id: 1 },
                stepSixDateCompleted: "02/15/2024"
            });

            render(<ProcurementTrackerStepSix {...defaultProps} />);

            const button = screen.getByRole("button", { name: /Complete Step 6/i });
            expect(button).not.toBeDisabled();
        });

        it("Complete button calls handleStepSixComplete when clicked", () => {
            useProcurementTrackerStepSix.mockReturnValue({
                ...defaultHookReturn,
                isAwardCheckboxChecked: true,
                selectedUser: { id: 1 },
                stepSixDateCompleted: "02/15/2024"
            });

            render(<ProcurementTrackerStepSix {...defaultProps} />);

            const button = screen.getByRole("button", { name: /Complete Step 6/i });
            fireEvent.click(button);

            expect(mockHandleStepSixComplete).toHaveBeenCalledWith(6);
        });

        it("disables Complete and Save Notes while a step PATCH is in flight (mutual-exclusion guard)", () => {
            useProcurementTrackerStepSix.mockReturnValue({
                ...defaultHookReturn,
                isAwardCheckboxChecked: true,
                selectedUser: { id: 1 },
                stepSixDateCompleted: "02/15/2024",
                stepSixNotes: "A note",
                isStepPatchInFlight: true
            });

            render(<ProcurementTrackerStepSix {...defaultProps} />);

            expect(screen.getByRole("button", { name: /Complete Step 6/i })).toBeDisabled();
            expect(screen.getByRole("button", { name: /save notes/i })).toBeDisabled();
        });
    });

    describe("Cancel Button", () => {
        it("Cancel button calls cancelModalStepSix when clicked", () => {
            render(<ProcurementTrackerStepSix {...defaultProps} />);

            const button = screen.getByRole("button", { name: /Cancel/i });
            fireEvent.click(button);

            expect(mockCancelModalStepSix).toHaveBeenCalled();
        });

        it("Cancel button is disabled when isDisabled is true", () => {
            const props = { ...defaultProps, isDisabled: true };
            render(<ProcurementTrackerStepSix {...props} />);

            const button = screen.getByRole("button", { name: /Cancel/i });
            expect(button).toBeDisabled();
        });

        it("Cancel button has correct styling classes", () => {
            render(<ProcurementTrackerStepSix {...defaultProps} />);

            const button = screen.getByRole("button", { name: /Cancel/i });
            expect(button).toHaveClass("usa-button--unstyled");
            expect(button).toHaveClass("margin-right-2");
        });
    });

    describe("Button Layout", () => {
        it("buttons are right-aligned with proper spacing", () => {
            render(<ProcurementTrackerStepSix {...defaultProps} />);

            const cancelButton = screen.getByRole("button", { name: /Cancel/i });
            const completeButton = screen.getByRole("button", { name: /Complete Step 6/i });

            expect(cancelButton).toBeInTheDocument();
            expect(completeButton).toBeInTheDocument();
            expect(cancelButton).toHaveClass("margin-right-2");
        });
    });

    describe("Request Award Approval Button", () => {
        it("navigates to award approval page when clicked", () => {
            render(<ProcurementTrackerStepSix {...defaultProps} />);

            const button = screen.getByRole("button", { name: /Request Award Approval/i });
            fireEvent.click(button);

            // The approval page's trail ends with this agreement (route-based fallback before it).
            expect(mockNavigate).toHaveBeenCalledWith("/agreements/123/award-approval", {
                state: buildTrailState("/agreements/123/award-approval", [
                    { label: "Agreements", to: "/agreements" },
                    { label: "Agreement", to: "/agreements/123/procurement-tracker" }
                ])
            });
        });
    });

    describe("Confirmation Modal", () => {
        it("renders confirmation modal when showModal is true", () => {
            useProcurementTrackerStepSix.mockReturnValue({
                ...defaultHookReturn,
                showModal: true,
                modalProps: {
                    heading: "Test Heading",
                    actionButtonText: "Confirm",
                    secondaryButtonText: "Cancel",
                    handleConfirm: vi.fn()
                }
            });

            render(<ProcurementTrackerStepSix {...defaultProps} />);

            expect(screen.getByTestId("confirmation-modal")).toBeInTheDocument();
            expect(screen.getByText("Test Heading")).toBeInTheDocument();
        });

        it("does not render modal when showModal is false", () => {
            render(<ProcurementTrackerStepSix {...defaultProps} />);

            expect(screen.queryByTestId("confirmation-modal")).not.toBeInTheDocument();
        });
    });

    describe("Notes Editing & Save Notes button", () => {
        it("renders the Save Notes button", () => {
            render(<ProcurementTrackerStepSix {...defaultProps} />);

            const saveNotesButton = screen.getByRole("button", { name: /save notes/i });
            expect(saveNotesButton).toBeInTheDocument();
            expect(saveNotesButton).toHaveAttribute("data-cy", "save-notes-button");
        });

        it("renders existing notes from stepSixNotes in the TextArea", () => {
            useProcurementTrackerStepSix.mockReturnValue({
                ...defaultHookReturn,
                isAwardCheckboxChecked: true,
                stepSixNotes: "Previously saved notes"
            });

            render(<ProcurementTrackerStepSix {...defaultProps} />);

            const notesField = screen.getByLabelText(/Notes \(optional\)/i);
            expect(notesField).toHaveValue("Previously saved notes");
            expect(notesField).not.toBeDisabled();
        });

        it("edits existing notes by calling setStepSixNotes when the user types", () => {
            useProcurementTrackerStepSix.mockReturnValue({
                ...defaultHookReturn,
                isAwardCheckboxChecked: true,
                stepSixNotes: "Previously saved notes"
            });

            render(<ProcurementTrackerStepSix {...defaultProps} />);

            const notesField = screen.getByLabelText(/Notes \(optional\)/i);
            fireEvent.change(notesField, { target: { value: "Edited notes" } });

            expect(mockSetStepSixNotes).toHaveBeenCalledWith("Edited notes");
        });

        it("clicking Save Notes calls handleSaveNotes with stepSixData.id", () => {
            useProcurementTrackerStepSix.mockReturnValue({ ...defaultHookReturn, stepSixNotes: "A note" });

            render(<ProcurementTrackerStepSix {...defaultProps} />);

            const saveNotesButton = screen.getByRole("button", { name: /save notes/i });
            fireEvent.click(saveNotesButton);

            expect(mockHandleSaveNotes).toHaveBeenCalledWith(6);
            expect(mockHandleSaveNotes).toHaveBeenCalledTimes(1);
        });

        it("clicking Save Notes does not call handleStepSixComplete", () => {
            render(<ProcurementTrackerStepSix {...defaultProps} />);

            const saveNotesButton = screen.getByRole("button", { name: /save notes/i });
            fireEvent.click(saveNotesButton);

            expect(mockHandleStepSixComplete).not.toHaveBeenCalled();
        });
    });

    describe("COMPLETED State — Edit Notes", () => {
        const completedProps = {
            ...defaultProps,
            stepStatus: "COMPLETED",
            stepSixData: {
                ...defaultProps.stepSixData,
                notes: "Existing notes"
            }
        };

        beforeEach(() => {
            useProcurementTrackerStepSix.mockReturnValue({
                ...defaultHookReturn,
                stepSixNotes: "Existing notes",
                stepSixNotesLabel: "Existing notes"
            });
        });

        it("Edit Notes button is visible when step is in COMPLETED state", () => {
            render(<ProcurementTrackerStepSix {...completedProps} />);

            const editNotesButton = screen.getByRole("button", { name: /edit notes/i });
            expect(editNotesButton).toBeInTheDocument();
            expect(editNotesButton).toHaveAttribute("data-cy", "edit-notes-button");
        });

        it("clicking Edit Notes replaces the notes label with a TextArea populated from stepSixNotes", () => {
            render(<ProcurementTrackerStepSix {...completedProps} />);

            expect(screen.queryByTestId("text-area")).not.toBeInTheDocument();

            fireEvent.click(screen.getByRole("button", { name: /edit notes/i }));

            expect(screen.getByTestId("text-area")).toBeInTheDocument();
            // eslint-disable-next-line testing-library/no-node-access
            const textarea = screen.getByTestId("text-area").querySelector("textarea");
            expect(textarea).toHaveValue("Existing notes");
        });

        it("clicking Cancel makes no API call and exits edit mode", () => {
            render(<ProcurementTrackerStepSix {...completedProps} />);

            fireEvent.click(screen.getByRole("button", { name: /edit notes/i }));
            expect(screen.getByTestId("text-area")).toBeInTheDocument();

            fireEvent.click(screen.getByRole("button", { name: /^cancel$/i }));

            expect(mockHandleSaveNotes).not.toHaveBeenCalled();
            expect(mockResetStepSixNotes).toHaveBeenCalledWith("Existing notes");
            expect(screen.queryByTestId("text-area")).not.toBeInTheDocument();
            expect(screen.getByRole("button", { name: /edit notes/i })).toBeInTheDocument();
        });

        it("clicking Save Notes calls handleSaveNotes with the step id and not handleStepSixComplete", () => {
            mockHandleSaveNotes.mockResolvedValue(undefined);

            render(<ProcurementTrackerStepSix {...completedProps} />);

            fireEvent.click(screen.getByRole("button", { name: /edit notes/i }));
            fireEvent.click(screen.getByRole("button", { name: /save notes/i }));

            expect(mockHandleSaveNotes).toHaveBeenCalledWith(6);
            expect(mockHandleSaveNotes).toHaveBeenCalledTimes(1);
            expect(mockHandleStepSixComplete).not.toHaveBeenCalled();
        });
    });

    describe("Read-Only Mode", () => {
        it("renders read-only completed view when isReadOnly is true and status is COMPLETED", () => {
            useProcurementTrackerStepSix.mockReturnValue({
                ...defaultHookReturn,
                stepSixCompletedByUserName: "John Doe",
                stepSixDateCompletedLabel: "January 15, 2024",
                stepSixNotesLabel: "Award received"
            });

            const props = {
                ...defaultProps,
                stepStatus: "COMPLETED",
                isReadOnly: true
            };
            render(<ProcurementTrackerStepSix {...props} />);

            expect(screen.getByText(/Completed by John Doe/i)).toBeInTheDocument();
            expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
        });

        it("renders the Notes row with 'None' when no note was saved so the row is not silently omitted", () => {
            useProcurementTrackerStepSix.mockReturnValue({
                ...defaultHookReturn,
                stepSixCompletedByUserName: "John Doe",
                stepSixDateCompletedLabel: "January 15, 2024",
                stepSixNotesLabel: ""
            });

            const props = {
                ...defaultProps,
                stepStatus: "COMPLETED",
                isReadOnly: true
            };
            render(<ProcurementTrackerStepSix {...props} />);

            expect(screen.getByText("Notes:")).toBeInTheDocument();
            expect(screen.getByText("None")).toBeInTheDocument();
        });
    });

    describe("Contract mod wording", () => {
        const MOD_TEXT =
            "Once the COR receives the signed award from the Procurement Shop, they will send the award document to the Budget Team, update CLINs as they appear in the award if needed, and check this step as complete. The Budget Team will confirm all entries are correct before changing the agreement to Awarded in OPS, which also moves executing budget lines to obligated status.";

        it.each(["ACTIVE", "COMPLETED"])("shows the mod's instructions on the %s step", (stepStatus) => {
            render(
                <ProcurementTrackerStepSix
                    {...defaultProps}
                    stepStatus={stepStatus}
                    isContractMod={true}
                />
            );

            expect(screen.getByText(MOD_TEXT)).toBeInTheDocument();
            expect(screen.queryByText(/update the Vendor and Vendor Type/)).not.toBeInTheDocument();
        });

        it("keeps the initial award's wording without the flag", () => {
            render(
                <ProcurementTrackerStepSix
                    {...defaultProps}
                    stepStatus="ACTIVE"
                />
            );

            expect(screen.getByText(/update the Vendor and Vendor Type/)).toBeInTheDocument();
            expect(screen.queryByText(MOD_TEXT)).not.toBeInTheDocument();
        });

        it("shows the mod's Target Completion Date hint", () => {
            render(
                <ProcurementTrackerStepSix
                    {...defaultProps}
                    stepStatus="ACTIVE"
                    isContractMod={true}
                />
            );

            expect(screen.getByText("The date you expect this step to be completed (mm/dd/yyyy)")).toBeInTheDocument();
        });

        it("labels the step with its displayed number on an As-Is mod's tracker", () => {
            render(
                <ProcurementTrackerStepSix
                    {...defaultProps}
                    stepStatus="ACTIVE"
                    stepSixData={{ ...defaultProps.stepSixData, approval_requested: true, approval_status: "PENDING" }}
                    isContractMod={true}
                    stepNumber={3}
                />
            );

            expect(screen.getByRole("button", { name: "Complete Step 3" })).toBeInTheDocument();
            expect(
                screen.getByText(
                    "This agreement modification has been submitted for Award Approval. Please complete step 3 below."
                )
            ).toBeInTheDocument();
        });
    });
});
