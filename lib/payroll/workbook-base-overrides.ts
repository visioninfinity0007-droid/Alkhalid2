import { computeIncomeTax, type IncomeTaxSlab } from '@/lib/finance/income-tax-calculation';
import { markDraftTaxReview } from './draft-tax-review';

export function money(value: unknown) {
  const parsed = Number(String(value ?? '').replace(/,/g, '').trim());
  return Number.isFinite(parsed) ? parsed : 0;
}

export function round2(value: number) {
  return Number(value.toFixed(2));
}

export function roundToTen(value: number) {
  return Math.round((value + Number.EPSILON) / 10) * 10;
}

export function applyWorkbookBaseOverride(row: any, override: any, daysInMonth: number, taxSlabs: IncomeTaxSlab[], allowMissingTaxForDraft=false) {
  if (!override || typeof override !== 'object') return row;
  if (override.rate_only_base != null) return applyRateOnlyBase(row, override, daysInMonth, taxSlabs, allowMissingTaxForDraft);

  // A row staff set to one salary for the month (save_payroll_flat_base) is recalculated as a single-rate row.
  const baseSegments: any[] = Array.isArray(row.payroll_engine_payload?.salary_segments) ? row.payroll_engine_payload.salary_segments : [];
  const hasSiteSplit = Array.isArray(override.site_split) && override.site_split.length > 0;
  const segmentedBase = override.flat !== true && (hasSiteSplit || baseSegments.length > 1
    || row.payroll_engine_payload?.multiple_effective_rates === true || row.payroll_engine_payload?.base_salary_complete === false);
  const baseOtShifts = Math.max(0, money(row.ot_hours) / 12);
  const requestedOtShifts = Math.max(0, Math.round(money(override.ot_shifts ?? baseOtShifts)));
  const freshShiftRate = baseOtShifts > 0 && money(row.ot_amount) > 0
    ? money(row.ot_amount) / baseOtShifts
    : Math.max(0, money(override.ot_shift_rate));

  if (requestedOtShifts > 0 && freshShiftRate <= 0) {
    throw new Error('A saved OT shift override has no destination Site/Shift salary. Fix or recreate that OT duty in Attendance/Deployment before recalculating payroll.');
  }

  // A segmented base must stay tied to duty-date Site salary evidence. Old workbook
  // overrides may contain one working_days/monthly_salary pair; reapplying that pair
  // would flatten a correct multi-Site month. Preserve only the independently valid OT
  // shift override for segmented/incomplete rows.
  // Per-Site days / salary edited on the worksheet (save_payroll_site_split) survive a recalculation.
  const split = segmentedBase && Array.isArray(override.site_split) ? new Map((override.site_split as any[]).map((item) => [String(item.key), item])) : null;
  const editedSegments = split && baseSegments.some((segment) => split.has(String(segment.key)))
    ? baseSegments.map((segment) => {
      const edit = split.get(String(segment.key));
      if (!edit) return segment;
      const days = money(edit.days);
      const salary = money(edit.monthly_salary);
      return { ...segment, days, monthly_salary: salary, source_days: segment.days, raw_base_amount: daysInMonth > 0 ? salary / daysInMonth * days : 0, edited: true };
    })
    : null;
  const workingDays = editedSegments
    ? editedSegments.reduce((sum, segment) => sum + money(segment.days), 0)
    : segmentedBase
    ? money(row.working_days)
    : Math.max(0, Math.min(daysInMonth, money(override.working_days ?? row.working_days)));
  const monthlySalary = editedSegments
    ? Math.max(0, ...editedSegments.map((segment) => money(segment.monthly_salary)))
    : segmentedBase
    ? money(row.monthly_salary)
    : Math.max(0, money(override.monthly_salary ?? row.monthly_salary));
  const paidSalary = editedSegments
    ? roundToTen(editedSegments.reduce((sum, segment) => sum + (String(segment.salary_payment_responsibility ?? 'company') === 'client' ? 0 : money(segment.raw_base_amount)), 0))
    : segmentedBase
    ? money(row.paid_salary)
    : roundToTen(daysInMonth > 0 ? monthlySalary / daysInMonth * workingDays : 0);
  const otAmount = round2(requestedOtShifts * freshShiftRate);
  const incomeTax = segmentedBase
    ? money(row.income_tax_withheld)
    : taxSlabs.length && monthlySalary > 0
      ? round2(computeIncomeTax(monthlySalary * 12, taxSlabs).tax / 12)
      : 0;
  const totalSalary = round2(paidSalary + otAmount);
  const allowance = money(row.allowance);
  const netSalary = round2(totalSalary + allowance - incomeTax);
  const clientPercent = Math.max(0, Math.min(100, money(row.payroll_engine_payload?.payer_split?.client_percent)));
  const clientPaid = round2(netSalary * clientPercent / 100);
  const companyPaid = round2(netSalary - clientPaid);
  const importedNetRaw = row.payroll_engine_payload?.imported_baseline?.net_salary;
  const importedNet = importedNetRaw == null ? null : money(importedNetRaw);
  const preservedOverride = segmentedBase
    ? { ot_shifts: requestedOtShifts, ot_shift_rate: round2(freshShiftRate), ...(split ? { site_split: override.site_split, site_split_saved_at: override.site_split_saved_at, site_split_saved_by: override.site_split_saved_by } : {}) }
    : { ...override, ot_shift_rate: round2(freshShiftRate) };

  return {
    ...row,
    working_days: workingDays,
    monthly_salary: round2(monthlySalary),
    paid_salary: paidSalary,
    ot_hours: requestedOtShifts * 12,
    ot_rate: round2(freshShiftRate),
    ot_amount: otAmount,
    total_salary: totalSalary,
    income_tax_withheld: incomeTax,
    net_salary: netSalary,
    client_paid_amount: clientPaid,
    company_paid_amount: companyPaid,
    calculation_variance: importedNet == null ? row.calculation_variance : round2(netSalary - importedNet),
    notes: `${row.notes ?? ''}${row.notes ? ' ' : ''}${segmentedBase ? 'Single-rate workbook base override suppressed to preserve duty-date Site salary segments.' : 'Saved workbook base override preserved on recalculation.'}`,
    payroll_engine_payload: {
      ...(row.payroll_engine_payload ?? {}),
      ...(editedSegments ? { salary_segments: editedSegments } : {}),
      system_base_before_workbook_override: {
        working_days: row.working_days,
        monthly_salary: row.monthly_salary,
        paid_salary: row.paid_salary,
        ot_shifts: baseOtShifts,
        ot_shift_rate: baseOtShifts > 0 ? round2(money(row.ot_amount) / baseOtShifts) : 0,
        ot_amount: row.ot_amount,
      },
      workbook_overrides: preservedOverride,
      suppressed_legacy_base_override: segmentedBase ? {
        working_days: override.working_days ?? null,
        monthly_salary: override.monthly_salary ?? null,
      } : null,
      overtime_shift_hours: 12,
      overtime_shift_count: requestedOtShifts,
      overtime_shift_rate: round2(freshShiftRate),
      overtime_amount: otAmount,
      income_tax_withheld: incomeTax,
    },
  };
}


