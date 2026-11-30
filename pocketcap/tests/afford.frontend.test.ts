import { describe,it,expect } from 'vitest';
import { buildAffordContext,scrubAffordText } from '../src/app/afford.ts';
import { SYNTHETIC_SESSION_SNAPSHOT as snapshot } from '../src/engine/index.ts';
import { createAffordClient } from '../src/bff/index.ts';
describe('afford frontend boundary',()=>{
 it('projects bounded summary without transactions or identifiers',()=>{
  const c=buildAffordContext(snapshot,'2026-11-24T18:05:00Z',false,'sk-abcdefghijklmnop');
  expect(c.spendingNote).toBe(''); expect(c.upcomingBills.length).toBeLessThanOrEqual(30);
  expect(c).not.toHaveProperty('postedDebits');expect(c).not.toHaveProperty('accounts');
  expect(Number.isSafeInteger(c.safeToSpendMinor)).toBe(true);
  expect(scrubAffordText('4111 1111 1111 1111',1000)).toBe('');
 });
 it('sends BYOK headers to afford and rejects invalid output',async()=>{
  const client=createAffordClient({post:async(path,payload)=>{
   expect(path).toBe('/v1/afford');expect(payload.headers?.['x-user-ai-key']).toBe('test-key');
   return {status:200,body:{version:1,verdict:'YES'}};
  }},()=>({provider:'openai',key:'test-key'}),()=>false);
  await expect(client({version:1,provider:'openai',question:'€20',locale:'en',context:buildAffordContext(snapshot,'2026-11-24T18:05:00Z',false,'')},new AbortController().signal,false)).rejects.toThrow();
 });
});

import { vi } from 'vitest';
import { BrowserHarnessBridgeAdapter, PocketCapCheckoutSession, PocketCapShellController, startCheckoutShell } from '../src/shell/index.ts';
it('session consent is explicit, revocable and note-independent; a failed AI call answers on-device',async()=>{
 const client=vi.fn(async(_r: {context: {spendingNote:string}})=>{throw Error('offline');});
 const interpret=vi.fn(async()=>{throw Error('offline');});
 const controller=new PocketCapShellController({adapter:new BrowserHarnessBridgeAdapter()});
 const session=new PocketCapCheckoutSession(controller,{interpret:{client:interpret,credential:()=>({provider:'openai'}),enabled:true},afford:{client,note:()=> 'private note'}});
 await startCheckoutShell(controller,session);
 await session.submitTranscript('coffee €5'); expect(client).not.toHaveBeenCalled();
 session.setPurchaseConsent(true,false);
 await session.submitTranscript('coffee €5'); expect(client).toHaveBeenCalledTimes(1);
 expect(client.mock.calls[0]?.[0].context.spendingNote).toBe('');
 session.setPurchaseConsent(false,true);
 await session.submitTranscript('coffee'); expect(client).toHaveBeenCalledTimes(1);
 expect(session.getView().result?.decision).toBe('CLARIFY');
 const before=interpret.mock.calls.length;
 await session.submitTranscript('coffee €5 0x'+'a'.repeat(40));
 expect(interpret).toHaveBeenCalledTimes(before); expect(client).toHaveBeenCalledTimes(1);
});
it.each(['0x'+'a'.repeat(40),'EQ'+'a'.repeat(46),'0:'+'a'.repeat(64),'7'+'a'.repeat(43)])('rejects wallet address in every upstream text slot: %s',async(address)=>{
 expect(scrubAffordText(address,2000)).toBe('');
 const post=vi.fn(); const client=createAffordClient({post},()=>({provider:'openai',key:'x'}),()=>false);
 for(const field of ['question','note','bill','goal','limit']){
 const context=buildAffordContext(snapshot,'2026-11-24T18:05:00Z',false,'');
 if(field==='note')context.spendingNote=address;
 if(field==='bill')context.upcomingBills=[{name:address,dueDate:'2026-12-01',amountMinor:1}];
 if(field==='goal')context.goals=[{name:address,targetMinor:1,savedMinor:0}];
 if(field==='limit')context.limits=[{category:address,label:'x',covers:[],remainingMinor:1,period:'month'}];
 await expect(client({version:1,provider:'openai',question:field==='question'?address:'€5',locale:'en',context},new AbortController().signal,false)).rejects.toThrow();
 } expect(post).not.toHaveBeenCalled();
 expect(scrubAffordText('coffee groceries savings',2000)).toBe('coffee groceries savings');
});
it('revoking consent invalidates pending replies instead of relabeling an old result',async()=>{
 let release!: (r:any)=>void;
 const client=vi.fn(()=>new Promise<any>(resolve=>{release=resolve;}));
 const controller=new PocketCapShellController({adapter:new BrowserHarnessBridgeAdapter()});
 const session=new PocketCapCheckoutSession(controller,{interpret:{client:async()=>{throw Error('offline');},credential:()=>({provider:'openai'}),enabled:true},afford:{client,note:()=>''}});
 await startCheckoutShell(controller,session);
 session.setPurchaseConsent(true,false);
 const pending=session.submitTranscript('coffee €5');
 while(!client.mock.calls.length) await new Promise(r=>setTimeout(r,0));
 session.setPurchaseConsent(false,false);
 await session.submitTranscript('headphones €150');
 const current=JSON.stringify(session.getView());
 release({version:1,verdict:'YES',lensLine:'old answer',explanation:'old answer',parsedAmountMinor:500,itemLabel:'coffee',quotedPrice:null});
 await pending;
 expect(JSON.stringify(session.getView())).toBe(current);
 expect(current).not.toContain('old answer');
});

