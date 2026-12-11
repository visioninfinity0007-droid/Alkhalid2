import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createRequire, isBuiltin } from 'node:module';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';

const route = 'app/api/payroll/bank-disbursement-export/route.ts';
const request = new Request('http://localhost/api/payroll/bank-disbursement-export?year=2026&month=11');
const baseline = process.env.AKSS_BANK_EXPORT_BASELINE;
const source = baseline
  ? execFileSync('git', ['show', baseline + ':' + route], { encoding: 'utf8' })
  : readFileSync(route, 'utf8');

const compile = (code, fileName) => ts.transpileModule(code, {
  fileName, compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText;
const compiled = compile(source, route);
const csvPath = 'lib/server/csv.ts';
const csvModule = { exports: {} };
new Function('exports', compile(readFileSync(csvPath, 'utf8'), csvPath))(csvModule.exports);
const require = createRequire(import.meta.url);
function loadPure(path,deps={}){
  const m={exports:{}};
  new Function('module','exports','require',compile(readFileSync(path,'utf8'),path))(m,m.exports,(name)=>{
    if(Object.hasOwn(deps,name))return deps[name];
    throw Error('Unexpected pure dependency '+name);
  });
  return m.exports;
}
const taxMath=loadPure('lib/finance/income-tax-calculation.ts');
const taxYear=loadPure('lib/finance/payroll-tax-year.ts');
const statutory=loadPure('lib/finance/ty2027-salary-withholding.ts',{'./income-tax-calculation':taxMath});
const taxStatus=loadPure('lib/payroll/ty2027-tax-status.ts',{'../finance/ty2027-salary-withholding':statutory,'../finance/income-tax-calculation':taxMath,'../finance/payroll-tax-year':taxYear});

function configuredRoute() {
  const state = {
    batch: { id: 'fixture-batch', company_id: 'akss', period_year: 2026, period_month: 11, status: 'locked', debit_account: 'fixture-debit', value_date: '2026-12-01', version_number: 1, export_checksum: null },
    rows: [
      { id: 'b', company_paid_amount: 100, payment_method: 'bank', payment_status: 'ready', guard: { name: 'Beta', bank_account_no: 'fixture-b', cell_number: 'fixture-mobile-b' } },
      { id: 'a', company_paid_amount: 100, payment_method: 'bank', payment_status: 'ready', guard: { name: 'Alpha', bank_account_no: 'fixture-a', cell_number: 'fixture-mobile-a' } },
      { id: 'c', company_paid_amount: 110, payment_method: 'cash', payment_status: 'ready', guard: { name: 'Cash Only', bank_account_no: 'fixture-c', cell_number: 'fixture-mobile-c' } },
      { id: 'd', company_paid_amount: 120, payment_method: 'bank', payment_status: 'pending', guard: { name: 'Pending Only', bank_account_no: 'fixture-d', cell_number: 'fixture-mobile-d' } },
    ],
    writes: 0,
    resultCap: Infinity,
    bankResultCap: Infinity,
    missingCount: false,
  };
  const client = {
    auth: { getUser: async () => ({ data: { user: { id: 'fixture-operator' } } }) },
    async rpc(name,args) {
      assert.equal(name,'release_akss_payroll_bank_export');
      if(state.rpcError)return {error:{message:'Snapshot mismatch'},data:null};
      if(state.batch.status==='exported' && state.batch.export_checksum!==args.p_checksum)return {error:{message:'Snapshot mismatch'},data:null};
      if(state.batch.status==='locked'){
        Object.assign(state.batch,{status:'exported',export_checksum:args.p_checksum,export_record_count:args.p_count,export_control_total:args.p_total,export_filename:'akss-bank-payroll-2026-11-v1.csv'});state.writes++;
      }
      return {data:{ok:true,id:args.p_batch,status:'exported',checksum:state.batch.export_checksum,filename:state.batch.export_filename},error:null};
    },
    from(table) {
      const matches = [];
      let update, orderById = false, exactCount = false, bankSubset = false, selectedColumns = "";
      const query = {
        select(columns, options) { selectedColumns = columns; exactCount = options?.count === 'exact'; return query; },
        eq(key, value) {
          if (key === 'payment_method' && value === 'bank') bankSubset = true;
          matches.push((row) => row[key] === value);
          return query;
        },
        is(key, value) { return query.eq(key, value); },
        in(key, values) { matches.push((row) => values.includes(row[key])); return query; },
        gt(key, value) { matches.push((row) => row[key] > value); return query; },
        neq() { return query; },
        order(key) { if (key === 'id') orderById = true; return query; },
        limit() { return query; },
        update(fields) { update = fields; return query; },
        async maybeSingle() { return query.resolve(true); },
        then(success, failure) { return Promise.resolve(query.resolve(false)).then(success, failure); },
        resolve(single) {
          if (table === 'financial_dependency_state') return { data: null };
          if (table === 'payroll_batches') {
            if (!matches.every((matchesBatch) => matchesBatch(state.batch))) return { data: null };
            if (update) throw Error("Unexpected direct batch update");
            return { data: { ...state.batch } };
          }
          const fixtureRows = state.rows.map((row) => ({ company_id:'akss',salary_payment_responsibility:'company',total_salary:120,allowance:0,monthly_salary:120,income_tax_withheld:0,payroll_engine_payload:{tax_year:'2026-27',tax_schedule_version:statutory.TY2027_SCHEDULE_VERSION,tax_withholding_status:'confirmed_zero',tax_withholding_detail:{status:'confirmed_zero',annualTaxable:1440,annualTax:0,withholding:0,totalTaxableIncome:1440,salaryIncomeShare:1,band:{lower_bound:0,upper_bound:600000,fixed_amount:0,rate_percent:0},currentGross:120,monthlySalary:120,paymentDate:'2026-12-01',sourceReference:'synthetic projection'}}, ...row, guard:{company_id:'akss',...row.guard}, payroll_batch_id: state.batch.id, calculation_version: 'fixture-v1' }));
          if (orderById) fixtureRows.sort((x, y) => x.id.localeCompare(y.id));
          const rows = fixtureRows.filter((row) => matches.every((match) => match(row))).map(row=>{if(!selectedColumns.includes('salary_payment_responsibility')){const {salary_payment_responsibility,...rest}=row;return rest;}return row;});
          const count = exactCount && !state.missingCount ? rows.length : null;
          const capped = rows.slice(0, bankSubset ? state.bankResultCap : state.resultCap);
          return { data: single ? capped[0] : capped, count };
        },
      };
      return query;
    },
  };
  const fixtureModule = { exports: {} };
  const stubs = {
    '@/lib/supabase/server': { createClient: () => client },
    '@/lib/server/csv': csvModule.exports,
    '@/lib/server/finance-permissions': {
      requireModuleExport: async () => ({ ok: true, companyId: state.actorCompany ?? 'akss' }),
      forbiddenResponse: () => new Response(null, { status: 403 }),
    },
    '@/lib/date/business-date': { getAkssBusinessDate: () => '2026-11-24' },
    '@/lib/payroll/canonical-engine': { CANONICAL_PAYROLL_VERSION: 'fixture-v1' },
    '@/lib/payroll/ty2027-tax-status':taxStatus,
  };
  function fixtureRequire(path) {
    if (Object.hasOwn(stubs, path)) return stubs[path];
    if (isBuiltin(path)) return require(path);
    throw new Error(`Unexpected dependency in bank export fixture: ${path}`);
  }
  new Function('module', 'exports', 'require', compiled)(fixtureModule, fixtureModule.exports, fixtureRequire);
  return { handlers: fixtureModule.exports, state };
}

test('read-only bank file includes only ready bank rows, and repeat release preserves exact evidence', async () => {
  const { handlers, state } = configuredRoute();
  const preview = await handlers.GET(request);
  assert.equal(preview.status, 200);
  const csv = await preview.text();
  assert.match(csv, /Alpha.*\r\n.*Beta/);
  assert.doesNotMatch(csv, /Cash Only|Pending Only/);
  assert.equal(state.writes, 0);
  const first = await handlers.POST(request);
  assert.equal(await first.text(), csv);
  assert.equal(state.batch.status, 'exported');
  assert.equal(state.batch.export_control_total, 200);
  const checksum = state.batch.export_checksum;
  const repeat = await handlers.POST(request);
  assert.equal(await repeat.text(), csv);
  assert.equal(state.writes, 1);
  assert.equal(state.batch.export_checksum, checksum);
});

test('a changed bank account cannot replace an exported file with the same total', async () => {
  const { handlers, state } = configuredRoute();
  assert.equal((await handlers.POST(request)).status, 200);
  const checksum = state.batch.export_checksum;
  state.rows[0].guard.bank_account_no = 'changed-fixture-b';
  assert.equal((await handlers.GET(request)).status, 409);
  assert.equal((await handlers.POST(request)).status, 409);
  assert.equal(state.writes, 1);
  assert.equal(state.batch.export_checksum, checksum);
});

test('two simultaneous first releases can write only one control snapshot', async () => {
  const { handlers, state } = configuredRoute();
  const results = await Promise.all([handlers.POST(request), handlers.POST(request)]);
  assert.ok(results.some((response) => response.status === 200));
  assert.ok(results.every((response) => [200, 409].includes(response.status)));
  assert.equal(state.writes, 1);
});

test('a truncated bank subset blocks preview and release', async () => {
  const { handlers, state } = configuredRoute();
  state.bankResultCap = 1;
  const preview = await handlers.GET(request);
  assert.equal(preview.status, 409);
  assert.match((await preview.json()).error, /Bank \/ Ready/);
  assert.equal((await handlers.POST(request)).status, 409);
  assert.equal(state.writes, 0);
});

test('truncated calculation evidence blocks release even when all bank rows fit', async () => {
  const { handlers, state } = configuredRoute();
  state.resultCap = 2;
  const release = await handlers.POST(request);
  assert.equal(release.status, 409);
  assert.match((await release.json()).error, /calculation versions/);
  assert.equal(state.writes, 0);
});

test('a missing exact count fails closed', async () => {
  const { handlers, state } = configuredRoute();
  state.missingCount = true;
  assert.equal((await handlers.POST(request)).status, 409);
  assert.equal(state.writes, 0);
});

test('foreign-company actor, batch or bank recipient cannot release AKSS payroll', async () => {
  const a=configuredRoute();a.state.actorCompany='other';
  assert.equal((await a.handlers.POST(request)).status,403);
  assert.equal(a.state.writes,0);
  const b=configuredRoute();b.state.batch.company_id='other';
  assert.equal((await b.handlers.POST(request)).status,409);
  assert.equal(b.state.writes,0);
  const c=configuredRoute();c.state.rows[0].guard.company_id='other';
  assert.equal((await c.handlers.POST(request)).status,409);
  assert.equal(c.state.writes,0);
});

test('RPC snapshot mismatch does not return a bank file',async()=>{
 const {handlers,state}=configuredRoute();state.rpcError=true;
 const res=await handlers.POST(request);assert.equal(res.status,409);assert.equal(state.writes,0);
});

test('golden bank CSV wire contract from 7c4f3dc8: seven quoted fields, no headers or BOM, CRLF', async()=>{
  const {handlers,state}=configuredRoute();
  state.batch.debit_account='0000012345';
  state.batch.reference_prefix='Payroll';
  state.rows[1].guard.name='Alpha, "Test"';
  state.rows[1].guard.bank_account_no='0000000123456789';
  state.rows[1].guard.cell_number='03001234567';
  state.rows[1].payment_reference='SAL-0001';
  const response=await handlers.GET(request);
  assert.equal(response.status,200);
  assert.match(response.headers.get('content-type'),/^text\/csv/);
  assert.match(response.headers.get('content-disposition'),/akss-bank-payroll-2026-11-v1\.csv/);
  const expected=['"Alpha, ""Test""","0000000123456789","100.00","SAL-0001","03001234567","0000012345","2026-12-01"',
    '"Beta","fixture-b","100.00","Payroll1001","fixture-mobile-b","0000012345","2026-12-01"'].join('\r\n');
  const bytes=Buffer.from(await response.arrayBuffer());
  assert.deepEqual(bytes,Buffer.from(expected,'utf8'));
  assert.equal(state.writes,0);
  const released=await handlers.POST(request);
  assert.deepEqual(Buffer.from(await released.arrayBuffer()),bytes);
  const {createHash}=await import('node:crypto');
  assert.equal(state.batch.export_checksum,createHash('sha256').update(bytes).digest('hex'));
  assert.equal(state.batch.export_record_count,2);
  assert.equal(state.batch.export_control_total,200);
});

test('taxable band on locked payroll permits bank file; unresolved or stale withholding never does',async()=>{
 const {handlers,state}=configuredRoute();
 state.rows[0].income_tax_withheld=1;
 state.rows[0].payroll_engine_payload={tax_year:'2026-27',tax_schedule_version:statutory.TY2027_SCHEDULE_VERSION,tax_withholding_status:'calculated',
  tax_withholding_detail:{status:'calculated',annualTaxable:720000,annualTax:1200,withholding:1,totalTaxableIncome:720000,salaryIncomeShare:1,currentGross:120,monthlySalary:120,paymentDate:'2026-12-01',sourceReference:'synthetic projection',band:{lower_bound:600000,upper_bound:1200000,fixed_amount:0,rate_percent:1}}};
 assert.equal((await handlers.GET(request)).status,200);
 assert.equal(state.writes,0);
 state.rows[0].total_salary=121;
 assert.equal((await handlers.GET(request)).status,409);
 assert.equal((await handlers.POST(request)).status,409);
 assert.equal(state.writes,0);
 state.rows[0].total_salary=120;
 state.rows[0].payroll_engine_payload.tax_withholding_status='unresolved_missing_schedule';
 assert.equal((await handlers.POST(request)).status,409);
 assert.equal(state.writes,0);
});