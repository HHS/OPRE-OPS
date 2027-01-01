import { createApi, fetchBaseQuery } from "@reduxjs/toolkit/query/react";
import { getAccessToken } from "../components/Auth/auth";
import { postRefresh } from "./postRefresh.js";
import { logout } from "../components/Auth/authSlice.js";
import store from "../store";
import {
    normalizeAgreementUsers,
    normalizeCanUsers,
    normalizePortfolioUsers,
    normalizeProjectUsers,
    normalizeUser
} from "../helpers/users.helpers";
import { getAgreementFilterFullName } from "../helpers/agreement.helpers";

const BACKEND_DOMAIN =
    (typeof window !== "undefined" && window.__RUNTIME_CONFIG__?.REACT_APP_BACKEND_DOMAIN) ||
    import.meta.env.VITE_BACKEND_DOMAIN ||
    "https://localhost:8000"; // Default to localhost if not provided (e.g. in tests)

const getBaseQueryWithReauth = (baseQuery) => {
    return async function (args, api, extraOptions) {
        let result = await baseQuery(args, api, extraOptions);

        if (result.error && (result.error.status === 401 || result.error.data === "Unauthorized")) {
            const token = await postRefresh();

            if (token) {
                // Store the new token in local storage or wherever you keep it
                localStorage.setItem("access_token", token.access_token);
                result = await baseQuery(args, api, extraOptions);
            } else {
                store.dispatch(logout());
                window.location.href = "/login";
            }
        }
        return result;
    };
};

const baseQuery = fetchBaseQuery({
    baseUrl: `${BACKEND_DOMAIN}/api/v1/`,
    prepareHeaders: (headers) => {
        // this method should retrieve the token without a hook
        const token = getAccessToken();

        if (token) {
            headers.set("Authorization", `Bearer ${token}`);
        }
        return headers;
    }
});

const getFiscalYearQueryValue = (year) => {
    const value = typeof year === "object" ? (year?.id ?? year?.title) : year;
    if (typeof value === "string" && value.startsWith("FY ")) {
        return value.replace("FY ", "");
    }
    return value;
};

const MAX_RESULTS_LIMIT = 50;

