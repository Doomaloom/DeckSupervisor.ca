import userEvent from '@testing-library/user-event';
import { render, screen, waitFor } from '@testing-library/react';
import { webcrypto } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
// Old browser copies are never read, silently migrated, or deleted by this page.
import { ResultsView } from '../Results.component';
import { session as exportSession } from '../../../test/deviceExportFixtures';
import { setStorageScope } from '../../../lib/storage/storageScope';

const mocks = vi.hoisted(() => ({ registry: vi.fn(), results: vi.fn(), roster: vi.fn() }));
vi.mock('../../../lib/api/results/results', async original => ({
    ...(await original<typeof import('../../../lib/api/results/results')>()),
    fetchResultRegistry: mocks.registry,
    fetchCurrentResults: mocks.results,
}));
vi.mock('../../../shared/rosters/privateRoster', () => ({ loadRostersFromWorkspace: mocks.roster }));

type Call = { op: 'get' | 'set' | 'remove'; key: string; value?: string };

function instrument(name: 'sessionStorage' | 'localStorage') {
    const values = new Map<string, string>();
    const calls: Call[] = [];
    const behaviour: { get?: () => never; set?: () => never } = {};
    const original = Object.getOwnPropertyDescriptor(window, name);
    Object.defineProperty(window, name, {
        configurable: true,
        value: {
            getItem(key: string) {
                calls.push({ op: 'get', key });
                behaviour.get?.();
                return values.get(key) ?? null;
            },
            setItem(key: string, value: string) {
                calls.push({ op: 'set', key, value });
                behaviour.set?.();
                values.set(key, value);
            },
            removeItem(key: string) {
                calls.push({ op: 'remove', key });
                values.delete(key);
            },
        },
    });
    return {
        values,
        calls,
        behaviour,
        writes: () => calls.filter(c => c.op === 'set'),
        restore: () => {
            if (original) Object.defineProperty(window, name, original);
        },
    };
}

const sourceId = `session:${exportSession.id}:course:004201`;
const registry = {
    schemaVersion: 1,
    sessionId: exportSession.id,
    datasetId: 'synthetic-dataset',
    courses: [
        {
            sourceId,
            classId: 'class-one',
            instructorId: 'instructor-one',
            lessonDates: ['2026-09-04'],
            swimmers: [{ sourceId: 'student-one', enrollmentId: 'enrollment-one', matchKey: 'a'.repeat(64) }],
        },
    ],
};
const pkg = (name: string) => ({
    schemaVersion: 1,
    kind: 'rec-tablet-classes',
    datasetId: 'synthetic-dataset',
    instructor: 'Fake Teacher',
    courses: [
        {
            sourceId,
            name: 'Little Splash 1',
            level: 'LittleSplash1',
            startTime: '16:00',
            location: 'Fake pool',
            lessonDates: ['2026-09-04'],
            swimmers: [{ sourceId: 'student-one', name }],
        },
    ],
});
const DISPLAY_KEY = 'cob:results-char:result-display-package:' + exportSession.id;
const ODDITY_KEY = 'cob:results-char:results-oddities-ignored:' + exportSession.id;

let session: ReturnType<typeof instrument>;
let local: ReturnType<typeof instrument>;
beforeEach(() => {
    vi.stubGlobal('crypto', webcrypto);
    session = instrument('sessionStorage');
    local = instrument('localStorage');
    setStorageScope('results-char');
    mocks.registry.mockReset().mockResolvedValue(registry);
    mocks.results.mockReset().mockResolvedValue({ schemaVersion: 1, records: [], history: [], conflicts: [] });
    mocks.roster.mockReset().mockResolvedValue(null);
});
afterEach(() => {
    session.restore();
    local.restore();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

describe('Results page storage', () => {
    it('does not read or write old ignored oddities on mount', async () => {
        render(<ResultsView session={exportSession} supervisor />);
        await waitFor(() => expect(mocks.registry).toHaveBeenCalled());
        expect(local.calls).not.toContainEqual({ op: 'get', key: ODDITY_KEY });
        expect(local.writes().filter(c => c.key === ODDITY_KEY)).toEqual([]);
    });

    it('ignores even a matching local class package and preserves the original file', async () => {
        const raw = JSON.stringify(pkg('Old name'));
        local.values.set(DISPLAY_KEY, raw);
        render(<ResultsView session={exportSession} supervisor />);
        await userEvent.setup().click(await screen.findByRole('button', { name: 'Attendance and skills' }));
        await screen.findAllByText(/Unresolved student/);
        expect(screen.queryByText('Old name')).toBeNull();
        expect(local.calls.some(call => call.key === DISPLAY_KEY)).toBe(false);
        expect(local.values.get(DISPLAY_KEY)).toBe(raw);
    });
    it("another account's package is not read", async () => {
        local.values.set(
            'cob:someone-else:result-display-package:' + exportSession.id,
            JSON.stringify(pkg('Hidden Fake')),
        );
        render(<ResultsView session={exportSession} supervisor />);
        await waitFor(() => expect(mocks.registry).toHaveBeenCalled());
        await userEvent.setup().click(await screen.findByRole('button', { name: 'Attendance and skills' }));
        await screen.findAllByText(/Unresolved student/);
        expect(screen.queryByText('Hidden Fake')).not.toBeInTheDocument();
    });
});
