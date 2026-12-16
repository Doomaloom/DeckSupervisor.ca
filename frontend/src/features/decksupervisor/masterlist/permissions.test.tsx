import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { AccountCapabilities } from "../../../lib/serverApi";
import { SWIMMING } from "../../../state/api/accounts/accountCapabilities";
import MasterlistLayoutControls from "./MasterlistLayoutControls/MasterlistLayoutControls.component";
import {
    canIncludeMasterlistContactColumns,
    canPrintMasterlist,
    getMasterlistPrintScope,
    redactMasterlistContactFields,
} from "./permissions";

const programmerCaps: AccountCapabilities = {
    accountId: "prog-1",
    emailConfirmed: true,
    roles: [
        {
            role: "programmer",
            programId: SWIMMING,
            scopes: [{ centreId: "centre-1" }],
        },
    ],
    designations: [],
    staffLinked: true,
};

const supervisorCaps: AccountCapabilities = {
    accountId: "sup-1",
    emailConfirmed: true,
    roles: [],
    designations: [{ programId: SWIMMING }],
    staffLinked: true,
};

const instructorCaps: AccountCapabilities = {
    accountId: "inst-1",
    emailConfirmed: true,
    roles: [{ role: "instructor", programId: null, scopes: [] }],
    designations: [],
    staffLinked: true,
};

const unconfirmedSupervisorCaps: AccountCapabilities = {
    ...supervisorCaps,
    emailConfirmed: false,
};

describe("masterlist print permissions", () => {
    it("allows full masterlist & contact printing for supervisors and swimming programmers only", () => {
        expect(getMasterlistPrintScope({ capabilities: programmerCaps })).toBe("full");
        expect(getMasterlistPrintScope({ capabilities: supervisorCaps })).toBe("full");
        expect(canPrintMasterlist({ capabilities: programmerCaps })).toBe(true);
        expect(canPrintMasterlist({ capabilities: supervisorCaps })).toBe(true);
        expect(
            canPrintMasterlist({
                capabilities: supervisorCaps,
                sheetKind: "masterlist",
                includeContactColumns: true,
            }),
        ).toBe(true);
        expect(canIncludeMasterlistContactColumns({ capabilities: programmerCaps })).toBe(true);
    });

    it("restricts plain instructors to class sheets without contact/phone columns", () => {
        expect(getMasterlistPrintScope({ capabilities: instructorCaps })).toBe(
            "class_sheets_no_contact",
        );
        expect(canPrintMasterlist({ capabilities: instructorCaps })).toBe(false);
        expect(
            canPrintMasterlist({
                capabilities: instructorCaps,
                sheetKind: "masterlist",
                includeContactColumns: false,
            }),
        ).toBe(false);
        expect(
            canPrintMasterlist({
                capabilities: instructorCaps,
                sheetKind: "class_sheets",
                includeContactColumns: true,
            }),
        ).toBe(false);
        expect(
            canPrintMasterlist({
                capabilities: instructorCaps,
                sheetKind: "class_sheets",
                includeContactColumns: false,
            }),
        ).toBe(true);
        expect(canIncludeMasterlistContactColumns({ capabilities: instructorCaps })).toBe(false);
    });

    it("denies unconfirmed or unprivileged accounts", () => {
        expect(
            canPrintMasterlist({
                capabilities: unconfirmedSupervisorCaps,
                sheetKind: "class_sheets",
                includeContactColumns: false,
            }),
        ).toBe(false);
        expect(
            canPrintMasterlist({
                capabilities: {
                    accountId: "plain-1",
                    emailConfirmed: true,
                    roles: [],
                    designations: [],
                    staffLinked: false,
                },
            }),
        ).toBe(false);
    });

    it("redacts phone and email fields for instructors while keeping them for supervisors", () => {
        const rows = [
            { name: "Swimmer One", phone: "905-555-1234", email: "one@example.test" },
        ];
        expect(redactMasterlistContactFields(rows, { capabilities: instructorCaps })).toEqual([
            { name: "Swimmer One", phone: "", email: "" },
        ]);
        expect(redactMasterlistContactFields(rows, { capabilities: supervisorCaps })).toEqual(rows);
    });

    it("disables MasterlistLayoutControls and shows notice when instructor lacks full masterlist print permission", () => {
        render(
            <MasterlistLayoutControls
                layout="class-time"
                alphabeticalNameBasis="last-name"
                onChangeLayout={vi.fn()}
                onChangeAlphabeticalNameBasis={vi.fn()}
                capabilities={instructorCaps}
            />,
        );
        expect(
            screen.getByText(/Masterlist printing is restricted to supervisors and programmers/i),
        ).toBeInTheDocument();
        expect(screen.getByLabelText("Masterlist layout")).toBeDisabled();
    });
});
