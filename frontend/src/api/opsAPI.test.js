// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { server } from "../tests/mocks";
import { http, HttpResponse } from "msw";
import { setupStore } from "../store";
import { opsApi } from "./opsAPI";
import { BLI_STATUS } from "../helpers/budgetLines.helpers";

// Helper function to create a test store for RTK Query testing
function setupApiStore(api, preloadedState) {
    return {
        store: setupStore(preloadedState)
    };
}

beforeEach(() => {
    global.localStorage = {
        getItem: vi.fn(() => null),
        setItem: vi.fn(),
        removeItem: vi.fn()
    };
});

describe("opsAPI - Agreements Pagination", () => {
    afterEach(() => server.resetHandlers());

    describe("Query Parameter Construction", () => {
        it("should add pagination parameters when page and limit provided", async () => {
            let capturedUrl = "";
            server.use(
                http.get("*/api/v1/agreements/", ({ request }) => {
                    capturedUrl = request.url;
                    return HttpResponse.json({
                        data: [],
                        count: 0,
                        limit: 10,
                        offset: 0
                    });
                })
            );

            const storeRef = setupApiStore(opsApi);
            await storeRef.store.dispatch(
                opsApi.endpoints.getAgreements.initiate({
                    filters: {
                        fiscalYear: [],
                        portfolio: [],
                        projectTitle: [],
                        agreementType: [],
                        agreementName: [],
                        contractNumber: []
                    },
                    onlyMy: false,
                    sortConditions: null,
                    sortDescending: false,
                    page: 0,
                    limit: 10
                })
            );

            expect(capturedUrl).toContain("limit=10");
            expect(capturedUrl).toContain("offset=0");
        });

        it("should calculate offset correctly (offset = page * limit)", async () => {
            let capturedUrl = "";
            server.use(
                http.get("*/api/v1/agreements/", ({ request }) => {
                    capturedUrl = request.url;
                    return HttpResponse.json({
                        data: [],
                        count: 50,
                        limit: 10,
                        offset: 20
                    });
                })
            );

            const storeRef = setupApiStore(opsApi);
            await storeRef.store.dispatch(
                opsApi.endpoints.getAgreements.initiate({
                    filters: {
                        fiscalYear: [],
                        portfolio: [],
                        projectTitle: [],
                        agreementType: [],
                        agreementName: [],
                        contractNumber: []
                    },
                    onlyMy: false,
                    sortConditions: null,
                    sortDescending: false,
                    page: 2, // page 2 with limit 10 should be offset 20
                    limit: 10
                })
            );

            expect(capturedUrl).toContain("limit=10");
            expect(capturedUrl).toContain("offset=20");
        });

        it("should use default limit of 10 when not specified", async () => {
            let capturedUrl = "";
            server.use(
                http.get("*/api/v1/agreements/", ({ request }) => {
                    capturedUrl = request.url;
                    return HttpResponse.json({
                        data: [],
                        count: 0,
                        limit: 10,
                        offset: 0
                    });
                })
            );

            const storeRef = setupApiStore(opsApi);
            await storeRef.store.dispatch(
                opsApi.endpoints.getAgreements.initiate({
                    filters: {
                        fiscalYear: [],
                        portfolio: [],
                        projectTitle: [],
                        agreementType: [],
                        agreementName: [],
                        contractNumber: []
                    },
                    onlyMy: false,
                    sortConditions: null,
                    sortDescending: false,
                    page: 0
                    // limit not specified, should default to 10
                })
            );

            expect(capturedUrl).toContain("limit=10");
        });

        it("should omit pagination params when page not provided", async () => {
            let capturedUrl = "";
            server.use(
                http.get("*/api/v1/agreements/", ({ request }) => {
                    capturedUrl = request.url;
                    return HttpResponse.json([
                        { id: 1, name: "Agreement 1" },
                        { id: 2, name: "Agreement 2" }
                    ]);
                })
            );

            const storeRef = setupApiStore(opsApi);
            await storeRef.store.dispatch(
                opsApi.endpoints.getAgreements.initiate({
                    filters: {
                        fiscalYear: [],
                        portfolio: [],
                        projectTitle: [],
                        agreementType: [],
                        agreementName: [],
                        contractNumber: []
                    },
                    onlyMy: false,
                    sortConditions: null,
                    sortDescending: false
                    // page not provided
                })
            );

            expect(capturedUrl).not.toContain("limit=");
            expect(capturedUrl).not.toContain("offset=");
        });
    });

    describe("transformResponse", () => {
        it("should transform new wrapped format with 'data' key", async () => {
            server.use(
                http.get("*/api/v1/agreements/", () => {
                    return HttpResponse.json({
                        data: [
                            { id: 1, name: "Agreement 1" },
                            { id: 2, name: "Agreement 2" }
                        ],
                        count: 50,
                        limit: 10,
                        offset: 0
                    });
                })
            );

            const storeRef = setupApiStore(opsApi);
            const result = await storeRef.store.dispatch(
                opsApi.endpoints.getAgreements.initiate({
                    filters: {
                        fiscalYear: [],
                        portfolio: [],
                        projectTitle: [],
                        agreementType: [],
                        agreementName: [],
                        contractNumber: []
                    },
                    onlyMy: false,
                    sortConditions: null,
                    sortDescending: false,
                    page: 0,
                    limit: 10
                })
            );

            expect(result.data).toEqual({
                agreements: [
                    { id: 1, name: "Agreement 1" },
                    { id: 2, name: "Agreement 2" }
                ],
                count: 50,
                limit: 10,
                offset: 0,
                totals: null,
                procurement_overview: null,
                procurement_step_summary: null,
                procurement_days_in_step: null
            });
        });

        it("should handle old 'agreements' key format (backward compatibility)", async () => {
            server.use(
                http.get("*/api/v1/agreements/", () => {
                    return HttpResponse.json({
                        agreements: [
                            { id: 1, name: "Agreement 1" },
                            { id: 2, name: "Agreement 2" }
                        ],
                        count: 50,
                        limit: 10,
                        offset: 0
                    });
                })
            );

            const storeRef = setupApiStore(opsApi);
            const result = await storeRef.store.dispatch(
                opsApi.endpoints.getAgreements.initiate({
                    filters: {
                        fiscalYear: [],
                        portfolio: [],
                        projectTitle: [],
                        agreementType: [],
                        agreementName: [],
                        contractNumber: []
                    },
                    onlyMy: false,
                    sortConditions: null,
                    sortDescending: false,
                    page: 0,
                    limit: 10
                })
            );

            expect(result.data).toEqual({
                agreements: [
                    { id: 1, name: "Agreement 1" },
                    { id: 2, name: "Agreement 2" }
                ],
                count: 50,
                limit: 10,
                offset: 0,
                totals: null,
                procurement_overview: null,
                procurement_step_summary: null,
                procurement_days_in_step: null
            });
        });

        it("should handle legacy array format (backward compatibility)", async () => {
            server.use(
                http.get("*/api/v1/agreements/", () => {
                    return HttpResponse.json([
                        { id: 1, name: "Agreement 1" },
                        { id: 2, name: "Agreement 2" }
                    ]);
                })
            );

            const storeRef = setupApiStore(opsApi);
            const result = await storeRef.store.dispatch(
                opsApi.endpoints.getAgreements.initiate({
                    filters: {
                        fiscalYear: [],
                        portfolio: [],
                        projectTitle: [],
                        agreementType: [],
                        agreementName: [],
                        contractNumber: []
                    },
                    onlyMy: false,
                    sortConditions: null,
                    sortDescending: false
                })
            );

            expect(result.data).toEqual({
                agreements: [
                    { id: 1, name: "Agreement 1" },
                    { id: 2, name: "Agreement 2" }
                ],
                count: 2,
                limit: 2,
                offset: 0,
                totals: null,
                procurement_overview: null,
                procurement_step_summary: null,
                procurement_days_in_step: null
            });
        });

        it("should handle empty wrapped response", async () => {
            server.use(
                http.get("*/api/v1/agreements/", () => {
                    return HttpResponse.json({
                        data: [],
                        count: 0,
                        limit: 10,
                        offset: 0
                    });
                })
            );

            const storeRef = setupApiStore(opsApi);
            const result = await storeRef.store.dispatch(
                opsApi.endpoints.getAgreements.initiate({
                    filters: {
                        fiscalYear: [],
                        portfolio: [],
                        projectTitle: [],
                        agreementType: [],
                        agreementName: [],
                        contractNumber: []
                    },
                    onlyMy: false,
                    sortConditions: null,
                    sortDescending: false,
                    page: 0,
                    limit: 10
                })
            );

            expect(result.data).toEqual({
                agreements: [],
                count: 0,
                limit: 10,
                offset: 0,
                totals: null,
                procurement_overview: null,
                procurement_step_summary: null,
                procurement_days_in_step: null
            });
        });

        it("should preserve all metadata (count, limit, offset)", async () => {
            server.use(
                http.get("*/api/v1/agreements/", () => {
                    return HttpResponse.json({
                        data: [{ id: 1, name: "Agreement 1" }],
                        count: 100,
                        limit: 25,
                        offset: 50
                    });
                })
            );

            const storeRef = setupApiStore(opsApi);
            const result = await storeRef.store.dispatch(
                opsApi.endpoints.getAgreements.initiate({
                    filters: {
                        fiscalYear: [],
                        portfolio: [],
                        projectTitle: [],
                        agreementType: [],
                        agreementName: [],
                        contractNumber: []
                    },
                    onlyMy: false,
                    sortConditions: null,
                    sortDescending: false,
                    page: 2,
                    limit: 25
                })
            );

            expect(result.data.count).toBe(100);
            expect(result.data.limit).toBe(25);
            expect(result.data.offset).toBe(50);
        });
    });

    describe("Filter Query Parameters", () => {
        it("should include a division param per selected COR's division", async () => {
            let capturedUrl = "";
            server.use(
                http.get("*/api/v1/agreements/", ({ request }) => {
                    capturedUrl = request.url;
                    return HttpResponse.json({ data: [], count: 0, limit: 10, offset: 0 });
                })
            );

            const storeRef = setupApiStore(opsApi);
            await storeRef.store.dispatch(
                opsApi.endpoints.getAgreements.initiate({
                    filters: {
                        division: [
                            { id: 1, name: "Division A", abbreviation: "DA" },
                            { id: 2, name: "Division B", abbreviation: "DB" }
                        ]
                    },
                    onlyMy: false,
                    sortConditions: null,
                    sortDescending: false,
                    page: 0,
                    limit: 10
                })
            );

            const params = new URL(capturedUrl).searchParams;
            expect(params.getAll("division")).toEqual(["1", "2"]);
        });

        it("should include a cor_id param per selected COR, alongside division", async () => {
            let capturedUrl = "";
            server.use(
                http.get("*/api/v1/agreements/", ({ request }) => {
                    capturedUrl = request.url;
                    return HttpResponse.json({ data: [], count: 0, limit: 10, offset: 0 });
                })
            );

            const storeRef = setupApiStore(opsApi);
            await storeRef.store.dispatch(
                opsApi.endpoints.getAgreements.initiate({
                    filters: {
                        division: [{ id: 1, name: "Division A", abbreviation: "DA" }],
                        cor: [
                            { id: 21, name: "Hank Smith", division_id: 2 },
                            { id: 22, name: "No Division", division_id: null }
                        ]
                    },
                    onlyMy: false,
                    sortConditions: null,
                    sortDescending: false,
                    page: 0,
                    limit: 10
                })
            );

            const params = new URL(capturedUrl).searchParams;
            expect(params.getAll("cor_id")).toEqual(["21", "22"]);
            expect(params.getAll("division")).toEqual(["1"]);
        });

        it("should omit the cor_id param when no COR is selected", async () => {
            let capturedUrl = "";
            server.use(
                http.get("*/api/v1/agreements/", ({ request }) => {
                    capturedUrl = request.url;
                    return HttpResponse.json({ data: [], count: 0, limit: 10, offset: 0 });
                })
            );

            const storeRef = setupApiStore(opsApi);
            await storeRef.store.dispatch(
                opsApi.endpoints.getAgreements.initiate({
                    filters: { cor: [] },
                    onlyMy: false,
                    sortConditions: null,
                    sortDescending: false,
                    page: 0,
                    limit: 10
                })
            );

            expect(new URL(capturedUrl).searchParams.has("cor_id")).toBe(false);
        });

        it("should omit the division param when no COR's division is selected", async () => {
            let capturedUrl = "";
            server.use(
                http.get("*/api/v1/agreements/", ({ request }) => {
                    capturedUrl = request.url;
                    return HttpResponse.json({ data: [], count: 0, limit: 10, offset: 0 });
                })
            );

            const storeRef = setupApiStore(opsApi);
            await storeRef.store.dispatch(
                opsApi.endpoints.getAgreements.initiate({
                    filters: { division: [] },
                    onlyMy: false,
                    sortConditions: null,
                    sortDescending: false,
                    page: 0,
                    limit: 10
                })
            );

            expect(new URL(capturedUrl).searchParams.has("division")).toBe(false);
        });

        it("should include project_id params for projectTitle filter", async () => {
            let capturedUrl = "";
            server.use(
                http.get("*/api/v1/agreements/", ({ request }) => {
                    capturedUrl = request.url;
                    return HttpResponse.json({ data: [], count: 0, limit: 10, offset: 0 });
                })
            );

            const storeRef = setupApiStore(opsApi);
            await storeRef.store.dispatch(
                opsApi.endpoints.getAgreements.initiate({
                    filters: {
                        fiscalYear: [],
                        portfolio: [],
                        projectTitle: [
                            { id: 1, title: "Project A" },
                            { id: 2, title: "Project B" }
                        ],
                        agreementType: [],
                        agreementName: [],
                        contractNumber: []
                    },
                    onlyMy: false,
                    sortConditions: null,
                    sortDescending: false,
                    page: 0,
                    limit: 10
                })
            );

            expect(capturedUrl).toContain("project_id=1");
            expect(capturedUrl).toContain("project_id=2");
        });

        it("should include contract_number params for contractNumber filter", async () => {
            let capturedUrl = "";
            server.use(
                http.get("*/api/v1/agreements/", ({ request }) => {
                    capturedUrl = request.url;
                    return HttpResponse.json({ data: [], count: 0, limit: 10, offset: 0 });
                })
            );

            const storeRef = setupApiStore(opsApi);
            await storeRef.store.dispatch(
                opsApi.endpoints.getAgreements.initiate({
                    filters: {
                        fiscalYear: [],
                        portfolio: [],
                        projectTitle: [],
                        agreementType: [],
                        agreementName: [],
                        contractNumber: [
                            { id: "CT-001", title: "CT-001" },
                            { id: "CT-002", title: "CT-002" }
                        ]
                    },
                    onlyMy: false,
                    sortConditions: null,
                    sortDescending: false,
                    page: 0,
                    limit: 10
                })
            );

            expect(capturedUrl).toContain("contract_number=CT-001");
            expect(capturedUrl).toContain("contract_number=CT-002");
        });
    });

    describe("Pagination with Filters", () => {
        it("should include pagination params with fiscal year filter", async () => {
            let capturedUrl = "";
            server.use(
                http.get("*/api/v1/agreements/", ({ request }) => {
                    capturedUrl = request.url;
                    return HttpResponse.json({
                        data: [],
                        count: 20,
                        limit: 10,
                        offset: 0
                    });
                })
            );

            const storeRef = setupApiStore(opsApi);
            await storeRef.store
                .dispatch(
                    opsApi.endpoints.getAgreements.initiate({
                        filters: {
                            fiscalYear: [{ title: "2024" }],
                            budgetLineStatus: [],
                            portfolio: []
                        },
                        onlyMy: false,
                        sortConditions: null,
                        sortDescending: false,
                        page: 0,
                        limit: 10
                    })
                )
                .unwrap();

            expect(capturedUrl).toContain("fiscal_year=2024");
            expect(capturedUrl).toContain("limit=10");
            expect(capturedUrl).toContain("offset=0");
        });

        it("should include pagination params with only_my filter", async () => {
            let capturedUrl = "";
            server.use(
                http.get("*/api/v1/agreements/", ({ request }) => {
                    capturedUrl = request.url;
                    return HttpResponse.json({
                        data: [],
                        count: 5,
                        limit: 10,
                        offset: 0
                    });
                })
            );

            const storeRef = setupApiStore(opsApi);
            await storeRef.store.dispatch(
                opsApi.endpoints.getAgreements.initiate({
                    filters: {
                        fiscalYear: [],
                        portfolio: [],
                        projectTitle: [],
                        agreementType: [],
                        agreementName: [],
                        contractNumber: []
                    },
                    onlyMy: true,
                    sortConditions: null,
                    sortDescending: false,
                    page: 0,
                    limit: 10
                })
            );

            expect(capturedUrl).toContain("only_my=true");
            expect(capturedUrl).toContain("limit=10");
            expect(capturedUrl).toContain("offset=0");
        });
    });

    describe("Pagination with Sorting", () => {
        it("should include pagination params with sort conditions", async () => {
            let capturedUrl = "";
            server.use(
                http.get("*/api/v1/agreements/", ({ request }) => {
                    capturedUrl = request.url;
                    return HttpResponse.json({
                        data: [],
                        count: 30,
                        limit: 10,
                        offset: 10
                    });
                })
            );

            const storeRef = setupApiStore(opsApi);
            await storeRef.store.dispatch(
                opsApi.endpoints.getAgreements.initiate({
                    filters: {
                        fiscalYear: [],
                        portfolio: [],
                        projectTitle: [],
                        agreementType: [],
                        agreementName: [],
                        contractNumber: []
                    },
                    onlyMy: false,
                    sortConditions: "name",
                    sortDescending: false,
                    page: 1,
                    limit: 10
                })
            );

            expect(capturedUrl).toContain("sort_conditions=name");
            expect(capturedUrl).toContain("sort_descending=false");
            expect(capturedUrl).toContain("limit=10");
            expect(capturedUrl).toContain("offset=10");
        });
    });

    describe("Fiscal Year Query Normalization", () => {
        it("normalizes fiscal year values from primitive and object formats", async () => {
            let capturedUrl = "";
            server.use(
                http.get("*/api/v1/agreements/", ({ request }) => {
                    capturedUrl = request.url;
                    return HttpResponse.json({ data: [], count: 0, limit: 10, offset: 0 });
                })
            );

            const storeRef = setupApiStore(opsApi);
            await storeRef.store.dispatch(
                opsApi.endpoints.getAgreements.initiate({
                    filters: {
                        fiscalYear: [2024, { id: 2025 }, { title: "FY 2026" }, { title: "2027" }],
                        budgetLineStatus: [],
                        portfolio: [],
                        agreementName: [],
                        agreementType: [],
                        projectTitle: [],
                        contractNumber: []
                    },
                    onlyMy: false,
                    sortConditions: null,
                    sortDescending: false
                })
            );

            expect(capturedUrl).toContain("fiscal_year=2024");
            expect(capturedUrl).toContain("fiscal_year=2025");
            expect(capturedUrl).toContain("fiscal_year=2026");
            expect(capturedUrl).toContain("fiscal_year=2027");
        });
    });

    describe("Query Construction Matrix", () => {
        it("includes all supported query params when provided", async () => {
            let capturedUrl = "";
            server.use(
                http.get("*/api/v1/agreements/", ({ request }) => {
                    capturedUrl = request.url;
                    return HttpResponse.json({ data: [], count: 1, limit: 25, offset: 25 });
                })
            );

            const storeRef = setupApiStore(opsApi);
            await storeRef.store.dispatch(
                opsApi.endpoints.getAgreements.initiate({
                    filters: {
                        fiscalYear: [{ title: "FY 2026" }],
                        budgetLineStatus: [{ status: BLI_STATUS.IN_REVIEW }],
                        portfolio: [{ id: 7 }],
                        agreementName: [{ display_name: "Ops Name" }],
                        agreementType: [{ type: "Grant Type" }],
                        projectTitle: [{ id: 123 }],
                        contractNumber: [{ id: "CN-100" }]
                    },
                    onlyMy: true,
                    sortConditions: "name",
                    sortDescending: true,
                    page: 1,
                    limit: 25
                })
            );

            expect(capturedUrl).toContain("fiscal_year=2026");
            expect(capturedUrl).toContain(`budget_line_status=${BLI_STATUS.IN_REVIEW}`);
            expect(capturedUrl).toContain("portfolio=7");
            expect(capturedUrl).toContain("name=Ops%20Name");
            expect(capturedUrl).toContain("agreement_type=Grant%20Type");
            expect(capturedUrl).toContain("project_id=123");
            expect(capturedUrl).toContain("contract_number=CN-100");
            expect(capturedUrl).toContain("only_my=true");
            expect(capturedUrl).toContain("sort_conditions=name");
            expect(capturedUrl).toContain("sort_descending=true");
            expect(capturedUrl).toContain("limit=25");
            expect(capturedUrl).toContain("offset=25");
        });

        it("supports agreement name filters from prefetched option shape", async () => {
            let capturedUrl = "";
            server.use(
                http.get("*/api/v1/agreements/", ({ request }) => {
                    capturedUrl = request.url;
                    return HttpResponse.json({ data: [], count: 0, limit: 10, offset: 0 });
                })
            );

            const storeRef = setupApiStore(opsApi);
            await storeRef.store.dispatch(
                opsApi.endpoints.getAgreements.initiate({
                    filters: {
                        agreementName: [{ id: 10, name: "MIHOPE Check-In", title: "MIHOPE Check-In" }]
                    },
                    onlyMy: false,
                    sortConditions: null,
                    sortDescending: false,
                    page: 0,
                    limit: 10
                })
            );

            expect(capturedUrl).toContain("name=MIHOPE%20Check-In");
            expect(capturedUrl).not.toContain("name=undefined");
        });

        it("omits optional params and trailing ? when all filters are empty", async () => {
            let capturedUrl = "";
            server.use(
                http.get("*/api/v1/agreements/", ({ request }) => {
                    capturedUrl = request.url;
                    return HttpResponse.json({ data: [], count: 0, limit: 0, offset: 0 });
                })
            );

            const storeRef = setupApiStore(opsApi);
            await storeRef.store.dispatch(
                opsApi.endpoints.getAgreements.initiate({
                    filters: {},
                    onlyMy: false,
                    sortConditions: "",
                    sortDescending: false,
                    page: null
                })
            );

            expect(capturedUrl).toMatch(/\/api\/v1\/agreements\/$/);
            expect(capturedUrl).not.toContain("?");
            expect(capturedUrl).not.toContain("sort_descending=");
            expect(capturedUrl).not.toContain("limit=");
            expect(capturedUrl).not.toContain("offset=");
        });
    });

    describe("Additional transformResponse coverage", () => {
        it("handles a legacy empty array response", async () => {
            server.use(
                http.get("*/api/v1/agreements/", () => {
                    return HttpResponse.json([]);
                })
            );

            const storeRef = setupApiStore(opsApi);
            const result = await storeRef.store.dispatch(
                opsApi.endpoints.getAgreements.initiate({
                    filters: {},
                    onlyMy: false,
                    sortConditions: null,
                    sortDescending: false
                })
            );

            expect(result.data).toEqual({
                agreements: [],
                count: 0,
                limit: 0,
                offset: 0,
                totals: null,
                procurement_overview: null,
                procurement_step_summary: null,
                procurement_days_in_step: null
            });
        });
    });

    describe("getAgreementById query modes", () => {
        it("builds scalar id endpoint", async () => {
            let capturedUrl = "";
            server.use(
                http.get("*/api/v1/agreements/:id", ({ request }) => {
                    capturedUrl = request.url;
                    return HttpResponse.json({ id: 42, name: "Agreement 42" });
                })
            );

            const storeRef = setupApiStore(opsApi);
            await storeRef.store.dispatch(opsApi.endpoints.getAgreementById.initiate(42));

            expect(capturedUrl).toContain("/api/v1/agreements/42");
            expect(capturedUrl).not.toContain("fiscal_year=");
        });

        it("builds object endpoint with fiscal year when provided", async () => {
            let capturedUrl = "";
            server.use(
                http.get("*/api/v1/agreements/:id", ({ request }) => {
                    capturedUrl = request.url;
                    return HttpResponse.json({ id: 42, fiscal_year: 2026 });
                })
            );

            const storeRef = setupApiStore(opsApi);
            await storeRef.store.dispatch(
                opsApi.endpoints.getAgreementById.initiate({
                    id: 42,
                    fiscal_year: 2026
                })
            );

            expect(capturedUrl).toContain("/api/v1/agreements/42?fiscal_year=2026");
        });

        it("omits fiscal year when object arg has null fiscal year", async () => {
            let capturedUrl = "";
            server.use(
                http.get("*/api/v1/agreements/:id", ({ request }) => {
                    capturedUrl = request.url;
                    return HttpResponse.json({ id: 42 });
                })
            );

            const storeRef = setupApiStore(opsApi);
            await storeRef.store.dispatch(
                opsApi.endpoints.getAgreementById.initiate({
                    id: 42,
                    fiscal_year: null
                })
            );

            expect(capturedUrl).toContain("/api/v1/agreements/42");
            expect(capturedUrl).not.toContain("?");
        });
    });

    describe("getAgreementAwardHistoryById query", () => {
        it("builds the award-history endpoint and unwraps the data array", async () => {
            let capturedUrl = "";
            const records = [{ fiscal_year_label: "FY 2024 Award" }];
            server.use(
                http.get("*/api/v1/agreements/:id/award-history/", ({ request }) => {
                    capturedUrl = request.url;
                    return HttpResponse.json({ data: records });
                })
            );

            const storeRef = setupApiStore(opsApi);
            const result = await storeRef.store.dispatch(opsApi.endpoints.getAgreementAwardHistoryById.initiate(42));

            expect(capturedUrl).toContain("/api/v1/agreements/42/award-history/");
            // transformResponse unwraps { data: [...] } to the bare array.
            expect(result.data).toEqual(records);
        });

        it("returns an empty array when the response has no data", async () => {
            server.use(
                http.get("*/api/v1/agreements/:id/award-history/", () => {
                    return HttpResponse.json({});
                })
            );

            const storeRef = setupApiStore(opsApi);
            const result = await storeRef.store.dispatch(opsApi.endpoints.getAgreementAwardHistoryById.initiate(7));

            expect(result.data).toEqual([]);
        });
    });
});

