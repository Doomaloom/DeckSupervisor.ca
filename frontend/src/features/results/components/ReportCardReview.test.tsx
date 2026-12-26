import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import type { Oddity } from '../assessment/oddities';
import { ReportCardReview, type ReviewClass } from './ReportCardReview';

function issue(id: string, classId: string): Oddity {
    return {
        id,
        classId,
        enrollmentId: 'same',
        key: id,
        level: 'Splash',
        label: id,
        criteria: [],
        skills: ['Front', 'Back'].map((skillName, i) => ({
            skillName,
            skillId: skillName,
            successes: 3 - i,
            complete: !i,
            attempts: 4,
            criteria: [true, false].map((matched) => ({
                criterionId: String(matched),
                matched,
                ticked: !i,
                successfulMarks: 3 - i,
                label: matched ? id : 'Unrelated',
            })),
        })),
    };
}
function group(instructor: string, name: string, ids: string[]): ReviewClass {
    return {
        classId: instructor,
        code: instructor,
        title: 'Splash',
        time: '9:30',
        instructor,
        needsRefresh: false,
        swimmers: [{ enrollmentId: 'same', name, oddities: ids.map((id) => issue(id, instructor)) }],
    };
}
function setup() {
    const props = {
        classes: [group('Ana', 'Avery', ['Kick']), group('Jules', 'Clara', ['Drive', 'Rhythm'])],
        instructors: ['Ana', 'Jules'],
        ignored: new Set<string>(),
        busy: false,
        onPreview: vi.fn(),
        onAttendance: vi.fn(),
        onIgnore: vi.fn(),
        onRestore: vi.fn(),
        onRefresh: vi.fn(),
        onOpenProgress: vi.fn(),
    };
    const view = render(<ReportCardReview {...props} />);
    return { props, user: userEvent.setup(), rerender: view.rerender };
}
const button = (name: string | RegExp) => screen.getByRole('button', { name });
afterEach(() => vi.unstubAllGlobals());

it('groups by enrollment within class and keeps the swimmer selected until all their issues are handled', async () => {
    const { props, user, rerender } = setup();
    expect(screen.getByText('3 to review')).toBeVisible();
    await user.click(button(/Clara 2 issues/));
    expect(screen.getAllByRole('article')).toHaveLength(2);
    const drive = within(screen.getByRole('article', { name: 'Drive' }));
    for (const text of ['Front', 'Back', 'Ticked', 'Blank', '3/4 marks', '2/4 marks'])
        expect(drive.getByText(text)).toBeVisible();
    expect(screen.queryByText('Unrelated')).toBeNull();
    await user.click(button('View progress'));
    expect(props.onOpenProgress).toHaveBeenCalledWith('Jules', 'same');
    await user.click(drive.getByText('Tick everywhere'));
    expect(props.onPreview).toHaveBeenCalledWith(props.classes[1].swimmers[0].oddities[0], 'tick');
    await user.click(drive.getByText('Ignore'));
    expect(props.onIgnore).toHaveBeenCalledWith('Drive');
    rerender(<ReportCardReview {...props} ignored={new Set(['Drive'])} />);
    expect(button(/Clara 1 issue/)).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('region', { name: 'Selected swimmer' })).toHaveFocus();
    rerender(<ReportCardReview {...props} ignored={new Set(['Drive', 'Rhythm'])} />);
    expect(button(/Avery/)).toHaveAttribute('aria-pressed', 'true');
});
it('advances from a cleared middle swimmer to the next row, then back at the end', async () => {
    const { props, user, rerender } = setup();
    const classes = [...props.classes, group('Tess', 'Morgan', ['Float'])];
    rerender(<ReportCardReview {...props} classes={classes} />);
    await user.click(button(/Clara/));
    rerender(<ReportCardReview {...props} classes={classes} ignored={new Set(['Drive', 'Rhythm'])} />);
    expect(button(/Morgan/)).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('article')).toHaveAccessibleName('Float');
    await user.click(button('Ignore'));
    rerender(
        <ReportCardReview {...props} classes={classes} ignored={new Set(['Drive', 'Rhythm', 'Float'])} />,
    );
    expect(button(/Avery/)).toHaveAttribute('aria-pressed', 'true');
});
it('scopes ignored counts and restore actions to the instructor', async () => {
    const { props, user, rerender } = setup();
    rerender(<ReportCardReview {...props} ignored={new Set(['Kick', 'Drive'])} />);
    await user.selectOptions(screen.getByLabelText('Instructor'), 'Jules');
    await user.click(button('Ignored (1)'));
    expect(screen.getByRole('article')).toHaveAccessibleName('Drive');
    expect(screen.queryByText('Tick everywhere')).toBeNull();
    await user.click(button('Restore'));
    expect(props.onRestore).toHaveBeenCalledWith('Drive');
    await user.click(button('Back to review'));
    expect(screen.getByRole('article')).toHaveAccessibleName('Rhythm');
});
it('guards stale and busy corrections and requires an available undo', async () => {
    const { props, user, rerender } = setup();
    expect(button('Undo')).toBeDisabled();
    const onUndo = vi.fn();
    rerender(
        <ReportCardReview
            {...props}
            onUndo={onUndo}
            classes={[{ ...props.classes[0], needsRefresh: true }]}
        />,
    );
    expect(button('Tick everywhere')).toBeDisabled();
    expect(button('Untick everywhere')).toBeDisabled();
    await user.click(button('Undo'));
    expect(onUndo).toHaveBeenCalledOnce();
    await user.click(button('Refresh submissions'));
    expect(props.onRefresh).toHaveBeenCalledOnce();
    rerender(<ReportCardReview {...props} onUndo={onUndo} busy />);
    for (const name of ['Tick everywhere', 'Untick everywhere', 'Ignore', 'Undo', 'Refresh submissions'])
        expect(button(name)).toBeDisabled();
});
it('opens only the selected detail on small screens and returns keyboard focus to its row', async () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    const { user } = setup();
    expect(screen.queryByRole('article')).toBeNull();
    button(/Clara/).focus();
    await user.keyboard('{Enter}');
    expect(screen.getByRole('region', { name: 'Selected swimmer' })).toHaveFocus();
    expect(screen.queryByText('Avery')).toBeNull();
    await user.keyboard('{Escape}');
    expect(button(/Clara/)).toHaveFocus();
    await user.click(button(/Clara/));
    await user.click(button('Back to list'));
    expect(button(/Clara/)).toHaveFocus();
});
