import { describe,it,expect,vi,afterEach } from 'vitest';
import { SYNTHETIC_SESSION_SNAPSHOT as appSample } from '../../pocketcap/src/engine/index.ts';
import { AFFORD_SAMPLE_NAMES, isSampleProfile, validateAfford, validateAffordReply, extractAffordJson, fxForModel, mentionsForeignCurrency, AFFORD_SYSTEM_PROMPT, type AffordRequest, type AffordReply } from '../src/afford.ts';
import { OPENROUTER_AFFORD_MODEL, OPENROUTER_MODEL } from '../src/shared/providers.mjs';
const request:AffordRequest={version:1,provider:'openrouter',question:'Can I buy coffee for €5?',locale:'en',context:{homeCurrency:'EUR',source:'sample',safeToSpendMinor:1000,dailyAllowanceMinor:100,daysUntilPayday:5,paydayDate:'2026-07-01',upcomingBills:[],goals:[],limits:[],itemCategory:null,spendingNote:''}};
const reply:AffordReply={version:1,verdict:'YES',lensLine:'Within budget',explanation:'This fits your available budget.',parsedAmountMinor:500,itemLabel:'coffee',quotedPrice:null};
describe('afford boundary',()=>{
 it('accepts exact live and sample shapes',()=>{expect(validateAfford(request,{provider:'openrouter'})).toEqual(request);expect(validateAfford({...request,context:{...request.context,source:'live'}},{provider:'openrouter'})).not.toBeNull();});
 it('rejects unknown keys, secrets, impossible dates and oversized arrays',()=>{
  for(const value of [{...request,extra:true},{...request,question:'sk-abcdefghijk'},{...request,context:{...request.context,paydayDate:'2026-02-30'}},{...request,context:{...request.context,goals:Array(21).fill({name:'x',targetMinor:1,savedMinor:0})}}])expect(validateAfford(value,{provider:'openrouter'})).toBeNull();
 });
 it('rejects unsafe or oversized output and extra keys',()=>{expect(validateAffordReply(reply)).toEqual(reply);for(const r of [{...reply,lensLine:'x'.repeat(43)},{...reply,extra:1},{...reply,explanation:'password=abc'},{...reply,quotedPrice:undefined},{...reply,quotedPrice:'x'.repeat(25)},{...reply,quotedPrice:'  '},{...reply,quotedPrice:5}])expect(validateAffordReply(r)).toBeNull();expect(validateAffordReply({...reply,quotedPrice:'$150'})).toMatchObject({quotedPrice:'$150'});});
});

import worker from '../src/index.ts';
import { makeEnv, post } from './helpers.ts';
afterEach(()=>vi.restoreAllMocks());
it('route bounds body and requires origin, credentials, rate gate and hosted plan',async()=>{
 const env=makeEnv({OPENAI_API_KEY:undefined,OPENROUTER_API_KEY:undefined});
 expect((await worker.fetch(post('/v1/afford',request),env)).status).toBe(401);
 const headers={'x-user-ai-provider':'openrouter','x-user-ai-key':`sk-or-v1-${'a'.repeat(64)}`};
 expect((await worker.fetch(post('/v1/afford',{...request,question:'x'.repeat(17000)},headers),env)).status).toBe(413);
 const f=vi.spyOn(globalThis,'fetch').mockResolvedValue(Response.json({choices:[{message:{content:JSON.stringify(reply)}}]}));
 const res=await worker.fetch(post('/v1/afford',request,headers),env);
 expect(res.status).toBe(200);expect(await res.json()).toEqual(reply);
 expect(JSON.parse(String(f.mock.calls[0]?.[1]?.body)).model).toBe(OPENROUTER_AFFORD_MODEL);
 expect(OPENROUTER_AFFORD_MODEL).toBe('openai/gpt-6.1-terra');expect(OPENROUTER_MODEL).toBe('openai/gpt-6-luna');
 expect(f.mock.calls[0]?.[1]).toMatchObject({redirect:'manual'});
 const hosted=makeEnv({OPENAI_API_KEY:undefined,OPENROUTER_API_KEY:`sk-or-v1-${'b'.repeat(64)}`,PLAN_GATE:'0',capAllowed:false});
 expect((await worker.fetch(post('/v1/afford',request),hosted)).status).toBe(429);
});
it.each(['0x'+'a'.repeat(40),'EQ'+'a'.repeat(46),'0:'+'a'.repeat(64),'7'+'a'.repeat(43)])('rejects address-bearing upstream fields %s',async(address)=>{
 const fetch=vi.spyOn(globalThis,'fetch');
 for(const field of ['question','note','bill','goal','limit','limitlabel','covers']){
 const r=structuredClone(request);
 if(field==='question')r.question=address;
 if(field==='note')r.context.spendingNote=address;
 if(field==='bill')r.context.upcomingBills=[{name:address,dueDate:'2026-12-01',amountMinor:1}];
 if(field==='goal')r.context.goals=[{name:address,targetMinor:1,savedMinor:0}];
 if(field==='limit')r.context.limits=[{category:address,label:'x',covers:[],remainingMinor:1,period:'month'}];
 if(field==='limitlabel')r.context.limits=[{category:'dining',label:address,covers:[],remainingMinor:1,period:'month'}];
 if(field==='covers')r.context.limits=[{category:'dining',label:'Dining',covers:[address],remainingMinor:1,period:'month'}];
 expect(validateAfford(r,{provider:'openrouter'})).toBeNull();
 const res=await worker.fetch(post('/v1/afford',r,{'x-user-ai-provider':'openrouter','x-user-ai-key':`sk-or-v1-${'a'.repeat(64)}`}),makeEnv());
 expect(res.status).not.toBe(200);
 } expect(fetch).not.toHaveBeenCalled();
});

