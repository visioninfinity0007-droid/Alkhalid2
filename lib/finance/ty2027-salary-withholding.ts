import { computeIncomeTax, type IncomeTaxSlab } from './income-tax-calculation';

/** FBR TY2027, First Schedule Part I Division I(2), effective 2026-07-01.
 * Section 4AB salary surcharge removed by Finance Act 2026.
 * https://download1.fbr.gov.pk/Docs/202681113864992WithholdingTaxRatesCard2027.pdf
 * https://download1.fbr.gov.pk/Docs/2026724177725705IncomeTaxOrdinanace2001.pdf
 */
export const TY2027_SALARY_SLABS: readonly Readonly<IncomeTaxSlab>[] = Object.freeze([
  { lower_bound: 0, upper_bound: 600000, fixed_amount: 0, rate_percent: 0 },
  { lower_bound: 600000, upper_bound: 1200000, fixed_amount: 0, rate_percent: 1 },
  { lower_bound: 1200000, upper_bound: 2200000, fixed_amount: 6000, rate_percent: 11 },
  { lower_bound: 2200000, upper_bound: 3200000, fixed_amount: 116000, rate_percent: 20 },
  { lower_bound: 3200000, upper_bound: 4100000, fixed_amount: 316000, rate_percent: 25 },
  { lower_bound: 4100000, upper_bound: 5600000, fixed_amount: 541000, rate_percent: 29 },
  { lower_bound: 5600000, upper_bound: 7000000, fixed_amount: 976000, rate_percent: 32 },
  { lower_bound: 7000000, upper_bound: null, fixed_amount: 1424000, rate_percent: 35 },
].map(s => Object.freeze(s)));

export type EffectiveSalarySlab = IncomeTaxSlab & { effective_from: string; effective_to: string | null };

/** Exact equality, not just contiguous bounds: reject stale/partial/duplicate/zero-only policy. */
export function isTy2027SalarySchedule(rows: readonly EffectiveSalarySlab[]): boolean {
  if (rows.length !== TY2027_SALARY_SLABS.length) return false;
  const sorted = [...rows].sort((a,b) => a.lower_bound - b.lower_bound);
  return sorted.every((row,i) => {
    const expected = TY2027_SALARY_SLABS[i];
    return row.lower_bound === expected.lower_bound && row.upper_bound === expected.upper_bound
      && row.fixed_amount === expected.fixed_amount && row.rate_percent === expected.rate_percent
      && typeof row.effective_from === 'string' && row.effective_from <= '2026-07-01'
      && (row.effective_to === null || row.effective_to >= '2027-06-30');
  });
}

type SalaryProjection = {
  /** Individual taxable salary actually paid before the current payment in TY2027. */
  paidTaxableYtd: number | null;
  /** Current payment's taxable salary, before deductions/advances/withholding. */
  currentTaxableSalary: number | null;
  /** Supported individual estimate of remaining taxable salary in TY2027. */
  remainingTaxableSalary: number | null;
  /** Signed, documented section 149 adjustment to this payment's withholding.
   * Zero must be explicitly supported, not inferred from absent evidence.
   */
  documentedWithholdingAdjustment: number | null;
};
type Unresolved = { status: 'unresolved'; reason: 'schedule' | 'projection'; withholding: null };
type Resolved = { status: 'confirmed_zero' | 'calculated'; annualTaxable: number; annualTax: number;
  withholding: number; band: IncomeTaxSlab };
const nonnegative = (x: number | null): x is number => typeof x === 'number' && Number.isFinite(x) && x >= 0;
const money = (x: number) => Number(x.toFixed(2));

/** Estimate Section 149 average-rate withholding only from verified individual inputs.
 * No manual band review requirement. Missing inputs are not zero. Caller must establish
 * payment date, payer scope, projection evidence, adjustments and lifecycle eligibility.
 */
export function calculateTy2027SalaryWithholding(rows: readonly EffectiveSalarySlab[], input: SalaryProjection): Resolved | Unresolved {
  if (!isTy2027SalarySchedule(rows)) return { status: 'unresolved', reason: 'schedule', withholding: null };
  const { paidTaxableYtd, currentTaxableSalary, remainingTaxableSalary, documentedWithholdingAdjustment } = input;
  if (!nonnegative(paidTaxableYtd) || !nonnegative(currentTaxableSalary) || !nonnegative(remainingTaxableSalary)
    || typeof documentedWithholdingAdjustment !== 'number' || !Number.isFinite(documentedWithholdingAdjustment))
    return { status: 'unresolved', reason: 'projection', withholding: null };
  const annualTaxable = money(paidTaxableYtd + currentTaxableSalary + remainingTaxableSalary);
  if (!Number.isFinite(annualTaxable)) return { status: 'unresolved', reason: 'projection', withholding: null };
  const result = computeIncomeTax(annualTaxable, [...TY2027_SALARY_SLABS]);
  const band = result.slabApplied ?? (annualTaxable === 0 ? TY2027_SALARY_SLABS[0] : null);
  if (!band) return { status: 'unresolved', reason: 'projection', withholding: null };
  const normal = annualTaxable === 0 ? 0 : result.tax * currentTaxableSalary / annualTaxable;
  const withholding = money(Math.max(0, normal + documentedWithholdingAdjustment));
  if (!Number.isFinite(withholding) || withholding > currentTaxableSalary)
    return { status: 'unresolved', reason: 'projection', withholding: null };
  return { status: withholding === 0 ? 'confirmed_zero' : 'calculated', annualTaxable, annualTax: result.tax, withholding, band };
}