describe("opsAPI - Wave 2 high-yield endpoint coverage", () => {
    afterEach(() => server.resetHandlers());

    it("normalizes fiscal year values in getAgreements query params", async () => {
        let capturedUrl = "";
        server.use(
            http.get("*/api/v1/agreements/", ({ request }) => {
                capturedUrl = request.url;
                return HttpResponse.json({ data: [], count: 0, limit: 10, offset: 0 });
            })
        );

        const storeRef = setupApiStore(opsApi);
        await storeRef.store.dispatch(
            opsApi.endpoints.getAgreements.initiate({
                filters: {
                    fiscalYear: [{ title: "FY 2026" }, { id: "FY 2025" }],
                    budgetLineStatus: [],
                    portfolio: [],
                    projectTitle: [],
                    agreementType: [],
                    agreementName: [],
                    contractNumber: []
                },
                onlyMy: false,
                sortConditions: null,
                sortDescending: false
            })
        );

        expect(capturedUrl).toContain("fiscal_year=2026");
        expect(capturedUrl).toContain("fiscal_year=2025");
    });

    it("builds getAgreementById query with object arg and fiscal year", async () => {
        let capturedUrl = "";
        server.use(
            http.get("*/api/v1/agreements/123*", ({ request }) => {
                capturedUrl = request.url;
                return HttpResponse.json({ id: 123 });
            })
        );

        const storeRef = setupApiStore(opsApi);
        await storeRef.store.dispatch(
            opsApi.endpoints.getAgreementById.initiate({
                id: 123,
                fiscal_year: 2026
            })
        );

        expect(capturedUrl).toContain("/agreements/123?fiscal_year=2026");
    });

    it("builds getAgreementById query with scalar arg", async () => {
        let capturedUrl = "";
        server.use(
            http.get("*/api/v1/agreements/999", ({ request }) => {
                capturedUrl = request.url;
                return HttpResponse.json({ id: 999 });
            })
        );

        const storeRef = setupApiStore(opsApi);
        await storeRef.store.dispatch(opsApi.endpoints.getAgreementById.initiate(999));

        expect(capturedUrl).toContain("/agreements/999");
    });

    it("does not try to map wrapped non-array project responses", async () => {
        server.use(
            http.get("*/api/v1/projects/", () => {
                return HttpResponse.json({
                    data: {
                        projects: [{ id: 1, title: "Wrapped Project" }]
                    }
                });
            })
        );

        const storeRef = setupApiStore(opsApi);
        const result = await storeRef.store.dispatch(
            opsApi.endpoints.getProjectsByPortfolio.initiate({
                fiscal_year: 2026,
                portfolio_id: 1
            })
        );

        expect(result.data).toEqual({
            projects: [{ id: 1, title: "Wrapped Project" }]
        });
    });

    it("builds getAgreementsFilterOptions with only_my", async () => {
        let capturedUrl = "";
        server.use(
            http.get("*/api/v1/agreements-filters/*", ({ request }) => {
                capturedUrl = request.url;
                return HttpResponse.json({});
            })
        );

        const storeRef = setupApiStore(opsApi);
        await storeRef.store.dispatch(opsApi.endpoints.getAgreementsFilterOptions.initiate({ onlyMy: true }));

        expect(capturedUrl).toContain("only_my=true");
    });

    it("builds getCanFilterOptions with fiscal year", async () => {
        let capturedUrl = "";
        server.use(
            http.get("*/api/v1/cans-filters/*", ({ request }) => {
                capturedUrl = request.url;
                return HttpResponse.json({});
            })
        );

        const storeRef = setupApiStore(opsApi);
        await storeRef.store.dispatch(opsApi.endpoints.getCanFilterOptions.initiate({ fiscalYear: [2026] }));

        expect(capturedUrl).toContain("fiscal_year=2026");
    });

    it("builds getBudgetLineItemsFilterOptions with flags", async () => {
        let capturedUrl = "";
        server.use(
            http.get("*/api/v1/budget-line-items-filters/*", ({ request }) => {
                capturedUrl = request.url;
                return HttpResponse.json({});
            })
        );

        const storeRef = setupApiStore(opsApi);
        await storeRef.store.dispatch(
            opsApi.endpoints.getBudgetLineItemsFilterOptions.initiate({ onlyMy: true, enableObe: true })
        );

        expect(capturedUrl).toContain("only_my=true");
        expect(capturedUrl).toContain("enable_obe=true");
    });

    it("builds getBudgetLineItems query with filters, sorting, and pagination", async () => {
        let capturedUrl = "";
        server.use(
            http.get("*/api/v1/budget-line-items/*", ({ request }) => {
                capturedUrl = request.url;
                return HttpResponse.json({ data: [], count: 0, limit: 10, offset: 0 });
            })
        );

        const storeRef = setupApiStore(opsApi);
        await storeRef.store.dispatch(
            opsApi.endpoints.getBudgetLineItems.initiate({
                filters: {
                    fiscalYears: [{ title: "FY 2026" }],
                    bliStatus: [{ status: "DRAFT" }],
                    portfolios: [{ id: 1 }],
                    agreementIds: [5],
                    budgetLineTotalMin: 100,
                    budgetLineTotalMax: 1000,
                    agreementTypes: [{ type: "CONTRACT" }],
                    agreementTitles: [{ name: "A 1" }],
                    canActivePeriods: [{ title: "FY 2025" }]
                },
                page: 1,
                onlyMy: true,
                includeFees: true,
                sortConditions: "amount",
                sortDescending: true,
                enableObe: true,
                limit: 20
            })
        );

        expect(capturedUrl).toContain("fiscal_year=2026");
        expect(capturedUrl).toContain("budget_line_status=DRAFT");
        expect(capturedUrl).toContain("portfolio=1");
        expect(capturedUrl).toContain("agreement_id=5");
        expect(capturedUrl).toContain("budget_line_total_min=100");
        expect(capturedUrl).toContain("budget_line_total_max=1000");
        expect(capturedUrl).toContain("agreement_type=CONTRACT");
        expect(capturedUrl).toContain("agreement_name=A%201");
        expect(capturedUrl).toContain("can_active_period=FY%202025");
        expect(capturedUrl).toContain("sort_conditions=amount");
        expect(capturedUrl).toContain("sort_descending=true");
        expect(capturedUrl).toContain("limit=20");
        expect(capturedUrl).toContain("offset=20");
        expect(capturedUrl).toContain("only_my=true");
        expect(capturedUrl).toContain("include_fees=true");
        expect(capturedUrl).toContain("enable_obe=true");
    });

    it("forwards a selected IN_REVIEW status as budget_line_status on getBudgetLineItems", async () => {
        let capturedUrl = "";
        server.use(
            http.get("*/api/v1/budget-line-items/*", ({ request }) => {
                capturedUrl = request.url;
                return HttpResponse.json({ data: [], count: 0, limit: 10, offset: 0 });
            })
        );

        const storeRef = setupApiStore(opsApi);
        await storeRef.store.dispatch(
            opsApi.endpoints.getBudgetLineItems.initiate({
                filters: {
                    bliStatus: [{ status: BLI_STATUS.IN_REVIEW }]
                }
            })
        );

        expect(capturedUrl).toContain(`budget_line_status=${BLI_STATUS.IN_REVIEW}`);
    });

    it("sends a division param per selected COR's division on getBudgetLineItems, and none when cleared", async () => {
        const capturedUrls = [];
        server.use(
            http.get("*/api/v1/budget-line-items/*", ({ request }) => {
                capturedUrls.push(request.url);
                return HttpResponse.json({ data: [], count: 0, limit: 10, offset: 0 });
            })
        );

        const storeRef = setupApiStore(opsApi);
        await storeRef.store.dispatch(
            opsApi.endpoints.getBudgetLineItems.initiate({
                filters: {
                    division: [
                        { id: 1, name: "Division A", abbreviation: "DA" },
                        { id: 2, name: "Division B", abbreviation: "DB" }
                    ]
                }
            })
        );
        await storeRef.store.dispatch(opsApi.endpoints.getBudgetLineItems.initiate({ filters: { division: [] } }));

        expect(new URL(capturedUrls[0]).searchParams.getAll("division")).toEqual(["1", "2"]);
        expect(new URL(capturedUrls[1]).searchParams.has("division")).toBe(false);
    });

    it("sends a cor_id param per selected COR on getBudgetLineItems, and none when cleared", async () => {
        const capturedUrls = [];
        server.use(
            http.get("*/api/v1/budget-line-items/*", ({ request }) => {
                capturedUrls.push(request.url);
                return HttpResponse.json({ data: [], count: 0, limit: 10, offset: 0 });
            })
        );

        const storeRef = setupApiStore(opsApi);
        await storeRef.store.dispatch(
            opsApi.endpoints.getBudgetLineItems.initiate({
                filters: {
                    division: [{ id: 1, name: "Division A", abbreviation: "DA" }],
                    cor: [
                        { id: 21, name: "Hank Smith", division_id: 2 },
                        { id: 22, name: "No Division", division_id: null }
                    ]
                }
            })
        );
        await storeRef.store.dispatch(opsApi.endpoints.getBudgetLineItems.initiate({ filters: { cor: [] } }));

        const firstParams = new URL(capturedUrls[0]).searchParams;
        expect(firstParams.getAll("cor_id")).toEqual(["21", "22"]);
        expect(firstParams.getAll("division")).toEqual(["1"]);
        expect(new URL(capturedUrls[1]).searchParams.has("cor_id")).toBe(false);
    });

    it("builds getProjects agreement filter using agreement_id, not the nickname-preferred title", async () => {
        // Regression guard (#6144): must send the agreement's id, not its display title.
        // Sending the title let one agreement's nickname collide with a different agreement's
        // full name on the backend and surface the wrong project.
        let capturedUrl = "";
        server.use(
            http.get("*/api/v1/projects/*", ({ request }) => {
                capturedUrl = request.url;
                return HttpResponse.json({ data: [], count: 0, limit: 10, offset: 0 });
            })
        );

        const storeRef = setupApiStore(opsApi);
        await storeRef.store.dispatch(
            opsApi.endpoints.getProjects.initiate({
                filters: {
                    agreementSearch: [{ id: 42, title: "ABC Study", name: "Longer Title", nick_name: "ABC Study" }]
                }
            })
        );

        expect(capturedUrl).toContain("agreement_id=42");
        expect(capturedUrl).not.toContain("agreement_search");
        expect(capturedUrl).not.toContain("ABC");
    });

    it("builds getProcurementTrackersByAgreementIds query with agreement IDs", async () => {
        let capturedUrl = "";
        server.use(
            http.get("*/api/v1/procurement-trackers/*", ({ request }) => {
                capturedUrl = request.url;
                return HttpResponse.json({ data: [{ id: 1 }, { id: 2 }] });
            })
        );

        const storeRef = setupApiStore(opsApi);
        const result = await storeRef.store.dispatch(
            opsApi.endpoints.getProcurementTrackersByAgreementIds.initiate([10, 20, 30])
        );

        expect(capturedUrl).toContain("agreement_id=10");
        expect(capturedUrl).toContain("agreement_id=20");
        expect(capturedUrl).toContain("agreement_id=30");
        expect(capturedUrl).toContain("limit=3");
        expect(result.data).toEqual([{ id: 1 }, { id: 2 }]);
    });

    it("handles empty response for getProcurementTrackersByAgreementIds", async () => {
        server.use(
            http.get("*/api/v1/procurement-trackers/*", () => {
                return HttpResponse.json({ data: [] });
            })
        );

        const storeRef = setupApiStore(opsApi);
        const result = await storeRef.store.dispatch(
            opsApi.endpoints.getProcurementTrackersByAgreementIds.initiate([1])
        );

        expect(result.data).toEqual([]);
    });

    it("falls back to empty array when response has no data key", async () => {
        server.use(
            http.get("*/api/v1/procurement-trackers/*", () => {
                return HttpResponse.json({});
            })
        );

        const storeRef = setupApiStore(opsApi);
        const result = await storeRef.store.dispatch(
            opsApi.endpoints.getProcurementTrackersByAgreementIds.initiate([1])
        );

        expect(result.data).toEqual([]);
    });

    it("returns no results when empty agreement IDs array is passed", async () => {
        let capturedUrl = "";
        server.use(
            http.get("*/api/v1/procurement-trackers/*", ({ request }) => {
                capturedUrl = request.url;
                return HttpResponse.json({ data: [] });
            })
        );

        const storeRef = setupApiStore(opsApi);
        await storeRef.store.dispatch(opsApi.endpoints.getProcurementTrackersByAgreementIds.initiate([]));

        expect(capturedUrl).not.toContain("agreement_id=");
        expect(capturedUrl).toContain("limit=0");
    });

    it("sends POST payload for addAgreement mutation", async () => {
        let method = "";
        let payload = null;
        server.use(
            http.post("*/api/v1/agreements/", async ({ request }) => {
                method = request.method;
                payload = await request.json();
                return HttpResponse.json({ id: 501 });
            })
        );

        const storeRef = setupApiStore(opsApi);
        await storeRef.store.dispatch(
            opsApi.endpoints.addAgreement.initiate({
                name: "New Agreement",
                agreement_type: "CONTRACT"
            })
        );

        expect(method).toBe("POST");
        expect(payload).toEqual({
            name: "New Agreement",
            agreement_type: "CONTRACT"
        });
    });

    it("builds getPortfolios query without project_id when no arg provided", async () => {
        let capturedUrl = "";
        server.use(
            http.get("*/api/v1/portfolios/", ({ request }) => {
                capturedUrl = request.url;
                return HttpResponse.json([]);
            })
        );

        const storeRef = setupApiStore(opsApi);
        await storeRef.store.dispatch(opsApi.endpoints.getPortfolios.initiate({}));

        expect(capturedUrl).toContain("/api/v1/portfolios/");
        expect(capturedUrl).not.toContain("project_id=");
    });

    it("builds getPortfolios query with project_id when projectId provided", async () => {
        let capturedUrl = "";
        server.use(
            http.get("*/api/v1/portfolios/", ({ request }) => {
                capturedUrl = request.url;
                return HttpResponse.json([]);
            })
        );

        const storeRef = setupApiStore(opsApi);
        await storeRef.store.dispatch(opsApi.endpoints.getPortfolios.initiate({ projectId: 42 }));

        expect(capturedUrl).toContain("project_id=42");
    });
});

