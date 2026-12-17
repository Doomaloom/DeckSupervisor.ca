import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { webcrypto } from 'node:crypto';
import { TabletHandoff } from './TabletHandoff';
const m = vi.hoisted(() => ({ clear: () => {}, lookup: vi.fn(), prepare: vi.fn(), store: vi.fn(), cancel: vi.fn(), start: vi.fn(), status: vi.fn(), confirm: vi.fn(), workspace: { isLocked:false, accountId:'sender', workspace:{}, onClear:(fn:()=>void)=>{m.clear=fn; return ()=>{};} } }));
vi.mock('../../../app/providers/PrivateWorkspaceContext',()=>({usePrivateWorkspace:()=>m.workspace}));
vi.mock('../../../lib/serverApi',()=>({sessionsApi:{lookupLinkAccount:m.lookup},handoffsApi:{prepare:m.prepare,storeContent:m.store,cancel:m.cancel,startTablet:m.start,tabletStatus:m.status,confirmTablet:m.confirm}}));
const pkg = {schemaVersion:1 as const,kind:'rec-tablet-classes' as const,datasetId:'dataset',instructor:'Pat',courses:[{sourceId:'course',name:'Splash',level:'Splash',startTime:'09:00',location:'Pool',lessonDates:['2026-09-01'],swimmers:[{sourceId:'swimmer',name:'Private Name',level:'Splash'}]}]};
const key = Buffer.from(Array.from({length:32},(_,i)=>i)).toString('base64');
const expires = () => new Date(Date.now()+30000).toISOString();
beforeEach(()=>{
 Object.defineProperty(globalThis,'crypto',{value:webcrypto,configurable:true});
 m.lookup.mockReset().mockResolvedValue({account:{id:'recipient',display_name:'Pat'}});
 m.prepare.mockReset().mockResolvedValue({handoff_id:'handoff',ref:'a'.repeat(64),content_key:key,expires_at:expires()});
 m.store.mockReset().mockResolvedValue(undefined); m.cancel.mockReset().mockResolvedValue(undefined);
 m.start.mockReset().mockResolvedValue({code:'123456',expires_at:expires(),server_path:'/api/tablet/'+'b'.repeat(64)}); m.status.mockReset().mockResolvedValue({pending:true,attempt_id:'attempt'}); m.confirm.mockReset().mockResolvedValue(undefined);
});
it('encrypts the reviewed package for the named recipient and clears the reference on lock',async()=>{
 const user=userEvent.setup(); render(<TabletHandoff sessionId="session" pkg={pkg} classIds={['class']} />);
 await user.type(screen.getByLabelText('Recipient email'),'pat@example.com'); await user.click(screen.getByRole('button',{name:'Look up recipient'}));
 await user.click(await screen.findByRole('button',{name:'Prepare encrypted package'}));
 await screen.findByText(/Handoff ID:/);
 expect(m.prepare).toHaveBeenCalledWith({session_id:'session',class_ids:['class'],recipient_account_id:'recipient',field_scope:'roster_names',kind:'device_package'});
 const ciphertext=m.store.mock.calls[0][1]; expect(ciphertext).not.toContain('Private Name');
 const bytes=Buffer.from(ciphertext,'base64'); const imported=await webcrypto.subtle.importKey('raw',Buffer.from(key,'base64'),'AES-GCM',false,['decrypt']);
 const plain=await webcrypto.subtle.decrypt({name:'AES-GCM',iv:bytes.subarray(0,12),additionalData:new TextEncoder().encode('handoff')},imported,bytes.subarray(12));
 expect(JSON.parse(new TextDecoder().decode(plain))).toEqual(pkg);
 act(()=>m.clear()); expect(screen.queryByText(/Handoff ID:/)).toBeNull();
});
it('requires a live waiting tablet and explicit recipient confirmation',async()=>{
 const user=userEvent.setup(); render(<TabletHandoff sessionId="session" pkg={null} classIds={[]} />);
 await user.type(screen.getByLabelText('Handoff ID'),'handoff'); await user.type(screen.getByLabelText('Handoff reference'),'a'.repeat(64));
 await user.click(screen.getByRole('button',{name:'Start tablet request'}));
 expect(await screen.findByText(/Tablet code:/)).toHaveTextContent('123456');
 expect(screen.getByText(/Share Server URL:/)).toHaveTextContent('/api/tablet/');
 await waitFor(()=>expect(screen.getByRole('button',{name:'Approve this tablet'})).toBeEnabled());
 expect(m.confirm).not.toHaveBeenCalled();
 await user.click(screen.getByRole('button',{name:'Approve this tablet'}));
 expect(m.confirm).toHaveBeenCalledWith('handoff','attempt');
 expect(await screen.findByRole('status')).toHaveTextContent('approved');
 expect(screen.queryByText(/Tablet code:/)).toBeNull();
});
it('does not approve a request that is not waiting and clears codes on lock',async()=>{
 m.status.mockResolvedValue({pending:false,attempt_id:''}); const user=userEvent.setup(); render(<TabletHandoff sessionId="session" pkg={null} classIds={[]} />);
 await user.type(screen.getByLabelText('Handoff ID'),'handoff'); await user.type(screen.getByLabelText('Handoff reference'),'a'.repeat(64)); await user.click(screen.getByRole('button',{name:'Start tablet request'}));
 const section=screen.getByLabelText('Tablet delivery'); expect(await within(section).findByRole('button',{name:'Approve this tablet'})).toBeDisabled();
 act(()=>m.clear()); expect(screen.queryByText(/Tablet code:/)).toBeNull(); expect(screen.queryByText(/Share Server URL:/)).toBeNull(); expect(m.confirm).not.toHaveBeenCalled();
});
it('cancels a late prepared handoff after the workspace locks',async()=>{
 let finish!: (value: {handoff_id:string;ref:string;content_key:string;expires_at:string})=>void;
 m.prepare.mockImplementation(()=>new Promise(resolve=>{finish=resolve;}));
 const user=userEvent.setup(); render(<TabletHandoff sessionId="session" pkg={pkg} classIds={['class']} />);
 await user.type(screen.getByLabelText('Recipient email'),'pat@example.com'); await user.click(screen.getByRole('button',{name:'Look up recipient'})); await user.click(await screen.findByRole('button',{name:'Prepare encrypted package'}));
 act(()=>m.clear()); await act(async()=>finish({handoff_id:'late',ref:'a'.repeat(64),content_key:key,expires_at:expires()}));
 expect(m.store).not.toHaveBeenCalled(); expect(m.cancel).toHaveBeenCalledWith('late'); expect(screen.queryByText(/Handoff ID:/)).toBeNull();
});
it('refuses an untrusted tablet server path',async()=>{
 m.start.mockResolvedValue({code:'123456',expires_at:expires(),server_path:'https://attacker.example/'});
 const user=userEvent.setup(); render(<TabletHandoff sessionId="session" pkg={null} classIds={[]} />);
 await user.type(screen.getByLabelText('Handoff ID'),'handoff'); await user.type(screen.getByLabelText('Handoff reference'),'a'.repeat(64)); await user.click(screen.getByRole('button',{name:'Start tablet request'}));
 expect(await screen.findByRole('status')).toHaveTextContent('address was invalid'); expect(screen.queryByText(/Tablet code:/)).toBeNull();
});