export const TY2027_SCHEDULE_VERSION='PK-FBR-TY2027-FA2026-v1';
export type VerifiedTy2027Projection={
  currentGross:number;
  monthlySalary:number;
  paymentDate:string;
  currentTaxableSalary:number;
  paidTaxableYtd:number|null;
  remainingTaxableSalary:number|null;
  priorTaxWithheld:number|null;
  otherHeadWithholding:number|null;
  documentedTaxCredits:number|null;
  sourceReference:string;
  /** This must be established by the authoritative evidence source, not assumed. */
  salariedRegimeConfirmed:boolean;
  /** Estimated total taxable income across all heads; salary must exceed 75% of it. */
  estimatedTotalTaxableIncome:number|null;
};

export type VerifiedWithholding =
 | {status:'unresolved';reason:'schedule'|'projection'|'exceeds_pay';withholding:null}
 | {status:'confirmed_zero'|'calculated';annualTaxable:number;annualTax:number;withholding:number;band:IncomeTaxSlab;reason:string;totalTaxableIncome:number;salaryIncomeShare:number};

/** Section 149: estimate individual annual salary, apply annual average rate
 * cumulatively, reconcile tax previously withheld and documented adjustments.
 * No absent evidence is converted to a zero. Tax rounded to the nearest rupee.
 */
export function calculateVerifiedTy2027Withholding(rows:readonly EffectiveSalarySlab[],p:VerifiedTy2027Projection|null):VerifiedWithholding {
  if(!isTy2027SalarySchedule(rows))return {status:'unresolved',reason:'schedule',withholding:null};
  if(!p||!p.salariedRegimeConfirmed||!p.sourceReference?.trim()||!/^\d{4}-\d{2}-\d{2}$/.test(p.paymentDate)||p.paymentDate<'2026-07-01'||p.paymentDate>'2027-06-30'||
    ![p.monthlySalary,p.currentGross,p.currentTaxableSalary,p.paidTaxableYtd,p.remainingTaxableSalary,p.priorTaxWithheld,p.otherHeadWithholding,p.documentedTaxCredits,p.estimatedTotalTaxableIncome].every(nonnegative)||
    p.currentTaxableSalary>p.currentGross)return {status:'unresolved',reason:'projection',withholding:null};
  const cumulative=p.paidTaxableYtd!+p.currentTaxableSalary;
  const annualTaxable=money(cumulative+p.remainingTaxableSalary!);
  if(!Number.isFinite(annualTaxable))return {status:'unresolved',reason:'projection',withholding:null};
  const totalTaxableIncome=money(p.estimatedTotalTaxableIncome!);
  const salaryIncomeShare=totalTaxableIncome>0?annualTaxable/totalTaxableIncome:NaN;
  // First Schedule Part I Division I clause (2): salary must EXCEED 75% of taxable income.
  if(!Number.isFinite(salaryIncomeShare)||salaryIncomeShare<=0.75||salaryIncomeShare>1||annualTaxable!==totalTaxableIncome)return {status:'unresolved',reason:'projection',withholding:null};
  const result=computeIncomeTax(annualTaxable,[...TY2027_SALARY_SLABS]);
  const band=result.slabApplied??(annualTaxable===0?TY2027_SALARY_SLABS[0]:null);
  if(!band)return {status:'unresolved',reason:'projection',withholding:null};
  const annualTax=Math.round(result.tax);
  const cumulativeTarget=annualTaxable===0?0:Math.round(annualTax*cumulative/annualTaxable);
  const withholding=Math.max(0,Math.round(cumulativeTarget-p.priorTaxWithheld!-p.otherHeadWithholding!-p.documentedTaxCredits!));
  if(!Number.isFinite(withholding)||withholding>p.currentTaxableSalary)return {status:'unresolved',reason:'exceeds_pay',withholding:null};
  return {status:annualTaxable<=600000?'confirmed_zero':'calculated',annualTaxable,annualTax,withholding,band,
    reason:annualTaxable<=600000?'below_threshold':withholding>0?'withholding_due':'prior_withholding_or_rounding',totalTaxableIncome,salaryIncomeShare};
}