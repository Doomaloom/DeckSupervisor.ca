import {render,screen,within} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {describe,expect,it,vi} from 'vitest';
import {AttendanceSheetModal,defaultLessonDate,formatLessonDate,type AttendanceSheetModalProps,type AttendanceSheetSwimmer,type AttendanceStatus} from './AttendanceSheetModal';

const DATES=['2026-10-19','2026-10-26','2026-11-02'];
type Saved=Record<string,AttendanceStatus>;
const swimmer=(id:string,name:string,saved:Saved={},active=true):AttendanceSheetSwimmer=>({enrollmentId:id,name,active,attendance:d=>saved[`${id}:${d}`]??'unmarked'});
const base=()=>[swimmer('e1','Ann Splash'),swimmer('e2','Bea Splash1'),swimmer('e3','Unresolved student (abcdefgh)'),swimmer('e4','Left Class',{},false)];
function show(over:Partial<AttendanceSheetModalProps>={}){
 const props:AttendanceSheetModalProps={code:'004201',title:'Splash 1',instructor:'Ana',lessonDates:DATES,swimmers:base(),busy:false,today:'2026-10-26',onClose:vi.fn(),onSave:vi.fn(async()=>'saved' as const),...over};
 const view=render(<AttendanceSheetModal {...props}/>);return {props,...view};
}
const toggle=(name:string,status:'present'|'absent')=>screen.getByRole('button',{name:`${name} ${status}`});
const dateSelect=()=>screen.getByRole('combobox') as HTMLSelectElement;

describe('default date',()=>{
 it('picks today when it is a lesson date, else the latest lesson before today, else the first',()=>{
  expect(defaultLessonDate(DATES,'2026-10-26')).toBe('2026-10-26');
  expect(defaultLessonDate(DATES,'2026-10-30')).toBe('2026-10-26');
  expect(defaultLessonDate(DATES,'2027-01-01')).toBe('2026-11-02');
  expect(defaultLessonDate(DATES,'2026-01-01')).toBe('2026-10-19');
  expect(defaultLessonDate([],'2026-01-01')).toBe('');
 });
 it('formats dates readably and marks today',()=>{
  expect(formatLessonDate('2026-10-26')).toBe('Mon, Oct 26');
  show();expect(dateSelect().value).toBe('2026-10-26');
  expect(within(dateSelect()).getByRole('option',{name:'Mon, Oct 26'})).toBeInTheDocument();expect(screen.getByText('Today')).toBeVisible();
 });
 it('keeps the option text to the date alone, so a narrow select shows all of it; the Today badge says today',()=>{
  show();
  expect(within(dateSelect()).getAllByRole('option').map(o=>o.textContent)).toEqual(['Mon, Oct 19','Mon, Oct 26','Mon, Nov 2']);
  expect(screen.getAllByText('Today')).toHaveLength(1);
  const row=screen.getByRole('group',{name:'Lesson date'});expect(row).toHaveClass('max-sm:flex-wrap');expect(dateSelect().closest('label')).toHaveClass('max-sm:basis-full','max-sm:order-first');
 });
 it('opens on the most recent lesson when today is not one, without a today badge',()=>{show({today:'2026-10-30'});expect(dateSelect().value).toBe('2026-10-26');expect(screen.queryByText('Today')).not.toBeInTheDocument();});
});

