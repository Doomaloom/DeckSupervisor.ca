import Papa from "papaparse";

type CsvRows = string[][];

type CsvHeaderOptions = {
    stripNonAlphanumeric?: boolean;
};

export function parseCsvText(text: string, options: { preserveBlankRows?: boolean } = {}): CsvRows {
    // Papa accepts one record separator. Leave quoted spans intact, including
    // adjacent spans on either side of an escaped double quote.
    const normalized = text.includes("\r")
        ? text.replace(/"[^"]*"|\r\n?/g, match => match[0] === "\r" ? "\n" : match)
        : text;
    const { data, errors } = Papa.parse<string[]>(normalized, {
        delimiter: ",",
        newline: "\n",
        dynamicTyping: false,
        skipEmptyLines: false,
    });
    const error = errors[0];
    if (error) {
        const location = error.row == null ? "" : ` on row ${error.row + 1}`;
        throw new Error(`Invalid CSV${location}. Check the quotation marks.`);
    }

    // Papa adds an empty record after a final line break. Keep any preceding blank rows.
    if (normalized.endsWith("\n")) {
        data.pop();
    }
    return options.preserveBlankRows
        ? data
        : data.filter(row => row.length > 1 || row[0]?.trim());
}

export function normalizeCsvHeader(
    value: string,
    options: CsvHeaderOptions = {},
) {
    const normalized = value.trim().replace(/^\uFEFF/, "").toLowerCase();
    if (!options.stripNonAlphanumeric) {
        return normalized;
    }
    return normalized.replace(/[^a-z0-9]+/g, "");
}

export function buildCsvHeaderIndex(
    headerRow: string[],
    options: CsvHeaderOptions = {},
) {
    const headerIndex = new Map<string, number>();
    headerRow.forEach((header, index) => {
        const normalized = normalizeCsvHeader(header, options);
        if (normalized) {
            headerIndex.set(normalized, index);
        }
    });
    return headerIndex;
}

export function hasAnyCsvHeader(
    headerIndex: Map<string, number>,
    headers: string[],
    options: CsvHeaderOptions = {},
) {
    return headers.some((header) =>
        headerIndex.has(normalizeCsvHeader(header, options))
    );
}

export function getCsvHeaderValue(
    row: string[],
    headerIndex: Map<string, number>,
    headers: string[],
    options: CsvHeaderOptions = {},
) {
    for (const header of headers) {
        const index = headerIndex.get(normalizeCsvHeader(header, options));
        if (index !== undefined && index < row.length) {
            return row[index]?.trim() ?? "";
        }
    }
    return "";
}

export * from "./localRosterCsv";
