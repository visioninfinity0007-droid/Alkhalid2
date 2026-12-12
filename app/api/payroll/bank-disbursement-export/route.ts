import { taxWithholdingReadyForFinalization, taxWithholdingResolved } from '@/lib/payroll/ty2027-tax-status';
import { createClient } from '@/lib/supabase/server';
import { csvResponse } from '@/lib/server/csv';
import { forbiddenResponse, requireModuleExport } from '@/lib/server/finance-permissions';
import { getAkssBusinessDate } from '@/lib/date/business-date';
import { CANONICAL_PAYROLL_VERSION } from '@/lib/payroll/canonical-engine';
import { createHash } from 'crypto';

export const dynamic = 'force-dynamic';

type ExportRow = [string, string, string, string, string, string, string];
type BuildResult =
  | { ok: false; response: Response }
  | { ok: true; supabase: any; batch: any; rows: ExportRow[]; filename: string; checksum: string; bankControlTotal: number };

function hasBlockingReview(row:any,year:number,month:number,paymentDate:string|null){
  const taxResolved=taxWithholdingResolved(row,year,month,paymentDate);
  const reasons=row.payroll_engine_payload?.review_reasons;
  const taxOnlyReview=row.calculation_review_status==='tax_review'&&Array.isArray(reasons)&&reasons.length===0&&taxResolved;
  return !taxWithholdingReadyForFinalization(row,year,month,paymentDate)||(row.human_review_required&&!taxOnlyReview);
}
// Building the file is read-only; recording `status:'exported'` is not. They are split so the GET
// below can never mutate the batch: Next prefetches internal links on hover/viewport, so a mutating
// GET could flip a locked batch to `exported` without anyone deliberately clicking. Marking the
// batch exported now happens only on POST, which a browser never issues speculatively.
async function buildBankExport(request: Request): Promise<BuildResult> {
  const permission = await requireModuleExport('payroll');
  if (!permission.ok) return { ok: false, response: forbiddenResponse(permission.error) };
  if (permission.companyId !== 'akss') return { ok: false, response: forbiddenResponse('AKSS payroll access required') };

  const url = new URL(request.url);
  const [businessYear, businessMonth] = getAkssBusinessDate().split('-').map(Number);
  const year = Number(url.searchParams.get('year') ?? businessYear);
  const month = Number(url.searchParams.get('month') ?? businessMonth);
  const supabase = createClient() as any;
  const fail = (error: string, status: number): BuildResult => ({ ok: false, response: Response.json({ ok: false, error }, { status }) });

  if (!Number.isInteger(year) || year < 2000 || year > 2100 || !Number.isInteger(month) || month < 1 || month > 12) return fail('Valid payroll period required.',400);
  const { data: batch, error: batchError } = await supabase.from('payroll_batches').select('*')
    .eq('company_id','akss').eq('period_year', year).eq('period_month', month)
    .in('status', ['locked', 'exported'])
    .order('version_number', { ascending: false }).limit(1).maybeSingle();
  if (batchError || !batch) return fail('Payroll must be approved and locked before bank export.', 409);
  if (!batch.debit_account || !batch.value_date) return fail('Payroll batch debit account and value date are required.', 409);

  const [{ data: dependency, error: dependencyError }, { data: versions, count: versionCount, error: versionError }] = await Promise.all([
    supabase.from('financial_dependency_state').select('state,dirty_reason')
      .eq('company_id', batch.company_id).eq('module', 'payroll').eq('period_year', year).eq('period_month', month).maybeSingle(),
    supabase.from('payroll_records').select('id,calculation_version,human_review_required,calculation_review_status,payroll_engine_payload,total_salary,allowance,monthly_salary,income_tax_withheld,salary_payment_responsibility,company_paid_amount', { count: 'exact' })
      .eq('company_id','akss').eq('payroll_batch_id', batch.id).neq('status', 'void').limit(5000),
  ]);
  if (dependencyError || versionError) return fail(dependencyError?.message ?? versionError?.message ?? 'Payroll export controls could not be verified.', 500);
  if (dependency?.state === 'stale' || dependency?.state === 'adjustment_required') {
    return fail(`Bank export is blocked because Payroll is ${dependency.state}: ${dependency.dirty_reason ?? 'upstream financial evidence changed'}.`, 409);
  }
  if (!versions || versionCount !== versions.length) {
    return fail('The full payroll batch could not be checked for calculation versions. Ask Finance support to review the batch before export.', 409);
  }
  if(versions.some((row:any)=>hasBlockingReview(row,year,month,batch.value_date)))return fail('Operational review exceptions and genuinely unresolved withholding must be resolved before bank export. A correctly calculated tax band does not require manual review.',409);
  const legacyCount = versions.filter((row: any) => row.calculation_version !== CANONICAL_PAYROLL_VERSION).length;
  if (legacyCount) return fail(`${legacyCount} payroll row(s) still use a legacy calculation. Recalculate the mutable period with ${CANONICAL_PAYROLL_VERSION} before any financial finalization/export.`, 409);

  const { data, count, error } = await supabase.from('payroll_records').select(`
    id,period_year,period_month,company_paid_amount,net_salary,human_review_required,calculation_review_status,payroll_engine_payload,total_salary,allowance,monthly_salary,income_tax_withheld,salary_payment_responsibility,payment_status,payment_method,payment_reference,payment_note,
    guard:guards(k_no,name,company_id,bank_name,bank_account_no,cell_number)
  `, { count: 'exact' })
    .eq('company_id','akss').eq('payroll_batch_id', batch.id)
    .eq('payment_status', 'ready')
    .eq('payment_method', 'bank')
    .gt('company_paid_amount', 0)
    .neq('status', 'void')
    .order('company_paid_amount', { ascending: false })
    .order('id', { ascending: true })
    .limit(5000);
  if (error) return fail(error.message, 500);
  if (!data || count !== data.length) {
    return fail('The full list of Bank / Ready rows could not be loaded. Ask Finance support to review the batch before export.', 409);
  }
  if (!(data ?? []).length) return fail('No Bank / Ready payroll rows are available for export. Set each bank-paid employee to Ready + Bank in the Payroll Worksheet first.', 409);

  const invalidRows = (data ?? []).filter((row: any) =>
    row.guard?.company_id !== 'akss'
    || !row.guard?.bank_account_no
    || !row.guard?.cell_number
    || !Number.isFinite(Number(row.company_paid_amount))
    || Number(row.company_paid_amount) <= 0
    || hasBlockingReview(row,year,month,batch.value_date));
  if (invalidRows.length) {
    return fail(`${invalidRows.length} Bank / Ready row(s) have missing bank/mobile/amount data or unresolved review exceptions. Fix only those affected Guard/payroll rows before export.`, 409);
  }

  const rows: ExportRow[] = (data ?? []).map((row: any, index: number): ExportRow => [
    String(row.guard.name),
    String(row.guard.bank_account_no),
    Number(row.company_paid_amount).toFixed(2),
    String(row.payment_reference || `${batch.reference_prefix ?? 'Payroll'}${String(index + 1000).padStart(4, '0')}`),
    String(row.guard.cell_number),
    String(batch.debit_account),
    String(batch.value_date),
  ]);
  const rawCsv = rows.map((row: ExportRow) => row.map((value: string) => `"${value.replace(/"/g, '""')}"`).join(',')).join('\r\n');
  const bankControlTotal = Number(rows.reduce((sum: number, row: ExportRow) => sum + Number(row[2]), 0).toFixed(2));
  const checksum = createHash('sha256').update(rawCsv).digest('hex');
  if (batch.status === 'exported' && batch.export_checksum !== checksum) {
    return fail('Bank data changed since release. Review the batch and use the audited export revert before releasing a replacement.', 409);
  }

  const filename = batch.export_filename ?? `akss-bank-payroll-${year}-${String(month).padStart(2, '0')}-v${batch.version_number}.csv`;

  return { ok: true, supabase, batch, rows, filename, checksum, bankControlTotal };
}

// Read-only download. Safe to prefetch, re-run and hand to an auditor; it never changes batch state.
export async function GET(request: Request) {
  const built = await buildBankExport(request);
  if (!built.ok) return built.response;
  return csvResponse(built.filename, null, built.rows);
}

// Deliberate release: same file, plus the export control record that moves the batch to `exported`.
export async function POST(request: Request) {
  const built = await buildBankExport(request);
  if (!built.ok) return built.response;
  const { supabase, batch, rows, filename, checksum, bankControlTotal } = built;
  const {data: receipt,error: exportError}=await supabase.rpc('release_akss_payroll_bank_export',{p_batch:batch.id,p_checksum:checksum,p_count:rows.length,p_total:bankControlTotal});
  if(exportError || receipt?.ok!==true || receipt.id!==batch.id || receipt.checksum!==checksum || receipt.filename!==filename || receipt.status!=='exported')return Response.json({ok:false,error:exportError?.message??'Bank release receipt did not match the requested file. Reload and review.'},{status:409});
  return csvResponse(filename, null, rows);
}