export const opsApi = createApi({
    reducerPath: "opsApi",
    tagTypes: [
        "Agreements",
        "ContractModifications",
        "Projects",
        "User",
        "Users",
        "AgreementTypes",
        "AgreementReasons",
        "ProcurementShops",
        "BudgetLineItems",
        "AgreementHistory",
        "Portfolios",
        "CanFunding",
        "Notifications",
        "ResearchMethodologies",
        "SpecialTopics",
        "ServicesComponents",
        "GrantNumbers",
        "ProductServiceCodes",
        "ChangeRequests",
        "Divisions",
        "Documents",
        "Cans",
        "ProcurementTrackers",
        "Procurement Tracker Steps",
        "Budget Requisitions",
        "Vendors"
    ],
    baseQuery: getBaseQueryWithReauth(baseQuery),
    endpoints: (builder) => ({
        getAgreements: builder.query({
            query: ({
                filters: {
                    fiscalYear,
                    budgetLineStatus,
                    portfolio,
                    agreementName,
                    nickName,
                    agreementType,
                    projectTitle,
                    contractNumber,
                    awardType,
                    awardingEntityId,
                    division,
                    cor,
                    includeProcurement,
                    includeBudgetLines = true
                },
                onlyMy,
                sortConditions,
                sortDescending,
                page,
                limit = 10
            }) => {
                const queryParams = [];
                if (fiscalYear) {
                    fiscalYear.forEach((year) => queryParams.push(`fiscal_year=${getFiscalYearQueryValue(year)}`));
                }
                if (budgetLineStatus) {
                    budgetLineStatus.forEach((status) => queryParams.push(`budget_line_status=${status.status}`));
                }
                if (portfolio) {
                    portfolio.forEach((portfolio) => queryParams.push(`portfolio=${portfolio.id}`));
                }
                if (agreementName) {
                    agreementName.forEach((name) => {
                        // `name=` is a strict full-name param (backend's exact-match branch, trap 2) —
                        // prefer the raw full name over the nickname-preferred display_name/title so
                        // this filter keeps matching Agreement.name regardless of nickname. Ref: issue #6144 F5.
                        const agreementFullName = getAgreementFilterFullName(name);
                        if (agreementFullName) {
                            queryParams.push(`name=${encodeURIComponent(agreementFullName)}`);
                        }
                    });
                }
                if (nickName) {
                    nickName.forEach((value) => queryParams.push(`nick_name=${encodeURIComponent(value)}`));
                }
                if (agreementType) {
                    agreementType.forEach((type) =>
                        queryParams.push(`agreement_type=${encodeURIComponent(type.type)}`)
                    );
                }
                if (projectTitle) {
                    projectTitle.forEach((project) => queryParams.push(`project_id=${project.id}`));
                }
                if (contractNumber) {
                    contractNumber.forEach((contract) =>
                        queryParams.push(`contract_number=${encodeURIComponent(contract.id)}`)
                    );
                }
                if (awardType) {
                    awardType.forEach((award) => queryParams.push(`award_type=${encodeURIComponent(award.awardType)}`));
                }
                if (awardingEntityId) {
                    awardingEntityId.forEach((id) => queryParams.push(`awarding_entity_id=${id}`));
                }
                if (division) {
                    // COR's division: the division of the agreement's primary COR (project officer).
                    // Expects Division objects ({ id, name, abbreviation }), not ids; only `id` is sent.
                    division.forEach((d) => queryParams.push(`division=${d.id}`));
                }
                if (cor) {
                    // The agreement's primary COR (project officer). The backend ORs `cor_id` with `division`
                    // ("Division & Staffing"). Expects COR objects ({ id, name, division_id }); only `id` is sent.
                    cor.forEach((c) => queryParams.push(`cor_id=${c.id}`));
                }
                if (includeProcurement) {
                    queryParams.push("include_procurement=true");
                }
                if (!includeBudgetLines) {
                    queryParams.push("include_budget_lines=false");
                }
                if (onlyMy) {
                    queryParams.push("only_my=true");
                }
                if (sortConditions) {
                    queryParams.push(`sort_conditions=${sortConditions}`);
                    // We only care about the sort direction if sort condition is non-null
                    queryParams.push(`sort_descending=${sortDescending}`);
                }
                // Add pagination parameters
                if (page !== undefined && page !== null) {
                    queryParams.push(`limit=${limit}`);
                    queryParams.push(`offset=${page * limit}`);
                }
                // jsdom 28 has stricter URL parsing - avoid trailing ? when no query params
                const queryString = queryParams.length > 0 ? `?${queryParams.join("&")}` : "";
                return `/agreements/${queryString}`;
            },
            transformResponse: (response) => {
                // New wrapped format with type-neutral key
                if (response.data) {
                    return {
                        agreements: response.data, // Keep "agreements" name for internal use
                        count: response.count,
                        limit: response.limit,
                        offset: response.offset,
                        totals: response.totals ?? null,
                        procurement_overview: response.procurement_overview ?? null,
                        procurement_step_summary: response.procurement_step_summary ?? null,
                        procurement_days_in_step: response.procurement_days_in_step ?? null
                    };
                }
                // Backward compatibility with old "agreements" key
                if (response.agreements) {
                    return {
                        agreements: response.agreements,
                        count: response.count,
                        limit: response.limit,
                        offset: response.offset,
                        totals: response.totals ?? null,
                        procurement_overview: response.procurement_overview ?? null,
                        procurement_step_summary: response.procurement_step_summary ?? null,
                        procurement_days_in_step: response.procurement_days_in_step ?? null
                    };
                }
                // Legacy array format (no pagination)
                return {
                    agreements: response,
                    count: response.length,
                    limit: response.length,
                    offset: 0,
                    totals: null,
                    procurement_overview: null,
                    procurement_step_summary: null,
                    procurement_days_in_step: null
                };
            },
            providesTags: ["Agreements", "BudgetLineItems"]
        }),
        getAgreementById: builder.query({
            query: (arg) => {
                if (typeof arg === "object" && arg !== null) {
                    const { id, fiscal_year } = arg;
                    const params = fiscal_year != null ? `?fiscal_year=${fiscal_year}` : "";
                    return `/agreements/${id}${params}`;
                }
                return `/agreements/${arg}`;
            },
            transformResponse: (response) => normalizeAgreementUsers(response),
            providesTags: ["Agreements"]
        }),
        addAgreement: builder.mutation({
            query: (data) => {
                return {
                    url: `/agreements/`,
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: data
                };
            },
            invalidatesTags: ["Agreements", "BudgetLineItems", "AgreementHistory", "GrantNumbers"]
        }),
        updateAgreement: builder.mutation({
            query: ({ id, data }) => {
                return {
                    url: `/agreements/${id}`,
                    method: "PATCH",
                    headers: { "Content-Type": "application/json" },
                    body: data
                };
            },
            invalidatesTags: ["Agreements", "BudgetLineItems", "AgreementHistory", "ServicesComponents"]
        }),
        updateAgreementEditBundle: builder.mutation({
            query: ({ id, data }) => ({
                url: `/agreements/${id}/edit-bundle`,
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: data
            }),
            invalidatesTags: [
                "Agreements",
                "BudgetLineItems",
                "AgreementHistory",
                "ServicesComponents",
                "ChangeRequests",
                "GrantNumbers"
            ]
        }),
        deleteAgreement: builder.mutation({
            query: (id) => ({
                url: `/agreements/${id}`,
                method: "DELETE"
            }),
            invalidatesTags: ["Agreements", "BudgetLineItems", "AgreementHistory", "ServicesComponents", "GrantNumbers"]
        }),
        getAgreementAgencies: builder.query({
            query: ({ requesting, servicing, simulatedError, page, limit }) => {
                const queryParams = [];
                if (requesting) {
                    queryParams.push(`requesting=${requesting}`);
                }
                if (servicing) {
                    queryParams.push(`servicing=${servicing}`);
                }
                // add pagination parameters
                if (page !== undefined && page !== null) {
                    queryParams.push(`limit=${limit}`);
                    queryParams.push(`offset=${page * limit}`);
                }
                if (simulatedError) {
                    queryParams.push(`simulatedError=${simulatedError}`);
                }
                const queryString = queryParams.length > 0 ? `?${queryParams.join("&")}` : "";
                return `/agreement-agencies/${queryString}`;
            },
            providesTags: ["Agreements"]
        }),
        // NOTE: will fetch 50 agencies due to limit on backend
        getAllAgreementAgencies: builder.query({
            query: ({ requesting, servicing, simulatedError }) => {
                const queryParams = [];
                if (requesting) {
                    queryParams.push(`requesting=${requesting}`);
                }
                if (servicing) {
                    queryParams.push(`servicing=${servicing}`);
                }
                if (simulatedError) {
                    queryParams.push(`simulatedError=${simulatedError}`);
                }
                queryParams.push(`limit=${MAX_RESULTS_LIMIT}`);
                queryParams.push("offset=0");
                const queryString = queryParams.length > 0 ? `?${queryParams.join("&")}` : "";
                return `/agreement-agencies/${queryString}`;
            },
            providesTags: ["Agreements"]
        }),
        getAgreementsFilterOptions: builder.query({
            query: ({ onlyMy }) => {
                const queryParams = [];
                if (onlyMy) {
                    queryParams.push("only_my=true");
                }
                const queryString = queryParams.length > 0 ? `?${queryParams.join("&")}` : "";
                return `/agreements-filters/${queryString}`;
            },
            providesTags: ["Agreements"]
        }),
        searchAgreements: builder.query({
            // Lightweight search for the header type-ahead and /search page. Deliberately has no
            // providesTags, so agreement mutations don't trigger background re-fetches of old searches.
            query: ({ q, limit = 10, offset = 0 }) => {
                const queryParams = new URLSearchParams({ q, limit: String(limit), offset: String(offset) });
                return `/agreements-search/?${queryParams.toString()}`;
            },
            // Nothing is kept after the last subscriber leaves: with no tags to invalidate it, a cached entry
            // would be shown (stale, and clickable) while the revisited page refetches.
            keepUnusedDataFor: 0
        }),
        getCanFilterOptions: builder.query({
            query: ({ fiscalYear }) => {
                const queryParams = [];
                if (fiscalYear && fiscalYear.length > 0) {
                    fiscalYear.forEach((year) => {
                        queryParams.push(`fiscal_year=${year}`);
                    });
                }
                const queryString = queryParams.length > 0 ? `?${queryParams.join("&")}` : "";
                return `/cans-filters/${queryString}`;
            },
            providesTags: ["Cans"]
        }),
        getBudgetLineItemsFilterOptions: builder.query({
            query: ({ onlyMy, enableObe }) => {
                const queryParams = [];
                if (onlyMy) {
                    queryParams.push("only_my=true");
                }
                if (enableObe) {
                    queryParams.push("enable_obe=true");
                }
                const queryString = queryParams.length > 0 ? `?${queryParams.join("&")}` : "";
                return `/budget-line-items-filters/${queryString}`;
            },
            providesTags: ["BudgetLineItems"]
        }),
        getBudgetLineItems: builder.query({
            query: ({
                filters: {
                    fiscalYears,
                    bliStatus,
                    portfolios,
                    agreementIds,
                    budgetLineTotalMin,
                    budgetLineTotalMax,
                    agreementTypes,
                    agreementTitles,
                    canActivePeriods,
                    division,
                    cor
                },
                page,
                onlyMy,
                includeFees,
                sortConditions,
                sortDescending,
                enableObe,
                limit = 10
            }) => {
                const queryParams = [];

                if (fiscalYears) {
                    fiscalYears.forEach((year) => queryParams.push(`fiscal_year=${getFiscalYearQueryValue(year)}`));
                }
                if (bliStatus) {
                    bliStatus.forEach((status) => queryParams.push(`budget_line_status=${status.status}`));
                }
                if (portfolios) {
                    portfolios.forEach((portfolio) => queryParams.push(`portfolio=${portfolio.id}`));
                }
                if (agreementIds) {
                    agreementIds.forEach((id) => queryParams.push(`agreement_id=${id}`));
                }
                if (budgetLineTotalMin) {
                    queryParams.push(`budget_line_total_min=${budgetLineTotalMin}`);
                }
                if (budgetLineTotalMax) {
                    queryParams.push(`budget_line_total_max=${budgetLineTotalMax}`);
                }
                if (agreementTypes) {
                    agreementTypes.forEach((type) =>
                        queryParams.push(`agreement_type=${encodeURIComponent(type.type)}`)
                    );
                }
                if (agreementTitles) {
                    // Must send the full `name`, never the nickname/display label — the backend
                    // filter matches `agreement_name` against Agreement.name only. Matching on
                    // nick_name too would let one agreement's nickname collide with a different
                    // agreement's full name and pull in that other agreement's budget lines.
                    agreementTitles.forEach((title) =>
                        queryParams.push(`agreement_name=${encodeURIComponent(getAgreementFilterFullName(title))}`)
                    );
                }
                if (canActivePeriods) {
                    canActivePeriods.forEach((period) =>
                        queryParams.push(`can_active_period=${encodeURIComponent(period.title)}`)
                    );
                }
                if (division) {
                    // COR's division: the division of the budget line's agreement's primary COR (project officer).
                    // Expects Division objects ({ id, name, abbreviation }), not ids; only `id` is sent.
                    division.forEach((d) => queryParams.push(`division=${d.id}`));
                }
                if (cor) {
                    // The budget line's agreement's primary COR (project officer). The backend ORs `cor_id` with
                    // `division` ("Division & Staffing"). Expects COR objects ({ id, name, division_id }); only `id` is sent.
                    cor.forEach((c) => queryParams.push(`cor_id=${c.id}`));
                }
                if (page !== undefined && page !== null) {
                    queryParams.push(`limit=${limit}`);
                    queryParams.push(`offset=${page * limit}`);
                }
                if (sortConditions) {
                    queryParams.push(`sort_conditions=${sortConditions}`);
                    // We only care about sort direction if there is a sort condition
                    queryParams.push(`sort_descending=${sortDescending}`);
                }
                if (onlyMy) {
                    queryParams.push("only_my=true");
                }
                if (includeFees) {
                    queryParams.push("include_fees=true");
                }
                if (enableObe) {
                    queryParams.push(`enable_obe=${enableObe}`);
                }
                const queryString = queryParams.length > 0 ? `?${queryParams.join("&")}` : "";
                return `/budget-line-items/${queryString}`;
            },
            providesTags: ["BudgetLineItems"]
        }),
        getBudgetLineItem: builder.query({
            query: (id) => `/budget-line-items/${id}`,
            providesTags: ["BudgetLineItems"]
        }),
        getBudgetLineItemsBatch: builder.query({
            query: ({ ids }) => ({
                url: "/budget-line-items-batch/",
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: { ids }
            }),
            providesTags: ["BudgetLineItems"]
        }),
        addBudgetLineItem: builder.mutation({
            query: (data) => {
                return {
                    url: `/budget-line-items/`,
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: data
                };
            },
            // Linking a budget line to a pending services component can send it to approval (OPS-6440).
            invalidatesTags: ["Agreements", "BudgetLineItems", "AgreementHistory", "ServicesComponents"]
        }),
        updateBudgetLineItem: builder.mutation({
            query: ({ id, data }) => {
                return {
                    url: `/budget-line-items/${id}`,
                    method: "PATCH",
                    headers: { "Content-Type": "application/json" },
                    body: data
                };
            },
            invalidatesTags: [
                "Agreements",
                "BudgetLineItems",
                "AgreementHistory",
                "ChangeRequests",
                "ServicesComponents"
            ]
        }),
        deleteBudgetLineItem: builder.mutation({
            query: (id) => ({
                url: `/budget-line-items/${id}`,
                method: "DELETE"
            }),
            // Surface the HTTP status so callers can distinguish an immediate delete (200) from a
            // deletion routed to an approval change request (202, PLANNED/IN_EXECUTION).
            transformResponse: (response, meta) => ({ ...response, statusCode: meta?.response?.status }),
            invalidatesTags: [
                "Agreements",
                "BudgetLineItems",
                "AgreementHistory",
                "ChangeRequests",
                "ServicesComponents"
            ]
        }),
        // NOTE: will fetch 50 agreements due to limit on backend
        getAgreementsByResearchProjectFilter: builder.query({
            query: (id) => `/agreements/?project_id=${id}&limit=${MAX_RESULTS_LIMIT}&offset=0`,
            transformResponse: (response) => {
                if (Array.isArray(response)) return response;
                if (response.data) return response.data;
                if (response.agreements) return response.agreements;
                return [];
            },
            providesTags: ["Agreements"]
        }),
        getUserById: builder.query({
            query: (id) => `/users/${id}`,
            transformResponse: (response) => normalizeUser(response),
            providesTags: ["Users"]
        }),
        getUserByOIDCId: builder.query({
            query: (id) => `/users/?oidc_id=${id}`,
            transformResponse: (response) =>
                Array.isArray(response) ? response.map(normalizeUser) : normalizeUser(response),
            providesTags: ["Users"]
        }),
        getAllProjects: builder.query({
            async queryFn(_arg, _queryApi, _extraOptions, fetchWithBQ) {
                const BATCH_SIZE = 50;
                const allProjects = [];
                let offset = 0;
                let total = Infinity;

                while (allProjects.length < total) {
                    const result = await fetchWithBQ(`/projects/?limit=${BATCH_SIZE}&offset=${offset}`);
                    if (result.error) return { error: result.error };

                    const response = result.data;

                    if (Array.isArray(response)) {
                        return { data: response };
                    }

                    const page = response.data ?? [];
                    total = response.count ?? page.length;
                    if (page.length === 0) break;
                    allProjects.push(...page);
                    offset += BATCH_SIZE;
                }

                return { data: allProjects };
            },
            providesTags: ["Projects"]
        }),
        getProjects: builder.query({
            query: ({ sortConditions, sortDescending, page, limit, filters } = {}) => {
                const queryParams = [];

                // Add filter parameters if they exist and are not empty
                if (filters) {
                    // fiscal_year filter
                    if (filters.fiscalYear && filters.fiscalYear.length > 0) {
                        filters.fiscalYear.forEach((fy) => {
                            if (fy.id !== "all") {
                                queryParams.push(`fiscal_year=${fy.id}`);
                            }
                        });
                    }

                    // portfolio_id filter
                    if (filters.portfolio && filters.portfolio.length > 0) {
                        filters.portfolio.forEach((portfolio) => {
                            queryParams.push(`portfolio_id=${portfolio.id}`);
                        });
                    }

                    // project_search filter
                    if (filters.projectSearch && filters.projectSearch.length > 0) {
                        filters.projectSearch.forEach((project) => {
                            queryParams.push(`project_search=${encodeURIComponent(project.title)}`);
                        });
                    }

                    // agreement_id filter — send the id, not the nickname-preferred title. The
                    // backend matches Agreement.id directly; matching on name/nick_name strings
                    // could let one agreement's nickname collide with a different agreement's
                    // full name and surface the wrong project.
                    if (filters.agreementSearch && filters.agreementSearch.length > 0) {
                        filters.agreementSearch.forEach((agreement) => {
                            queryParams.push(`agreement_id=${agreement.id}`);
                        });
                    }

                    // project_type filter
                    if (filters.projectType && filters.projectType.length > 0) {
                        filters.projectType.forEach((type) => {
                            queryParams.push(`project_type=${type.id}`);
                        });
                    }
                }

                if (sortConditions) {
                    queryParams.push(`sort_field=${sortConditions}`);
                    queryParams.push(`sort_descending=${sortDescending}`);
                    // FY_TOTAL sort requires a single resolved fiscal year to sort by
                    if (sortConditions === "FY_TOTAL" && filters?.fiscalYear?.length === 1) {
                        queryParams.push(`sort_fiscal_year=${filters.fiscalYear[0].id}`);
                    }
                }
                if (limit !== undefined && limit !== null) {
                    queryParams.push(`limit=${limit}`);
                    const offset = page !== undefined && page !== null ? page * limit : 0;
                    queryParams.push(`offset=${offset}`);
                }
                const queryString = queryParams.length > 0 ? `?${queryParams.join("&")}` : "";
                return `/projects/${queryString}`;
            },
            transformResponse: (response) => {
                // New wrapped format with data key
                if (response.data) {
                    return {
                        projects: response.data,
                        count: response.count,
                        limit: response.limit,
                        offset: response.offset,
                        summary: response.summary
                    };
                }
                // Legacy array format (no wrapper) - for backward compatibility during transition
                return {
                    projects: Array.isArray(response) ? response : [],
                    count: Array.isArray(response) ? response.length : 0,
                    limit: 0,
                    offset: 0
                };
            },
            providesTags: ["Projects"]
        }),
        getProjectById: builder.query({
            query: (id) => `/projects/${id}`,
            transformResponse: (response) => normalizeProjectUsers(response),
            providesTags: ["Projects"]
        }),
        getProjectSpendingById: builder.query({
            query: (id) => `/projects/${id}/spending/`,
            providesTags: ["Projects", "BudgetLineItems"]
        }),
        getAgreementSpendingById: builder.query({
            query: (id) => `/agreements/${id}/spending/`,
            providesTags: (_result, _error, id) => [{ type: "Agreements", id }, "BudgetLineItems"]
        }),
        getAgreementAwardHistoryById: builder.query({
            query: (id) => `/agreements/${id}/award-history/`,
            transformResponse: (response) => response?.data ?? [],
            providesTags: (_result, _error, id) => [{ type: "Agreements", id }, "ProcurementTrackers"]
        }),
        getAgreementContractModificationEditsById: builder.query({
            query: (id) => `/agreements/${id}/contract-modification-edits/`,
            transformResponse: (response) => response?.data ?? [],
            // Edits are written when a change request is approved, so refetch on review too.
            providesTags: (_result, _error, id) => [
                { type: "Agreements", id },
                "ChangeRequests",
                "ContractModifications"
            ]
        }),
        getAgreementContractModificationsById: builder.query({
            query: (id) => `/agreements/${id}/contract-modifications/`,
            transformResponse: (response) => response?.data ?? [],
            providesTags: (_result, _error, id) => [{ type: "Agreements", id }, "ContractModifications"]
        }),
        submitContractModification: builder.mutation({
            query: ({ agreementId, budgetLineItemIds, requestorNotes }) => ({
                url: `/agreements/${agreementId}/contract-modifications/`,
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: { budget_line_item_ids: budgetLineItemIds, requestor_notes: requestorNotes || null }
            }),
            // The submitted edits lock their budget lines and Services Components (OPS-3268): the
            // agreement's budget line _meta and the SCs' in_review_modification both change.
            invalidatesTags: [
                "ContractModifications",
                "Agreements",
                "BudgetLineItems",
                "ServicesComponents",
                "Notifications"
            ]
        }),
        submitDeObligation: builder.mutation({
            query: ({ id, requestedAmount, lineDescription }) => ({
                url: `/budget-line-items/${id}/de-obligation/`,
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: {
                    requested_amount: requestedAmount || null,
                    // Omitted when not given, so the description is left as it is.
                    ...(lineDescription !== undefined && { line_description: lineDescription || null })
                }
            }),
            // Nets the Agreement's totals immediately (OPS-6488), so Agreements must refetch too,
            // not just the budget line and its pending mod card.
            invalidatesTags: ["ContractModifications", "BudgetLineItems", "Agreements", "AgreementHistory"]
        }),
        submitDeObligationBundle: builder.mutation({
            // De-obligating several lines in the same save atomically (OPS-6552): kept as its own
            // endpoint, separate from updateAgreementEditBundle, since Obligated lines are never
            // editable through that generic agreement/BLI bundle.
            query: (items) => ({
                url: `/budget-line-items/de-obligation-bundle/`,
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: {
                    de_obligations: items.map(({ id, requestedAmount, lineDescription }) => ({
                        id,
                        requested_amount: requestedAmount || null,
                        ...(lineDescription !== undefined && { line_description: lineDescription || null })
                    }))
                }
            }),
            invalidatesTags: ["ContractModifications", "BudgetLineItems", "Agreements", "AgreementHistory"]
        }),
        reviewContractModification: builder.mutation({
            query: ({ requestId, action, reviewerNotes }) => ({
                url: `/contract-modification-requests/${requestId}/`,
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: { action, reviewer_notes: reviewerNotes || null }
            }),
            // Approving executes the selected budget lines, so refresh the agreement the Budget Lines tab
            // reads from (getAgreementById), not just the change-request lists — same reasoning as
            // updateChangeRequest above.
            invalidatesTags: [
                "ContractModifications",
                "Agreements",
                "BudgetLineItems",
                "ServicesComponents",
                "Notifications",
                "AgreementHistory"
            ]
        }),
        getProjectFundingById: builder.query({
            query: ({ id, fiscalYear }) => `/projects/${id}/funding/?fiscal_year=${fiscalYear}`,
            providesTags: ["Projects"]
        }),
        getProjectsFilterOptions: builder.query({
            query: () => `/projects-filters/`,
            providesTags: ["Projects"]
        }),
        getProjectsByPortfolio: builder.query({
            query: ({ fiscal_year, portfolio_id, search }) => {
                const queryParams = [];
                if (fiscal_year) {
                    queryParams.push(`fiscal_year=${fiscal_year}`);
                }
                if (portfolio_id) {
                    queryParams.push(`portfolio_id=${portfolio_id}`);
                }
                if (search) {
                    queryParams.push(`search=${search}`);
                }
                const queryString = queryParams.length > 0 ? `?${queryParams.join("&")}` : "";
                return `/projects/${queryString}`;
            },
            transformResponse: (response) => {
                // New wrapped format with data key
                if (Array.isArray(response.data)) {
                    return response.data.map(normalizeProjectUsers);
                }
                if (response.data) {
                    return response.data;
                }
                // Legacy array format (no wrapper) - for backward compatibility during transition
                return Array.isArray(response) ? response.map(normalizeProjectUsers) : response;
            },
            providesTags: ["Projects"]
        }),
        getResearchProjectsByPortfolio: builder.query({
            query: ({ fiscal_year, portfolio_id, search }) => {
                const queryParams = [];
                if (fiscal_year) {
                    queryParams.push(`fiscal_year=${fiscal_year}`);
                }
                if (portfolio_id) {
                    queryParams.push(`portfolio_id=${portfolio_id}`);
                }
                if (search) {
                    queryParams.push(`search=${search}`);
                }
                queryParams.push(`project_type=RESEARCH`);
                const queryString = queryParams.length > 0 ? `?${queryParams.join("&")}` : "";
                return `/projects/${queryString}`;
            },
            transformResponse: (response) => {
                // New wrapped format with data key
                if (response.data) {
                    return response.data;
                }
                // Legacy array format (no wrapper) - for backward compatibility during transition
                return response;
            },
            providesTags: ["Projects"]
        }),
        addResearchProjects: builder.mutation({
            query: (body) => ({
                url: `/projects/`,
                method: "POST",
                body
            }),
            invalidatesTags: ["Projects"]
        }),
        updateProject: builder.mutation({
            query: ({ id, data }) => ({
                url: `/projects/${id}`,
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: data
            }),
            invalidatesTags: ["Projects"]
        }),
        updateBudgetLineItemStatus: builder.mutation({
            query: ({ id, status }) => ({
                url: `/budget-line-items/${id}`,
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: { status }
            }),
            invalidatesTags: ["Agreements", "BudgetLineItems"]
        }),
        getAgreementTypes: builder.query({
            query: () => `/lookups/agreement-types/`,
            providesTags: ["AgreementTypes"]
        }),
        getProductServiceCodes: builder.query({
            query: () => `/product-service-codes/`,
            providesTags: ["ProductServiceCodes"]
        }),
        getProcurementShops: builder.query({
            query: () => `/procurement-shops/`,
            providesTags: ["ProcurementShops"]
        }),
        getProcurementShopById: builder.query({
            query: (id) => `/procurement-shops/${id}`,
            providesTags: ["ProcurementShops"]
        }),
        getAgreementReasons: builder.query({
            query: () => `/lookups/agreement-reasons/`,
            providesTags: ["AgreementReasons"]
        }),
        getUsers: builder.query({
            query: ({ excludeReadOnlyUsers, excludeSystemAdmin } = {}) => {
                const queryParams = [];
                if (excludeReadOnlyUsers) {
                    queryParams.push("exclude_read_only=true");
                }
                if (excludeSystemAdmin) {
                    queryParams.push("exclude_system_admin=true");
                }
                const queryString = queryParams.length > 0 ? `?${queryParams.join("&")}` : "";
                return `/users/${queryString}`;
            },
            transformResponse: (response) => (Array.isArray(response) ? response.map(normalizeUser) : response),
            providesTags: ["Users"]
        }),
        getUser: builder.query({
            query: (id) => `/users/${id}`,
            transformResponse: (response) => normalizeUser(response),
            providesTags: ["User"]
        }),
        getUserByOidc: builder.query({
            query: (oidc_id) => `/users/?oidc_id=${oidc_id}`,
            transformResponse: (response) =>
                Array.isArray(response) ? response.map(normalizeUser) : normalizeUser(response),
            providesTags: ["User"]
        }),
        addUser: builder.mutation({
            query: (body) => ({
                url: `/users/`,
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body
            }),
            invalidatesTags: ["User"]
        }),
        updateUser: builder.mutation({
            query: ({ id, data }) => ({
                url: `/users/${id}`,
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: data
            }),
            invalidatesTags: ["User", "Users"]
        }),
        getCans: builder.query({
            query: ({
                fiscalYear,
                sortConditions,
                sortDescending,
                page,
                limit = 10,
                activePeriod,
                transfer,
                portfolio,
                canIds,
                budgetMin,
                budgetMax
            }) => {
                let queryParams = [];
                if (fiscalYear && fiscalYear.length > 0) {
                    fiscalYear.forEach((year) => {
                        queryParams.push(`fiscal_year=${year}`);
                    });
                }
                if (sortConditions) {
                    queryParams.push(`sort_conditions=${sortConditions}`);
                    queryParams.push(`sort_descending=${sortDescending}`);
                }
                // Add pagination parameters
                if (page !== undefined && page !== null) {
                    queryParams.push(`limit=${limit}`);
                    queryParams.push(`offset=${page * limit}`);
                }
                // Add filter parameters
                if (activePeriod && activePeriod.length > 0) {
                    activePeriod.forEach((period) => {
                        queryParams.push(`active_period=${period}`);
                    });
                }
                if (transfer && transfer.length > 0) {
                    transfer.forEach((t) => {
                        queryParams.push(`transfer=${t}`);
                    });
                }
                if (portfolio && portfolio.length > 0) {
                    portfolio.forEach((p) => {
                        queryParams.push(`portfolio=${p}`);
                    });
                }
                if (canIds && canIds.length > 0) {
                    canIds.forEach((id) => {
                        queryParams.push(`can_ids=${id}`);
                    });
                }
                if (budgetMin !== undefined && budgetMin !== null) {
                    queryParams.push(`budget_min=${budgetMin}`);
                }
                if (budgetMax !== undefined && budgetMax !== null) {
                    queryParams.push(`budget_max=${budgetMax}`);
                }
                const queryString = queryParams.length > 0 ? `?${queryParams.join("&")}` : "";
                return `/cans/${queryString}`;
            },
            transformResponse: (response) => {
                // New wrapped format with data key
                if (response.data) {
                    return {
                        cans: response.data, // Keep "cans" name for internal use
                        count: response.count,
                        limit: response.limit,
                        offset: response.offset
                    };
                }
                // Legacy array format (no pagination) - for backward compatibility during transition
                return {
                    cans: response,
                    count: response.length,
                    limit: response.length,
                    offset: 0
                };
            },
            providesTags: ["Cans"]
        }),
        getCanById: builder.query({
            query: (id) => `/cans/${id}`,
            transformResponse: (response) => normalizeCanUsers(response),
            providesTags: ["Cans"]
        }),
        updateCan: builder.mutation({
            query: ({ id, data }) => ({
                url: `/cans/${id}`,
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: data
            }),
            invalidatesTags: ["Cans"]
        }),
        addCanFundingBudgets: builder.mutation({
            query: ({ data }) => ({
                url: `/can-funding-budgets/`,
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: data
            }),
            invalidatesTags: ["Cans", "CanFunding"]
        }),
        updateCanFundingBudget: builder.mutation({
            query: ({ id, data }) => ({
                url: `/can-funding-budgets/${id}`,
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: data
            }),
            invalidatesTags: ["Cans", "CanFunding"]
        }),
        addCanFundingReceived: builder.mutation({
            query: ({ data }) => ({
                url: `/can-funding-received/`,
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: data
            }),
            invalidatesTags: ["Cans", "CanFunding"]
        }),
        updateCanFundingReceived: builder.mutation({
            query: ({ id, data }) => ({
                url: `/can-funding-received/${id}`,
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: data
            }),
            invalidatesTags: ["Cans", "CanFunding"]
        }),
        deleteCanFundingReceived: builder.mutation({
            query: (id) => ({
                url: `/can-funding-received/${id}`,
                method: "DELETE"
            }),
            invalidatesTags: ["Cans", "CanFunding"]
        }),
        getCanFunding: builder.query({
            query: ({ id, fiscalYear }) => {
                const params = fiscalYear ? `?fiscal_year=${fiscalYear}` : "";
                return `/cans/${id}/funding/${params}`;
            },
            providesTags: (result, error, { id }) => [{ type: "CanFunding", id }, "CanFunding"]
        }),
        getCansFunding: builder.query({
            query: ({ fiscalYear, activePeriod, transfer, portfolio, fyBudgets } = {}) => {
                const queryParams = [];

                if (fiscalYear) {
                    queryParams.push(`fiscal_year=${fiscalYear}`);
                }

                if (activePeriod && activePeriod.length > 0) {
                    activePeriod.forEach((period) => queryParams.push(`active_period=${period}`));
                }

                if (transfer && transfer.length > 0) {
                    transfer.forEach((t) => queryParams.push(`transfer=${t}`));
                }

                if (portfolio && portfolio.length > 0) {
                    portfolio.forEach((p) => queryParams.push(`portfolio=${p}`));
                }

                if (fyBudgets && fyBudgets.length === 2) {
                    queryParams.push(`fy_budget=${fyBudgets[0]}`);
                    queryParams.push(`fy_budget=${fyBudgets[1]}`);
                }

                const queryString = queryParams.length > 0 ? `?${queryParams.join("&")}` : "";
                return `/cans/funding/${queryString}`;
            },
            providesTags: ["Cans", "CanFunding"]
        }),
        getCanHistory: builder.query({
            query: ({ canId, offset, limit, fiscalYear, sort }) => {
                const queryParams = [];
                if (limit) {
                    queryParams.push(`limit=${limit}`);
                }
                if (offset) {
                    queryParams.push(`offset=${offset}`);
                }
                if (fiscalYear) {
                    queryParams.push(`fiscal_year=${fiscalYear}`);
                }
                if (sort) {
                    queryParams.push(`sort_asc=${sort}`);
                }
                const queryString = queryParams.length > 0 ? `?${queryParams.join("&")}` : "";
                return `/cans/${canId}/history/${queryString}`;
            },
            transformResponse: (response) => ({
                items: response.data,
                count: response.count
            }),
            providesTags: ["Cans"]
        }),
        getNotificationsByUserId: builder.query({
            query: ({ id }) => {
                if (!id) {
                    throw new Error("User ID is required");
                }
                return {
                    url: `/notifications/?oidc_id=${id}`
                };
            },
            providesTags: ["Notifications"],
            skip: (arg) => !arg?.id
        }),
        getNotificationsByUserIdAndAgreementId: builder.query({
            // Callers must pass `skip` until both ids are known; returning `{ skip: true }` from
            // here doesn't skip, it requests the API root.
            query: ({ user_oidc_id, agreement_id }) =>
                `/notifications/?agreement_id=${agreement_id}&oidc_id=${user_oidc_id}&is_read=False`,
            providesTags: ["Notifications"]
        }),
        dismissNotification: builder.mutation({
            query: (id) => ({
                url: `/notifications/${id}`,
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: { is_read: true }
            }),
            invalidatesTags: ["Notifications"]
        }),
        getPortfolios: builder.query({
            query: (arg) => {
                if (arg?.projectId != null) {
                    return `/portfolios/?project_id=${arg.projectId}`;
                }
                return `/portfolios/`;
            },
            providesTags: ["Portfolios"]
        }),
        getPortfolioById: builder.query({
            query: (id) => `/portfolios/${id}`,
            transformResponse: (response) => normalizePortfolioUsers(response),
            providesTags: ["Portfolios"]
        }),
        getPortfolioCansById: builder.query({
            query: ({ portfolioId, year, budgetFiscalYear, includeInactive }) => {
                const queryParams = [];
                if (year) {
                    queryParams.push(`year=${year}`);
                }
                if (budgetFiscalYear) {
                    queryParams.push(`budgetFiscalYear=${budgetFiscalYear}`);
                }
                if (includeInactive) {
                    queryParams.push(`includeInactive=${includeInactive}`);
                }
                const queryString = queryParams.length > 0 ? `?${queryParams.join("&")}` : "";
                return `/portfolios/${portfolioId}/cans/${queryString}`;
            },
            providesTags: ["Portfolios"]
        }),
        getPortfolioFundingSummary: builder.query({
            query: ({ portfolioId, fiscalYear, simulatedError }) => {
                const queryParams = [];
                if (fiscalYear) {
                    queryParams.push(`fiscal_year=${fiscalYear}`);
                }
                if (simulatedError) {
                    queryParams.push(`simulatedError`);
                }
                const queryString = queryParams.length > 0 ? `?${queryParams.join("&")}` : "";
                return `/portfolio-funding-summary/${portfolioId}${queryString}`;
            },
            providesTags: ["Portfolios"]
        }),
        getReportingSummary: builder.query({
            query: ({ fiscalYear, portfolioIds }) => {
                const queryParams = [];
                if (fiscalYear) {
                    queryParams.push(`fiscal_year=${fiscalYear}`);
                }
                if (portfolioIds && portfolioIds.length > 0) {
                    portfolioIds.forEach((id) => {
                        queryParams.push(`portfolio_ids=${id}`);
                    });
                }
                const queryString = queryParams.length > 0 ? `?${queryParams.join("&")}` : "";
                return `/reporting-summary/${queryString}`;
            },
            providesTags: ["Agreements"]
        }),
        getPortfolioFundingSummaryBatch: builder.query({
            query: ({ fiscalYear, portfolioIds, budgetMin, budgetMax, availablePct }) => {
                const queryParams = [];
                if (fiscalYear) {
                    queryParams.push(`fiscal_year=${fiscalYear}`);
                }
                if (portfolioIds && portfolioIds.length > 0) {
                    // Send as repeated parameters for Marshmallow List field
                    portfolioIds.forEach((id) => {
                        queryParams.push(`portfolio_ids=${id}`);
                    });
                }
                if (budgetMin !== undefined && budgetMin !== null) {
                    queryParams.push(`budget_min=${budgetMin}`);
                }
                if (budgetMax !== undefined && budgetMax !== null) {
                    queryParams.push(`budget_max=${budgetMax}`);
                }
                if (availablePct && availablePct.length > 0) {
                    // Send as repeated parameters for Marshmallow List field
                    availablePct.forEach((pct) => {
                        queryParams.push(`available_pct=${pct}`);
                    });
                }
                const queryString = queryParams.length > 0 ? `?${queryParams.join("&")}` : "";
                return `/portfolio-funding-summary/${queryString}`;
            },
            providesTags: ["Portfolios"]
        }),
        getPortfolioUrlById: builder.query({
            query: (id) => `/portfolios-url/${id}`,
            providesTags: ["Portfolios"]
        }),
        addBliPackage: builder.mutation({
            query: (body) => ({
                url: `/bli-packages/`,
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body
            }),
            invalidatesTags: ["Agreements", "BudgetLineItems", "AgreementHistory", "Packages", "BliPackages"]
        }),
        getAzureSasToken: builder.query({
            query: () => `/azure/sas-token`
        }),
        getVersion: builder.query({
            query: () => `/version/`
        }),
        addServicesComponent: builder.mutation({
            query: (data) => {
                return {
                    url: `/services-components/`,
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: data
                };
            },
            invalidatesTags: ["ServicesComponents", "Agreements", "BudgetLineItems", "AgreementHistory"]
        }),
        updateServicesComponent: builder.mutation({
            query: ({ id, data }) => {
                return {
                    url: `/services-components/${id}`,
                    method: "PATCH",
                    headers: { "Content-Type": "application/json" },
                    body: data
                };
            },
            invalidatesTags: ["ServicesComponents", "Agreements", "BudgetLineItems", "AgreementHistory"]
        }),
        getServicesComponentById: builder.query({
            query: (id) => `/services-components/${id}`,
            providesTags: ["ServicesComponents"]
        }),
        getServicesComponentsList: builder.query({
            query: (agreementId) => `/services-components/?agreement_id=${agreementId}`,
            providesTags: ["ServicesComponents"]
        }),
        deleteServicesComponent: builder.mutation({
            query: (id) => ({
                url: `/services-components/${id}`,
                method: "DELETE"
            }),
            invalidatesTags: ["ServicesComponents", "Agreements", "BudgetLineItems", "AgreementHistory"]
        }),
        addGrantNumber: builder.mutation({
            query: (data) => {
                return {
                    url: `/grant-numbers/`,
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: data
                };
            },
            invalidatesTags: ["GrantNumbers", "Agreements", "AgreementHistory"]
        }),
        updateGrantNumber: builder.mutation({
            query: ({ id, data }) => {
                return {
                    url: `/grant-numbers/${id}`,
                    method: "PATCH",
                    headers: { "Content-Type": "application/json" },
                    body: data
                };
            },
            invalidatesTags: ["GrantNumbers", "Agreements", "AgreementHistory"]
        }),
        getGrantNumberById: builder.query({
            query: (id) => `/grant-numbers/${id}`,
            providesTags: ["GrantNumbers"]
        }),
        getGrantNumbersList: builder.query({
            query: (agreementId) => `/grant-numbers/?agreement_id=${agreementId}`,
            providesTags: ["GrantNumbers"]
        }),
        deleteGrantNumber: builder.mutation({
            query: (id) => ({
                url: `/grant-numbers/${id}`,
                method: "DELETE"
            }),
            invalidatesTags: ["GrantNumbers", "Agreements", "AgreementHistory"]
        }),
        getChangeRequestsList: builder.query({
            query: ({ userId, limit, offset }) => {
                const params = new URLSearchParams();
                if (userId) params.append("userId", userId);
                if (limit !== undefined) params.append("limit", limit);
                if (offset !== undefined) params.append("offset", offset);
                const qs = params.toString();
                return { url: `/change-requests/${qs ? `?${qs}` : ""}` };
            },
            providesTags: ["ChangeRequests"]
        }),
        updateChangeRequest: builder.mutation({
            query: ({ id, data }) => {
                return {
                    url: `/change-requests/${id}`,
                    method: "PATCH",
                    headers: { "Content-Type": "application/json" },
                    body: data
                };
            },
            // Approving or declining applies the change (e.g. removes a Services Component, OPS-6440), so
            // refresh what it touches, not just the change request lists.
            invalidatesTags: [
                "ChangeRequests",
                "Agreements",
                "BudgetLineItems",
                "ServicesComponents",
                "AgreementHistory"
            ]
        }),
        getDivisions: builder.query({
            query: () => `/divisions/`,
            providesTags: ["Divisions"]
        }),
        getDivision: builder.query({
            query: (division_id) => `/divisions/${division_id}`,
            providesTags: ["Divisions"]
        }),
        getVendors: builder.query({
            query: () => `/vendors/`,
            providesTags: ["Vendors"]
        }),
        addDocument: builder.mutation({
            query: (data) => {
                return {
                    url: `/documents/`,
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: data
                };
            },
            invalidatesTags: ["Documents"]
        }),
        getDocumentsByAgreementId: builder.query({
            query: (agreement_id) => `/documents/?agreement_id=${agreement_id}`,
            providesTags: ["Documents"]
        }),
        updateDocumentStatus: builder.mutation({
            query: ({ document_id, data }) => {
                return {
                    url: `/documents/${document_id}`,
                    method: "PATCH",
                    headers: { "Content-Type": "application/json" },
                    body: data
                };
            },
            invalidatesTags: ["Documents"]
        }),
        getResearchMethodologies: builder.query({
            query: () => `/research-methodologies/`,
            providesTags: ["ResearchMethodologies"]
        }),
        getSpecialTopics: builder.query({
            query: () => `/special-topics/`,
            providesTags: ["SpecialTopics"]
        }),
        getProcurementTrackersByAgreementId: builder.query({
            query: (agreement_id) => `/procurement-trackers/?agreement_id=${agreement_id}`,
            providesTags: ["ProcurementTrackers"]
        }),
        getProcurementTrackersByAgreementIds: builder.query({
            query: (agreementIds) => {
                const queryParams = agreementIds.map((id) => `agreement_id=${id}`);
                queryParams.push(`limit=${agreementIds.length}`);
                return `/procurement-trackers/?${queryParams.join("&")}`;
            },
            transformResponse: (response) => response?.data || [],
            providesTags: ["ProcurementTrackers"]
        }),
        updateProcurementTrackerStep: builder.mutation({
            query: ({ stepId, data }) => {
                return {
                    url: `/procurement-tracker-steps/${stepId}`,
                    method: "PATCH",
                    headers: { "Content-Type": "application/json" },
                    body: data
                };
            },
            invalidatesTags: ["ProcurementTrackers", "Procurement Tracker Steps", "Budget Requisitions"]
        }),
        getPendingPreAwardApprovals: builder.query({
            query: () => `/procurement-tracker-steps/pending-approvals/`,
            providesTags: ["Procurement Tracker Steps"]
        }),
        getPendingBudgetRequisitions: builder.query({
            query: () => `/procurement-tracker-steps/pending-requisitions/`,
            providesTags: ["Budget Requisitions"]
        }),
        getPendingAwardApprovals: builder.query({
            query: () => `/procurement-tracker-steps/pending-award-approvals/`,
            providesTags: ["Procurement Tracker Steps"]
        }),
        getPendingContractModificationsForMe: builder.query({
            query: () => `/contract-modification-requests/pending-review/`,
            transformResponse: (response) => response?.data ?? [],
            providesTags: ["ContractModifications"]
        })
    })
});

