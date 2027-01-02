import React from "react";

import type { AccountCapabilities } from "../../../../lib/serverApi";
import type { WorkflowCapabilities } from "../../../../state/api/accounts/accountCapabilities";
import type { BooleanFormatOptionKey, FormatOptions, MasterlistAlphabeticalNameBasis, MasterlistLayout, } from "../../../../types/app";

type Day1Options = {
    schematicCoverPage: boolean;
    highlightInstructorName: boolean;
    customMasterlistFormat: boolean;
};

export type Day1OptionsModalProps = {
    open: boolean;
    omitMasterlist?: boolean;
    options: Day1Options;
    formatOptions: FormatOptions;
    capabilities?: AccountCapabilities;
    workflowCapabilities?: WorkflowCapabilities;
    sessionAccessMode?: string | null;
    schematicScalePercent: number;
    scaleMin: number;
    scaleMax: number;
    scaleStep: number;
    notice?: React.ReactNode;
    onClose: () => void;
    onToggle: (key: keyof Day1Options) => void;
    onToggleFormat: (key: BooleanFormatOptionKey) => void;
    onChangeLayout: (layout: MasterlistLayout) => void;
    onChangeAlphabeticalNameBasis: (
        basis: MasterlistAlphabeticalNameBasis,
    ) => void;
    onChangeFontSize: (value: string) => void;
    onChangeSchematicScale: (value: number) => void;
    onResetSchematicScale: () => void;
    onPrint: () => void;
};
export function useDay1OptionsModalLogic({
    open,
    options,
    formatOptions,
    capabilities,
    workflowCapabilities,
    sessionAccessMode,
    schematicScalePercent,
    scaleMin,
    scaleMax,
    scaleStep,
    notice,
    onClose,
    onToggle,
    onToggleFormat,
    onChangeLayout,
    onChangeAlphabeticalNameBasis,
    onChangeFontSize,
    onChangeSchematicScale,
    onResetSchematicScale,
    onPrint,
}: Day1OptionsModalProps) {
    if (!open) {
        return { view: "hidden" as const };
    }

    return {
        view: "ready" as const,
        notice,
        onClose,
        options,
        onToggle,
        schematicScalePercent,
        scaleMin,
        scaleMax,
        scaleStep,
        onChangeSchematicScale,
        onResetSchematicScale,
        formatOptions,
        capabilities,
        workflowCapabilities,
        sessionAccessMode,
        onChangeLayout,
        onChangeAlphabeticalNameBasis,
        onToggleFormat,
        onChangeFontSize,
        onPrint,
    };

}