it('lists only active swimmers in order, as a list, with unresolved names kept',()=>{
 show();
 const rows=screen.getAllByRole('listitem').map(li=>li.textContent);
 expect(rows).toHaveLength(3);expect(rows[0]).toContain('Ann Splash');expect(rows[2]).toContain('Unresolved student (abcdefgh)');
 expect(screen.queryByText('Left Class')).not.toBeInTheDocument();
 expect(toggle('Unresolved student (abcdefgh)','present')).toHaveAttribute('aria-pressed','false');
});
it('toggles present, absent and back to unmarked, and counts them',async()=>{
 const user=userEvent.setup();show();
 expect(screen.getByText('Present 0 · Absent 0 · Unmarked 3')).toBeVisible();
 await user.click(toggle('Ann Splash','present'));
 expect(toggle('Ann Splash','present')).toHaveAttribute('aria-pressed','true');expect(screen.getByText('Present 1 · Absent 0 · Unmarked 2')).toBeVisible();
 await user.click(toggle('Ann Splash','absent'));
 expect(toggle('Ann Splash','present')).toHaveAttribute('aria-pressed','false');expect(toggle('Ann Splash','absent')).toHaveAttribute('aria-pressed','true');expect(screen.getByText('Present 0 · Absent 1 · Unmarked 2')).toBeVisible();
 await user.click(toggle('Ann Splash','absent'));
 expect(toggle('Ann Splash','absent')).toHaveAttribute('aria-pressed','false');expect(screen.getByText('Present 0 · Absent 0 · Unmarked 3')).toBeVisible();
 expect(screen.getByText('No changes')).toBeVisible();
});
it('gives each toggle at least a 44px target class and keeps the saved state visible',()=>{
 show({swimmers:[swimmer('e1','Ann Splash',{'e1:2026-10-26':'absent'}),...base().slice(1)]});
 expect(toggle('Ann Splash','absent')).toHaveAttribute('aria-pressed','true');expect(toggle('Ann Splash','absent')).toHaveClass('min-h-11');expect(toggle('Ann Splash','present')).toHaveClass('min-h-11');
 expect(screen.getByText('Present 0 · Absent 1 · Unmarked 2')).toBeVisible();
});
it('marks the rest present without overriding swimmers already absent',async()=>{
 const user=userEvent.setup(),{props}=show({swimmers:[swimmer('e1','Ann Splash',{'e1:2026-10-26':'absent'}),swimmer('e2','Bea Splash1'),swimmer('e3','Cy Splash')]});
 expect(screen.getByRole('button',{name:'Mark all present'})).toHaveAccessibleDescription(/already marked absent stay absent/);
 await user.click(screen.getByRole('button',{name:'Mark all present'}));
 expect(toggle('Ann Splash','absent')).toHaveAttribute('aria-pressed','true');expect(toggle('Bea Splash1','present')).toHaveAttribute('aria-pressed','true');expect(toggle('Cy Splash','present')).toHaveAttribute('aria-pressed','true');
 expect(screen.getByText('Present 2 · Absent 1 · Unmarked 0')).toBeVisible();expect(screen.getByText('2 unsaved changes')).toBeVisible();
 await user.click(screen.getByRole('button',{name:'Save attendance'}));
 expect(props.onSave).toHaveBeenCalledWith('2026-10-26',[{enrollmentId:'e2',status:'present'},{enrollmentId:'e3',status:'present'}]);
});
it('keeps Save disabled until something changed, and sends only the changed swimmers',async()=>{
 const user=userEvent.setup(),{props}=show({swimmers:[swimmer('e1','Ann Splash',{'e1:2026-10-26':'present'}),swimmer('e2','Bea Splash1',{'e2:2026-10-26':'present'}),swimmer('e3','Cy Splash')]});
 const saveBtn=screen.getByRole('button',{name:'Save attendance'});expect(saveBtn).toBeDisabled();
 await user.click(toggle('Ann Splash','present'));expect(saveBtn).toBeEnabled();expect(screen.getByText('1 unsaved change')).toBeVisible();
 await user.click(toggle('Ann Splash','present'));expect(saveBtn).toBeDisabled();
 await user.click(toggle('Bea Splash1','absent'));await user.click(toggle('Cy Splash','absent'));await user.click(toggle('Ann Splash','present'));
 await user.click(saveBtn);
 expect(props.onSave).toHaveBeenCalledTimes(1);
 expect(props.onSave).toHaveBeenCalledWith('2026-10-26',[{enrollmentId:'e1',status:'unmarked'},{enrollmentId:'e2',status:'absent'},{enrollmentId:'e3',status:'absent'}]);
});
it('clears the pending changes after a good save and keeps them after a failed one',async()=>{
 const user=userEvent.setup();let result:'saved'|'failed'='failed';
 const onSave=vi.fn(async()=>result);const {rerender,props}=show({onSave});
 await user.click(toggle('Ann Splash','present'));await user.click(screen.getByRole('button',{name:'Save attendance'}));
 expect(screen.getByText('1 unsaved change')).toBeVisible();expect(toggle('Ann Splash','present')).toHaveAttribute('aria-pressed','true');
 result='saved';await user.click(screen.getByRole('button',{name:'Save attendance'}));
 rerender(<AttendanceSheetModal {...props} onSave={onSave} swimmers={[swimmer('e1','Ann Splash',{'e1:2026-10-26':'present'}),...base().slice(1)]} notice="Saved attendance for Mon, Oct 26."/>);
 expect(screen.getByText('No changes')).toBeVisible();expect(toggle('Ann Splash','present')).toHaveAttribute('aria-pressed','true');
 expect(screen.getByText('Saved attendance for Mon, Oct 26.')).toBeVisible();
});
it('after a partly failed save only the swimmers that did not save stay pending',async()=>{
 const user=userEvent.setup(),{rerender,props}=show({onSave:vi.fn(async()=>'failed' as const)});
 await user.click(toggle('Ann Splash','present'));await user.click(toggle('Bea Splash1','absent'));await user.click(screen.getByRole('button',{name:'Save attendance'}));
 rerender(<AttendanceSheetModal {...props} swimmers={[swimmer('e1','Ann Splash',{'e1:2026-10-26':'present'}),...base().slice(1)]} error="1 of 2 attendance changes were not saved."/>);
 expect(screen.getByRole('alert')).toHaveTextContent('1 of 2');expect(screen.getByText('1 unsaved change')).toBeVisible();expect(toggle('Bea Splash1','absent')).toHaveAttribute('aria-pressed','true');
});

