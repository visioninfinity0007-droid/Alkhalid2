'use server';

import { payrollTaxYear, isNovember2026TaxHotfixPeriod } from '@/lib/finance/payroll-tax-year';
import { isTy2027SalarySchedule, type EffectiveSalarySlab } from '@/lib/finance/ty2027-salary-withholding';
import { loadTy2027ProjectionEvidence } from '@/lib/payroll/ty2027-projection-loader';
import { applyTy2027Withholding, skipTy2027Withholding } from '@/lib/payroll/ty2027-withholding-row';
import { revalidatePath } from 'next/cache';
import { createAdminClient, createClient } from '@/lib/supabase/server';
import { requireModuleWrite } from '@/lib/server/finance-permissions';
import {fetchAllRows,fetchAllByIds} from '@/lib/data/fetch-all';
import { calculateCanonicalPayroll, CANONICAL_PAYROLL_VERSION, type CanonicalGuardDay, type PayrollImportedBaseline } from '@/lib/payroll/canonical-engine';
import { type IncomeTaxSlab } from '@/lib/finance/income-tax';
import type { PayrollServiceRevision } from '@/lib/payroll/service-rate-lineage';
import { applyPriorPreparedRate } from '@/lib/payroll/prior-prepared-rate';
import { money, round2 } from '@/lib/payroll/workbook-base-overrides';
import { payrollRefreshReceipt, type PayrollRefreshStage } from '@/lib/payroll/refresh-receipt';
import { markDraftTaxReview } from '@/lib/payroll/draft-tax-review';

function clean(value: FormDataEntryValue | null) {
  const text = String(value ?? '').trim();
  return text.length ? text : null;
}

function fiscalYearLabel(year: number, month: number) { return payrollTaxYear(year, month).fiscalYear; }

async function loadGuardDays(admin: any, startDate: string, endDate: string) {
  const rows: CanonicalGuardDay[] = [];
  const identities = new Set<string>();
  let expected: number | undefined;
  const pageSize=1000;
  for (let from = 0; from < 200_000; from += pageSize) {
    const { data, error, count } = await admin.from('v_payable_guard_day').select('*',{count:'exact'}).gte('work_date', startDate).lte('work_date', endDate)
      // A unique, stable order: ordering by date alone let rows of the same date repeat on one page and
      // drop from the next, so some Guards were paid 27-28 days for a 26-day month (October 2026).
      .order('work_date').order('guard_id').order('deployment_id', { nullsFirst: true }).order('attendance_record_id', { nullsFirst: true })
      .range(from, from + pageSize-1);
    if (error || !Array.isArray(data) || typeof count !== 'number' || !Number.isSafeInteger(count) || count < 0 || count > 200_000) throw new Error('Complete canonical Guard-Day evidence could not be verified.');
    if(expected===undefined)expected=count;
    if(count!==expected || data.length!==Math.min(pageSize,expected-from))throw new Error('Complete canonical Guard-Day evidence changed or was truncated.');
    for(const day of data as CanonicalGuardDay[]){
      const key=JSON.stringify([day.guard_id,day.work_date,day.deployment_id??null,day.attendance_record_id??null]);
      if(!day.guard_id||day.work_date<startDate||day.work_date>endDate||identities.has(key))throw new Error('Canonical Guard-Day evidence contains a duplicate or invalid identity.');
      identities.add(key);rows.push(day);
    }
    if(rows.length===expected)return rows;
  }
  throw new Error('Complete canonical Guard-Day evidence exceeds the supported limit.');
}

export async function generateCalculatedPayroll(formData: FormData) {
  return payrollRefreshReceipt(stage => calculateAndStorePayroll(formData, stage));
}

