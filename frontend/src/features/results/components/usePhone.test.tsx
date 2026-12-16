import {act,renderHook} from '@testing-library/react';
import {afterEach,describe,expect,it,vi} from 'vitest';
import {usePhone} from './usePhone';

const original=window.matchMedia;
afterEach(()=>{window.matchMedia=original;});

function fakeMatchMedia(matches:boolean){
 const listeners=new Set<()=>void>();const queries:string[]=[];const state={matches};
 const mm=vi.fn((query:string)=>{queries.push(query);return {get matches(){return state.matches},media:query,addEventListener:(_t:string,l:()=>void)=>{listeners.add(l)},removeEventListener:(_t:string,l:()=>void)=>{listeners.delete(l)}} as unknown as MediaQueryList;});
 window.matchMedia=mm as unknown as typeof window.matchMedia;
 return {queries,listeners,state};
}

describe('usePhone',()=>{
 it('asks for widths below 768px and reports the current match',()=>{
  const fake=fakeMatchMedia(true);
  const {result}=renderHook(()=>usePhone());
  expect(result.current).toBe(true);
  expect(new Set(fake.queries)).toEqual(new Set(['(max-width: 767.98px)']));
 });
 it('follows changes and removes its listener on unmount',()=>{
  const fake=fakeMatchMedia(false);
  const {result,unmount}=renderHook(()=>usePhone());
  expect(result.current).toBe(false);
  expect(fake.listeners.size).toBe(1);
  act(()=>{fake.state.matches=true;fake.listeners.forEach(l=>l());});
  expect(result.current).toBe(true);
  unmount();
  expect(fake.listeners.size).toBe(0);
 });
 it('is false where the browser cannot tell',()=>{
  (window as unknown as {matchMedia?:unknown}).matchMedia=undefined;
  const {result}=renderHook(()=>usePhone());
  expect(result.current).toBe(false);
 });
});
