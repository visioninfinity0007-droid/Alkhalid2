'use client';

import { useState, useSyncExternalStore } from 'react';
import { isNovember2026TaxHotfixPeriod } from '@/lib/finance/payroll-tax-year';
import { useFormStatus } from 'react-dom';
import { useRouter } from 'next/navigation';
import { FileDown, Loader2, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { generateCalculatedPayroll } from '@/app/(dashboard)/payroll/canonical-actions';
import type { PayrollRefreshReceipt } from '@/lib/payroll/refresh-receipt';
import { createRefreshSessionStore, EMPTY_REFRESH_SESSION, isRefreshBlocked } from '@/lib/payroll/refresh-session';

const sessions = createRefreshSessionStore();
function useRefreshSession(year: number, month: number) {
  const period = year + '-' + month;
  const state = useSyncExternalStore(sessions.subscribe, () => sessions.get(period), () => EMPTY_REFRESH_SESSION);
  return {period,state};
}
function hasUnsavedWorksheetChanges() {
  return Number(document.querySelector<HTMLElement>('[data-payroll-worksheet="true"]')?.dataset.dirtyCount ?? 0) > 0;
}

export function PayrollClearFilters({ year, month }: { year: number; month: number }) {
  return <button type="button" className="font-medium underline" onClick={() => {
    if (hasUnsavedWorksheetChanges() && !window.confirm('Changing filters discards unsaved worksheet changes. Continue?')) return;
    window.location.assign('/payroll?year=' + year + '&month=' + month);
  }}>Clear filters for this period</button>;
}

export function PayrollRefreshControls({year,month,disabled,variant='default',label,confirmMessage}: {
  year:number; month:number; disabled:boolean; variant?:'default'|'outline'; label:string; confirmMessage:string;
}) {
  const router = useRouter();
  const {period,state}=useRefreshSession(year,month);
  const blocked=isRefreshBlocked(state);
  const receipt=state.receipt;
  const [automaticWithholding, setAutomaticWithholding] = useState(false);
  const supportsOptionalWithholding = isNovember2026TaxHotfixPeriod(year, month);
  async function refresh() {
    if (disabled || isRefreshBlocked(sessions.get(period))) return;
    if (hasUnsavedWorksheetChanges()) {
      sessions.preflight(period,'Save or discard unsaved worksheet changes before refreshing payroll.');
      return;
    }
    if (!window.confirm(confirmMessage) || !sessions.begin(period)) return;
    let result:PayrollRefreshReceipt;
    try {
      const form = new FormData();
      form.set('year',String(year));
      form.set('month',String(month));
      if (supportsOptionalWithholding && automaticWithholding) form.set('automatic_withholding', 'on');
      result = await generateCalculatedPayroll(form);
      if (!result || !['refreshed','not_started','partial','unconfirmed'].includes(result.status)) throw new Error('Missing refresh receipt');
    } catch {
      result={ok:false,status:'unconfirmed',message:'The refresh outcome could not be confirmed. Reload and verify the batch before retrying; do not approve it yet.'};
    }
    sessions.finish(period,result);
    if (result.ok || result.status === 'partial') router.refresh();
  }
  return <div className="max-w-xs">
    {supportsOptionalWithholding && <label className="mb-2 flex items-center gap-2 text-xs">
      <input type="checkbox" checked={automaticWithholding} disabled={disabled || blocked}
        onChange={event => setAutomaticWithholding(event.target.checked)} />
      Apply automatic withholding (optional)
    </label>}
    <Button type="button" variant={variant} size="sm" disabled={disabled||blocked} onClick={() => void refresh()}>
      {state.busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin"/> : <RefreshCw className="mr-2 h-4 w-4"/>}
      {state.busy ? 'Refreshing...' : label}
    </Button>
    {receipt && <p role={receipt.ok?'status':'alert'} className={'mt-1 text-xs whitespace-normal '+(receipt.ok?'text-green-700':'text-red-700')}>{receipt.message}{blocked&&!state.busy&&<span className="block mt-1">Verify the saved batch, then reload the page before taking another action.</span>}</p>}
  </div>;
}


/** Browser-session safeguard in addition to the server-side approval and freshness checks. */
export function PayrollApprovalButton({year,month,disabled,confirmMessage}:{year:number;month:number;disabled:boolean;confirmMessage:string}) {
  const {period,state}=useRefreshSession(year,month);
  const {pending}=useFormStatus();
  return <Button type="submit" size="sm" disabled={disabled||pending||isRefreshBlocked(state)} onClick={event=>{
    if(isRefreshBlocked(sessions.get(period))){event.preventDefault();return;}
    if(hasUnsavedWorksheetChanges()){event.preventDefault();window.alert('Save or discard unsaved payroll worksheet changes before approval.');return;}
    if(!window.confirm(confirmMessage))event.preventDefault();
  }}>{pending?'Approving...':'Approve Payroll'}</Button>;
}

export function BankExcelDownload({ year, month, batch, filtered }: {
  year: number; month: number; batch: string; filtered: boolean;
}) {
  const { state } = useRefreshSession(year, month);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function download() {
    if (hasUnsavedWorksheetChanges()) return setError('Save worksheet changes before downloading.');
    setBusy(true);
    setError('');
    try {
      const params = new URLSearchParams({ year: String(year), month: String(month), batch });
      const response = await fetch('/api/payroll/bank-excel?' + params, { cache: 'no-store' });
      if (!response.ok) {
        const result = await response.json().catch(() => null);
        return setError(result?.error || 'Could not download Bank Excel. Check your export access.');
      }
      if (!response.headers.get('content-type')?.includes('spreadsheetml.sheet')) throw new Error();
      const link = document.createElement('a');
      link.href = URL.createObjectURL(await response.blob());
      link.download = 'akss-bank-review-' + year + '-' + String(month).padStart(2, '0') + '.xlsx';
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(link.href), 30000);
    } catch {
      setError('Download failed. Reload payroll and try again.');
    } finally {
      setBusy(false);
    }
  }
  return <div className="flex max-w-xs flex-col gap-1">
    <Button type="button" size="sm" disabled={busy || isRefreshBlocked(state)} onClick={() => void download()}>
      <FileDown className="mr-2 h-4 w-4" />{busy ? 'Preparing Excel…' : 'Download Bank Excel'}
    </Button>
    <span className="text-xs text-muted-foreground">{filtered ? 'Ignores filters. ' : ''}All saved Ready + Bank payments · Review only</span>
    {error && <span role="alert" className="text-xs text-red-700">{error}</span>}
  </div>;
}