function applyRateOnlyBase(row:any, override:any, dim:number, taxSlabs:IncomeTaxSlab[], allowMissingTaxForDraft:boolean) {
  const rateOnly=override.rate_only_base;
  const fail=(message:string):never=>{throw new Error('Rate-only salary override requires review: '+message);};
  const validRate=(v:unknown)=>typeof v==='number'&&Number.isFinite(v)&&v>0&&v<=100000000&&Math.abs(v*100-Math.round(v*100))<0.0001;
  if(!Number.isInteger(dim)||dim<28||dim>31||row.human_review_required||row.salary_payment_responsibility!=='company'||row.payroll_engine_payload?.base_salary_complete!==true)fail('unresolved or non-company duty evidence');
  const days=Number(row.working_days);
  if(!Number.isInteger(days)||days<1||days>dim)fail('invalid fresh payable days');
  const segments:any[]=row.payroll_engine_payload?.salary_segments;
  if(!Array.isArray(segments)||!segments.length||new Set(segments.map(s=>s.key)).size!==segments.length||
    segments.some(s=>!s.key||!Number.isInteger(Number(s.days))||Number(s.days)<1||!validRate(Number(s.monthly_salary))||s.salary_payment_responsibility!=='company')||
    segments.reduce((sum,s)=>sum+Number(s.days),0)!==days)fail('inconsistent fresh salary segments');
  let monthly:number, raw:number, edited=segments;
  const {rate_only_base,flat,working_days,monthly_salary,site_split,...other}=override;
  let baseOverride:any;
  if(rateOnly.mode==='flat'){
    if(!validRate(rateOnly.monthly_salary))fail('invalid flat rate');
    monthly=rateOnly.monthly_salary;raw=monthly/dim*days;
    baseOverride={flat:true,working_days:days,monthly_salary:monthly};
  }else if(rateOnly.mode==='site'){
    if(!Array.isArray(rateOnly.segments)||!rateOnly.segments.length||new Set(rateOnly.segments.map((s:any)=>s.key)).size!==rateOnly.segments.length||
      rateOnly.segments.some((s:any)=>!validRate(s.monthly_salary)||!segments.some(b=>b.key===s.key)))fail('saved site segment no longer matches current evidence');
    const rates=new Map<string,number>(rateOnly.segments.map((s:any)=>[s.key,s.monthly_salary]));
    edited=segments.map(s=>rates.has(s.key)?{...s,monthly_salary:rates.get(s.key),source_days:s.days,raw_base_amount:Number(s.days)*rates.get(s.key)!/dim,edited:true}:s);
    raw=edited.reduce((sum,s)=>sum+Number(s.days)*Number(s.monthly_salary)/dim,0);
    if(edited.some(s=>!/^\d{4}-\d{2}-\d{2}$/.test(String(s.last_date))))fail('missing segment dates');
    const latest=edited.reduce((d,s)=>String(s.last_date)>d?String(s.last_date):d,'');
    const latestRates=new Set<number>(edited.filter(s=>s.last_date===latest).map(s=>Number(s.monthly_salary)));
    if(latestRates.size!==1)fail('ambiguous latest contractual rate');
    monthly=[...latestRates][0];
    baseOverride={site_split:edited.map(s=>({key:s.key,days:Number(s.days),monthly_salary:Number(s.monthly_salary)}))};
  }else return fail('unknown override mode');
  // Use configured fiscal-year slabs, never invent statutory rates.
  const missingTax=!taxSlabs.length;
  if(missingTax&&!allowMissingTaxForDraft)fail('configured tax slabs unavailable');
  const sortedSlabs=[...taxSlabs].sort((a,b)=>a.lower_bound-b.lower_bound);
  if(!missingTax&&(sortedSlabs[0].lower_bound!==0||sortedSlabs.at(-1)?.upper_bound!==null||
    sortedSlabs.some((s,i)=>!Number.isFinite(s.lower_bound)||s.lower_bound<0||!Number.isFinite(s.fixed_amount)||s.fixed_amount<0||!Number.isFinite(s.rate_percent)||s.rate_percent<0||s.rate_percent>100||
      (s.upper_bound!==null&&(!Number.isFinite(s.upper_bound)||s.upper_bound<=s.lower_bound))||
      (i>0&&(sortedSlabs[i-1].upper_bound===null||s.lower_bound!==sortedSlabs[i-1].upper_bound)))))fail('invalid or incomplete configured slab schedule');
  const taxResult=computeIncomeTax(monthly*12,sortedSlabs);
  if(!missingTax&&(!taxResult.slabApplied||!Number.isFinite(taxResult.tax)||taxResult.tax<0))fail('configured tax slab cannot resolve withholding');
  const tax=round2(taxResult.tax/12);
  const baseOt=Number(row.ot_hours??0)/12;
  const shifts=other.ot_shifts==null?baseOt:Number(other.ot_shifts);
  const otRate=baseOt>0?Number(row.ot_amount)/baseOt:Number(other.ot_shift_rate??0);
  if(!Number.isInteger(shifts)||shifts<0||!Number.isFinite(otRate)||otRate<0||(shifts>0&&otRate<=0))fail('unresolved OT evidence');
  const otAmount=round2(shifts*otRate);
  const paid=roundToTen(raw),total=round2(paid+otAmount),net=round2(total+money(row.allowance)-tax);
  const imported=row.payroll_engine_payload?.imported_baseline?.net_salary;
  const result={...row,working_days:days,monthly_salary:round2(monthly),paid_salary:paid,ot_hours:shifts*12,
    ot_rate:round2(otRate),ot_amount:otAmount,total_salary:total,income_tax_withheld:tax,
    net_salary:net,client_paid_amount:0,company_paid_amount:net,
    calculation_variance:imported==null?row.calculation_variance:round2(net-money(imported)),
    notes: String(row.notes??'')+' Rate-only override regenerated from current payable duties.',
    payroll_engine_payload:{...row.payroll_engine_payload,salary_segments:edited,
      base_salary_raw:round2(raw),base_salary_rounded_to_10:paid,representative_monthly_salary:round2(monthly),
      multiple_effective_rates:rateOnly.mode==='site'&&new Set(edited.map(s=>s.monthly_salary)).size>1,
      workbook_overrides:{...other,...baseOverride,rate_only_base},
      system_base_before_workbook_override:{working_days:row.working_days,monthly_salary:row.monthly_salary,paid_salary:row.paid_salary,ot_shifts:baseOt,ot_amount:row.ot_amount},
      overtime_shift_count:shifts,overtime_shift_rate:round2(otRate),overtime_amount:otAmount,income_tax_withheld:tax}
  };
  return missingTax?markDraftTaxReview(result):result;
}