describe("opsAPI - getUsers query parameter construction", () => {
    afterEach(() => server.resetHandlers());

    it("omits exclude params when no options are provided", async () => {
        let capturedUrl = "";
        server.use(
            http.get("*/api/v1/users/", ({ request }) => {
                capturedUrl = request.url;
                return HttpResponse.json([]);
            })
        );

        const storeRef = setupApiStore(opsApi);
        await storeRef.store.dispatch(opsApi.endpoints.getUsers.initiate());

        expect(capturedUrl).not.toContain("exclude_read_only=");
        expect(capturedUrl).not.toContain("exclude_system_admin=");
    });

    it("includes exclude_system_admin=true when excludeSystemAdmin is set", async () => {
        let capturedUrl = "";
        server.use(
            http.get("*/api/v1/users/", ({ request }) => {
                capturedUrl = request.url;
                return HttpResponse.json([]);
            })
        );

        const storeRef = setupApiStore(opsApi);
        await storeRef.store.dispatch(opsApi.endpoints.getUsers.initiate({ excludeSystemAdmin: true }));

        expect(capturedUrl).toContain("exclude_system_admin=true");
        expect(capturedUrl).not.toContain("exclude_read_only=");
    });

    it("combines exclude_read_only=true and exclude_system_admin=true when both are set", async () => {
        let capturedUrl = "";
        server.use(
            http.get("*/api/v1/users/", ({ request }) => {
                capturedUrl = request.url;
                return HttpResponse.json([]);
            })
        );

        const storeRef = setupApiStore(opsApi);
        await storeRef.store.dispatch(
            opsApi.endpoints.getUsers.initiate({ excludeReadOnlyUsers: true, excludeSystemAdmin: true })
        );

        expect(capturedUrl).toContain("exclude_read_only=true");
        expect(capturedUrl).toContain("exclude_system_admin=true");
        expect(capturedUrl).toContain("exclude_read_only=true&exclude_system_admin=true");
    });
});

