import { useSelector } from "react-redux";
import useAlert from "../../../hooks/use-alert.hooks";
import Alert from "../../UI/Alert";
import ToastAnnouncer from "../../UI/Alert/ToastAnnouncer";
import SlimAlert from "../../UI/Alert/SlimAlert";
import Footer from "../../UI/Footer";
import Header from "../../UI/Header";
import Breadcrumb from "../../UI/Header/Breadcrumb";

/**
 * DefaultLayout component
 * @component
 * @param {Object} props - Properties passed to component
 * @param {string} [props.breadCrumbName] - The name of the current page to be displayed in the breadcrumb; omit it for no breadcrumb, or pass "" for a breadcrumb whose leaf is still loading
 * @param {{ label: string, to: string }} [props.breadCrumbParent] - The resource the current page belongs to, shown before it in the breadcrumb
 * @param {React.ReactNode} props.children - The child nodes to be rendered within the layout
 * @returns {React.ReactElement} - The rendered component
 */
const DefaultLayout = ({ children, breadCrumbName, breadCrumbParent }) => {
    const { isAlertActive } = useAlert();
    const isToastMessage = useSelector((state) => state.alert.isToastMessage);
    const alertId = useSelector((state) => state.alert.id);

    return (
        <div className="bg-ops-shell">
            <a
                className="usa-skipnav"
                href="#main-content"
            >
                Skip to main content
            </a>
            <div className="usa-overlay"></div>
            {!import.meta.env.PROD && (
                <SlimAlert
                    type="warning"
                    message="This is a non-production OPS environment for testing purposes only"
                />
            )}
            <Header />
            <main
                id="main-content"
                tabIndex={-1}
                className="grid-container bg-white padding-bottom-6"
            >
                {breadCrumbName != null ? (
                    <Breadcrumb
                        currentName={breadCrumbName}
                        parentCrumb={breadCrumbParent}
                    />
                ) : null}
                <ToastAnnouncer />
                {/* Keyed on the alert's id, so a repeat gets a fresh timer and a new live region that is read out again */}
                {isAlertActive && !isToastMessage && <Alert key={alertId} />}
                {children}
                {/* A toast shows at the bottom of the window, so it comes after the page in tab order too */}
                {isAlertActive && isToastMessage && <Alert />}
            </main>
            <Footer />
        </div>
    );
};

export default DefaultLayout;
