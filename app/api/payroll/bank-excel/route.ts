import { createClient } from '@/lib/supabase/server';
import { forbiddenResponse, requireModuleExport } from '@/lib/server/finance-permissions';
import { bankWorkbook } from '@/lib/payroll/bank-workbook';

export const dynamic = 'force-dynamic';

// Saved figures only. This review never records a release or generates a bank submission.
export async function GET(request: Request) {
  const permission = await requireModuleExport('payroll');
  if (!permission.ok) return forbiddenResponse(permission.error);
  if (permission.companyId !== 'akss') return forbiddenResponse('AKSS payroll access required');
  const params = new URL(request.url).searchParams;
  const year = Number(params.get('year'));
  const month = Number(params.get('month'));
  const fail = (error: string, status = 409) => Response.json({ error }, { status });
  if (!Number.isInteger(year) || year < 2000 || year > 2100 ||
      !Number.isInteger(month) || month < 1 || month > 12) return fail('Choose a valid month.', 400);

  const db = createClient() as any;
  const { data: batch, error: batchError } = await db.from('payroll_batches')
    .select('id,status,debit_account,value_date,reference_prefix')
    .eq('company_id', 'akss').eq('period_year', year).eq('period_month', month)
    .order('version_number', { ascending: false }).limit(1).maybeSingle();
  if (batchError || !batch || batch.id !== params.get('batch') ||
      !['exceptions','calculated','approved','locked','exported'].includes(batch.status))
    return fail('Reload Payroll and check the current batch before downloading.');

  const { data, count, error } = await db.from('payroll_records')
    .select('id,company_paid_amount,payment_reference,guard:guards(name,company_id,bank_account_no,cell_number)', { count: 'exact' })
    .eq('company_id', 'akss').eq('payroll_batch_id', batch.id)
    .eq('payment_status', 'ready').eq('payment_method', 'bank')
    .gt('company_paid_amount', 0).neq('status', 'void')
    .order('company_paid_amount', { ascending: false }).order('id', { ascending: true }).limit(5000);
  if (error || !data || count !== data.length) return fail('Could not load the complete bank list. Reload and try again.');
  if (!count) return fail('Save at least one Ready + Bank row with a positive company payment.');
  const period = year + '-' + String(month).padStart(2, '0');
  const bytes = bankWorkbook(batch, data, period);
  if (!bytes) return fail('Check employee and payment details before downloading.');
  return new Response(bytes, { headers: {
    'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'Content-Disposition': 'attachment; filename="akss-bank-review-' + period + '.xlsx"',
    'Cache-Control': 'private, no-store',
  } });
}
