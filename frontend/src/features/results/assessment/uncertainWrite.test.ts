import { expect, it, vi } from 'vitest';
import { UncertainResultWrite } from './uncertainWrite';
import type { ResultOperation } from '../../../lib/api/results/results';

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

it('does not accept duplicate or unknown receipt IDs as a complete answer', async () => {
    const { receiptsMatch } = await import('./uncertainWrite');
    const ops = [{ operationId: 'a' }, { operationId: 'b' }] as ResultOperation[];
    expect(receiptsMatch(ops, [{ operationId: 'a', status: 'accepted', revision: 1 }, { operationId: 'a', status: 'accepted', revision: 1 }])).toBe(false);
    expect(receiptsMatch(ops, [{ operationId: 'a', status: 'accepted', revision: 1 }, { operationId: 'c', status: 'accepted', revision: 1 }])).toBe(false);
});

it('allows a new operation after a definitive refusal while retaining incomplete responses', async () => {
    const { ResultRequestError } = await import('../../../lib/api/results/results');
    const original = { operationId: 'first', recordId: 'one', baseRevision: 0, payload: { status: 'present' } } as ResultOperation;
    const next = { ...original, operationId: 'next', recordId: 'two' };
    const refused = new UncertainResultWrite();
    await expect(refused.send([original], async () => { throw new ResultRequestError('refused', 403); })).rejects.toThrow('refused');
    await expect(refused.send([next], async () => ({ receipts: [{ operationId: 'next', status: 'accepted', revision: 1 }] }))).resolves.toBeDefined();

    const incomplete = new UncertainResultWrite();
    await incomplete.send([original], async () => ({ receipts: [{ operationId: 'other', status: 'accepted', revision: 1 }] }));
    await expect(incomplete.send([next], async () => ({ receipts: [] }))).rejects.toThrow('unknown result');
});
