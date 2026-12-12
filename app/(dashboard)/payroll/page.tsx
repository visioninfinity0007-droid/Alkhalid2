import { taxWithholdingReadyForFinalization, taxWithholdingLabel } from '@/lib/payroll/ty2027-tax-status';
import Link from 'next/link';
import { fetchAllRows, fetchAllByIds } from '@/lib/data/fetch-all';
import { AlertTriangle, CheckCircle2, FileDown, Lock, Wallet, Wrench } from 'lucide-react';
import { createAdminClient } from '@/lib/supabase/server';
import { getAkssBusinessDate } from '@/lib/date/business-date';
import { requireModuleRead, requireModuleWrite } from '@/lib/server/finance-permissions';
import { CANONICAL_PAYROLL_VERSION } from '@/lib/payroll/canonical-engine';
import { PageHeader } from '@/components/layout/page-header';
import { EmptyState } from '@/components/shared/empty-state';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { formatNumber, formatPKR } from '@/lib/utils';
import { PayrollFilter } from '@/components/payroll/payroll-filter';
import { PayrollWorksheet, type PayrollLocationSlice, type PayrollWorksheetRow } from '@/components/payroll/payroll-worksheet';
import { ConfirmSubmitButton } from '@/components/shared/confirm-submit-button';
import { BankExcelDownload, PayrollApprovalButton, PayrollClearFilters, PayrollRefreshControls } from '@/components/payroll/payroll-refresh-controls';
import { reviewPayrollBatch, disbursePayrollBatch, revertPayrollExport } from './actions';

interface PayrollPageProps {
  searchParams: { year?: string; month?: string; client?: string; site?: string; date?: string; q?: string };
}

const months = [
  { value: 1, label: 'January' }, { value: 2, label: 'February' }, { value: 3, label: 'March' },
  { value: 4, label: 'April' }, { value: 5, label: 'May' }, { value: 6, label: 'June' },
  { value: 7, label: 'July' }, { value: 8, label: 'August' }, { value: 9, label: 'September' },
  { value: 10, label: 'October' }, { value: 11, label: 'November' }, { value: 12, label: 'December' },
];
const deductionKeys = ['eobi', 'apsaa_training', 'apsaa_firing', 'uniform', 'advance', 'fine'] as const;

