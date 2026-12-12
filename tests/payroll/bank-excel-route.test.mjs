import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
import XLSX from 'xlsx';
import * as workbook from '../../lib/payroll/bank-workbook.ts';

const source = fs.readFileSync('app/api/payroll/bank-excel/route.ts','utf8');
const code = ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
async function download({allowed=true, company='akss', count=1, batch='sample'}={}) {
  const row={company_paid_amount:40,guard:{company_id:'akss',name:'Synthetic',bank_account_no:'0000123',cell_number:null}};
  const db={from(table){
    assert.ok(['payroll_records','payroll_batches'].includes(table));
    return {data:[row],count,select(){return this},order(){return this},limit(){return this},
      eq(){return this},gt(){return this},neq(){return this},
      maybeSingle(){return {data:{id:'sample',status:'exceptions'}}}};
  }};
  const deps={
    '@/lib/server/finance-permissions':{requireModuleExport:async()=>({ok:allowed,companyId:company}),forbiddenResponse:()=>new Response(null,{status:403})},
    '@/lib/supabase/server':{createClient:()=>db},
    '@/lib/payroll/bank-workbook':workbook
  };
  const api={};
  new Function('exports','require',code)(api,name=>deps[name]);
  return api.GET(new Request('https://example.invalid/?year=2026&month=11&batch='+batch));
}
test('draft download uses a private, uncached XLSX and flags missing mobile',async()=>{
  const response=await download();
  assert.equal(response.status,200);
  assert.match(response.headers.get('cache-control'),/private, no-store/);
  assert.match(response.headers.get('content-disposition'),/2026-11.xlsx/);
  const sheet=XLSX.read(await response.arrayBuffer(),{type:'array'}).Sheets['Bank review'];
  assert.equal(sheet.B3.v,'0000123');
  assert.equal(sheet.E3.v,'Missing');
});
test('refuses unauthorized, wrong-company, stale and truncated downloads',async()=>{
  assert.equal((await download({allowed:false})).status,403);
  assert.equal((await download({company:'elsewhere'})).status,403);
  assert.equal((await download({batch:'old'})).status,409);
  assert.equal((await download({count:2})).status,409);
});
