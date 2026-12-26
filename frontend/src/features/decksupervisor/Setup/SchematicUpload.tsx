import { useRef, useState } from "react";
import type { ClassRoster } from "../../../types/app";
import type { SheetMatch } from "./schematicMatch";

type Props = {
    rosters: ClassRoster[];
    onImport: (choice: SheetMatch) => void;
    disabled: boolean;
};

function codes(values: string[]) {
    return values.slice(0, 6).join(", ") + (values.length > 6 ? ` and ${values.length - 6} more` : "");
}

export default function SchematicUpload({ rosters, onImport, disabled }: Props) {
    const input = useRef<HTMLInputElement>(null);
    const [file, setFile] = useState<File>();
    const [matches, setMatches] = useState<SheetMatch[]>();
    const [error, setError] = useState("");
    const [index, setIndex] = useState(0);

    async function read(next: File) {
        setFile(next);
        setMatches(undefined);
        setError("");
        setIndex(0);
        try {
            const [{ readSchematicFile }, { matchSchematic }] = await Promise.all([
                import("./schematicFile"), import("./schematicMatch"),
            ]);
            const sheets = await readSchematicFile(next);
            if (input.current?.files?.[0] === next) setMatches(matchSchematic(sheets, rosters));
        } catch (reason) {
            if (input.current?.files?.[0] === next) {
                setError(reason instanceof Error ? reason.message : "Could not open this file.");
            }
        }
    }

    const choices = matches?.filter(sheet => sheet.matched > 0) ?? [];
    const choice = choices[index] ?? matches?.[0];

    return (
        <>
            <button type="button" disabled={disabled} onClick={() => input.current?.click()}
                className="min-h-11 w-full rounded border border-primary bg-accent px-4 py-2 font-semibold text-primary disabled:opacity-60 sm:w-auto">
                {file ? "Change schematic" : "Upload schematic"}
            </button>
            <input type="file" aria-label="Schematic file (Excel .xlsx or CSV)" accept=".xlsx,.csv" disabled={disabled}
                ref={input} hidden onChange={event => {
                    const next = event.currentTarget.files?.[0];
                    if (next) void read(next);
                }} />
            {!file ? <p className="w-full text-sm text-secondary/80">Use an Excel (.xlsx) or CSV file to match classes to instructors.</p> : (
                <div className="w-full space-y-3 rounded border border-secondary/20 bg-accent p-3 text-sm sm:p-4">
                    <p className="text-secondary/75">{file.name}</p>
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
                    <div role="status" className="space-y-1">
                        {!matches && !error && "Reading schematic…"}
                        {matches && !choices.length && <p>No matching classes. Check the class codes or choose another file.</p>}
                        {choice && <>
                            <p className="font-semibold">{choice.name} · {choice.matched} of {rosters.length} classes matched</p>
                            <ul>
                                {choice.columns.map(({ name, codes }, i) => (
                                    <li key={i}>{name || `Instructor ${i + 1} (add name next)`} · {codes.length} {codes.length === 1 ? "class" : "classes"}</li>
                                ))}
                            </ul>
                            {!!choice.ambiguousCodes.length && <p>Ambiguous codes skipped: {codes(choice.ambiguousCodes)}</p>}
                            {!!choice.unmatchedCodes.length && <p>Unrecognized codes: {codes(choice.unmatchedCodes)}</p>}
                            {choice.matched > 0 && choice.matched < rosters.length && <p>Classes without a match will go in separate blank instructor columns.</p>}
                        </>}
                    </div>
                    {choice && choice.matched > 0 && (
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
