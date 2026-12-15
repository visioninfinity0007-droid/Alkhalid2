type Line = {line_direction?:string;line_type?:string;rate?:unknown;amount?:unknown};
export function invoiceLineDisplay(line:Line, money:(value:number)=>string) {
  const deduction=line.line_direction==='deduction';
  const absence=deduction && ['absence_salary','absence_service_charge'].includes(line.line_type??'');
  const amount=line.amount==null || !Number.isFinite(Number(line.amount)) ? null : Number(line.amount);
  return {
    rate:deduction || line.rate==null ? '—' : money(Number(line.rate)),
    total:amount===null?'Review':deduction?'-'+money(Math.abs(amount)):money(amount),
    absence,
  };
}