const orHeaders={'x-user-ai-provider':'openrouter','x-user-ai-key':`sk-or-v1-${'a'.repeat(64)}`};
const hostedEnv=(over={})=>makeEnv({OPENAI_API_KEY:undefined,OPENROUTER_API_KEY:`sk-or-v1-${'b'.repeat(64)}`,PLAN_GATE:'1',STRIPE_SECRET_KEY:'sk_test_abcdefgh12345678',STRIPE_PRICE_ID:'price_1ABCdef23',STRIPE_MODE:'test',...over});
describe('AI decides: no deterministic override',()=>{
 afterEach(()=>vi.restoreAllMocks());
 it('returns a YES that is over safe-to-spend unchanged, and a spelled-out price works',async()=>{
  const r={...request,question:'can I buy shoes for seventy five euros',context:{...request.context,safeToSpendMinor:100}};
  const yes={...reply,parsedAmountMinor:7500,itemLabel:'shoes'};
  vi.spyOn(globalThis,'fetch').mockResolvedValue(Response.json({choices:[{message:{content:JSON.stringify(yes)}}]}));
  const res=await worker.fetch(post('/v1/afford',r,orHeaders),makeEnv());
  expect(res.status).toBe(200);expect(await res.json()).toEqual(yes);
 });
 it('accepts a fenced or text-wrapped single JSON object (all providers) and rejects two objects',async()=>{
  expect(extractAffordJson('```json\n'+JSON.stringify(reply)+'\n```')).toEqual(reply);
  expect(extractAffordJson('Here you go: '+JSON.stringify(reply)+' Hope that helps')).toEqual(reply);
  expect(extractAffordJson(JSON.stringify({...reply,explanation:'a } brace "in" string'}))).toMatchObject({explanation:'a } brace "in" string'});
  expect(()=>extractAffordJson(JSON.stringify(reply)+' '+JSON.stringify(reply))).toThrow();
  expect(()=>extractAffordJson('no json')).toThrow();
  const fenced='```json\n'+JSON.stringify(reply)+'\n```';
  vi.spyOn(globalThis,'fetch').mockResolvedValue(Response.json({content:[{type:'text',text:fenced}]}));
  const res=await worker.fetch(post('/v1/afford',{...request,provider:'anthropic'},{'x-user-ai-provider':'anthropic','x-user-ai-key':`sk-ant-api03-${'a'.repeat(40)}`}),makeEnv());
  expect(res.status).toBe(200);expect(await res.json()).toEqual(reply);
 });
 it('an invalid reply is a 502 (the app then falls back to the engine)',async()=>{
  vi.spyOn(globalThis,'fetch').mockResolvedValue(Response.json({choices:[{message:{content:JSON.stringify({...reply,quotedPrice:undefined})}}]}));
  expect((await worker.fetch(post('/v1/afford',request,orHeaders),makeEnv())).status).toBe(502);
 });
});
describe('FX in the model context',()=>{
 afterEach(()=>vi.restoreAllMocks());
 const rates={base:'EUR' as const,asOfDate:'2026-07-01',publishedAtIso:'x',fetchedAtIso:'x',rates:{EUR:'1' as const,USD:'1.08',GBP:'0.85'}};
 it('converts rates to home-currency value per foreign unit',()=>{
  const eur=fxForModel(rates,'EUR');expect(eur.homeValueOfOne).toEqual({USD:'0.925926',GBP:'1.176471'});
  const usd=fxForModel(rates,'USD');expect(usd.homeValueOfOne.EUR).toBe('1.080000');expect(usd.homeValueOfOne.USD).toBeUndefined();
 });
 it('detects a foreign currency mention only',()=>{
  expect(mentionsForeignCurrency('headphones for $150','EUR')).toBe(true);
  expect(mentionsForeignCurrency('shoes for 80 pounds','EUR')).toBe(true);
  expect(mentionsForeignCurrency('coffee for €5','EUR')).toBe(false);
  expect(mentionsForeignCurrency('coffee for five euros','EUR')).toBe(false);
 });
 it('the prompt carries the FX and quotedPrice instructions',()=>{expect(AFFORD_SYSTEM_PROMPT).toMatch(/exchangeRates/);expect(AFFORD_SYSTEM_PROMPT).toMatch(/quotedPrice/);expect(AFFORD_SYSTEM_PROMPT).toMatch(/CLARIFY/);});
 it('sends current rates in the user message for a $ question, and null when the rates fail',async()=>{
  const ecb=`<?xml version="1.0" encoding="UTF-8"?><gesmes:Envelope xmlns:gesmes="http://www.gesmes.org/xml/2002-08-01" xmlns="http://www.ecb.int/vocabulary/2002-08-01/eurofxref"><gesmes:subject>x</gesmes:subject><Cube><Cube time="${new Date().toISOString().slice(0,10)}"><Cube currency="USD" rate="1.08"/><Cube currency="GBP" rate="0.85"/></Cube></Cube></gesmes:Envelope>`;
  const model={...reply,verdict:'NO' as const,lensLine:'NO · $150 ≈ €139',parsedAmountMinor:13889,quotedPrice:'$150'};
  const f=vi.spyOn(globalThis,'fetch').mockImplementation(async(u)=>String(u).includes('ecb.europa.eu')?new Response(ecb):Response.json({choices:[{message:{content:JSON.stringify(model)}}]}));
  const res=await worker.fetch(post('/v1/afford',{...request,question:'headphones for $150'},orHeaders),makeEnv());
  expect(res.status).toBe(200);expect(await res.json()).toEqual(model);
  const call=f.mock.calls.find(c=>String(c[0]).includes('openrouter'))!;
  const msg=JSON.parse(String(call[1]?.body)).messages[1].content;
  expect(JSON.parse(msg).exchangeRates).toEqual({asOfDate:expect.any(String),homeCurrency:'EUR',homeValueOfOne:{USD:'0.925926',GBP:'1.176471'}});
  f.mockReset();
  f.mockImplementation(async(u)=>String(u).includes('ecb.europa.eu')?new Response('nope',{status:500}):Response.json({choices:[{message:{content:JSON.stringify(reply)}}]}));
  await worker.fetch(post('/v1/afford',{...request,question:'headphones for $151'},orHeaders),makeEnv());
  const call2=f.mock.calls.find(c=>String(c[0]).includes('openrouter'))!;
  expect(JSON.parse(JSON.parse(String(call2[1]?.body)).messages[1].content).exchangeRates).toBeNull();
 });
});
 
