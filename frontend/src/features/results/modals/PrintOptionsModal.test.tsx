import {render,screen,within} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {expect,it,vi} from 'vitest';
import {loadCardAlign} from '../printing/cardAlign';
import {PrintOptionsModal,defaultPrintChoices,type PrintTarget} from './PrintOptionsModal';

const student:PrintTarget={kind:'student',name:'Ana Student',details:'Splash 1 · 004201'},cls:PrintTarget={kind:'class',name:'Splash 1 : 16:00',details:'004201'},batch:PrintTarget={kind:'batch',name:'All classes (5)'};
const show=(target:PrintTarget,extra:Partial<Parameters<typeof PrintOptionsModal>[0]>={})=>{const onPrint=vi.fn(),onClose=vi.fn(),onChoices=vi.fn();render(<PrintOptionsModal target={target} onPrint={onPrint} onClose={onClose} onChoices={onChoices} {...extra}/>);return {onPrint,onClose,onChoices};};

it('offers only the Report Card tab for one student, with the whole-class note',()=>{
 show(student);
 expect(screen.getAllByRole('tab').map(t=>t.textContent)).toEqual(['Report Card']);expect(screen.queryByRole('tab',{name:'Attendance'})).not.toBeInTheDocument();
 expect(screen.getByText('Attendance sheets print for a whole class.')).toBeVisible();expect(screen.getByRole('heading',{name:'Ana Student'})).toBeVisible();
 expect(screen.getByRole('button',{name:'Print report card'})).toBeVisible();
});
it('offers both tabs for a class and for a batch, named by the target',()=>{
 const {unmount}=render(<PrintOptionsModal target={cls} onPrint={vi.fn()} onClose={vi.fn()}/>);
 expect(screen.getAllByRole('tab').map(t=>t.textContent)).toEqual(['Report Card','Attendance']);expect(screen.getByRole('heading',{name:'Splash 1 : 16:00'})).toBeVisible();expect(screen.queryByText('Attendance sheets print for a whole class.')).not.toBeInTheDocument();unmount();
 show(batch);expect(screen.getAllByRole('tab')).toHaveLength(2);expect(screen.getByRole('heading',{name:'All classes (5)'})).toBeVisible();expect(screen.getByRole('button',{name:'Print report cards'})).toBeVisible();
});
it('starts with the defaults on both tabs',async()=>{
 show(cls);
 expect(screen.getByLabelText('Front page')).toBeChecked();expect(screen.getByLabelText('Check marks')).toBeChecked();expect(screen.getByLabelText('Highlights for skills not yet achieved')).toBeChecked();expect(screen.getByLabelText('Report card paper')).toHaveValue('blank');
 await userEvent.setup().click(screen.getByRole('tab',{name:'Attendance'}));
 expect(screen.getByLabelText('Attendance',{selector:'input'})).toBeChecked();expect(screen.getByLabelText('Skill checks')).toBeChecked();expect(screen.getByLabelText('Highlights for skills not fully complete')).not.toBeChecked();expect(screen.getByLabelText('Completion and next level')).toBeChecked();
 expect(screen.getByRole('button',{name:'Print attendance sheet'})).toBeVisible();
});
it('passes the toggles of the report card tab to the print callback and reports them as the new choice',async()=>{
 const {onPrint,onChoices}=show(cls);const user=userEvent.setup();
 await user.click(screen.getByLabelText('Check marks'));await user.click(screen.getByLabelText('Highlights for skills not yet achieved'));await user.selectOptions(screen.getByLabelText('Report card paper'),'preprinted');
 await user.click(screen.getByRole('button',{name:'Print report cards'}));
 expect(onPrint).toHaveBeenCalledWith({...defaultPrintChoices,tab:'report',report:{paper:'preprinted',frontPage:true,checkMarks:false,highlight:false}});
 expect(onChoices).toHaveBeenLastCalledWith(expect.objectContaining({report:expect.objectContaining({paper:'preprinted'})}));
});
it('passes the toggles of the attendance tab to the print callback',async()=>{
 const {onPrint}=show(batch);const user=userEvent.setup();
 await user.click(screen.getByRole('tab',{name:'Attendance'}));await user.click(screen.getByLabelText('Highlights for skills not fully complete'));await user.click(screen.getByLabelText('Skill checks'));
 await user.click(screen.getByRole('button',{name:'Print attendance sheets'}));
 expect(onPrint).toHaveBeenCalledWith(expect.objectContaining({tab:'attendance',attendance:{attendance:true,skillChecks:false,highlights:true,completion:true}}));
});
it('explains where the name goes when the front page is left out',async()=>{
 show(student);const hint='Name, instructor, date and session are printed on the front page.';
 expect(screen.queryByText(hint)).not.toBeInTheDocument();
 await userEvent.setup().click(screen.getByLabelText('Front page'));expect(screen.getByText(hint)).toBeVisible();
});
it('starts from the remembered choices, shows the error, and closes with X, Escape and the backdrop',async()=>{
 const {onClose}=show(cls,{initial:{...defaultPrintChoices,tab:'attendance',attendance:{...defaultPrintChoices.attendance,highlights:true}},error:'Allow popups to print report cards.'});const user=userEvent.setup();
 expect(screen.getByRole('tab',{name:'Attendance'})).toHaveAttribute('aria-selected','true');expect(screen.getByLabelText('Highlights for skills not fully complete')).toBeChecked();
 expect(screen.getByRole('alert')).toHaveTextContent('Allow popups');
 await user.click(screen.getByRole('button',{name:'Close print options'}));await user.keyboard('{Escape}');await user.click(within(document.body).getByRole('presentation'));
 expect(onClose).toHaveBeenCalledTimes(3);
});
it('disables Print while busy',()=>{show(cls,{busy:true});expect(screen.getByRole('button',{name:'Print report cards'})).toBeDisabled();});
it('shows only the report card tab even when remembered choices were on Attendance and the target is one student',()=>{
 show(student,{initial:{...defaultPrintChoices,tab:'attendance'}});expect(screen.getByRole('tab',{name:'Report Card'})).toHaveAttribute('aria-selected','true');expect(screen.getByLabelText('Front page')).toBeVisible();
});
it('offers alignment adjustments only for pre-printed cards and keeps them on the device',async()=>{
 const store=new Map<string,string>();
 Object.defineProperty(window,'localStorage',{configurable:true,value:{getItem:(k:string)=>store.get(k)??null,setItem:(k:string,v:string)=>void store.set(k,v)}});
 show(cls);
 expect(screen.queryByText('Adjust alignment for this printer')).toBeNull();
 await userEvent.selectOptions(screen.getByLabelText('Report card paper'),'preprinted');
 await userEvent.click(screen.getByText('Adjust alignment for this printer'));
 const down=screen.getByLabelText(/Front page: move down/);
 await userEvent.clear(down);await userEvent.type(down,'1.5');
 expect(loadCardAlign()).toEqual({frontX:0,frontY:1.5,insideX:0,insideY:0,stretch:100});
 await userEvent.click(screen.getByRole('button',{name:'Reset alignment'}));
 expect(loadCardAlign()).toEqual({frontX:0,frontY:0,insideX:0,insideY:0,stretch:100});
});
