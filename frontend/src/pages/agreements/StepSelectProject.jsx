import React from "react";
import { useNavigate } from "react-router-dom";
import { useAddAgreementMutation, useDeleteAgreementMutation, useGetAllProjectsQuery } from "../../api/opsAPI";
import {
    useEditAgreement,
    useSetState,
    useUpdateAgreement
} from "../../components/Agreements/AgreementEditor/AgreementEditorContext.hooks";
import ProjectSelectWithSummaryCard from "../../components/Projects/ProjectSelectWithSummaryCard";
import ConfirmationModal from "../../components/UI/Modals/ConfirmationModal";
import SaveChangesAndExitModal from "../../components/UI/Modals/SaveChangesAndExitModal";
import StepIndicator from "../../components/UI/StepIndicator/StepIndicator";
import {
    CONTINUE_EDITING_BUTTON_TEXT,
    createNewAgreementDraft,
    EXIT_AGREEMENT_CREATION_BUTTON_TEXT,
    EXIT_CREATING_AGREEMENT_SAVE_MESSAGE,
    LEAVE_WITHOUT_SAVING_BUTTON_TEXT,
    SAVE_DRAFT_BEFORE_LEAVING_HEADING,
    SAVE_DRAFT_BUTTON_TEXT
} from "../../helpers/agreement.helpers";
import useAlert from "../../hooks/use-alert.hooks";
import useBlockerWithBypassRef from "../../hooks/useBlockerWithBypassRef.hooks";
import useHasStateChanged from "../../hooks/useHasStateChanged.hooks";
import { proceedIfBlocked } from "../../hooks/proceedIfBlocked";
import EditModeTitle from "./EditModeTitle";

/**
 * Renders a step in the Create Agreement wizard for selecting a research project.
 *
 * @component
 * @param {Object} props - The component props.
 * @param {Function} [props.goToNext] - A function to go to the next step in the wizard. - optional
 * @param {boolean} [props.isEditMode] - Whether the form is in edit mode. - optional
 * @param {boolean} [props.isReviewMode] - Whether the form is in review mode. - optional
 * @param {Array.<string>} [props.wizardSteps] - The steps of the wizard. - optional
 * @param {number} [props.selectedAgreementId] - The ID of the selected agreement. - optional
 * @param {number} [props.currentStep] - The current step of the wizard. - optional
 * @param {string} [props.cancelHeading] - The heading for the cancel modal. - optional
 * @param {string} [props.exitHeading] - The heading for the browser-Back exit modal (create mode only). - optional
 *
 * @returns {React.ReactElement} - The rendered component.
 */
