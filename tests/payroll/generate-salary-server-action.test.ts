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
import * as taxReview from '../../lib/payroll/draft-tax-review';
import * as paging from '../../lib/data/fetch-all';

const src=readFileSync('app/(dashboard)/payroll/canonical-actions.ts','utf8');
const compiled=ts.transpileModule(src,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;
const day=(i:number,j:number)=>({guard_id:'guard-'+i,work_date:'2026-11-'+String(j+1).padStart(2,'0'),deployment_id:'deployment-'+i,attendance_record_id:'attendance-'+i+'-'+j,site_id:'site',client_id:'client',site_service_assignment_id:'post',monthly_salary:30000,normal_evidence_count:1,salary_payment_responsibility:'company',salary_source:'canonical_site_service_rate'});
function fixture(opts:{snapshotError?:boolean;controlMismatch?:boolean;foreign?:boolean;locked?:boolean;missingPage?:boolean;truncated?:boolean;repeated?:boolean;missingCount?:boolean;missingGuardedRpc?:boolean;blockedGuardedRpc?:boolean}={}){
 const days=Array.from({length:296},(_,i)=>Array.from({length:i<35?27:26},(_,j)=>day(i,j))).flat().sort((a,b)=>a.work_date.localeCompare(b.work_date)||a.guard_id.localeCompare(b.guard_id));
 const prev=engine.calculateCanonicalPayroll({days}).rows.map(r=>({...r,id:'prior-'+r.guard_id,period_year:2026,period_month:10,monthly_salary:36000,source_flag:'system_generated'}));
 const current=prev.map(r=>({...r,income_tax_withheld:125,payroll_engine_payload:{...r.payroll_engine_payload,workbook_overrides:undefined}}));
 const calls:{name:string,args:any}[]=[];const revalidated:string[]=[];
 const client={
  from(table:string){
   const filters:Record<string,unknown>={};let selected='',range:[number,number]|undefined,ids:string[]|undefined,limit:number|undefined;
   const q:any={select(s:string){selected=s;return q},eq(k:string,v:unknown){filters[k]=v;return q},gte(){return q},lte(){return q},or(){return q},neq(){return q},order(){return q},in(_k:string,v:string[]){ids=v;return q},range(a:number,b:number){range=[a,b];return q},limit(n:number){limit=n;return q},maybeSingle(){return Promise.resolve(resolve(true))},then(ok:any,fail:any){return Promise.resolve(resolve(false)).then(ok,fail)}};
   function resolve(single:boolean):any{
    let data:any;
    switch(table){
     case 'profiles':data={company_id:opts.foreign?'other':'akss',is_active:true};break;
     case 'v_payable_guard_day':data=days;break;
     case 'advances':case 'uniform_issuance':case 'income_tax_slabs':case 'site_service_assignments':data=[];break;
     case 'guards':data=(ids??[]).map(id=>({id}));break;
     case 'payroll_batches':data=selected.includes('period_year')?{id:'prior-batch',period_year:2026,period_month:10}:{id:'current-batch',status:opts.locked?'locked':'exceptions'};break;
     case 'payroll_records':
      if(selected==='id')data=opts.locked?[{id:'locked'}]:[];
      else if(filters.payroll_batch_id==='prior-batch')data=prev;
      else data=current;
      break;
     default:throw Error('Unexpected table '+table);
    }
    const count=Array.isArray(data)?data.length:null;
    if(range&&Array.isArray(data))data=data.slice(range[0],range[1]+1);
    if(table==='v_payable_guard_day'&&range?.[0]===1000){if(opts.truncated)data=data.slice(0,500);if(opts.repeated)data=days.slice(0,1000);}
    if(limit&&Array.isArray(data))data=data.slice(0,limit);
    if(opts.missingPage&&table==='v_payable_guard_day'&&range?.[0]===1000)return {data:null,error:{message:'fixture timeout'}};
    return {data:single?(Array.isArray(data)?data[0]??null:data):data,error:null,count:opts.missingCount?null:count};
   }return q;
  },
  async rpc(name:string,args:any){calls.push({name,args});
   if(name==='generate_akss_guarded_tax_draft'){
    if(opts.missingGuardedRpc)return {data:null,error:{code:'PGRST202'}};
    if(opts.blockedGuardedRpc)return {data:{ok:false,contract:'akss-tax-draft-v1',reason:'safeguards_unavailable'},error:null};
    return opts.snapshotError?{data:null,error:{message:'fixture write outcome unknown'}}:{data:{ok:true,contract:'akss-tax-draft-v1',batch_id:'current-batch',status:'exceptions',tax_review_rows:opts.controlMismatch?295:296},error:null};
   }
   if(name==='replace_payroll_snapshot_transaction')return opts.snapshotError?{data:null,error:{message:'fixture write outcome unknown'}}:{data:{ok:true,batch_id:'current-batch'},error:null};
   if(name==='refresh_payroll_batch_controls')return {data:{ok:true,batch_id:opts.controlMismatch?'wrong-batch':'current-batch',status:'exceptions'},error:null};
   throw Error('Unexpected RPC '+name);
  }
 };
 const modules:Record<string,unknown>={'next/cache':{revalidatePath:(p:string)=>revalidated.push(p)},'@/lib/supabase/server':{createAdminClient:()=>client,createClient:()=>client},'@/lib/server/finance-permissions':{requireModuleWrite:async()=>({ok:true,user:{id:'operator'},companyId:'akss'})},'@/lib/data/fetch-all':paging,'@/lib/payroll/canonical-engine':engine,'@/lib/payroll/prior-prepared-rate':prior,'@/lib/payroll/workbook-base-overrides':overrides,'@/lib/payroll/refresh-receipt':receipt,'@/lib/payroll/draft-tax-review':taxReview,'@/lib/finance/payroll-tax-year':taxYear,'@/lib/finance/ty2027-salary-withholding':statutory,'@/lib/payroll/ty2027-withholding-row':taxRow,'@/lib/payroll/ty2027-projection-loader':projectionLoader};
 const m={exports:{} as {generateCalculatedPayroll:(form:FormData)=>Promise<receipt.PayrollRefreshReceipt>}};
 new Function('module','exports','require',compiled)(m,m.exports,(key:string)=>{if(!(key in modules))throw Error(key);return modules[key]});
 const form=new FormData();form.set('year','2026');form.set('month','11'); form.set('automatic_withholding','on');
 return {run:()=>m.exports.generateCalculatedPayroll(form),calls,revalidated};
}
test('actual server action builds full November-sized draft and calls the atomic guarded draft RPC with review flags',async()=>{
 const f=fixture();const result=await f.run();assert.equal(result.status,'refreshed');assert.match(result.message,/296.*unresolved withholding evidence/);
 assert.deepEqual(f.calls.map(c=>c.name),['generate_akss_guarded_tax_draft']);
 const rows=f.calls[0].args.p_rows;assert.equal(rows.length,296);assert.equal(rows.reduce((n:number,r:any)=>n+r.working_days,0),7731);
 assert.ok(rows.every((r:any)=>r.monthly_salary===36000&&r.income_tax_withheld===125&&r.human_review_required&&r.payroll_engine_payload.tax_withholding_status==='unresolved_missing_schedule'));
 assert.equal(f.calls.length,1);assert.ok(f.revalidated.includes('/payroll'));
});
test('incomplete data, foreign company and finalized batches never call payroll writers',async()=>{
 for(const opts of [{missingPage:true},{truncated:true},{repeated:true},{missingCount:true},{foreign:true},{locked:true}]){const f=fixture(opts);assert.equal((await f.run()).status,'not_started');assert.equal(f.calls.length,0);}
});
test('unknown write outcome never retries and wrong control receipt never reports generation complete',async()=>{
 const a=fixture({snapshotError:true});assert.equal((await a.run()).status,'unconfirmed');assert.equal(a.calls.length,1);
 const b=fixture({controlMismatch:true});assert.equal((await b.run()).status,'unconfirmed');assert.equal(b.calls.length,1);assert.equal(b.revalidated.length,0);
});

test('missing or explicitly blocked guarded draft never falls back to the legacy writer',async()=>{
 for(const opts of [{missingGuardedRpc:true},{blockedGuardedRpc:true}]){
  const f=fixture(opts);const result=await f.run();
  assert.equal(result.status,'not_started');assert.match(result.message,/required database safeguards/);
  assert.deepEqual(f.calls.map(x=>x.name),['generate_akss_guarded_tax_draft']);
  assert.equal(f.revalidated.length,0);
 }
});