describe("opsAPI - getAllProjects queryFn pagination", () => {
    afterEach(() => server.resetHandlers());

    it("returns all projects when total fits in a single batch", async () => {
        const mockProjects = [
            { id: 1, title: "Child Care Research", project_type: "RESEARCH" },
            { id: 2, title: "Admin Project", project_type: "ADMINISTRATIVE" }
        ];

        server.use(
            http.get("*/api/v1/projects/", ({ request }) => {
                const url = new URL(request.url);
                expect(url.searchParams.has("project_type")).toBe(false);
                expect(url.searchParams.get("limit")).toBe("50");
                expect(url.searchParams.get("offset")).toBe("0");
                return HttpResponse.json({ data: mockProjects, count: 2, limit: 50, offset: 0 });
            })
        );

        const storeRef = setupApiStore(opsApi);
        const result = await storeRef.store.dispatch(opsApi.endpoints.getAllProjects.initiate(undefined));

        expect(result.data).toEqual(mockProjects);
        expect(result.data).toHaveLength(2);
    });

    it("paginates across multiple batches when total exceeds batch size", async () => {
        const page1 = Array.from({ length: 50 }, (_, i) => ({ id: i + 1, title: `Project ${i + 1}` }));
        const page2 = [{ id: 51, title: "Project 51" }];
        let callCount = 0;

        server.use(
            http.get("*/api/v1/projects/", ({ request }) => {
                const url = new URL(request.url);
                callCount++;
                const offset = parseInt(url.searchParams.get("offset") ?? "0");
                if (offset === 0) {
                    return HttpResponse.json({ data: page1, count: 51, limit: 50, offset: 0 });
                }
                return HttpResponse.json({ data: page2, count: 51, limit: 50, offset: 50 });
            })
        );

        const storeRef = setupApiStore(opsApi);
        const result = await storeRef.store.dispatch(opsApi.endpoints.getAllProjects.initiate(undefined));

        expect(callCount).toBe(2);
        expect(result.data).toHaveLength(51);
        expect(result.data[50]).toEqual(page2[0]);
    });

    it("returns all items immediately for legacy array response format", async () => {
        const legacyProjects = [{ id: 1, title: "Legacy Project" }];

        server.use(http.get("*/api/v1/projects/", () => HttpResponse.json(legacyProjects)));

        const storeRef = setupApiStore(opsApi);
        const result = await storeRef.store.dispatch(opsApi.endpoints.getAllProjects.initiate(undefined));

        expect(result.data).toEqual(legacyProjects);
    });

    it("surfaces an error when the API call fails", async () => {
        server.use(
            http.get("*/api/v1/projects/", () =>
                HttpResponse.json({ message: "Internal Server Error" }, { status: 500 })
            )
        );

        const storeRef = setupApiStore(opsApi);
        const result = await storeRef.store.dispatch(opsApi.endpoints.getAllProjects.initiate(undefined));

        expect(result.error).toBeDefined();
    });

    it("breaks out of the loop when the backend returns an empty page", async () => {
        server.use(
            http.get("*/api/v1/projects/", () => HttpResponse.json({ data: [], count: 99, limit: 50, offset: 0 }))
        );

        const storeRef = setupApiStore(opsApi);
        const result = await storeRef.store.dispatch(opsApi.endpoints.getAllProjects.initiate(undefined));

        expect(result.data).toEqual([]);
    });
});

