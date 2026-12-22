export type ResultIdentity = {
    sourceId: string;
    enrollmentId: string;
    matchKey: string;
    matchKeys?: string[];
    active?: boolean;
};

export type ResultCourse = {
    sourceId: string;
    classId: string;
    instructorId: string;
    lessonDates: string[];
    swimmers: ResultIdentity[];
};

export type ResultRegistry = {
    schemaVersion: 1;
    sessionId: string;
    datasetId: string;
    courses: ResultCourse[];
};

export type ResultPayload = {
    status?: 'present' | 'absent' | 'unmarked';
    skillId?: string;
    createdAt?: string;
    submittedAt?: string;
    results?: { subskillId: string; status: 'successful' | 'not_yet' }[];
    timed?: { lapsRequired: number; lapsCompleted: number; elapsedMs: number };
    // Only outcome records carry level and visibility overrides.
    pass?: true;
    nextLevel?: string;
    hideResult?: true;
};

export type ResultOperation = {
    operationId: string;
    sessionId: string;
    datasetId: string;
    classId: string;
    enrollmentId: string;
    recordId: string;
    kind: 'attendance' | 'attempt' | 'outcome';
    action: 'upsert' | 'delete';
    baseRevision: number;
    lessonDate: string;
    curriculumVersion: string;
    payload: ResultPayload;
};

export type ResultRecord = ResultOperation & {
    revision: number;
    deleted: boolean;
    success: boolean;
    updatedAt: string;
};

export type ResultConflict = {
    id: string;
    operation: ResultOperation;
    current: ResultRecord | null;
    resolved: boolean;
};

export type Results = {
    schemaVersion: 1;
    records: ResultRecord[];
    conflicts: ResultConflict[];
    history: { recordId: string; revision: number; record: ResultRecord }[];
};

export type CurrentResultsPage = Results & { next?: string | null };

export type ResultsOpening = { registry: ResultRegistry; current: CurrentResultsPage | null };

export type ResultGrant = { id: string; instructorId: string; expiresAt: string; revoked: boolean };

export class ResultRequestError extends Error {
    constructor(
        message: string,
        readonly status: number,
    ) {
        super(message);
        this.name = 'ResultRequestError';
    }
}

export const RESULTS_UNAVAILABLE = 'Results could not be reached right now. Try again in a moment.';

export const RESULTS_FORBIDDEN =
    'You do not have access to results for this session. If you teach in it, results appear after your supervisor exports its classes to a tablet.';
// Only 403 means access was denied. A network or server error is retryable.
async function resultFailure(response: Response): Promise<ResultRequestError> {
    if (response.status === 403) return new ResultRequestError(RESULTS_FORBIDDEN, 403);
    if (response.status === 401) return new ResultRequestError('Your sign-in has expired. Sign in again.', 401);
    const text = (await response.text().catch(() => '')).trim();
    if (response.status >= 500) {
        const shortMessage = text && text.length <= 200 && !text.startsWith('<');
        return new ResultRequestError(shortMessage ? text : RESULTS_UNAVAILABLE, response.status);
    }
    return new ResultRequestError(text || `Request failed (${response.status})`, response.status);
}

async function resultFetch(path: string, init: RequestInit): Promise<Response> {
    try {
        return await fetch(path, init);
    } catch {
        throw new ResultRequestError(RESULTS_UNAVAILABLE, 0);
    }
}

export async function resultRequest<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
    const response = await resultFetch(path, {
        method,
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    if (!response.ok) throw await resultFailure(response);
    return response.status === 204 ? (undefined as T) : response.json();
}

const sessionPath = (id: string) => `/api/sessions/${encodeURIComponent(id)}`;

export async function fetchResultRegistry(id: string): Promise<ResultRegistry | null> {
    const response = await resultFetch(`${sessionPath(id)}/result-identities`, { credentials: 'include' });
    // A session can exist before its first results registry has been prepared.
    if (response.status === 404) return null;
    if (!response.ok) throw await resultFailure(response);
    return response.json();
}

export const putResultRegistry = (registry: ResultRegistry) =>
    resultRequest<ResultRegistry>(`${sessionPath(registry.sessionId)}/result-identities`, 'PUT', registry);

export const fetchResultClasses = (id: string) =>
    resultRequest<{ classes: { id: string; code: string; instructorId: string }[] }>(
        `${sessionPath(id)}/result-classes`,
    );

export const reconcileResultIdentity = (
    id: string,
    body: { courseId: string; swimmerId: string; enrollmentId: string; matchKey: string },
) => resultRequest(`${sessionPath(id)}/result-identities/reconcile`, 'POST', body);

export const fetchResults = (id: string, classId?: string) =>
    resultRequest<Results>(`${sessionPath(id)}/results${classId ? `?classId=${encodeURIComponent(classId)}` : ''}`);

export async function fetchCurrentResults(id: string, datasetId: string, classIds: string[], after?: string) {
    try {
        return await resultRequest<CurrentResultsPage>(`${sessionPath(id)}/results/read`, 'POST', {
            datasetId,
            classIds,
            after,
        });
    } catch (error) {
        // The rebuilt route returns fixed JSON codes. Keep the sign-in and denial
        // messages from resultFailure and show a readable outage message otherwise.
        if (error instanceof ResultRequestError && error.status >= 500) {
            throw new ResultRequestError(RESULTS_UNAVAILABLE, error.status);
        }
        throw error;
    }
}

export type ResultReceipt = { operationId: string; status: string; revision: number; reason?: string };
const MAX_OPERATIONS_PER_REQUEST = 200;

function submitBatch(sessionId: string, operations: ResultOperation[]) {
    return resultRequest<{ receipts: ResultReceipt[] }>(sessionPath(sessionId) + '/results', 'POST', {
        schemaVersion: 1,
        operations,
    });
}

export const submitResult = (sessionId: string, operation: ResultOperation) =>
    submitBatch(sessionId, [operation]);

// A rejected mark has its own receipt. Keep all receipts so the caller can
// reconcile individual marks even when a batch contains a mix of outcomes.
export async function submitResults(sessionId: string, operations: ResultOperation[]) {
    const receipts: ResultReceipt[] = [];
    for (let start = 0; start < operations.length; start += MAX_OPERATIONS_PER_REQUEST) {
        const batch = operations.slice(start, start + MAX_OPERATIONS_PER_REQUEST);
        const response = await submitBatch(sessionId, batch);
        receipts.push(...response.receipts);
    }
    return { receipts };
}

export const resolveResultConflict = (
    id: string,
    conflict: string,
    choice: 'current' | 'incoming',
    expectedRevision: number,
) =>
    resultRequest(`${sessionPath(id)}/results/conflicts/${encodeURIComponent(conflict)}/resolve`, 'POST', {
        choice,
        expectedRevision,
    });

export const fetchResultGrants = (id: string) =>
    resultRequest<{ grants: ResultGrant[] }>(`${sessionPath(id)}/result-grants`);

export const revokeResultGrant = (id: string, grant: string) =>
    resultRequest(`${sessionPath(id)}/result-grants/${encodeURIComponent(grant)}`, 'DELETE');

export type ReportCardForm = {
    form_version: number;
    pdf_ref: string;
    curriculum_version: string;
    maps: Array<{ level: string; map: unknown }>;
};

export const fetchReportCardForms = (programId: string) =>
    resultRequest<{ forms: ReportCardForm[] }>(`/api/report-card-forms/${encodeURIComponent(programId)}`);
