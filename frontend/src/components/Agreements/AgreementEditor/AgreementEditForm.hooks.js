import debounce from "lodash/debounce";
import React from "react";
import { useLocation } from "react-router-dom";
import { useTrailNavigate } from "../../../hooks/useBreadcrumbTrail.hooks";
import classnames from "vest/classnames";
import {
    useAddAgreementMutation,
    useDeleteAgreementMutation,
    useGetAllProjectsQuery,
    useGetProductServiceCodesQuery,
    useGetVersionQuery,
    useLazyGetAgreementsQuery,
    useUpdateAgreementMutation
} from "../../../api/opsAPI";
import {
    buildProcurementShopChangeAlert,
    cleanAgreementForApi,
    CONTINUE_EDITING_BUTTON_TEXT,
    CONTRACT_MODIFICATION_NOTICE_HEADING,
    createNewAgreementDraft,
    EXIT_AGREEMENT_CREATION_BUTTON_TEXT,
    EXIT_CREATING_AGREEMENT_HEADING,
    EXIT_CREATING_AGREEMENT_SAVE_MESSAGE,
    formatTeamMember,
    isCorChangeTrackedAsContractModification,
    SAVE_DRAFT_BEFORE_LEAVING_HEADING,
    SAVE_DRAFT_BUTTON_TEXT
} from "../../../helpers/agreement.helpers.js";
import { scrollToCenter } from "../../../helpers/scrollToCenter.helper";
import { scrollToTop } from "../../../helpers/scrollToTop.helper";
import { escapeHtml } from "../../../helpers/utils";
import useAlert from "../../../hooks/use-alert.hooks";
import useHasStateChanged from "../../../hooks/useHasStateChanged.hooks";
import { useIsUserBudgetTeam } from "../../../hooks/user.hooks";
import useNavigationBlocker from "../../../hooks/useNavigationBlocker.hooks";
import { AGREEMENT_TYPES, SERVICE_REQ_TYPES } from "../../ServicesComponents/ServicesComponents.constants";
import suite from "./AgreementEditFormSuite";
import {
    useEditAgreement,
    useEditAgreementDispatch,
    useSetState,
    useUpdateAgreement
} from "./AgreementEditorContext.hooks";
import { useSelector } from "react-redux";

const FUNDING_METHOD = [
    {
        term: "Funding Method",
        definition: "Advanced Funding"
    }
];

const AGREEMENT_FILTER_OPTIONS = [
    { label: "Contract", value: AGREEMENT_TYPES.CONTRACT },
    { label: "Partner (IAA, AA, IDDA, IPA)", value: AGREEMENT_TYPES.PARTNER },
    { label: "Grant", value: AGREEMENT_TYPES.GRANT },
    { label: "Direct Obligation", value: AGREEMENT_TYPES.DIRECT_OBLIGATION }
];

const ALTERNATE_COR_CLEARED_MESSAGE =
    "Alternate COR cleared because this person is now the COR. You can select a new Alternate COR.";

const UNIQUE_ERROR_MESSAGES = {
    name: "This title already exists. Try a different one",
    nick_name: "This nickname already exists. Try a different one"
};

