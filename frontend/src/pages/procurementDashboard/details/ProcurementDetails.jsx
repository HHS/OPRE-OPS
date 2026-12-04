import { useMemo } from "react";
import { useGetUsersQuery } from "../../../api/opsAPI";
import { BLI_STATUS } from "../../../helpers/budgetLines.helpers";
import { getCurrentTrackerPerAgreement } from "../../../helpers/procurementTracker.helpers";
import DetailsBuilderAccordion from "./DetailsBuilderAccordion";
import ProcurementDetailsStep from "./ProcurementDetailsStep";

const ProcurementDetails = ({
    fiscalYear,
    agreements,
    procurementTrackers,
    procurementStepSummary,
    procurementDaysInStep
}) => {
    const { data: users = [] } = useGetUsersQuery();

    const userNameById = useMemo(() => {
        const map = {};
        for (const user of users) {
            map[user.id] = user.display_name ?? user.full_name;
        }
        return map;
    }, [users]);

    const WIZARD_STEPS = [
        "Acquisition Planning",
        "Pre-Solicitation",
        "Solicitation",
        "Evaluation",
        "Pre-Award",
        "Award"
    ];

    const stepsToRender = WIZARD_STEPS.map((stepName, index) => ({
        id: `default-step-${index + 1}`,
        step_number: index + 1,
        step_type: stepName
    }));

    // An agreement with a contract mod has a tracker per procurement cycle (OPS-6513); list it
    // once, at its current tracker's step and with that tracker's target dates.
    const currentTrackers = useMemo(() => getCurrentTrackerPerAgreement(procurementTrackers), [procurementTrackers]);

    const targetDateByStepAndAgreement = useMemo(() => {
        const map = {};
        for (const tracker of currentTrackers) {
            for (const step of tracker.steps ?? []) {
                if (!map[step.step_number]) {
                    map[step.step_number] = {};
                }
                map[step.step_number][tracker.agreement_id] = step.target_completion_date ?? null;
            }
        }
        return map;
    }, [currentTrackers]);

    const daysInStep = procurementDaysInStep ?? {};

    const agreementsByStep = useMemo(() => {
        const agreementById = Object.fromEntries(agreements.map((agreement) => [agreement.id, agreement]));
        const result = {};

        for (const tracker of currentTrackers) {
            const agreement = agreementById[tracker.agreement_id];
            if (!agreement) continue;

            const hasExecutingBli = (agreement.budget_line_items || []).some(
                (bli) => bli.fiscal_year === fiscalYear && bli.status === BLI_STATUS.EXECUTING
            );
            if (!hasExecutingBli) continue;

            const step = tracker.active_step_number;
            if (!result[step]) result[step] = [];
            result[step].push(agreement);
        }

        return result;
    }, [agreements, currentTrackers, fiscalYear]);

    return (
        <>
            <h2 className="margin-top-4">Procurement Details</h2>
            <p className="line-height-alt-4 margin-bottom-5">
                This is a detailed view of agreements currently in each procurement step for FY {fiscalYear}. Each step
                includes a description of the tasks being completed, an overview of agreements, budget lines, and
                portfolios, as well as a list of agreements and their status.
            </p>
            {stepsToRender.map((step) => {
                return (
                    <DetailsBuilderAccordion
                        step={step}
                        totalSteps={WIZARD_STEPS.length}
                        key={`${step.id}`}
                    >
                        <ProcurementDetailsStep
                            agreements={agreementsByStep[step.step_number] ?? []}
                            agreementsPerStep={procurementStepSummary?.step_data[step.step_number - 1]?.agreements}
                            stepType={step.step_type}
                            userNameById={userNameById}
                            targetDateByAgreementId={targetDateByStepAndAgreement[step.step_number] ?? {}}
                            daysInStepByAgreementId={daysInStep[step.step_number] ?? {}}
                            fiscalYear={fiscalYear}
                        />
                    </DetailsBuilderAccordion>
                );
            })}
        </>
    );
};

export default ProcurementDetails;
