import { afterEach, expect, it, vi } from 'vitest';
import { currentResults } from './currentResults';

const record = { sessionId: 'session', datasetId: 'dataset', classId: 'A', recordId: 'r', enrollmentId: 'student' };
const conflict = { id: 'c', operation: record, current: record, resolved: false };
const page = { schemaVersion: 1, records: [], conflicts: [], history: [] };
const read = (ids = ['A'], canRead = (_id: string) => true) => currentResults('session', 'dataset', ids, canRead);
afterEach(() => vi.unstubAllGlobals());

it('pages within the selected classes, narrowing each request when an assignment ends', async () => {
    const ids = ['A', ...Array.from({ length: 33 }, (_, i) => 'other' + i)];
    const requests: { classIds: string[]; after?: string }[] = [];
    vi.stubGlobal('fetch', async (path: string, init: RequestInit) => {
        expect(path).toBe('/api/sessions/session/results/read');
        expect(init.credentials).toBe('include');
        requests.push(JSON.parse(String(init.body)));
        if (requests.length === 1) return Response.json({ ...page, records: [record], next: '0r' });
        if (requests.length === 2) return Response.json({ ...page, conflicts: [conflict] });
        return Response.json(page);
    });
    const result = await read(ids, id => !requests.length || id !== 'other0');
    expect(result).toEqual({ ...page, records: [record], conflicts: [conflict] });
    expect(requests).toEqual([
        { datasetId: 'dataset', classIds: ids.slice(0, 32) },
        { datasetId: 'dataset', classIds: ['A', ...ids.slice(2, 32)], after: '0r' },
        { datasetId: 'dataset', classIds: ids.slice(32) },
    ]);
});

it('stops before requesting any unassigned class', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    expect(await read(['A'], () => false)).toEqual(page);
    expect(fetch).not.toHaveBeenCalled();
});

it('never delivers partial results or retries when a continuation is denied', async () => {
    const fetch = vi.fn().mockResolvedValueOnce(Response.json({ ...page, records: [record], next: '0r' }))
        .mockResolvedValueOnce(new Response('Forbidden', { status: 403 }));
    vi.stubGlobal('fetch', fetch);
    await expect(read()).rejects.toMatchObject({ status: 403 });
    expect(fetch).toHaveBeenCalledTimes(2);
});

it('keeps an upstream outage distinct from denial and never retries it', async () => {
    const fetch = vi.fn(async () => Response.json({error:'upstream_error'}, { status: 502 }));
    vi.stubGlobal('fetch', fetch);
    await expect(read()).rejects.toMatchObject({ status: 502, message: expect.stringContaining('could not be reached') });
    expect(fetch).toHaveBeenCalledOnce();
});

it.each([
    { records: [{ ...record, classId: 'B' }] },
    { records: [{ ...record, sessionId: 'other' }] },
    { records: [{ ...record, datasetId: 'other' }] },
    { records: [record, record] },
    { records: [record], next: '0wrong' },
    { next: '0wrong' },
    { conflicts: [{ ...conflict, current: { ...record, enrollmentId: 'other' } }] },
    { history: [{ record }] },
])('refuses an unexpected response %#', async invalid => {
    const fetch = vi.fn(async () => Response.json({ ...page, ...invalid }));
    vi.stubGlobal('fetch', fetch);
    await expect(read()).rejects.toThrow('Could not verify');
    expect(fetch).toHaveBeenCalledOnce();
});

it('continues the initial page and then requests the remaining classes without refetching the first page', async () => {
    const fetch = vi.fn().mockResolvedValueOnce(Response.json({ ...page, conflicts: [conflict] }))
        .mockResolvedValueOnce(Response.json(page));
    vi.stubGlobal('fetch', fetch);
    const ids = ['A', ...Array.from({ length: 32 }, (_, i) => 'other' + i)];
    const first = await Response.json({ ...page, records: [record], next: '0r' }).json();
    const results = await currentResults('session', 'dataset', ids, () => true, first);
    expect(results).toEqual({ ...page, records: [record], conflicts: [conflict] });
    expect(fetch.mock.calls.map(([, init]) => JSON.parse(init.body))).toEqual([
        { datasetId: 'dataset', classIds: ids.slice(0, 32), after: '0r' },
        { datasetId: 'dataset', classIds: ids.slice(32) },
    ]);
});

it('drops a superseded first page and rechecks only the remaining assignment', async () => {
    const fetch = vi.fn().mockResolvedValueOnce(Response.json(page));
    vi.stubGlobal('fetch', fetch);
    const first = await Response.json({ ...page, records: [record] }).json();
    expect(await currentResults('session', 'dataset', ['A','B'], id => id === 'B', first)).toEqual(page);
    expect(fetch).toHaveBeenCalledOnce();
    expect(JSON.parse(fetch.mock.calls[0][1].body).classIds).toEqual(['B']);
});

it('applies the same validation to embedded results as to a separate read', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const wrong = await Response.json({ ...page, records: [{ ...record, datasetId: 'other' }] }).json();
    await expect(currentResults('session', 'dataset', ['A'], () => true, wrong)).rejects.toThrow('Could not verify');
    expect(fetch).not.toHaveBeenCalled();
});
