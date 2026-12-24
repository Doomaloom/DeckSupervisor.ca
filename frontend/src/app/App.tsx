import {
    createBrowserRouter,
    useMatch,
    Navigate,
    RouterProvider,
    useLocation,
} from "react-router-dom";
import InstructorLayout from "../features/instructor/InstructorLayout/InstructorLayout.component";
import { SessionBoundary } from "./SessionBoundary";
import Layout from "./layout/Layout";
import { CsvImportFlowProvider } from "./csv-import/CsvImportFlowContext";
import AppRoutes from "./routes";
import { useEffect } from "react";
import { preloadSelectedPage } from "./pages/deferred";
import "../styles/index.css";

function Workspace() {
    const location = useLocation();
    useEffect(() => preloadSelectedPage(location.pathname), [location.pathname]);
    const instructorRoot = useMatch("/instructor");
    const instructorPage = useMatch("/instructor/*");
    if (instructorRoot) {
        // Older instructor links point to a specific session at the workspace root.
        const session = new URLSearchParams(location.search).get("session");
        return <Navigate to={session ? "/instructor/my-classes" + location.search : "/"} replace />;
    }
    if (["/forgot-password", "/reset-password"].includes(location.pathname)) {
        return (
            <div className="min-h-screen bg-bg p-4 md:p-8">
                <AppRoutes />
            </div>
        );
    }
    if (instructorPage) {
        return (
            <CsvImportFlowProvider>
                <InstructorLayout>
                    <SessionBoundary><AppRoutes /></SessionBoundary>
                </InstructorLayout>
            </CsvImportFlowProvider>
        );
    }
    return (
        <CsvImportFlowProvider>
            <Layout>
                <SessionBoundary><AppRoutes /></SessionBoundary>
            </Layout>
        </CsvImportFlowProvider>
    );
}

const router = createBrowserRouter([{ path: "*", element: <Workspace /> }]);
function App() {
    useEffect(() => {
        const expired = () => {
            if (!["/forgot-password", "/reset-password"].includes(router.state.location.pathname)) {
                void router.navigate("/sign-in", { replace: true });
            }
        };
        window.addEventListener("auth-session-expired", expired);
        return () => window.removeEventListener("auth-session-expired", expired);
    }, []);
    return <RouterProvider router={router} />;
}
export default App;
