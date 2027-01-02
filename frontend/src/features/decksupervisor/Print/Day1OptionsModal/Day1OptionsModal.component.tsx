import { courseHeaderStyleOptions, formatOptionItems, masterlistFontSizeMax, masterlistFontSizeMin, timeHeaderStyleOptions, } from "../../masterlist/constants";

import PrintModalShell from "../PrintModalShell/PrintModalShell.component";

import SchematicScaleControl from "../SchematicScaleControl/SchematicScaleControl.component";

import MasterlistLayoutControls from "../../masterlist/MasterlistLayoutControls/MasterlistLayoutControls.component";
import { Day1OptionsModalProps, useDay1OptionsModalLogic } from "./Day1OptionsModal.logic";
function Day1OptionsModal(props: Day1OptionsModalProps) {
    const viewModel = useDay1OptionsModalLogic(props);
    if (viewModel.view === "hidden") {
        return null;
    }
    const {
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
    } = viewModel;
    return (
        <PrintModalShell
            title="Day 1 Print Options"
            description={props.omitMasterlist
                ? "No swimmers are enrolled for this day. The pack includes the schematic and blank instructor sheets."
                : "Choose the cover and masterlist settings for the Day 1 print set."}
            notice={notice}
            onClose={onClose}
        >
            <div className="mt-6 flex flex-col gap-4">
                <label className="flex items-center gap-3 rounded border border-secondary/20 bg-bg px-4 py-3 text-sm font-semibold text-secondary">
                    <input
                        type="checkbox"
                        checked={options.schematicCoverPage}
                        onChange={() => onToggle("schematicCoverPage")}
                    />
                    Schematic Cover Page
                </label>

                {options.schematicCoverPage
                    ? (
                        <>
                            <label className="flex items-center gap-3 rounded border border-secondary/20 bg-bg px-4 py-3 text-sm font-semibold text-secondary">
                                <input
                                    type="checkbox"
                                    checked={options.highlightInstructorName}
                                    onChange={() =>
                                        onToggle("highlightInstructorName")}
                                />
                                Highlight Instructor Name
                            </label>
                            <SchematicScaleControl
                                value={schematicScalePercent}
                                min={scaleMin}
                                max={scaleMax}
                                step={scaleStep}
                                onChange={onChangeSchematicScale}
                                onReset={onResetSchematicScale}
                                compact
                            />
                        </>
                    )
                    : null}

                {!props.omitMasterlist && <label className="flex items-center gap-3 rounded border border-secondary/20 bg-bg px-4 py-3 text-sm font-semibold text-secondary">
                    <input
                        type="checkbox"
                        checked={options.customMasterlistFormat}
                        onChange={() => onToggle("customMasterlistFormat")}
                    />
                    Custom Masterlist Format
                </label>}
            </div>

            {!props.omitMasterlist && options.customMasterlistFormat
                ? (
                    <div className="mt-6 grid gap-4 ">
                        <fieldset className="flex flex-col gap-2 rounded border border-secondary/25 p-3">
                            <legend className="px-2 text-xs font-semibold">
                                Format Options
                            </legend>
                            <MasterlistLayoutControls
                                layout={formatOptions.layout}
                                alphabeticalNameBasis={formatOptions
                                    .alphabetical_name_basis}
                                onChangeLayout={onChangeLayout}
                                onChangeAlphabeticalNameBasis={onChangeAlphabeticalNameBasis}
                                capabilities={capabilities}
                                workflowCapabilities={workflowCapabilities}
                                sessionAccessMode={sessionAccessMode}
                                sheetKind="masterlist"
                                compact
                            />
                            {formatOptionItems
                                .filter((option) =>
                                    formatOptions.layout === "class-time" ||
                                    option.key === "borders"
                                )
                                .map((option) => (
                                    <label
                                        key={option.key}
                                        className="flex items-center gap-3 rounded border border-secondary/20 bg-bg px-3 py-2 text-xs font-semibold text-secondary"
                                    >
                                        <input
                                            type="checkbox"
                                            checked={formatOptions[option.key]}
                                            onChange={() =>
                                                onToggleFormat(option.key)}
                                        />
                                        {option.label}
                                    </label>
                                ))}
                            <label className="flex flex-col gap-2 rounded border border-secondary/20 bg-bg px-3 py-2 text-xs font-semibold text-secondary">
                                Font Size
                                <input
                                    type="number"
                                    min={masterlistFontSizeMin}
                                    max={masterlistFontSizeMax}
                                    step={1}
                                    className="rounded border border-secondary/25 bg-accent px-3 py-2 text-primary"
                                    value={formatOptions.font_size}
                                    onChange={(event) =>
                                        onChangeFontSize(event.target.value)}
                                />
                            </label>
                        </fieldset>

                        {formatOptions.layout === "class-time"
                            ? (
                                <div className="flex flex-col gap-3">
                                    <fieldset className="flex flex-col gap-2 rounded border border-secondary/25 p-3">
                                        <legend className="px-2 text-xs font-semibold">
                                            Time Header Style
                                        </legend>
                                        {timeHeaderStyleOptions.map((
                                            option,
                                        ) => (
                                            <label
                                                key={option.key}
                                                className="flex items-center gap-3 rounded border border-secondary/20 bg-bg px-3 py-2 text-xs font-semibold text-secondary"
                                            >
                                                <input
                                                    type="checkbox"
                                                    checked={formatOptions[
                                                        option.key
                                                    ]}
                                                    onChange={() =>
                                                        onToggleFormat(
                                                            option.key,
                                                        )}
                                                />
                                                {option.label}
                                            </label>
                                        ))}
                                    </fieldset>

                                    <fieldset className="flex flex-col gap-2 rounded border border-secondary/25 p-3">
                                        <legend className="px-2 text-xs font-semibold">
                                            Course Header Style
                                        </legend>
                                        {courseHeaderStyleOptions.map((
                                            option,
                                        ) => (
                                            <label
                                                key={option.key}
                                                className="flex items-center gap-3 rounded border border-secondary/20 bg-bg px-3 py-2 text-xs font-semibold text-secondary"
                                            >
                                                <input
                                                    type="checkbox"
                                                    checked={formatOptions[
                                                        option.key
                                                    ]}
                                                    onChange={() =>
                                                        onToggleFormat(
                                                            option.key,
                                                        )}
                                                />
                                                {option.label}
                                            </label>
                                        ))}
                                    </fieldset>
                                </div>
                            )
                            : null}
                    </div>
                )
                : null}

            <div className="mt-8 flex flex-wrap items-center justify-end gap-3 max-sm:[&_button]:w-full">
                <button
                    type="button"
                    className="rounded border border-secondary/40 px-4 py-2 text-sm font-semibold text-secondary transition hover:-translate-y-0.5 hover:bg-bg"
                    onClick={onClose}
                >
                    Close
                </button>
                <button
                    type="button"
                    className="rounded bg-primary px-5 py-2 text-sm font-semibold text-accent transition hover:-translate-y-0.5 hover:bg-accent hover:text-secondary"
                    onClick={onPrint}
                >
                    Print
                </button>
            </div>
        </PrintModalShell>
    );
}

export default Day1OptionsModal;

