/** Offline Finance handoff preflight; no DB access, approval or import. */
import { createHash } from 'node:crypto';
import { mapTy2027ProjectionEvidence } from '../lib/payroll/ty2027-projection-loader';
import { calculateVerifiedTy2027Withholding, TY2027_SALARY_SLABS } from '../lib/finance/ty2027-salary-withholding';
type Obj=Record<string,unknown>;
const fail=(code:string):never=>{throw new Error(code);};
const obj=(x:unknown):Obj=>x!==null&&typeof x==='object'&&!Array.isArray(x)?x as Obj:fail('INVALID_DOCUMENT');
const arr=(x:unknown):unknown[]=>Array.isArray(x)?x:fail('INVALID_ARRAY');
const ref=(x:unknown):string=>typeof x==='string'&&x.trim()===x&&x.length>0&&x.length<=512?x:fail('MISSING_REFERENCE');
const date=(x:unknown):string=>{
  if(typeof x!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(x))return fail('INVALID_DATE');
  const d=new Date(x+'T00:00:00Z');
  if(!Number.isFinite(d.getTime())||d.toISOString().slice(0,10)!==x)return fail('INVALID_DATE');
  return x;
};
const uuid=(x:unknown):string=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(x)?x:fail('INVALID_GUARD_KEY');
const cents=(x:unknown):number=>{
  if(typeof x!=='string'||!/^(?:0|[1-9]\d{0,11})(?:\.\d{1,2})?$/.test(x))return fail('INVALID_DECIMAL');
  const [whole,fraction='']=x.split('.');
  return Number(whole)*100+Number(fraction.padEnd(2,'0'));
};
const sha=(x:Buffer)=>createHash('sha256').update(x).digest('hex');
const parse=(x:Buffer):Obj=>{try{return obj(JSON.parse(x.toString('utf8')));}catch{return fail('INVALID_JSON');}};
const scope=(x:Obj)=>{if(x.company_id!=='akss'||x.period_year!==2026||x.period_month!==11)fail('WRONG_SCOPE');};
const moneyFields=['monthly_salary','current_gross','current_taxable_salary','paid_taxable_ytd','remaining_taxable_salary','prior_tax_withheld','other_head_withholding','documented_tax_credits','estimated_total_taxable_income'];
const refs=['current_pay','paid_history','forecast','tax_adjustments','tax_regime'];
const slabs=TY2027_SALARY_SLABS.map(s=>({...s,effective_from:'2026-07-01',effective_to:'2027-06-30'}));

export function preflightNovemberFinanceEvidence(scopeBytes:Buffer,sourceBytes:Buffer,approvalBytes:Buffer) {
  const snapshot=parse(scopeBytes),source=parse(sourceBytes),approval=parse(approvalBytes);
  scope(snapshot);scope(source);scope(approval);
  if(approval.scope_sha256!==sha(scopeBytes)||approval.source_sha256!==sha(sourceBytes))fail('APPROVED_HASH_MISMATCH');
  if(approval.snapshot_reference!==ref(snapshot.snapshot_reference)||approval.source_version!==ref(source.source_version))fail('APPROVAL_VERSION_MISMATCH');
  ref(approval.approval_reference);ref(approval.approved_by);date(approval.approved_on);
  if(approval.population_confirmed!==true||approval.explicit_zeroes_confirmed!==true||approval.payer_confirmed!==true||approval.tax_policy_confirmed!==true)fail('INCOMPLETE_ATTESTATION');
  const paymentDate=date(approval.payment_date);
  if(paymentDate<'2026-07-01'||paymentDate>'2027-06-30')fail('PAYMENT_DATE_OUTSIDE_FY');
  const population=new Map<string,{payer:'company'|'client',gross:number,rate:number}>();
  for(const raw of arr(snapshot.rows)){
    const row=obj(raw),id=uuid(row.guard_id),payer=row.payer;
    if(population.has(id))fail('DUPLICATE_SCOPE_GUARD');
    if(payer!=='company'&&payer!=='client')return fail('UNRESOLVED_PAYER');
    ref(row.payer_reference);
    population.set(id,{payer,gross:cents(row.current_gross),rate:cents(row.monthly_salary)});
  }
  const companyIds=[...population].filter(([,r])=>r.payer==='company').map(([id])=>id);
  const clientCount=population.size-companyIds.length;
  if(population.size!==296||companyIds.length!==285||clientCount!==11)fail('POPULATION_CHANGED_REVIEW_REQUIRED');
  const rows=arr(source.rows),uniqueRefs=new Set<string>();
  for(const raw of rows){
    const row=obj(raw),id=uuid(row.guard_id),match=population.get(id);
    if(!match||match.payer!=='company')return fail('EVIDENCE_OUTSIDE_COMPANY_SCOPE');
    for(const f of moneyFields)cents(row[f]);
    if(cents(row.current_gross)!==match.gross||cents(row.monthly_salary)!==match.rate)fail('CURRENT_PAY_MISMATCH');
    if(row.payment_date!==paymentDate)fail('PAYMENT_DATE_MISMATCH');
    const evidence=obj(row.evidence_references);
    for(const key of refs)ref(evidence[key]);
    const rowRef=ref(row.source_reference);
    if(uniqueRefs.has(rowRef))fail('DUPLICATE_ROW_REFERENCE');
    uniqueRefs.add(rowRef);
  }
  let mapped:ReturnType<typeof mapTy2027ProjectionEvidence>;
  try{mapped=mapTy2027ProjectionEvidence(rows,{companyId:'akss',periodYear:2026,periodMonth:11,guardIds:companyIds});}
  catch{return fail('INVALID_PROJECTION_CONTRACT');}
  if(mapped.size!==companyIds.length)fail('MISSING_COMPANY_EVIDENCE');
  let confirmedZero=0,calculated=0,unresolved=0,mixedIncomeReview=0;
  for(const id of companyIds){
    const p=mapped.get(id)!;
    if(p.salariedRegimeConfirmed&&p.estimatedTotalTaxableIncome!==null&&
       Math.round((p.paidTaxableYtd!+p.currentTaxableSalary+p.remainingTaxableSalary!)*100)!==Math.round(p.estimatedTotalTaxableIncome*100)){
      mixedIncomeReview++;continue;
    }
    const result=calculateVerifiedTy2027Withholding(slabs,p);
    if(result.status==='unresolved'){unresolved++;continue;}
    if(result.status==='confirmed_zero')confirmedZero++;else calculated++;
  }
  return {population:population.size,companyPaid:companyIds.length,clientPaid:clientCount,
    evidenceRows:mapped.size,confirmedZero,calculated,unresolved,mixedIncomeReview,
    structuralPass:unresolved===0&&mixedIncomeReview===0,
    approvalAuthenticated:false,releaseAuthorized:false};
}