afterEach(() => { vi.useRealTimers(); });

it.each(['retry', 'lock'])('guards cancellation while pending and on %s', async mode => {
 const user = userEvent.setup();
 let reject!: () => void;
 m.cancel.mockImplementationOnce(() => new Promise((_, fail) => { reject = fail; }));
 render(<TabletHandoff sessionId="session" pkg={pkg} classIds={['class']} />);
 await user.type(screen.getByLabelText('Recipient email'), 'pat@example.com');
 await user.click(screen.getByText('Look up recipient'));
 await user.click(screen.getByText('Prepare encrypted package'));
 const cancel = await screen.findByText('Cancel handoff');
 await user.click(cancel);
 expect(cancel).toBeDisabled();
 await user.click(cancel);
 expect(m.cancel).toHaveBeenCalledTimes(1);
 if (mode === 'lock') act(() => m.clear());
 await act(async () => reject());
 if (mode === 'retry') {
  expect(screen.getByRole('alert')).toHaveTextContent('unconfirmed');
  expect(screen.getByText('handoff')).toBeVisible();
  await user.click(cancel);
  expect(m.cancel.mock.calls).toEqual([['handoff'], ['handoff']]);
 }
 expect(screen.queryByRole('alert')).toBeNull();
 expect(screen.queryByText('handoff')).toBeNull();
});

async function pair() {
 vi.useFakeTimers();
 render(<TabletHandoff sessionId="session" pkg={null} classIds={[]} />);
 fireEvent.change(screen.getByLabelText('Handoff ID'), {target:{value:'handoff'}});
 fireEvent.change(screen.getByLabelText('Handoff reference'), {target:{value:'a'.repeat(64)}});
 await act(async () => { fireEvent.click(screen.getByText('Start tablet request')); });
}

it('requires a fresh waiting attempt after a lost poll without starting again', async () => {
 m.status.mockResolvedValueOnce({pending:true, attempt_id:'first'}).mockRejectedValueOnce(new Error('offline'));
 await pair();
 const approve = screen.getByText('Approve this tablet');
 expect(approve).toBeEnabled();
 await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
 expect(approve).toBeDisabled();
 expect(screen.getByText('123456')).toBeVisible();
 await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
 expect(approve).toBeEnabled();
 await act(async () => { fireEvent.click(approve); });
 expect(m.confirm).toHaveBeenCalledWith('handoff','attempt');
 expect(m.start).toHaveBeenCalledTimes(1);
});

it('ends a missing issuance', async () => {
 m.status.mockRejectedValue(Object.assign(new Error(), {status:404}));
 await pair();
 expect(screen.getByRole('status')).toHaveTextContent('no longer available');
 expect(screen.queryByText('123456')).toBeNull();
});

it.each(['lock','expiry'])('ignores a stalled poll after %s', async mode => {
 let finish!: (result: unknown) => void;
 m.status.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
 await pair();
 expect(screen.getByText('123456')).toBeVisible();
 if (mode === 'lock') act(() => m.clear());
 else await act(async () => { await vi.advanceTimersByTimeAsync(31000); });
 expect(screen.queryByText('123456')).toBeNull();
 await act(async () => finish({pending:true, attempt_id:'late'}));
 expect(screen.queryByText('Approve this tablet')).toBeNull();
});
