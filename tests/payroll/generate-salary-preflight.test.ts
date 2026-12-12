import * as taxYear from '../../lib/finance/payroll-tax-year';
import * as statutory from '../../lib/finance/ty2027-salary-withholding';
import * as taxRow from '../../lib/payroll/ty2027-withholding-row';
import * as projectionLoader from '../../lib/payroll/ty2027-projection-loader';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import ts from 'typescript';
import * as engine from '../../lib/payroll/canonical-engine';
import * as prior from '../../lib/payroll/prior-prepared-rate';
import * as overrides from '../../lib/payroll/workbook-base-overrides';
import * as receipt from '../../lib/payroll/refresh-receipt';
import * as paging from '../../lib/data/fetch-all';
import * as taxReview from '../../lib/payroll/draft-tax-review';

const src=readFileSync('app/(dashboard)/payroll/canonical-actions.ts','utf8');
const compiled=ts.transpileModule(src,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;
const day=(i:number,j:number)=>({guard_id:'guard-'+i,work_date:'2026-11-'+String(j+1).padStart(2,'0'),deployment_id:'deployment-'+i,attendance_record_id:'attendance-'+i+'-'+j,site_id:'site',client_id:'client',site_service_assignment_id:'post',monthly_salary:30000,normal_evidence_count:1,salary_payment_responsibility:'company',salary_source:'canonical_site_service_rate'});
function fixture(opts:{snapshotError?:boolean;controlMismatch?:boolean;foreign?:boolean;locked?:boolean;missingPage?:boolean;truncated?:boolean;repeated?:boolean;missingCount?:boolean;missingTax?:boolean;settled?:boolean;projectionError?:boolean;missingProjectionGuard?:boolean;malformedProjection?:boolean;emptyProjection?:boolean;guardedSuccess?:boolean;periodMonth?:number;skipAutomaticWithholding?:boolean}={}){
 const days=Array.from({length:296},(_,i)=>Array.from({length:i<35?27:26},(_,j)=>({...day(i,j),work_date:day(i,j).work_date.replace('2026-11-','2026-'+String(opts.periodMonth??11).padStart(2,'0')+'-')}))).flat().sort((a,b)=>a.work_date.localeCompare(b.work_date)||a.guard_id.localeCompare(b.guard_id));
 const prev=engine.calculateCanonicalPayroll({days}).rows.map(r=>({...r,id:'prior-'+r.guard_id,period_year:2026,period_month:10,monthly_salary:36000,source_flag:'system_generated'}));
 const current=prev.map(r=>({...r,income_tax_withheld:125,payroll_engine_payload:{...r.payroll_engine_payload,workbook_overrides:undefined}}));
 const calls:{name:string,args:any}[]=[];const revalidated:string[]=[];const projectionChunks:number[]=[];
 const client={
  from(table:string){
   const filters:Record<string,unknown>={};let selected='',range:[number,number]|undefined,ids:string[]|undefined,limit:number|undefined;
   const q:any={select(s:string){selected=s;return q},eq(k:string,v:unknown){filters[k]=v;return q},gte(){return q},lte(){return q},or(){return q},neq(){return q},order(){return q},in(_k:string,v:string[]){ids=v;if(table==='akss_salary_tax_projection_evidence')projectionChunks.push(v.length);return q},range(a:number,b:number){range=[a,b];return q},limit(n:number){limit=n;return q},maybeSingle(){return Promise.resolve(resolve(true))},then(ok:any,fail:any){return Promise.resolve(resolve(false)).then(ok,fail)}};
   function resolve(single:boolean):any{
    let data:any;
    switch(table){
     case 'profiles':data={company_id:opts.foreign?'other':'akss',is_active:true};break;
     case 'v_payable_guard_day':data=days;break;
     case 'income_tax_slabs':data=opts.missingTax?[]:statutory.TY2027_SALARY_SLABS.map(s=>({...s,effective_from:'2026-07-01',effective_to:'2027-06-30'}));break;
     case 'akss_salary_tax_projection_evidence':data=opts.emptyProjection?[]:prev.filter((r,i)=>!(opts.missingProjectionGuard&&i===0)).map((r,i)=>{const current=Math.round(36000/30*r.working_days/10)*10;return {company_id:'akss',period_year:2026,period_month:11,guard_id:r.guard_id,monthly_salary:36000,payment_date:'2026-12-01',current_gross:current,current_taxable_salary:opts.malformedProjection&&i===0?null:current,paid_taxable_ytd:144000,remaining_taxable_salary:252000,prior_tax_withheld:0,other_head_withholding:0,documented_tax_credits:0,estimated_total_taxable_income:144000+current+252000,salaried_regime_confirmed:true,source_reference:'SYNTHETIC-TEST-ONLY payroll projection'}}).filter(r=>!ids||ids.includes(r.guard_id));break;
     case 'advances':case 'uniform_issuance':case 'site_service_assignments':data=[];break;
     case 'guards':data=(ids??[]).map(id=>({id}));break;
     case 'payroll_batches':data=selected.includes('period_year')?{id:'prior-batch',period_year:2026,period_month:10}:{id:'current-batch',status:opts.locked?'locked':'exceptions'};break;
     case 'payroll_records':
      if(selected==='id')data=opts.locked||opts.settled?[{id:'protected'}]:[];
      else if(filters.payroll_batch_id==='prior-batch')data=prev;
      else data=current;
      break;
     default:throw Error('Unexpected table '+table);
    }
    if(opts.projectionError&&table==='akss_salary_tax_projection_evidence')return {data:null,error:{message:'candidate source relation unavailable'}};
    const count=Array.isArray(data)?data.length:null;
    if(range&&Array.isArray(data))data=data.slice(range[0],range[1]+1);
    if(table==='v_payable_guard_day'&&range?.[0]===1000){if(opts.truncated)data=data.slice(0,500);if(opts.repeated)data=days.slice(0,1000);}
    if(limit&&Array.isArray(data))data=data.slice(0,limit);
    if(opts.missingPage&&table==='v_payable_guard_day'&&range?.[0]===1000)return {data:null,error:{message:'fixture timeout'}};
    return {data:single?(Array.isArray(data)?data[0]??null:data):data,error:null,count:opts.missingCount?null:count};
   }return q;
  },
  async rpc(name:string,args:any){calls.push({name,args});
   if(name==='generate_akss_guarded_tax_draft')return {data:opts.guardedSuccess?{ok:true,contract:'akss-tax-draft-v1',batch_id:'current-batch',status:'exceptions',tax_review_rows:args.p_rows.filter((r:any)=>r.payroll_engine_payload.tax_withholding_status==='unresolved_missing_schedule').length}:{ok:false,contract:'akss-tax-draft-v1',reason:'safeguards_unavailable'},error:null};
   if(name==='replace_payroll_snapshot_transaction')return opts.snapshotError?{data:null,error:{message:'fixture write outcome unknown'}}:{data:{ok:true,batch_id:'current-batch'},error:null};
   if(name==='refresh_payroll_batch_controls')return {data:{ok:true,batch_id:opts.controlMismatch?'wrong-batch':'current-batch',status:'exceptions'},error:null};
   throw Error('Unexpected RPC '+name);
  }
 };
 const modules:Record<string,unknown>={'next/cache':{revalidatePath:(p:string)=>revalidated.push(p)},'@/lib/supabase/server':{createAdminClient:()=>client,createClient:()=>client},'@/lib/server/finance-permissions':{requireModuleWrite:async()=>({ok:true,user:{id:'operator'},companyId:'akss'})},'@/lib/data/fetch-all':paging,'@/lib/payroll/canonical-engine':engine,'@/lib/payroll/prior-prepared-rate':prior,'@/lib/payroll/workbook-base-overrides':overrides,'@/lib/payroll/refresh-receipt':receipt,'@/lib/payroll/draft-tax-review':taxReview,'@/lib/finance/payroll-tax-year':taxYear,'@/lib/finance/ty2027-salary-withholding':statutory,'@/lib/payroll/ty2027-withholding-row':taxRow,'@/lib/payroll/ty2027-projection-loader':projectionLoader};
 const m={exports:{} as {generateCalculatedPayroll:(form:FormData)=>Promise<receipt.PayrollRefreshReceipt>}};
 new Function('module','exports','require',compiled)(m,m.exports,(key:string)=>{if(!(key in modules))throw Error(key);return modules[key]});
 const form=new FormData();form.set('year','2026');form.set('month',String(opts.periodMonth??11));
 if (!opts.skipAutomaticWithholding) form.set('automatic_withholding','on');
 return {run:()=>m.exports.generateCalculatedPayroll(form),calls,revalidated,projectionChunks};
}
test('strict server action preserves normal November-sized generation when synthetic tax policy is configured',async()=>{
 const f=fixture();const result=await f.run();assert.equal(result.status,'refreshed');assert.match(result.message,/Payroll refreshed/);
 assert.deepEqual(f.calls.map(c=>c.name),['replace_payroll_snapshot_transaction','refresh_payroll_batch_controls']);
 const rows=f.calls[0].args.p_rows;assert.equal(rows.length,296);assert.equal(rows.reduce((n:number,r:any)=>n+r.working_days,0),7731);
 assert.ok(rows.every((r:any)=>r.monthly_salary===36000&&r.income_tax_withheld===0&&r.payroll_engine_payload.tax_withholding_status==='confirmed_zero'));
 assert.equal(f.calls[1].args.p_batch_id,'current-batch');assert.ok(f.revalidated.includes('/payroll'));assert.deepEqual(f.projectionChunks,[200,96]);
});
test('November can refresh without slab calculation or projection evidence when the option is unchecked', async () => {
 const f = fixture({ skipAutomaticWithholding: true, missingTax: true, projectionError: true });
 const result = await f.run();
 assert.equal(result.status, 'refreshed');
 const snapshot = f.calls.find(call => call.name === 'replace_payroll_snapshot_transaction');
 assert.ok(snapshot);
 assert.ok(snapshot.args.p_rows.every((row: any) => row.income_tax_withheld === 125 &&
   row.payroll_engine_payload.tax_withholding_status === 'not_calculated'));
 assert.ok(snapshot.args.p_rows.every((row: any) => row.calculation_review_status !== 'tax_review'));
});
test('incomplete data, foreign company and finalized batches never call payroll writers',async()=>{
 for(const opts of [{missingPage:true},{truncated:true},{repeated:true},{missingCount:true},{foreign:true},{locked:true},{settled:true}]){const f=fixture(opts);assert.equal((await f.run()).status,'not_started');assert.equal(f.calls.length,0);}
});
test('unknown write outcome never retries and wrong control receipt never reports generation complete',async()=>{
 const a=fixture({snapshotError:true});assert.equal((await a.run()).status,'unconfirmed');assert.equal(a.calls.length,1);
 const b=fixture({controlMismatch:true});assert.equal((await b.run()).status,'partial');assert.equal(b.calls.length,2);assert.ok(b.revalidated.includes('/payroll'));
});

test('empty governed evidence source remains guarded without blanket sign-off',async()=>{
 const f=fixture({emptyProjection:true,guardedSuccess:true});const result=await f.run();
 assert.equal(result.status,'refreshed');
 assert.deepEqual(f.projectionChunks,[200,96]);
 assert.deepEqual(f.calls.map(c=>c.name),['generate_akss_guarded_tax_draft']);
 const rows=f.calls[0].args.p_rows;
 assert.equal(rows.length,296);
 assert.ok(rows.every((r:any)=>r.income_tax_withheld===125&&r.human_review_required&&r.payroll_engine_payload.tax_withholding_status==='unresolved_missing_schedule'));
});test('missing individual synthetic projection is never zero-filled and no legacy writer runs',async()=>{
 const f=fixture({missingProjectionGuard:true,guardedSuccess:true});const result=await f.run();
 assert.equal(result.status,'refreshed');
 assert.deepEqual(f.calls.map(c=>c.name),['generate_akss_guarded_tax_draft']);
 const rows=f.calls[0].args.p_rows;
 const unresolved=rows.find((r:any)=>r.guard_id==='guard-0');
 assert.equal(unresolved.income_tax_withheld,125);
 assert.equal(unresolved.payroll_engine_payload.tax_withholding_status,'unresolved_missing_schedule');
 assert.equal(unresolved.human_review_required,true);
 assert.equal(rows.filter((r:any)=>r.payroll_engine_payload.tax_withholding_status==='confirmed_zero').length,295);
});
test('unavailable source blocks before writes; malformed individual evidence affects only that guard',async()=>{
 for(const opts of [{projectionError:true}]){
  const f=fixture(opts);const result=await f.run();
  assert.equal(result.status,'not_started');assert.equal(f.calls.length,0);
 }
 const f=fixture({malformedProjection:true,guardedSuccess:true});
 assert.equal((await f.run()).status,'refreshed');
 assert.equal(f.calls[0].args.p_rows.filter((r:any)=>r.payroll_engine_payload.tax_withholding_status==='unresolved_missing_schedule').length,1);
});test('missing tax with unavailable guards reports explicit hold and never calls legacy writer',async()=>{
 const f=fixture({missingTax:true});const r=await f.run();
 assert.equal(r.status,'not_started');assert.match(r.message,/required database safeguards/);
 assert.match(r.message,/Existing payroll was not changed/);assert.deepEqual(f.calls.map(c=>c.name),['generate_akss_guarded_tax_draft']);
});


test('shared FY slab seed cannot silently clear October or December payroll',async()=>{
 for(const periodMonth of [10,12]){
  const f=fixture({periodMonth});const result=await f.run();
  assert.equal(result.status,'not_started');
  assert.deepEqual(f.projectionChunks,[]);
  assert.deepEqual(f.calls.map(c=>c.name),['generate_akss_guarded_tax_draft']);
  assert.ok(f.calls[0].args.p_rows.every((r:any)=>r.income_tax_withheld===125&&r.payroll_engine_payload.tax_withholding_status==='unresolved_missing_schedule'));
 }
});
