import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import type { FixPlan, Oddity } from '../assessment/oddities';
import { ReviewCorrectionModal } from './ReviewCorrectionModal';

const counts = { successfulMarks: 1, skillSuccesses: 1, skillComplete: false, attempts: 3 };
const oddity: Oddity = {
    id: 'o', classId: 'c', enrollmentId: 'e', level: 'Splash2A', key: 'kick',
    label: 'Rhythmic kick', skills: [],
    criteria: [
        { ...counts, criterionId: '1', skillId: 'a', skillName: 'Front crawl', ticked: false },
        { ...counts, criterionId: '2', skillId: 'b', skillName: 'Flutter kick', ticked: true },
    ],
};
const plan: FixPlan = {
    direction: 'tick', possible: true,
    changes: ['Adds a supervisor attempt on 2026-01-05'], warnings: ['Check the level result.'],
    operations: [{
        operationId: 'op', sessionId: 's', datasetId: 'd', classId: 'c', enrollmentId: 'e',
        recordId: 'r', kind: 'attempt', action: 'upsert', baseRevision: 0,
        lessonDate: '2026-01-05', curriculumVersion: '1', payload: { skillId: 'a' },
    }],
};

function show(overrides: Partial<FixPlan> = {}, undo = false) {
    const props = { name: 'Jo Lee', oddity, plan: { ...plan, ...overrides }, undo,
        onApply: vi.fn(), onClose: vi.fn() };
    return { ...props, ...render(<ReviewCorrectionModal {...props} />) };
}

it('shows only affected skills, plan details and warnings before explicit confirmation', async () => {
    const user = userEvent.setup();
    const { onApply } = show();
    expect(screen.getByRole('dialog', { name: 'Tick everywhere' })).toHaveTextContent('Jo Lee · Splash 2A');
    for (const text of ['Rhythmic kick', 'Front crawl', 'Blank → Ticked', ...plan.changes, ...plan.warnings]) {
        expect(screen.getByText(text)).toBeVisible();
    }
    expect(screen.queryByText('Flutter kick')).toBeNull();
    expect(onApply).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Apply correction' }));
    expect(onApply).toHaveBeenCalledTimes(1);
});

it('keeps focus inside, closes on Escape and restores focus without applying', async () => {
    const user = userEvent.setup();
    render(<button>Open</button>);
    const opener = screen.getByText('Open');
    opener.focus();
    const { onClose, onApply, unmount } = show({ direction: 'untick' });
    const close = screen.getByRole('button', { name: 'Close untick everywhere' });
    expect(close).toHaveFocus();
    await user.tab({ shift: true });
    expect(screen.getByText('Apply correction')).toHaveFocus();
    await user.tab();
    expect(close).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledOnce();
    expect(onApply).not.toHaveBeenCalled();
    unmount();
    expect(opener).toHaveFocus();
});

it.each([{ possible: false }, { operations: [] }])('blocks unavailable corrections %o', async overrides => {
    const { onClose, onApply } = show(overrides);
    expect(screen.getByText('Apply correction')).toBeDisabled();
    await userEvent.click(screen.getByText('Cancel'));
    expect(onClose).toHaveBeenCalledOnce();
    expect(onApply).not.toHaveBeenCalled();
});

it('distinguishes the original change from the reversal', async () => {
    const { onApply } = show({}, true);
    expect(screen.getByRole('dialog', { name: 'Undo correction' })).toHaveTextContent('Tick everywhere');
    expect(screen.getByText('Ticked → Blank')).toBeVisible();
    expect(screen.getByText('Original attempt changes to revert')).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Undo correction' }));
    expect(onApply).toHaveBeenCalledOnce();
});

it('requires fresh confirmation when reopened inside a form', async () => {
    const user = userEvent.setup();
    const onApply = vi.fn();
    const submit = vi.fn(event => event.preventDefault());
    const dialog = (
        <form onSubmit={submit}>
            <ReviewCorrectionModal name="Jo Lee" oddity={oddity} plan={plan}
                onApply={onApply} onClose={vi.fn()} />
        </form>
    );
    const { rerender } = render(dialog);
    await user.click(screen.getByText('Apply correction'));
    rerender(<></>);
    rerender(dialog);
    await user.keyboard('{Enter}');
    expect(onApply).toHaveBeenCalledOnce();
    expect(submit).not.toHaveBeenCalled();
});