async function calculateAndStorePayroll(formData: FormData, stage: (next: PayrollRefreshStage) => void) {
  const permission = await requireModuleWrite('payroll');
  if (!permission.ok) throw new Error(permission.error);

  const year = Number(clean(formData.get('year')));
  const month = Number(clean(formData.get('month')));
  if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12) throw new Error('Valid payroll year and month are required.');

  const ty2027=isNovember2026TaxHotfixPeriod(year,month);
  const applyWithholding = ty2027 && formData.get('automatic_withholding') === 'on';
  const daysInMonth = new Date(year, month, 0).getDate();
  const startDate = `${year}-${String(month).padStart(2, '0')}-01`;
  const endDate = `${year}-${String(month).padStart(2, '0')}-${String(daysInMonth).padStart(2, '0')}`;
  const admin = createAdminClient() as any;
  const actor = createClient() as any;
  const {data:profile,error:profileError}=await actor.from('profiles').select('company_id,is_active').eq('id',permission.user.id).maybeSingle();
  if(profileError||!profile?.is_active||profile.company_id!=='akss')throw new Error('AKSS payroll access required.');

  const [days, advancesResult, uniformsResult, existingResult, lockedResult, batchResult, slabsResult] = await Promise.all([
    loadGuardDays(admin, startDate, endDate),
    fetchAllRows(()=>admin.from('advances').select('guard_id,amount').gte('date', startDate).lte('date', endDate).order('id')),
    fetchAllRows(()=>admin.from('uniform_issuance').select('guard_id,amount').gte('issue_date', startDate).lte('issue_date', endDate).order('id')),
    fetchAllRows(()=>admin.from('payroll_records').select('guard_id,working_days,monthly_salary,paid_salary,total_deductions,net_salary,income_tax_withheld,source_flag,payroll_engine_payload').eq('company_id','akss').eq('period_year',year).eq('period_month',month).neq('status','void').order('id')),
    admin.from('payroll_records').select('id').eq('company_id', 'akss').eq('period_year', year).eq('period_month', month).or('is_locked.eq.true,status.eq.paid,payment_status.in.(paid,already_paid)').neq('status', 'void').limit(1),
    admin.from('payroll_batches').select('id,status').eq('company_id', 'akss').eq('period_year', year).eq('period_month', month).order('version_number', { ascending: false }).limit(1).maybeSingle(),
    ty2027 && !applyWithholding ? {data:[],error:null} :
      admin.from('income_tax_slabs').select('lower_bound,upper_bound,fixed_amount,rate_percent,effective_from,effective_to').eq('company_id', 'akss').eq('tax_year', fiscalYearLabel(year, month)).eq('applies_to', 'salaried').lte('effective_from',endDate).or('effective_to.is.null,effective_to.gte.'+startDate),
  ]);

  const queryError = advancesResult.error ?? uniformsResult.error ?? existingResult.error ?? lockedResult.error ?? batchResult.error ?? slabsResult.error;
  if (queryError) throw new Error(`Payroll readiness failed before any data was changed: ${queryError.message}`);
  if (lockedResult.data?.length || ['approved', 'locked', 'exported', 'paid'].includes(batchResult.data?.status ?? '')) {
    throw new Error('This payroll period is already financially finalized. Corrected attendance/commercial data must create an adjustment review instead of recalculating the locked payroll.');
  }
  if (!days.length) throw new Error('No finalized payable Guard-Days exist for this period. Resolve Attendance and Deployment first.');
  const guardIds=Array.from(new Set(days.map(d=>d.guard_id)));
  const scope=new Set<string>();
  for(let i=0;i<guardIds.length;i+=100){
    const {data,error}=await admin.from('guards').select('id').eq('company_id','akss').in('id',guardIds.slice(i,i+100));
    if(error)throw new Error('Payroll source company scope could not be verified.');
    for(const g of data??[])scope.add(g.id);
  }
  if(guardIds.some(id=>!scope.has(id)))throw new Error('Payroll source contains a guard outside AKSS. Resolve the company scope before calculating.');

  const imported: PayrollImportedBaseline[] = (existingResult.data ?? []).flatMap((row: any) => {
    if (!row.guard_id) return [];
    const preserved = row.payroll_engine_payload?.external_baseline ?? row.payroll_engine_payload?.imported_baseline;
    const baseline = row.source_flag !== 'system_generated' ? row : preserved;
    if (!baseline) return [];
    return [{
      guard_id: row.guard_id,
      working_days: baseline.working_days ?? null,
      monthly_salary: baseline.monthly_salary ?? null,
      paid_salary: baseline.paid_salary ?? null,
      total_deductions: baseline.total_deductions ?? null,
      net_salary: baseline.net_salary ?? null,
    }];
  });

  const effectiveSlabs: EffectiveSalarySlab[] = (slabsResult.data ?? []).map((row: any) => ({
    lower_bound: row.lower_bound==null?NaN:Number(row.lower_bound),
    upper_bound: row.upper_bound == null ? null : Number(row.upper_bound),
    fixed_amount: row.fixed_amount==null?NaN:Number(row.fixed_amount),
    rate_percent: row.rate_percent==null?NaN:Number(row.rate_percent),
    effective_from:row.effective_from,effective_to:row.effective_to,
  }));
  const isTY2027=payrollTaxYear(year,month).taxYear===2027;
  const taxSlabs: IncomeTaxSlab[] = isTY2027 ? [] : effectiveSlabs;

  const calculation = calculateCanonicalPayroll({
    days,
    advances: (advancesResult.data ?? []).filter((r:any)=>scope.has(r.guard_id)),
    uniforms: (uniformsResult.data ?? []).filter((r:any)=>scope.has(r.guard_id)),
    imported,
    taxSlabs,
  });
  if (!calculation.rows.length) throw new Error('No calculable payroll rows remain after Guard-Day validation.');

  const overridesByGuard = new Map<string, any>();
  const existingTaxByGuard = new Map<string,unknown>();
  for (const row of existingResult.data ?? []) {
    if(row.guard_id)existingTaxByGuard.set(String(row.guard_id),row.income_tax_withheld);
    const override = row.payroll_engine_payload?.workbook_overrides;
    if (row.guard_id && override && typeof override === 'object') overridesByGuard.set(String(row.guard_id), override);
  }
  const taxCoversMonth=(slabsResult.data??[]).every((s:any)=>s.effective_from<=startDate&&(!s.effective_to||s.effective_to>=endDate));
  if((!ty2027 || applyWithholding) && !taxCoversMonth)throw new Error('Configured tax slabs change within this payroll month; Finance must resolve the applicable period before calculation.');
  // The latest earlier prepared batch is the only eligible carry-forward source.
  // Keep invoice/site-service terms immutable and never reuse old attendance or deductions.
  const {data:priorBatch,error:priorBatchError}=await admin.from('payroll_batches').select('id,period_year,period_month')
    .eq('company_id','akss').in('status',['calculated','exceptions','approved','locked','exported','paid'])
    .or(`period_year.lt.${year},and(period_year.eq.${year},period_month.lt.${month})`)
    .order('period_year',{ascending:false}).order('period_month',{ascending:false}).order('version_number',{ascending:false}).limit(1).maybeSingle();
  if(priorBatchError)throw new Error('Previous prepared payroll could not be verified; no payroll data was changed.');
  const priorRows=priorBatch ? await fetchAllRows(()=>admin.from('payroll_records')
    .select('id,guard_id,period_year,period_month,monthly_salary,salary_payment_responsibility,human_review_required,calculation_review_status,source_flag,payroll_engine_payload')
    .eq('company_id','akss').eq('payroll_batch_id',priorBatch.id).eq('period_year',priorBatch.period_year).eq('period_month',priorBatch.period_month).neq('status','void').order('id')) : {data:[],error:null};
  if(priorRows.error)throw new Error('Previous prepared payroll rates could not be loaded completely; no payroll data was changed.');
  const priorByGuard=new Map<string,any>();
  for(const prior of priorRows.data){if(priorByGuard.has(prior.guard_id))throw new Error('Duplicate prior payroll guard; review before carrying rates forward.');priorByGuard.set(prior.guard_id,prior);}
  // Fetch only candidate post IDs and their bounded predecessor chains. Missing,
  // unapproved or unrelated revisions cannot be used to inherit a payroll rate.
  const revisions=new Map<string,PayrollServiceRevision>();
  const requested=new Set<string>();
  const pendingIds=new Set<string>();
  for(const row of calculation.rows){
    if(!priorByGuard.has(row.guard_id))continue;
    for(const seg of row.payroll_engine_payload?.salary_segments??[]){
      if(seg.site_service_assignment_id)pendingIds.add(String(seg.site_service_assignment_id));
    }
  }
  for(let depth=0;pendingIds.size&&depth<32;depth++){
    const ids=[...pendingIds];pendingIds.clear();
    ids.forEach(id=>requested.add(id));
    const result=await fetchAllByIds<PayrollServiceRevision>((chunk)=>admin.from('site_service_assignments')
      .select('id,company_id,client_id,site_id,product_service_id,shift_template_id,shift_type,service_type,shift_start_time,shift_end_time,scheduled_hours,crosses_midnight,salary_payment_responsibility,approval_status,human_review_required,supersedes_assignment_id,start_date,effective_from,end_date,effective_to')
      .eq('company_id','akss').in('id',chunk).order('id'),ids);
    if(result.error)throw new Error('Payroll service revision history could not be verified; no payroll data was changed.');
    for(const item of result.data){
      if(revisions.has(item.id))throw new Error('Duplicate service revision result; no payroll data was changed.');
      revisions.set(item.id,item);
      if(item.supersedes_assignment_id&&!requested.has(item.supersedes_assignment_id))pendingIds.add(item.supersedes_assignment_id);
    }
  }
  // Read governed individual evidence; missing or invalid individual rows remain unresolved.
  // No batch-wide Finance sign-off or manual verification is required for resolved tax.
  const projections=applyWithholding&&isTy2027SalarySchedule(effectiveSlabs)
    ? await loadTy2027ProjectionEvidence(
      ()=>fetchAllByIds((ids)=>admin.from('akss_salary_tax_projection_evidence')
        .select('company_id,guard_id,period_year,period_month,current_gross,monthly_salary,payment_date,current_taxable_salary,paid_taxable_ytd,remaining_taxable_salary,prior_tax_withheld,other_head_withholding,documented_tax_credits,estimated_total_taxable_income,source_reference,salaried_regime_confirmed')
        .eq('company_id','akss').eq('period_year',year).eq('period_month',month)
        .in('guard_id',ids).order('guard_id'),[...scope]),
      {companyId:'akss',periodYear:year,periodMonth:month,guardIds:[...scope]})
    : new Map();
  const calculatedRows = calculation.rows.map((row: any) => {
    const current=overridesByGuard.get(String(row.guard_id));
    const prepared=applyPriorPreparedRate(row,priorByGuard.get(String(row.guard_id)),current,daysInMonth,taxSlabs,revisions,true);
    if (ty2027) {
      const guardId = String(row.guard_id);
      const priorWithholding = existingTaxByGuard.get(guardId);
      return applyWithholding
        ? applyTy2027Withholding(prepared, effectiveSlabs, projections.get(guardId) ?? null, priorWithholding)
        : skipTy2027Withholding(prepared, priorWithholding);
    }
    return taxSlabs.length?prepared:markDraftTaxReview(prepared,existingTaxByGuard.get(String(row.guard_id)));
  });

  const taxReviewRows=calculatedRows.filter((row:any)=>row.payroll_engine_payload?.tax_withholding_status==='unresolved_missing_schedule').length;
  if(taxReviewRows>0){
    stage('snapshot');
    const {data,error}=await actor.rpc('generate_akss_guarded_tax_draft',{
      p_year:year,p_month:month,p_rows:calculatedRows,p_calculation_version:CANONICAL_PAYROLL_VERSION,
    });
    if(error?.code==='PGRST202'||(!error&&data?.ok===false&&data.contract==='akss-tax-draft-v1'&&data.reason==='safeguards_unavailable')){
      stage('preflight');
      throw new Error('Guarded payroll draft safeguards unavailable.');
    }
    if(error||data?.ok!==true||data.contract!=='akss-tax-draft-v1'||typeof data.batch_id!=='string'||!data.batch_id||data.status!=='exceptions'||data.tax_review_rows!==taxReviewRows)throw new Error('Guarded payroll draft receipt unavailable.');
    stage('controls');
    for(const path of ['/payroll','/payroll/readiness','/reports/monthly-payroll-summary','/dashboard','/operations-inbox'])revalidatePath(path);
    return {taxReviewRows};
  }

  stage('snapshot');
  const { data, error } = await actor.rpc('replace_payroll_snapshot_transaction', {
    p_year: year,
    p_month: month,
    p_rows: calculatedRows,
    p_calculation_version: CANONICAL_PAYROLL_VERSION,
  });
  if (error || data?.ok !== true || typeof data.batch_id !== 'string' || !data.batch_id) throw new Error('Payroll snapshot receipt unavailable.');

  stage('controls');
  try {
    const { data: controls, error: controlsError } = await actor.rpc('refresh_payroll_batch_controls', { p_batch_id: data.batch_id });
    if (controlsError || controls?.ok !== true || controls.batch_id!==data.batch_id || !['calculated','exceptions'].includes(controls.status)) throw new Error('Payroll batch controls receipt unavailable.');
  } finally {
    // A confirmed snapshot may have changed data even if the separate controls RPC fails.
    revalidatePath('/payroll');
    revalidatePath('/payroll/readiness');
    revalidatePath('/reports/monthly-payroll-summary');
    revalidatePath('/dashboard');
    revalidatePath('/operations-inbox');
  }
  return {taxReviewRows:calculatedRows.filter((row:any)=>row.payroll_engine_payload?.tax_withholding_status==='unresolved_missing_schedule').length};
}

