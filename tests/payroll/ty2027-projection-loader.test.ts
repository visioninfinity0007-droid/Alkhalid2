import test from 'node:test';
import assert from 'node:assert/strict';
import { loadTy2027ProjectionEvidence, mapTy2027ProjectionEvidence } from '../../lib/payroll/ty2027-projection-loader';
import { TY2027_SALARY_SLABS, calculateVerifiedTy2027Withholding } from '../../lib/finance/ty2027-salary-withholding';

const scope={companyId:'akss' as const,periodYear:2026,periodMonth:11,guardIds:['guard-a','guard-b']};
function row(guardId='guard-a',patch:Record<string,unknown>={}) {
  return {company_id:'akss',guard_id:guardId,period_year:2026,period_month:11,
    current_gross:'51000.00',monthly_salary:'50000.00',payment_date:'2026-12-01',
    current_taxable_salary:'51000.00',paid_taxable_ytd:'200000.00',
    remaining_taxable_salary:'469000.00',prior_tax_withheld:'0.00',
    other_head_withholding:'0.00',documented_tax_credits:'0.00',
    estimated_total_taxable_income:'720000.00',source_reference:'SYNTHETIC-TEST-ONLY-001',
    salaried_regime_confirmed:true,...patch};
}
const slabs=TY2027_SALARY_SLABS.map(s=>({...s,effective_from:'2026-07-01',effective_to:'2027-06-30'}));

test('runtime loads valid individual evidence without global approval, isolating invalid and duplicate guards',async()=>{
  let loaded=await loadTy2027ProjectionEvidence(async()=>({data:[row('guard-a'),row('guard-b',{current_taxable_salary:null})],error:null}),scope);
  assert.equal(loaded.size,1);assert.ok(loaded.has('guard-a'));assert.ok(!loaded.has('guard-b'));
  loaded=await loadTy2027ProjectionEvidence(async()=>({data:[row('guard-a'),row('guard-a'),row('guard-b')],error:null}),scope);
  assert.equal(loaded.size,1);assert.ok(loaded.has('guard-b'));
  await assert.rejects(()=>loadTy2027ProjectionEvidence(async()=>({data:[row('outside')],error:null}),scope));
});

test('maps complete synthetic evidence and accepts database numeric strings',()=>{
  const loaded=mapTy2027ProjectionEvidence([row()],scope);
  assert.equal(loaded.size,1);
  assert.deepEqual(loaded.get('guard-a'),{
    currentGross:51000,monthlySalary:50000,paymentDate:'2026-12-01',currentTaxableSalary:51000,
    paidTaxableYtd:200000,remainingTaxableSalary:469000,priorTaxWithheld:0,
    otherHeadWithholding:0,documentedTaxCredits:0,estimatedTotalTaxableIncome:720000,
    sourceReference:'SYNTHETIC-TEST-ONLY-001',salariedRegimeConfirmed:true,
  });
});

test('missing guard evidence stays absent and never becomes a zero projection',()=>{
  const loaded=mapTy2027ProjectionEvidence([row('guard-a')],scope);
  assert.equal(loaded.has('guard-a'),true);
  assert.equal(loaded.has('guard-b'),false);
  assert.equal(loaded.get('guard-b'),undefined);
  assert.deepEqual(calculateVerifiedTy2027Withholding(slabs,loaded.get('guard-b')??null),
    {status:'unresolved',reason:'projection',withholding:null});
});

test('unconfirmed salaried classification is retained but cannot calculate withholding',()=>{
  const loaded=mapTy2027ProjectionEvidence([row('guard-a',{salaried_regime_confirmed:false})],scope);
  assert.equal(loaded.get('guard-a')?.salariedRegimeConfirmed,false);
  assert.deepEqual(calculateVerifiedTy2027Withholding(slabs,loaded.get('guard-a')??null),
    {status:'unresolved',reason:'projection',withholding:null});
});

