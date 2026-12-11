import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TY2027_SALARY_SLABS, isTy2027SalarySchedule, calculateTy2027SalaryWithholding } from '../../lib/finance/ty2027-salary-withholding';

const slabs = TY2027_SALARY_SLABS.map(s=>({...s,effective_from:'2026-07-01',effective_to:'2027-06-30'}));
const fullYear = (annual: number) => ({paidTaxableYtd:0,currentTaxableSalary:annual,remainingTaxableSalary:0,documentedWithholdingAdjustment:0});
test('all statutory boundaries and higher bands',()=>{
  for (const [annual,tax] of [[599999,0],[600000,0],[600001,0.01],[612000,120],[1200000,6000],[1200001,6000.11],[2200000,116000],[2200001,116000.2],[3200000,316000],[3200001,316000.25],[4100000,541000],[4100001,541000.29],[5600000,976000],[5600001,976000.32],[7000000,1424000],[7000001,1424000.35],[12000000,3174000]]) {
    const result=calculateTy2027SalaryWithholding(slabs,fullYear(annual));
    assert.notEqual(result.status,'unresolved');
    if(result.status==='unresolved') throw Error('unexpected unresolved');
    assert.equal(result.annualTax,tax);
    assert.equal(result.withholding,tax);
    assert.equal(result.status,tax===0?'confirmed_zero':'calculated');
  }
});
test('positive band is advisory; individual taxable gross and forecast determine average rate',()=>{
  const result=calculateTy2027SalaryWithholding(slabs,{paidTaxableYtd:200000,currentTaxableSalary:60000,remainingTaxableSalary:360000,documentedWithholdingAdjustment:0});
  assert.deepEqual(result,{status:'calculated',annualTaxable:620000,annualTax:200,withholding:19.35,band:TY2027_SALARY_SLABS[1]});
});
test('missing evidence does not become confirmed zero',()=>{
  for (const input of [{...fullYear(0),paidTaxableYtd:null},{...fullYear(0),remainingTaxableSalary:null},{...fullYear(0),documentedWithholdingAdjustment:null},{...fullYear(0),currentTaxableSalary:NaN}])
    assert.deepEqual(calculateTy2027SalaryWithholding(slabs,input),{status:'unresolved',reason:'projection',withholding:null});
});
test('missing, duplicate, partial, outdated, and misconfigured schedules fail closed',()=>{
  for (const config of [[],slabs.slice(0,-1),[...slabs,slabs[0]],slabs.map((s,i)=>i===1?{...s,rate_percent:5}:s),slabs.map(s=>({...s,effective_from:'2026-08-01'}))]) {
    assert.equal(isTy2027SalarySchedule(config),false);
    assert.deepEqual(calculateTy2027SalaryWithholding(config,fullYear(600000)),{status:'unresolved',reason:'schedule',withholding:null});
  }
});
test('explicit confirmed zero and documented adjustment',()=>{
  const zero=calculateTy2027SalaryWithholding(slabs,fullYear(0));
  assert.equal(zero.status,'confirmed_zero');
  const adjusted=calculateTy2027SalaryWithholding(slabs,{...fullYear(720000),documentedWithholdingAdjustment:50});
  assert.equal(adjusted.withholding,1250);
});
