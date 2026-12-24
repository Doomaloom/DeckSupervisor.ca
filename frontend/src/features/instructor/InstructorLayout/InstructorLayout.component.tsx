import { Card, PageShell } from "../../../general-components";
import { InstructorWorkspace } from "./InstructorWorkspace/InstructorWorkspace.component";

import { type ReactNode } from "react";

import { Link, useLocation } from "react-router-dom";
import { signInReturnState } from "../../../shared/pages/SignIn/signInReturnState";

import { InstructorSessionProvider } from "../session/InstructorSessionContext";

import { useInstructorLayoutLogic } from "./InstructorLayout.logic";
export default function InstructorLayout(props: { children: ReactNode }) {
    const location = useLocation();
    const viewModel = useInstructorLayoutLogic(props);
    if (viewModel.view === "loading") {
        return (
            <PageShell className="p-6">
                <Card role="status">Loading account…</Card>
            </PageShell>
        );
    }
    if (viewModel.view === "signedOut") {
        return (
            <main className="p-6">
                <PageShell maxWidth="xl">
                    <Card>
                        <h1 className="mb-4 text-xl font-semibold">
                            Sign in to Instructor View
                        </h1>
                        <Link to="/sign-in" state={signInReturnState(location)}>Sign in</Link>
                    </Card>
                </PageShell>
            </main>
        );
    }
    if (viewModel.view === "unavailable") {
        return (
            <main className="p-6">
                <PageShell maxWidth="xl">
                    <Card>
                        <h1 className="mb-4 text-xl font-semibold">
                            Instructor access unavailable
                        </h1>
                        <Link to="/account">Account</Link>
                    </Card>
                </PageShell>
            </main>
        );
    }
    const { children } = viewModel;
    return (
        <InstructorSessionProvider>
            <InstructorWorkspace>{children}</InstructorWorkspace>
        </InstructorSessionProvider>
    );
}

