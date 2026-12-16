import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import { PrivateExport } from './PrivateExport';
const mocks = vi.hoisted(() => ({ clear: () => {}, clears: [] as Array<() => void>, current: vi.fn(), registry: vi.fn(), roster: vi.fn(), plan: vi.fn(), workspace: { isLocked: false, accountId: 'account', workspace: {}, onClear: (fn: () => void) => { mocks.clears.push(fn); mocks.clear = () => mocks.clears.forEach(clear => clear()); return () => { mocks.clears = mocks.clears.filter(clear => clear !== fn); }; } } }));
vi.mock('../../../app/providers/PrivateWorkspaceContext', () => ({ usePrivateWorkspace: () => mocks.workspace }));
vi.mock('../../../lib/serverApi', async (original) => ({ ...await original<typeof import('../../../lib/serverApi')>(), sessionsApi: { current: mocks.current }, fetchFreshLessonPlan: mocks.plan }));
vi.mock('../../../lib/api/results/results', () => ({ fetchResultRegistry: mocks.registry }));
vi.mock('../../../shared/rosters/privateRoster', () => ({ loadRostersFromWorkspace: mocks.roster }));
beforeEach(() => {
 mocks.plan.mockReset().mockResolvedValue({plan:{curriculum_level:null,rows:[{skill:'Float',activity:'Practice',location:'Pool',duration:5}]}});
 mocks.current.mockResolvedValue({ instructors: [{id:'teacher', display_name:'Pat', active:true}], pools: [], classes: [{id:'class', code:'101', level:'Swimmer 1', start_time:'09:00:00', session_instructor_id:'teacher', active:true}] });
 mocks.registry.mockResolvedValue({schemaVersion:1,sessionId:'session',datasetId:'dataset',courses:[{classId:'class',sourceId:'course',instructorId:'teacher',lessonDates:['2026-09-01'],swimmers:[{sourceId:'swimmer',enrollmentId:'enrolment',matchKey:'opaque'}]}]});
 mocks.roster.mockResolvedValue({ students: [{class_id:'class',enrolment_id:'enrolment',name:'Private Name',level:'Swimmer 1',phone:'private contact'}] });
});
it('previews the exact private package and clears it on lock', async () => {
 render(<PrivateExport sessionId="session" />);
 await waitFor(() => expect(screen.getByRole('option', { name: 'Pat' })).toBeInTheDocument());
 await userEvent.selectOptions(screen.getByRole('combobox'), 'teacher');
 expect(await screen.findByLabelText('Tablet package preview')).toHaveTextContent('Private Name');
 expect(screen.getByLabelText('Tablet package preview')).toHaveTextContent('Practice');
 expect(screen.getByLabelText('Tablet package preview')).not.toHaveTextContent('private contact');
 expect(screen.getByLabelText('Tablet delivery')).toBeVisible();
 const { act } = await import('@testing-library/react');
 act(() => mocks.clear());
 expect(screen.queryByLabelText('Tablet package preview')).toBeNull();
});