export const createResetApiOnLogoutMiddleware = (api) => (store) => (next) => (action) => {
    const result = next(action);
    if (action.type === logout.type) {
        console.log("Reset API state on logout middleware triggered");
        // Reset the API state when logout action is dispatched
        store.dispatch(api.util.resetApiState());
    }
    return result;
};

// Export the reset middleware so you can use it in your store configuration
export const resetApiOnLogoutMiddleware = createResetApiOnLogoutMiddleware(opsApi);

export const {
    useGetReportingSummaryQuery,
    useGetAgreementsQuery,
    useGetAgreementByIdQuery,
    useLazyGetAgreementByIdQuery,
    useLazyGetAgreementsQuery,
    useAddAgreementMutation,
    useUpdateAgreementMutation,
    useUpdateAgreementEditBundleMutation,
    useDeleteAgreementMutation,
    useGetAgreementAgenciesQuery,
    useGetAllAgreementAgenciesQuery,
    useGetAgreementsFilterOptionsQuery,
    useSearchAgreementsQuery,
    useLazySearchAgreementsQuery,
    useAddBudgetLineItemMutation,
    useGetBudgetLineItemsFilterOptionsQuery,
    useGetBudgetLineItemsQuery,
    useLazyGetBudgetLineItemsQuery,
    useGetBudgetLineItemQuery,
    useLazyGetBudgetLineItemsBatchQuery,
    useUpdateBudgetLineItemMutation,
    useDeleteBudgetLineItemMutation,
    useGetAgreementsByResearchProjectFilterQuery,
    useGetUserByIdQuery,
    useLazyGetUserByIdQuery,
    useGetUserByOIDCIdQuery,
    useGetProjectsQuery,
    useLazyGetProjectsQuery,
    useGetProjectByIdQuery,
    useGetProjectSpendingByIdQuery,
    useGetAgreementSpendingByIdQuery,
    useGetProjectFundingByIdQuery,
    useGetProjectsFilterOptionsQuery,
    useGetProjectsByPortfolioQuery,
    useGetAllProjectsQuery,
    useGetResearchProjectsByPortfolioQuery,
    useAddResearchProjectsMutation,
    useUpdateProjectMutation,
    useUpdateBudgetLineItemStatusMutation,
    useGetAgreementTypesQuery,
    useGetProductServiceCodesQuery,
    useGetProcurementShopsQuery,
    useGetProcurementShopByIdQuery,
    useGetAgreementReasonsQuery,
    useGetUsersQuery,
    useGetUserQuery,
    useLazyGetUserQuery,
    useGetUserByOidcQuery,
    useAddUserMutation,
    useUpdateUserMutation,
    useGetCansQuery,
    useLazyGetCansQuery,
    useGetCanFilterOptionsQuery,
    useGetCanByIdQuery,
    useUpdateCanMutation,
    useAddCanFundingBudgetsMutation,
    useUpdateCanFundingBudgetMutation,
    useAddCanFundingReceivedMutation,
    useUpdateCanFundingReceivedMutation,
    useDeleteCanFundingReceivedMutation,
    useGetCanFundingQuery,
    useGetCansFundingQuery,
    useGetCanHistoryQuery,
    useGetNotificationsByUserIdQuery,
    useGetNotificationsByUserIdAndAgreementIdQuery,
    useDismissNotificationMutation,
    useGetPortfoliosQuery,
    useGetPortfolioByIdQuery,
    useLazyGetPortfolioByIdQuery,
    useGetPortfolioCansByIdQuery,
    useGetPortfolioFundingSummaryQuery,
    useLazyGetPortfolioFundingSummaryQuery,
    useGetPortfolioFundingSummaryBatchQuery,
    useGetPortfolioUrlByIdQuery,
    useAddBliPackageMutation,
    useGetAzureSasTokenQuery,
    useAddServicesComponentMutation,
    useUpdateServicesComponentMutation,
    useGetServicesComponentByIdQuery,
    useLazyGetServicesComponentByIdQuery,
    useGetServicesComponentsListQuery,
    useDeleteServicesComponentMutation,
    useAddGrantNumberMutation,
    useUpdateGrantNumberMutation,
    useGetGrantNumberByIdQuery,
    useGetGrantNumbersListQuery,
    useDeleteGrantNumberMutation,
    useGetChangeRequestsListQuery,
    useUpdateChangeRequestMutation,
    useGetDivisionsQuery,
    useGetDivisionQuery,
    useGetVendorsQuery,
    useAddDocumentMutation,
    useGetDocumentsByAgreementIdQuery,
    useUpdateDocumentStatusMutation,
    useGetResearchMethodologiesQuery,
    useGetSpecialTopicsQuery,
    useGetAgreementAwardHistoryByIdQuery,
    useGetAgreementContractModificationEditsByIdQuery,
    useGetAgreementContractModificationsByIdQuery,
    useSubmitContractModificationMutation,
    useSubmitDeObligationMutation,
    useSubmitDeObligationBundleMutation,
    useReviewContractModificationMutation,
    useGetProcurementTrackersByAgreementIdQuery,
    useGetProcurementTrackersByAgreementIdsQuery,
    useLazyGetProcurementTrackersByAgreementIdsQuery,
    useUpdateProcurementTrackerStepMutation,
    useGetPendingPreAwardApprovalsQuery,
    useGetPendingBudgetRequisitionsQuery,
    useGetPendingAwardApprovalsQuery,
    useGetPendingContractModificationsForMeQuery,
    useGetVersionQuery
} = opsApi;