describe('changing the date',()=>{
 it('moves straight away with no pending edits, with Previous and Next',async()=>{
  const user=userEvent.setup();show();
  await user.click(screen.getByRole('button',{name:'Next lesson date: Mon, Nov 2'}));expect(dateSelect().value).toBe('2026-11-02');
  expect(screen.getByRole('button',{name:'Next lesson date: none'})).toBeDisabled();
  await user.click(screen.getByRole('button',{name:'Previous lesson date: Mon, Oct 26'}));await user.selectOptions(dateSelect(),'2026-10-19');expect(dateSelect().value).toBe('2026-10-19');
  expect(screen.getByRole('button',{name:'Previous lesson date: none'})).toBeDisabled();
 });
 it('asks first with pending edits: Keep editing stays and keeps the edits',async()=>{
  const user=userEvent.setup(),{props}=show();
  await user.click(toggle('Ann Splash','present'));await user.click(screen.getByRole('button',{name:/^Next lesson date/}));
  expect(screen.getByRole('alertdialog')).toHaveTextContent('Save attendance for Mon, Oct 26 before moving on?');
  await user.click(screen.getByRole('button',{name:'Keep editing'}));
  expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();expect(dateSelect().value).toBe('2026-10-26');expect(toggle('Ann Splash','present')).toHaveAttribute('aria-pressed','true');expect(props.onSave).not.toHaveBeenCalled();
 });
 it('Discard and continue moves on and drops the edits',async()=>{
  const user=userEvent.setup(),{props}=show();
  await user.click(toggle('Ann Splash','present'));await user.selectOptions(dateSelect(),'2026-11-02');
  await user.click(screen.getByRole('button',{name:'Discard and continue'}));
  expect(dateSelect().value).toBe('2026-11-02');expect(toggle('Ann Splash','present')).toHaveAttribute('aria-pressed','false');expect(screen.getByText('No changes')).toBeVisible();expect(props.onSave).not.toHaveBeenCalled();
 });
 it('Save and continue saves the old date first and moves only when it worked',async()=>{
  const user=userEvent.setup();const onSave=vi.fn<AttendanceSheetModalProps['onSave']>(async()=>'failed');
  show({onSave});
  await user.click(toggle('Ann Splash','absent'));await user.click(screen.getByRole('button',{name:/^Next lesson date/}));
  await user.click(screen.getByRole('button',{name:'Save and continue'}));
  expect(onSave).toHaveBeenCalledWith('2026-10-26',[{enrollmentId:'e1',status:'absent'}]);
  expect(dateSelect().value).toBe('2026-10-26');expect(toggle('Ann Splash','absent')).toHaveAttribute('aria-pressed','true');
  onSave.mockResolvedValueOnce('saved');
  await user.click(screen.getByRole('button',{name:/^Next lesson date/}));await user.click(screen.getByRole('button',{name:'Save and continue'}));
  expect(dateSelect().value).toBe('2026-11-02');expect(screen.getByText('No changes')).toBeVisible();
 });
 it('ignores date changes while a question is open and while busy',async()=>{
  const user=userEvent.setup(),{rerender,props}=show();
  await user.click(toggle('Ann Splash','present'));await user.click(screen.getByRole('button',{name:/^Next lesson date/}));
  await user.selectOptions(dateSelect(),'2026-10-19');
  expect(dateSelect().value).toBe('2026-10-26');
  expect(screen.getByRole('alertdialog')).toHaveTextContent('Moving on to Mon, Nov 2.');
  await user.keyboard('{Escape}');expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  rerender(<AttendanceSheetModal {...props} busy/>);
  expect(screen.getByRole('button',{name:/^Next lesson date/})).toBeDisabled();expect(dateSelect()).toBeDisabled();
 });
});

