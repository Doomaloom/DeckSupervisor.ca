import type { AccountCapabilities } from "../../../lib/serverApi";
import {
    managesSwimming,
    SWIMMING,
    type WorkflowCapabilities,
} from "../../../state/api/accounts/accountCapabilities";

export type MasterlistPrintScope = "full" | "class_sheets_no_contact" | "none";

export type MasterlistPrintPermissionInput = {
    capabilities?: AccountCapabilities;
    workflowCapabilities?: WorkflowCapabilities;
    sessionAccessMode?: string | null;
    sheetKind?: "masterlist" | "class_sheets";
    includeContactColumns?: boolean;
};

/**
 * Resolves the caller's masterlist print scope:
 * - Supervisors and swimming programmers get `"full"` (masterlists + class sheets + contact columns).
 * - Plain instructors get `"class_sheets_no_contact"` (class sheets only, no contact/phone columns).
 * - Unconfirmed or unprivileged accounts get `"none"`.
 */
export function getMasterlistPrintScope(
    input: MasterlistPrintPermissionInput,
): MasterlistPrintScope {
    const { capabilities, workflowCapabilities, sessionAccessMode } = input;
    const accessMode = (sessionAccessMode ?? "").trim().toLowerCase();

    if (capabilities === undefined) {
        if (workflowCapabilities === undefined && !accessMode) {
            return "full";
        }
        if (
            workflowCapabilities?.supervisor ||
            accessMode === "responsible" ||
            accessMode === "oversight"
        ) {
            return "full";
        }
        if (
            workflowCapabilities?.instructor ||
            accessMode === "linked" ||
            accessMode === "covering"
        ) {
            return "class_sheets_no_contact";
        }
        return "none";
    }

    if (capabilities.emailConfirmed !== true) {
        return "none";
    }

    const isProgrammer = managesSwimming(capabilities);
    const isSupervisor =
        Boolean(workflowCapabilities?.supervisor) ||
        (Array.isArray(capabilities.designations) &&
            capabilities.designations.some((d) => d?.programId === SWIMMING)) ||
        accessMode === "responsible" ||
        accessMode === "oversight";

    if (isProgrammer || isSupervisor) {
        return "full";
    }

    const isInstructor =
        Boolean(workflowCapabilities?.instructor) ||
        (Array.isArray(capabilities.roles) &&
            capabilities.roles.some(
                (r) => r?.role === "instructor" && r.programId === null,
            )) ||
        accessMode === "linked" ||
        accessMode === "covering";

    if (isInstructor) {
        return "class_sheets_no_contact";
    }

    return "none";
}

/**
 * Enforces masterlist print permissions:
 * - Supervisors and swimming programmers may print full masterlists or class sheets.
 * - Instructors may print class sheets only when contact/phone columns are excluded.
 */
export function canPrintMasterlist(
    input: MasterlistPrintPermissionInput,
): boolean {
    const scope = getMasterlistPrintScope(input);
    if (scope === "none") {
        return false;
    }
    if (scope === "full") {
        return true;
    }
    const sheetKind = input.sheetKind ?? "masterlist";
    const includeContactColumns = input.includeContactColumns ?? true;
    return sheetKind === "class_sheets" && !includeContactColumns;
}

export function canIncludeMasterlistContactColumns(
    input: MasterlistPrintPermissionInput,
): boolean {
    return getMasterlistPrintScope(input) === "full";
}

export function redactMasterlistContactFields<
    T extends { phone?: string | null; email?: string | null },
>(rows: readonly T[], input: MasterlistPrintPermissionInput): T[] {
    if (canIncludeMasterlistContactColumns(input)) {
        return [...rows];
    }
    return rows.map((row) => ({
        ...row,
        phone: "",
        ...(row.email !== undefined ? { email: "" } : {}),
    }));
}