const useAgreementEditForm = (
    isAgreementAwarded,
    areAnyBudgetLinesPlanned,
    setHasAgreementChanged,
    goBack,
    goToNext,
    isReviewMode,
    isEditMode,
    setIsEditMode,
    selectedAgreementId,
    cancelHeading,
    exitHeading
) => {
    const location = useLocation();
    const isCreatingAgreement = location.pathname === "/agreements/create";
    const isEditingAgreement = location.pathname.startsWith("/agreements/edit");
    const isWizardMode = isCreatingAgreement || isEditingAgreement;
    // OPS-1081: the "are you sure you want to exit" treatment only applies to the actual
    // new-agreement creation wizard (not /agreements/edit, and not edit/review mode reached via
    // ?mode= on /agreements/create).
    const isCreateMode = isCreatingAgreement && !isEditMode && !isReviewMode;
    const isSuperUser = useSelector((state) => state.auth?.activeUser?.is_superuser) ?? false;

    // SETTERS
    const setSelectedProcurementShop = useSetState("selected_procurement_shop");
    const setSelectedProject = useSetState("selected_project");
    const setSelectedProductServiceCode = useSetState("selected_product_service_code");
    const setSelectedProjectOfficer = useSetState("selected_project_officer");
    const setSelectedAlternateProjectOfficer = useSetState("selected_alternate_project_officer");

    // AGREEMENT SETTERS
    const setAgreementType = useUpdateAgreement("agreement_type");
    const setAgreementTitle = useUpdateAgreement("name");
    const setAgreementNickName = useUpdateAgreement("nick_name");
    const setAgreementDescription = useUpdateAgreement("description");
    const setAgreementProjectId = useUpdateAgreement("project_id");
    const setAgreementProcurementShopId = useUpdateAgreement("awarding_entity_id");
    const setProductServiceCodeId = useUpdateAgreement("product_service_code_id");
    const setAgreementReason = useUpdateAgreement("agreement_reason");
    const setProjectOfficerId = useUpdateAgreement("project_officer_id");
    const setAlternateProjectOfficerId = useUpdateAgreement("alternate_project_officer_id");
    const setAgreementVendor = useUpdateAgreement("vendor");
    const setAgreementNotes = useUpdateAgreement("notes");
    const setContractType = useUpdateAgreement("contract_type");
    const setServiceReqType = useUpdateAgreement("service_requirement_type");
    const setRequestingAgency = useUpdateAgreement("requesting_agency");
    const setServicingAgency = useUpdateAgreement("servicing_agency");
    // Grant Details setters (Project Specialist reuses alternate_project_officer_id — no new setter)
    const setNofoNumber = useUpdateAgreement("nofo_number");
    const setFundingPeriodMonths = useUpdateAgreement("funding_period_months");

    const [showModal, setShowModal] = React.useState(false);
    // OPS-3153: the Alternate COR auto-cleared by promoting it to COR, so it can be restored, and
    // the status message announcing the clear or the restore.
    const autoClearedAlternateRef = React.useRef(null);
    const [alternateCorStatusMessage, setAlternateCorStatusMessage] = React.useState("");
    const [modalProps, setModalProps] = React.useState({});
    const [selectedAgreementFilter, setSelectedAgreementFilter] = React.useState("");
    // Forces a re-render once the on-load service_requirement_type check below has run, so
    // `res = suite.get()` (read during render) reflects that suite.run() call instead of
    // depending on some other effect happening to also call setState on the same commit.
    const [, forceServiceReqTypeValidationRerender] = React.useState(0);

    const navigate = useTrailNavigate();
    const dispatch = useEditAgreementDispatch();
    const { setAlert } = useAlert();

    const [updateAgreement] = useUpdateAgreementMutation();
    const [deleteAgreement] = useDeleteAgreementMutation();
    const [addAgreement] = useAddAgreementMutation();
    const [triggerGetAgreements] = useLazyGetAgreementsQuery();

    const [uniquenessErrors, setUniquenessErrors] = React.useState({ name: [], nick_name: [] });

    const {
        agreement,
        selected_project: selectedProject,
        selected_procurement_shop: selectedProcurementShop,
        selected_product_service_code: selectedProductServiceCode,
        selected_project_officer: selectedProjectOfficer,
        selected_alternate_project_officer: selectedAlternateProjectOfficer
    } = useEditAgreement();

    // Capture the original agreement identity once at mount. The reducer mutates
    // agreement.name/nick_name/agreement_type as the user types, so comparing
    // against `agreement?.name` would treat the typed-in duplicate as "the
    // current row" and suppress the conflict. We need the pre-edit baseline.
    const originalAgreementRef = React.useRef(null);
    if (originalAgreementRef.current === null && agreement?.id) {
        originalAgreementRef.current = {
            id: agreement.id,
            name: agreement.name,
            nick_name: agreement.nick_name,
            agreement_type: agreement.agreement_type,
            // Saved COR / Alternate COR, for the COR-change rules on Awarded agreements (OPS-3153)
            project_officer_id: agreement.project_officer_id ?? null,
            alternate_project_officer_id: agreement.alternate_project_officer_id ?? null
        };
    }
    const {
        notes: agreementNotes,
        vendor: agreementVendor,
        agreement_type: agreementType,
        name: agreementTitle,
        nick_name: agreementNickName,
        description: agreementDescription,
        agreement_reason: agreementReason,
        team_members: selectedTeamMembers,
        contract_type: contractType,
        service_requirement_type: serviceReqType,
        procurement_shop: procurementShop,
        servicing_agency: servicingAgency,
        requesting_agency: requestingAgency,
        special_topics: specialTopics,
        research_methodologies: researchMethodologies,
        nofo_number: nofoNumber,
        aln_numbers: alnNumbers,
        funding_period_months: fundingPeriodMonths,
        _meta: {
            immutable_awarded_fields: immutableFields = [],
            procurementShopLockedMessage = null,
            projectOfficerLockedMessage = null
        } = {}
    } = agreement;

    const {
        data: projects = [],
        error: errorProjects,
        isLoading: isLoadingProjects
    } = useGetAllProjectsQuery(undefined, { skip: isWizardMode });

    const {
        data: productServiceCodes = [],
        error: errorProductServiceCodes,
        isLoading: isLoadingProductServiceCodes
    } = useGetProductServiceCodesQuery({});

    React.useEffect(() => {
        suite.reset();

        return () => {
            suite.reset();
        };
    }, []);

    // make a copy of the agreement object
    const hasAgreementChanged = useHasStateChanged(agreement);

    const isAgreementCreated = !!agreement?.id;
    // state update happens after the render cycle completes
    React.useEffect(() => {
        setHasAgreementChanged(hasAgreementChanged);
    }, [hasAgreementChanged, setHasAgreementChanged]);

    // set agreement filter state based on agreement type
    React.useEffect(() => {
        if (agreementType === AGREEMENT_TYPES.CONTRACT) {
            setSelectedAgreementFilter(AGREEMENT_TYPES.CONTRACT);
        } else if (agreementType === AGREEMENT_TYPES.GRANT) {
            setSelectedAgreementFilter(AGREEMENT_TYPES.GRANT);
        } else if (agreementType === AGREEMENT_TYPES.DIRECT_OBLIGATION) {
            setSelectedAgreementFilter(AGREEMENT_TYPES.DIRECT_OBLIGATION);
        } else {
            setSelectedAgreementFilter(AGREEMENT_TYPES.PARTNER);
        }
    }, [agreementType]);

    const hasProcurementShopChanged = useHasStateChanged(selectedProcurementShop);
    const isBudgetTeam = useIsUserBudgetTeam();
    // Superusers and Budget Team members bypass the procurement-shop change-request workflow.
    const canEditDirectly = isSuperUser || isBudgetTeam;
    // Per-environment capability: when ON, a procurement-shop change applies immediately (no
    // Change Request), matching the backend's SKIP_CR_FOR_DRAFT_PLANNED behavior. Defaults to
    // false until the version query resolves so the approval UX is never suppressed prematurely.
    // The backend is the enforcement authority; this only drives the modal/alert copy.
    const { data: versionData } = useGetVersionQuery();
    const skipCrForDraftPlanned = versionData?.skip_cr_for_draft_planned ?? false;
    const shouldRequestChange =
        hasProcurementShopChanged &&
        areAnyBudgetLinesPlanned &&
        !isAgreementAwarded &&
        !canEditDirectly &&
        !skipCrForDraftPlanned &&
        // Guards against useHasStateChanged(selectedProcurementShop) reporting "changed" at
        // mount for agreements that have no procurement shop set (selectedProcurementShop is
        // null) — a locked shop must never show the "send to approval" modal, since the save
        // it would lead to can never succeed anyway (OPS-6312).
        !procurementShopLockedMessage;

    // OPS-3153, #3269: on an Awarded Contract/AA agreement, any COR change (including promoting the
    // Alternate COR) applies on save and is tracked on the Award & Modifications Tab as an edit that
    // requires a contract modification, so the save is confirmed first. No approval, no bypass.
    const tracksContractModifications = Boolean(
        versionData?.enable_modified_loe_edits &&
        isAgreementAwarded &&
        (agreementType === AGREEMENT_TYPES.CONTRACT || agreementType === AGREEMENT_TYPES.AA)
    );
    const savedProjectOfficerId = originalAgreementRef.current?.project_officer_id ?? null;
    const savedAlternateProjectOfficerId = originalAgreementRef.current?.alternate_project_officer_id ?? null;
    const requiresCorModification = isCorChangeTrackedAsContractModification({
        tracksContractModifications,
        savedProjectOfficerId,
        projectOfficerId: agreement?.project_officer_id
    });

    const runValidate = React.useCallback(
        (name, value, overrides = {}) => {
            suite.run(
                {
                    ...agreement,
                    // New agreements of any non-grant type require service_requirement_type (see suite).
                    isNewAgreement: !agreement?.id,
                    // Backend-locked Procurement Shop is never "missing" — see the suite's
                    // procurement-shop-select test (OPS-6312).
                    procurementShopLocked: Boolean(procurementShopLockedMessage),
                    ...overrides,
                    [name]: value
                },
                name
            );
        },
        [agreement, procurementShopLockedMessage]
    );

    React.useEffect(() => {
        if (isReviewMode) {
            suite.run({
                ...agreement,
                isNewAgreement: !agreement?.id,
                procurementShopLocked: Boolean(procurementShopLockedMessage),
                "procurement-shop-select": selectedProcurementShop
            });
        }
    }, [isReviewMode, agreement, selectedProcurementShop, procurementShopLockedMessage]);

    React.useEffect(() => {
        if (!isWizardMode) {
            runValidate("project_id", agreement?.project_id);
        }
    }, [isWizardMode, agreement?.project_id, runValidate]);

    React.useEffect(() => {
        if (agreement?.id) {
            // Edit mode only validates touched fields; surface a missing value on legacy agreements up front.
            runValidate("service_requirement_type", agreement?.service_requirement_type);
            forceServiceReqTypeValidationRerender((tick) => tick + 1);
        }
        // runValidate is intentionally omitted: it's recreated on every agreement field change
        // (useCallback deps: [agreement]), which would re-run this check on every keystroke in
        // unrelated fields instead of only when id/service_requirement_type actually change.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [agreement?.id, agreement?.service_requirement_type]);

    React.useEffect(() => {
        if (errorProductServiceCodes || errorProjects) {
            navigate("/error");
        }
    }, [errorProductServiceCodes, errorProjects, navigate]);

    let res = suite.get();

    const runUniqueCheck = React.useCallback(
        async (field, value) => {
            const trimmed = (value ?? "").trim();
            if (!trimmed) {
                setUniquenessErrors((prev) => (prev[field].length === 0 ? prev : { ...prev, [field]: [] }));
                return false;
            }
            if (field === "name" && !agreementType) {
                return false;
            }
            try {
                const filters =
                    field === "name"
                        ? { agreementName: [{ name: trimmed }], agreementType: [{ type: agreementType }] }
                        : { nickName: [trimmed] };
                const result = await triggerGetAgreements({ filters, page: 0, limit: 1 }).unwrap();
                const totalMatches = result?.count ?? 0;
                // The current agreement (in edit mode) is itself in the result set when its
                // saved value still matches the input. Treat that one row as not a conflict.
                // Compare against the original (pre-edit) values, not the live reducer state,
                // since `agreement.name` / `nick_name` get mutated as the user types.
                const original = originalAgreementRef.current;
                const currentMatchesInput =
                    !!original?.id &&
                    (field === "name"
                        ? original.agreement_type === agreementType &&
                          (original.name ?? "").toLowerCase() === trimmed.toLowerCase()
                        : original.nick_name === trimmed);
                const conflict = totalMatches > (currentMatchesInput ? 1 : 0);
                setUniquenessErrors((prev) => ({
                    ...prev,
                    [field]: conflict ? [UNIQUE_ERROR_MESSAGES[field]] : []
                }));
                return conflict;
            } catch {
                setUniquenessErrors((prev) => (prev[field].length === 0 ? prev : { ...prev, [field]: [] }));
                return false;
            }
        },
        [agreementType, triggerGetAgreements]
    );

    const checkUniqueOnBlur = React.useMemo(
        () => debounce((field, value) => runUniqueCheck(field, value), 300),
        [runUniqueCheck]
    );

    React.useEffect(() => () => checkUniqueOnBlur.cancel(), [checkUniqueOnBlur]);

    // When agreement_type changes, re-check the title uniqueness because the
    // backend constraint is scoped per type.
    React.useEffect(() => {
        if (agreementType && agreementTitle) {
            checkUniqueOnBlur("name", agreementTitle);
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [agreementType]);

    const hasUniquenessErrors = uniquenessErrors.name.length > 0 || uniquenessErrors.nick_name.length > 0;

    const vendorDisabled = agreementReason === "NEW_REQ" || agreementReason === null || agreementReason === "0";
    const isAgreementAA = agreementType === AGREEMENT_TYPES.AA;
    const isGrant = agreementType === AGREEMENT_TYPES.GRANT;
    const shouldDisableBtn =
        !agreementTitle ||
        !agreement?.project_id ||
        !agreementType ||
        res.hasErrors() ||
        hasUniquenessErrors ||
        (isAgreementAA && (!servicingAgency || !requestingAgency));

    const cn = classnames(suite.get(), {
        invalid: "usa-form-group--error",
        valid: "success",
        warning: "warning"
    });

    const changeSelectedProductServiceCode = (selectedProductServiceCode) => {
        setSelectedProductServiceCode(selectedProductServiceCode);
        const productServiceCodeId = selectedProductServiceCode ? selectedProductServiceCode.id : null;
        setProductServiceCodeId(productServiceCodeId);
    };

    const changeSelectedProject = (project) => {
        setSelectedProject(project);
        const projectId = project ? project.id : null;
        setAgreementProjectId(projectId);
        runValidate("project_id", projectId);
    };

    const applySelectedAlternateProjectOfficer = (selectedAlternateProjectOfficer) => {
        setSelectedAlternateProjectOfficer(selectedAlternateProjectOfficer);
        const alternateProjectOfficerId = selectedAlternateProjectOfficer ? selectedAlternateProjectOfficer.id : null;
        setAlternateProjectOfficerId(alternateProjectOfficerId);
    };

    const changeSelectedProjectOfficer = (selectedProjectOfficer) => {
        setSelectedProjectOfficer(selectedProjectOfficer);
        const projectOfficerId = selectedProjectOfficer ? selectedProjectOfficer.id : null;
        setProjectOfficerId(projectOfficerId);
        // OPS-3153: promoting the saved Alternate COR to COR clears the Alternate COR; the user
        // can pick a new one before saving. If the user then picks someone else as COR, the
        // cleared Alternate COR comes back, so a change of mind doesn't remove it.
        if (tracksContractModifications && projectOfficerId && projectOfficerId === savedAlternateProjectOfficerId) {
            // Picking the promoted person again finds the box already cleared; keep what was remembered.
            if (selectedAlternateProjectOfficer?.id) {
                autoClearedAlternateRef.current = selectedAlternateProjectOfficer;
            }
            applySelectedAlternateProjectOfficer(null);
            setAlternateCorStatusMessage(ALTERNATE_COR_CLEARED_MESSAGE);
        } else {
            const restoredAlternate = autoClearedAlternateRef.current;
            autoClearedAlternateRef.current = null;
            if (restoredAlternate) {
                applySelectedAlternateProjectOfficer(restoredAlternate);
                setAlternateCorStatusMessage(`Alternate COR ${restoredAlternate.full_name} restored.`);
            } else {
                setAlternateCorStatusMessage("");
            }
        }
    };

    const changeSelectedAlternateProjectOfficer = (selectedAlternateProjectOfficer) => {
        // The user chose the Alternate COR themselves, so there's nothing to restore.
        autoClearedAlternateRef.current = null;
        setAlternateCorStatusMessage("");
        applySelectedAlternateProjectOfficer(selectedAlternateProjectOfficer);
    };

    const setSelectedTeamMembers = (teamMember) => {
        dispatch({
            type: "ADD_TEAM_MEMBER",
            payload: teamMember
        });
    };

    const removeTeamMember = (teamMember) => {
        dispatch({
            type: "REMOVE_TEAM_MEMBER",
            payload: teamMember
        });
    };

    const setResearchMethodology = (researchMethodologies) => {
        dispatch({
            type: "SET_RESEARCH_METHODOLOGIES",
            payload: researchMethodologies ? researchMethodologies : []
        });
    };

    const setSpecialTopics = (specialTopics) => {
        dispatch({
            type: "SET_SPECIAL_TOPICS",
            payload: specialTopics ? specialTopics : []
        });
    };

    const setAlnNumbers = (alnNumbers) => {
        dispatch({
            type: "SET_ALN_NUMBERS",
            payload: alnNumbers ? alnNumbers : []
        });
    };

    const addAlnNumber = (alnNumber) => {
        dispatch({
            type: "ADD_ALN_NUMBER",
            payload: alnNumber
        });
    };

    const removeAlnNumber = (alnNumber) => {
        dispatch({
            type: "REMOVE_ALN_NUMBER",
            payload: alnNumber
        });
    };

    const saveAgreement = React.useCallback(
        async (
            redirectUrl = null,
            skipChangeCheck = false,
            suppressErrorAlert = false,
            suppressSuccessAlert = false
        ) => {
            const data = {
                ...agreement,
                team_members: selectedTeamMembers.map((team_member) => {
                    return formatTeamMember(team_member);
                }),
                requesting_agency_id: requestingAgency ? requestingAgency.id : null,
                servicing_agency_id: servicingAgency ? servicingAgency.id : null
            };
            const { id, cleanData } = cleanAgreementForApi(data);

            if (!skipChangeCheck && !hasAgreementChanged) {
                return false;
            }

            if (id) {
                try {
                    await updateAgreement({ id: id, data: cleanData }).unwrap();
                    if (!suppressSuccessAlert) {
                        if (shouldRequestChange) {
                            setAlert(
                                buildProcurementShopChangeAlert({
                                    budgetLines: agreement?.budget_line_items ?? [],
                                    oldProcurementShop: procurementShop,
                                    newProcurementShop: selectedProcurementShop,
                                    redirectUrl
                                })
                            );
                        } else {
                            // Must stay raw agreement.name (never nickname-preferred) — this success
                            // alert echoes the field the user just edited. Ref: issue #6144 F7.
                            setAlert({
                                type: "success",
                                heading: "Agreement Updated",
                                message: `The agreement ${escapeHtml(agreement.name)} has been successfully updated.`,
                                redirectUrl: redirectUrl
                            });
                        }
                        scrollToTop();
                    }
                    return true;
                } catch (rejected) {
                    // A COR change can be refused because its tracked change went into a contract
                    // modification in review after this form was opened (#3269). Say why, and stay
                    // on the form so the other edits aren't lost.
                    const corLockedReason = rejected?.data?.errors?.project_officer_id?.[0];
                    if (!suppressErrorAlert && corLockedReason) {
                        setAlert({ type: "error", heading: "Error", message: escapeHtml(corLockedReason) });
                    } else if (!suppressErrorAlert) {
                        setAlert({
                            type: "error",
                            heading: "Error",
                            message: "An error occurred while saving the agreement.",
                            redirectUrl: "/error"
                        });
                    }
                    // Don't call scrollToTop on error: the generic error redirects to /error, and a
                    // refused COR change leaves the user on the form with its alert
                    throw rejected; // Re-throw to prevent further execution
                }
            }
            return false;
        },
        [
            agreement,
            selectedTeamMembers,
            requestingAgency,
            servicingAgency,
            hasAgreementChanged,
            updateAgreement,
            shouldRequestChange,
            procurementShop,
            selectedProcurementShop,
            setAlert
        ]
    );

    // OPS-1081: saveAgreement only PATCHes an existing agreement (it returns false, doing
    // nothing, when agreement.id isn't set yet) — so for a brand-new agreement that was never
    // explicitly Save-Drafted, this used to silently do nothing at all when confirmed from the
    // "Save changes before leaving?" prompt. Mirrors handleDraft's own new-agreement fallback.
    const blockerSaveChanges = React.useCallback(async () => {
        const result = await saveAgreement(null);
        if (result === false && !agreement.id) {
            setAlert(await createNewAgreementDraft(agreement, addAgreement));
        }
    }, [saveAgreement, agreement, addAgreement, setAlert]);

    const blockerOnExit = React.useCallback(() => {
        setHasAgreementChanged(false);
        if (isEditMode && setIsEditMode) setIsEditMode(false);
    }, [setHasAgreementChanged, isEditMode, setIsEditMode]);

    // Shared by the Cancel button's modal and the browser-Back exit modal below — only the
    // heading/button copy of the modal that triggers it differs.
    const cancelAgreementCreation = () => {
        setIsCancelling(true);
        setHasAgreementChanged(false);

        if (selectedAgreementId && !isEditMode && !isReviewMode) {
            deleteAgreement(selectedAgreementId)
                .unwrap()
                .then(() => {
                    setAlert({
                        type: "success",
                        heading: "Agreement Edits Cancelled",
                        message: "Your agreement edits have been cancelled.",
                        redirectUrl: "/agreements"
                    });
                })
                .catch(() => {
                    setAlert({
                        type: "error",
                        heading: "Error",
                        message: "An error occurred while deleting the agreement.",
                        redirectUrl: "/error"
                    });
                });
        } else if (isWizardMode) {
            setAlert({
                type: "success",
                heading: "Create New Agreement Cancelled",
                message: "Your agreement has been cancelled.",
                redirectUrl: "/agreements"
            });
        } else if (isEditMode) {
            setIsEditMode(false);
            navigate(`/agreements/${agreement.id}`);
            return;
        }
        scrollToTop();
    };

    // OPS-1081: browser Back on step 2 is a different user intent than clicking Cancel. The
    // page's own in-page Back button (goBack, passed down from CreateAgreementFlow) never
    // reaches this guard at all — it's a plain local state change between wizard steps, not a
    // react-router navigation, so useBlocker's predicate never runs for it. Only an actual
    // browser Back/Forward press or a real navigation away from this page triggers this. When no
    // title has been entered, there's nothing meaningful to offer to save, so it shows the same
    // "are you sure you want to exit" treatment as step 1 instead of the Save-changes modal. In
    // create mode this must fire on every attempt to leave the page — not just once
    // hasAgreementChanged flips true — because arriving at step 2 with nothing yet typed (the
    // exact case the Exit wording is for) would otherwise never block at all: hasAgreementChanged
    // only tracks edits made on step 2 itself, not the fact that a project was already selected
    // on step 1. In review mode (EditAgreementAndBudgetLines) the page registers its own blocker
    // covering both agreement and BLI changes. Disable the form-level blocker there so only one
    // blocker is live at a time — React Router supports only one per router.
    const { showBlockerModal, setShowBlockerModal, blockerModalProps, setIsCancelling, isBlocked } =
        useNavigationBlocker({
            hasChanged: isCreateMode || (!isReviewMode && hasAgreementChanged),
            saveChanges: blockerSaveChanges,
            onExit: blockerOnExit,
            // OPS-1081: blockerSaveChanges can now actually hit the network (createNewAgreementDraft,
            // for a brand-new agreement), so a rejection needs to be surfaced — without this, the
            // hook's own catch block only logs to the console and silently resets the blocker,
            // leaving the user on the page with no sign anything went wrong. No redirectUrl: stay put
            // so the user can fix whatever caused the failure (e.g. a duplicate title) and retry,
            // matching StepSelectProject.jsx's handleSaveBeforeLeaving for the same helper.
            onSaveError: () => {
                setAlert({
                    type: "error",
                    heading: "Error",
                    message: "An error occurred while saving the agreement."
                });
            },
            requiresCorModification,
            exitConfig: {
                enabled: isCreateMode && !agreementTitle,
                heading: exitHeading ?? EXIT_CREATING_AGREEMENT_HEADING,
                actionButtonText: EXIT_AGREEMENT_CREATION_BUTTON_TEXT,
                onConfirm: cancelAgreementCreation
            },
            // OPS-1081: once a title is entered, browser-back offers to save a draft of the brand-new
            // agreement rather than framing it as "changes" -- isCreateMode is never true alongside
            // requiresApproval/requiresCorModification (neither applies to a not-yet-saved agreement),
            // so this never collides with those variants in useNavigationBlocker's default branch.
            saveConfig: {
                enabled: isCreateMode,
                heading: SAVE_DRAFT_BEFORE_LEAVING_HEADING,
                description: EXIT_CREATING_AGREEMENT_SAVE_MESSAGE,
                actionButtonText: SAVE_DRAFT_BUTTON_TEXT,
                tertiaryButtonText: CONTINUE_EDITING_BUTTON_TEXT
            }
        });

    // showModal (opened directly by handleCancel/the procurement-shop-change confirmation above)
    // and the blocker's own save-before-leaving/exit modal are independent triggers — pressing
    // browser Back while a Cancel confirmation from an explicit click is still open would
    // otherwise layer SaveChangesAndExitModal on top of it, sharing the same hardcoded DOM ids
    // and each registering its own Tab-trap (OPS-1081, mirrors the identical fix in
    // CreateBLIsAndSCs.jsx/StepSelectProject.jsx). AgreementEditForm.jsx's render condition
    // (`showModal && !isBlocked`) is what actually prevents both from being in the DOM at once --
    // isBlocked comes straight from useNavigationBlocker's own blocker.state in this same render,
    // not from showBlockerModal, which lags blocker.state by one commit (it's set by a separate
    // effect inside useNavigationBlocker): keying the render condition off showBlockerModal
    // instead reintroduces the exact broken-focus-trap bug this fix closes elsewhere (OPS-1081
    // review round 5 regression, found independently by all four reviewer agents).
    //
    // This effect's remaining job is state hygiene only: reset showModal here too, so it doesn't
    // reappear once the blocker later resets (e.g. the user clicks "Continue Editing" on
    // SaveChangesAndExitModal). Neither handleCancel's nor the shop-change confirmation's
    // handleConfirm is awaited by any caller, so there's no pending Promise to settle here, unlike
    // CreateBLIsAndSCs.hooks.js's financial-approval confirmation.
    React.useEffect(() => {
        if (showBlockerModal && showModal) {
            setShowModal(false);
        }
    }, [showBlockerModal, showModal]);

    const wasEditModeRef = React.useRef(isEditMode);
    React.useEffect(() => {
        if (!wasEditModeRef.current && isEditMode) {
            setIsCancelling(false);
        }
        wasEditModeRef.current = isEditMode;
    }, [isEditMode, setIsCancelling]);

    const verifyUniquenessBeforeSubmit = React.useCallback(async () => {
        checkUniqueOnBlur.cancel();
        const [nameConflict, nickNameConflict] = await Promise.all([
            runUniqueCheck("name", agreementTitle),
            runUniqueCheck("nick_name", agreementNickName)
        ]);
        if (nameConflict) return "name";
        if (nickNameConflict) return "nickname";
        return null;
    }, [checkUniqueOnBlur, runUniqueCheck, agreementTitle, agreementNickName]);

    const handleContinue = async () => {
        const conflictFieldId = await verifyUniquenessBeforeSubmit();
        if (conflictFieldId) {
            // Defer to the next frame so the inline error message renders
            // before the smooth scroll measures its target position.
            requestAnimationFrame(() => scrollToCenter(conflictFieldId));
            return;
        }

        const saveAndContinue = async () => {
            try {
                await saveAgreement();
                setHasAgreementChanged(false);
                if (isEditMode && setIsEditMode) setIsEditMode(false);
                await goToNext({ agreement });
                // eslint-disable-next-line no-unused-vars
            } catch (error) {
                // saveAgreement already showed the alert (and redirected to /error unless it was a
                // refused COR change); stay put instead of leaving edit mode or moving on
                return;
            }
        };

        // A COR change on an Awarded agreement and a procurement-shop change request never apply
        // together: the shop change request is only for agreements that aren't awarded.
        let confirmation = null;
        if (requiresCorModification) {
            confirmation = { heading: CONTRACT_MODIFICATION_NOTICE_HEADING, actionButtonText: "Save Changes" };
        } else if (shouldRequestChange) {
            confirmation = {
                heading:
                    "Changing the Procurement Shop will impact the fee rate on each budget line. Budget changes require approval from your Division Director. Do you want to send it to approval?",
                actionButtonText: "Send to Approval"
            };
        }

        if (!confirmation) {
            await saveAndContinue();
            return;
        }
        setShowModal(true);
        setModalProps({
            ...confirmation,
            secondaryButtonText: CONTINUE_EDITING_BUTTON_TEXT,
            handleConfirm: saveAndContinue
        });
    };

    const handleDraft = async () => {
        const conflictFieldId = await verifyUniquenessBeforeSubmit();
        if (conflictFieldId) {
            // Defer to the next frame so the inline error message renders
            // before the smooth scroll measures its target position.
            requestAnimationFrame(() => scrollToCenter(conflictFieldId));
            return;
        }

        try {
            // Bypass the navigation blocker: saving a draft is an intentional, saved exit,
            // so the "You have unsaved changes" modal must not appear. Note that
            // setHasAgreementChanged(false) only resets the parent's copy — the blocker's
            // hasChanged is bound to the local useHasStateChanged(agreement) value, which
            // stays true here. Navigation is deferred to the success alert's redirectUrl so a
            // re-render propagates isCancelling before useBlocker re-evaluates.
            setIsCancelling(true);
            const result = await saveAgreement("/agreements");
            if (result === false && !agreement.id) {
                const alert = await createNewAgreementDraft(agreement, addAgreement);
                setAlert({ ...alert, redirectUrl: "/agreements" });
                scrollToTop();
            } else if (result === false) {
                // Existing agreement with no changes to save: saveAgreement set no alert and
                // hasChanged is false, so the blocker is inactive — navigate directly.
                navigate("/agreements");
            }
            setHasAgreementChanged(false);
            // eslint-disable-next-line no-unused-vars
        } catch (error) {
            if (!agreement.id) {
                setAlert({
                    type: "error",
                    heading: "Error",
                    message: "An error occurred while saving the agreement.",
                    redirectUrl: "/error"
                });
            }
            return;
        }
    };

    const handleCancel = () => {
        const actionButtonText = `${isWizardMode ? "Cancel Agreement" : "Cancel Edits"}`;
        setShowModal(true);
        setModalProps({
            heading: cancelHeading ?? "Are you sure you want to cancel editing? Your changes will not be saved.",
            actionButtonText,
            secondaryButtonText: CONTINUE_EDITING_BUTTON_TEXT,
            handleConfirm: cancelAgreementCreation
        });
    };

    const handleOnChangeSelectedProcurementShop = (procurementShop) => {
        setSelectedProcurementShop(procurementShop);
        setAgreementProcurementShopId(procurementShop?.id);
    };

    // The backend owns this rule (AgreementsService._get_procurement_shop_locked_message).
    // Re-deriving it here is what caused #6312 — do not add local conditions.
    const isProcurementShopDisabled = Boolean(procurementShopLockedMessage);
    const disabledMessage = () => procurementShopLockedMessage ?? "Disabled";
    // Also backend-owned: the COR is locked while its pending change is in a contract
    // modification in review (#3269, ContractModificationEditService.project_officer_locked_message).
    const isProjectOfficerDisabled = Boolean(projectOfficerLockedMessage);

    const handleAgreementFilterChange = (value) => {
        setSelectedAgreementFilter(value);
        if (value === AGREEMENT_TYPES.GRANT) {
            // Grants use grant_numbers, not services components — clear them so a component
            // added under a prior CONTRACT/DIRECT_OBLIGATION/PARTNER selection doesn't ride
            // along in the grant's create payload. Services Components cannot be added while
            // already GRANT (step 3 shows the grant-numbers form instead), so this is the only
            // branch that ever needs to clear them. (issue #6230)
            dispatch({ type: "CLEAR_SERVICES_COMPONENTS" });
            suite.reset();
            setAgreementType(AGREEMENT_TYPES.GRANT);
            setContractType(null);
            setServiceReqType(null);
            changeSelectedProductServiceCode(null);
            setAgreementReason(null);
            setAgreementVendor(null);
            setAgreementNotes(null);
            changeSelectedProjectOfficer(null);
            changeSelectedAlternateProjectOfficer(null);
            dispatch({ type: "UPDATE_AGREEMENT", key: "team_members", value: [] });
            dispatch({ type: "SET_RESEARCH_METHODOLOGIES", payload: [] });
            dispatch({ type: "SET_SPECIAL_TOPICS", payload: [] });
            return;
        }

        if (value === AGREEMENT_TYPES.CONTRACT) {
            setAgreementType(AGREEMENT_TYPES.CONTRACT);
        } else if (value === AGREEMENT_TYPES.DIRECT_OBLIGATION) {
            setAgreementType(AGREEMENT_TYPES.DIRECT_OBLIGATION);
        } else {
            // PARTNER
            setAgreementType(null);
        }
        // Contracts/Direct Obligations/Partner use services components, not grant numbers —
        // clear them so a grant number added under a prior GRANT selection doesn't ride along
        // in the non-grant create payload. Grant Numbers cannot be added unless already GRANT,
        // so this is the only branch that ever needs to clear them. (issue #6230)
        dispatch({ type: "CLEAR_GRANT_NUMBERS" });
        clearGrantOnlyFields();
        // Only restore the default when it's actually missing (i.e. the prior selection was
        // GRANT, which nulled it). An explicit SEVERABLE choice must survive toggling among
        // CONTRACT/DIRECT_OBLIGATION/PARTNER — those never touch service_requirement_type
        // themselves, so unconditionally restoring here would silently discard it. (issue #6230)
        if (!serviceReqType) {
            restoreServiceReqTypeDefault();
        }
    };

    // Clear Grant-only fields (NOFO/ALN/Funding Period) when switching AWAY from GRANT.
    // Deliberately does NOT clear alternate_project_officer_id / Project Specialist: that column
    // is shared with Contracts (their Alternate PO/Alt-COR), so a value present when switching
    // types carries over exactly as PO/Alt-PO already does today — no data-loss reason to null it.
    const clearGrantOnlyFields = () => {
        setNofoNumber(null);
        setAlnNumbers([]);
        setFundingPeriodMonths(null);
    };

    // Re-apply the Non-Severable default when switching to a non-grant type. The GRANT branch
    // nulls service_requirement_type to shape the grant payload, but defaultState's default is
    // only ever applied as useReducer's initial argument, so nothing restores it on the way
    // back. Must not be left null: AaAgreementData rejects null (400) and formatServiceComponent
    // returns undefined for any other value. (issue #6230)
    const restoreServiceReqTypeDefault = () => {
        setServiceReqType(SERVICE_REQ_TYPES.NON_SEVERABLE);
    };

    return {
        cn,
        isWizardMode,
        isAgreementCreated,
        agreement,
        agreementNotes,
        agreementVendor,
        agreementType,
        agreementTitle,
        agreementNickName,
        agreementDescription,
        agreementReason,
        selectedTeamMembers,
        projects,
        selectedProject,
        contractType,
        serviceReqType,
        servicingAgency,
        requestingAgency,
        specialTopics,
        researchMethodologies,
        productServiceCodes,
        selectedProductServiceCode,
        selectedProcurementShop,
        selectedProjectOfficer,
        selectedAlternateProjectOfficer,
        nofoNumber,
        alnNumbers,
        fundingPeriodMonths,
        setNofoNumber,
        setAlnNumbers,
        addAlnNumber,
        removeAlnNumber,
        setFundingPeriodMonths,
        showModal,
        setShowModal,
        modalProps,
        selectedAgreementFilter,
        vendorDisabled,
        immutableFields,
        isAgreementAA,
        isGrant,
        isSuperUser,
        shouldDisableBtn,
        changeSelectedProject,
        changeSelectedProductServiceCode,
        changeSelectedProjectOfficer,
        changeSelectedAlternateProjectOfficer,
        setSelectedTeamMembers,
        removeTeamMember,
        setResearchMethodology,
        setSpecialTopics,
        handleContinue,
        handleDraft,
        handleCancel,
        handleOnChangeSelectedProcurementShop,
        runValidate,
        checkUniqueOnBlur,
        uniquenessErrors,
        isProcurementShopDisabled,
        disabledMessage,
        isProjectOfficerDisabled,
        projectOfficerLockedMessage,
        fundingMethod: FUNDING_METHOD,
        agreementFilterOptions: AGREEMENT_FILTER_OPTIONS,
        handleAgreementFilterChange,
        procurementShop,
        shouldRequestChange,
        requiresCorModification,
        alternateCorStatusMessage,
        setAgreementDescription,
        setAgreementNickName,
        setAgreementReason,
        setAgreementTitle,
        setContractType,
        setServiceReqType,
        setRequestingAgency,
        setServicingAgency,
        setAgreementVendor,
        setAgreementNotes,
        setAgreementType,
        res,
        showBlockerModal,
        setShowBlockerModal,
        isBlocked,
        blockerModalProps,
        saveAgreement,
        verifyUniquenessBeforeSubmit,
        isLoadingProductServiceCodes,
        isLoadingProjects
    };
};

export default useAgreementEditForm;
