import type { VerifiedTy2027Projection } from '../finance/ty2027-salary-withholding';

export type Ty2027ProjectionLoadScope = {
  companyId: 'akss';
  periodYear: number;
  periodMonth: number;
  /** Only guards in the already-validated payable payroll scope. */
  guardIds: readonly string[];
};

type QueryResult = { data: unknown; error: unknown | null };
type EvidenceRow = Record<string, unknown>;

const TAX_YEAR_START = '2026-07-01';
const TAX_YEAR_END = '2027-06-30';

function fail(message: string): never { throw new Error(message); }

function requiredMoney(row: EvidenceRow, key: string): number {
  const value = row[key];
  if (value === null || value === undefined || (typeof value === 'string' && value.trim() === ''))
    return fail('Individual tax evidence is missing ' + key + '.');
  if (typeof value !== 'number' && typeof value !== 'string')
    return fail('Individual tax evidence has an invalid ' + key + '.');
  if (typeof value === 'string' && !/^-?(?:\d+(?:\.\d*)?|\.\d+)$/.test(value.trim()))
    return fail('Individual tax evidence has an invalid ' + key + '.');
  const parsed = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(parsed) || parsed < 0)
    return fail('Individual tax evidence has an invalid ' + key + '.');
  return parsed;
}

function requiredInteger(row: EvidenceRow, key: string): number {
  const value = row[key];
  const parsed = typeof value === 'number' ? value : typeof value === 'string' && /^\d+$/.test(value.trim()) ? Number(value) : NaN;
  if (!Number.isSafeInteger(parsed)) return fail('Individual tax evidence has an invalid ' + key + '.');
  return parsed;
}

function validIsoDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + 'T00:00:00.000Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

/**
 * Parse the proposed TY2027 evidence contract without assuming that it is the
 * authoritative Finance source. Missing guards remain absent from the Map;
 * callers must pass null to the tax engine for those guards (never zero-fill).
 */
export function mapTy2027ProjectionEvidence(
  rows: readonly unknown[],
  scope: Ty2027ProjectionLoadScope,
): Map<string, VerifiedTy2027Projection> {
  if (scope.companyId !== 'akss' || scope.periodYear !== 2026 || scope.periodMonth !== 11)
    return fail('TY2027 projection loader received an invalid AKSS payroll scope.');

  const expected = new Set<string>();
  for (const id of scope.guardIds) {
    if (typeof id !== 'string' || !id.trim() || expected.has(id))
      return fail('TY2027 projection loader received an invalid or duplicate Guard scope.');
    expected.add(id);
  }

  const result = new Map<string, VerifiedTy2027Projection>();
  for (const raw of rows) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw))
      return fail('Individual tax evidence contains a malformed row.');
    const row = raw as EvidenceRow;
    const guardId = row.guard_id;
    if (row.company_id !== scope.companyId ||
        requiredInteger(row, 'period_year') !== scope.periodYear ||
        requiredInteger(row, 'period_month') !== scope.periodMonth)
      return fail('Individual tax evidence is outside the requested AKSS payroll period.');
    if (typeof guardId !== 'string' || !expected.has(guardId))
      return fail('Individual tax evidence contains a Guard outside the validated payroll scope.');
    if (result.has(guardId))
      return fail('Individual tax evidence contains duplicate rows for a Guard.');

    const paymentDate = row.payment_date;
    if (!validIsoDate(paymentDate) || paymentDate < TAX_YEAR_START || paymentDate > TAX_YEAR_END)
      return fail('Individual tax evidence has an invalid TY2027 payment date.');
    if (typeof row.salaried_regime_confirmed !== 'boolean')
      return fail('Individual tax evidence does not explicitly classify the salaried regime.');
    if (typeof row.source_reference !== 'string' || !row.source_reference.trim() || row.source_reference.length > 512)
      return fail('Individual tax evidence has no usable source reference.');

    const currentGross = requiredMoney(row, 'current_gross');
    const currentTaxableSalary = requiredMoney(row, 'current_taxable_salary');
    if (currentTaxableSalary > currentGross)
      return fail('Individual taxable salary exceeds the current gross payment.');

    result.set(guardId, {
      currentGross,
      monthlySalary: requiredMoney(row, 'monthly_salary'),
      paymentDate,
      currentTaxableSalary,
      paidTaxableYtd: requiredMoney(row, 'paid_taxable_ytd'),
      remainingTaxableSalary: requiredMoney(row, 'remaining_taxable_salary'),
      priorTaxWithheld: requiredMoney(row, 'prior_tax_withheld'),
      otherHeadWithholding: requiredMoney(row, 'other_head_withholding'),
      documentedTaxCredits: requiredMoney(row, 'documented_tax_credits'),
      estimatedTotalTaxableIncome: requiredMoney(row, 'estimated_total_taxable_income'),
      sourceReference: row.source_reference.trim(),
      salariedRegimeConfirmed: row.salaried_regime_confirmed,
    });
  }
  return result;
}

/** Fetch and validate the complete source result. Any source/query failure is a
 * hard preflight error; a missing individual row is left unresolved by design.
 */
export async function loadTy2027ProjectionEvidence(
  fetchRows: () => Promise<QueryResult>,
  scope: Ty2027ProjectionLoadScope,
): Promise<Map<string, VerifiedTy2027Projection>> {
  let fetched: QueryResult;
  try {
    fetched = await fetchRows();
  } catch {
    return fail('Individual taxable-earnings evidence could not be loaded; existing payroll was not changed.');
  }
  if (fetched.error || !Array.isArray(fetched.data))
    return fail('Individual taxable-earnings evidence could not be verified; existing payroll was not changed.');
  // Validate scope even for an empty relation. Unknown/foreign rows are a
  // source-integrity failure; malformed or repeated known-guard evidence affects
  // only that guard. Missing evidence must remain absent, never default to zero.
  const accepted=mapTy2027ProjectionEvidence([],scope);
  const expected=new Set(scope.guardIds), seen=new Set<string>();
  for(const raw of fetched.data){
    if(!raw||typeof raw!=='object'||Array.isArray(raw))
      return fail('Individual taxable-earnings evidence is incomplete or inconsistent; existing payroll was not changed.');
    const row=raw as EvidenceRow, id=row.guard_id;
    if(typeof id!=='string'||!expected.has(id)||row.company_id!==scope.companyId||
       row.period_year!==scope.periodYear||row.period_month!==scope.periodMonth)
      return fail('Individual taxable-earnings evidence is incomplete or inconsistent; existing payroll was not changed.');
    if(seen.has(id)){accepted.delete(id);continue;}
    seen.add(id);
    try{
      const one=mapTy2027ProjectionEvidence([row],scope).get(id);
      if(one)accepted.set(id,one);
    }catch{ /* Known guard with unusable individual evidence stays unresolved. */ }
  }
  return accepted;
}
