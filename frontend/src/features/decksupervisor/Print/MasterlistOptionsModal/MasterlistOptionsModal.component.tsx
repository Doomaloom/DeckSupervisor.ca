import { OptionsGroup } from "./OptionsGroup/OptionsGroup.component";

import { courseHeaderStyleOptions, formatOptionItems, masterlistFontSizeMax, masterlistFontSizeMin, timeHeaderStyleOptions, } from "../../masterlist/constants";

import PrintModalShell from "../PrintModalShell/PrintModalShell.component";

import SchematicScaleControl from "../SchematicScaleControl/SchematicScaleControl.component";

import MasterlistLayoutControls from "../../masterlist/MasterlistLayoutControls/MasterlistLayoutControls.component";
import { MasterlistOptionsModalProps, useMasterlistOptionsModalLogic } from "./MasterlistOptionsModal.logic";

function MasterlistOptionsModal(props: MasterlistOptionsModalProps) {
    const viewModel = useMasterlistOptionsModalLogic(props);
    if (viewModel.view === "hidden") {
        return null;
    }
    const {
        notice,
        onClose,
        openGroups,
        onToggle,
        toggleOptionsGroup,
        extras,
        coverOrientation,
        onSelectCoverOrientation,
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
            title="Masterlist Options"
            description="Choose formatting options and add a schematic coverpage to the masterlist."
            notice={notice}
            onClose={onClose}
        >
            <div className="mt-4 grid gap-4">
                <div
                    className="flex min-h-0 flex-col gap-3 overflow-y-auto pr-2 max-lg:overflow-visible max-lg:pr-0"
                    data-component="masterlist-option-groups"
                >
                    <OptionsGroup
                        title="Schematic Coverpage"
                        open={openGroups.cover}
                        onToggle={() => toggleOptionsGroup("cover")}
                    >
                        <label className="flex items-center gap-3 rounded border border-secondary/20 bg-bg px-3 py-2 text-xs font-semibold text-secondary">
                            <input
                                type="checkbox"
                                checked={extras.schematicCoverPage}
                                onChange={() => onToggle("schematicCoverPage")}
                            />
                            Include Schematic Coverpage
                        </label>
                        {extras.schematicCoverPage
                            ? (
                                <>
                                    <label className="flex flex-col gap-2 rounded border border-secondary/20 bg-bg px-3 py-2 text-xs font-semibold text-secondary">
                                        Cover Orientation
                                        <select
                                            className="rounded border border-secondary/25 bg-accent px-3 py-2 text-primary"
                                            value={coverOrientation}
                                            onChange={(event) =>
                                                onSelectCoverOrientation(
                                                    event.target.value ===
                                                        "landscape"
                                                        ? "landscape"
                                                        : "portrait",
                                                )}
                                        >
                                            <option value="portrait">
                                                Portrait
                                            </option>
                                            <option value="landscape">
                                                Landscape
                                            </option>
                                        </select>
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
                    </OptionsGroup>

                    <OptionsGroup
                        title="Format Options"
                        open={openGroups.format}
                        onToggle={() => toggleOptionsGroup("format")}
                    >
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
                    </OptionsGroup>

                    {formatOptions.layout === "class-time"
                        ? (
                            <>
                                <OptionsGroup
                                    title="Time Header Style"
                                    open={openGroups.time}
                                    onToggle={() => toggleOptionsGroup("time")}
                                >
                                    {timeHeaderStyleOptions.map((option) => (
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
                                                    onToggleFormat(option.key)}
                                            />
                                            {option.label}
                                        </label>
                                    ))}
                                </OptionsGroup>

                                <OptionsGroup
                                    title="Course Header Style"
                                    open={openGroups.course}
                                    onToggle={() =>
                                        toggleOptionsGroup("course")}
                                >
                                    {courseHeaderStyleOptions.map((option) => (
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
                                                    onToggleFormat(option.key)}
                                            />
                                            {option.label}
                                        </label>
                                    ))}
                                </OptionsGroup>
                            </>
                        )
                        : null}
                </div>

            </div>
            <div className="mt-4 flex shrink-0 flex-wrap justify-end gap-3 max-sm:[&_button]:w-full">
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

export default MasterlistOptionsModal;

