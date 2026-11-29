import { describe,it,expect,vi,afterEach } from 'vitest';
import { validateAfford, validateAffordReply, explicitPrice, enforceAfford, type AffordRequest, type AffordReply } from '../src/afford.ts';
const request:AffordRequest={version:1,provider:'openrouter',question:'Can I buy coffee for €5?',locale:'en',context:{homeCurrency:'EUR',source:'sample',safeToSpendMinor:1000,dailyAllowanceMinor:100,daysUntilPayday:5,paydayDate:'2026-07-01',upcomingBills:[],goals:[],limits:[],spendingNote:''}};
const reply:AffordReply={version:1,verdict:'YES',lensLine:'Within budget',explanation:'This fits your available budget.',parsedAmountMinor:500,itemLabel:'coffee'};
describe('afford boundary',()=>{
 it('accepts exact live and sample shapes',()=>{expect(validateAfford(request,{provider:'openrouter'})).toEqual(request);expect(validateAfford({...request,context:{...request.context,source:'live'}},{provider:'openrouter'})).not.toBeNull();});
 it('rejects unknown keys, secrets, impossible dates and oversized arrays',()=>{
  for(const value of [{...request,extra:true},{...request,question:'sk-abcdefghijk'},{...request,context:{...request.context,paydayDate:'2026-02-30'}},{...request,context:{...request.context,goals:Array(21).fill({name:'x',targetMinor:1,savedMinor:0})}}])expect(validateAfford(value,{provider:'openrouter'})).toBeNull();
 });
 it('requires one explicit home currency price',()=>{expect(explicitPrice('€5','EUR')).toBe(500);for(const q of ['coffee','$5','€5 or €6','about five'])expect(explicitPrice(q,'EUR')).toBeNull();});
 it('clarifies unknown or mismatched price, vetoes overspend and preserves model NO',()=>{
  expect(enforceAfford({...request,question:'coffee'},reply).verdict).toBe('CLARIFY');
  expect(enforceAfford(request,{...reply,parsedAmountMinor:600}).verdict).toBe('CLARIFY');
  expect(enforceAfford({...request,context:{...request.context,safeToSpendMinor:499}},reply).verdict).toBe('NO');
  expect(enforceAfford({...request,context:{...request.context,limits:[{category:'food',remainingMinor:499,period:'week'}]}},reply).verdict).toBe('NO');
  expect(enforceAfford(request,{...reply,verdict:'NO'}).verdict).toBe('NO');
 });
 it('rejects unsafe or oversized output and extra keys',()=>{expect(validateAffordReply(reply)).toEqual(reply);for(const r of [{...reply,lensLine:'x'.repeat(43)},{...reply,extra:1},{...reply,explanation:'password=abc'}])expect(validateAffordReply(r)).toBeNull();});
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
 expect(f.mock.calls[0]?.[1]).toMatchObject({redirect:'manual'});
 const hosted=makeEnv({OPENAI_API_KEY:undefined,OPENROUTER_API_KEY:`sk-or-v1-${'b'.repeat(64)}`,PLAN_GATE:'0',capAllowed:false});
 expect((await worker.fetch(post('/v1/afford',request),hosted)).status).toBe(429);
});
it.each(['0x'+'a'.repeat(40),'EQ'+'a'.repeat(46),'0:'+'a'.repeat(64),'7'+'a'.repeat(43)])('rejects address-bearing upstream fields %s',async(address)=>{
 const fetch=vi.spyOn(globalThis,'fetch');
 for(const field of ['question','note','bill','goal','limit']){
 const r=structuredClone(request);
 if(field==='question')r.question=address;
 if(field==='note')r.context.spendingNote=address;
 if(field==='bill')r.context.upcomingBills=[{name:address,dueDate:'2026-12-01',amountMinor:1}];
 if(field==='goal')r.context.goals=[{name:address,targetMinor:1,savedMinor:0}];
 if(field==='limit')r.context.limits=[{category:address,remainingMinor:1,period:'month'}];
 expect(validateAfford(r,{provider:'openrouter'})).toBeNull();
 const res=await worker.fetch(post('/v1/afford',r,{'x-user-ai-provider':'openrouter','x-user-ai-key':`sk-or-v1-${'a'.repeat(64)}`}),makeEnv());
 expect(res.status).not.toBe(200);
 } expect(fetch).not.toHaveBeenCalled();
});
