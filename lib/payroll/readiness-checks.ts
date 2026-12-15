type Term = {effective_from:string|null;effective_to:string|null};
export function outsideTerm(day:string,term:Term | undefined) {
  return !term || Boolean((term.effective_from && day < term.effective_from) || (term.effective_to && day > term.effective_to));
}
export function missingSalary(hasDuty:boolean, payer:string, salary:number) {
  return hasDuty && (salary < 0 || !Number.isFinite(salary) || (salary === 0 && payer !== 'client'));
}
export function missingBankFields(guard:{bank_account_no?:string|null;cell_number?:string|null}) {
  return !String(guard.bank_account_no ?? '').trim() || !String(guard.cell_number ?? '').trim();
}
