export type Slot = { id?: string; display_name: string; active?: boolean };

function nameKey(value: string) {
    return value.trim().replace(/\s+/g, " ").toLowerCase();
}

// Only the session snapshot supplies confirmed locks. A teaching assignment,
// stored column or swimmer preference is never proof of a full-time decision.
export function resolveLock(label: string, roster: Slot[]) {
    const key = nameKey(label);
    const matches = roster.filter(row => row.active !== false && key && nameKey(row.display_name) === key);
    return matches.length === 1 ? matches[0] : undefined;
}
