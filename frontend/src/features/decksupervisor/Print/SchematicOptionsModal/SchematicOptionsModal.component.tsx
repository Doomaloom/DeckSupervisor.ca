import PrintModalShell from "../PrintModalShell/PrintModalShell.component";

import SchematicScaleControl from "../SchematicScaleControl/SchematicScaleControl.component";
import { SchematicOptionsModalProps, useSchematicOptionsModalLogic } from "./SchematicOptionsModal.logic";
function SchematicOptionsModal(props: SchematicOptionsModalProps) {
    const viewModel = useSchematicOptionsModalLogic(props);
    if (viewModel.view === "hidden") {
        return null;
    }
    const {
        notice,
        onClose,
        options,
        onToggleHighlight,
        onSelectOrientation,
        onSelectInstructor,
        instructorNames,
        scalePercent,
        scaleMin,
        scaleMax,
        scaleStep,
        onChangeScale,
        onResetScale,
        onPrint,
    } = viewModel;
    return (
        <PrintModalShell
            title="Schematic Options"
            description="Highlight a specific instructor or generate one for each."
            notice={notice}
            onClose={onClose}
        >
            <div className="mt-4 grid gap-4">
                <div className="grid content-start gap-4 ">
                    <label className="flex items-center gap-3 rounded border border-secondary/20 bg-bg px-4 py-3 text-sm font-semibold text-secondary">
                        <input
                            type="checkbox"
                            checked={options.highlightInstructor}
                            onChange={onToggleHighlight}
                        />
                        Highlight Instructor Name
                    </label>
                    <label className="flex flex-col gap-2 rounded border border-secondary/20 bg-bg px-4 py-3 text-sm font-semibold text-secondary">
                        Orientation
                        <select
                            className="rounded border border-secondary/25 bg-accent px-3 py-2 text-primary"
                            value={options.orientation}
                            onChange={(event) =>
                                onSelectOrientation(
                                    event.target.value === "landscape"
                                        ? "landscape"
                                        : "portrait",
                                )}
                        >
                            <option value="portrait">Portrait</option>
                            <option value="landscape">Landscape</option>
                        </select>
                    </label>
                    <label className="flex flex-col gap-2 rounded border border-secondary/20 bg-bg px-4 py-3 text-sm font-semibold text-secondary">
                        Instructor
                        <select
                            className="rounded border border-secondary/25 bg-accent px-3 py-2 text-primary disabled:cursor-not-allowed disabled:opacity-60"
                            value={options.selectedInstructor}
                            disabled={!options.highlightInstructor}
                            onChange={(event) =>
                                onSelectInstructor(event.target.value)}
                        >
                            {!options.highlightInstructor
                                ? <option value="none">None</option>
                                : (
                                    <>
                                        <option value="one-each">
                                            One Each
                                        </option>
                                        {instructorNames.map((name) => (
                                            <option key={name} value={name}>
                                                {name}
                                            </option>
                                        ))}
                                    </>
                                )}
                        </select>
                    </label>
                    <SchematicScaleControl
                        value={scalePercent}
                        min={scaleMin}
                        max={scaleMax}
                        step={scaleStep}
                        onChange={onChangeScale}
                        onReset={onResetScale}
                    />
                </div>

            </div>
            <div className="mt-8 flex flex-wrap justify-end gap-3 max-sm:[&_button]:w-full">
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

export default SchematicOptionsModal;