export type PayrollWorkbookAdjustmentInput = {
  payroll_id: string;
  expected_updated_at: string;
  working_days?: number;
  monthly_salary?: number;
  ot_shifts?: number;
  eobi?: number;
  apsaa_training?: number;
  apsaa_firing?: number;
  uniform?: number;
  advance?: number;
  fine?: number;
  allowance?: number;
  allowance_mode?: 'fixed' | 'prorated_monthly' | 'system_seed';
  allowance_basis_amount?: number | null;
  allowance_rate?: number | null;
  payment_status?: 'pending' | 'ready' | 'hold' | 'debit_blocked' | 'paid' | 'already_paid';
  payment_method?: 'bank' | 'jazzcash' | 'cash' | 'other' | null;
  payment_date?: string | null;
  payment_reference?: string | null;
  payment_note?: string | null;
};

/** Optional operator check; actual calculation and financial controls determine approval eligibility. */
export async function verifyPayrollRows(ids: string[], verified: boolean) {
  const permission = await requireModuleWrite('payroll');
  if (!permission.ok) return { success: false as const, error: permission.error };
  if (!ids.length) return { success: false as const, error: 'Choose at least one payroll row.' };
  const supabase = createClient() as any;
  const { data, error } = await supabase.rpc('verify_payroll_records', { p_record_ids: ids, p_verified: verified });
  if (error || !data?.ok) return { success: false as const, error: error?.message ?? 'Verification could not be saved.' };
  revalidatePath('/payroll');
  return { success: true as const, changed: Number(data.changed ?? 0), at: verified ? new Date().toISOString() : null };
}

