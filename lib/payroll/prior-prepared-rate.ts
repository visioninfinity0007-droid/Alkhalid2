import { isApprovedPayrollSuccessor, type PayrollServiceRevision } from './service-rate-lineage';
import { applyWorkbookBaseOverride } from './workbook-base-overrides';
import type { IncomeTaxSlab } from '@/lib/finance/income-tax-calculation';

/** Carry forward only salary rates, never prior days, OT, adjustments or payment state. */
type PriorPrepared = {
  id: string; guard_id: string; period_year: number; period_month: number;
  monthly_salary: unknown; salary_payment_responsibility: string;
  human_review_required: boolean | null; calculation_review_status: string | null;
  source_flag: string | null; payroll_engine_payload: any;
};
function positiveRate(value: unknown): number | null {
  if (value == null || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) && n > 0 && n <= 100000000 && Math.abs(n*100-Math.round(n*100)) < 0.0001 ? n : null;
}
function matchingSegment(current: any, prior: any, revisions:ReadonlyMap<string,PayrollServiceRevision>) {
  return Boolean(current.key && current.site_id && current.client_id && current.site_service_assignment_id
    && current.site_id === prior.site_id && current.client_id === prior.client_id
    && (current.site_service_assignment_id === prior.site_service_assignment_id || isApprovedPayrollSuccessor(current,prior,revisions))
    && current.salary_payment_responsibility === 'company' && prior.salary_payment_responsibility === 'company');
}
export function priorPreparedRateOverride(row: any, prior: PriorPrepared | undefined, currentOverride: unknown, revisions:ReadonlyMap<string,PayrollServiceRevision>=new Map()) {
  if (currentOverride != null || !prior || prior.guard_id !== row.guard_id
    || prior.source_flag !== 'system_generated' || prior.human_review_required !== false
    || prior.calculation_review_status !== 'matched' || prior.salary_payment_responsibility !== 'company'
    || row.salary_payment_responsibility !== 'company' || row.human_review_required
    || row.payroll_engine_payload?.base_salary_complete !== true || prior.payroll_engine_payload?.base_salary_complete !== true) return undefined;
  const segments = row.payroll_engine_payload?.salary_segments;
  const prev = prior.payroll_engine_payload?.salary_segments;
  if (!Array.isArray(segments) || !segments.length || !Array.isArray(prev) || !prev.length
    || new Set(segments.map((s:any)=>s.key)).size !== segments.length
    || new Set(prev.map((s:any)=>s.key)).size !== prev.length) return undefined;
  const saved = prior.payroll_engine_payload?.workbook_overrides;
  // A prior single-rate/flat row is safe to carry only when both months have one exact matching post line.
  if ((saved?.flat === true || saved?.rate_only_base?.mode === 'flat') && (prev.length !== 1 || segments.length !== 1)) return undefined;
  const rates: {key:string;monthly_salary:number}[] = [];
  for (const s of segments) {
    const matches = prev.filter((p:any)=>matchingSegment(s,p,revisions));
    // One current and one prior segment on the exact same post line: a change
    // in invoice salary must not determine that Guard?s carried payroll rate.
    if (matches.length !== 1 || segments.filter((x:any)=>x.site_service_assignment_id===s.site_service_assignment_id && matchingSegment(s,x,revisions)).length !== 1) continue;
    const p = matches[0];
    const explicit = Array.isArray(saved?.site_split) ? saved.site_split.filter((x:any)=>x.key===p.key) : [];
    if(explicit.length>1) return undefined;
    const rate = positiveRate(prev.length === 1 ? prior.monthly_salary : explicit.length === 1 ? explicit[0].monthly_salary : p.monthly_salary);
    if(rate === null) continue;
    if(rate !== Number(s.monthly_salary)) rates.push({key:s.key,monthly_salary:rate});
  }
  if(!rates.length) return undefined;
  return { rate_only_base: {mode:'site',segments:rates},
    prior_prepared_rate_source: { payroll_id:prior.id, period_year:prior.period_year, period_month:prior.period_month, matched_segments:rates.map(s=>s.key) } };
}

/** Seed a new calculation without manufacturing a manual override. */
export function applyPriorPreparedRate(row:any,prior:PriorPrepared|undefined,currentOverride:any,daysInMonth:number,taxSlabs:IncomeTaxSlab[],revisions:ReadonlyMap<string,PayrollServiceRevision>=new Map(),allowMissingTaxForDraft=false){
  const carry=priorPreparedRateOverride(row,prior,currentOverride,revisions);
  if(!carry)return applyWorkbookBaseOverride(row,currentOverride,daysInMonth,taxSlabs,allowMissingTaxForDraft);
  const seeded=applyWorkbookBaseOverride(row,carry,daysInMonth,taxSlabs,allowMissingTaxForDraft);
  const {workbook_overrides,system_base_before_workbook_override,...payload}=seeded.payroll_engine_payload;
  return {...seeded,notes:String(seeded.notes??row.notes??'')+' Payroll rate seeded from the last prepared payroll; commercial rate unchanged.',
    payroll_engine_payload:{...payload,prior_prepared_rate_source:carry.prior_prepared_rate_source,
      system_base_before_prior_rate:system_base_before_workbook_override}};
}
