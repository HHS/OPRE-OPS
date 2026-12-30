import { render, screen, fireEvent } from "@testing-library/react";
import { vi, expect, describe, it, beforeEach } from "vitest";
import ProcurementTrackerStepTwo from "./ProcurementTrackerStepTwo";
import useProcurementTrackerStepTwo from "./ProcurementTrackerStepTwo.hooks";
import DatePicker from "../../../UI/USWDS/DatePicker";

vi.mock("./ProcurementTrackerStepTwo.hooks");
vi.mock("../../../../helpers/utils", async (importOriginal) => {
    const actual = await importOriginal();
    return {
        ...actual,
        getLocalISODate: vi.fn(() => "2024-01-30")
    };
});
vi.mock("../../../UI/Term/TermTag", () => ({
    default: ({ term, description }) => (
        <div data-testid="term-tag">
            <dt>{term}</dt>
            <dd>{description}</dd>
        </div>
    )
}));
vi.mock("../../UsersComboBox", () => ({
    default: ({ label, selectedUser, setSelectedUser, users, className, isDisabled, messages, onChange }) => (
        <div
            data-testid="users-combobox"
            className={className}
        >
            <label>{label}</label>
            <select
                value={selectedUser?.id || ""}
                onChange={(e) => {
                    const selectedId = parseInt(e.target.value);
                    setSelectedUser({ id: selectedId });
                    onChange?.("users", selectedId);
                }}
                data-user-count={users?.length || 0}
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
        <div data-testid="text-area">
            <label htmlFor={name}>{label}</label>
            <textarea
                id={name}
                name={name}
                value={value}
                onChange={(e) => onChange(e, e.target.value)}
                disabled={isDisabled}
                maxLength={maxLength}
                className={className}
            />
        </div>
    )
}));

vi.mock("../../../UI/Modals/ConfirmationModal", () => ({
    default: ({ heading, setShowModal, actionButtonText, secondaryButtonText, handleConfirm }) => (
        <div data-testid="confirmation-modal">
            <h2>{heading}</h2>
            <button onClick={handleConfirm}>{actionButtonText}</button>
            <button onClick={() => setShowModal(false)}>{secondaryButtonText}</button>
        </div>
    )
}));

vi.mock("../../../UI/Alert/SimpleAlert", () => ({
    default: ({ type, heading, message }) => (
        <div
            data-testid="simple-alert"
            data-alert-type={type}
        >
            {heading && <h1>{heading}</h1>}
            <p>{message}</p>
        </div>
    )
}));