describe("opsAPI - getVersion", () => {
    afterEach(() => server.resetHandlers());

    it("requests /version/ and returns the version + capability flag", async () => {
        let capturedUrl = "";
        server.use(
            http.get("*/api/v1/version/", ({ request }) => {
                capturedUrl = request.url;
                return HttpResponse.json({ version: "1.2.3", skip_cr_for_draft_planned: true });
            })
        );

        const storeRef = setupApiStore(opsApi);
        const result = await storeRef.store.dispatch(opsApi.endpoints.getVersion.initiate(undefined));

        expect(capturedUrl).toContain("/api/v1/version/");
        expect(result.data).toEqual({ version: "1.2.3", skip_cr_for_draft_planned: true });
    });
});

describe("opsAPI - getAgreementsByResearchProjectFilter", () => {
    afterEach(() => server.resetHandlers());

    it("requests the project's agreements up to the backend's ceiling", async () => {
        // The backend defaults to limit=10 and caps at 50, so without an explicit limit a
        // project with more than 10 agreements silently loses the rest (issue #6139).
        let capturedUrl = "";
        const agreements = [{ id: 1 }, { id: 2 }];
        server.use(
            http.get("*/api/v1/agreements/", ({ request }) => {
                capturedUrl = request.url;
                return HttpResponse.json({ data: agreements, count: 2, limit: 50, offset: 0 });
            })
        );

        const storeRef = setupApiStore(opsApi);
        const result = await storeRef.store.dispatch(
            opsApi.endpoints.getAgreementsByResearchProjectFilter.initiate(1001)
        );

        expect(capturedUrl).toContain("project_id=1001");
        expect(capturedUrl).toContain("limit=50");
        expect(capturedUrl).toContain("offset=0");

        // The envelope must be unwrapped to a bare array. ProjectSpending filters this with
        // Array.isArray, so a broken unwrap silently empties the agreements list instead of
        // erroring anywhere.
        expect(result.data).toEqual(agreements);
    });
});

