import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { preflightNovemberFinanceEvidence as validate } from '../../scripts/november-finance-evidence-preflight';
const period={company_id:'akss',period_year:2026,period_month:11};
const key=(i:number)=>'00000000-0000-4000-8000-'+String(i+1).padStart(12,'0');
const bytes=(x:unknown)=>Buffer.from(JSON.stringify(x));
const sha=(x:Buffer)=>createHash('sha256').update(x).digest('hex');
function fixture(){
  const snapshot={...period,snapshot_reference:'SYNTHETIC-SCOPE',rows:Array.from({length:296},(_,i)=>({guard_id:key(i),payer:i<285?'company':'client',payer_reference:'SYNTHETIC-PAYER',current_gross:'50000',monthly_salary:'50000'}))};
  const source={...period,source_version:'SYNTHETIC-v1',rows:Array.from({length:285},(_,i)=>({...period,guard_id:key(i),payment_date:'2026-12-01',monthly_salary:'50000',current_gross:'50000',current_taxable_salary:'50000',paid_taxable_ytd:'200000',remaining_taxable_salary:i===0?'350000':'470000',prior_tax_withheld:'0',other_head_withholding:'0',documented_tax_credits:'0',estimated_total_taxable_income:i===0?'600000':'720000',salaried_regime_confirmed:true,source_reference:'SYNTHETIC-ROW-'+i,evidence_references:{current_pay:'TEST-PAY',paid_history:'TEST-HISTORY',forecast:'TEST-FORECAST',tax_adjustments:'TEST-ADJUSTMENTS',tax_regime:'TEST-REGIME'}}))};
  const approval={...period,snapshot_reference:snapshot.snapshot_reference,source_version:source.source_version,approved_on:'2026-12-10',approved_by:'SYNTHETIC-ACTOR',approval_reference:'SYNTHETIC-APPROVAL',population_confirmed:true,explicit_zeroes_confirmed:true,payer_confirmed:true,tax_policy_confirmed:true,payment_date:'2026-12-01',scope_sha256:'',source_sha256:''};
  const run=(bind=true)=>{const s=bytes(snapshot),e=bytes(source);if(bind){approval.scope_sha256=sha(s);approval.source_sha256=sha(e);}return validate(s,e,bytes(approval));};
  return {snapshot,source,approval,run};
}
test('full synthetic scope and projections never grant release',()=>{
  assert.deepEqual(fixture().run(),{population:296,companyPaid:285,clientPaid:11,evidenceRows:285,confirmedZero:1,calculated:284,unresolved:0,mixedIncomeReview:0,structuralPass:true,approvalAuthenticated:false,releaseAuthorized:false});
});
test('missing or duplicate coverage rejected',()=>{
  let f=fixture();f.source.rows.pop();assert.throws(()=>f.run(),/MISSING_COMPANY_EVIDENCE/);
  f=fixture();f.source.rows[1].guard_id=f.source.rows[0].guard_id;assert.throws(()=>f.run(),/INVALID_PROJECTION_CONTRACT/);
});
test('client-paid, unknown, duplicate and changed population rejected',()=>{
  let f=fixture();f.source.rows[0].guard_id=key(285);assert.throws(()=>f.run(),/OUTSIDE_COMPANY_SCOPE/);
  f=fixture();f.source.rows[0].guard_id=key(500);assert.throws(()=>f.run(),/OUTSIDE_COMPANY_SCOPE/);
  f=fixture();f.snapshot.rows[1].guard_id=key(0);assert.throws(()=>f.run(),/DUPLICATE_SCOPE_GUARD/);
  f=fixture();f.snapshot.rows.pop();assert.throws(()=>f.run(),/POPULATION_CHANGED/);
});
test('approved hashes detect source and scope tampering',()=>{
  const f=fixture();f.run();f.source.rows[0].paid_taxable_ytd='0';assert.throws(()=>f.run(false),/APPROVED_HASH_MISMATCH/);
  const g=fixture();g.run();g.snapshot.rows[0].monthly_salary='1';assert.throws(()=>g.run(false),/APPROVED_HASH_MISMATCH/);
});
test('gross, rate, date, period, references and decimal rounding rejected',()=>{
  for(const [field,value,expected] of [['current_gross','50001',/CURRENT_PAY_MISMATCH/],['monthly_salary','50001',/CURRENT_PAY_MISMATCH/],['payment_date','2026-12-02',/PAYMENT_DATE_MISMATCH/],['period_month',10,/INVALID_PROJECTION_CONTRACT/],['prior_tax_withheld','',/INVALID_DECIMAL/],['paid_taxable_ytd','200000.001',/INVALID_DECIMAL/],['documented_tax_credits',null,/INVALID_DECIMAL/]] as const){
    const f=fixture();Object.assign(f.source.rows[0],{[field]:value});assert.throws(()=>f.run(),expected);
  }
  const f=fixture();f.source.rows[0].evidence_references.paid_history='';assert.throws(()=>f.run(),/MISSING_REFERENCE/);
});
test('explicit attestation and unique evidence references required',()=>{
  let f=fixture();f.approval.explicit_zeroes_confirmed=false;assert.throws(()=>f.run(),/INCOMPLETE_ATTESTATION/);
  f=fixture();f.approval.source_version='different';assert.throws(()=>f.run(),/APPROVAL_VERSION_MISMATCH/);
  f=fixture();f.source.rows[1].source_reference=f.source.rows[0].source_reference;assert.throws(()=>f.run(),/DUPLICATE_ROW_REFERENCE/);
});
test('unconfirmed regime and mixed income cannot pass',()=>{
  const f=fixture();f.source.rows[0].salaried_regime_confirmed=false;f.source.rows[1].estimated_total_taxable_income='800000';
  const r=f.run();assert.equal(r.unresolved,1);assert.equal(r.mixedIncomeReview,1);assert.equal(r.structuralPass,false);assert.equal(r.releaseAuthorized,false);
});
