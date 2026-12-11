import * as XLSX from 'xlsx';

/** Review-only saved worksheet snapshot. No banking identifiers or release operation. */
export type PayrollReviewRow = {
  k_no: number | string | null;
  guard_name: string;
  site_name: string | null;
  working_days: number;
  monthly_salary: number;
  paid_salary: number;
  ot_amount: number;
  total_salary: number;
  eobi: number;
  apsaa_training: number;
  apsaa_firing: number;
  uniform: number;
  advance: number;
  fine: number;
  extra_deductions?: number;
  allowance: number;
  extra_allowance?: number;
  income_tax_withheld: number;
  tax_withholding_label?: string;
  net_salary: number;
  salary_payment_responsibility?: string;
  payment_status: string;
  payment_method: string | null;
  payment_date: string | null;
  human_review_required: boolean;
  verified_at?: string | null;
};

const amount=(v:unknown):number|string=>typeof v==='number'&&Number.isFinite(v)?v:'Unavailable';
export function buildPayrollReviewWorkbook(rows: readonly PayrollReviewRow[],periodLabel:string,filtered:boolean){
  if(!rows.length)throw new Error('No saved payroll rows to download.');
  const header=['K-No','Guard','Site','Paid days','Monthly salary (PKR)','Earned base (PKR)','Overtime (PKR)','Gross salary (PKR)',
    'EOBI (PKR)','APSAA training (PKR)','APSAA firing (PKR)','Uniform (PKR)','Advances (PKR)','Fines (PKR)','Other deductions (PKR)',
    'Allowance (PKR)','Other allowances (PKR)','Stored withholding (PKR)','Withholding status / next action','Worksheet net (PKR)',
    'Salary payer','Payment status','Payment method','Payment date','Review flag','Manual check'];
  const data:(string|number)[][]=rows.map(r=>[
    r.k_no==null?'':String(r.k_no),r.guard_name,r.site_name??'',amount(r.working_days),amount(r.monthly_salary),
    amount(r.paid_salary),amount(r.ot_amount),amount(r.total_salary),amount(r.eobi),amount(r.apsaa_training),amount(r.apsaa_firing),
    amount(r.uniform),amount(r.advance),amount(r.fine),amount(r.extra_deductions??0),amount(r.allowance),amount(r.extra_allowance??0),
    amount(r.income_tax_withheld),r.tax_withholding_label||'No additional tax status recorded',amount(r.net_salary),
    r.salary_payment_responsibility??'Unspecified',r.payment_status,r.payment_method??'',r.payment_date??'',
    r.human_review_required?'Review required':'No review flag',r.verified_at?'Checked':'Not manually checked'
  ]);
  const sheet=XLSX.utils.aoa_to_sheet([header,...data]);
  sheet['!cols']=header.map((_,i)=>({wch:i===1?26:i===2?32:i===18?58:i===0?12:20}));
  sheet['!autofilter']={ref:XLSX.utils.encode_range({s:{r:0,c:0},e:{r:rows.length,c:header.length-1}})};
  for(let r=1;r<=rows.length;r++)for(const c of [4,5,6,7,8,9,10,11,12,13,14,15,16,17,19]){
    const cell=sheet[XLSX.utils.encode_cell({r,c})];if(cell?.t==='n')cell.z='#,##0.00';
  }
  const info=XLSX.utils.aoa_to_sheet([
    ['Payroll review - not a bank payment file'],
    ['Period',periodLabel],['Scope',filtered?'Filtered saved worksheet rows':'Saved whole-month worksheet rows'],
    ['Rows',rows.length],
    ['Use','Review only. This download does not approve payroll, change status or release payments.'],
    ['Withholding','An unresolved withholding amount and corresponding worksheet net are provisional, even if the stored tax amount is zero. Resolve individual evidence and recalculate before financial finalization.'],
    ['Manual review','A manual check is optional for resolved November withholding; other period rules still apply.'],
  ]);
  info['!cols']=[{wch:24},{wch:112}];
  const book=XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book,info,'Review information');
  XLSX.utils.book_append_sheet(book,sheet,'Payroll review');
  return book;
}

export function downloadPayrollReviewWorkbook(rows:readonly PayrollReviewRow[],periodLabel:string,filtered:boolean){
  const book=buildPayrollReviewWorkbook(rows,periodLabel,filtered);
  const period=periodLabel.trim().replace(/[^a-zA-Z0-9]+/g,'-').replace(/^-|-$/g,'').toLowerCase()||'period';
  XLSX.writeFile(book,'akss-payroll-review-'+period+(filtered?'-filtered':'')+'.xlsx');
}