// The same table runs against the app's validateAffordReplyClient (pocketcap/tests/afford.ai-first.test.ts): both must agree.
describe('shared reply rule',()=>{
 const base=reply as unknown as Record<string,unknown>;
 const table:[string,Record<string,unknown>,boolean][]=[
  ['valid',{},true],['newline in explanation',{explanation:'a\nb'},false],['tab in lensLine',{lensLine:'NO\t€5'},false],
  ['empty itemLabel',{itemLabel:''},false],['blank itemLabel',{itemLabel:'  '},false],['null itemLabel',{itemLabel:null},true],
  ['newline in itemLabel',{itemLabel:'a\nb'},false],['tab in quotedPrice',{quotedPrice:'$1\t'},false],['blank explanation',{explanation:' '},false],
 ];
 it.each(table)('%s',(_n,over,ok)=>{expect(validateAffordReply({...base,...over})!==null).toBe(ok);});
});
describe('quotedPrice needs the rates the server gave the model',()=>{
 afterEach(()=>vi.restoreAllMocks());
 it('a converted price without rates is a 502 (the app answers on-device)',async()=>{
  const { affordUpstream }=await import('../src/afford.ts');
  vi.spyOn(globalThis,'fetch').mockResolvedValue(Response.json({choices:[{message:{content:JSON.stringify({...reply,quotedPrice:'$150'})}}]}));
  expect((await affordUpstream(request,{provider:'openrouter',key:'k'},false,null)).status).toBe(502);
 });
});
describe('demo cap bypass',()=>{
 afterEach(()=>vi.restoreAllMocks());
 const calls:string[]=[];
 const env=(over={})=>{const e=hostedEnv(over);e.DAILY_CAP={idFromName:()=>({}),get:()=>({fetch:async(_u:string,init?:RequestInit)=>{const k=JSON.parse(String(init?.body)).kind;calls.push(k);return Response.json({allowed:true});}})} as unknown as DurableObjectNamespace;return e;};
 it('sample data without plan or key runs under the demo counter only',async()=>{
  calls.length=0;
  vi.spyOn(globalThis,'fetch').mockResolvedValue(Response.json({choices:[{message:{content:JSON.stringify(reply)}}]}));
  const res=await worker.fetch(post('/v1/afford',request),env());
  expect(res.status).toBe(200);expect(calls).toEqual(['demo']);
 });
 it('claimed sample data with personal names or a note is not the demo branch: 402 without a plan, no demo counter',async()=>{
  for(const ctx of [{spendingNote:'rent is due'},{upcomingBills:[{name:'My landlord',dueDate:'2026-12-01',amountMinor:1}]},{goals:[{name:'Trip to Japan',targetMinor:1,savedMinor:0}]},{limits:[{category:'vet bills',label:'Vet',covers:[],remainingMinor:1,period:'month' as const}]}]){
   calls.length=0;
   const f=vi.spyOn(globalThis,'fetch').mockResolvedValue(Response.json({}));
   const res=await worker.fetch(post('/v1/afford',{...request,context:{...request.context,...ctx}}),env());
   expect(res.status).toBe(402);expect(f).not.toHaveBeenCalled();expect(calls).not.toContain('demo');
   f.mockRestore();
  }
 });
 it('limit labels, covers and itemCategory are validated strictly',()=>{
  const ok={category:'dining',label:'Dining',covers:['coffee','lunch'],remainingMinor:100,period:'month' as const};
  const withCtx=(c:Record<string,unknown>)=>({...request,context:{...request.context,...c}});
  const v=(r:unknown)=>validateAfford(r,{provider:'openrouter'});
  expect(v(withCtx({limits:[ok],itemCategory:'electronics'}))).not.toBeNull();
  expect(v(withCtx({limits:[ok],itemCategory:null}))).not.toBeNull();
  const {label:_l,...noLabel}=ok;const {covers:_c,...noCovers}=ok;
  expect(v(withCtx({limits:[noLabel]}))).toBeNull();
  expect(v(withCtx({limits:[noCovers]}))).toBeNull();
  expect(v(withCtx({limits:[{...ok,extra:1}]}))).toBeNull();
  expect(v(withCtx({limits:[{...ok,covers:'coffee'}]}))).toBeNull();
  expect(v(withCtx({limits:[{...ok,covers:Array(9).fill('a')}]}))).toBeNull();
  expect(v(withCtx({limits:[{...ok,covers:[1]}]}))).toBeNull();
  expect(v(withCtx({limits:[{...ok,label:'x'.repeat(61)}]}))).toBeNull();
  const {itemCategory:_i,...noItem}=request.context as Record<string,unknown>;
  expect(v({...request,context:noItem})).toBeNull();
  for(const bad of [undefined,5,'',' ','Electronics','x'.repeat(61),'a b','0x'+'a'.repeat(40)])expect(v(withCtx({itemCategory:bad}))).toBeNull();
 });
 it('the prompt scopes a category limit to the matching category and itemCategory',()=>{
  expect(AFFORD_SYSTEM_PROMPT).toMatch(/applies ONLY when the purchase belongs to that category/);
  expect(AFFORD_SYSTEM_PROMPT).toMatch(/itemCategory/);
  expect(AFFORD_SYSTEM_PROMPT).toMatch(/unsure do NOT apply a category limit/);
 });
 it('the sample allowlist equals the app sample fixture',()=>{
  expect([...AFFORD_SAMPLE_NAMES.bills].sort()).toEqual(appSample.recurringBills.map(b=>b.label).sort());
  expect([...AFFORD_SAMPLE_NAMES.goals].sort()).toEqual(appSample.protectedGoals.map(g=>g.name).sort());
  expect([...AFFORD_SAMPLE_NAMES.limits].sort()).toEqual(appSample.categoryCaps.map(c=>c.categoryId).sort());
  expect(isSampleProfile({...request,context:{...request.context,upcomingBills:appSample.recurringBills.map(b=>({name:b.label,dueDate:'2026-12-01',amountMinor:1}))}})).toBe(true);
 });
 it('live data without a plan is still 402 and never reaches the model',async()=>{
  calls.length=0;
  const f=vi.spyOn(globalThis,'fetch').mockResolvedValue(Response.json({}));
  const res=await worker.fetch(post('/v1/afford',{...request,context:{...request.context,source:'live'}}),env());
  expect(res.status).toBe(402);expect(f).not.toHaveBeenCalled();expect(calls).not.toContain('demo');
 });
 it('the demo cap is separate and honours DEMO_AI_DAILY_CAP',async()=>{
  const f=vi.spyOn(globalThis,'fetch').mockResolvedValue(Response.json({}));
  const e=hostedEnv({capAllowed:false});
  expect((await worker.fetch(post('/v1/afford',request),e)).status).toBe(429);expect(f).not.toHaveBeenCalled();
 });
});
