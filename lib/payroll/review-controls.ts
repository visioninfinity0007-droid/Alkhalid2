export function deductionValue(raw:string) {
  if (!/^\d{1,9}(?:\.\d{1,2})?$/.test(raw.trim())) return null;
  return Number(raw);
}

export function bankBlockers(input:{
  canWrite:boolean; filtered:boolean; failed:boolean; status?:string; ready:number; missing:number;
  tax:number; operations:number; stale:boolean; legacy:number; details:boolean;
}) {
  const issues:string[]=[];
  if (!input.canWrite) issues.push('Ask a payroll writer to download the file.');
  if (input.failed) return [...issues,'Reload the saved worksheet before downloading.'];
  if (input.filtered) issues.push('Clear all filters for the full batch.');
  if (!input.status) return [...issues,'Calculate and save payroll first.'];
  if (input.status==='paid') return [...issues,'This batch is paid. Use the archived export.'];
  if (input.stale || input.legacy) issues.push('Ask Finance to reconcile outdated payroll data before export.');
  if (input.tax) issues.push(input.tax+' deductions need a decision. Verify each amount, including any zero.');
  if (input.operations || input.status==='exceptions') issues.push('Resolve outstanding payroll exceptions in Readiness.');
  if (!input.ready) issues.push('Set eligible payments to Ready and Bank, then save.');
  if (input.missing) issues.push(input.missing+' Ready bank rows need an account or mobile number. Complete the guard profiles.');
  if (!input.details) issues.push('Confirm the debit account and value date during approval.');
  if (!['approved','locked','exported'].includes(input.status)) issues.push('Approve payroll.');
  if (!['locked','exported'].includes(input.status)) issues.push('Lock the batch.');
  return issues;
}