describe("ProcurementTrackerStepTwo", () => {
    const mockCancelModalStep2 = vi.fn();
    const mockSetIsPreSolicitationPackageFinalized = vi.fn();
    const mockSetSelectedUser = vi.fn();
    const mockSetTargetCompletionDate = vi.fn();
    const mockSetStep2DateCompleted = vi.fn();
    const mockSetDraftSolicitationDate = vi.fn();
    const mockRunValidate = vi.fn();
    const mockHandleTargetCompletionDateSubmit = vi.fn();
    const mockHandleRevisedTargetDateSubmit = vi.fn();
    const mockValidatorRes = {
        getErrors: vi.fn(() => []),
        hasErrors: vi.fn(() => false)
    };

    const mockSetStep2Notes = vi.fn();
    const mockResetStep2Notes = vi.fn();
    const mockHandleSetCompletedStepNumber = vi.fn();
    const mockHandleSaveNotes = vi.fn();
    const mockHandleStepTwoComplete = vi.fn();

    const mockSetRevisedTargetDate = vi.fn();

    const defaultHookReturn = {
        cancelModalStep2: mockCancelModalStep2,
        isPreSolicitationPackageFinalized: false,
        setIsPreSolicitationPackageFinalized: mockSetIsPreSolicitationPackageFinalized,
        selectedUser: {},
        setSelectedUser: mockSetSelectedUser,
        targetCompletionDate: "",
        setTargetCompletionDate: mockSetTargetCompletionDate,
        draftSolicitationDate: "",
        setDraftSolicitationDate: mockSetDraftSolicitationDate,
        step2CompletedByUserName: "John Doe",
        step2DateCompleted: "",
        setStep2DateCompleted: mockSetStep2DateCompleted,
        step2Notes: "",
        setStep2Notes: mockSetStep2Notes,
        resetStep2Notes: mockResetStep2Notes,
        step2NotesLabel: "Test notes",
        runValidate: mockRunValidate,
        validatorRes: mockValidatorRes,
        step2DateCompletedLabel: "January 15, 2024",
        step2TargetCompletionDateLabel: "January 30, 2024",
        step2DraftSolicitationDateLabel: "February 1, 2024",
        MemoizedDatePicker: DatePicker,
        handleTargetCompletionDateSubmit: mockHandleTargetCompletionDateSubmit,
        handleRevisedTargetDateSubmit: mockHandleRevisedTargetDateSubmit,
        isPastDue: false,
        revisedTargetDate: "",
        setRevisedTargetDate: mockSetRevisedTargetDate,
        handleSaveNotes: mockHandleSaveNotes,
        handleStepTwoComplete: mockHandleStepTwoComplete,
        isStepPatchInFlight: false
    };

    const mockStepData = { id: 1 };

    const mockAllUsers = [
        { id: 123, full_name: "John Doe", email: "john@example.com" },
        { id: 456, full_name: "Jane Smith", email: "jane@example.com" }
    ];

    beforeEach(() => {
        vi.clearAllMocks();
        useProcurementTrackerStepTwo.mockReturnValue(defaultHookReturn);
    });

    describe("PENDING State Rendering", () => {
        it("renders all form fields: Target Completion Date, Task Completed By, Date Completed", () => {
            render(
                <ProcurementTrackerStepTwo
                    stepStatus="PENDING"
                    stepTwoData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                    handleSetCompletedStepNumber={mockHandleSetCompletedStepNumber}
                />
            );

            expect(screen.getByText("Target Completion Date")).toBeInTheDocument();
            expect(screen.getByText("Task Completed By")).toBeInTheDocument();
            expect(screen.getByText("Date Completed")).toBeInTheDocument();
        });

        it("renders instructional paragraph", () => {
            render(
                <ProcurementTrackerStepTwo
                    stepStatus="PENDING"
                    stepTwoData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                    handleSetCompletedStepNumber={mockHandleSetCompletedStepNumber}
                />
            );

            expect(
                screen.getByText(/Edit the pre-solicitation package in collaboration with the Procurement Shop/i)
            ).toBeInTheDocument();
        });

        it("Target Completion Date has correct props", () => {
            render(
                <ProcurementTrackerStepTwo
                    stepStatus="PENDING"
                    stepTwoData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                    handleSetCompletedStepNumber={mockHandleSetCompletedStepNumber}
                />
            );

            const datePickers = screen.getAllByTestId("date-picker");
            const targetDatePicker = datePickers.find(
                (picker) => picker.getAttribute("data-picker-id") === "target-completion-date"
            );

            expect(targetDatePicker).toBeInTheDocument();
            expect(screen.getByText("Target Completion Date")).toBeInTheDocument();
        });

        it("Date Completed has correct props (label, hint, maxDate)", () => {
            render(
                <ProcurementTrackerStepTwo
                    stepStatus="PENDING"
                    stepTwoData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                    handleSetCompletedStepNumber={mockHandleSetCompletedStepNumber}
                />
            );

            const datePickers = screen.getAllByTestId("date-picker");
            const dateCompletedPicker = datePickers.find(
                (picker) => picker.getAttribute("data-picker-id") === "step-2-date-completed"
            );

            expect(dateCompletedPicker).toBeInTheDocument();
            expect(screen.getByText("Date Completed")).toBeInTheDocument();
            expect(screen.getAllByText("mm/dd/yyyy").length).toBeGreaterThan(0);

            // eslint-disable-next-line testing-library/no-node-access
            const dateInput = dateCompletedPicker.querySelector("input");
            expect(dateInput).toHaveAttribute("data-max-date");
        });

        it("UsersComboBox has correct props", () => {
            render(
                <ProcurementTrackerStepTwo
                    stepStatus="PENDING"
                    stepTwoData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                    handleSetCompletedStepNumber={mockHandleSetCompletedStepNumber}
                />
            );

            expect(screen.getByText("Task Completed By")).toBeInTheDocument();
            const comboBox = screen.getByTestId("users-combobox");
            expect(comboBox).toHaveClass("width-card-lg", "margin-top-5");
        });
    });

    describe("PENDING State User Interactions", () => {
        it("Target Completion Date calls setTargetCompletionDate on change", () => {
            render(
                <ProcurementTrackerStepTwo
                    stepStatus="PENDING"
                    stepTwoData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                    handleSetCompletedStepNumber={mockHandleSetCompletedStepNumber}
                />
            );

            const datePickers = screen.getAllByTestId("date-picker");
            const targetDatePicker = datePickers.find(
                (picker) => picker.getAttribute("data-picker-id") === "target-completion-date"
            );
            // eslint-disable-next-line testing-library/no-node-access
            const dateInput = targetDatePicker.querySelector("input");

            fireEvent.change(dateInput, { target: { value: "2024-03-20" } });

            expect(mockSetTargetCompletionDate).toHaveBeenCalledWith("2024-03-20");
        });

        it("Date Completed calls runValidate and setStep2DateCompleted on change", () => {
            render(
                <ProcurementTrackerStepTwo
                    stepStatus="PENDING"
                    stepTwoData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                    handleSetCompletedStepNumber={mockHandleSetCompletedStepNumber}
                />
            );

            const datePickers = screen.getAllByTestId("date-picker");
            const dateCompletedPicker = datePickers.find(
                (picker) => picker.getAttribute("data-picker-id") === "step-2-date-completed"
            );
            // eslint-disable-next-line testing-library/no-node-access
            const dateInput = dateCompletedPicker.querySelector("input");

            fireEvent.change(dateInput, { target: { value: "2024-03-20" } });

            expect(mockRunValidate).toHaveBeenCalledWith("dateCompleted", "2024-03-20");
            expect(mockSetStep2DateCompleted).toHaveBeenCalledWith("2024-03-20");
        });

        it("UsersComboBox calls setSelectedUser when user selected", () => {
            render(
                <ProcurementTrackerStepTwo
                    stepStatus="PENDING"
                    stepTwoData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                    handleSetCompletedStepNumber={mockHandleSetCompletedStepNumber}
                />
            );

            // eslint-disable-next-line testing-library/no-node-access
            const select = screen.getByTestId("users-combobox").querySelector("select");
            fireEvent.change(select, { target: { value: "123" } });

            expect(mockSetSelectedUser).toHaveBeenCalledWith({ id: 123 });
        });

        it("UsersComboBox calls runValidate when user selected", () => {
            render(
                <ProcurementTrackerStepTwo
                    stepStatus="PENDING"
                    stepTwoData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                    handleSetCompletedStepNumber={mockHandleSetCompletedStepNumber}
                />
            );

            // eslint-disable-next-line testing-library/no-node-access
            const select = screen.getByTestId("users-combobox").querySelector("select");
            fireEvent.change(select, { target: { value: "456" } });

            expect(mockRunValidate).toHaveBeenCalledWith("users", 456);
        });
    });

    describe("ACTIVE State Rendering", () => {
        it("renders all form fields in ACTIVE state", () => {
            render(
                <ProcurementTrackerStepTwo
                    stepStatus="ACTIVE"
                    stepTwoData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                    isActiveStep={true}
                    handleSetCompletedStepNumber={mockHandleSetCompletedStepNumber}
                />
            );

            expect(screen.getByText("Target Completion Date")).toBeInTheDocument();
            expect(screen.getByText("Task Completed By")).toBeInTheDocument();
            expect(screen.getByText("Date Completed")).toBeInTheDocument();
        });

        it("form fields are disabled until package is finalized in ACTIVE state", () => {
            render(
                <ProcurementTrackerStepTwo
                    stepStatus="ACTIVE"
                    stepTwoData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                    isActiveStep={true}
                    handleSetCompletedStepNumber={mockHandleSetCompletedStepNumber}
                />
            );

            const datePickers = screen.getAllByTestId("date-picker");
            const targetDatePicker = datePickers.find(
                (picker) => picker.getAttribute("data-picker-id") === "target-completion-date"
            );
            const completedDatePicker = datePickers.find(
                (picker) => picker.getAttribute("data-picker-id") === "step-2-date-completed"
            );

            // eslint-disable-next-line testing-library/no-node-access
            const select = screen.getByTestId("users-combobox").querySelector("select");
            // eslint-disable-next-line testing-library/no-node-access
            const targetInput = targetDatePicker.querySelector("input");
            // eslint-disable-next-line testing-library/no-node-access
            const completedInput = completedDatePicker.querySelector("input");
            // eslint-disable-next-line testing-library/no-node-access
            const notesInput = screen.getByTestId("text-area").querySelector("textarea");
            const checkbox = screen.getByRole("checkbox");
            const saveButton = screen.getByRole("button", { name: /^save$/i });
            // const cancelButton = screen.getByRole("button", { name: /cancel/i });

            expect(checkbox).not.toBeDisabled();
            expect(select).toBeDisabled();
            expect(targetInput).not.toBeDisabled();
            expect(completedInput).toBeDisabled();
            expect(notesInput).not.toBeDisabled(); // Notes remain editable regardless of checkbox state
            expect(saveButton).toBeDisabled(); // Save button disabled when no target date entered
        });

        it("form fields are interactive when package is finalized in ACTIVE state", () => {
            useProcurementTrackerStepTwo.mockReturnValue({
                ...defaultHookReturn,
                isPreSolicitationPackageFinalized: true,
                targetCompletionDate: "2024-03-20"
            });

            render(
                <ProcurementTrackerStepTwo
                    stepStatus="ACTIVE"
                    stepTwoData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                    isActiveStep={true}
                    handleSetCompletedStepNumber={mockHandleSetCompletedStepNumber}
                />
            );

            const datePickers = screen.getAllByTestId("date-picker");
            const targetDatePicker = datePickers.find(
                (picker) => picker.getAttribute("data-picker-id") === "target-completion-date"
            );
            const completedDatePicker = datePickers.find(
                (picker) => picker.getAttribute("data-picker-id") === "step-2-date-completed"
            );

            // eslint-disable-next-line testing-library/no-node-access
            const select = screen.getByTestId("users-combobox").querySelector("select");
            // eslint-disable-next-line testing-library/no-node-access
            const targetInput = targetDatePicker.querySelector("input");
            // eslint-disable-next-line testing-library/no-node-access
            const completedInput = completedDatePicker.querySelector("input");
            // eslint-disable-next-line testing-library/no-node-access
            const notesInput = screen.getByTestId("text-area").querySelector("textarea");
            const checkbox = screen.getByRole("checkbox");
            const saveButton = screen.getByRole("button", { name: /^save$/i });
            const cancelButton = screen.getByRole("button", { name: /cancel/i });

            expect(checkbox).not.toBeDisabled();
            expect(select).not.toBeDisabled();
            expect(targetInput).not.toBeDisabled();
            expect(completedInput).not.toBeDisabled();
            expect(notesInput).not.toBeDisabled();
            expect(saveButton).not.toBeDisabled();
            expect(cancelButton).not.toBeDisabled();
        });

        it("calls cancelStepTwo when cancel button is clicked", () => {
            useProcurementTrackerStepTwo.mockReturnValue({
                ...defaultHookReturn,
                isPreSolicitationPackageFinalized: true,
                targetCompletionDate: "2024-03-20"
            });

            render(
                <ProcurementTrackerStepTwo
                    stepStatus="ACTIVE"
                    stepTwoData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                    isActiveStep={true}
                    handleSetCompletedStepNumber={mockHandleSetCompletedStepNumber}
                />
            );

            fireEvent.click(screen.getByRole("button", { name: /cancel/i }));
            expect(mockCancelModalStep2).toHaveBeenCalledTimes(1);
        });
    });

    describe("Undefined stepTwoData guard", () => {
        it("buttons are disabled when stepTwoData is undefined", () => {
            useProcurementTrackerStepTwo.mockReturnValue({
                ...defaultHookReturn,
                isPreSolicitationPackageFinalized: true,
                targetCompletionDate: "2024-03-20"
            });

            render(
                <ProcurementTrackerStepTwo
                    stepStatus="ACTIVE"
                    stepTwoData={undefined}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                    isActiveStep={true}
                    handleSetCompletedStepNumber={mockHandleSetCompletedStepNumber}
                />
            );

            const saveButton = screen.getByRole("button", { name: /^save$/i });
            const completeButton = screen.getByRole("button", { name: /complete step 2/i });

            expect(saveButton).toBeDisabled();
            expect(completeButton).toBeDisabled();
        });
    });

    describe("COMPLETED State Rendering", () => {
        it("renders read-only display with instructional paragraph", () => {
            render(
                <ProcurementTrackerStepTwo
                    stepStatus="COMPLETED"
                    stepTwoData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                    handleSetCompletedStepNumber={mockHandleSetCompletedStepNumber}
                />
            );

            expect(
                screen.getByText(/Edit the pre-solicitation package in collaboration with the Procurement Shop/i)
            ).toBeInTheDocument();
        });

        it("shows TermTag components (Target Completion Date, Completed By, Date Completed, Draft Solicitation Date)", () => {
            render(
                <ProcurementTrackerStepTwo
                    stepStatus="COMPLETED"
                    stepTwoData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                    handleSetCompletedStepNumber={mockHandleSetCompletedStepNumber}
                />
            );

            const termTags = screen.getAllByTestId("term-tag");
            expect(termTags).toHaveLength(4);
        });

        it("displays formatted user name from step2CompletedByUserName", () => {
            render(
                <ProcurementTrackerStepTwo
                    stepStatus="COMPLETED"
                    stepTwoData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                    handleSetCompletedStepNumber={mockHandleSetCompletedStepNumber}
                />
            );

            expect(screen.getByText("Completed By")).toBeInTheDocument();
            expect(screen.getByText("John Doe")).toBeInTheDocument();
        });

        it("displays formatted date from step2DateCompletedLabel", () => {
            render(
                <ProcurementTrackerStepTwo
                    stepStatus="COMPLETED"
                    stepTwoData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                    handleSetCompletedStepNumber={mockHandleSetCompletedStepNumber}
                />
            );

            expect(screen.getByText("Date Completed")).toBeInTheDocument();
            expect(screen.getByText("January 15, 2024")).toBeInTheDocument();
        });
    });

    describe("COMPLETED State Validation", () => {
        it("does not render form controls (date pickers, combobox, buttons)", () => {
            render(
                <ProcurementTrackerStepTwo
                    stepStatus="COMPLETED"
                    stepTwoData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                    handleSetCompletedStepNumber={mockHandleSetCompletedStepNumber}
                />
            );

            expect(screen.queryByTestId("users-combobox")).not.toBeInTheDocument();
            expect(screen.queryByTestId("date-picker")).not.toBeInTheDocument();
            expect(screen.queryByRole("button", { name: /save/i })).not.toBeInTheDocument();
        });
    });

    describe("Validation Display", () => {
        it("displays validation errors for Date Completed", () => {
            const mockValidatorResWithErrors = {
                getErrors: vi.fn((field) => {
                    if (field === "dateCompleted") {
                        return ["Date must be MM/DD/YYYY"];
                    }
                    return [];
                }),
                hasErrors: vi.fn(() => false)
            };

            useProcurementTrackerStepTwo.mockReturnValue({
                ...defaultHookReturn,
                validatorRes: mockValidatorResWithErrors
            });

            render(
                <ProcurementTrackerStepTwo
                    stepStatus="PENDING"
                    stepTwoData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                    handleSetCompletedStepNumber={mockHandleSetCompletedStepNumber}
                />
            );

            expect(screen.getByText("Date must be MM/DD/YYYY")).toBeInTheDocument();
        });

        it("displays validation errors for users", () => {
            const mockValidatorResWithErrors = {
                getErrors: vi.fn((field) => {
                    if (field === "users") {
                        return ["This is required information"];
                    }
                    return [];
                }),
                hasErrors: vi.fn(() => false)
            };

            useProcurementTrackerStepTwo.mockReturnValue({
                ...defaultHookReturn,
                validatorRes: mockValidatorResWithErrors
            });

            render(
                <ProcurementTrackerStepTwo
                    stepStatus="PENDING"
                    stepTwoData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                    handleSetCompletedStepNumber={mockHandleSetCompletedStepNumber}
                />
            );

            expect(screen.getByText("This is required information")).toBeInTheDocument();
        });
    });

    describe("Inactive Tracker", () => {
        it("disables pending form controls when there is no active tracker", () => {
            render(
                <ProcurementTrackerStepTwo
                    stepStatus="PENDING"
                    stepTwoData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={true}
                    isActiveStep={false}
                    handleSetCompletedStepNumber={mockHandleSetCompletedStepNumber}
                />
            );

            // eslint-disable-next-line testing-library/no-node-access
            const usersSelect = screen.getByTestId("users-combobox").querySelector("select");
            const datePickers = screen.getAllByTestId("date-picker");
            const targetDatePicker = datePickers.find(
                (picker) => picker.getAttribute("data-picker-id") === "target-completion-date"
            );
            const completedDatePicker = datePickers.find(
                (picker) => picker.getAttribute("data-picker-id") === "step-2-date-completed"
            );
            // eslint-disable-next-line testing-library/no-node-access
            const targetInput = targetDatePicker.querySelector("input");
            // eslint-disable-next-line testing-library/no-node-access
            const completedInput = completedDatePicker.querySelector("input");
            // eslint-disable-next-line testing-library/no-node-access
            const notesInput = screen.getByTestId("text-area").querySelector("textarea");
            const checkbox = screen.getByRole("checkbox");
            const saveButton = screen.getByRole("button", { name: /^save$/i });

            expect(checkbox).toBeDisabled();
            expect(usersSelect).toBeDisabled();
            expect(targetInput).toBeDisabled();
            expect(completedInput).toBeDisabled();
            expect(notesInput).toBeDisabled();
            expect(saveButton).toBeDisabled();
        });
    });

    describe("Edge Cases", () => {
        it("handles undefined stepData gracefully", () => {
            render(
                <ProcurementTrackerStepTwo
                    stepStatus="PENDING"
                    stepTwoData={undefined}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                    handleSetCompletedStepNumber={mockHandleSetCompletedStepNumber}
                />
            );

            expect(screen.getByText("Target Completion Date")).toBeInTheDocument();
        });

        it("renders correctly when stepStatus is neither PENDING, ACTIVE, nor COMPLETED", () => {
            render(
                <ProcurementTrackerStepTwo
                    stepStatus="SKIPPED"
                    stepTwoData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                    handleSetCompletedStepNumber={mockHandleSetCompletedStepNumber}
                />
            );

            expect(screen.queryByText("Target Completion Date")).not.toBeInTheDocument();
            expect(screen.queryByTestId("term-tag")).not.toBeInTheDocument();
        });

        it("handles empty authorizedUsers array", () => {
            render(
                <ProcurementTrackerStepTwo
                    stepStatus="PENDING"
                    stepTwoData={mockStepData}
                    authorizedUsers={[]}
                    isDisabled={false}
                    handleSetCompletedStepNumber={mockHandleSetCompletedStepNumber}
                />
            );

            // eslint-disable-next-line testing-library/no-node-access
            const select = screen.getByTestId("users-combobox").querySelector("select");
            expect(select).toHaveAttribute("data-user-count", "0");
        });
    });

    describe("Accessibility", () => {
        it("fieldset wraps PENDING state form elements", () => {
            render(
                <ProcurementTrackerStepTwo
                    stepStatus="PENDING"
                    stepTwoData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                    handleSetCompletedStepNumber={mockHandleSetCompletedStepNumber}
                />
            );

            const fieldset = screen.getByRole("group");
            expect(fieldset).toBeInTheDocument();
            expect(fieldset.tagName).toBe("FIELDSET");
        });

        it("definition list structure correct in COMPLETED state", () => {
            const { container } = render(
                <ProcurementTrackerStepTwo
                    stepStatus="COMPLETED"
                    stepTwoData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                    handleSetCompletedStepNumber={mockHandleSetCompletedStepNumber}
                />
            );

            // eslint-disable-next-line testing-library/no-node-access, testing-library/no-container
            const dl = container.querySelector("dl");
            expect(dl).toBeInTheDocument();
            expect(dl.tagName).toBe("DL");
        });
    });

    it("renders TextArea for notes in PENDING state", () => {
        render(
            <ProcurementTrackerStepTwo
                stepStatus="PENDING"
                stepTwoData={mockStepData}
                authorizedUsers={mockAllUsers}
                isDisabled={false}
            />
        );

        expect(screen.getByTestId("text-area")).toBeInTheDocument();
        expect(screen.getByText("Notes (optional)")).toBeInTheDocument();
    });

    it("TextArea has correct maxLength of 750", () => {
        render(
            <ProcurementTrackerStepTwo
                stepStatus="PENDING"
                stepTwoData={mockStepData}
                authorizedUsers={mockAllUsers}
                isDisabled={false}
            />
        );

        // eslint-disable-next-line testing-library/no-node-access
        const textarea = screen.getByTestId("text-area").querySelector("textarea");
        expect(textarea).toHaveAttribute("maxLength", "750");
    });

    it("displays notes in COMPLETED state with correct styling", () => {
        const mockCompletedStepData = {
            ...mockStepData,
            notes: "Test notes for step two"
        };

        useProcurementTrackerStepTwo.mockReturnValue({
            ...defaultHookReturn,
            step2Notes: "Test notes for step two",
            step2NotesLabel: "Test notes for step two"
        });

        render(
            <ProcurementTrackerStepTwo
                stepStatus="COMPLETED"
                stepTwoData={mockCompletedStepData}
                authorizedUsers={mockAllUsers}
                isDisabled={false}
            />
        );

        expect(screen.getByText("Notes")).toBeInTheDocument();
        expect(screen.getByText("Test notes for step two")).toBeInTheDocument();

        const label = screen.getByText("Notes");
        expect(label.tagName).toBe("DT");
        expect(label).toHaveClass("margin-0", "text-base-dark", "margin-top-3");

        // The note text sits inline with the Edit Notes button.
        expect(screen.getByRole("button", { name: /edit notes/i })).toBeInTheDocument();
    });

    it("handles empty notes in COMPLETED state", () => {
        const mockCompletedStepData = {
            ...mockStepData,
            notes: ""
        };

        useProcurementTrackerStepTwo.mockReturnValue({
            ...defaultHookReturn,
            step2NotesLabel: ""
        });

        render(
            <ProcurementTrackerStepTwo
                stepStatus="COMPLETED"
                stepTwoData={mockCompletedStepData}
                authorizedUsers={mockAllUsers}
                isDisabled={false}
            />
        );

        expect(screen.getByText("Notes")).toBeInTheDocument();
        expect(screen.getByText("None")).toBeInTheDocument();
    });

    describe("Target Completion Date Save Button", () => {
        it("calls handleTargetCompletionDateSubmit with stepId when clicked", () => {
            useProcurementTrackerStepTwo.mockReturnValue({
                ...defaultHookReturn,
                targetCompletionDate: "2024-03-20"
            });

            render(
                <ProcurementTrackerStepTwo
                    stepStatus="PENDING"
                    stepTwoData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                    handleSetCompletedStepNumber={mockHandleSetCompletedStepNumber}
                />
            );

            const saveButton = screen.getByRole("button", { name: /^save$/i });
            fireEvent.click(saveButton);

            expect(mockHandleTargetCompletionDateSubmit).toHaveBeenCalledWith(1);
        });

        it("save button is disabled when target date is empty", () => {
            useProcurementTrackerStepTwo.mockReturnValue({
                ...defaultHookReturn,
                targetCompletionDate: ""
            });

            render(
                <ProcurementTrackerStepTwo
                    stepStatus="PENDING"
                    stepTwoData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                    handleSetCompletedStepNumber={mockHandleSetCompletedStepNumber}
                />
            );

            const saveButton = screen.getByRole("button", { name: /^save$/i });
            expect(saveButton).toBeDisabled();
        });

        it("save button is disabled when validation errors exist", () => {
            const mockValidatorResWithErrors = {
                getErrors: vi.fn(() => []),
                hasErrors: vi.fn((field) => {
                    if (field === "targetCompletionDate") {
                        return true;
                    }
                    return false;
                })
            };

            useProcurementTrackerStepTwo.mockReturnValue({
                ...defaultHookReturn,
                targetCompletionDate: "invalid-date",
                validatorRes: mockValidatorResWithErrors
            });

            render(
                <ProcurementTrackerStepTwo
                    stepStatus="PENDING"
                    stepTwoData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                    handleSetCompletedStepNumber={mockHandleSetCompletedStepNumber}
                />
            );

            const saveButton = screen.getByRole("button", { name: /^save$/i });
            expect(saveButton).toBeDisabled();
        });
    });

    describe("Modal Integration", () => {
        it("renders ConfirmationModal when showModal is true", () => {
            useProcurementTrackerStepTwo.mockReturnValue({
                ...defaultHookReturn,
                showModal: true,
                modalProps: {
                    heading: "Are you sure you want to cancel this task? Your input will not be saved.",
                    actionButtonText: "Cancel Task",
                    secondaryButtonText: "Continue Editing",
                    handleConfirm: vi.fn()
                }
            });

            render(
                <ProcurementTrackerStepTwo
                    stepStatus="PENDING"
                    stepTwoData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                    handleSetCompletedStepNumber={mockHandleSetCompletedStepNumber}
                />
            );

            // ConfirmationModal is rendered - check for the heading text
            expect(screen.getByText(/Are you sure you want to cancel this task/i)).toBeInTheDocument();
        });

        it("does not render ConfirmationModal when showModal is false", () => {
            useProcurementTrackerStepTwo.mockReturnValue({
                ...defaultHookReturn,
                showModal: false
            });

            render(
                <ProcurementTrackerStepTwo
                    stepStatus="PENDING"
                    stepTwoData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                    handleSetCompletedStepNumber={mockHandleSetCompletedStepNumber}
                />
            );

            expect(screen.queryByText(/Are you sure you want to cancel this task/i)).not.toBeInTheDocument();
        });
    });

    describe("Draft Solicitation Date Field", () => {
        it("renders DatePicker for draft solicitation date in PENDING state", () => {
            render(
                <ProcurementTrackerStepTwo
                    stepStatus="PENDING"
                    stepTwoData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                    handleSetCompletedStepNumber={mockHandleSetCompletedStepNumber}
                />
            );

            const datePickers = screen.getAllByTestId("date-picker");
            const draftSolicitationPicker = datePickers.find(
                (picker) => picker.getAttribute("data-picker-id") === "step-2-draft-solicitation-date"
            );

            expect(draftSolicitationPicker).toBeInTheDocument();
            expect(screen.getByText("Draft Solicitation Date (optional)")).toBeInTheDocument();
        });

        it("draft solicitation date field calls setDraftSolicitationDate and runValidate on change", () => {
            render(
                <ProcurementTrackerStepTwo
                    stepStatus="PENDING"
                    stepTwoData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                    handleSetCompletedStepNumber={mockHandleSetCompletedStepNumber}
                />
            );

            const datePickers = screen.getAllByTestId("date-picker");
            const draftSolicitationPicker = datePickers.find(
                (picker) => picker.getAttribute("data-picker-id") === "step-2-draft-solicitation-date"
            );
            // eslint-disable-next-line testing-library/no-node-access
            const dateInput = draftSolicitationPicker.querySelector("input");

            fireEvent.change(dateInput, { target: { value: "2024-05-01" } });

            expect(mockRunValidate).toHaveBeenCalledWith("draftSolicitationDate", "2024-05-01");
            expect(mockSetDraftSolicitationDate).toHaveBeenCalledWith("2024-05-01");
        });
    });

    describe("Past Due Warning and Revised Date", () => {
        it("does not show warning when step is completed", () => {
            useProcurementTrackerStepTwo.mockReturnValue({
                ...defaultHookReturn,
                isPastDue: true
            });

            render(
                <ProcurementTrackerStepTwo
                    stepStatus="COMPLETED"
                    stepTwoData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                    handleSetCompletedStepNumber={mockHandleSetCompletedStepNumber}
                />
            );

            expect(screen.queryByTestId("simple-alert")).not.toBeInTheDocument();
            expect(screen.queryByText("Revised Target Completion Date")).not.toBeInTheDocument();
        });

        it("does not show warning when not past due", () => {
            useProcurementTrackerStepTwo.mockReturnValue({
                ...defaultHookReturn,
                isPastDue: false
            });

            render(
                <ProcurementTrackerStepTwo
                    stepStatus="PENDING"
                    stepTwoData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                    handleSetCompletedStepNumber={mockHandleSetCompletedStepNumber}
                />
            );

            expect(screen.queryByTestId("simple-alert")).not.toBeInTheDocument();
            expect(screen.queryByText("Revised Target Completion Date")).not.toBeInTheDocument();
        });

        it("shows warning banner when past due and pending", () => {
            useProcurementTrackerStepTwo.mockReturnValue({
                ...defaultHookReturn,
                isPastDue: true
            });

            render(
                <ProcurementTrackerStepTwo
                    stepStatus="PENDING"
                    stepTwoData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                    handleSetCompletedStepNumber={mockHandleSetCompletedStepNumber}
                />
            );

            const alert = screen.getByTestId("simple-alert");
            expect(alert).toBeInTheDocument();
            expect(alert).toHaveAttribute("data-alert-type", "warning");
            expect(
                screen.getByText("The Target Completion Date is past due. Please enter a Revised Target Date below.")
            ).toBeInTheDocument();
        });

        it("shows revised target date field when past due", () => {
            useProcurementTrackerStepTwo.mockReturnValue({
                ...defaultHookReturn,
                isPastDue: true
            });

            render(
                <ProcurementTrackerStepTwo
                    stepStatus="PENDING"
                    stepTwoData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                    handleSetCompletedStepNumber={mockHandleSetCompletedStepNumber}
                />
            );

            expect(screen.getByText("Revised Target Completion Date")).toBeInTheDocument();

            const datePickers = screen.getAllByTestId("date-picker");
            const revisedDatePicker = datePickers.find(
                (picker) => picker.getAttribute("data-picker-id") === "revised-target-date"
            );

            expect(revisedDatePicker).toBeInTheDocument();
        });

        it("revised date field calls setRevisedTargetDate and runValidate on change", () => {
            useProcurementTrackerStepTwo.mockReturnValue({
                ...defaultHookReturn,
                isPastDue: true
            });

            render(
                <ProcurementTrackerStepTwo
                    stepStatus="PENDING"
                    stepTwoData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                    handleSetCompletedStepNumber={mockHandleSetCompletedStepNumber}
                />
            );

            const datePickers = screen.getAllByTestId("date-picker");
            const revisedDatePicker = datePickers.find(
                (picker) => picker.getAttribute("data-picker-id") === "revised-target-date"
            );
            // eslint-disable-next-line testing-library/no-node-access
            const dateInput = revisedDatePicker.querySelector("input");

            fireEvent.change(dateInput, { target: { value: "03/25/2024" } });

            expect(mockRunValidate).toHaveBeenCalledWith("revisedTargetDate", "03/25/2024");
            expect(mockSetRevisedTargetDate).toHaveBeenCalledWith("03/25/2024");
        });

        it("revised date field has minDate set to today", () => {
            useProcurementTrackerStepTwo.mockReturnValue({
                ...defaultHookReturn,
                isPastDue: true
            });

            render(
                <ProcurementTrackerStepTwo
                    stepStatus="PENDING"
                    stepTwoData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                    handleSetCompletedStepNumber={mockHandleSetCompletedStepNumber}
                />
            );

            const datePickers = screen.getAllByTestId("date-picker");
            const revisedDatePicker = datePickers.find(
                (picker) => picker.getAttribute("data-picker-id") === "revised-target-date"
            );
            // eslint-disable-next-line testing-library/no-node-access
            const dateInput = revisedDatePicker.querySelector("input");

            expect(dateInput).toHaveAttribute("data-min-date", "2024-01-30");
        });

        it("revised date field displays validation errors", () => {
            const mockValidatorResWithErrors = {
                getErrors: vi.fn((field) => {
                    if (field === "revisedTargetDate") {
                        return ["Date must be today or later"];
                    }
                    return [];
                }),
                hasErrors: vi.fn(() => false)
            };

            useProcurementTrackerStepTwo.mockReturnValue({
                ...defaultHookReturn,
                isPastDue: true,
                validatorRes: mockValidatorResWithErrors
            });

            render(
                <ProcurementTrackerStepTwo
                    stepStatus="PENDING"
                    stepTwoData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                    handleSetCompletedStepNumber={mockHandleSetCompletedStepNumber}
                />
            );

            expect(screen.getByText("Date must be today or later")).toBeInTheDocument();
        });

        it("revised date field respects isDisabled prop", () => {
            useProcurementTrackerStepTwo.mockReturnValue({
                ...defaultHookReturn,
                isPastDue: true
            });

            render(
                <ProcurementTrackerStepTwo
                    stepStatus="PENDING"
                    stepTwoData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={true}
                    handleSetCompletedStepNumber={mockHandleSetCompletedStepNumber}
                />
            );

            const datePickers = screen.getAllByTestId("date-picker");
            const revisedDatePicker = datePickers.find(
                (picker) => picker.getAttribute("data-picker-id") === "revised-target-date"
            );
            // eslint-disable-next-line testing-library/no-node-access
            const dateInput = revisedDatePicker.querySelector("input");

            expect(dateInput).toBeDisabled();
        });
    });

    describe("Notes Editing & Save Notes button", () => {
        it("renders the Save Notes button", () => {
            render(
                <ProcurementTrackerStepTwo
                    stepStatus="PENDING"
                    stepTwoData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                    handleSetCompletedStepNumber={mockHandleSetCompletedStepNumber}
                />
            );

            const saveNotesButton = screen.getByRole("button", { name: /save notes/i });
            expect(saveNotesButton).toBeInTheDocument();
            expect(saveNotesButton).toHaveAttribute("data-cy", "save-notes-button");
        });

        it("TextArea is enabled regardless of checkbox state", () => {
            useProcurementTrackerStepTwo.mockReturnValue({
                ...defaultHookReturn,
                isPreSolicitationPackageFinalized: false
            });

            render(
                <ProcurementTrackerStepTwo
                    stepStatus="PENDING"
                    stepTwoData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                    handleSetCompletedStepNumber={mockHandleSetCompletedStepNumber}
                />
            );

            // eslint-disable-next-line testing-library/no-node-access
            const textarea = screen.getByTestId("text-area").querySelector("textarea");
            expect(textarea).not.toBeDisabled();
        });

        it("renders existing notes from step2Notes in the TextArea after clicking Edit Notes", () => {
            useProcurementTrackerStepTwo.mockReturnValue({
                ...defaultHookReturn,
                step2Notes: "Previously saved notes"
            });

            render(
                <ProcurementTrackerStepTwo
                    stepStatus="PENDING"
                    stepTwoData={{ id: 1, notes: "Previously saved notes" }}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                    handleSetCompletedStepNumber={mockHandleSetCompletedStepNumber}
                />
            );

            // With a saved note the editor starts in read mode.
            fireEvent.click(screen.getByRole("button", { name: /edit notes/i }));

            // eslint-disable-next-line testing-library/no-node-access
            const textarea = screen.getByTestId("text-area").querySelector("textarea");
            expect(textarea).toHaveValue("Previously saved notes");
            expect(textarea).not.toBeDisabled();
        });

        it("edits existing notes by calling setStep2Notes when the user types", () => {
            useProcurementTrackerStepTwo.mockReturnValue({
                ...defaultHookReturn,
                step2Notes: "Previously saved notes"
            });

            render(
                <ProcurementTrackerStepTwo
                    stepStatus="PENDING"
                    stepTwoData={{ id: 1, notes: "Previously saved notes" }}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                    handleSetCompletedStepNumber={mockHandleSetCompletedStepNumber}
                />
            );

            fireEvent.click(screen.getByRole("button", { name: /edit notes/i }));

            // eslint-disable-next-line testing-library/no-node-access
            const textarea = screen.getByTestId("text-area").querySelector("textarea");
            fireEvent.change(textarea, { target: { value: "Edited notes" } });

            expect(mockSetStep2Notes).toHaveBeenCalledWith("Edited notes");
        });

        it("clicking Save Notes calls handleSaveNotes with stepTwoData.id", () => {
            useProcurementTrackerStepTwo.mockReturnValue({
                ...defaultHookReturn,
                step2Notes: "A note"
            });

            render(
                <ProcurementTrackerStepTwo
                    stepStatus="PENDING"
                    stepTwoData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                    handleSetCompletedStepNumber={mockHandleSetCompletedStepNumber}
                />
            );

            const saveNotesButton = screen.getByRole("button", { name: /save notes/i });
            fireEvent.click(saveNotesButton);

            expect(mockHandleSaveNotes).toHaveBeenCalledWith(1);
            expect(mockHandleSaveNotes).toHaveBeenCalledTimes(1);
        });

        it("clicking Save Notes does not call handleStepTwoComplete", () => {
            useProcurementTrackerStepTwo.mockReturnValue({
                ...defaultHookReturn,
                step2Notes: "A note"
            });

            render(
                <ProcurementTrackerStepTwo
                    stepStatus="PENDING"
                    stepTwoData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                    handleSetCompletedStepNumber={mockHandleSetCompletedStepNumber}
                />
            );

            const saveNotesButton = screen.getByRole("button", { name: /save notes/i });
            fireEvent.click(saveNotesButton);

            expect(mockHandleStepTwoComplete).not.toHaveBeenCalled();
        });

        it("disables Save Notes until the notes field has input", () => {
            useProcurementTrackerStepTwo.mockReturnValue({
                ...defaultHookReturn,
                step2Notes: ""
            });

            render(
                <ProcurementTrackerStepTwo
                    stepStatus="PENDING"
                    stepTwoData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                    handleSetCompletedStepNumber={mockHandleSetCompletedStepNumber}
                />
            );

            expect(screen.getByRole("button", { name: /save notes/i })).toBeDisabled();
        });

        it("disables Save Notes and Complete while a step PATCH is in flight (mutual-exclusion guard)", () => {
            useProcurementTrackerStepTwo.mockReturnValue({
                ...defaultHookReturn,
                step2Notes: "A note",
                isStepPatchInFlight: true
            });

            render(
                <ProcurementTrackerStepTwo
                    stepStatus="PENDING"
                    stepTwoData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                    handleSetCompletedStepNumber={mockHandleSetCompletedStepNumber}
                />
            );

            expect(screen.getByRole("button", { name: /save notes/i })).toBeDisabled();
            expect(screen.getByRole("button", { name: /complete step 2/i })).toBeDisabled();
        });
    });

    describe("COMPLETED State — Edit Notes", () => {
        beforeEach(() => {
            useProcurementTrackerStepTwo.mockReturnValue({
                ...defaultHookReturn,
                step2Notes: "Existing notes",
                step2NotesLabel: "Existing notes"
            });
        });

        it("Edit Notes button is visible when step is in COMPLETED state", () => {
            render(
                <ProcurementTrackerStepTwo
                    stepStatus="COMPLETED"
                    stepTwoData={{ id: 1, notes: "Existing notes" }}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                    handleSetCompletedStepNumber={mockHandleSetCompletedStepNumber}
                />
            );

            const editNotesButton = screen.getByRole("button", { name: /edit notes/i });
            expect(editNotesButton).toBeInTheDocument();
            expect(editNotesButton).toHaveAttribute("data-cy", "edit-notes-button");
        });

        it("clicking Edit Notes replaces the notes label with a TextArea populated from step2Notes", () => {
            render(
                <ProcurementTrackerStepTwo
                    stepStatus="COMPLETED"
                    stepTwoData={{ id: 1, notes: "Existing notes" }}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                    handleSetCompletedStepNumber={mockHandleSetCompletedStepNumber}
                />
            );

            expect(screen.queryByTestId("text-area")).not.toBeInTheDocument();

            fireEvent.click(screen.getByRole("button", { name: /edit notes/i }));

            expect(screen.getByTestId("text-area")).toBeInTheDocument();
            // eslint-disable-next-line testing-library/no-node-access
            const textarea = screen.getByTestId("text-area").querySelector("textarea");
            expect(textarea).toHaveValue("Existing notes");
        });

        it("clicking Cancel makes no API call and exits edit mode", () => {
            render(
                <ProcurementTrackerStepTwo
                    stepStatus="COMPLETED"
                    stepTwoData={{ id: 1, notes: "Existing notes" }}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                    handleSetCompletedStepNumber={mockHandleSetCompletedStepNumber}
                />
            );

            fireEvent.click(screen.getByRole("button", { name: /edit notes/i }));
            expect(screen.getByTestId("text-area")).toBeInTheDocument();

            fireEvent.click(screen.getByRole("button", { name: /^cancel$/i }));

            expect(mockHandleSaveNotes).not.toHaveBeenCalled();
            expect(mockResetStep2Notes).toHaveBeenCalledWith("Existing notes");
            expect(screen.queryByTestId("text-area")).not.toBeInTheDocument();
            expect(screen.getByRole("button", { name: /edit notes/i })).toBeInTheDocument();
        });

        it("clicking Save Notes calls handleSaveNotes with the step id and not handleStepTwoComplete", () => {
            mockHandleSaveNotes.mockResolvedValue(undefined);

            render(
                <ProcurementTrackerStepTwo
                    stepStatus="COMPLETED"
                    stepTwoData={{ id: 1, notes: "Existing notes" }}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                    handleSetCompletedStepNumber={mockHandleSetCompletedStepNumber}
                />
            );

            fireEvent.click(screen.getByRole("button", { name: /edit notes/i }));
            fireEvent.click(screen.getByRole("button", { name: /save notes/i }));

            expect(mockHandleSaveNotes).toHaveBeenCalledWith(1);
            expect(mockHandleSaveNotes).toHaveBeenCalledTimes(1);
            expect(mockHandleStepTwoComplete).not.toHaveBeenCalled();
        });
    });

    describe("Read-Only Mode", () => {
        it("renders TermTags and no form controls when isReadOnly is true and PENDING", () => {
            render(
                <ProcurementTrackerStepTwo
                    stepStatus="PENDING"
                    stepTwoData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                    handleSetCompletedStepNumber={mockHandleSetCompletedStepNumber}
                    isReadOnly={true}
                />
            );

            expect(screen.getAllByTestId("term-tag").length).toBeGreaterThan(0);
            expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
            expect(screen.queryByRole("button", { name: /complete step 2/i })).not.toBeInTheDocument();
            expect(screen.queryByTestId("users-combobox")).not.toBeInTheDocument();
        });

        it("shows TBD for empty fields in read-only PENDING mode", () => {
            useProcurementTrackerStepTwo.mockReturnValue({
                ...defaultHookReturn,
                step2CompletedByUserName: "",
                step2DateCompletedLabel: "",
                step2TargetCompletionDateLabel: "",
                step2DraftSolicitationDateLabel: "",
                step2NotesLabel: ""
            });

            render(
                <ProcurementTrackerStepTwo
                    stepStatus="PENDING"
                    stepTwoData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                    handleSetCompletedStepNumber={mockHandleSetCompletedStepNumber}
                    isReadOnly={true}
                />
            );

            const termTags = screen.getAllByTestId("term-tag");
            const tagTexts = termTags.map((tag) => tag.textContent);
            expect(tagTexts.some((text) => text.includes("TBD"))).toBe(true);
            expect(screen.getByText("None")).toBeInTheDocument();
        });

        it("shows checkmark icon when COMPLETED and read-only", () => {
            render(
                <ProcurementTrackerStepTwo
                    stepStatus="COMPLETED"
                    stepTwoData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                    handleSetCompletedStepNumber={mockHandleSetCompletedStepNumber}
                    isReadOnly={true}
                />
            );

            expect(screen.getByText(/pre-solicitation package has been finalized/i)).toBeInTheDocument();
            expect(screen.getAllByTestId("term-tag").length).toBeGreaterThan(0);
        });
    });

    describe("Contract mod wording", () => {
        const MOD_TEXT =
            "The COR will work with the Contracting Officer on any feedback from the Procurement Shop and make edits to the modification package if needed. Once the package has been sent to the vendor, the COR will check this step as complete.";

        const renderStep = (stepStatus, props = {}) =>
            render(
                <ProcurementTrackerStepTwo
                    stepStatus={stepStatus}
                    stepTwoData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isActiveStep={true}
                    isDisabled={false}
                    handleSetCompletedStepNumber={mockHandleSetCompletedStepNumber}
                    isContractMod={true}
                    {...props}
                />
            );

        it.each([
            ["active", "ACTIVE", {}],
            ["completed", "COMPLETED", {}],
            ["read-only", "COMPLETED", { isReadOnly: true }]
        ])("shows the mod's instructions on the %s step", (_label, stepStatus, props) => {
            renderStep(stepStatus, props);

            expect(screen.getByText(MOD_TEXT)).toBeInTheDocument();
            expect(screen.queryByText(/Edit the pre-solicitation package/)).not.toBeInTheDocument();
        });

        it("uses Review & Submit to Vendor's checkbox wording on the mod's step (OPS-6712)", () => {
            renderStep("ACTIVE");

            expect(
                screen.getByLabelText("The modification package has been reviewed and sent to the vendor")
            ).toBeInTheDocument();
            expect(screen.queryByLabelText(/pre-solicitation package has been finalized/i)).not.toBeInTheDocument();
        });

        it.each([
            ["active", "ACTIVE", {}],
            ["completed", "COMPLETED", {}],
            ["read-only", "COMPLETED", { isReadOnly: true }]
        ])("doesn't ask for a Draft Solicitation Date on the mod's %s step (OPS-6712)", (_label, stepStatus, props) => {
            renderStep(stepStatus, props);

            expect(screen.queryByText(/Draft Solicitation Date/)).not.toBeInTheDocument();
        });

        it("shows the mod's Target Completion Date hint", () => {
            renderStep("ACTIVE", { stepTwoData: { ...mockStepData, target_completion_date: null } });

            expect(screen.getByText("The date you expect this step to be completed (mm/dd/yyyy)")).toBeInTheDocument();
        });

        it("keeps the initial award's wording without the flag", () => {
            renderStep("ACTIVE", { isContractMod: false });

            expect(screen.getByText(/Edit the pre-solicitation package/)).toBeInTheDocument();
            expect(screen.queryByText(MOD_TEXT)).not.toBeInTheDocument();
        });
    });
});
