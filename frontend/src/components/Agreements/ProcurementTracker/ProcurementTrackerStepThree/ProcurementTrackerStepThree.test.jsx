// @ts-nocheck
import { render, screen, fireEvent } from "@testing-library/react";
import { vi, expect, describe, it, beforeEach } from "vitest";
import ProcurementTrackerStepThree from "./ProcurementTrackerStepThree";
import useProcurementTrackerStepThree from "./ProcurementTrackerStepThree.hooks";
import DatePicker from "../../../UI/USWDS/DatePicker";

vi.mock("./ProcurementTrackerStepThree.hooks");
vi.mock("../../../../helpers/utils", async (importOriginal) => {
    const actual = await importOriginal();
    return {
        ...actual,
        getLocalISODate: vi.fn(() => "01/30/2024")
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
    default: ({ heading, actionButtonText, secondaryButtonText, handleConfirm, setShowModal }) => (
        <div data-testid="confirmation-modal">
            <h2>{heading}</h2>
            <button
                data-testid="modal-confirm-button"
                onClick={() => {
                    handleConfirm();
                    setShowModal(false);
                }}
            >
                {actionButtonText}
            </button>
            <button
                data-testid="modal-cancel-button"
                onClick={() => setShowModal(false)}
            >
                {secondaryButtonText}
            </button>
        </div>
    )
}));

