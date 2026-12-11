import test from 'node:test';
import assert from 'node:assert/strict';
import {calculateCanonicalPayroll} from '../../lib/payroll/canonical-engine';
import {applyPriorPreparedRate} from '../../lib/payroll/prior-prepared-rate';
import {applyWorkbookBaseOverride} from '../../lib/payroll/workbook-base-overrides';
import {markDraftTaxReview} from '../../lib/payroll/draft-tax-review';
import {payrollRefreshReceipt} from '../../lib/payroll/refresh-receipt';
const day=(guard:string,i:number)=>({guard_id:guard,work_date:'2026-11-'+String(i+1).padStart(2,'0'),deployment_id:'deployment-'+guard,site_id:'site',client_id:'client',site_service_assignment_id:'service',monthly_salary:30000,normal_evidence_count:1,salary_payment_responsibility:'company',salary_source:'canonical_site_service_rate'});
const fresh=calculateCanonicalPayroll({days:[day('g',0),day('g',1),day('g',2)]}).rows[0];
const prior={...fresh,id:'prior',period_year:2026,period_month:10,monthly_salary:36000,source_flag:'system_generated'};
test('reproduce missing tax slab with carried salary, then generate provisional draft preserving rate',()=>{
 assert.throws(()=>applyPriorPreparedRate(fresh,prior,undefined,30,[]),/slabs unavailable/);
 const result=applyPriorPreparedRate(fresh,prior,undefined,30,[],new Map(),true);
 assert.equal(result.monthly_salary,36000);assert.equal(result.paid_salary,3600);assert.equal(result.working_days,3);
 assert.equal(result.human_review_required,true);assert.equal(result.calculation_review_status,'tax_review');
 assert.equal(result.payroll_engine_payload.tax_withholding_status,'unresolved_missing_schedule');
 assert.equal(result.payroll_engine_payload.salary_segments[0].invoice_salary_rate,30000);
 assert.equal(result.payroll_engine_payload.workbook_overrides,undefined);
});
test('manual rate stays preserved; existing withholding retained provisionally',()=>{
 const override={rate_only_base:{mode:'flat',monthly_salary:42000}};
 const provisional=applyWorkbookBaseOverride(fresh,override,30,[],true);
 const row=markDraftTaxReview(provisional,125);
 assert.equal(row.monthly_salary,42000);assert.equal(row.paid_salary,4200);
 assert.equal(row.income_tax_withheld,125);assert.equal(row.net_salary,4075);
 assert.equal(row.company_paid_amount,4075);assert.equal(row.human_review_required,true);
 assert.equal(row.payroll_engine_payload.workbook_overrides.rate_only_base.monthly_salary,42000);
 assert.equal(row.payroll_engine_payload.tax_withholding_source,'existing_period_amount_unverified');
});
test('valid approved tax policy preserves strict exact calculation and clears provisional marker on fresh calculation',()=>{
 const result=applyPriorPreparedRate(fresh,prior,undefined,30,[{lower_bound:0,upper_bound:null,fixed_amount:0,rate_percent:0}],new Map(),true);
 assert.equal(result.monthly_salary,36000);assert.equal(result.human_review_required,false);
 assert.equal(result.payroll_engine_payload.tax_withholding_status,undefined);
 assert.throws(()=>applyWorkbookBaseOverride(fresh,{rate_only_base:{mode:'flat',monthly_salary:42000}},30,[{lower_bound:500000,upper_bound:null,fixed_amount:0,rate_percent:0}],true),/incomplete configured/);
});
test('296 guard draft generation completes with missing schedule and exact source days',()=>{
 const days=Array.from({length:296},(_,i)=>Array.from({length:i<35?27:26},(_,j)=>day('g'+i,j))).flat();
 assert.equal(days.length,7731);
 const rows=calculateCanonicalPayroll({days}).rows;
 const out=rows.map(r=>markDraftTaxReview(applyPriorPreparedRate(r,{...r,id:'prior-'+r.guard_id,period_year:2026,period_month:10,monthly_salary:36000,source_flag:'system_generated'},undefined,30,[],new Map(),true)));
 assert.equal(out.length,296);assert.equal(out.reduce((sum,r)=>sum+r.working_days,0),7731);
 assert.ok(out.every(r=>r.monthly_salary===36000&&r.human_review_required&&r.payroll_engine_payload.tax_withholding_status==='unresolved_missing_schedule'));
});
test('success message explicitly differentiates draft from bank release',async()=>{
 const receipt=await payrollRefreshReceipt(async stage=>{stage('snapshot');stage('controls');return {taxReviewRows:296};});
 assert.equal(receipt.ok,true);assert.match(receipt.message,/Draft payroll generated/);assert.match(receipt.message,/296.*before approval or bank release/);
});
