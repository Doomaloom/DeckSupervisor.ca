import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import LessonPlans from './LessonPlans.component';

const api = vi.hoisted(() => ({ fetchLessonPlan: vi.fn(), saveLessonPlan: vi.fn() }));
vi.mock('../../../lib/serverApi', () => api);
vi.mock('../session/useInstructorClasses', () => {
    const classes = [
        { id: 'one', code: '101', level: 'Splash 1', start_time: '09:00', end_time: '09:30', instructor: 'Teacher' },
        { id: 'two', code: '102', level: 'Splash 1', start_time: '09:30', end_time: '10:00', instructor: 'Teacher' },
    ];
    const session = { id: 'session', weeks: ['2099-01-01', '2099-01-08'] };
    return { default: () => ({ loading: false, error: '', sessionId: 'session', classes, session, refresh: vi.fn() }) };
});
beforeEach(() => {
    api.fetchLessonPlan.mockReset().mockResolvedValue({ plan: { rows: [{ skill: '', activity: 'Original', location: 'Lane', duration: 5 }] } });
    api.saveLessonPlan.mockReset().mockResolvedValue({ plan: { rows: [] } });
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); });

it.each(['week', 'class'])('honours discard on a %s switch without flushing the old draft', async (target) => {
    render(<RouterProvider router={createMemoryRouter([{ path: '/', element: <LessonPlans /> }])} />);
    const activity = await screen.findByLabelText('Activity / drill 1');
    vi.useFakeTimers();
    fireEvent.change(activity, { target: { value: 'Discard this change' } });
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const selectTarget = () => target === 'week' ? screen.getByRole('button', { name: 'Next week' }) : screen.getByRole('button', { name: /Splash 1 · 102/ });
    fireEvent.click(selectTarget());
    expect(confirm).toHaveBeenCalled();
    expect(screen.getByLabelText('Activity / drill 1')).toHaveValue('Discard this change');
    confirm.mockReturnValue(true);
    fireEvent.click(selectTarget());
    await act(async () => { await vi.advanceTimersByTimeAsync(500); });
    expect(api.saveLessonPlan).not.toHaveBeenCalled();
    expect(api.fetchLessonPlan).toHaveBeenCalledWith('session', target === 'class' ? 'two' : 'one', target === 'week' ? '2099-01-08' : '2099-01-01');
});