describe("ProcurementTrackerStepThree", () => {
    const mockSetSelectedUser = vi.fn();
    const mockSetStep3DateCompleted = vi.fn();
    const mockSetSolicitationPeriodStartDate = vi.fn();
    const mockSetSolicitationPeriodEndDate = vi.fn();
    const mockRunValidate = vi.fn();
    const mockValidatorRes = {
        getErrors: vi.fn(() => []),
        hasErrors: vi.fn(() => false)
    };

    const mockSetStep3Notes = vi.fn();
    const mockResetStep3Notes = vi.fn();
    const mockSetIsSolicitationClosed = vi.fn();
    const mockSetShowModal = vi.fn();
    const mockCancelModalStep3 = vi.fn();
    const mockHandleStep3Complete = vi.fn();
    const mockHandleSaveNotes = vi.fn();
    const mockHandleSetCompletedStepNumber = vi.fn();

    const defaultHookReturn = {
        selectedUser: {},
        setSelectedUser: mockSetSelectedUser,
        step3DateCompleted: "",
        setStep3DateCompleted: mockSetStep3DateCompleted,
        solicitationPeriodStartDate: "",
        setSolicitationPeriodStartDate: mockSetSolicitationPeriodStartDate,
        solicitationPeriodEndDate: "",
        setSolicitationPeriodEndDate: mockSetSolicitationPeriodEndDate,
        step3Notes: "",
        setStep3Notes: mockSetStep3Notes,
        resetStep3Notes: mockResetStep3Notes,
        step3CompletedByUserName: "John Doe",
        step3DateCompletedLabel: "January 15, 2024",
        solicitationStartDateLabel: "February 1, 2024",
        solicitationEndDateLabel: "February 28, 2024",
        step3NotesLabel: "Test notes",
        runValidate: mockRunValidate,
        validatorRes: mockValidatorRes,
        MemoizedDatePicker: DatePicker,
        isSolicitationClosed: false,
        setIsSolicitationClosed: mockSetIsSolicitationClosed,
        showModal: false,
        setShowModal: mockSetShowModal,
        modalProps: {},
        cancelModalStep3: mockCancelModalStep3,
        handleSaveNotes: mockHandleSaveNotes,
        handleStep3Complete: mockHandleStep3Complete,
        isStepPatchInFlight: false
    };

    const mockStepData = { id: 1 };

    const mockAllUsers = [
        { id: 123, full_name: "John Doe", email: "john@example.com" },
        { id: 456, full_name: "Jane Smith", email: "jane@example.com" }
    ];

    beforeEach(() => {
        vi.clearAllMocks();
        useProcurementTrackerStepThree.mockReturnValue(defaultHookReturn);
    });

    describe("PENDING State Rendering", () => {
        it("renders all form fields: Task Completed By, Date Completed, Solicitation Period dates", () => {
            render(
                <ProcurementTrackerStepThree
                    stepStatus="PENDING"
                    stepThreeData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                />
            );

            expect(screen.getByText("Task Completed By")).toBeInTheDocument();
            expect(screen.getByText("Date Completed")).toBeInTheDocument();
            expect(screen.getByText("Solicitation Period - Start")).toBeInTheDocument();
            expect(screen.getByText("Solicitation Period - End")).toBeInTheDocument();
        });

        it("renders instructional paragraph", () => {
            render(
                <ProcurementTrackerStepThree
                    stepStatus="PENDING"
                    stepThreeData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                />
            );

            expect(screen.getByText(/Once the Procurement Shop has posted the Solicitation/i)).toBeInTheDocument();
        });

        it("Date Completed has correct props (label, hint, maxDate)", () => {
            render(
                <ProcurementTrackerStepThree
                    stepStatus="PENDING"
                    stepThreeData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                />
            );

            const datePickers = screen.getAllByTestId("date-picker");
            const dateCompletedPicker = datePickers.find(
                (picker) => picker.getAttribute("data-picker-id") === "step-3-date-completed"
            );

            expect(dateCompletedPicker).toBeInTheDocument();
            expect(screen.getByText("Date Completed")).toBeInTheDocument();
            expect(screen.getAllByText("mm/dd/yyyy").length).toBeGreaterThan(0);

            // eslint-disable-next-line testing-library/no-node-access
            const dateInput = dateCompletedPicker.querySelector("input");
            expect(dateInput).toHaveAttribute("data-max-date");
        });

        it("Solicitation Period - Start has correct props", () => {
            render(
                <ProcurementTrackerStepThree
                    stepStatus="PENDING"
                    stepThreeData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                />
            );

            const datePickers = screen.getAllByTestId("date-picker");
            const startDatePicker = datePickers.find(
                (picker) => picker.getAttribute("data-picker-id") === "solicitation-period-start-date"
            );

            expect(startDatePicker).toBeInTheDocument();
            expect(screen.getByText("Solicitation Period - Start")).toBeInTheDocument();
        });

        it("Solicitation Period - End has correct props", () => {
            render(
                <ProcurementTrackerStepThree
                    stepStatus="PENDING"
                    stepThreeData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                />
            );

            const datePickers = screen.getAllByTestId("date-picker");
            const endDatePicker = datePickers.find(
                (picker) => picker.getAttribute("data-picker-id") === "solicitation-period-end-date"
            );

            expect(endDatePicker).toBeInTheDocument();
            expect(screen.getByText("Solicitation Period - End")).toBeInTheDocument();
        });

        it("UsersComboBox has correct props", () => {
            render(
                <ProcurementTrackerStepThree
                    stepStatus="PENDING"
                    stepThreeData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                />
            );

            expect(screen.getByText("Task Completed By")).toBeInTheDocument();
            const comboBox = screen.getByTestId("users-combobox");
            expect(comboBox).toHaveClass("width-card-lg", "margin-top-5");
        });

        it("renders checkbox with correct label", () => {
            render(
                <ProcurementTrackerStepThree
                    stepStatus="PENDING"
                    stepThreeData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                />
            );

            const checkbox = screen.getByRole("checkbox");
            expect(checkbox).toBeInTheDocument();
            expect(
                screen.getByText(
                    "The Solicitation is closed to vendors, vendor questions have been answered, and evaluations can start"
                )
            ).toBeInTheDocument();
        });

        it("checkbox has correct id and htmlFor attributes", () => {
            render(
                <ProcurementTrackerStepThree
                    stepStatus="PENDING"
                    stepThreeData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                />
            );

            const checkbox = screen.getByRole("checkbox");
            expect(checkbox).toHaveAttribute("id", "step-3-checkbox");
            // eslint-disable-next-line testing-library/no-node-access
            const label = checkbox.parentElement.querySelector("label");
            expect(label).toHaveAttribute("for", "step-3-checkbox");
        });

        it("checkbox uses USWDS styling classes", () => {
            const { container } = render(
                <ProcurementTrackerStepThree
                    stepStatus="PENDING"
                    stepThreeData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                />
            );

            const checkbox = screen.getByRole("checkbox");
            expect(checkbox).toHaveClass("usa-checkbox__input");
            // eslint-disable-next-line testing-library/no-container, testing-library/no-node-access
            const checkboxContainer = container.querySelector(".usa-checkbox");
            expect(checkboxContainer).toBeInTheDocument();
            // eslint-disable-next-line testing-library/no-node-access
            const label = checkbox.parentElement.querySelector("label");
            expect(label).toHaveClass("usa-checkbox__label");
        });
    });

    describe("PENDING State User Interactions", () => {
        it("Date Completed calls runValidate and setStep3DateCompleted on change", () => {
            render(
                <ProcurementTrackerStepThree
                    stepStatus="PENDING"
                    stepThreeData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                />
            );

            const datePickers = screen.getAllByTestId("date-picker");
            const dateCompletedPicker = datePickers.find(
                (picker) => picker.getAttribute("data-picker-id") === "step-3-date-completed"
            );
            // eslint-disable-next-line testing-library/no-node-access
            const dateInput = dateCompletedPicker.querySelector("input");

            fireEvent.change(dateInput, { target: { value: "03/20/2024" } });

            expect(mockRunValidate).toHaveBeenCalledWith("dateCompleted", "03/20/2024");
            expect(mockSetStep3DateCompleted).toHaveBeenCalledWith("03/20/2024");
        });

        it("Solicitation Period - Start calls runValidate and setSolicitationPeriodStartDate on change", () => {
            render(
                <ProcurementTrackerStepThree
                    stepStatus="PENDING"
                    stepThreeData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                />
            );

            const datePickers = screen.getAllByTestId("date-picker");
            const startDatePicker = datePickers.find(
                (picker) => picker.getAttribute("data-picker-id") === "solicitation-period-start-date"
            );
            // eslint-disable-next-line testing-library/no-node-access
            const dateInput = startDatePicker.querySelector("input");

            fireEvent.change(dateInput, { target: { value: "02/01/2024" } });

            expect(mockRunValidate).toHaveBeenCalledWith("solicitationPeriodStartDate", "02/01/2024");
            expect(mockSetSolicitationPeriodStartDate).toHaveBeenCalledWith("02/01/2024");
        });

        it("Solicitation Period - End calls runValidate and setSolicitationPeriodEndDate on change", () => {
            render(
                <ProcurementTrackerStepThree
                    stepStatus="PENDING"
                    stepThreeData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                />
            );

            const datePickers = screen.getAllByTestId("date-picker");
            const endDatePicker = datePickers.find(
                (picker) => picker.getAttribute("data-picker-id") === "solicitation-period-end-date"
            );
            // eslint-disable-next-line testing-library/no-node-access
            const dateInput = endDatePicker.querySelector("input");

            fireEvent.change(dateInput, { target: { value: "02/28/2024" } });

            expect(mockRunValidate).toHaveBeenCalledWith("solicitationPeriodEndDate", "02/28/2024");
            expect(mockSetSolicitationPeriodEndDate).toHaveBeenCalledWith("02/28/2024");
        });

        it("UsersComboBox calls setSelectedUser when user selected", () => {
            render(
                <ProcurementTrackerStepThree
                    stepStatus="PENDING"
                    stepThreeData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                />
            );

            // eslint-disable-next-line testing-library/no-node-access
            const select = screen.getByTestId("users-combobox").querySelector("select");
            fireEvent.change(select, { target: { value: "123" } });

            expect(mockSetSelectedUser).toHaveBeenCalledWith({ id: 123 });
        });

        it("UsersComboBox calls runValidate when user selected", () => {
            render(
                <ProcurementTrackerStepThree
                    stepStatus="PENDING"
                    stepThreeData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                />
            );

            // eslint-disable-next-line testing-library/no-node-access
            const select = screen.getByTestId("users-combobox").querySelector("select");
            fireEvent.change(select, { target: { value: "456" } });

            expect(mockRunValidate).toHaveBeenCalledWith("users", 456);
        });

        it("checkbox toggles from unchecked to checked", () => {
            render(
                <ProcurementTrackerStepThree
                    stepStatus="PENDING"
                    stepThreeData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                />
            );

            const checkbox = screen.getByRole("checkbox");
            expect(checkbox).not.toBeChecked();

            fireEvent.click(checkbox);

            expect(mockSetIsSolicitationClosed).toHaveBeenCalledWith(true);
        });

        it("checkbox toggles from checked to unchecked", () => {
            useProcurementTrackerStepThree.mockReturnValue({
                ...defaultHookReturn,
                isSolicitationClosed: true
            });

            render(
                <ProcurementTrackerStepThree
                    stepStatus="PENDING"
                    stepThreeData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                />
            );

            const checkbox = screen.getByRole("checkbox");
            expect(checkbox).toBeChecked();

            fireEvent.click(checkbox);

            expect(mockSetIsSolicitationClosed).toHaveBeenCalledWith(false);
        });

        it("setIsSolicitationClosed called with correct value", () => {
            render(
                <ProcurementTrackerStepThree
                    stepStatus="PENDING"
                    stepThreeData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                />
            );

            const checkbox = screen.getByRole("checkbox");
            fireEvent.click(checkbox);

            expect(mockSetIsSolicitationClosed).toHaveBeenCalledTimes(1);
            expect(mockSetIsSolicitationClosed).toHaveBeenCalledWith(true);
        });
    });

    describe("ACTIVE State Rendering", () => {
        it("renders all form fields in ACTIVE state", () => {
            render(
                <ProcurementTrackerStepThree
                    stepStatus="ACTIVE"
                    stepThreeData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                    isActiveStep={true}
                />
            );

            expect(screen.getByText("Task Completed By")).toBeInTheDocument();
            expect(screen.getByText("Date Completed")).toBeInTheDocument();
            expect(screen.getByText("Solicitation Period - Start")).toBeInTheDocument();
            expect(screen.getByText("Solicitation Period - End")).toBeInTheDocument();
            expect(screen.getByRole("checkbox")).toBeInTheDocument();
        });

        it("form fields are interactive when checkbox checked in ACTIVE state", () => {
            useProcurementTrackerStepThree.mockReturnValue({
                ...defaultHookReturn,
                isSolicitationClosed: true
            });

            render(
                <ProcurementTrackerStepThree
                    stepStatus="ACTIVE"
                    stepThreeData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                    isActiveStep={true}
                />
            );

            // eslint-disable-next-line testing-library/no-node-access
            const usersSelect = screen.getByTestId("users-combobox").querySelector("select");
            const datePickers = screen.getAllByTestId("date-picker");
            const completedDatePicker = datePickers.find(
                (picker) => picker.getAttribute("data-picker-id") === "step-3-date-completed"
            );
            // eslint-disable-next-line testing-library/no-node-access
            const completedInput = completedDatePicker.querySelector("input");
            // eslint-disable-next-line testing-library/no-node-access
            const notesInput = screen.getByTestId("text-area").querySelector("textarea");

            expect(usersSelect).not.toBeDisabled();
            expect(completedInput).not.toBeDisabled();
            expect(notesInput).not.toBeDisabled();
        });
    });

    describe("Disable Logic", () => {
        it("controlled fields disabled when checkbox unchecked", () => {
            render(
                <ProcurementTrackerStepThree
                    stepStatus="PENDING"
                    stepThreeData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                />
            );

            // eslint-disable-next-line testing-library/no-node-access
            const usersSelect = screen.getByTestId("users-combobox").querySelector("select");
            const datePickers = screen.getAllByTestId("date-picker");
            const completedDatePicker = datePickers.find(
                (picker) => picker.getAttribute("data-picker-id") === "step-3-date-completed"
            );
            // eslint-disable-next-line testing-library/no-node-access
            const completedInput = completedDatePicker.querySelector("input");
            // eslint-disable-next-line testing-library/no-node-access
            const notesInput = screen.getByTestId("text-area").querySelector("textarea");

            expect(usersSelect).toBeDisabled();
            expect(completedInput).toBeDisabled();
            expect(notesInput).not.toBeDisabled(); // Notes remain editable regardless of checkbox state
        });

        it("controlled fields enabled when checkbox checked AND tracker active", () => {
            useProcurementTrackerStepThree.mockReturnValue({
                ...defaultHookReturn,
                isSolicitationClosed: true
            });

            render(
                <ProcurementTrackerStepThree
                    stepStatus="PENDING"
                    stepThreeData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                />
            );

            // eslint-disable-next-line testing-library/no-node-access
            const usersSelect = screen.getByTestId("users-combobox").querySelector("select");
            const datePickers = screen.getAllByTestId("date-picker");
            const completedDatePicker = datePickers.find(
                (picker) => picker.getAttribute("data-picker-id") === "step-3-date-completed"
            );
            // eslint-disable-next-line testing-library/no-node-access
            const completedInput = completedDatePicker.querySelector("input");
            // eslint-disable-next-line testing-library/no-node-access
            const notesInput = screen.getByTestId("text-area").querySelector("textarea");

            expect(usersSelect).not.toBeDisabled();
            expect(completedInput).not.toBeDisabled();
            expect(notesInput).not.toBeDisabled();
        });

        it("controlled fields disabled when tracker inactive (regardless of checkbox)", () => {
            useProcurementTrackerStepThree.mockReturnValue({
                ...defaultHookReturn,
                isSolicitationClosed: true
            });

            render(
                <ProcurementTrackerStepThree
                    stepStatus="PENDING"
                    stepThreeData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={true}
                />
            );

            // eslint-disable-next-line testing-library/no-node-access
            const usersSelect = screen.getByTestId("users-combobox").querySelector("select");
            const datePickers = screen.getAllByTestId("date-picker");
            const completedDatePicker = datePickers.find(
                (picker) => picker.getAttribute("data-picker-id") === "step-3-date-completed"
            );
            // eslint-disable-next-line testing-library/no-node-access
            const completedInput = completedDatePicker.querySelector("input");
            // eslint-disable-next-line testing-library/no-node-access
            const notesInput = screen.getByTestId("text-area").querySelector("textarea");

            expect(usersSelect).toBeDisabled();
            expect(completedInput).toBeDisabled();
            expect(notesInput).toBeDisabled();
        });

        it("solicitation date fields remain independent of checkbox", () => {
            render(
                <ProcurementTrackerStepThree
                    stepStatus="PENDING"
                    stepThreeData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                />
            );

            const datePickers = screen.getAllByTestId("date-picker");
            const startDatePicker = datePickers.find(
                (picker) => picker.getAttribute("data-picker-id") === "solicitation-period-start-date"
            );
            const endDatePicker = datePickers.find(
                (picker) => picker.getAttribute("data-picker-id") === "solicitation-period-end-date"
            );
            // eslint-disable-next-line testing-library/no-node-access
            const startInput = startDatePicker.querySelector("input");
            // eslint-disable-next-line testing-library/no-node-access
            const endInput = endDatePicker.querySelector("input");

            expect(startInput).not.toBeDisabled();
            expect(endInput).not.toBeDisabled();
        });

        it("checkbox disabled when tracker not active", () => {
            render(
                <ProcurementTrackerStepThree
                    stepStatus="PENDING"
                    stepThreeData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={true}
                />
            );

            const checkbox = screen.getByRole("checkbox");
            expect(checkbox).toBeDisabled();
        });
    });

    describe("Solicitation Dates Display", () => {
        it("displays solicitation dates as TermTags when dates are saved in PENDING state", () => {
            const mockStepDataWithSavedDates = {
                ...mockStepData,
                solicitation_period_start_date: "02/01/2024",
                solicitation_period_end_date: "02/28/2024"
            };

            useProcurementTrackerStepThree.mockReturnValue({
                ...defaultHookReturn,
                solicitationStartDateLabel: "February 1, 2024",
                solicitationEndDateLabel: "February 28, 2024"
            });

            render(
                <ProcurementTrackerStepThree
                    stepStatus="PENDING"
                    stepThreeData={mockStepDataWithSavedDates}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                />
            );

            // Verify TermTags are displayed for solicitation dates
            expect(screen.getByText("Solicitation Period - Start")).toBeInTheDocument();
            expect(screen.getByText("February 1, 2024")).toBeInTheDocument();
            expect(screen.getByText("Solicitation Period - End")).toBeInTheDocument();
            expect(screen.getByText("February 28, 2024")).toBeInTheDocument();

            // Verify date input fields are not shown
            const datePickers = screen.queryAllByTestId("date-picker");
            const solicitationStartPicker = datePickers.find(
                (picker) => picker.getAttribute("data-picker-id") === "solicitation-period-start-date"
            );
            const solicitationEndPicker = datePickers.find(
                (picker) => picker.getAttribute("data-picker-id") === "solicitation-period-end-date"
            );

            expect(solicitationStartPicker).not.toBeDefined();
            expect(solicitationEndPicker).not.toBeDefined();
        });
    });

    describe("COMPLETED State Rendering", () => {
        it("renders read-only display with instructional paragraph", () => {
            render(
                <ProcurementTrackerStepThree
                    stepStatus="COMPLETED"
                    stepThreeData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                />
            );

            expect(
                screen.getByText(/The Procurement Shop posts the solicitation on the street for vendors to respond/i)
            ).toBeInTheDocument();
        });

        it("shows TermTag components (Completed By, Date Completed, Solicitation Period dates)", () => {
            render(
                <ProcurementTrackerStepThree
                    stepStatus="COMPLETED"
                    stepThreeData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                />
            );

            const termTags = screen.getAllByTestId("term-tag");
            expect(termTags).toHaveLength(4);
        });

        it("displays formatted user name from step3CompletedByUserName", () => {
            render(
                <ProcurementTrackerStepThree
                    stepStatus="COMPLETED"
                    stepThreeData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                />
            );

            expect(screen.getByText("Completed By")).toBeInTheDocument();
            expect(screen.getByText("John Doe")).toBeInTheDocument();
        });

        it("displays formatted date from step3DateCompletedLabel", () => {
            render(
                <ProcurementTrackerStepThree
                    stepStatus="COMPLETED"
                    stepThreeData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                />
            );

            expect(screen.getByText("Date Completed")).toBeInTheDocument();
            expect(screen.getByText("January 15, 2024")).toBeInTheDocument();
        });

        it("displays formatted solicitation period start date", () => {
            render(
                <ProcurementTrackerStepThree
                    stepStatus="COMPLETED"
                    stepThreeData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                />
            );

            expect(screen.getByText("Solicitation Period - Start")).toBeInTheDocument();
            expect(screen.getByText("February 1, 2024")).toBeInTheDocument();
        });

        it("displays formatted solicitation period end date", () => {
            render(
                <ProcurementTrackerStepThree
                    stepStatus="COMPLETED"
                    stepThreeData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                />
            );

            expect(screen.getByText("Solicitation Period - End")).toBeInTheDocument();
            expect(screen.getByText("February 28, 2024")).toBeInTheDocument();
        });

        it("shows checkmark icon with checkbox label text", () => {
            render(
                <ProcurementTrackerStepThree
                    stepStatus="COMPLETED"
                    stepThreeData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                />
            );

            expect(
                screen.getByText(
                    "The Solicitation is closed to vendors, vendor questions have been answered, and evaluations can start"
                )
            ).toBeInTheDocument();
        });

        it("uses FontAwesome icon correctly", () => {
            const { container } = render(
                <ProcurementTrackerStepThree
                    stepStatus="COMPLETED"
                    stepThreeData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                />
            );

            // eslint-disable-next-line testing-library/no-container, testing-library/no-node-access
            const icon = container.querySelector("svg[data-icon='circle-check']");
            expect(icon).toBeInTheDocument();
        });
    });

    describe("COMPLETED State Validation", () => {
        it("does not render form controls (checkbox, date pickers, combobox, buttons)", () => {
            render(
                <ProcurementTrackerStepThree
                    stepStatus="COMPLETED"
                    stepThreeData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                />
            );

            expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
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

            useProcurementTrackerStepThree.mockReturnValue({
                ...defaultHookReturn,
                validatorRes: mockValidatorResWithErrors
            });

            render(
                <ProcurementTrackerStepThree
                    stepStatus="PENDING"
                    stepThreeData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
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

            useProcurementTrackerStepThree.mockReturnValue({
                ...defaultHookReturn,
                validatorRes: mockValidatorResWithErrors
            });

            render(
                <ProcurementTrackerStepThree
                    stepStatus="PENDING"
                    stepThreeData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                />
            );

            expect(screen.getByText("This is required information")).toBeInTheDocument();
        });

        it("displays validation errors for solicitation period start date", () => {
            const mockValidatorResWithErrors = {
                getErrors: vi.fn((field) => {
                    if (field === "solicitationPeriodStartDate") {
                        return ["Start date must be earlier than end date"];
                    }
                    return [];
                }),
                hasErrors: vi.fn(() => false)
            };

            useProcurementTrackerStepThree.mockReturnValue({
                ...defaultHookReturn,
                validatorRes: mockValidatorResWithErrors
            });

            render(
                <ProcurementTrackerStepThree
                    stepStatus="PENDING"
                    stepThreeData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                />
            );

            expect(screen.getByText("Start date must be earlier than end date")).toBeInTheDocument();
        });
    });

    describe("Inactive Tracker", () => {
        it("disables pending form controls when there is no active tracker", () => {
            render(
                <ProcurementTrackerStepThree
                    stepStatus="PENDING"
                    stepThreeData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={true}
                />
            );

            // eslint-disable-next-line testing-library/no-node-access
            const usersSelect = screen.getByTestId("users-combobox").querySelector("select");
            const datePickers = screen.getAllByTestId("date-picker");
            const completedDatePicker = datePickers.find(
                (picker) => picker.getAttribute("data-picker-id") === "step-3-date-completed"
            );
            const startDatePicker = datePickers.find(
                (picker) => picker.getAttribute("data-picker-id") === "solicitation-period-start-date"
            );
            const endDatePicker = datePickers.find(
                (picker) => picker.getAttribute("data-picker-id") === "solicitation-period-end-date"
            );
            // eslint-disable-next-line testing-library/no-node-access
            const completedInput = completedDatePicker.querySelector("input");
            // eslint-disable-next-line testing-library/no-node-access
            const startInput = startDatePicker.querySelector("input");
            // eslint-disable-next-line testing-library/no-node-access
            const endInput = endDatePicker.querySelector("input");
            // eslint-disable-next-line testing-library/no-node-access
            const notesInput = screen.getByTestId("text-area").querySelector("textarea");

            expect(usersSelect).toBeDisabled();
            expect(completedInput).toBeDisabled();
            expect(startInput).toBeDisabled();
            expect(endInput).toBeDisabled();
            expect(notesInput).toBeDisabled();
        });
    });

    describe("Edge Cases", () => {
        it("handles undefined stepData gracefully", () => {
            render(
                <ProcurementTrackerStepThree
                    stepStatus="PENDING"
                    stepThreeData={undefined}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                />
            );

            expect(screen.getByRole("checkbox")).toBeInTheDocument();
            expect(screen.getByText("Task Completed By")).toBeInTheDocument();
        });

        it("renders correctly when stepStatus is neither PENDING, ACTIVE, nor COMPLETED", () => {
            render(
                <ProcurementTrackerStepThree
                    stepStatus="SKIPPED"
                    stepThreeData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                />
            );

            expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
            expect(screen.queryByText("Task Completed By")).not.toBeInTheDocument();
            expect(screen.queryByTestId("term-tag")).not.toBeInTheDocument();
        });

        it("handles empty authorizedUsers array", () => {
            render(
                <ProcurementTrackerStepThree
                    stepStatus="PENDING"
                    stepThreeData={mockStepData}
                    authorizedUsers={[]}
                    isDisabled={false}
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
                <ProcurementTrackerStepThree
                    stepStatus="PENDING"
                    stepThreeData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                />
            );

            const fieldset = screen.getByRole("group");
            expect(fieldset).toBeInTheDocument();
            expect(fieldset.tagName).toBe("FIELDSET");
        });

        it("definition list structure correct in COMPLETED state", () => {
            const { container } = render(
                <ProcurementTrackerStepThree
                    stepStatus="COMPLETED"
                    stepThreeData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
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
            <ProcurementTrackerStepThree
                stepStatus="PENDING"
                stepThreeData={mockStepData}
                authorizedUsers={mockAllUsers}
                isDisabled={false}
            />
        );

        expect(screen.getByTestId("text-area")).toBeInTheDocument();
        expect(screen.getByText("Notes (optional)")).toBeInTheDocument();
    });

    it("TextArea has correct maxLength of 750", () => {
        render(
            <ProcurementTrackerStepThree
                stepStatus="PENDING"
                stepThreeData={mockStepData}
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
            notes: "Test notes for step three"
        };

        useProcurementTrackerStepThree.mockReturnValue({
            ...defaultHookReturn,
            step3Notes: "Test notes for step three",
            step3NotesLabel: "Test notes for step three"
        });

        render(
            <ProcurementTrackerStepThree
                stepStatus="COMPLETED"
                stepThreeData={mockCompletedStepData}
                authorizedUsers={mockAllUsers}
                isDisabled={false}
            />
        );

        expect(screen.getByText("Notes")).toBeInTheDocument();
        expect(screen.getByText("Test notes for step three")).toBeInTheDocument();

        const notesLabel = screen.getByText("Notes");
        expect(notesLabel.tagName).toBe("DT");
        expect(notesLabel).toHaveClass("margin-0", "text-base-dark", "margin-top-3");
        expect(notesLabel).not.toHaveClass("font-12px");

        expect(screen.getByRole("button", { name: /edit notes/i })).toBeInTheDocument();
    });

    it("handles empty notes in COMPLETED state", () => {
        const mockCompletedStepData = {
            ...mockStepData,
            notes: ""
        };

        useProcurementTrackerStepThree.mockReturnValue({
            ...defaultHookReturn,
            step3NotesLabel: ""
        });

        render(
            <ProcurementTrackerStepThree
                stepStatus="COMPLETED"
                stepThreeData={mockCompletedStepData}
                authorizedUsers={mockAllUsers}
                isDisabled={false}
            />
        );

        expect(screen.getByText("Notes")).toBeInTheDocument();
        expect(screen.getByText("None")).toBeInTheDocument();
    });

    describe("Button Rendering", () => {
        it("renders save button for solicitation dates with correct label and data-cy", () => {
            useProcurementTrackerStepThree.mockReturnValue({
                ...defaultHookReturn
            });

            render(
                <ProcurementTrackerStepThree
                    stepStatus="PENDING"
                    stepThreeData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                />
            );

            const saveButton = screen.getByRole("button", { name: /^save$/i });
            expect(saveButton).toBeInTheDocument();
            expect(saveButton).toHaveAttribute("data-cy", "solicitation-dates-save-btn");
        });

        it("save button for solicitation dates is disabled when tracker not active", () => {
            useProcurementTrackerStepThree.mockReturnValue({
                ...defaultHookReturn
            });

            render(
                <ProcurementTrackerStepThree
                    stepStatus="PENDING"
                    stepThreeData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={true}
                />
            );

            const saveButton = screen.getByRole("button", { name: /^save$/i });
            expect(saveButton).toBeDisabled();
        });

        it("save button is disabled when start date is empty", () => {
            useProcurementTrackerStepThree.mockReturnValue({
                ...defaultHookReturn,
                solicitationPeriodStartDate: "",
                solicitationPeriodEndDate: "02/28/2024"
            });

            render(
                <ProcurementTrackerStepThree
                    stepStatus="PENDING"
                    stepThreeData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                />
            );

            const saveButton = screen.getByRole("button", { name: /^save$/i });
            expect(saveButton).toBeDisabled();
        });

        it("save button is disabled when end date is empty", () => {
            useProcurementTrackerStepThree.mockReturnValue({
                ...defaultHookReturn,
                solicitationPeriodStartDate: "02/01/2024",
                solicitationPeriodEndDate: ""
            });

            render(
                <ProcurementTrackerStepThree
                    stepStatus="PENDING"
                    stepThreeData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                />
            );

            const saveButton = screen.getByRole("button", { name: /^save$/i });
            expect(saveButton).toBeDisabled();
        });

        it("save button is disabled when start date has validation errors", () => {
            const mockValidatorResWithStartDateError = {
                getErrors: vi.fn(() => []),
                hasErrors: vi.fn((fieldName) => fieldName === "solicitationPeriodStartDate")
            };

            useProcurementTrackerStepThree.mockReturnValue({
                ...defaultHookReturn,
                solicitationPeriodStartDate: "13/40/2024",
                solicitationPeriodEndDate: "02/28/2024",
                validatorRes: mockValidatorResWithStartDateError
            });

            render(
                <ProcurementTrackerStepThree
                    stepStatus="PENDING"
                    stepThreeData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                />
            );

            const saveButton = screen.getByRole("button", { name: /^save$/i });
            expect(saveButton).toBeDisabled();
        });

        it("save button is disabled when end date has validation errors", () => {
            const mockValidatorResWithEndDateError = {
                getErrors: vi.fn(() => []),
                hasErrors: vi.fn((fieldName) => fieldName === "solicitationPeriodEndDate")
            };

            useProcurementTrackerStepThree.mockReturnValue({
                ...defaultHookReturn,
                solicitationPeriodStartDate: "02/01/2024",
                solicitationPeriodEndDate: "01/01/2024",
                validatorRes: mockValidatorResWithEndDateError
            });

            render(
                <ProcurementTrackerStepThree
                    stepStatus="PENDING"
                    stepThreeData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                />
            );

            const saveButton = screen.getByRole("button", { name: /^save$/i });
            expect(saveButton).toBeDisabled();
        });

        it("save button is enabled when both dates are valid and filled", () => {
            useProcurementTrackerStepThree.mockReturnValue({
                ...defaultHookReturn,
                solicitationPeriodStartDate: "02/01/2024",
                solicitationPeriodEndDate: "02/28/2024"
            });

            render(
                <ProcurementTrackerStepThree
                    stepStatus="PENDING"
                    stepThreeData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                />
            );

            const saveButton = screen.getByRole("button", { name: /^save$/i });
            expect(saveButton).not.toBeDisabled();
        });

        it("renders cancel button with correct label and data-cy", () => {
            useProcurementTrackerStepThree.mockReturnValue({
                ...defaultHookReturn,
                isSolicitationClosed: true,
                selectedUser: { id: 123 },
                step3DateCompleted: "01/15/2024"
            });

            render(
                <ProcurementTrackerStepThree
                    stepStatus="PENDING"
                    stepThreeData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                />
            );

            const cancelButton = screen.getByRole("button", { name: /cancel/i });
            expect(cancelButton).toBeInTheDocument();
            expect(cancelButton).toHaveAttribute("data-cy", "cancel-button");
        });

        it("renders complete button with correct label and data-cy", () => {
            useProcurementTrackerStepThree.mockReturnValue({
                ...defaultHookReturn,
                isSolicitationClosed: true,
                selectedUser: { id: 123 },
                step3DateCompleted: "01/15/2024"
            });

            render(
                <ProcurementTrackerStepThree
                    stepStatus="PENDING"
                    stepThreeData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                />
            );

            const completeButton = screen.getByRole("button", { name: /complete step 3/i });
            expect(completeButton).toBeInTheDocument();
            expect(completeButton).toHaveAttribute("data-cy", "continue-btn");
        });

        it("buttons have correct styling classes", () => {
            useProcurementTrackerStepThree.mockReturnValue({
                ...defaultHookReturn,
                isSolicitationClosed: true,
                selectedUser: { id: 123 },
                step3DateCompleted: "01/15/2024"
            });

            render(
                <ProcurementTrackerStepThree
                    stepStatus="PENDING"
                    stepThreeData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                />
            );

            const cancelButton = screen.getByRole("button", { name: /cancel/i });
            expect(cancelButton).toHaveClass("usa-button", "usa-button--unstyled", "margin-right-2");

            const completeButton = screen.getByRole("button", { name: /complete step 3/i });
            expect(completeButton).toHaveClass("usa-button");
        });

        it("buttons are in flex container with correct layout classes", () => {
            useProcurementTrackerStepThree.mockReturnValue({
                ...defaultHookReturn,
                isSolicitationClosed: true,
                selectedUser: { id: 123 },
                step3DateCompleted: "01/15/2024"
            });

            render(
                <ProcurementTrackerStepThree
                    stepStatus="PENDING"
                    stepThreeData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                />
            );

            const cancelButton = screen.getByRole("button", { name: /cancel/i });
            // eslint-disable-next-line testing-library/no-node-access
            const buttonContainer = cancelButton.parentElement;
            expect(buttonContainer).toHaveClass("margin-top-2", "display-flex", "flex-justify-end");
        });
    });

    describe("Button Interaction", () => {
        beforeEach(() => {
            vi.clearAllMocks();
        });

        it("cancel button calls cancelModalStep3 when clicked", () => {
            useProcurementTrackerStepThree.mockReturnValue({
                ...defaultHookReturn,
                isSolicitationClosed: true,
                selectedUser: { id: 123 },
                step3DateCompleted: "01/15/2024",
                cancelModalStep3: mockCancelModalStep3
            });

            render(
                <ProcurementTrackerStepThree
                    stepStatus="PENDING"
                    stepThreeData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                />
            );

            const cancelButton = screen.getByRole("button", { name: /cancel/i });
            fireEvent.click(cancelButton);

            expect(mockCancelModalStep3).toHaveBeenCalledTimes(1);
        });

        it("complete button calls handleStep3Complete with correct stepId", () => {
            useProcurementTrackerStepThree.mockReturnValue({
                ...defaultHookReturn,
                isSolicitationClosed: true,
                selectedUser: { id: 123 },
                step3DateCompleted: "01/15/2024",
                handleStep3Complete: mockHandleStep3Complete
            });

            const stepDataWithDates = {
                ...mockStepData,
                solicitation_period_start_date: "02/01/2024",
                solicitation_period_end_date: "02/28/2024"
            };

            render(
                <ProcurementTrackerStepThree
                    stepStatus="PENDING"
                    stepThreeData={stepDataWithDates}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                />
            );

            const completeButton = screen.getByRole("button", { name: /complete step 3/i });
            fireEvent.click(completeButton);

            expect(mockHandleStep3Complete).toHaveBeenCalledTimes(1);
            expect(mockHandleStep3Complete).toHaveBeenCalledWith(1);
        });

        it("accepts handleSetCompletedStepNumber and isActiveStep props", () => {
            useProcurementTrackerStepThree.mockReturnValue({
                ...defaultHookReturn,
                isSolicitationClosed: true,
                selectedUser: { id: 123 },
                step3DateCompleted: "01/15/2024"
            });

            render(
                <ProcurementTrackerStepThree
                    stepStatus="PENDING"
                    stepThreeData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                    handleSetCompletedStepNumber={mockHandleSetCompletedStepNumber}
                    isActiveStep={true}
                />
            );

            // Verify component renders without errors with new props
            expect(screen.getByRole("button", { name: /complete step 3/i })).toBeInTheDocument();

            // Verify the hook is called with handleSetCompletedStepNumber (onDirtyChange and the completion defaults are optional)
            expect(useProcurementTrackerStepThree).toHaveBeenCalledWith(
                mockStepData,
                mockHandleSetCompletedStepNumber,
                undefined,
                undefined,
                ""
            );
        });

        it("cancel button is disabled when isDisabled is true", () => {
            useProcurementTrackerStepThree.mockReturnValue({
                ...defaultHookReturn,
                isSolicitationClosed: true
            });

            render(
                <ProcurementTrackerStepThree
                    stepStatus="PENDING"
                    stepThreeData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={true}
                />
            );

            const cancelButton = screen.getByRole("button", { name: /cancel/i });
            expect(cancelButton).toBeDisabled();
        });

        it("cancel button is disabled when checkbox is unchecked", () => {
            useProcurementTrackerStepThree.mockReturnValue({
                ...defaultHookReturn,
                isSolicitationClosed: false
            });

            render(
                <ProcurementTrackerStepThree
                    stepStatus="PENDING"
                    stepThreeData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                />
            );

            const cancelButton = screen.getByRole("button", { name: /cancel/i });
            expect(cancelButton).toBeDisabled();
        });

        it("complete button is disabled when validation fails", () => {
            const mockValidatorWithErrors = {
                getErrors: vi.fn(() => []),
                hasErrors: vi.fn(() => true)
            };

            useProcurementTrackerStepThree.mockReturnValue({
                ...defaultHookReturn,
                isSolicitationClosed: true,
                selectedUser: { id: 123 },
                step3DateCompleted: "01/15/2024",
                validatorRes: mockValidatorWithErrors
            });

            render(
                <ProcurementTrackerStepThree
                    stepStatus="PENDING"
                    stepThreeData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                />
            );

            const completeButton = screen.getByRole("button", { name: /complete step 3/i });
            expect(completeButton).toBeDisabled();
        });
    });

    describe("Modal Tests", () => {
        it("renders ConfirmationModal when showModal is true", () => {
            useProcurementTrackerStepThree.mockReturnValue({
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
                <ProcurementTrackerStepThree
                    stepStatus="PENDING"
                    stepThreeData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                />
            );

            expect(screen.getByTestId("confirmation-modal")).toBeInTheDocument();
        });

        it("modal has correct heading text", () => {
            useProcurementTrackerStepThree.mockReturnValue({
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
                <ProcurementTrackerStepThree
                    stepStatus="PENDING"
                    stepThreeData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                />
            );

            expect(
                screen.getByText("Are you sure you want to cancel this task? Your input will not be saved.")
            ).toBeInTheDocument();
        });

        it('modal has "Cancel Task" and "Continue Editing" buttons', () => {
            useProcurementTrackerStepThree.mockReturnValue({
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
                <ProcurementTrackerStepThree
                    stepStatus="PENDING"
                    stepThreeData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                />
            );

            expect(screen.getByText("Cancel Task")).toBeInTheDocument();
            expect(screen.getByText("Continue Editing")).toBeInTheDocument();
        });

        it("does not render modal when showModal is false", () => {
            useProcurementTrackerStepThree.mockReturnValue({
                ...defaultHookReturn,
                showModal: false
            });

            render(
                <ProcurementTrackerStepThree
                    stepStatus="PENDING"
                    stepThreeData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                />
            );

            expect(screen.queryByTestId("confirmation-modal")).not.toBeInTheDocument();
        });
    });

    describe("Button Disable Logic", () => {
        it("complete button disabled when no user selected", () => {
            useProcurementTrackerStepThree.mockReturnValue({
                ...defaultHookReturn,
                isSolicitationClosed: true,
                selectedUser: {},
                step3DateCompleted: "01/15/2024"
            });

            render(
                <ProcurementTrackerStepThree
                    stepStatus="PENDING"
                    stepThreeData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                />
            );

            const completeButton = screen.getByRole("button", { name: /complete step 3/i });
            expect(completeButton).toBeDisabled();
        });

        it("complete button disabled when no date completed", () => {
            useProcurementTrackerStepThree.mockReturnValue({
                ...defaultHookReturn,
                isSolicitationClosed: true,
                selectedUser: { id: 123 },
                step3DateCompleted: ""
            });

            render(
                <ProcurementTrackerStepThree
                    stepStatus="PENDING"
                    stepThreeData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                />
            );

            const completeButton = screen.getByRole("button", { name: /complete step 3/i });
            expect(completeButton).toBeDisabled();
        });

        it("complete button disabled when checkbox unchecked", () => {
            useProcurementTrackerStepThree.mockReturnValue({
                ...defaultHookReturn,
                isSolicitationClosed: false,
                selectedUser: { id: 123 },
                step3DateCompleted: "01/15/2024"
            });

            render(
                <ProcurementTrackerStepThree
                    stepStatus="PENDING"
                    stepThreeData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                />
            );

            const completeButton = screen.getByRole("button", { name: /complete step 3/i });
            expect(completeButton).toBeDisabled();
        });

        it("complete button disabled when isDisabled is true", () => {
            useProcurementTrackerStepThree.mockReturnValue({
                ...defaultHookReturn,
                isSolicitationClosed: true,
                selectedUser: { id: 123 },
                step3DateCompleted: "01/15/2024"
            });

            render(
                <ProcurementTrackerStepThree
                    stepStatus="PENDING"
                    stepThreeData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={true}
                />
            );

            const completeButton = screen.getByRole("button", { name: /complete step 3/i });
            expect(completeButton).toBeDisabled();
        });

        it("complete button disabled when validation has errors", () => {
            const mockValidatorWithErrors = {
                getErrors: vi.fn(() => ["Error message"]),
                hasErrors: vi.fn(() => true)
            };

            useProcurementTrackerStepThree.mockReturnValue({
                ...defaultHookReturn,
                isSolicitationClosed: true,
                selectedUser: { id: 123 },
                step3DateCompleted: "01/15/2024",
                validatorRes: mockValidatorWithErrors
            });

            render(
                <ProcurementTrackerStepThree
                    stepStatus="PENDING"
                    stepThreeData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                />
            );

            const completeButton = screen.getByRole("button", { name: /complete step 3/i });
            expect(completeButton).toBeDisabled();
        });

        it("complete button enabled when all conditions met", () => {
            useProcurementTrackerStepThree.mockReturnValue({
                ...defaultHookReturn,
                isSolicitationClosed: true,
                selectedUser: { id: 123 },
                step3DateCompleted: "01/15/2024"
            });

            const stepDataWithDates = {
                ...mockStepData,
                solicitation_period_start_date: "02/01/2024",
                solicitation_period_end_date: "02/28/2024"
            };

            render(
                <ProcurementTrackerStepThree
                    stepStatus="PENDING"
                    stepThreeData={stepDataWithDates}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                />
            );

            const completeButton = screen.getByRole("button", { name: /complete step 3/i });
            expect(completeButton).not.toBeDisabled();
        });
    });

    describe("Notes Editing & Save Notes button", () => {
        it("renders the Save Notes button", () => {
            render(
                <ProcurementTrackerStepThree
                    stepStatus="PENDING"
                    stepThreeData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                />
            );

            const saveNotesButton = screen.getByRole("button", { name: /save notes/i });
            expect(saveNotesButton).toBeInTheDocument();
            expect(saveNotesButton).toHaveAttribute("data-cy", "save-notes-button");
        });

        it("TextArea is enabled regardless of checkbox state", () => {
            useProcurementTrackerStepThree.mockReturnValue({
                ...defaultHookReturn,
                isSolicitationClosed: false
            });

            render(
                <ProcurementTrackerStepThree
                    stepStatus="PENDING"
                    stepThreeData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                />
            );

            // eslint-disable-next-line testing-library/no-node-access
            const textarea = screen.getByTestId("text-area").querySelector("textarea");
            expect(textarea).not.toBeDisabled();
        });

        it("renders existing notes from step3Notes in the TextArea after clicking Edit Notes", () => {
            useProcurementTrackerStepThree.mockReturnValue({
                ...defaultHookReturn,
                step3Notes: "Previously saved notes"
            });

            render(
                <ProcurementTrackerStepThree
                    stepStatus="PENDING"
                    stepThreeData={{ id: 1, notes: "Previously saved notes" }}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                />
            );

            fireEvent.click(screen.getByRole("button", { name: /edit notes/i }));

            // eslint-disable-next-line testing-library/no-node-access
            const textarea = screen.getByTestId("text-area").querySelector("textarea");
            expect(textarea).toHaveValue("Previously saved notes");
            expect(textarea).not.toBeDisabled();
        });

        it("edits existing notes by calling setStep3Notes when the user types", () => {
            useProcurementTrackerStepThree.mockReturnValue({
                ...defaultHookReturn,
                step3Notes: "Previously saved notes"
            });

            render(
                <ProcurementTrackerStepThree
                    stepStatus="PENDING"
                    stepThreeData={{ id: 1, notes: "Previously saved notes" }}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                />
            );

            fireEvent.click(screen.getByRole("button", { name: /edit notes/i }));

            // eslint-disable-next-line testing-library/no-node-access
            const textarea = screen.getByTestId("text-area").querySelector("textarea");
            fireEvent.change(textarea, { target: { value: "Edited notes" } });

            expect(mockSetStep3Notes).toHaveBeenCalledWith("Edited notes");
        });

        it("clicking Save Notes calls handleSaveNotes with stepThreeData.id", () => {
            useProcurementTrackerStepThree.mockReturnValue({ ...defaultHookReturn, step3Notes: "A note" });

            render(
                <ProcurementTrackerStepThree
                    stepStatus="PENDING"
                    stepThreeData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                />
            );

            const saveNotesButton = screen.getByRole("button", { name: /save notes/i });
            fireEvent.click(saveNotesButton);

            expect(mockHandleSaveNotes).toHaveBeenCalledWith(1);
            expect(mockHandleSaveNotes).toHaveBeenCalledTimes(1);
        });

        it("clicking Save Notes does not call handleStep3Complete", () => {
            useProcurementTrackerStepThree.mockReturnValue({ ...defaultHookReturn, step3Notes: "A note" });

            render(
                <ProcurementTrackerStepThree
                    stepStatus="PENDING"
                    stepThreeData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                />
            );

            const saveNotesButton = screen.getByRole("button", { name: /save notes/i });
            fireEvent.click(saveNotesButton);

            expect(mockHandleStep3Complete).not.toHaveBeenCalled();
        });

        it("disables Save Notes until the notes field has input", () => {
            useProcurementTrackerStepThree.mockReturnValue({ ...defaultHookReturn, step3Notes: "" });

            render(
                <ProcurementTrackerStepThree
                    stepStatus="PENDING"
                    stepThreeData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                />
            );

            expect(screen.getByRole("button", { name: /save notes/i })).toBeDisabled();
        });

        it("disables the Save Notes control while a step PATCH is in flight (mutual-exclusion guard)", () => {
            useProcurementTrackerStepThree.mockReturnValue({
                ...defaultHookReturn,
                step3Notes: "A note",
                isStepPatchInFlight: true
            });

            render(
                <ProcurementTrackerStepThree
                    stepStatus="PENDING"
                    stepThreeData={mockStepData}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                />
            );

            expect(screen.getByRole("button", { name: /save notes/i })).toBeDisabled();
        });
    });

    describe("COMPLETED State — Edit Notes", () => {
        beforeEach(() => {
            useProcurementTrackerStepThree.mockReturnValue({
                ...defaultHookReturn,
                step3Notes: "Existing notes",
                step3NotesLabel: "Existing notes"
            });
        });

        it("Edit Notes button is visible when step is in COMPLETED state", () => {
            render(
                <ProcurementTrackerStepThree
                    stepStatus="COMPLETED"
                    stepThreeData={{ id: 1, notes: "Existing notes" }}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                />
            );

            const editNotesButton = screen.getByRole("button", { name: /edit notes/i });
            expect(editNotesButton).toBeInTheDocument();
            expect(editNotesButton).toHaveAttribute("data-cy", "edit-notes-button");
        });

        it("clicking Edit Notes replaces the notes label with a TextArea populated from step3Notes", () => {
            render(
                <ProcurementTrackerStepThree
                    stepStatus="COMPLETED"
                    stepThreeData={{ id: 1, notes: "Existing notes" }}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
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
                <ProcurementTrackerStepThree
                    stepStatus="COMPLETED"
                    stepThreeData={{ id: 1, notes: "Existing notes" }}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                />
            );

            fireEvent.click(screen.getByRole("button", { name: /edit notes/i }));
            expect(screen.getByTestId("text-area")).toBeInTheDocument();
            fireEvent.click(screen.getByRole("button", { name: /^cancel$/i }));
            expect(mockHandleSaveNotes).not.toHaveBeenCalled();
            expect(mockResetStep3Notes).toHaveBeenCalledWith("Existing notes");
            expect(screen.queryByTestId("text-area")).not.toBeInTheDocument();
            expect(screen.getByRole("button", { name: /edit notes/i })).toBeInTheDocument();
        });

        it("clicking Save Notes calls handleSaveNotes with the step id and not handleStep3Complete", () => {
            mockHandleSaveNotes.mockResolvedValue(undefined);

            render(
                <ProcurementTrackerStepThree
                    stepStatus="COMPLETED"
                    stepThreeData={{ id: 1, notes: "Existing notes" }}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                />
            );

            fireEvent.click(screen.getByRole("button", { name: /edit notes/i }));
            fireEvent.click(screen.getByRole("button", { name: /save notes/i }));

            expect(mockHandleSaveNotes).toHaveBeenCalledWith(1);
            expect(mockHandleSaveNotes).toHaveBeenCalledTimes(1);
            expect(mockHandleStep3Complete).not.toHaveBeenCalled();
        });
    });

    describe("Read-Only Mode", () => {
        it("renders TermTags and no form controls when isReadOnly is true and PENDING", () => {
            render(
                <ProcurementTrackerStepThree
                    stepStatus="PENDING"
                    stepThreeData={{ id: 1 }}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                    isReadOnly={true}
                />
            );

            expect(screen.getAllByTestId("term-tag").length).toBeGreaterThan(0);
            expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
            expect(screen.queryByRole("button", { name: /complete step 3/i })).not.toBeInTheDocument();
            expect(screen.queryByTestId("users-combobox")).not.toBeInTheDocument();
        });

        it("shows TBD for empty fields in read-only PENDING mode", () => {
            useProcurementTrackerStepThree.mockReturnValue({
                ...defaultHookReturn,
                step3CompletedByUserName: "",
                step3DateCompletedLabel: "",
                solicitationStartDateLabel: "",
                solicitationEndDateLabel: "",
                step3NotesLabel: ""
            });

            render(
                <ProcurementTrackerStepThree
                    stepStatus="PENDING"
                    stepThreeData={{ id: 1 }}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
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
                <ProcurementTrackerStepThree
                    stepStatus="COMPLETED"
                    stepThreeData={{ id: 1 }}
                    authorizedUsers={mockAllUsers}
                    isDisabled={false}
                    isReadOnly={true}
                />
            );

            expect(screen.getByText(/Solicitation is closed to vendors/i)).toBeInTheDocument();
            expect(screen.getAllByTestId("term-tag").length).toBeGreaterThan(0);
        });
    });

    describe("Contract mod wording", () => {
        const MOD_TEXT =
            "The vendor will review the modification package and send back the budget and any edits or questions. The COR and Contracting Officer will answer the questions and make edits if needed, then the COR will check this step as complete.";

        const renderStep = (stepStatus, props = {}) =>
            render(
                <ProcurementTrackerStepThree
                    stepStatus={stepStatus}
                    stepThreeData={mockStepData}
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
            expect(screen.queryByText(/on the street/)).not.toBeInTheDocument();
        });

        it("uses Clarification & Review's checkbox wording on the mod's step (OPS-6712)", () => {
            renderStep("ACTIVE");

            expect(
                screen.getByLabelText(
                    "The vendor's questions have been answered and any edits to the modification package have been made"
                )
            ).toBeInTheDocument();
            expect(screen.queryByLabelText(/The Solicitation is closed to vendors/)).not.toBeInTheDocument();
        });

        it.each([
            ["active", "ACTIVE", {}],
            ["completed", "COMPLETED", {}],
            ["read-only", "COMPLETED", { isReadOnly: true }]
        ])("doesn't ask for a solicitation period on the mod's %s step (OPS-6712)", (_label, stepStatus, props) => {
            renderStep(stepStatus, props);

            expect(screen.queryByText(/Solicitation Period/)).not.toBeInTheDocument();
        });

        const completeWithoutSolicitationDates = (isContractMod) => {
            useProcurementTrackerStepThree.mockReturnValue({
                ...defaultHookReturn,
                isSolicitationClosed: true,
                selectedUser: { id: 123 },
                step3DateCompleted: "01/15/2024",
                solicitationPeriodStartDate: "",
                solicitationPeriodEndDate: ""
            });
            renderStep("ACTIVE", { isContractMod });
            return screen.getByRole("button", { name: /complete step 3/i });
        };

        it("can be completed without solicitation dates on a contract mod (OPS-6712)", () => {
            expect(completeWithoutSolicitationDates(true)).toBeEnabled();
        });

        it("still needs solicitation dates to complete an initial award's step", () => {
            expect(completeWithoutSolicitationDates(false)).toBeDisabled();
        });

        it("keeps the initial award's wording without the flag", () => {
            renderStep("ACTIVE", { isContractMod: false });

            expect(screen.getByText(/on the street/)).toBeInTheDocument();
            expect(screen.queryByText(MOD_TEXT)).not.toBeInTheDocument();
        });
    });
});