export async function savePayrollWorkbookAdjustments(rows: PayrollWorkbookAdjustmentInput[]) {
  try {
    const permission = await requireModuleWrite('payroll');
    if (!permission.ok) return { success: false as const, error: permission.error };
    if (!Array.isArray(rows) || !rows.length) return { success: false as const, error: 'No payroll worksheet changes were supplied.' };
    if (rows.length > 1000) return { success: false as const, error: 'Save at most 1000 payroll rows at a time.' };
    if (rows.some(row => typeof row.expected_updated_at !== 'string' || !row.expected_updated_at.trim())) return { success: false as const, error: 'Payroll revision is unavailable. Reload before saving.' };

    const numericKeys = ['working_days', 'monthly_salary', 'ot_shifts', 'eobi', 'apsaa_training', 'apsaa_firing', 'uniform', 'advance', 'fine', 'allowance'] as const;
    if (new Set(rows.map(row => row.payroll_id)).size !== rows.length) return { success: false as const, error: 'Duplicate payroll row.' };
    const normalized = rows.map(row => {
      const patch: PayrollWorkbookAdjustmentInput = { payroll_id: String(row.payroll_id), expected_updated_at: row.expected_updated_at };
      for (const key of numericKeys) {
        if (row[key] === undefined) continue;
        const value = row[key];
        if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 100000000 || (key === 'ot_shifts' && !Number.isInteger(value))) throw new Error('Invalid payroll value: ' + key);
        patch[key] = value;
      }
      if (row.allowance !== undefined) {
        patch.allowance_mode = row.allowance_mode ?? 'fixed';
        patch.allowance_basis_amount = row.allowance_basis_amount ?? null;
        patch.allowance_rate = row.allowance_rate ?? null;
      }
      if (row.payment_status !== undefined) patch.payment_status = row.payment_status;
      if (row.payment_method !== undefined) patch.payment_method = row.payment_method;
      if (row.payment_date !== undefined) patch.payment_date = row.payment_date || null;
      if (row.payment_reference !== undefined) patch.payment_reference = row.payment_reference?.trim() || null;
      if (row.payment_note !== undefined) patch.payment_note = row.payment_note?.trim() || null;
      if (Object.keys(patch).length === 2) throw new Error('No changes supplied for payroll row.');
      return patch;
    });

    const supabase = createClient() as any;
    const { data, error } = await supabase.rpc('save_payroll_workbook_adjustments', { p_payload: { rows: normalized } });
    if (error) return { success: false as const, error: error.message };
    if (!data?.ok) return { success: false as const, error: 'Payroll worksheet changes were not committed.' };

    revalidatePath('/payroll');
    revalidatePath('/payroll/readiness');
    revalidatePath('/reports/monthly-payroll-summary');
    revalidatePath('/dashboard');
    return { success: true as const, updated: Number(data.updated ?? normalized.length), batch: data.batch ?? null };
  } catch (error) {
    return { success: false as const, error: error instanceof Error ? error.message : 'Payroll worksheet changes could not be saved.' };
  }
}

