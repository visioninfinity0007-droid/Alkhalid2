import test from 'node:test';
import assert from 'node:assert/strict';
import * as XLSX from 'xlsx';
import { buildPayrollReviewWorkbook, type PayrollReviewRow } from '../../lib/payroll/review-workbook';

const row:PayrollReviewRow={k_no:'0007',guard_name:'=synthetic-not-a-formula',site_name:'Synthetic site',working_days:26,monthly_salary:50000,paid_salary:45000,ot_amount:1000,total_salary:46000,eobi:100,apsaa_training:50,apsaa_firing:50,uniform:100,advance:200,fine:0,extra_deductions:10,allowance:500,extra_allowance:25,income_tax_withheld:0,tax_withholding_label:'Unresolved: verify taxable earnings and recalculate',net_salary:46015,salary_payment_responsibility:'company',payment_status:'pending',payment_method:null,payment_date:null,human_review_required:true,verified_at:null};
test('review XLSX preserves values, leading zeros and provisional tax without bank release fields',()=>{
 const b=buildPayrollReviewWorkbook([row,{...row,k_no:'0008',tax_withholding_label:'Confirmed zero: annual taxable salary up to PKR 600,000',human_review_required:false}], 'November 2026',true);
 const bytes=XLSX.write(b,{type:'buffer',bookType:'xlsx'});
 const restored=XLSX.read(bytes,{type:'buffer'});
 assert.deepEqual(restored.SheetNames,['Review information','Payroll review']);
 const sheet=restored.Sheets['Payroll review'];
 assert.equal(sheet.A2.v,'0007');
 assert.equal(sheet.B2.v,row.guard_name);
 assert.equal(sheet.B2.f,undefined);
 assert.equal(sheet.R2.v,0);
 assert.equal(sheet.S2.v,row.tax_withholding_label);
 assert.equal(sheet.S3.v,'Confirmed zero: annual taxable salary up to PKR 600,000');
 assert.equal(sheet.T2.v,row.net_salary);
 assert.equal(sheet.Y2.v,'Review required');
 assert.equal(sheet.Z2.v,'Not manually checked');
 const text=JSON.stringify(XLSX.utils.sheet_to_json(sheet,{header:1}));
 assert.doesNotMatch(text,/account number|IBAN|bank reference|debit account/i);
 assert.match(JSON.stringify(XLSX.utils.sheet_to_json(restored.Sheets['Review information'],{header:1})),/Filtered saved worksheet rows.*provisional/);
});
test('empty review does not silently create a payroll file',()=>assert.throws(()=>buildPayrollReviewWorkbook([], 'November 2026',false),/No saved payroll rows/));
