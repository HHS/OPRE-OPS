/**
 * The label that distinguishes a Services Component from a legacy sub-component sharing its
 * same `number` (e.g. "2" for the parent vs. "2-A" for sub-component "A"). Mirrors the grouping
 * label `decorateBudgetLinesForEditor` stamps onto budget lines, so a budget line's
 * `serviceComponentGroupingLabel` can be compared directly against an SC's own label computed
 * here (OPS-3268: matching by bare `number` alone would incorrectly treat a parent and its
 * sub-component as the same SC).
 * @param {object} [servicesComponent]
 * @returns {string}
 */
export const getServiceComponentGroupingLabel = (servicesComponent) =>
    servicesComponent?.sub_component
        ? `${servicesComponent.number}-${servicesComponent.sub_component}`
        : `${servicesComponent?.number}`;

const findServicesComponentByNumber = (servicesComponents, number) => {
    if (!servicesComponents) return;
    return servicesComponents.find((sc) => {
        const scGroupingLabel = sc.sub_component ? `${sc.number}-${String(sc.sub_component)}` : `${sc.number}`;
        return scGroupingLabel === number;
    });
};
export const findPeriodStart = (servicesComponents, servicesComponentNumber) => {
    const servicesComponent = findServicesComponentByNumber(servicesComponents, servicesComponentNumber);
    return servicesComponent?.period_start;
};

export const findPeriodEnd = (servicesComponents, servicesComponentNumber) => {
    const servicesComponent = findServicesComponentByNumber(servicesComponents, servicesComponentNumber);
    return servicesComponent?.period_end;
};

export const findDescription = (servicesComponents, servicesComponentNumber) => {
    const servicesComponent = findServicesComponentByNumber(servicesComponents, servicesComponentNumber);
    return servicesComponent?.description;
};
export const findIfOptional = (servicesComponents, servicesComponentNumber) => {
    const servicesComponent = findServicesComponentByNumber(servicesComponents, servicesComponentNumber);
    return servicesComponent?.optional;
};
