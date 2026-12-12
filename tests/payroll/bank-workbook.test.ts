import test from 'node:test';
import assert from 'node:assert/strict';
import * as XLSX from 'xlsx';
import { bankWorkbook } from '../../lib/payroll/bank-workbook';
import { readFileSync } from 'node:fs';

const batch = {status:'exceptions', reference_prefix:null, debit_account:null, value_date:null};
const row = {company_paid_amount:'1200.50', payment_reference:'=123',
  guard:{company_id:'akss',name:'Test',bank_account_no:'000123456789012345678',cell_number:'03000000000'}};

test('draft review retains seven fields, numeric salary and literal identifiers',()=>{
  const bytes = bankWorkbook(batch,[row], '2026-11');
  assert.ok(bytes);
  const sheet = XLSX.read(bytes,{type:'array'}).Sheets['Bank review'];
  assert.equal(sheet['!ref'],'A1:G3');
  assert.match(sheet.A1.v,/EXCEPTIONS.*review only/);
  assert.equal(sheet.B3.v,row.guard.bank_account_no);
  assert.equal(sheet.B3.t,'s');
  assert.equal(sheet.C3.v,1200.5);
  assert.equal(sheet.D3.v,'=123');
  assert.equal(sheet.D3.f,undefined);
  assert.equal(sheet.E3.v,row.guard.cell_number);
  assert.equal(sheet.F3.v,'Pending');
  assert.equal(sheet.G3.v,'Pending');
});

test('locked review preserves debit account, date and generated reference',()=>{
  const bytes=bankWorkbook({...batch,status:'locked',debit_account:'00001',value_date:'2026-12-01'},
    [{...row,payment_reference:null}], '2026-11');
  assert.ok(bytes);
  const sheet=XLSX.read(bytes,{type:'array'}).Sheets['Bank review'];
  assert.equal(sheet.D3.v,'Payroll1000');
  assert.equal(sheet.F3.v,'00001');
  assert.equal(sheet.G3.v,'2026-12-01');
});

test('rejects incomplete or cross-company data and invalid amounts',()=>{
  for(const invalid of [{guard:null},{guard:{...row.guard,company_id:'other'}},{company_paid_amount:0},{company_paid_amount:'NaN'}])
    assert.equal(bankWorkbook(batch,[row,{...row,...invalid}],'2026-11'),null);
});

test('Excel is read-only and scoped to eligible payments, tax selection has one owner',()=>{
  const route=readFileSync('app/api/payroll/bank-excel/route.ts','utf8');
  assert.match(route,/requireModuleExport\('payroll'\)/);
  assert.match(route,/count !== data.length/);
  assert.match(route,/\.eq\('payment_status', 'ready'\).eq\('payment_method', 'bank'\)/);
  assert.match(route,/\.gt\('company_paid_amount', 0\).neq\('status', 'void'\)/);
  assert.doesNotMatch(route,/\.rpc\(|\.update\(|function POST/);
  const page=readFileSync('app/(dashboard)/payroll/page.tsx','utf8');
  assert.equal(page.match(/<PayrollRefreshControls /g)?.length,1);
  assert.match(page,/taxReviewRows = .*taxWithholdingReadyForFinalization/);
});
