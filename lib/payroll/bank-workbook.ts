import * as XLSX from 'xlsx';

type BankRow = {
  company_paid_amount: number | string;
  payment_reference: string | null;
  guard: { company_id: string; name: string; bank_account_no: string | null; cell_number: string | null } | null;
};
type Batch = { status: string; reference_prefix: string | null; debit_account: string | null; value_date: string | null };

export function bankWorkbook(batch: Batch, rows: BankRow[], period: string) {
  if (!rows.length || rows.some(r => r.guard?.company_id !== 'akss' || !r.guard.name ||
      !Number.isFinite(Number(r.company_paid_amount)) || Number(r.company_paid_amount) <= 0)) return null;
  const book = XLSX.utils.book_new();
  const sheet = XLSX.utils.aoa_to_sheet([
    [period + ' | ' + batch.status.toUpperCase() + ' | Saved amounts for review only. Use the released CSV for bank upload.'],
    ['Employee', 'Account number', 'Amount (PKR)', 'Reference', 'Mobile', 'Debit account', 'Value date'],
    ...rows.map((r, i) => [
      String(r.guard!.name), String(r.guard!.bank_account_no || 'Missing'),
      Number(Number(r.company_paid_amount).toFixed(2)),
      String(r.payment_reference || (batch.reference_prefix ?? 'Payroll') + (1000 + i)),
      String(r.guard!.cell_number || 'Missing'), String(batch.debit_account || 'Pending'), String(batch.value_date || 'Pending'),
    ]),
  ]);
  sheet['!merges'] = [XLSX.utils.decode_range('A1:G1')];
  sheet['!cols'] = [32, 28, 18, 24, 19, 28, 16].map(wch => ({ wch }));
  sheet['!autofilter'] = { ref: 'A2:G' + (rows.length + 2) };
  for (let i = 3; i <= rows.length + 2; i++) sheet['C' + i].z = '#,##0.00';
  XLSX.utils.book_append_sheet(book, sheet, 'Bank review');
  return XLSX.write(book, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
}
