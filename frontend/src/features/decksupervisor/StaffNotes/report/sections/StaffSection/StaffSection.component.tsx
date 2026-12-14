import { StaffSectionProps, useStaffSectionLogic } from "./StaffSection.logic";

import StaffInstructorCovers from "./StaffInstructorCovers.component";

import StaffPerformance from "./StaffPerformance.component";

import StaffStrengthsWeaknesses from "./StaffStrengthsWeaknesses.component";

import StaffSuccessionPlans from "./StaffSuccessionPlans.component";
function StaffSection(props: StaffSectionProps) {
    const viewModel = useStaffSectionLogic(props);
    return (
        <section className="rounded-2xl border border-secondary/20 bg-bg p-4">
            <h3 className="text-base font-semibold">1) Staff</h3>
            <div className="mt-3 flex flex-col gap-4">
                <StaffPerformance viewModel={viewModel} />

                <StaffStrengthsWeaknesses viewModel={viewModel} />
            </div>

            <StaffSuccessionPlans viewModel={viewModel} />

            <StaffInstructorCovers viewModel={viewModel} />
        </section>
    );
}

export default StaffSection;
