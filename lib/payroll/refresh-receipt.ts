export type PayrollRefreshStage = 'preflight' | 'snapshot' | 'controls';
export type PayrollRefreshReceipt =
  | { ok: true; status: 'refreshed'; message: string }
  | { ok: false; status: 'not_started' | 'unconfirmed' | 'partial'; message: string };

const knownPreflight = [
  ['Valid payroll year and month', 'Select a valid payroll year and month.'],
  ['AKSS payroll access required', 'Authorized AKSS payroll access is required.'],
  ['This payroll period is already financially finalized', 'This payroll is financially finalized. Use the authorized correction workflow.'],
  ['Complete canonical Guard-Day evidence', 'Attendance and deployment evidence could not be loaded completely. Reload readiness before retrying. No payroll was written.'],
  ['Canonical Guard-Day evidence', 'Attendance and deployment evidence contains repeated or invalid records. Review it before retrying.'],
  ['No finalized payable Guard-Days', 'No finalized payable Guard-Days were found. Review attendance and deployment first.'],
  ['No calculable payroll rows', 'No calculable payroll rows remain. Review attendance and deployment first.'],
  ['Rate-only salary override requires review', 'A saved salary-rate correction no longer matches current duty or tax evidence. Review the affected payroll rate before retrying.'],
  ['A saved OT shift override', 'A saved overtime correction needs review against the current duty evidence.'],
  ['Salaried tax schedule unavailable', 'Salary generation is on hold: the approved salaried tax schedule is missing and draft-write safeguards are not yet verified. Existing payroll was not changed. Contact Finance before retrying.'],
  ['Guarded payroll draft safeguards unavailable', 'Draft salary generation is on hold until the required database safeguards are installed and verified. Existing payroll was not changed.'],
  ['Individual taxable-earnings evidence', 'Individual taxable earnings could not be loaded reliably. Existing payroll was not changed; reload and retry.'],
  ['Configured tax slabs change', 'Tax rules change during this period. Finance must review the applicable rules first.'],
  ['Previous prepared payroll', 'Previous payroll rates could not be verified. Review the earlier payroll and its rate records.'],
  ['Payroll service revision history', 'The payroll service-rate history could not be verified. Review the source rates.'],
  ['Payroll source contains a guard outside AKSS', 'Payroll source scope could not be verified. Review the guard assignments.'],
] as const;

/** Never expose database error details, and never report an uncertain write as rolled back. */
export async function payrollRefreshReceipt(
  execute: (stage: (next: PayrollRefreshStage) => void) => Promise<void|{taxReviewRows:number}>,
): Promise<PayrollRefreshReceipt> {
  const state: { stage: PayrollRefreshStage } = { stage: 'preflight' };
  try {
    const result=await execute(next => { state.stage = next; });
    if (state.stage !== 'controls') throw new Error('Missing snapshot receipt');
    return { ok: true, status: 'refreshed', message: result&&result.taxReviewRows>0 ? 'Draft payroll generated. '+result.taxReviewRows+' guard(s) have unresolved withholding evidence. Verify each individual projection and recalculate before approval or bank release; a tax band alone never requires manual review.' : 'Payroll refreshed. Review exceptions before approval.' };
  } catch (error) {
    if (state.stage === 'controls') return { ok: false, status: 'partial', message: 'The payroll snapshot was saved, but final readiness could not be confirmed. Reload the worksheet and verify batch controls before approval.' };
    if (state.stage === 'snapshot') return { ok: false, status: 'unconfirmed', message: 'The payroll write outcome could not be confirmed. Reload and verify the batch before retrying; do not approve it yet.' };
    const reason = error instanceof Error ? error.message : '';
    return { ok: false, status: 'not_started', message: knownPreflight.find(([prefix]) => reason.startsWith(prefix))?.[1] ?? 'Payroll preflight failed before the snapshot write. Review readiness, permissions and source records.' };
  }
}
