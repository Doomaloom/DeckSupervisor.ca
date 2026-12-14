// Characterization tests: drive EVERY control of the Staff and Safety/Facility report sections
// in editable and read-only mode and pin the rendered markup and the draft after each step
// (committed snapshot), before the sections are split into sub-components.
import { act, fireEvent, render } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import type { SessionReportData } from "../../types";
import { serializeStrengthWeakness } from "../../utils/reportData";
import type { ReportSectionProps } from "../types";
import SafetyFacilitySection from "./SafetyFacilitySection/SafetyFacilitySection.component";
import StaffSection from "./StaffSection/StaffSection.component";

const draft = (): SessionReportData => ({
    staff: {
        performance: [
            { instructor: "Ana", text: "Strong" },
            { instructor: "Ben", text: "" },
        ],
        strengthWeakness: [
            {
                instructor: "Ana",
                text: serializeStrengthWeakness({ strengths: ["calm", "punctual"], weaknesses: ["paperwork"] }),
            },
            { instructor: "Ben", text: "" },
        ],
        successionPlans: [{ instructor: "Ana", text: "Supervisor path" }],
        instructorCovers: [{ instructor: "Ben", coveredBy: "Ana", details: "Sick day" }],
    },
    lessonStructure: { challengingTimes: [], newClassLayouts: [] },
    safetyFacility: {
        safetyConcerns: [
            { concernType: "guarding", description: "Gap at the shallow end" },
            { concernType: "equipment", description: "" },
        ],
        maintenanceIssues: [{ item: "Drain", description: "Slow" }],
        poolDeckWorksWell: [{ item: "Bench", description: "Good spot" }],
        poolDeckImprovements: [{ item: "Rack", description: "Needs hooks" }],
    },
    parentCustomerFeedback: [],
    projectsInitiatives: { adminWork: [], initiatives: [] },
});

type Mode = { canEdit: boolean };
const modes: [string, Mode][] = [["editable", { canEdit: true }], ["read-only", { canEdit: false }]];

function Harness(
    { which, canEdit, onDraft }: {
        which: "staff" | "safety";
        canEdit: boolean;
        onDraft: (value: SessionReportData) => void;
    },
) {
    const [value, setValue] = useState(draft);
    onDraft(value);
    const update: ReportSectionProps["updateReportDraft"] = (updater) => setValue((current) => updater(current));
    const common = {
        reportDraft: value,
        updateReportDraft: update,
        canEditSelectedReport: canEdit,
        isReportInputDisabled: !canEdit,
    };
    return which === "staff"
        ? <StaffSection {...common} reportInstructorOptions={["Ana", "Ben", "Cy"]} />
        : <SafetyFacilitySection {...common} />;
}

const controls = (root: HTMLElement) =>
    Array.from(root.querySelectorAll<HTMLElement>("button, textarea, input, select"));

function exercise(which: "staff" | "safety", canEdit: boolean) {
    let latest: SessionReportData = draft();
    const { container } = render(
        <Harness which={which} canEdit={canEdit} onDraft={(value) => (latest = value)} />,
    );
    const initial = container.innerHTML;
    const initialCount = controls(container).length;
    const trace: string[] = [];
    for (let i = 0; i < initialCount; i++) {
        const el = controls(container)[i];
        if (!el) {
            trace.push(`${i}: gone`);
            continue;
        }
        const label = `${i}: ${el.tagName.toLowerCase()}${(el as HTMLInputElement).type ? `[${(el as HTMLInputElement).type}]` : ""} disabled=${(el as HTMLInputElement).disabled}`;
        act(() => {
            if (el.tagName === "BUTTON") {
                fireEvent.click(el);
            } else if (el.tagName === "SELECT") {
                const options = Array.from((el as HTMLSelectElement).options);
                fireEvent.change(el, { target: { value: options[options.length - 1].value } });
            } else if ((el as HTMLInputElement).type === "checkbox") {
                fireEvent.click(el);
            } else {
                fireEvent.change(el, { target: { value: `v${i}` } });
            }
        });
        trace.push(`${label} -> ${JSON.stringify(latest)}`);
    }
    return { initial, trace, final: container.innerHTML, initialCount };
}

describe.each(["staff", "safety"] as const)("%s section", (which) => {
    it.each(modes)("renders and edits the same way (%s)", (_name, { canEdit }) => {
        const result = exercise(which, canEdit);
        expect(result.initialCount).toBeGreaterThan(0);
        expect(result.initial).toMatchSnapshot("initial markup");
        expect(result.trace).toMatchSnapshot("draft after each control");
        expect(result.final).toMatchSnapshot("final markup");
    });
});
