import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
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
