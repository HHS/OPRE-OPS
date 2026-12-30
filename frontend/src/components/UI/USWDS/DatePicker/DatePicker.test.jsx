import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { vi } from "vitest";
import userEvent from "@testing-library/user-event";
import DatePicker from "./DatePicker";

describe("DatePicker", () => {
    const defaultProps = {
        id: "test-datepicker",
        name: "test-datepicker",
        label: "Test Date",
        onChange: vi.fn()
    };

    const getExternalInput = () => {
        return screen.getByRole("textbox", { name: "Test Date" });
    };

    beforeEach(() => {
        vi.clearAllMocks();
    });

    describe("keepInputWidth", () => {
        const hint = "The date you expect this step to be completed (mm/dd/yyyy)";

        it("keeps the input at its own width and lets the hint run past it", () => {
            render(
                <DatePicker
                    {...defaultProps}
                    hint={hint}
                    keepInputWidth
                />
            );

            expect(screen.getByText(hint)).toHaveClass("usa-hint");
            expect(screen.getByText(hint).className).toMatch(/hintPastInput/);
            // eslint-disable-next-line testing-library/no-node-access
            expect(getExternalInput().closest(".usa-date-picker")).toHaveClass("display-inline-block");
        });

        it("leaves the hint and input as they are by default", () => {
            render(
                <DatePicker
                    {...defaultProps}
                    hint={hint}
                />
            );

            expect(screen.getByText(hint).className).not.toMatch(/hintPastInput/);
            // eslint-disable-next-line testing-library/no-node-access
            expect(getExternalInput().closest(".usa-date-picker")).not.toHaveClass("display-inline-block");
        });
    });

    it("renders correctly with minimum props", () => {
        render(<DatePicker {...defaultProps} />);
        expect(screen.getByText("Test Date")).toBeInTheDocument();
        expect(getExternalInput()).toBeInTheDocument();
    });

    it("calls onChange with the correct value when a valid date is entered", async () => {
        render(<DatePicker {...defaultProps} />);
        const input = getExternalInput();

        await userEvent.type(input, "01/01/2048");
        fireEvent.blur(input);

        await waitFor(() => {
            expect(defaultProps.onChange).toHaveBeenCalledWith(
                expect.objectContaining({
                    target: expect.objectContaining({
                        name: "test-datepicker",
                        value: "01/01/2048"
                    })
                })
            );
        });

        // Check that the last call to onChange has the correct value
        const lastCall = defaultProps.onChange.mock.calls[defaultProps.onChange.mock.calls.length - 1];
        expect(lastCall[0].target.value).toBe("01/01/2048");
    });

    it("calls onChange with the entered value even when an invalid date is entered", async () => {
        render(<DatePicker {...defaultProps} />);
        const input = getExternalInput();

        await userEvent.type(input, "invalid");
        fireEvent.blur(input);

        await waitFor(() => {
            expect(defaultProps.onChange).toHaveBeenCalledWith(
                expect.objectContaining({
                    target: expect.objectContaining({
                        name: "test-datepicker",
                        value: "invalid"
                    })
                })
            );
        });
    });

    it("handles error messages correctly", async () => {
        const { rerender } = render(<DatePicker {...defaultProps} />);

        // No error message initially
        expect(screen.queryByRole("alert")).not.toBeInTheDocument();

        // Rerender with an error message
        rerender(
            <DatePicker
                {...defaultProps}
                messages={["Invalid date"]}
            />
        );

        await waitFor(() => {
            expect(screen.getByRole("alert")).toHaveTextContent("Invalid date");
        });

        // Rerender without error message
        rerender(<DatePicker {...defaultProps} />);

        expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    });

    it("keeps USWDS working when an error message appears and the input is cleared", async () => {
        const { rerender } = render(<DatePicker {...defaultProps} />);

        rerender(
            <DatePicker
                {...defaultProps}
                messages={["Invalid date"]}
            />
        );

        // React must not rewrite the className USWDS put on the input it enhanced
        const [internalInput] = screen.getAllByRole("textbox", { hidden: true });
        expect(internalInput).toHaveClass("usa-date-picker__internal-input");
        expect(getExternalInput()).toHaveClass("usa-input--error");

        // USWDS reads the internal input on every keystroke; clearing must not throw
        await userEvent.type(getExternalInput(), "10/1/25");
        await userEvent.clear(getExternalInput());
        expect(getExternalInput()).toHaveValue("");
    });

    it("marks the visible input as errored when mounted with a message", () => {
        render(
            <DatePicker
                {...defaultProps}
                messages={["Invalid date"]}
            />
        );

        expect(getExternalInput()).toHaveClass("usa-input--error");
    });

    it("should disable the input when isDisabled is true", () => {
        render(
            <DatePicker
                {...defaultProps}
                isDisabled={true}
            />
        );
        const input = getExternalInput();
        expect(input).toBeDisabled();
    });

    it("should enable the input when isDisabled is false", () => {
        render(
            <DatePicker
                {...defaultProps}
                isDisabled={false}
            />
        );
        const input = getExternalInput();
        expect(input).not.toBeDisabled();
    });

    it("should enable the input when isDisabled is not provided (default behavior)", () => {
        render(<DatePicker {...defaultProps} />);
        const input = getExternalInput();
        expect(input).not.toBeDisabled();
    });

    it("should not allow user interaction when disabled", async () => {
        render(
            <DatePicker
                {...defaultProps}
                isDisabled={true}
            />
        );
        const input = getExternalInput();

        // Try to type in the disabled input
        await userEvent.type(input, "01/01/2048");

        // The value should remain empty since the input is disabled
        expect(input.value).toBe("");
        expect(defaultProps.onChange).not.toHaveBeenCalled();
    });

    it("should allow user interaction when not disabled", async () => {
        render(
            <DatePicker
                {...defaultProps}
                isDisabled={false}
            />
        );
        const input = getExternalInput();

        await userEvent.type(input, "01/01/2048");
        fireEvent.blur(input);

        await waitFor(() => {
            expect(defaultProps.onChange).toHaveBeenCalled();
        });
    });

    it("syncs disabled state when isDisabled prop changes", async () => {
        const { rerender } = render(
            <DatePicker
                {...defaultProps}
                isDisabled={false}
            />
        );

        const input = getExternalInput();
        const button = screen.getByRole("button");

        // Initially not disabled
        expect(input).not.toBeDisabled();
        expect(button).not.toBeDisabled();

        // Rerender with isDisabled=true
        rerender(
            <DatePicker
                {...defaultProps}
                isDisabled={true}
            />
        );

        // Should now be disabled
        await waitFor(() => {
            expect(input).toBeDisabled();
            expect(button).toBeDisabled();
        });
    });

    it("syncs disabled state from true to false", async () => {
        const { rerender } = render(
            <DatePicker
                {...defaultProps}
                isDisabled={true}
            />
        );

        const input = getExternalInput();
        const button = screen.getByRole("button");

        // Initially disabled
        expect(input).toBeDisabled();
        expect(button).toBeDisabled();

        // Rerender with isDisabled=false
        rerender(
            <DatePicker
                {...defaultProps}
                isDisabled={false}
            />
        );

        // Should now be enabled
        await waitFor(() => {
            expect(input).not.toBeDisabled();
            expect(button).not.toBeDisabled();
        });
    });
});
