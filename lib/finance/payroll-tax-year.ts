/** The DB uses FY YYYY-YY. The statutory tax-year identifier is the ending year. */
export function payrollTaxYear(year:number,month:number) {
  const start=month>=7?year:year-1;
  return {fiscalYear:`${start}-${String((start+1)%100).padStart(2,'0')}`,taxYear:start+1};
}
/** Individual evidence for this release is restricted to November 2026. */
export function isNovember2026TaxHotfixPeriod(year:number,month:number):boolean {
  return year===2026&&month===11;
}