describe("opsAPI - searchAgreements", () => {
    afterEach(() => server.resetHandlers());

    it("encodes q exactly once, so & # % + round-trip", async () => {
        let capturedUrl = "";
        server.use(
            http.get("*/api/v1/agreements-search/", ({ request }) => {
                capturedUrl = request.url;
                return HttpResponse.json({ data: [], count: 0, limit: 5, offset: 0 });
            })
        );

        const q = "A&B #1 100% C++";
        const storeRef = setupApiStore(opsApi);
        await storeRef.store.dispatch(opsApi.endpoints.searchAgreements.initiate({ q, limit: 5, offset: 10 }));

        const params = new URL(capturedUrl).searchParams;
        expect(params.get("q")).toBe(q);
        expect(params.get("limit")).toBe("5");
        expect(params.get("offset")).toBe("10");
        // Raw query string: each special character is percent-encoded once (no %25 double-encoding).
        expect(new URL(capturedUrl).search).toContain("q=A%26B+%231+100%25+C%2B%2B");
        expect(new URL(capturedUrl).search).not.toContain("%2526");
    });

    it("defaults limit and offset", async () => {
        let capturedUrl = "";
        server.use(
            http.get("*/api/v1/agreements-search/", ({ request }) => {
                capturedUrl = request.url;
                return HttpResponse.json({ data: [], count: 0, limit: 10, offset: 0 });
            })
        );

        const storeRef = setupApiStore(opsApi);
        await storeRef.store.dispatch(opsApi.endpoints.searchAgreements.initiate({ q: "po" }));

        const params = new URL(capturedUrl).searchParams;
        expect(params.get("limit")).toBe("10");
        expect(params.get("offset")).toBe("0");
    });
});