test('rejects duplicate, foreign-company, foreign-Guard and wrong-period rows',()=>{
  assert.throws(()=>mapTy2027ProjectionEvidence([row(),row()],scope));
  assert.throws(()=>mapTy2027ProjectionEvidence([row('guard-a',{company_id:'other'})],scope));
  assert.throws(()=>mapTy2027ProjectionEvidence([row('guard-x')],scope));
  assert.throws(()=>mapTy2027ProjectionEvidence([row('guard-a',{period_month:10})],scope));
  assert.throws(()=>mapTy2027ProjectionEvidence([row('guard-a',{period_year:2027})],scope));
});

test('rejects invalid payment dates and out-of-tax-year dates',()=>{
  for(const payment_date of ['2026-02-30','2026-6-01','2027-07-01','not-a-date',null])
    assert.throws(()=>mapTy2027ProjectionEvidence([row('guard-a',{payment_date})],scope));
});

test('rejects missing, negative, non-finite and malformed money fields',()=>{
  for(const [field,value] of [
    ['current_gross',null],['monthly_salary',''],['current_taxable_salary',-1],
    ['paid_taxable_ytd',Number.NaN],['remaining_taxable_salary',Number.POSITIVE_INFINITY],
    ['prior_tax_withheld','not-money'],['other_head_withholding',-0.01],
    ['documented_tax_credits',null],['estimated_total_taxable_income',''],['paid_taxable_ytd','0x10'],
  ] as Array<[string,unknown]>) {
    assert.throws(()=>mapTy2027ProjectionEvidence([row('guard-a',{[field]:value})],scope),field);
  }
});

test('rejects taxable salary above gross, missing source reference and non-boolean regime evidence',()=>{
  assert.throws(()=>mapTy2027ProjectionEvidence([row('guard-a',{current_taxable_salary:51001})],scope));
  assert.throws(()=>mapTy2027ProjectionEvidence([row('guard-a',{source_reference:'  '})],scope));
  assert.throws(()=>mapTy2027ProjectionEvidence([row('guard-a',{salaried_regime_confirmed:'true'})],scope));
});

test('loader fails closed on source errors, thrown requests and non-array results',async()=>{
  await assert.rejects(()=>loadTy2027ProjectionEvidence(async()=>({data:null,error:{message:'relation missing'}}),scope));
  await assert.rejects(()=>loadTy2027ProjectionEvidence(async()=>{throw new Error('offline');},scope));
  await assert.rejects(()=>loadTy2027ProjectionEvidence(async()=>({data:{},error:null}),scope));
});

test('loader returns a map only from injected synthetic fetch result',async()=>{
  const loaded=await loadTy2027ProjectionEvidence(async()=>({data:[row()],error:null}),scope);
  assert.equal(loaded.get('guard-a')?.sourceReference,'SYNTHETIC-TEST-ONLY-001');
  assert.equal(loaded.has('guard-b'),false);
});

test('rejects a salary projection larger than total taxable income',()=>{
  const loaded=mapTy2027ProjectionEvidence([row('guard-a',{estimated_total_taxable_income:500000})],scope);
  const result=calculateVerifiedTy2027Withholding(slabs,loaded.get('guard-a')??null);
  assert.deepEqual(result,{status:'unresolved',reason:'projection',withholding:null});
});

test('accepts a valid 100 percent salary share but never a share above 100 percent',()=>{
  const loaded=mapTy2027ProjectionEvidence([row('guard-a',{estimated_total_taxable_income:720000})],scope);
  const result=calculateVerifiedTy2027Withholding(slabs,loaded.get('guard-a')??null);
  assert.equal(result.status,'calculated');
  assert.equal(result.salaryIncomeShare,1);
});
test('rejects invalid or duplicate payroll scope before accepting evidence',()=>{
  assert.throws(()=>mapTy2027ProjectionEvidence([],{...scope,periodMonth:7 as any,periodYear:2027}));
  assert.throws(()=>mapTy2027ProjectionEvidence([],{...scope,companyId:'other' as any}));
  assert.throws(()=>mapTy2027ProjectionEvidence([],{...scope,guardIds:['guard-a','guard-a']}));
});