function numberValue(value: unknown) {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

function round2(value: number) {
  return Number(value.toFixed(2));
}

function roundToTen(value: number) {
  return Math.round((value + Number.EPSILON) / 10) * 10;
}

export default async function PayrollPage({ searchParams }: PayrollPageProps) {
  const readPermission = await requireModuleRead('payroll');
  if (!readPermission.ok) {
    return <><PageHeader title="Payroll" description="Restricted financial module" /><Card><CardContent className="p-6 text-sm text-muted-foreground">{readPermission.error}</CardContent></Card></>;
  }

  const writePermission = await requireModuleWrite('payroll');
  const canWrite = writePermission.ok;
  const admin = createAdminClient() as any;
  const {data:actor,error:actorError}=await admin.from('profiles').select('company_id,is_active').eq('id',readPermission.user.id).maybeSingle();
  if(actorError||!actor?.is_active||actor.company_id!=='akss')return <p className="p-6">AKSS payroll access required.</p>;
  const businessDate = getAkssBusinessDate();
  const [businessYear, businessMonth] = businessDate.split('-').map(Number);
  const requestedYear = Number(searchParams.year);
  const requestedMonth = Number(searchParams.month);
  const selectedYear = searchParams.year && Number.isInteger(requestedYear) && requestedYear >= 2000 && requestedYear <= 2100 ? requestedYear : businessYear;
  const selectedMonth = searchParams.month && Number.isInteger(requestedMonth) && requestedMonth >= 1 && requestedMonth <= 12 ? requestedMonth : businessMonth;
  const daysInMonth = new Date(selectedYear, selectedMonth, 0).getDate();
  const startDate = `${selectedYear}-${String(selectedMonth).padStart(2, '0')}-01`;
  const endDate = `${selectedYear}-${String(selectedMonth).padStart(2, '0')}-${String(daysInMonth).padStart(2, '0')}`;
  const selectedClient = searchParams.client ?? '';
  const selectedSite = searchParams.site ?? '';
  const selectedDate = searchParams.date?.match(/^\d{4}-\d{2}-\d{2}$/) ? searchParams.date : '';
  const q = searchParams.q?.trim().toLowerCase() ?? '';
  const hasRowFilters = Boolean(selectedClient || selectedSite || q);
  const hasAnyFilters = Boolean(hasRowFilters || selectedDate);

  const [recordsResult, clientsResult, sitesResult, dayResult, batchResult, dependencyResult] = await Promise.all([
    fetchAllRows(() => admin.from('payroll_records').select('id,updated_at,verified_at,verified_by,guard_id,site_id,payroll_batch_id,working_days,monthly_salary,paid_salary,ot_hours,ot_rate,ot_amount,allowance,total_salary,total_deductions,income_tax_withheld,net_salary,salary_payment_responsibility,client_paid_amount,company_paid_amount,is_locked,status,human_review_required,calculation_review_status,calculation_version,payroll_engine_payload,payment_status,payment_method,payment_date,payment_reference,payment_note,guard:guards(k_no,name),site:sites(id,name,display_name,client_id,client:clients(name,display_name))').eq('company_id','akss').eq('period_year', selectedYear).eq('period_month', selectedMonth).neq('status', 'void').order('id')),
    admin.from('clients').select('id,name,display_name').eq('company_id','akss').eq('is_operational_active', true).is('master_client_id', null).order('name'),
    admin.from('sites').select('id,name,display_name,client_id').eq('company_id','akss').eq('is_operational_active', true).is('master_site_id', null).order('name'),
    fetchAllRows(() => admin.from('v_payable_guard_day').select('guard_id,k_no,guard_name,work_date,attendance_record_id,deployment_id,assignment_type,normal_evidence_count,client_id,client_name,site_id,site_name,monthly_salary,earned_salary,salary_payment_responsibility,ot_hours,ot_rate,overtime_amount,requires_review,overtime_deployment_id,overtime_site_id,overtime_client_id,overtime_shift_type').gte('work_date', startDate).lte('work_date', endDate).order('work_date').order('guard_id').order('deployment_id',{nullsFirst:true}).order('attendance_record_id',{nullsFirst:true})),
    admin.from('payroll_batches').select('*').eq('company_id', 'akss').eq('period_year', selectedYear).eq('period_month', selectedMonth).order('version_number', { ascending: false }).limit(1).maybeSingle(),
    admin.from('financial_dependency_state').select('*').eq('company_id', 'akss').eq('module', 'payroll').eq('period_year', selectedYear).eq('period_month', selectedMonth).maybeSingle(),
  ]);

  let loadError = recordsResult.error ?? clientsResult.error ?? sitesResult.error ?? dayResult.error ?? batchResult.error ?? dependencyResult.error;
  const allRecords = recordsResult.data ?? [];
  const sourceGuardIds=Array.from(new Set<string>((dayResult.data??[]).map((r:any)=>String(r.guard_id))));
  const dayScope=await fetchAllByIds((ids:string[])=>admin.from('guards').select('id').eq('company_id','akss').in('id',ids).order('id'),sourceGuardIds);
  const scopedGuardIds=new Set(dayScope.data.map((r:any)=>String(r.id)));
  loadError=loadError??dayScope.error??(sourceGuardIds.some(id=>!scopedGuardIds.has(id))?{message:'Guard-day company scope inconsistent.'}:null);
  const allDayRows=dayScope.error?[]:(dayResult.data??[]).filter((r:any)=>scopedGuardIds.has(String(r.guard_id)));
  const payrollIds = allRecords.map((record: any) => String(record.id));
  const [deductionsResult, allowancesResult] = payrollIds.length ? await Promise.all([
    fetchAllByIds((ids: string[]) => admin.from('payroll_deductions').select('payroll_id,adjustment_key,type,deduction_type,amount,is_system_generated,calculation_mode,basis_amount,rate_value').in('payroll_id', ids).order('payroll_id').order('id'), payrollIds),
    fetchAllByIds((ids: string[]) => admin.from('payroll_allowances').select('payroll_id,adjustment_key,type,allowance_type,amount,is_system_generated,calculation_mode,basis_amount,rate_value').in('payroll_id', ids).order('payroll_id').order('id'), payrollIds),
  ]) : [{ data: [], error: null }, { data: [], error: null }];
  loadError = loadError ?? deductionsResult.error ?? allowancesResult.error;

  const deductionByPayroll = new Map<string, Record<string, number>>();
  for (const item of deductionsResult.data ?? []) {
    const payrollId = String((item as any).payroll_id);
    const key = String((item as any).adjustment_key ?? (item as any).deduction_type ?? (item as any).type ?? '');
    const current = deductionByPayroll.get(payrollId) ?? {};
    current[key] = (current[key] ?? 0) + numberValue((item as any).amount);
    deductionByPayroll.set(payrollId, current);
  }
  const allowanceByPayroll = new Map<string, number>();
  const extraAllowanceByPayroll = new Map<string, number>();
  for (const item of allowancesResult.data ?? []) {
    const payrollId = String((item as any).payroll_id);
    const key = String((item as any).adjustment_key ?? (item as any).allowance_type ?? (item as any).type ?? '');
    const target = key === 'allowance' ? allowanceByPayroll : extraAllowanceByPayroll;
    target.set(payrollId,(target.get(payrollId)??0)+numberValue((item as any).amount));
  }

  const overtimeByGuard = new Map<string, Map<string, { siteName: string; hours: number }>>();
  const siteNames = new Map<string, string>();
  for (const row of allDayRows) {
    if (row.site_id && row.site_name) siteNames.set(String(row.site_id), String(row.site_name));
  }
  for (const site of sitesResult.data ?? []) {
    siteNames.set(String(site.id), String(site.display_name ?? site.name));
  }
  const scopeRowsByGuard = new Map<string, any[]>();
  const locationSlicesByGuard = new Map<string, Map<string, PayrollLocationSlice>>();
  for (const row of allDayRows) {
    const guardId = String(row.guard_id ?? '');
    if (!guardId) continue;
    const hasNormalDuty = Boolean(row.deployment_id);
    const hasOtDuty = numberValue(row.ot_hours) > 0;
    if (hasNormalDuty || hasOtDuty) {
      const current = scopeRowsByGuard.get(guardId) ?? [];
      current.push(row);
      scopeRowsByGuard.set(guardId, current);
    }
    if (hasOtDuty) {
      const destination = String(row.overtime_site_id ?? '');
      const siteHours = overtimeByGuard.get(guardId) ?? new Map<string, { siteName: string; hours: number }>();
      const previous = siteHours.get(destination);
      siteHours.set(destination, {
        siteName: siteNames.get(destination) ?? 'Site unavailable',
        hours: (previous?.hours ?? 0) + numberValue(row.ot_hours),
      });
      overtimeByGuard.set(guardId, siteHours);
    }
    if (!hasNormalDuty) continue;

    const clientName = String(row.client_name ?? 'Unknown Client');
    const siteName = String(row.site_name ?? 'Unknown Site');
    const salary = numberValue(row.monthly_salary);
    const key = `${row.client_id ?? clientName}|${row.site_id ?? siteName}|${salary}`;
    const slices = locationSlicesByGuard.get(guardId) ?? new Map<string, PayrollLocationSlice>();
    const existing = slices.get(key) ?? {
      key,
      site_id: row.site_id ?? null,
      client_name: clientName,
      site_name: siteName,
      days: 0,
      monthly_salary: salary,
      base_amount: 0,
      first_date: row.work_date,
      last_date: row.work_date,
      client_paid: String(row.salary_payment_responsibility ?? '') === 'client',
    };
    existing.days += 1;
    if (salary > 0) existing.base_amount = round2(existing.base_amount + salary / daysInMonth);
    if (row.work_date < existing.first_date) existing.first_date = row.work_date;
    if (row.work_date > existing.last_date) existing.last_date = row.work_date;
    slices.set(key, existing);
    locationSlicesByGuard.set(guardId, slices);
  }

  const records = allRecords.filter((record: any) => {
    const guardScopeRows = scopeRowsByGuard.get(String(record.guard_id)) ?? [];
    if (selectedSite && !guardScopeRows.some((row: any) => row.site_id === selectedSite || row.overtime_site_id === selectedSite)) return false;
    if (selectedClient && !guardScopeRows.some((row: any) => row.client_id === selectedClient || row.overtime_client_id === selectedClient)) return false;
    if (q && !`${record.guard?.name ?? ''} ${record.guard?.k_no ?? ''}`.toLowerCase().includes(q.replace(/^k-?/, ''))) return false;
    return true;
  });

  const adjustmentValues = (record: any) => {
    const deductionLines = deductionByPayroll.get(String(record.id)) ?? {};
    const namedDeductionTotal = deductionKeys.reduce((sum, key) => sum + numberValue(deductionLines[key]), 0);
    const lineDeductionTotal = Object.values(deductionLines).reduce((sum,n)=>sum+numberValue(n),0);
    const canonical = record.calculation_version === CANONICAL_PAYROLL_VERSION;
    const deductions = canonical ? lineDeductionTotal : (lineDeductionTotal || numberValue(record.total_deductions));
    const extraAllowance = numberValue(extraAllowanceByPayroll.get(String(record.id)));
    const allowance = allowanceByPayroll.has(String(record.id)) ? numberValue(allowanceByPayroll.get(String(record.id))) : (canonical || extraAllowanceByPayroll.has(String(record.id)) ? 0 : numberValue(record.allowance));
    const gross = numberValue(record.paid_salary) + numberValue(record.ot_amount);
    const net = canonical ? gross - deductions + allowance + extraAllowance - numberValue(record.income_tax_withheld) : numberValue(record.net_salary);
    return { deductionLines, deductions, allowance, extraAllowance, extraDeductions: deductions - namedDeductionTotal, gross, net };
  };

  const worksheetRows: PayrollWorksheetRow[] = records.map((record: any) => {
    const values = adjustmentValues(record);
    const locations = [...(locationSlicesByGuard.get(String(record.guard_id))?.values() ?? [])]
      .sort((a, b) => a.first_date.localeCompare(b.first_date) || a.client_name.localeCompare(b.client_name) || a.site_name.localeCompare(b.site_name));
    const fallbackClient = record.site?.client?.display_name ?? record.site?.client?.name ?? '';
    const fallbackSite = record.site?.display_name ?? record.site?.name ?? null;
    const locationText = locations.length
      ? locations.map((location) => `${location.client_name} · ${location.site_name}`).join(' | ')
      : fallbackSite ? `${fallbackClient ? `${fallbackClient} · ` : ''}${fallbackSite}` : null;

    return {
      id: String(record.id),
      guard_name: String(record.guard?.name ?? 'Guard'),
      k_no: record.guard?.k_no ?? null,
      site_name: locationText,
      locations,
      segments: Array.isArray(record.payroll_engine_payload?.salary_segments) ? record.payroll_engine_payload.salary_segments : [],
      overtime_locations: Array.from(overtimeByGuard.get(String(record.guard_id)) ?? [], ([key, detail]) => ({
        key,
        ...detail,
      })).sort((left, right) => left.siteName.localeCompare(right.siteName)),
      flat_base: record.payroll_engine_payload?.workbook_overrides?.flat === true,
      individual_base_override: Boolean(record.payroll_engine_payload?.workbook_overrides && !record.payroll_engine_payload.workbook_overrides.rate_only_base &&
        ['working_days','monthly_salary','site_split','flat'].some(k=>Object.prototype.hasOwnProperty.call(record.payroll_engine_payload.workbook_overrides,k))),
      attendance_payable_days: !loadError ? locations.reduce((total,location)=>total+location.days,0) : undefined,
      attendance_correction_ready: !loadError && (scopeRowsByGuard.get(String(record.guard_id))??[]).every(row=>!row.requires_review && numberValue(row.normal_evidence_count)<=1),
      working_days: numberValue(record.working_days),
      monthly_salary: numberValue(record.monthly_salary),
      paid_salary: numberValue(record.paid_salary),
      ot_hours: numberValue(record.ot_hours),
      ot_rate: numberValue(record.ot_rate),
      ot_amount: numberValue(record.ot_amount),
      total_salary: numberValue(record.total_salary),
      eobi: numberValue(values.deductionLines.eobi),
      apsaa_training: numberValue(values.deductionLines.apsaa_training),
      apsaa_firing: numberValue(values.deductionLines.apsaa_firing),
      uniform: numberValue(values.deductionLines.uniform),
      advance: numberValue(values.deductionLines.advance),
      fine: numberValue(values.deductionLines.fine),
      allowance: values.allowance,
      extra_allowance: values.extraAllowance,
      extra_deductions: values.extraDeductions,
      income_tax_withheld: numberValue(record.income_tax_withheld),
      tax_withholding_label: taxWithholdingLabel(record,selectedYear,selectedMonth),
      net_salary: values.net,
      payment_status: (record.payment_status ?? 'pending') as PayrollWorksheetRow['payment_status'],
      payment_method: (record.payment_method ?? null) as PayrollWorksheetRow['payment_method'],
      payment_date: record.payment_date ?? null,
      payment_reference: record.payment_reference ?? null,
      payment_note: record.payment_note ?? null,
      updated_at: record.updated_at ?? null,
      record_status: String(record.status ?? ''),
      salary_payment_responsibility: String(record.salary_payment_responsibility ?? ''),
      is_locked: Boolean(record.is_locked),
      base_edit_blocked: record.payroll_engine_payload?.multiple_effective_rates === true || record.payroll_engine_payload?.base_salary_complete === false,
      human_review_required: Boolean(record.human_review_required),
      calculation_review_status: record.calculation_review_status ?? null,
      calculation_version: record.calculation_version ?? null,
      verified_at: record.verified_at ?? null,
    };
  });

  const guardDays = allDayRows.filter((row: any) => {
    if (selectedDate && row.work_date !== selectedDate) return false;
    if (selectedClient && row.client_id !== selectedClient && row.overtime_client_id !== selectedClient) return false;
    if (selectedSite && row.site_id !== selectedSite && row.overtime_site_id !== selectedSite) return false;
    if (q && !`${row.guard_name ?? ''} ${row.k_no ?? ''}`.toLowerCase().includes(q.replace(/^k-?/, ''))) return false;
    return true;
  });

  const evidenceByGuard = new Map<string, any>();
  for (const row of guardDays) {
    const current = evidenceByGuard.get(row.guard_id) ?? { ...row, working_days: 0, earned_salary: 0, ot_hours: 0, overtime_amount: 0, rates: new Set<number>(), review: false, latestNormalDate: '', latestContextDate: '' };
    const hasNormalDuty = Boolean(row.deployment_id);
    if (hasNormalDuty) current.working_days += 1;
    current.earned_salary += numberValue(row.earned_salary);
    current.ot_hours += numberValue(row.ot_hours);
    current.overtime_amount += numberValue(row.overtime_amount);
    if (hasNormalDuty && numberValue(row.monthly_salary) > 0) current.rates.add(numberValue(row.monthly_salary));
    current.review ||= Boolean(row.requires_review) || (hasNormalDuty && row.salary_payment_responsibility !== 'client' && numberValue(row.monthly_salary) <= 0);
    const counters = { working_days: current.working_days, earned_salary: current.earned_salary, ot_hours: current.ot_hours, overtime_amount: current.overtime_amount, rates: current.rates, review: current.review, latestNormalDate: current.latestNormalDate, latestContextDate: current.latestContextDate };
    if (hasNormalDuty && row.work_date >= current.latestNormalDate) Object.assign(current, row, counters, { latestNormalDate: row.work_date });
    else if (!current.latestNormalDate && row.work_date >= current.latestContextDate) Object.assign(current, row, counters, { latestContextDate: row.work_date });
    evidenceByGuard.set(row.guard_id, current);
  }
  const evidenceRows = [...evidenceByGuard.values()].sort((a, b) => String(a.guard_name).localeCompare(String(b.guard_name)));

  const liveByGuard = new Map<string, { rawBase: number; normalDays: number; otHours: number; otAmount: number; review: boolean }>();
  for (const row of allDayRows) {
    const preview = liveByGuard.get(row.guard_id) ?? { rawBase: 0, normalDays: 0, otHours: 0, otAmount: 0, review: false };
    const hasNormal = Boolean(row.deployment_id);
    if (hasNormal) {
      preview.normalDays += 1;
      if (numberValue(row.monthly_salary) > 0) preview.rawBase += numberValue(row.monthly_salary) / daysInMonth;
    }
    preview.otHours += numberValue(row.ot_hours);
    preview.otAmount += numberValue(row.overtime_amount);
    preview.review ||= Boolean(row.requires_review) || (hasNormal && row.salary_payment_responsibility !== 'client' && numberValue(row.monthly_salary) <= 0);
    liveByGuard.set(row.guard_id, preview);
  }
  const livePreviewRows = [...liveByGuard.values()];
  const liveNormalDays = livePreviewRows.reduce((sum, row) => sum + row.normalDays, 0);
  const liveExpectedPaidSalary = livePreviewRows.reduce((sum, row) => sum + roundToTen(row.rawBase), 0);
  const liveOtHours = livePreviewRows.reduce((sum, row) => sum + row.otHours, 0);
  const liveOtAmount = livePreviewRows.reduce((sum, row) => sum + row.otAmount, 0);
  const liveReviewGuards = livePreviewRows.filter((row) => row.review).length;

  const paidDays = records.reduce((sum: number, row: any) => sum + numberValue(row.working_days), 0);
  const paidSalary = records.reduce((sum: number, row: any) => sum + numberValue(row.paid_salary), 0);
  const otHours = records.reduce((sum: number, row: any) => sum + numberValue(row.ot_hours), 0);
  const otAmount = records.reduce((sum: number, row: any) => sum + numberValue(row.ot_amount), 0);
  const totalDeductions = records.reduce((sum: number, row: any) => sum + adjustmentValues(row).deductions, 0);
  const totalAllowances = records.reduce((sum: number, row: any) => sum + adjustmentValues(row).allowance + adjustmentValues(row).extraAllowance, 0);
  const totalTax = records.reduce((sum: number, row: any) => sum + numberValue(row.income_tax_withheld), 0);
  const finalNet = records.reduce((sum: number, row: any) => sum + adjustmentValues(row).net, 0);
  const storedNet = records.reduce((sum: number, row: any) => sum + numberValue(row.net_salary), 0);
  const companyPaid = records.reduce((sum: number, row: any) => sum + numberValue(row.company_paid_amount), 0);
  const clientPaid = records.reduce((sum: number, row: any) => sum + numberValue(row.client_paid_amount), 0);
  const companyPayableRows = records.filter((row: any) => numberValue(row.company_paid_amount) !== 0).length;
  const readyBankRows = records.filter((row: any) => row.payment_status === 'ready' && row.payment_method === 'bank' && numberValue(row.company_paid_amount) > 0);
  const readyBankAmount = readyBankRows.reduce((sum: number, row: any) => sum + numberValue(row.company_paid_amount), 0);
  const holdRows = records.filter((row: any) => ['hold', 'debit_blocked'].includes(String(row.payment_status ?? ''))).length;
  const settledRows = records.filter((row: any) => ['paid', 'already_paid'].includes(String(row.payment_status ?? ''))).length;
  const pendingRows = records.filter((row: any) => String(row.payment_status ?? 'pending') === 'pending').length;
  const taxReviewRows = allRecords.filter((row: any) => !taxWithholdingReadyForFinalization(row,selectedYear,selectedMonth)).length;
  const operationalReviewRows = records.filter((row: any) => row.human_review_required && !(row.calculation_review_status === 'tax_review' && Array.isArray(row.payroll_engine_payload?.review_reasons) && row.payroll_engine_payload.review_reasons.length===0)).length;
  const legacyPeriodRows = allRecords.filter((row: any) => row.calculation_version !== CANONICAL_PAYROLL_VERSION).length;
  const canonicalControlMismatch = records.some((record: any) => record.calculation_version === CANONICAL_PAYROLL_VERSION && Math.abs(adjustmentValues(record).net - numberValue(record.net_salary)) > 0.01);

  const immutableBatch = batchResult.data && ['approved', 'locked', 'exported', 'paid'].includes(batchResult.data.status);
  const dependency = dependencyResult.data as any;
  const calculationOutdated = dependency?.state === 'stale';
  const adjustmentRequired = dependency?.state === 'adjustment_required';
  const mutableBatch = Boolean(batchResult.data && ['calculated', 'exceptions'].includes(batchResult.data.status) && !immutableBatch);
  const financialEditable = Boolean(canWrite && mutableBatch && !adjustmentRequired && !loadError);
  const paymentEditable = Boolean(canWrite && batchResult.data && !adjustmentRequired && !loadError);
  const periodLabel = `${months.find((month) => month.value === selectedMonth)?.label ?? selectedMonth} ${selectedYear}`;
  const needsRefresh = Boolean((legacyPeriodRows > 0 || calculationOutdated) && mutableBatch);
  const lifecycle = ['calculated', 'approved', 'locked', 'exported', 'paid'];
  const batchStep = batchResult.data?.status === 'exceptions' ? 0 : Math.max(0, lifecycle.indexOf(batchResult.data?.status ?? ''));
  const scopeLabel = hasRowFilters ? `Filtered · ${records.length} rows` : 'Entire batch';
  const bankExportEnabled = Boolean(canWrite && !hasAnyFilters && !loadError && !taxReviewRows && ['locked', 'exported'].includes(batchResult.data?.status ?? ''));

  return (
    <>
      <PageHeader
        title="Payroll"
        description={`${periodLabel} · Base pay follows the actual Site salary for each duty day. If a Guard moved Sites during the month, each Site segment is prorated separately and then added together.`}
        actions={<div className="flex flex-wrap items-center justify-end gap-2">{canWrite&&<Button variant="outline" size="sm" asChild><Link href="/payroll/guard-requests">Guard advance requests</Link></Button>}<Button variant="outline" size="sm" asChild><Link href="/payroll/duty-adjustments">Duty adjustments</Link></Button><Button variant="outline" size="sm" asChild><Link href={`/accounting/deduction-rules?year=${selectedYear}&month=${selectedMonth}`}>Deduction accounting</Link></Button>
          <Button asChild variant="outline" size="sm"><Link href={`/payroll/readiness?year=${selectedYear}&month=${selectedMonth}`}><Wrench className="mr-2 h-4 w-4" />Readiness</Link></Button>
          <PayrollRefreshControls key={selectedYear+'-'+selectedMonth} year={selectedYear} month={selectedMonth} variant={needsRefresh?'default':'outline'} disabled={Boolean(!canWrite || immutableBatch || adjustmentRequired || hasAnyFilters || loadError)} label={batchResult.data?'Refresh Payroll':'Calculate Payroll'} confirmMessage={'Rebuild '+periodLabel+' from current Attendance and Deployment evidence? Saved worksheet corrections are preserved.'}/>
          {canWrite && !loadError && batchResult.data && (mutableBatch || ['approved','locked','exported'].includes(batchResult.data.status)) && (
            <BankExcelDownload year={selectedYear} month={selectedMonth} batch={batchResult.data.id} filtered={hasAnyFilters} />
          )}
          {bankExportEnabled ? <Button asChild variant="outline" size="sm"><Link prefetch={false} href={`/api/payroll/bank-disbursement-export?year=${selectedYear}&month=${selectedMonth}`}><FileDown className="mr-2 h-4 w-4" />Download Bank CSV</Link></Button> : null}
          {bankExportEnabled ? <form method="post" action={`/api/payroll/bank-disbursement-export?year=${selectedYear}&month=${selectedMonth}`}><ConfirmSubmitButton size="sm" confirmMessage={`Release the ${periodLabel} bank file and mark it Exported?`} pendingLabel="Releasing…"><FileDown className="mr-2 h-4 w-4" />Release Bank File</ConfirmSubmitButton></form> : null}
        </div>}
      />

      <PayrollFilter years={Array.from({ length: 10 }, (_, index) => businessYear - index)} months={months} currentYear={selectedYear} currentMonth={selectedMonth} clients={(clientsResult.data ?? []).map((client: any) => ({ id: client.id, name: client.display_name ?? client.name }))} sites={(sitesResult.data ?? []).map((site: any) => ({ id: site.id, name: site.display_name ?? site.name, client_id: site.client_id }))} currentClient={selectedClient} currentSite={selectedSite} currentDate={selectedDate} q={searchParams.q} />

      {loadError ? <Card className="mb-4 border-destructive/40 bg-destructive/5"><CardContent className="p-3 text-sm text-destructive"><strong>Payroll did not load completely, so editing is disabled to protect the worksheet.</strong> Refresh the page or try again. <span className="text-xs">{loadError.message}</span></CardContent></Card> : null}
      {!canWrite ? <Card className="mb-4 border-slate-200 bg-slate-50"><CardContent className="p-3 text-sm text-slate-700"><strong>Read-only access.</strong> Your role can review Payroll but cannot change financial values.</CardContent></Card> : null}
      {hasAnyFilters ? <Card className="mb-4 border-sky-200 bg-sky-50"><CardContent className="p-3 text-sm text-sky-900"><strong>Filtered view.</strong> The table and totals below show only the selected Guards/Sites. Whole-month actions require cleared filters. <PayrollClearFilters year={selectedYear} month={selectedMonth}/>.</CardContent></Card> : null}

      {needsRefresh ? (
        <Card className="mb-4 border-amber-300 bg-amber-50">
          <CardContent className="flex flex-col gap-3 p-3 text-sm text-amber-950 lg:flex-row lg:items-center lg:justify-between">
            <div>
              <div className="flex items-center gap-2 font-semibold"><AlertTriangle className="h-4 w-4" />Payroll needs a refresh</div>
              <div className="mt-1 text-xs">
                {legacyPeriodRows ? `${legacyPeriodRows} row${legacyPeriodRows === 1 ? '' : 's'} need to be recalculated with the current Payroll rules. ` : ''}
                {calculationOutdated ? `${dependency?.dirty_reason ?? 'Attendance or Deployment changed after Payroll was calculated.'} ` : ''}
                Refresh before final approval so the Site-by-Site base pay and OT use the latest evidence.
              </div>
              <div className="mt-1 text-[11px] text-amber-800">Current evidence: {formatNumber(liveNormalDays)} duty days · {formatPKR(liveExpectedPaidSalary)} base pay · {formatNumber(liveOtHours / 12)} OT shifts / {formatPKR(liveOtAmount)} · {liveReviewGuards} Guards need review.{taxReviewRows ? ` ${taxReviewRows} tax review flags are also open.` : ''}</div>
            </div>

          </CardContent>
        </Card>
      ) : null}

      {immutableBatch && !adjustmentRequired ? <Card className="mb-4 border-slate-200 bg-slate-50"><CardContent className="p-3 text-sm text-slate-700"><strong>Payroll refresh is unavailable for this finalized period.</strong> Use the controlled correction workflow; saved salaries and payments are protected.</CardContent></Card> : null}
      {adjustmentRequired ? <Card className="mb-4 border-red-200 bg-red-50"><CardContent className="p-3 text-sm text-red-900"><div className="flex items-center gap-2 font-semibold"><Lock className="h-4 w-4" />Finalized Payroll has a later change</div><p className="mt-1 text-xs">{dependency?.dirty_reason ?? 'Attendance or Deployment changed after finalization.'} Use the controlled correction flow instead of silently rewriting the finalized Payroll.</p></CardContent></Card> : null}
      {taxReviewRows>0 ? <Card className="mb-4 border-amber-300 bg-amber-50"><CardContent role="alert" className="p-3 text-sm text-amber-950"><strong>Withholding unresolved for {taxReviewRows} guard(s).</strong> {selectedYear === 2026 && selectedMonth === 11 && mutableBatch
        ? 'Automatic withholding is optional. Leave it unchecked and refresh payroll to skip automatic calculation, or verify earnings and select it before refreshing. Bank Excel shows saved amounts for review.'
        : 'Verify taxable earnings and the applicable schedule before finalizing payroll.'}</CardContent></Card> : null}
      {canonicalControlMismatch ? <Card className="mb-4 border-red-200 bg-red-50"><CardContent className="p-3 text-sm text-red-900"><strong>Payroll totals need review.</strong> Refresh Payroll before approval.</CardContent></Card> : null}

      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="text-sm font-semibold">Monthly Payroll</div>
        <div className="flex flex-wrap gap-2"><Badge variant="outline">{scopeLabel}</Badge>{batchResult.data ? <Badge variant={batchResult.data.status === 'exceptions' ? 'warning' : immutableBatch ? 'success' : 'secondary'} className="capitalize">{String(batchResult.data.status).replaceAll('_', ' ')}</Badge> : null}</div>
      </div>
      <div className="mb-4 grid grid-cols-2 gap-2 lg:grid-cols-5">
        <Card className="p-3"><div className="text-[11px] uppercase text-muted-foreground">Guards</div><div className="mt-1 text-xl font-bold">{formatNumber(records.length)}</div><div className="text-[11px] text-muted-foreground">{companyPayableRows} company-payable</div></Card>
        <Card className="p-3"><div className="text-[11px] uppercase text-muted-foreground">Paid Days</div><div className="mt-1 text-xl font-bold">{formatNumber(paidDays)}</div></Card>
        <Card className="p-3"><div className="text-[11px] uppercase text-muted-foreground">Base Pay</div><div className="mt-1 text-xl font-bold">{formatPKR(paidSalary)}</div></Card>
        <Card className="p-3"><div className="text-[11px] uppercase text-muted-foreground">Overtime</div><div className="mt-1 text-xl font-bold">{formatPKR(otAmount)}</div><div className="text-[11px] text-muted-foreground">{formatNumber(otHours / 12)} × 12h shifts</div></Card>
        <Card className="border-emerald-200 bg-emerald-50/50 p-3"><div className="text-[11px] uppercase text-emerald-800">Net Pay</div><div className="mt-1 text-xl font-bold text-emerald-950">{formatPKR(finalNet)}</div><div className="text-[11px] text-emerald-800">Deductions {formatPKR(totalDeductions)} · Allowance {formatPKR(totalAllowances)} · Tax {formatPKR(totalTax)}</div></Card>
      </div>

      {!records.length ? (
        <Card className="mb-6"><div className="p-8"><EmptyState icon={Wallet} title="No Payroll rows for this view" description="Clear filters or resolve Attendance/Deployment readiness, then calculate the month." /></div></Card>
      ) : (
        <PayrollWorksheet key={`${selectedYear}-${selectedMonth}-${selectedClient}-${selectedSite}-${q}`} rows={worksheetRows} canExportReview={canWrite&&!loadError} reviewFiltered={hasAnyFilters} financialEditable={financialEditable} paymentEditable={paymentEditable} periodLabel={periodLabel} daysInMonth={daysInMonth} />
      )}

      <details className="mb-4 rounded-xl border bg-card shadow-sm">
        <summary className="cursor-pointer list-none p-4 text-sm font-semibold">Approval & payment status <span className="ml-2 font-normal text-muted-foreground">· {operationalReviewRows} need review · {readyBankRows.length} bank-ready</span></summary>
        <div className="border-t p-4">
          <div className="mb-4 grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-5">
            <div><div className="text-xs uppercase text-muted-foreground">Needs Review</div><div className="mt-1 font-semibold">{operationalReviewRows}</div></div>
            <div><div className="text-xs uppercase text-muted-foreground">Bank Ready</div><div className="mt-1 font-semibold">{readyBankRows.length} · {formatPKR(readyBankAmount)}</div></div>
            <div><div className="text-xs uppercase text-muted-foreground">Hold / Debit Blocked</div><div className="mt-1 font-semibold">{holdRows}</div></div>
            <div><div className="text-xs uppercase text-muted-foreground">Settled / Already Paid</div><div className="mt-1 font-semibold">{settledRows}</div></div>
            <div><div className="text-xs uppercase text-muted-foreground">Pending</div><div className="mt-1 font-semibold">{pendingRows}</div></div>
          </div>
          {batchResult.data ? <div className="mb-4 rounded-lg bg-muted/30 p-3 text-xs text-muted-foreground">Batch: {batchResult.data.record_count} company-payable rows · {batchResult.data.exception_count} reviews · {formatPKR(batchResult.data.control_total)} company payable · stored Net {formatPKR(storedNet)} · Company {formatPKR(companyPaid)} / Client {formatPKR(clientPaid)}.</div> : null}

          <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
            <div><div className="text-sm font-semibold">Month-end steps</div><p className="mt-1 text-xs text-muted-foreground">Approve only after Attendance, Site salary and review items are correct.</p></div>
            {batchResult.data?.status === 'calculated' && canWrite ? <form action={reviewPayrollBatch} className="flex flex-wrap items-end gap-2"><input type="hidden" name="batch_id" value={batchResult.data.id} /><input type="hidden" name="action" value="approve" /><label className="text-xs text-muted-foreground">Debit account<input name="debit_account" className="mt-1 block h-9 rounded-md border bg-background px-3 text-sm" required /></label><label className="text-xs text-muted-foreground">Value date<input type="date" name="value_date" className="mt-1 block h-9 rounded-md border bg-background px-3 text-sm" required /></label><PayrollApprovalButton year={selectedYear} month={selectedMonth} disabled={Boolean(Number(batchResult.data.exception_count) > 0 || taxReviewRows > 0 || calculationOutdated || legacyPeriodRows > 0 || hasAnyFilters || canonicalControlMismatch || loadError)} confirmMessage={`Approve and freeze the entire saved ${periodLabel} Payroll at company control ${formatPKR(batchResult.data.control_total)}?`} /></form> : null}
            {batchResult.data?.status === 'approved' && canWrite ? <form action={reviewPayrollBatch}><input type="hidden" name="batch_id" value={batchResult.data.id} /><input type="hidden" name="action" value="lock" /><ConfirmSubmitButton size="sm" disabled={Boolean(hasAnyFilters || loadError)} confirmMessage={`Lock the entire ${periodLabel} Payroll and create its journal control?`} pendingLabel="Locking…"><Lock className="mr-2 h-4 w-4" />Lock</ConfirmSubmitButton></form> : null}
            {batchResult.data?.status === 'exported' && canWrite ? <form action={revertPayrollExport} className="flex items-center gap-1.5"><input type="hidden" name="batch_id" value={batchResult.data.id} /><input name="reason" required minLength={8} placeholder="Why revert the export?" className="h-8 w-44 rounded-md border px-2 text-xs" /><ConfirmSubmitButton size="sm" variant="outline" disabled={hasAnyFilters} confirmMessage={`Return ${periodLabel} to Locked and clear the export evidence?`} pendingLabel="Reverting…">Revert Export</ConfirmSubmitButton></form> : null}
            {batchResult.data?.status === 'exported' && canWrite ? <form action={disbursePayrollBatch}><input type="hidden" name="batch_id" value={batchResult.data.id} /><ConfirmSubmitButton size="sm" disabled={hasAnyFilters} confirmMessage={`Confirm actual disbursement of the exported ${periodLabel} bank subset?`} pendingLabel="Posting…">Mark Bank Export Disbursed</ConfirmSubmitButton></form> : null}
          </div>
          <div className="mt-4 grid gap-2 sm:grid-cols-5">{['Calculate + Adjust', 'Approve', 'Lock', 'Export Bank File', 'Disburse'].map((label, index) => { const complete = batchResult.data?.status === 'paid' || (batchResult.data && batchStep >= index && batchResult.data.status !== 'exceptions'); const active = batchResult.data?.status === 'exceptions' ? index === 0 : batchStep === index && batchResult.data?.status !== 'paid'; return <div key={label} className={`rounded-lg border p-3 text-xs ${complete ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : active ? 'border-brand-brass/50 bg-brand-brass/10 font-semibold' : 'text-muted-foreground'}`}>{complete ? <CheckCircle2 className="mr-1 inline h-3.5 w-3.5" /> : <span className="mr-1 font-mono">{index + 1}</span>}{label}</div>; })}</div>
        </div>
      </details>

      <details className="rounded-xl border bg-card shadow-sm">
        <summary className="cursor-pointer list-none p-4 text-sm font-semibold">Day-by-day salary evidence <span className="ml-2 font-normal text-muted-foreground">· {evidenceRows.length} Guards{selectedDate ? ` · ${selectedDate}` : ''}</span></summary>
        <div className="border-t">
          <div className="p-4 text-xs text-muted-foreground">Base pay uses each worked day's effective Site salary. If a Guard moved Sites, each segment is prorated separately and the Guard's monthly base is rounded only after the segments are added. OT remains a separate 12-hour duty.</div>
          {!evidenceRows.length ? <div className="p-8"><EmptyState icon={Wallet} title="No payable day-by-day evidence" description="Resolve Attendance or Deployment for this period/date first." /></div> : <div className="overflow-x-auto"><table className="w-full text-sm"><thead className="bg-muted/40 text-xs uppercase text-muted-foreground"><tr><th className="p-3 text-left">Guard</th><th className="p-3 text-left">Latest Client · Site</th><th className="p-3 text-right">Normal Days</th><th className="p-3 text-right">Base Evidence</th><th className="p-3 text-right">OT</th><th className="p-3 text-left">Site Salary Rates</th><th className="p-3 text-left">Status</th></tr></thead><tbody>{evidenceRows.map((row: any) => <tr key={row.guard_id} className="border-t"><td className="p-3"><div className="font-semibold">{row.guard_name}</div><div className="text-xs text-muted-foreground">{row.k_no ? `K-${row.k_no}` : 'No K-No'}</div></td><td className="p-3">{row.client_name ? `${row.client_name} · ` : ''}{row.site_name ?? '—'}</td><td className="p-3 text-right">{row.working_days}</td><td className="p-3 text-right">{formatPKR(row.earned_salary)}</td><td className="p-3 text-right"><div>{formatPKR(row.overtime_amount)}</div><div className="text-[10px] text-muted-foreground">{formatNumber(row.ot_hours / 12)} × 12h</div></td><td className="p-3"><div className="flex flex-wrap gap-1">{[...row.rates].map((rate: any) => <Badge key={rate} variant="outline">{formatPKR(rate)}</Badge>)}</div></td><td className="p-3"><Badge variant={row.review ? 'warning' : 'success'}>{row.review ? 'Needs review' : row.working_days ? 'Ready' : 'OT only'}</Badge></td></tr>)}</tbody></table></div>}
        </div>
      </details>
    </>
  );
}