describe("opsAPI - searchAgreements cache lifetime", () => {
    afterEach(() => {
        vi.useRealTimers();
        server.resetHandlers();
    });

    it("drops an unsubscribed search result right away so a revisit never shows it stale", async () => {
        server.use(
            http.get("*/api/v1/agreements-search/", () =>
                HttpResponse.json({ data: [], count: 0, limit: 5, offset: 0 })
            )
        );
        const { store } = setupApiStore(opsApi);
        const subscription = store.dispatch(opsApi.endpoints.searchAgreements.initiate({ q: "po" }));
        await subscription;
        const cached = () => opsApi.endpoints.searchAgreements.select({ q: "po" })(store.getState()).status;
        expect(cached()).toBe("fulfilled");

        vi.useFakeTimers();
        subscription.unsubscribe();
        await vi.advanceTimersByTimeAsync(1_000);

        expect(cached()).toBe("uninitialized");
    });
});

describe("opsAPI - submitting a contract modification refreshes the Services Components (OPS-3268)", () => {
    afterEach(() => server.resetHandlers());

    it("refetches the SC list, so the new in_review_modification lock shows", async () => {
        let inReviewModification = false;
        let listRequests = 0;
        server.use(
            http.get("*/api/v1/services-components/", () => {
                listRequests += 1;
                return HttpResponse.json([{ id: 1, number: 1, in_review_modification: inReviewModification }]);
            }),
            http.post("*/api/v1/agreements/7/contract-modifications/", () => {
                inReviewModification = true;
                return HttpResponse.json({ id: 3 }, { status: 201 });
            })
        );
        const { store } = setupApiStore(opsApi);
        const subscription = store.dispatch(opsApi.endpoints.getServicesComponentsList.initiate(7));
        await subscription;

        await store.dispatch(
            opsApi.endpoints.submitContractModification.initiate({
                agreementId: 7,
                budgetLineItemIds: [],
                requestorNotes: ""
            })
        );
        await vi.waitFor(() => expect(listRequests).toBe(2));

        const refreshed = opsApi.endpoints.getServicesComponentsList.select(7)(store.getState());
        expect(refreshed.data[0].in_review_modification).toBe(true);
        subscription.unsubscribe();
    });
});