export const StepSelectProject = ({
    goToNext,
    isEditMode,
    isReviewMode,
    wizardSteps,
    currentStep,
    selectedAgreementId,
    cancelHeading,
    exitHeading
}) => {
    const navigate = useNavigate();
    const { selected_project: selectedResearchProject, agreement } = useEditAgreement();
    // setters
    const setSelectedProject = useSetState("selected_project");
    const setAgreementProjectId = useUpdateAgreement("project_id");

    const [showModal, setShowModal] = React.useState(false);
    const [modalProps, setModalProps] = React.useState({});
    const [showSaveModal, setShowSaveModal] = React.useState(false);
    const [saveModalProps, setSaveModalProps] = React.useState({});
    const { setAlert } = useAlert();
    /** @type {{data?: import("../../types/ProjectTypes").Project[] | undefined, error?: Object, isLoading: boolean}} */
    const {
        data: projects,
        error: errorProjects,
        isLoading: isLoadingProjects
    } = useGetAllProjectsQuery(undefined, { refetchOnMountOrArgChange: true });
    const [deleteAgreement] = useDeleteAgreementMutation();
    const [addAgreement] = useAddAgreementMutation();

    // Browser-Back guard (OPS-1081): selecting a project here is local context state that
    // nothing else protects — unlike steps 2/3, which already have their own blockers via
    // useNavigationBlocker/useBlocker. Compare against the project id (not the whole object)
    // so edit mode's pre-populated selected_project doesn't read as "changed" on mount.
    // Wrapped in an object because useHasStateChanged spreads its argument into a plain
    // object snapshot — a bare null/undefined would spread to {} and immediately mismatch.
    const hasProjectChanged = useHasStateChanged({ id: selectedResearchProject?.id ?? null });
    const isCreateMode = !isEditMode && !isReviewMode;
    // In create mode, "changed since mount" alone misses a real case: going step 1 -> step 2 ->
    // step 1 via the in-page Back button unmounts and remounts this component, which resets
    // useHasStateChanged's baseline to whatever is already selected — so a project picked before
    // that round trip no longer reads as "changed" on return, and browser Back silently skips
    // the guard. selected_project itself lives in AgreementEditorContext, above this component,
    // so it survives the remount — block whenever one is selected at all, not just when it just
    // changed. Edit/review mode keeps the original "changed since mount" check, since a
    // pre-populated selection there must NOT block on its own.
    const shouldBlockForProject = isCreateMode ? Boolean(selectedResearchProject?.id) : hasProjectChanged;
    const { blocker, blockerRef, isBypassingRef } = useBlockerWithBypassRef(shouldBlockForProject);

    // Closes the Cancel confirmation (whichever trigger opened it — the Cancel button or
    // the browser-Back guard below) and discards any pending blocked back-navigation so the
    // user stays on the page instead of leaving a blocked transition dangling.
    // Memoized: ConfirmationModal's focus-trap effect depends (transitively, via
    // handleKeyDown) on this prop's identity, so a fresh function on every render would tear
    // down and rebuild that effect while the dialog is open, stealing focus. setShowModal
    // (a useState setter) and blockerRef (a ref object) are both already stable, so an empty
    // dependency array is safe.
    const handleCloseModal = React.useCallback((value) => {
        setShowModal(value);
        if (!value && blockerRef.current.state === "blocked") {
            blockerRef.current.reset();
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // Shared by the Cancel button's modal and the browser-Back exit modal below — only the
    // heading/button copy differs between the two triggers.
    const confirmCancelCreation = () => {
        setModalProps({});
        // Bypass the unsaved-changes blocker: this is an intentional, confirmed exit.
        // handleCloseModal already reset any blocked back-navigation; this also keeps
        // the redirect below (fired via Alert's redirectUrl effect) from being blocked
        // again, since react-router only re-registers the predicate inside an effect.
        isBypassingRef.current = true;
        if (selectedAgreementId && !isEditMode && !isReviewMode) {
            deleteAgreement(selectedAgreementId)
                .unwrap()
                .then((fulfilled) => {
                    console.log(`DELETE agreement success: ${JSON.stringify(fulfilled, null, 2)}`);
                    setAlert({
                        type: "success",
                        heading: "Create New Agreement Cancelled",
                        message: "Your agreement has been cancelled.",
                        redirectUrl: "/agreements"
                    });
                })
                .catch((rejected) => {
                    console.error(`DELETE agreement rejected: ${JSON.stringify(rejected, null, 2)}`);
                    setAlert({
                        type: "error",
                        heading: "Error",
                        message: "An error occurred while deleting the agreement.",
                        redirectUrl: "/error"
                    });
                });
        } else {
            setAlert({
                type: "success",
                heading: "Agreement Edits Cancelled",
                message: "Your agreement edits have been cancelled.",
                redirectUrl: "/agreements"
            });
        }
    };

    const handleCancel = () => {
        setShowModal(true);
        setModalProps({
            heading: cancelHeading,
            actionButtonText: "Cancel Agreement",
            secondaryButtonText: CONTINUE_EDITING_BUTTON_TEXT,
            handleConfirm: confirmCancelCreation
        });
    };

    // OPS-1081: browser Back is a different user intent than clicking Cancel — the user didn't
    // choose to leave the wizard, so "Are you sure you want to exit" reads better than
    // "...cancel". Create mode only; edit/review mode has no "creating a new agreement" concept
    // and keeps the Cancel wording for both triggers.
    const handleExit = () => {
        setShowModal(true);
        setModalProps({
            heading: exitHeading,
            actionButtonText: EXIT_AGREEMENT_CREATION_BUTTON_TEXT,
            secondaryButtonText: CONTINUE_EDITING_BUTTON_TEXT,
            handleConfirm: confirmCancelCreation
        });
    };

    // OPS-1081: reaching step 1 with a title already entered only happens by going step 2 ->
    // step 1 via the in-page Back button (step 1 itself never collects a title) and then
    // pressing browser Back. That's real in-progress work, so this shows the same "Save changes
    // before leaving?" modal as steps 2/3 instead of the Exit treatment. "Save" actually creates
    // the agreement (no id exists yet at this point — nothing earlier in the wizard persists it)
    // so the draft isn't lost, then resumes the original blocked navigation either way.
    const handleSaveBeforeLeaving = () => {
        setShowSaveModal(true);
        setSaveModalProps({
            heading: SAVE_DRAFT_BEFORE_LEAVING_HEADING,
            description: EXIT_CREATING_AGREEMENT_SAVE_MESSAGE,
            actionButtonText: SAVE_DRAFT_BUTTON_TEXT,
            secondaryButtonText: LEAVE_WITHOUT_SAVING_BUTTON_TEXT,
            tertiaryButtonText: CONTINUE_EDITING_BUTTON_TEXT,
            handleConfirm: async () => {
                setShowSaveModal(false);
                try {
                    // Defensive: agreement.id shouldn't exist yet at this point in the wizard —
                    // nothing earlier persists it — but if it somehow does, there's nothing new
                    // to create.
                    if (!agreement?.id) {
                        setAlert(await createNewAgreementDraft(agreement, addAgreement));
                    }
                    await proceedIfBlocked(blockerRef.current);
                } catch (error) {
                    console.error(`CREATE agreement rejected: ${JSON.stringify(error, null, 2)}`);
                    setAlert({
                        type: "error",
                        heading: "Error",
                        message: "An error occurred while saving the agreement."
                    });
                    blockerRef.current.reset();
                }
            },
            handleSecondary: async () => {
                setShowSaveModal(false);
                await proceedIfBlocked(blockerRef.current);
            },
            closeModal: () => {
                setShowSaveModal(false);
                blockerRef.current.reset();
            }
        });
    };

    // Browser Back with an unsaved project selection opens a confirmation modal rather than a
    // separate "leave without saving" modal — confirming cancels the agreement (same action as
    // the Cancel button) instead of resuming navigation to wherever Back was headed.
    //
    // showModal (opened directly by the page's own Cancel/Exit button, handleCancel/handleExit
    // above) and this effect's own response to the blocker are independent triggers — pressing
    // browser Back while a Cancel/Exit confirmation from an explicit click is still open would
    // otherwise layer a second modal (SaveChangesAndExitModal, or a second ConfirmationModal with
    // different content) on top of it, sharing the same hardcoded DOM ids and each registering
    // its own Tab-trap (OPS-1081, mirrors the identical fix in CreateBLIsAndSCs.jsx). Abandon the
    // stale one first, the same as the user choosing "Continue Editing" on it, so this effect's
    // own response takes over cleanly.
    React.useEffect(() => {
        if (blocker.state === "blocked") {
            setShowModal(false);
            if (isEditMode || isReviewMode) {
                handleCancel();
            } else if (agreement?.name) {
                handleSaveBeforeLeaving();
            } else {
                handleExit();
            }
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [blocker.state]);

    if (isLoadingProjects) {
        return <div>Loading...</div>;
    }
    if (errorProjects) {
        navigate("/error");
        return;
    }

    const handleContinue = () => {
        if (selectedResearchProject?.id) {
            goToNext({ project: selectedResearchProject.id });
        }
    };

    const handleAddProject = () => {
        navigate("/projects/create");
    };

    return (
        <>
            {showModal && (
                <ConfirmationModal
                    {...modalProps}
                    setShowModal={handleCloseModal}
                />
            )}
            {showSaveModal && (
                <SaveChangesAndExitModal
                    {...saveModalProps}
                    setShowModal={setShowSaveModal}
                />
            )}
            <EditModeTitle isEditMode={isEditMode || isReviewMode} />
            <StepIndicator
                steps={wizardSteps}
                currentStep={currentStep}
            />
            <h2 className="font-sans-lg">Select a Project</h2>
            <p>
                Select a project the agreement should be associated with. If you need to create a new project, click Add
                New Project.
            </p>
            <ProjectSelectWithSummaryCard
                researchProjects={projects}
                selectedResearchProject={selectedResearchProject}
                setSelectedProject={setSelectedProject}
                setAgreementProjectId={setAgreementProjectId}
            />
            <div className="grid-row flex-justify-end margin-top-8">
                <button
                    type="button"
                    className="usa-button usa-button--unstyled margin-right-2"
                    data-cy="cancel-button"
                    onClick={handleCancel}
                >
                    Cancel
                </button>
                <button
                    type="button"
                    id={"continue"}
                    className="usa-button"
                    onClick={handleContinue}
                    disabled={!selectedResearchProject?.id}
                >
                    Continue
                </button>
            </div>
            <div className="display-flex flex-align-center margin-top-6">
                <div className="border-bottom-1px border-base-light width-full" />
                <span className="text-base margin-left-2 margin-right-2">or</span>
                <div className="border-bottom-1px border-base-light width-full" />
            </div>
            <div className="grid-row flex-justify-center">
                <button
                    type="button"
                    className="usa-button usa-button--outline margin-top-6 margin-bottom-6"
                    onClick={handleAddProject}
                >
                    Add New Project
                </button>
            </div>
        </>
    );
};

export default StepSelectProject;
