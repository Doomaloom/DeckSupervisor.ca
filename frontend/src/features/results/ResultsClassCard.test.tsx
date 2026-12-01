import {render,screen} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {expect,it,vi} from 'vitest';
import {ResultsClassCard,type ClassCardSwimmer} from './ResultsClassCard';

const swimmer=(enrollmentId:string,name:string,over:Partial<ClassCardSwimmer>={}):ClassCardSwimmer=>({enrollmentId,name,active:true,present:0,absent:0,mastered:0,attendance:()=>'unmarked',...over});
const show=(swimmers:ClassCardSwimmer[],onMark:((id:string)=>void)|null=vi.fn())=>{render(<ResultsClassCard classId="c1" code="004201" title="Splash 1" instructor="Ana" lessonDates={['2026-09-04']} swimmers={swimmers} busy={false} onPrint={vi.fn()} onPrintReportCards={vi.fn()} onOpen={vi.fn()} onMark={onMark??undefined} onAttendance={vi.fn()}/>);return onMark;};

it('offers Mark only for active swimmers and reports how many active swimmers have marks',async()=>{
 const onMark=show([swimmer('e1','Active Marked',{hasMarks:true}),swimmer('e2','Active Blank'),swimmer('e3','Left Class',{active:false,hasMarks:true})]);
 expect(screen.getByRole('button',{name:'Mark report card for Active Marked'})).toBeVisible();expect(screen.getByRole('button',{name:'Mark report card for Active Blank'})).toBeVisible();
 expect(screen.queryByRole('button',{name:'Mark report card for Left Class'})).not.toBeInTheDocument();
 expect(screen.getByRole('button',{name:'Open skill progress for Left Class'})).toBeVisible();
 expect(screen.getByText('Report cards: 1 of 2 swimmers have marks')).toBeVisible();
 await userEvent.setup().click(screen.getByRole('button',{name:'Mark report card for Active Blank'}));expect(onMark).toHaveBeenCalledWith('e2');
});
it('shows no Mark button or report card line when marking is not wired',()=>{
 show([swimmer('e1','Active Marked')],null);
 expect(screen.queryByRole('button',{name:/Mark report card/})).not.toBeInTheDocument();expect(screen.queryByText(/Report cards:/)).not.toBeInTheDocument();
});
it('hides Mark for swimmers who cannot be marked, leaves them out of the count and says how many there are',()=>{
 show([swimmer('e1','Ready',{hasMarks:true}),swimmer('e2','Splash Private Kid',{unmarkable:true}),swimmer('e3','Unresolved student (abcdefgh)',{unmarkable:true}),swimmer('e4','Left Class',{active:false,unmarkable:true})]);
 expect(screen.getByRole('button',{name:'Mark report card for Ready'})).toBeVisible();
 expect(screen.queryByRole('button',{name:'Mark report card for Splash Private Kid'})).not.toBeInTheDocument();expect(screen.queryByRole('button',{name:/Mark report card for Unresolved/})).not.toBeInTheDocument();
 expect(screen.getByRole('button',{name:'Open skill progress for Splash Private Kid'})).toBeVisible();
 expect(screen.getByText('Report cards: 1 of 1 swimmers have marks · 2 without a report card')).toBeVisible();
});
it('keeps the plain report card line when everyone can be marked',()=>{
 show([swimmer('e1','A'),swimmer('e2','B')]);expect(screen.getByText('Report cards: 0 of 2 swimmers have marks')).toBeVisible();
});
