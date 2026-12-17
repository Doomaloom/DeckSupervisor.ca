import {
    createBrowserRouter,
    matchPath,
    RouterProvider,
    useLocation,
} from "react-router-dom";
import InstructorLayout from "../features/instructor/InstructorLayout/InstructorLayout.component";
import Layout from "./layout/Layout";
import { CsvImportFlowProvider } from "./csv-import/CsvImportFlowContext";
import AppRoutes from "./routes";
import "../styles/index.css";

function Workspace() {
    const location = useLocation();
    if (["/forgot-password", "/reset-password"].includes(location.pathname)) {
        return (
            <div className="min-h-screen bg-bg p-4 md:p-8">
                <AppRoutes />
            </div>
        );
    }
    if (matchPath("/instructor/*", location.pathname)) {
        return (
            <CsvImportFlowProvider>
                <InstructorLayout>
                    <AppRoutes />
                </InstructorLayout>
            </CsvImportFlowProvider>
        );
    }
    return (
        <CsvImportFlowProvider>
            <Layout>
                <AppRoutes />
            </Layout>
        </CsvImportFlowProvider>
    );
}

const router = createBrowserRouter([{ path: "*", element: <Workspace /> }]);
function App() {
    return <RouterProvider router={router} />;
}
export default App;
