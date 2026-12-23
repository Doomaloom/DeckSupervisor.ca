// CSV, roster, print and result views share records only for this page's lifetime.
// Never migrate old web-storage entries during a read or a write.
const records = new Map<string, string>();
let revision = 0;

export function participantRevision() {
    return revision;
}

export function clearParticipantStorage() {
    revision++;
    records.clear();
}

export function getParticipantItem(key: string) {
    return records.get(key) ?? null;
}

export function setParticipantItem(key: string, value: string) {
    records.set(key, value);
}

export function removeParticipantItem(key: string) {
    records.delete(key);
}
