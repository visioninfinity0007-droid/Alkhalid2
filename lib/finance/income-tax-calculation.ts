export type IncomeTaxSlab = {
  lower_bound: number;
  upper_bound: number | null;
  fixed_amount: number;
  rate_percent: number;
};

export type IncomeTaxResult = {
  tax: number;
  slabApplied: IncomeTaxSlab | null;
  breakdown: { onExcessOver: number; excessAmount: number; rateApplied: number; fixedAmount: number } | null;
};

// Pure -- no DB access, so it's directly unit-testable against slab
// boundaries before ever being wired to payroll. annualTaxable and every
// slab bound are annual PKR figures; the caller divides by 12 for a monthly
// withholding estimate.
export function computeIncomeTax(annualTaxable: number, slabs: IncomeTaxSlab[]): IncomeTaxResult {
  if (!Number.isFinite(annualTaxable) || annualTaxable <= 0 || slabs.length === 0) {
    return { tax: 0, slabApplied: null, breakdown: null };
  }
  const sorted = [...slabs].sort((a, b) => a.lower_bound - b.lower_bound);
  const slab = sorted.find(
    (s) => annualTaxable >= s.lower_bound && (s.upper_bound === null || annualTaxable <= s.upper_bound),
  );
  if (!slab) {
    return { tax: 0, slabApplied: null, breakdown: null };
  }
  const excessAmount = Math.max(annualTaxable - slab.lower_bound, 0);
  const tax = Number((slab.fixed_amount + (excessAmount * slab.rate_percent) / 100).toFixed(2));
  return {
    tax,
    slabApplied: slab,
    breakdown: {
      onExcessOver: slab.lower_bound,
      excessAmount: Number(excessAmount.toFixed(2)),
      rateApplied: slab.rate_percent,
      fixedAmount: slab.fixed_amount,
    },
  };
}
