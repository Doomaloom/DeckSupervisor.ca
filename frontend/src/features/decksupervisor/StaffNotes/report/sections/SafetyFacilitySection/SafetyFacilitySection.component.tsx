import SafetyConcerns from "./SafetyConcerns.component";

import SafetyDeckImprovements from "./SafetyDeckImprovements.component";

import SafetyDeckWorksWell from "./SafetyDeckWorksWell.component";

import SafetyMaintenanceIssues from "./SafetyMaintenanceIssues.component";
import type { ReportSectionProps } from "../../types";

function SafetyFacilitySection(props: ReportSectionProps) {
    return (
        <section className="rounded-2xl border border-secondary/20 bg-bg p-4">
            <h3 className="text-base font-semibold">
                3) Safety and Facility Observations
            </h3>

            <SafetyConcerns {...props} />

            <SafetyMaintenanceIssues {...props} />

            <div className="mt-4 grid gap-4 md:grid-cols-2 max-md:grid-cols-1">
                <SafetyDeckWorksWell {...props} />

                <SafetyDeckImprovements {...props} />
            </div>
        </section>
    );
}

export default SafetyFacilitySection;
