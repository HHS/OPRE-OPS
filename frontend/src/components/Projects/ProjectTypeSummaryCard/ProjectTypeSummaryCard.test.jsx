import { render, screen } from "@testing-library/react";
import { describe, it, expect, vi } from "vitest";
import ProjectTypeSummaryCard from "./ProjectTypeSummaryCard";

vi.mock("../../UI/DataViz/ResponsiveDonutWithInnerPercent", () => ({
    default: ({ data, ariaLabel }) => (
        <div
            data-testid="donut-chart"
            data-chart-values={JSON.stringify(data.map((d) => d.value))}
            data-aria-label={ariaLabel}
        />
    )
}));

vi.mock("../../UI/DataViz/ResponsiveDonutWithInnerPercent/CustomLayerComponent", () => ({
    default: () => () => null
}));

const testSummary = {
    total_projects: 15,
    projects_by_type: {
        RESEARCH: 13,
        ADMINISTRATIVE: 2
    },
    amounts_by_type: {
        RESEARCH: { amount: 7000000, percent: 70 },
        ADMINISTRATIVE: { amount: 3000000, percent: 30 }
    }
};

const tinySliceSummary = {
    amounts_by_type: {
        RESEARCH: { amount: 3557011799.2, percent: 100 },
        ADMINISTRATIVE: { amount: 301500, percent: 0 }
    }
};