/** One salary for the whole month on a multi-Site row (staff decision; 19 Nov meeting). */
export async function savePayrollFlatBase(payrollId: string, days: number, monthlySalary: number) {
  if (!Number.isInteger(days) || days < 0 || !Number.isFinite(monthlySalary) || monthlySalary < 0) {
    return { success: false as const, error: 'Enter whole payable days and a valid monthly salary.' };
  }
  try {
    const permission = await requireModuleWrite('payroll');
    if (!permission.ok) return { success: false as const, error: permission.error };
    const supabase = createClient() as any;
    const { data, error } = await supabase.rpc('save_payroll_flat_base', { p_payroll_id: payrollId, p_days: days, p_monthly_salary: monthlySalary });
    if (error) return { success: false as const, error: error.message };
    revalidatePath('/payroll');
    return { success: true as const, paidSalary: Number(data?.paid_salary ?? 0) };
  } catch (error) {
    return { success: false as const, error: error instanceof Error ? error.message : 'Salary could not be saved.' };
  }
}

/** Per-Site days and salary of a multi-Site payroll row (Salman, 18 Nov: changes on the multi rates). */
export async function savePayrollSiteSplit(payrollId: string, segments: Array<{ key: string; days: number; monthly_salary: number }>) {
  if (!Array.isArray(segments) || !segments.length || segments.some((segment) =>
    !segment?.key || !Number.isInteger(segment.days) || segment.days < 0
    || !Number.isFinite(segment.monthly_salary) || segment.monthly_salary < 0
  )) {
    return { success: false as const, error: 'Enter whole payable days and a valid salary for each site.' };
  }
  try {
    const permission = await requireModuleWrite('payroll');
    if (!permission.ok) return { success: false as const, error: permission.error };
    const supabase = createClient() as any;
    const { data, error } = await supabase.rpc('save_payroll_site_split', {
      p_payroll_id: payrollId,
      p_segments: segments,
    });
    if (error) return { success: false as const, error: error.message };
    revalidatePath('/payroll');
    return { success: true as const, paidSalary: Number(data?.paid_salary ?? 0) };
  } catch (error) {
    return { success: false as const, error: error instanceof Error ? error.message : 'Site split could not be saved.' };
  }
}

