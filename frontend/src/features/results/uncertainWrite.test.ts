import { expect, it, vi } from 'vitest';
import { UncertainResultWrite } from './uncertainWrite';
import type { ResultOperation } from '../../lib/api/results';

it('reuses the original operation ID and base revision after a lost answer', async () => {
    const write = new UncertainResultWrite();
    const operation = { operationId: 'first', recordId: 'record', baseRevision: 0, payload: { status: 'present' } } as ResultOperation;
    const submit = vi.fn().mockRejectedValueOnce(new Error('network')).mockResolvedValueOnce({ receipts: [{ operationId: 'first', status: 'already_accepted', revision: 1 }] });
    await expect(write.send([operation], submit)).rejects.toThrow('network');
    await expect(write.send([{ ...operation, operationId: 'second' }], submit)).resolves.toMatchObject({ receipts: [{ status: 'already_accepted' }] });
    expect(submit.mock.calls[1][0]).toEqual([operation]);
});

it('blocks a different change while the first result is unknown', async () => {
    const write = new UncertainResultWrite();
    const operation = { operationId: 'first', recordId: 'record', baseRevision: 0, payload: { status: 'present' } } as ResultOperation;
    await expect(write.send([operation], async () => { throw new Error('network'); })).rejects.toThrow();
    await expect(write.send([{ ...operation, payload: { status: 'absent' } }], async () => ({ receipts: [] }))).rejects.toThrow('unknown result');
});
