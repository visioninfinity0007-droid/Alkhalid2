import { calculateVerifiedTy2027Withholding, TY2027_SCHEDULE_VERSION, type EffectiveSalarySlab, type VerifiedTy2027Projection } from '../finance/ty2027-salary-withholding';
import { markDraftTaxReview } from './draft-tax-review';
const money=(v:number)=>Number(v.toFixed(2));
export function skipTy2027Withholding(row: any, priorWithholding?: unknown) {
  if (row.salary_payment_responsibility === 'client' && Number(row.company_paid_amount) === 0 &&
      Number(row.income_tax_withheld) === 0) {
    return applyTy2027Withholding(row, [], null, priorWithholding);
  }
  const carried = markDraftTaxReview(row, priorWithholding);
  const reasons = row.payroll_engine_payload?.review_reasons;
  const taxOnly = row.calculation_review_status === 'tax_review' && Array.isArray(reasons) && reasons.length === 0;
  if (!Number.isFinite(carried.net_salary) || carried.net_salary < 0) {
    throw new Error('The existing withholding exceeds the available pay. Review the payroll amount.');
  }
  return {
    ...row,
    income_tax_withheld: carried.income_tax_withheld,
    net_salary: carried.net_salary,
    company_paid_amount: carried.company_paid_amount,
    client_paid_amount: carried.client_paid_amount,
    calculation_variance: carried.calculation_variance,
    human_review_required: taxOnly ? false : row.human_review_required,
    calculation_review_status: taxOnly ? 'matched' : row.calculation_review_status,
    payroll_engine_payload: {
      ...row.payroll_engine_payload,
      income_tax_withheld: carried.income_tax_withheld,
      tax_year: '2026-27',
      tax_schedule_version: null,
      tax_withholding_status: 'not_calculated',
      tax_withholding_source: 'automatic_withholding_skipped',
      tax_withholding_detail: { status: 'not_calculated' },
    },
  };
}

export function applyTy2027Withholding(row:any,slabs:readonly EffectiveSalarySlab[],evidence:VerifiedTy2027Projection|null,prior?:unknown) {
  const gross=Number(row.total_salary)+Number(row.allowance);
  if(row.salary_payment_responsibility==='client'&&Number(row.company_paid_amount)===0&&Number(row.income_tax_withheld)===0) {
    return {...row,payroll_engine_payload:{...row.payroll_engine_payload,tax_year:'2026-27',tax_schedule_version:TY2027_SCHEDULE_VERSION,
      tax_withholding_status:'not_applicable',tax_withholding_detail:{status:'not_applicable',reason:'Client-paid salary'}}};
  }
  const valid=row.salary_payment_responsibility==='company'&&evidence&&Number.isFinite(gross)&&Math.abs(gross-evidence.currentGross)<0.005&&Math.abs(Number(row.monthly_salary)-evidence.monthlySalary)<0.005;
  const result=calculateVerifiedTy2027Withholding(slabs,valid?evidence:null);
  const previous=Number(row.income_tax_withheld);
  const net=result.status==='unresolved'?NaN:money(Number(row.net_salary)+previous-result.withholding);
  if(result.status==='unresolved'||!Number.isFinite(net)||net<0||!Number.isFinite(previous)||previous<0){
    const draft=markDraftTaxReview(row,prior);
    // Do not let legacy draft exemptions hide unresolved withholding for company or mixed payer rows.
    return {...draft,human_review_required:true,calculation_review_status:draft.human_review_required&&draft.calculation_review_status!=='tax_review'?draft.calculation_review_status:'tax_review',
      payroll_engine_payload:{...draft.payroll_engine_payload,tax_year:'2026-27',tax_withholding_status:'unresolved_missing_schedule',
      tax_withholding_detail:{status:'unresolved',reason:result.status==='unresolved'?result.reason:'projection'}}};
  }
  const taxOnly=row.calculation_review_status==='tax_review'&&Array.isArray(row.payroll_engine_payload?.review_reasons)&&row.payroll_engine_payload.review_reasons.length===0;
  return {...row,income_tax_withheld:result.withholding,net_salary:net,company_paid_amount:net,client_paid_amount:0,
    calculation_variance:row.calculation_variance==null?null:money(Number(row.calculation_variance)+previous-result.withholding),
    human_review_required:taxOnly?false:row.human_review_required,calculation_review_status:taxOnly?'matched':row.calculation_review_status,
    payroll_engine_payload:{...row.payroll_engine_payload,income_tax_withheld:result.withholding,tax_year:'2026-27',
      tax_schedule_version:TY2027_SCHEDULE_VERSION,tax_withholding_status:result.status,tax_withholding_source:'verified_individual_projection',
      tax_withholding_detail:{...result,currentGross:gross,monthlySalary:Number(row.monthly_salary),paymentDate:evidence!.paymentDate,sourceReference:evidence!.sourceReference}}};
}