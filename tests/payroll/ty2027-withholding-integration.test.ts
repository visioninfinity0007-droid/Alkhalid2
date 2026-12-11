import test from 'node:test';
import assert from 'node:assert/strict';
import { TY2027_SALARY_SLABS, calculateVerifiedTy2027Withholding } from '../../lib/finance/ty2027-salary-withholding';
import { applyTy2027Withholding } from '../../lib/payroll/ty2027-withholding-row';
import { taxWithholdingResolved,taxWithholdingLabel } from '../../lib/payroll/ty2027-tax-status';
import { payrollTaxYear } from '../../lib/finance/payroll-tax-year';
const slabs=TY2027_SALARY_SLABS.map(s=>({...s,effective_from:'2026-07-01',effective_to:'2027-06-30'}));
const row={salary_payment_responsibility:'company',monthly_salary:50000,total_salary:50000,allowance:1000,
 income_tax_withheld:0,net_salary:50000,company_paid_amount:50000,client_paid_amount:0,human_review_required:false,
 calculation_review_status:'matched',payroll_engine_payload:{review_reasons:[]}};
const evidence=(annual:number)=>({currentGross:51000,monthlySalary:50000,paymentDate:'2026-12-01',currentTaxableSalary:51000,paidTaxableYtd:200000,
 remainingTaxableSalary:annual-251000,priorTaxWithheld:0,otherHeadWithholding:0,documentedTaxCredits:0,salariedRegimeConfirmed:true,estimatedTotalTaxableIncome:annual,sourceReference:'synthetic projection'});
test('FY matches payment-year identifier at June/July boundary',()=>{
 assert.deepEqual(payrollTaxYear(2026,11),{fiscalYear:'2026-27',taxYear:2027});
 assert.equal(payrollTaxYear(2027,6).taxYear,2027);assert.equal(payrollTaxYear(2027,7).taxYear,2028);
});
test('all individual bands and confirmed zero work without manual review; net and labels align',()=>{
 for(const annual of [599999,600000,600001,612000,1200000,1200001,2200001,3200001,4100001,5600001,7000001,12000000]){
  const r=applyTy2027Withholding(row,slabs,{...evidence(annual),paidTaxableYtd:0,remainingTaxableSalary:annual-51000});
  assert.equal(r.human_review_required,false,annual.toString());
  assert.equal(r.payroll_engine_payload.tax_withholding_detail.annualTaxable,annual);
  assert.equal(r.payroll_engine_payload.tax_withholding_status,annual<=600000?'confirmed_zero':'calculated');
  assert.equal(r.net_salary,Number((row.net_salary-r.income_tax_withheld).toFixed(2)));
  assert.equal(taxWithholdingResolved(r,2026,11),true);
  assert.match(taxWithholdingLabel(r,2026,11),annual<=600000?/Confirmed zero/:/advisory/);
 }
});
test('salaried rate table requires salary income to exceed 75% of total taxable income',()=>{
 const exact=calculateVerifiedTy2027Withholding(slabs,{...evidence(600000),estimatedTotalTaxableIncome:800000});
 assert.deepEqual(exact,{status:'unresolved',reason:'projection',withholding:null});
 const below=calculateVerifiedTy2027Withholding(slabs,{...evidence(599999),estimatedTotalTaxableIncome:800000});
 assert.deepEqual(below,{status:'unresolved',reason:'projection',withholding:null});
 const above=calculateVerifiedTy2027Withholding(slabs,{...evidence(600001),estimatedTotalTaxableIncome:800000});
 // Eligibility alone does not establish the correct mixed-income tax base.
 assert.deepEqual(above,{status:'unresolved',reason:'projection',withholding:null});
 const held=applyTy2027Withholding(row,slabs,{...evidence(600001),estimatedTotalTaxableIncome:800000},125);
 assert.equal(held.human_review_required,true);
 assert.equal(held.income_tax_withheld,125);
 assert.equal(taxWithholdingResolved(held,2026,11),false);
});

test('missing evidence, unconfirmed regime or changed gross preserves prior amount and blocks',()=>{
 for(const p of [null,{...evidence(612000),currentGross:52000},{...evidence(612000),priorTaxWithheld:null},{...evidence(612000),salariedRegimeConfirmed:false}]){
  const r=applyTy2027Withholding(row,slabs,p,125);
  assert.equal(r.human_review_required,true);assert.equal(r.income_tax_withheld,125);
  assert.equal(taxWithholdingResolved(r,2026,11),false);
 }
});
test('prior paid salary and withholding reconcile without double deduction; taxable zero payment is not tax-free',()=>{
 const p={...evidence(720000),priorTaxWithheld:1200};
 const result=calculateVerifiedTy2027Withholding(slabs,p);
 assert.equal(result.status,'calculated');assert.equal(result.withholding,0);
 const r=applyTy2027Withholding(row,slabs,p);assert.match(taxWithholdingLabel(r,2026,11),/no deduction due this payment/);
});
test('earning adjustment invalidates stale receipt; deductions only do not',()=>{
 const r=applyTy2027Withholding(row,slabs,evidence(720000));
 assert.equal(taxWithholdingResolved({...r,total_salary:51000},2026,11),false);
 assert.equal(taxWithholdingResolved({...r,monthly_salary:51000},2026,11),false);
 assert.equal(taxWithholdingResolved({...r,income_tax_withheld:0},2026,11),false);
 assert.equal(taxWithholdingResolved({...r,total_deductions:100},2026,11),true);
});
test('tax receipt status rejects tampered statutory band or annual tax',()=>{
 const r=applyTy2027Withholding(row,slabs,evidence(1200001));
 assert.equal(taxWithholdingResolved(r,2026,11),true);
 const wrongBand={...r,payroll_engine_payload:{...r.payroll_engine_payload,tax_withholding_detail:{
  ...r.payroll_engine_payload.tax_withholding_detail,band:{lower_bound:600000,upper_bound:1200000,fixed_amount:0,rate_percent:1}}}};
 assert.equal(taxWithholdingResolved(wrongBand,2026,11),false);
 const wrongAnnualTax={...r,payroll_engine_payload:{...r.payroll_engine_payload,tax_withholding_detail:{
  ...r.payroll_engine_payload.tax_withholding_detail,annualTax:0}}};
 assert.equal(taxWithholdingResolved(wrongAnnualTax,2026,11),false);
});test('tax receipt validator rejects an impossible salary share above 100 percent',()=>{
 const r=applyTy2027Withholding(row,slabs,evidence(1200001));
 const d=r.payroll_engine_payload.tax_withholding_detail;
 const tampered={...r,payroll_engine_payload:{...r.payroll_engine_payload,tax_withholding_detail:{
  ...d,totalTaxableIncome:1000000,salaryIncomeShare:1200001/1000000}}};
 assert.equal(taxWithholdingResolved(tampered,2026,11),false);
});test('preserve non-tax reviews and clear proven tax-only flags',()=>{
 const r=applyTy2027Withholding({...row,human_review_required:true,calculation_review_status:'tax_review'},slabs,evidence(612000));
 assert.equal(r.human_review_required,false);
 const operational=applyTy2027Withholding({...row,human_review_required:true,calculation_review_status:'attendance_conflict',payroll_engine_payload:{review_reasons:['duplicate']}},slabs,evidence(612000));
 assert.equal(operational.human_review_required,true);
});