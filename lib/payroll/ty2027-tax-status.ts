import { TY2027_SCHEDULE_VERSION, TY2027_SALARY_SLABS } from '../finance/ty2027-salary-withholding';
import { computeIncomeTax } from '../finance/income-tax-calculation';
import { isNovember2026TaxHotfixPeriod } from '../finance/payroll-tax-year';
const numeric=(v:unknown)=>v===null||v===undefined||v===''?NaN:Number(v);
const same=(a:unknown,b:unknown)=>Number.isFinite(numeric(a))&&Number.isFinite(numeric(b))&&Math.abs(numeric(a)-numeric(b))<0.005;
export function taxWithholdingResolved(row:any,year:number,month:number,paymentDate?:string|null):boolean {
  const p=row.payroll_engine_payload;
  if(!isNovember2026TaxHotfixPeriod(year,month))
    return row.calculation_review_status!=='tax_review'&&p?.tax_withholding_status!=='unresolved_missing_schedule';
  if(p?.tax_year!=='2026-27'||p?.tax_schedule_version!==TY2027_SCHEDULE_VERSION)return false;
  const d=p?.tax_withholding_detail;
  if(p?.tax_withholding_status==='not_applicable')
    return row.salary_payment_responsibility==='client'&&same(row.company_paid_amount,0)&&same(row.income_tax_withheld,0);
  if(row.salary_payment_responsibility!=='company'||!['calculated','confirmed_zero'].includes(p?.tax_withholding_status)||
      d?.status!==p.tax_withholding_status||!d?.sourceReference||!/^\d{4}-\d{2}-\d{2}$/.test(d?.paymentDate??'')||d.paymentDate<'2026-07-01'||d.paymentDate>'2027-06-30'||(paymentDate!=null&&d.paymentDate!==paymentDate)||!same(d?.currentGross,numeric(row.total_salary)+numeric(row.allowance))||
      !same(d?.monthlySalary,row.monthly_salary)||!same(d?.withholding,row.income_tax_withheld)||
      numeric(row.income_tax_withheld)<0||!Number.isFinite(numeric(d?.annualTaxable))||numeric(d?.annualTaxable)<0)return false;
  const annual=numeric(d.annualTaxable),totalTaxable=numeric(d.totalTaxableIncome),share=numeric(d.salaryIncomeShare);
  if(!Number.isFinite(totalTaxable)||totalTaxable<=0||!Number.isFinite(share)||Math.abs(share-annual/totalTaxable)>0.000001||share<=0.75||share>1||!same(annual,totalTaxable))return false;
  const result=computeIncomeTax(annual,[...TY2027_SALARY_SLABS]);
  const expectedBand=result.slabApplied??(annual===0?TY2027_SALARY_SLABS[0]:null);
  const band=d.band;
  if(!expectedBand||!band||!same(band.lower_bound,expectedBand.lower_bound)||
    !(band.upper_bound===null?expectedBand.upper_bound===null:same(band.upper_bound,expectedBand.upper_bound))||
    !same(band.fixed_amount,expectedBand.fixed_amount)||!same(band.rate_percent,expectedBand.rate_percent)||
    !same(d.annualTax,Math.round(result.tax)))return false;
  if(p.tax_withholding_status==='confirmed_zero')return annual<=600000&&same(d.annualTax,0)&&same(row.income_tax_withheld,0);
  return annual>600000;
}
function automaticWithholdingWasSkipped(row: any, year: number, month: number): boolean {
  const payload = row.payroll_engine_payload;
  return isNovember2026TaxHotfixPeriod(year, month) &&
    payload?.tax_year === '2026-27' && payload.tax_schedule_version === null &&
    payload.tax_withholding_status === 'not_calculated' &&
    payload.tax_withholding_source === 'automatic_withholding_skipped' &&
    payload.tax_withholding_detail?.status === 'not_calculated' &&
    numeric(row.income_tax_withheld) >= 0 && same(payload.income_tax_withheld, row.income_tax_withheld);
}

export function taxWithholdingReadyForFinalization(row: any, year: number, month: number, paymentDate?: string | null): boolean {
  return automaticWithholdingWasSkipped(row, year, month) || taxWithholdingResolved(row, year, month, paymentDate);
}

export function taxWithholdingLabel(row:any,year:number,month:number):string {
  if(!isNovember2026TaxHotfixPeriod(year,month))return taxWithholdingResolved(row,year,month)?'':'Withholding unresolved';
  if (automaticWithholdingWasSkipped(row, year, month)) return 'Automatic withholding not applied';
  if(!taxWithholdingResolved(row,year,month))return 'Unresolved: verify taxable earnings and recalculate';
  const p=row.payroll_engine_payload,d=p.tax_withholding_detail;
  if(p.tax_withholding_status==='not_applicable')return 'Client-paid: no AKSS withholding';
  if(p.tax_withholding_status==='confirmed_zero')return 'Confirmed zero: annual taxable salary up to PKR 600,000';
  const band=d.band as {lower_bound:number;upper_bound:number|null;rate_percent:number};
  const range=band.upper_bound===null?'above PKR '+Number(band.lower_bound).toLocaleString('en-US'):
    'PKR '+Number(band.lower_bound).toLocaleString('en-US')+'–'+Number(band.upper_bound).toLocaleString('en-US');
  return range+' · '+band.rate_percent+'% marginal band (advisory)'+(numeric(row.income_tax_withheld)===0?'; no deduction due this payment':'');
}