describe('closing',()=>{
 it('closes straight away with nothing pending',async()=>{const user=userEvent.setup(),{props}=show();await user.click(screen.getByRole('button',{name:'Close attendance'}));expect(props.onClose).toHaveBeenCalledTimes(1);});
 it('asks to discard pending edits; Escape answers keep editing first, then asks again, and only one question shows',async()=>{
  const user=userEvent.setup(),{props}=show();
  await user.click(toggle('Ann Splash','present'));await user.click(toggle('Bea Splash1','absent'));
  await user.click(screen.getByRole('button',{name:'Close attendance'}));
  expect(screen.getByRole('alertdialog')).toHaveTextContent('Discard 2 unsaved changes?');expect(props.onClose).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button',{name:/^Next lesson date/}));expect(screen.getAllByRole('alertdialog')).toHaveLength(1);expect(screen.getByRole('alertdialog')).toHaveTextContent('Discard 2');
  await user.keyboard('{Escape}');expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();expect(props.onClose).not.toHaveBeenCalled();
  await user.keyboard('{Escape}');expect(screen.getByRole('alertdialog')).toBeVisible();
  await user.click(screen.getByRole('button',{name:'Discard changes'}));expect(props.onClose).toHaveBeenCalledTimes(1);
 });
 it('Escape closes when nothing is pending, and a date question blocks closing',async()=>{
  const user=userEvent.setup(),{props}=show();
  await user.click(toggle('Ann Splash','present'));await user.click(screen.getByRole('button',{name:/^Next lesson date/}));
  await user.click(screen.getByRole('button',{name:'Close attendance'}));expect(screen.getAllByRole('alertdialog')).toHaveLength(1);expect(screen.getByRole('alertdialog')).toHaveTextContent('before moving on');
  await user.click(screen.getByRole('button',{name:'Keep editing'}));await user.click(toggle('Ann Splash','present'));await user.keyboard('{Escape}');expect(props.onClose).toHaveBeenCalledTimes(1);
 });
 it('does not offer to close away unsaved edits while a save is running',async()=>{
  const user=userEvent.setup(),{rerender,props}=show();
  await user.click(toggle('Ann Splash','present'));rerender(<AttendanceSheetModal {...props} busy/>);
  await user.keyboard('{Escape}');expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();expect(props.onClose).not.toHaveBeenCalled();
 });
});

it('disables every control while busy',async()=>{
 const user=userEvent.setup(),{rerender,props}=show();
 await user.click(toggle('Ann Splash','present'));rerender(<AttendanceSheetModal {...props} busy/>);
 for(const b of [screen.getByRole('button',{name:'Save attendance'}),screen.getByRole('button',{name:'Mark all present'}),toggle('Ann Splash','present'),toggle('Bea Splash1','absent')])expect(b).toBeDisabled();
});
it('shows the error as an alert and the notice as a status',()=>{
 show({error:'Boom',notice:'Saved attendance for Mon, Oct 26.'});
 expect(screen.getByRole('alert')).toHaveTextContent('Boom');expect(screen.getByText('Saved attendance for Mon, Oct 26.')).toHaveAttribute('role','status');
});