export type PayrollPaymentDispositionInput = Pick<PayrollWorkbookAdjustmentInput,
  'payroll_id' | 'expected_updated_at' | 'payment_status' | 'payment_method' | 'payment_date' | 'payment_reference' | 'payment_note'>;

export async function savePayrollPaymentDispositions(rows: PayrollPaymentDispositionInput[]) {
  try {
    const permission = await requireModuleWrite('payroll');
    if (!permission.ok) return { success: false as const, error: permission.error };
    if (!Array.isArray(rows) || !rows.length) return { success: false as const, error: 'No payment disposition changes were supplied.' };
    if (rows.length > 1000) return { success: false as const, error: 'Save at most 1000 payment rows at a time.' };
    if (rows.some(row => typeof row.expected_updated_at !== 'string' || !row.expected_updated_at.trim())) return { success: false as const, error: 'Payroll revision is unavailable. Reload before saving.' };

    const normalized = rows.map((row) => ({
      payroll_id: String(row.payroll_id),
      expected_updated_at: row.expected_updated_at,
      payment_status: row.payment_status ?? 'pending',
      payment_method: row.payment_method ?? null,
      payment_date: row.payment_date || null,
      payment_reference: row.payment_reference?.trim() || null,
      payment_note: row.payment_note?.trim() || null,
    }));
    const supabase = createClient() as any;
    const { data, error } = await supabase.rpc('save_payroll_payment_dispositions', { p_payload: { rows: normalized } });
    if (error) return { success: false as const, error: error.message };
    if (!data?.ok) return { success: false as const, error: 'Payment disposition changes were not committed.' };

    revalidatePath('/payroll');
    revalidatePath('/dashboard');
    return { success: true as const, updated: Number(data.updated ?? normalized.length) };
  } catch (error) {
    return { success: false as const, error: error instanceof Error ? error.message : 'Payment disposition changes could not be saved.' };
  }
}


export async function savePayrollSalaryBulk(rows: import('@/components/payroll/salary-bulk').SalaryBulkPatch[]) {
  try {
    const permission=await requireModuleWrite('payroll');
    if(!permission.ok)return {success:false as const,error:permission.error};
    if(!Array.isArray(rows)||rows.length<1||rows.length>200)return {success:false as const,error:'Select 1 to 200 rows.'};
    const supabase=createClient() as any;
    const {data,error}=await supabase.rpc('save_payroll_salary_bulk',{p_rows:rows});
    if(error)return {success:false as const,error:error.message};
    if(!Array.isArray(data)||data.length!==rows.length)return {success:false as const,error:'Unexpected receipt. Reload before retrying.'};
    revalidatePath('/payroll');revalidatePath('/payroll/readiness');
    return {success:true as const,updated:data.length};
  }catch(error){return {success:false as const,error:error instanceof Error?error.message:'Salary save failed.'};}
}
