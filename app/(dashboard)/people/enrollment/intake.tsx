import { isEnrollmentCnic } from '@/lib/guards/enrollment-identity';
import Link from 'next/link';
import { createClient } from '@/lib/supabase/server';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { parseRegisterNumber } from '@/lib/guards/register-number';
import { canReadDocumentReview } from '@/lib/documents/review-access';

export async function EnrollmentIntake({ role, query, page }: { role: string; query?: string; page?: string }) {
  const db = createClient() as any;
  const number = parseRegisterNumber(query);
  const admin = canReadDocumentReview(role) && ['super_admin', 'administrator', 'admin', 'operations_manager'].includes(role);
  const field = role === 'enroller' || role === 'supervisor';
  const user = field ? (await db.auth.getUser()).data.user : null;
  const index = typeof page === 'string' && /^[1-9]\d{0,4}$/.test(page) ? Number(page) : 1;
  const start = (index - 1) * 20;
  const canScan = admin || Boolean(user);
  let pending = canScan ? db.from('documents')
    .select('id,created_at,document_type_key,source_channel,ocr_status,ai_processing_status,ocr_extracted_json', {count:'exact'})
    .eq('company_id', 'akss').is('deleted_at', null).is('linked_record_id', null)
    .in('document_type_key', ['guard_cnic_front','guard_cnic_back'])
    .in('ai_processing_status', ['review_required','failed']) : null;
  if (pending) pending = admin
    ? pending.or('and(source_channel.eq.whatsapp,routing_metadata->>group_purpose.eq.cnic_enrollment),source_channel.eq.portal')
    : pending.eq('uploaded_by', user.id).eq('source_channel','portal');
  const [lookup, scans] = await Promise.all([
    number ? db.from('guards').select('id,k_no,name,status,enrollment_review_status')
      .eq('company_id', 'akss').eq('k_no', number).maybeSingle() : null,
    pending ? pending.order('created_at',{ascending:false}).order('id').range(start,start+19) : null,
  ]);
  const holder = lookup?.data;
  return <div className="mb-5 grid gap-4 lg:grid-cols-2">
    <section className="rounded-xl border bg-card p-4 text-sm">
      <h2 className="font-semibold">Check a register number</h2>
      <form method="get" action="/people/enrollment" className="my-2 flex gap-2">
        <Input name="k_no" aria-label="Register K-No" required maxLength={8} placeholder="Enter K-No" defaultValue={query} />
        <Button type="submit" variant="outline">Check K-No</Button>
      </form>
      <div role="status">{!query ? 'Check the register before enrolling. An existing K-No cannot be reassigned.' :
        !number ? 'Enter a K-No from 1 to 999999.' :
        lookup?.error ? 'Could not check the register. Try again.' :
        !holder ? 'No visible holder found. Confirm the number against the paper register.' :
        <><Link className="font-medium underline" href={'/guards/' + holder.id}>K-{holder.k_no} · {holder.name}</Link>
          <p className="mt-1 capitalize">{holder.status} · {String(holder.enrollment_review_status || 'No review stage').replaceAll('_', ' ')}</p>
          <p className="mt-1 text-muted-foreground">This number is occupied. Verify this identity. For a different person, use an unused number from the register.</p></>}</div>
    </section>
    {canScan && <section className="rounded-xl border bg-card p-4 text-sm">
      <h2 className="font-semibold">{admin ? 'WhatsApp and portal CNIC scans' : 'My CNIC uploads'}</h2>
      {scans?.error ? <p role="alert">Could not load scans. Reload this page or check your Documents access.</p> : <>
        <p className="my-2">{scans?.count ?? 0} unlinked scans need review. Fronts and backs are counted separately.</p>
        <ul className="max-h-64 overflow-auto">{scans?.data?.map((scan: any) => {
          const fields = scan.ocr_extracted_json;
          const hint = scan.ocr_status === 'failed' || scan.ai_processing_status === 'failed' ? 'Check failure or rescan'
            : scan.ocr_status !== 'completed' ? 'Check processing'
            : scan.document_type_key === 'guard_cnic_back' ? 'Review address and match front'
            : isEnrollmentCnic(fields?.cnic ?? fields?.cnic_number) ? 'Check for an existing guard' : 'Verify unreadable CNIC or rescan';
          return <li key={scan.id}><Link className="block border-t py-2 underline" href={'/documents/' + scan.id}>
            {scan.source_channel === 'whatsapp' ? 'WhatsApp' : 'Portal'} · {scan.document_type_key === 'guard_cnic_front' ? 'Front' : 'Back'} · {new Date(scan.created_at).toLocaleString('en-GB', {timeZone:'Asia/Karachi'})} · {hint}
          </Link></li>;
        })}</ul>
        <div className="flex gap-4 pt-2">
          {index > 1 && <Link href={{pathname:'/people/enrollment',query:{scans:index-1,k_no:query}}}>Previous scans</Link>}
          {(scans?.count ?? 0) > start+20 && <Link href={{pathname:'/people/enrollment',query:{scans:index+1,k_no:query}}}>Next scans</Link>}
        </div>
      </>}
    </section>}
  </div>;
}