describe("opsAPI - reviewing a contract modification refreshes the Services Components (OPS-3268)", () => {
    afterEach(() => server.resetHandlers());

    it("refetches the SC list, so the lock clears", async () => {
        let inReviewModification = true;
        let listRequests = 0;
        server.use(
            http.get("*/api/v1/services-components/", () => {
                listRequests += 1;
                return HttpResponse.json([{ id: 1, number: 1, in_review_modification: inReviewModification }]);
            }),
            http.patch("*/api/v1/contract-modification-requests/3/", () => {
                inReviewModification = false;
                return HttpResponse.json({ id: 3 });
            })
        );
        const { store } = setupApiStore(opsApi);
        const subscription = store.dispatch(opsApi.endpoints.getServicesComponentsList.initiate(7));
        await subscription;

        await store.dispatch(
            opsApi.endpoints.reviewContractModification.initiate({ requestId: 3, action: "APPROVE", reviewerNotes: "" })
        );
        await vi.waitFor(() => expect(listRequests).toBe(2));

        const refreshed = opsApi.endpoints.getServicesComponentsList.select(7)(store.getState());
        expect(refreshed.data[0].in_review_modification).toBe(false);
        subscription.unsubscribe();
    });
});

describe("opsAPI - saving an edit-bundle refreshes the grant numbers list (OPS-6588)", () => {
    afterEach(() => server.resetHandlers());

    it("refetches the grant numbers list, so a newly added grant number isn't stale", async () => {
        let listRequests = 0;
        server.use(
            http.get("*/api/v1/grant-numbers/", () => {
                listRequests += 1;
                return HttpResponse.json(listRequests === 1 ? [] : [{ id: 1, number: "GRANT-1" }]);
            }),
            http.patch("*/api/v1/agreements/7/edit-bundle", () => HttpResponse.json({ id: 7 }))
        );
        const { store } = setupApiStore(opsApi);
        const subscription = store.dispatch(opsApi.endpoints.getGrantNumbersList.initiate(7));
        await subscription;

        await store.dispatch(opsApi.endpoints.updateAgreementEditBundle.initiate({ id: 7, data: {} }));
        await vi.waitFor(() => expect(listRequests).toBe(2));

        const refreshed = opsApi.endpoints.getGrantNumbersList.select(7)(store.getState());
        expect(refreshed.data).toEqual([{ id: 1, number: "GRANT-1" }]);
        subscription.unsubscribe();
    });
});

describe("opsAPI - submitting a contract modification refreshes the agreement (OPS-3268)", () => {
    afterEach(() => server.resetHandlers());

    it("refetches getAgreementById, so the budget lines' lock state is current", async () => {
        let agreementRequests = 0;
        server.use(
            http.get("*/api/v1/agreements/7", () => {
                agreementRequests += 1;
                return HttpResponse.json({ id: 7, budget_line_items: [] });
            }),
            http.post("*/api/v1/agreements/7/contract-modifications/", () =>
                HttpResponse.json({ id: 3 }, { status: 201 })
            )
        );
        const { store } = setupApiStore(opsApi);
        const subscription = store.dispatch(opsApi.endpoints.getAgreementById.initiate(7));
        await subscription;
        expect(agreementRequests).toBe(1);

        await store.dispatch(
            opsApi.endpoints.submitContractModification.initiate({
                agreementId: 7,
                budgetLineItemIds: [],
                requestorNotes: ""
            })
        );

        await vi.waitFor(() => expect(agreementRequests).toBe(2));
        subscription.unsubscribe();
    });
});