describe("ProjectTypeSummaryCard", () => {
    it("renders the title", () => {
        render(
            <ProjectTypeSummaryCard
                title="FY 2025 Projects by Type"
                summary={testSummary}
            />
        );
        expect(screen.getByText("FY 2025 Projects by Type")).toBeInTheDocument();
    });

    it("renders a legend item for each project type", () => {
        render(
            <ProjectTypeSummaryCard
                title="FY 2025 Projects by Type"
                summary={testSummary}
            />
        );
        expect(screen.getByText("Research")).toBeInTheDocument();
        expect(screen.getByText("Administrative")).toBeInTheDocument();
    });

    it("renders dollar amounts for each type", () => {
        render(
            <ProjectTypeSummaryCard
                title="FY 2025 Projects by Type"
                summary={testSummary}
            />
        );
        expect(screen.getByText("$7,000,000.00")).toBeInTheDocument();
        expect(screen.getByText("$3,000,000.00")).toBeInTheDocument();
    });

    it("renders percent tags for each type", () => {
        render(
            <ProjectTypeSummaryCard
                title="FY 2025 Projects by Type"
                summary={testSummary}
            />
        );
        expect(screen.getByText("70%")).toBeInTheDocument();
        expect(screen.getByText("30%")).toBeInTheDocument();
    });

    it("renders a Technical Assistance legend row and chart slice alongside the other types", () => {
        const threeTypeSummary = {
            amounts_by_type: {
                RESEARCH: { amount: 7000000 },
                ADMINISTRATIVE: { amount: 2000000 },
                TECHNICAL_ASSISTANCE: { amount: 1000000 }
            }
        };
        render(
            <ProjectTypeSummaryCard
                title="FY 2025 Projects by Type"
                summary={threeTypeSummary}
            />
        );
        expect(screen.getByText("Technical Assistance")).toBeInTheDocument();
        expect(screen.getByTestId("donut-chart")).toHaveAttribute(
            "data-chart-values",
            JSON.stringify([7000000, 2000000, 1000000])
        );
    });

    it("shows '<1%' for tiny non-zero peer and '99%' for the dominant type (Figma: no >99%)", () => {
        render(
            <ProjectTypeSummaryCard
                title="FY 2025 Projects by Type"
                summary={tinySliceSummary}
            />
        );
        // Dominant item must not show 100% or >99% when other non-zero items exist
        expect(screen.queryByText("100%")).not.toBeInTheDocument();
        expect(screen.queryByText(">99%")).not.toBeInTheDocument();
        expect(screen.getByText("99%")).toBeInTheDocument();
        expect(screen.getByText("<1%")).toBeInTheDocument();
    });

    it("dominant type shows '99%' (not '>99%') when non-zero peers exist", () => {
        render(
            <ProjectTypeSummaryCard
                title="FY 2025 Projects by Type"
                summary={{
                    amounts_by_type: {
                        RESEARCH: { amount: 9960 },
                        ADMINISTRATIVE: { amount: 40 }
                    }
                }}
            />
        );
        expect(screen.getByText("99%")).toBeInTheDocument();
        expect(screen.queryByText(">99%")).not.toBeInTheDocument();
        expect(screen.queryByText("100%")).not.toBeInTheDocument();
    });

    it("renders the donut chart when totalAmount > 0", () => {
        render(
            <ProjectTypeSummaryCard
                title="FY 2025 Projects by Type"
                summary={testSummary}
            />
        );
        expect(screen.getByTestId("donut-chart")).toBeInTheDocument();
    });

    it("passes real values to the donut chart (arc flooring now handled inside ResponsiveDonutWithInnerPercent)", () => {
        render(
            <ProjectTypeSummaryCard
                title="FY 2025 Projects by Type"
                summary={tinySliceSummary}
            />
        );
        const chart = screen.getByTestId("donut-chart");
        const chartValues = JSON.parse(chart.getAttribute("data-chart-values"));
        const researchAmount = tinySliceSummary.amounts_by_type.RESEARCH.amount;
        const adminAmount = tinySliceSummary.amounts_by_type.ADMINISTRATIVE.amount;

        // Component now passes real values; donut floors internally.
        expect(chartValues[0]).toBe(researchAmount);
        expect(chartValues[1]).toBe(adminAmount);
    });

    it("does not alter chart values when all slices are already above the minimum", () => {
        render(
            <ProjectTypeSummaryCard
                title="FY 2025 Projects by Type"
                summary={testSummary}
            />
        );
        const chart = screen.getByTestId("donut-chart");
        const chartValues = JSON.parse(chart.getAttribute("data-chart-values"));
        // Real values passed through unchanged — component no longer floors locally
        expect(chartValues[0]).toBe(7000000);
        expect(chartValues[1]).toBe(3000000);
    });

    it("shows each type's name, dollar amount and percent as text, so the legend carries the data without the chart", () => {
        render(
            <ProjectTypeSummaryCard
                title="FY 2025 Projects by Type"
                summary={{
                    amounts_by_type: {
                        RESEARCH: { amount: 7000000 },
                        ADMINISTRATIVE: { amount: 2000000 },
                        TECHNICAL_ASSISTANCE: { amount: 1000000 }
                    }
                }}
            />
        );
        ["Research", "Administrative", "Technical Assistance"].forEach((name) => {
            expect(screen.getByText(name)).toBeInTheDocument();
        });
        ["$7,000,000.00", "$2,000,000.00", "$1,000,000.00"].forEach((amount) => {
            expect(screen.getByText(amount)).toBeInTheDocument();
        });
        ["70%", "20%", "10%"].forEach((percent) => {
            expect(screen.getByText(percent)).toBeInTheDocument();
        });
    });

    it("still shows every type's name, amount and percent in the legend when the total is $0", () => {
        render(
            <ProjectTypeSummaryCard
                title="FY 2025 Projects by Type"
                summary={{
                    amounts_by_type: {
                        RESEARCH: { amount: 0 },
                        ADMINISTRATIVE: { amount: 0 },
                        TECHNICAL_ASSISTANCE: { amount: 0 }
                    }
                }}
            />
        );
        ["Research", "Administrative", "Technical Assistance"].forEach((name) => {
            expect(screen.getByText(name)).toBeInTheDocument();
        });
        expect(screen.getAllByText("$0")).toHaveLength(3);
        expect(screen.getAllByText("0%")).toHaveLength(3);
    });

    it("does not render the donut chart when all amounts are 0", () => {
        render(
            <ProjectTypeSummaryCard
                title="FY 2025 Projects by Type"
                summary={{
                    amounts_by_type: {
                        RESEARCH: { amount: 0, percent: 0 },
                        ADMINISTRATIVE: { amount: 0, percent: 0 }
                    }
                }}
            />
        );
        expect(screen.queryByTestId("donut-chart")).not.toBeInTheDocument();
    });

    it("handles null summary gracefully", () => {
        render(
            <ProjectTypeSummaryCard
                title="FY 2025 Projects by Type"
                summary={null}
            />
        );
        expect(screen.queryByTestId("donut-chart")).not.toBeInTheDocument();
    });

    it("handles undefined summary gracefully", () => {
        render(<ProjectTypeSummaryCard title="FY 2025 Projects by Type" />);
        expect(screen.queryByTestId("donut-chart")).not.toBeInTheDocument();
    });

    it("renders chart and legend correctly when only one project type has a non-zero value", () => {
        render(
            <ProjectTypeSummaryCard
                title="FY 2025 Projects by Type"
                summary={{
                    amounts_by_type: {
                        RESEARCH: { amount: 1000000 },
                        ADMINISTRATIVE: { amount: 0 }
                    }
                }}
            />
        );
        // totalAmount = 1000000 > 0 → chart is shown
        expect(screen.getByTestId("donut-chart")).toBeInTheDocument();
        // Sole non-zero type shows 100% (no non-zero peers)
        expect(screen.getByText("100%")).toBeInTheDocument();
        // Zero peer shows 0%
        expect(screen.getByText("0%")).toBeInTheDocument();
    });

    it("forwards the ariaLabel prop to ResponsiveDonutWithInnerPercent", () => {
        render(
            <ProjectTypeSummaryCard
                title="FY 2025 Projects by Type"
                summary={testSummary}
            />
        );
        const chart = screen.getByTestId("donut-chart");
        expect(chart).toHaveAttribute("data-aria-label", "Donut chart showing project budget by type");
    });
});
