import React from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { AuthProvider } from "./AuthContext";
import { DayProvider } from "./DayContext";
import { StoreProvider } from "./StoreProvider";
import { createAppStore } from "./store";
import { registerStaleDeploymentRecovery } from "../lib/browser/recoverStaleDeployment";

registerStaleDeploymentRecovery();

// One store for the whole app.
const store = createAppStore();

const container = document.getElementById("root");

if (!container) {
    throw new Error("Root container not found");
}

const root = createRoot(container);
root.render(
    <React.StrictMode>
        <StoreProvider store={store}>
            <AuthProvider>
                <DayProvider>
                    <App />
                </DayProvider>
            </AuthProvider>
        </StoreProvider>
    </React.StrictMode>,
);
