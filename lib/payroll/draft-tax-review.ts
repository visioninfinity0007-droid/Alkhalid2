/** Missing statutory policy must not prevent draft preparation or masquerade as tax clearance. */
export function markDraftTaxReview(row:any,existingWithholding?:unknown){
  if(row.salary_payment_responsibility==='client'||(Number(row.monthly_salary)<=0&&Number(row.company_paid_amount)<=0))return row;
  const previous=existingWithholding==null||existingWithholding===''?null:Number(existingWithholding);
  const hasPrior=previous!==null&&Number.isFinite(previous)&&previous>=0;
  const stored=hasPrior?Number(previous):Number(row.income_tax_withheld??0);
  const round=(n:number)=>Number(n.toFixed(2));
  const delta=round(stored-Number(row.income_tax_withheld??0));
  const net=round(Number(row.net_salary)-delta);
  const clientPercent=Number(row.payroll_engine_payload?.payer_split?.client_percent??0);
  const clientPaid=round(net*Math.min(100,Math.max(0,Number.isFinite(clientPercent)?clientPercent:0))/100);
  return {...row,income_tax_withheld:stored,net_salary:net,client_paid_amount:clientPaid,company_paid_amount:round(net-clientPaid),
    calculation_variance:row.calculation_variance==null?null:round(Number(row.calculation_variance)-delta),
    human_review_required:true,
    calculation_review_status:row.human_review_required&&row.calculation_review_status!=='tax_review'?row.calculation_review_status:'tax_review',
    notes:row.payroll_engine_payload?.tax_withholding_status==='unresolved_missing_schedule'?row.notes:String(row.notes??'')+' Draft only: individual statutory withholding is unresolved. Verify the tax-year schedule and the Guard taxable-income evidence, then recalculate before approval.',
    payroll_engine_payload:{...row.payroll_engine_payload,income_tax_withheld:stored,
      tax_withholding_status:'unresolved_missing_schedule',
      tax_withholding_source:hasPrior?'existing_period_amount_unverified':'provisional_calculation_not_tax_clearance'}};
}
