import { useRef, useState } from "react";
import type { ClassRoster } from "../../../types/app";
import { schematicAssignments } from "../../../shared/csv/sessionImport";
import type { SheetMatch } from "./schematicMatch";

type Props = {
    rosters: ClassRoster[];
    onImport: (choice: SheetMatch) => void;
    disabled: boolean;
    getSessionHint?: (codes: ReadonlySet<string>) => { summary: string; existing: boolean } | undefined;
};

function codes(values: string[]) {
    return values.slice(0, 6).join(", ") + (values.length > 6 ? ` and ${values.length - 6} more` : "");
}

export default function SchematicUpload({ rosters, onImport, disabled, getSessionHint }: Props) {
    const input = useRef<HTMLInputElement>(null);
    const readSequence = useRef(0);
    const [fileName, setFileName] = useState("");
    const [matches, setMatches] = useState<SheetMatch[]>();
    const [error, setError] = useState("");
    const [index, setIndex] = useState(0);

    async function read(next: File) {
        const sequence = ++readSequence.current;
        setFileName(next.name);
        setMatches(undefined);
        setError("");
        setIndex(0);
        try {
            const [{ readSchematicFile }, { matchSchematic }] = await Promise.all([
                import("./schematicFile"), import("./schematicMatch"),
            ]);
            const sheets = await readSchematicFile(next);
            if (sequence === readSequence.current) setMatches(matchSchematic(sheets, rosters));
        } catch (reason) {
            if (sequence === readSequence.current) {
                setError(reason instanceof Error ? reason.message : "Could not open this file.");
            }
        }
    }

    const choices = matches?.filter(sheet => sheet.matched > 0) ?? [];
    const hint = matches && !choices.length
        ? getSessionHint?.(new Set(matches.flatMap(sheet => sheet.unmatchedCodes)))
        : undefined;
    const choice = choices[index] ?? matches?.[0];
    const assignments = choice?.matched ? schematicAssignments(rosters, choice.columns) : undefined;

    return (
        <>
            <button type="button" disabled={disabled} onClick={() => input.current?.click()}
                className="min-h-11 w-full rounded border border-primary bg-accent px-4 py-2 font-semibold text-primary disabled:opacity-60 sm:w-auto">
                {fileName ? "Change schematic" : "Upload schematic"}
            </button>
            <input type="file" aria-label="Schematic file (Excel .xlsx or CSV)" accept=".xlsx,.csv" disabled={disabled}
                ref={input} hidden onChange={event => {
                    const next = event.currentTarget.files?.[0];
                    event.currentTarget.value = "";
                    if (next) void read(next);
                }} />
            {!fileName ? <p className="w-full text-sm text-secondary/80">Use an Excel (.xlsx) or CSV file to match classes to instructors.</p> : (
                <div className="w-full space-y-3 rounded border border-secondary/20 bg-accent p-3 text-sm sm:p-4">
                    <p className="truncate text-secondary/75" title={fileName}>{fileName}</p>
                    {error && <p role="alert" className="text-danger">{error}</p>}
                    {choices.length > 1 && (
                        <label className="block font-semibold">
                            Worksheet
                            <select className="mt-1 block min-h-11 w-full rounded border border-secondary/20 bg-accent px-2"
                                value={index} disabled={disabled} onChange={event => setIndex(Number(event.target.value))}>
                                {choices.map((sheet, i) => (
                                    <option key={i} value={i}>{sheet.name} ({sheet.matched} of {rosters.length})</option>
                                ))}
                            </select>
                        </label>
                    )}
                    <div className="space-y-1">
                        <div role="status">
                            {!matches && !error && "Reading schematic…"}
                            {hint && <>
                                <p>No matching classes for this session.</p>
                                <p className="font-semibold">{hint.summary}</p>
                                {hint.existing && <p>That session already exists. Schematic uploads are only available when creating a new session.</p>}
                            </>}
                            {matches && !choices.length && !hint && <p>No matching classes. Check the class codes or choose another file.</p>}
                            {choice && !hint && <p className="font-semibold">{choice.name} · {choice.matched} of {rosters.length} classes matched</p>}
                        </div>
                        {choice && <>
                            <ul className="space-y-1">
                                {choice.columns.map(({ name, codes }, i) => (
                                    <li key={i}>
                                        <span className="font-medium">{name || `Instructor ${i + 1} (add name next)`} · {codes.length} {codes.length === 1 ? "class" : "classes"}</span>
                                        <span className="text-secondary/80"> · {codes.join(", ")}</span>
                                    </li>
                                ))}
                            </ul>
                            {!!choice.ambiguousCodes.length && <p>Ambiguous codes skipped: {codes(choice.ambiguousCodes)}</p>}
                            {!hint && !!choice.unmatchedCodes.length && <p>Unrecognized codes: {codes(choice.unmatchedCodes)}</p>}
                            {!!assignments?.blankCodes.length && <p>Classes going into blank instructor columns · {assignments.blankCodes.join(", ")}</p>}
                        </>}
                    </div>
                    {assignments?.conflict && <p role="alert" className="text-danger">{assignments.conflict}</p>}
                    {choice && assignments && !assignments.conflict && (
                        <button type="button" disabled={disabled} onClick={() => onImport(choice)}
                            className="min-h-11 w-full rounded bg-primary px-4 py-2 font-semibold text-accent disabled:opacity-60 sm:w-auto">
                            Use schematic
                        </button>
                    )}
                </div>
            )}
        </>
    );
}
