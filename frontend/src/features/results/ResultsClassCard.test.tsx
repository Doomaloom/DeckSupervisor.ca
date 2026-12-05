import {render,screen} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {expect,it,vi} from 'vitest';
import {ResultsClassCard,type ClassCardSwimmer} from './ResultsClassCard';

const swimmer=(enrollmentId:string,name:string,over:Partial<ClassCardSwimmer>={}):ClassCardSwimmer=>({enrollmentId,name,active:true,present:0,absent:0,mastered:0,attendance:()=>'unmarked',...over});
const show=(swimmers:ClassCardSwimmer[],onMark:((id:string)=>void)|null=vi.fn(),extra:{onMarkClass?:()=>void;busy?:boolean}={})=>{render(<ResultsClassCard classId="c1" code="004201" title="Splash 1" instructor="Ana" lessonDates={['2026-09-04']} swimmers={swimmers} busy={extra.busy??false} onPrint={vi.fn()} onPrintReportCards={vi.fn()} onOpen={vi.fn()} onMark={onMark??undefined} onMarkClass={extra.onMarkClass} onAttendance={vi.fn()}/>);return onMark;};

it('offers Mark for every active swimmer, also one without a report card, and reports how many active swimmers have marks',async()=>{
 const onMark=show([swimmer('e1','Active Marked',{hasMarks:true}),swimmer('e2','Active Blank'),swimmer('e3','Left Class',{active:false,hasMarks:true}),swimmer('e4','Splash Private Kid',{unmarkable:true})]);
 expect(screen.getByRole('button',{name:'Mark Active Marked'})).toBeVisible();expect(screen.getByRole('button',{name:'Mark Active Blank'})).toBeVisible();expect(screen.getByRole('button',{name:'Mark Splash Private Kid'})).toBeVisible();
 expect(screen.queryByRole('button',{name:'Mark Left Class'})).not.toBeInTheDocument();
 expect(screen.getByRole('button',{name:'Open skill progress for Left Class'})).toBeVisible();
 expect(screen.getByText('Report cards: 1 of 2 swimmers have marks · 1 without a report card')).toBeVisible();
 await userEvent.setup().click(screen.getByRole('button',{name:'Mark Splash Private Kid'}));expect(onMark).toHaveBeenCalledWith('e4');
});
it('shows no Mark buttons or report card line when marking is not wired',()=>{
 show([swimmer('e1','Active Marked')],null);
 expect(screen.queryByRole('button',{name:/^Mark /})).not.toBeInTheDocument();expect(screen.queryByText(/Report cards:/)).not.toBeInTheDocument();
});
it('keeps the plain report card line when everyone can be marked',()=>{
 show([swimmer('e1','A'),swimmer('e2','B')]);expect(screen.getByText('Report cards: 0 of 2 swimmers have marks')).toBeVisible();
});
it('has a class-level Mark button only with an active swimmer, and no Attendance button any more',async()=>{
 const open=vi.fn();show([swimmer('e1','Active')],vi.fn(),{onMarkClass:open});
 await userEvent.setup().click(screen.getByRole('button',{name:'Mark class 004201'}));expect(open).toHaveBeenCalledTimes(1);
 expect(screen.queryByRole('button',{name:/Take attendance|^Attendance$/})).not.toBeInTheDocument();
 expect(screen.getByRole('button',{name:'Print completed sheet for 004201'})).toBeVisible();expect(screen.getByRole('button',{name:'Print report cards for 004201'})).toBeVisible();
});
it('hides the class-level Mark button with no active swimmer or no handler, and disables it while busy',()=>{
 const {unmount}=render(<ResultsClassCard classId="c1" code="004201" title="Splash 1" instructor="Ana" lessonDates={[]} swimmers={[swimmer('e2','Left',{active:false})]} busy={false} onPrint={vi.fn()} onPrintReportCards={vi.fn()} onOpen={vi.fn()} onMark={vi.fn()} onMarkClass={vi.fn()} onAttendance={vi.fn()}/>);
 expect(screen.queryByRole('button',{name:/Mark class/})).not.toBeInTheDocument();unmount();
 show([swimmer('e1','Active')]);expect(screen.queryByRole('button',{name:/Mark class/})).not.toBeInTheDocument();
});
it('disables the class-level Mark button while busy',()=>{show([swimmer('e1','Active')],vi.fn(),{onMarkClass:vi.fn(),busy:true});expect(screen.getByRole('button',{name:'Mark class 004201'})).toBeDisabled();});
it('hides the Progress button and the inline attendance controls below 768px by class, and keeps them on desktop',()=>{
 show([swimmer('e1','Active')]);
 const progress=screen.getByRole('button',{name:'Open skill progress for Active'});expect(progress.className).toContain('max-md:hidden');
 expect(screen.getByLabelText('Lesson date for 004201').closest('label')!.className).toContain('max-md:hidden');
 expect(screen.getByRole('button',{name:'Mark Active'}).className).not.toContain('max-md:hidden');
});
