import { CheckIcon } from "@heroicons/react/24/outline";
import { useState } from "react";
import { type SheetMatch, worksheetName } from "./schematicMatch";

type Props = {
    sheet: SheetMatch;
    sources: (number | null)[];
    onChange: (sources: (number | null)[], column?: number) => void;
    disabled: boolean;
};

const pageSize = 6;
const button = "min-h-11 rounded border border-secondary/20 px-2 font-medium disabled:opacity-50";
const choice = "flex min-h-11 w-full items-center justify-center gap-1 rounded px-1 hover:bg-primary/10 aria-pressed:bg-primary aria-pressed:text-accent focus-visible:-outline-offset-2 disabled:opacity-60";

export function columnLetter(index: number) {
    let result = "";
    for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) {
        result = String.fromCharCode(65 + (n - 1) % 26) + result;
    }
    return result;
}

export default function WorksheetPicker(props: Props) {
    const { worksheet } = props.sheet;
    if (!worksheet?.rows.length || !worksheet.columns.length) return null;
    return <WorksheetGrid key={props.sheet.name} {...props} worksheet={worksheet} />;
}

function WorksheetGrid({ worksheet, sources, onChange, disabled }: Props & { worksheet: NonNullable<SheetMatch["worksheet"]> }) {
    const { rows, columns, nameRow } = worksheet;
    const lastStart = Math.max(0, rows.length - pageSize);
    const [firstRow, setFirstRow] = useState(() => Math.max(0, (nameRow ?? sources.find(row => row !== null) ?? 0) - 2));
    const start = Math.min(lastStart, firstRow);
    const letters = columns.map(columnLetter);

    return (
        <div className="min-w-0 space-y-2 text-sm">
            <p>Choose a row number to replace all names, or a cell to change one. A dash clears the name.</p>
            {rows.length > pageSize && (
                <div className="flex flex-wrap items-center gap-2">
                    <button type="button" className={button} disabled={disabled || !start}
                        onClick={() => setFirstRow(Math.max(0, start - pageSize))}>Previous rows</button>
                    <button type="button" className={button} disabled={disabled || start === lastStart}
                        onClick={() => setFirstRow(start + pageSize)}>Next rows</button>
                    <span aria-live="polite">Rows {start + 1}–{start + pageSize} of {rows.length}</span>
                    <label className="flex items-center gap-2">Jump to row
                        <input type="number" min={1} max={rows.length} disabled={disabled}
                            className="min-h-11 w-20 rounded border border-secondary/20 bg-accent px-2"
                            onKeyDown={event => {
                                if (event.key === "Enter") event.preventDefault();
                            }}
                            onChange={event => {
                                if (event.target.validity.valid && event.target.value) {
                                    setFirstRow(event.target.valueAsNumber - 1);
                                }
                            }} />
                    </label>
                </div>
            )}
            <div role="region" aria-label="Instructor worksheet" tabIndex={0}
                className="overflow-x-auto rounded-lg border border-secondary/20">
                <table aria-label="Instructor name sources" className="w-full table-fixed border-separate border-spacing-0 text-center"
                    style={{ minWidth: 56 + columns.length * 128 }}>
                    <thead className="bg-secondary/5">
                        <tr>
                            <th scope="col" className="sticky left-0 w-14 bg-accent py-1">Row</th>
                            {letters.map(letter => <th scope="col" key={letter}>{letter}</th>)}
                        </tr>
                    </thead>
                    <tbody>
                        {rows.slice(start, start + pageSize).map((row, offset) => {
                            const index = start + offset;
                            return (
                                <tr key={index}>
                                    <th scope="row" className="sticky left-0 border-t border-secondary/20 bg-accent p-0.5">
                                        <button type="button" disabled={disabled} className={choice + " border border-secondary/20"}
                                            aria-label={`Use row ${index + 1} for all names`}
                                            aria-pressed={columns.every((_, i) => sources[i] === index)}
                                            onClick={() => onChange(columns.map(() => index))}>
                                            {index + 1}
                                        </button>
                                    </th>
                                    {columns.map((column, i) => {
                                        const name = worksheetName(row[column] ?? "");
                                        const selected = sources[i] === index;
                                        return (
                                            <td key={column} className="border-t border-l border-secondary/20 p-0.5">
                                                <button type="button" disabled={disabled} className={choice}
                                                    aria-label={`${letters[i]}${index + 1}, ${name || "clear name"}`}
                                                    aria-pressed={selected}
                                                    onClick={() => onChange(sources.map((source, j) => i === j ? index : source), i)}>
                                                    {selected && <CheckIcon aria-hidden="true" className="size-4 shrink-0 stroke-2" />}
                                                    <span className="truncate">{name || "—"}</span>
                                                </button>
                                            </td>
                                        );
                                    })}
                                </tr>
                            );
                        })}
                    </tbody>
                </table>
            </div>
        </div>
    );
}
