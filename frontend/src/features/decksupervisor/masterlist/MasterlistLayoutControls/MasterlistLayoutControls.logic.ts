import type { AccountCapabilities } from "../../../../lib/serverApi";
import type { WorkflowCapabilities } from "../../../../state/api/accounts/accountCapabilities";
import type { MasterlistAlphabeticalNameBasis, MasterlistLayout, } from "../../../../types/app";
import {
    canIncludeMasterlistContactColumns,
    canPrintMasterlist,
    getMasterlistPrintScope,
} from "../permissions";

export type MasterlistLayoutControlsProps = {
    layout: MasterlistLayout;
    alphabeticalNameBasis: MasterlistAlphabeticalNameBasis;
    onChangeLayout: (layout: MasterlistLayout) => void;
    onChangeAlphabeticalNameBasis: (
        basis: MasterlistAlphabeticalNameBasis,
    ) => void;
    compact?: boolean;
    capabilities?: AccountCapabilities;
    workflowCapabilities?: WorkflowCapabilities;
    sessionAccessMode?: string | null;
    sheetKind?: "masterlist" | "class_sheets";
    includeContactColumns?: boolean;
};
export function useMasterlistLayoutControlsLogic({
    layout,
    alphabeticalNameBasis,
    onChangeLayout,
    onChangeAlphabeticalNameBasis,
    compact = false,
    capabilities,
    workflowCapabilities,
    sessionAccessMode,
    sheetKind,
    includeContactColumns,
}: MasterlistLayoutControlsProps) {
    const spacing = compact ? "px-3 py-2 text-xs" : "px-4 py-3 text-sm";
    const labelClass =
        `flex flex-col gap-2 rounded-2xl border border-secondary/20 bg-bg font-semibold text-secondary ${spacing}`;
    const selectClass =
        "rounded-2xl border-2 border-secondary bg-accent px-3 py-2 text-primary";

    const permissionInput = {
        capabilities,
        workflowCapabilities,
        sessionAccessMode,
        sheetKind,
        includeContactColumns,
    };
    const printScope = getMasterlistPrintScope(permissionInput);
    const canPrint = canPrintMasterlist(permissionInput);
    const canIncludeContacts = canIncludeMasterlistContactColumns(permissionInput);

    return {
        view: "ready" as const,
        labelClass,
        selectClass,
        layout,
        onChangeLayout,
        alphabeticalNameBasis,
        onChangeAlphabeticalNameBasis,
        printScope,
        canPrint,
        canIncludeContacts,
    };

}
