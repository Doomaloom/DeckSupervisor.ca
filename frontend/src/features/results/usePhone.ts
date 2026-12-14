import {useEffect,useState} from 'react';
/** The phone layout (below 768px, the `md` breakpoint); false where the browser cannot tell. */
export function usePhone(){
 const query='(max-width: 767.98px)',get=()=>typeof window!=='undefined'&&typeof window.matchMedia==='function'&&window.matchMedia(query).matches;
 const [phone,setPhone]=useState(get);
 useEffect(()=>{if(typeof window.matchMedia!=='function')return;const m=window.matchMedia(query),on=()=>setPhone(m.matches);on();m.addEventListener?.('change',on);return()=>m.removeEventListener?.('change',on)},[]);
 return phone;
}
