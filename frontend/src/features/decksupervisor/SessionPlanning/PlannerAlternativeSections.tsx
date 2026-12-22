import type { PlannerClass } from "../../../types/planner";
import type { PlannerAlternativeGroups } from "./planner";
import { userenderAlternativeSectionLogic } from "./PlannerDetailsPanel/PlannerDetailsPanel.logic";

type Props = {
    alternatives: PlannerAlternativeGroups;
    renderOption: (option: PlannerClass, full: boolean) => JSX.Element;
};

export default function PlannerAlternativeSections({ alternatives, renderOption }: Props) {
    return (
        <>
            <AlternativeSection
                title="Available Alternatives"
                options={alternatives.availableAlternatives}
                renderOption={(option) => renderOption(option, false)}
            />
            <AlternativeSection
                title="Full Alternatives"
                options={alternatives.fullAlternatives}
                renderOption={(option) => renderOption(option, true)}
            />
        </>
    );
}

type SectionProps = {
    title: string;
    options: PlannerClass[];
    renderOption: (option: PlannerClass) => JSX.Element;
};

function AlternativeSection({ title, options, renderOption }: SectionProps) {
    const section = userenderAlternativeSectionLogic(title, options, renderOption);
    if (section.view === "hidden") return null;
    return (
        <div className="flex flex-col gap-2">
            <p className="text-xs font-semibold uppercase tracking-[0.12em] text-secondary/60">
                {section.title}
            </p>
            {section.options.map(section.renderOption)}
        </div>
    );
}