describe('after a save whose reload failed',()=>{
 it('keeps showing what was saved, blocks Save and edits, offers Reload, and returns to normal once the reload worked',async()=>{
  const user=userEvent.setup(),onReload=vi.fn(),onSave=vi.fn(async()=>'stale' as const),{rerender,props}=show({onSave,onReload});
  await user.click(toggle('Ann Splash','present'));await user.click(screen.getByRole('button',{name:'Save attendance'}));
  expect(onSave).toHaveBeenCalledTimes(1);
  expect(toggle('Ann Splash','present')).toHaveAttribute('aria-pressed','true');
  rerender(<AttendanceSheetModal {...props} onSave={onSave} onReload={onReload} stale error="Saved attendance for Mon, Oct 26, but the latest data could not be reloaded. Reload before making more changes."/>);
  expect(toggle('Ann Splash','present')).toHaveAttribute('aria-pressed','true');expect(screen.getByText('Saved, not reloaded')).toBeVisible();expect(screen.queryByText('Not saved yet')).not.toBeInTheDocument();
  expect(screen.getByRole('button',{name:'Save attendance'})).toBeDisabled();expect(toggle('Ann Splash','present')).toBeDisabled();expect(screen.getByRole('button',{name:'Mark all present'})).toBeDisabled();expect(dateSelect()).toBeDisabled();
  await user.click(screen.getByRole('button',{name:'Reload'}));expect(onReload).toHaveBeenCalledTimes(1);expect(onSave).toHaveBeenCalledTimes(1);
  rerender(<AttendanceSheetModal {...props} onSave={onSave} onReload={onReload} swimmers={[swimmer('e1','Ann Splash',{'e1:2026-10-26':'present'}),...base().slice(1)]}/>);
  expect(screen.queryByRole('button',{name:'Reload'})).not.toBeInTheDocument();expect(screen.getByText('No changes')).toBeVisible();expect(toggle('Ann Splash','present')).toBeEnabled();expect(toggle('Ann Splash','present')).toHaveAttribute('aria-pressed','true');
 });
 it('closes without asking while locked, because what was edited is already saved',async()=>{
  const user=userEvent.setup(),{rerender,props}=show();
  await user.click(toggle('Ann Splash','present'));rerender(<AttendanceSheetModal {...props} stale/>);
  await user.click(screen.getByRole('button',{name:'Close attendance'}));expect(props.onClose).toHaveBeenCalledTimes(1);expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
 });
});

describe('a double tap on a question button',()=>{
 let t=1000;const clock=()=>t;
 const quietShow=(over:Partial<AttendanceSheetModalProps>={})=>{t=1000;return show({quietMs:350,clock,...over});};
 it('does not reach the row beneath after Discard and continue, until the quiet time is over',async()=>{
  const user=userEvent.setup();quietShow();
  await user.click(toggle('Ann Splash','present'));await user.selectOptions(dateSelect(),'2026-11-02');
  await user.click(screen.getByRole('button',{name:'Discard and continue'}));
  expect(dateSelect().value).toBe('2026-11-02');
  await user.click(toggle('Ann Splash','present'));await user.click(toggle('Bea Splash1','absent'));await user.click(screen.getByRole('button',{name:'Mark all present'}));await user.click(screen.getByRole('button',{name:/^Previous lesson date/}));
  expect(screen.getByText('No changes')).toBeVisible();expect(toggle('Ann Splash','present')).toHaveAttribute('aria-pressed','false');expect(dateSelect().value).toBe('2026-11-02');
  t+=351;await user.click(toggle('Ann Splash','present'));expect(screen.getByText('1 unsaved change')).toBeVisible();
 });
 it('is the same after Keep editing, Save and continue, and Escape on either question',async()=>{
  const user=userEvent.setup(),{props}=quietShow();
  await user.click(toggle('Ann Splash','present'));await user.click(screen.getByRole('button',{name:/^Next lesson date/}));
  await user.click(screen.getByRole('button',{name:'Keep editing'}));await user.click(toggle('Ann Splash','present'));
  expect(toggle('Ann Splash','present')).toHaveAttribute('aria-pressed','true');expect(screen.getByText('1 unsaved change')).toBeVisible();
  t+=351;await user.click(screen.getByRole('button',{name:/^Next lesson date/}));await user.click(screen.getByRole('button',{name:'Save and continue'}));
  expect(props.onSave).toHaveBeenCalledTimes(1);await user.click(toggle('Bea Splash1','present'));expect(screen.getByText('No changes')).toBeVisible();
  t+=351;await user.click(toggle('Bea Splash1','present'));await user.click(screen.getByRole('button',{name:'Close attendance'}));await user.keyboard('{Escape}');
  await user.click(toggle('Bea Splash1','absent'));expect(toggle('Bea Splash1','present')).toHaveAttribute('aria-pressed','true');expect(toggle('Bea Splash1','absent')).toHaveAttribute('aria-pressed','false');
  await user.click(screen.getByRole('button',{name:'Save attendance'}));expect(props.onSave).toHaveBeenCalledTimes(1);
 });
});
