import { deleteUnlinkedGuard } from '../register-action';
import Link from 'next/link';
import { loadGuardProfileNeighbors } from '../guard-profile-neighbors';
import { guardListQuery } from '@/lib/guards/profile-navigation';
import { getAkssBusinessDate } from '@/lib/date/business-date';
import { GuardAttendancePhotos } from '@/components/guards/guard-attendance-photos';
import { notFound } from 'next/navigation';
import {
  AlertTriangle,
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Calendar,
  CreditCard,
  FileText,
  Landmark,
  MapPin,
  PackageCheck,
  Phone,
  Shield,
  User,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/server';
import { PageHeader } from '@/components/layout/page-header';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { formatDate, formatKNo, formatPKR } from '@/lib/utils';
import { updateGuardRecord } from '../actions';
import { uploadDocument } from '../../documents/actions';
import { updateGuardGender } from '../profile-actions';
import { GuardProfilePhoto } from '@/components/guards/guard-profile-photo';
import { GuardLifecycleControls } from '@/components/guards/guard-lifecycle-controls';
import { CardDifferences } from '@/components/guards/card-differences';
import { openCardDifferences } from '@/lib/documents/ai-review';
import { reopenRejectedEnrollment } from '@/app/(dashboard)/people/actions';

function ageFromDob(value: string | null | undefined) {
  if (!value) return null;
  const dob = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(dob.getTime())) return null;
  const now = new Date();
  let age = now.getUTCFullYear() - dob.getUTCFullYear();
  const monthDiff = now.getUTCMonth() - dob.getUTCMonth();
  if (monthDiff < 0 || (monthDiff === 0 && now.getUTCDate() < dob.getUTCDate())) age -= 1;
  return age;
}

function deploymentSite(row: any) {
  return row?.assignment?.site ?? row?.legacy_service?.site ?? null;
}

function deploymentService(row: any) {
  return row?.assignment?.product?.name
    ?? row?.assignment?.service_type
    ?? row?.legacy_service?.service_type
    ?? 'Security Guard';
}

function deploymentClient(row: any) {
  return deploymentSite(row)?.client ?? null;
}

function statusVariant(status: string) {
  if (status === 'active') return 'success';
  if (status === 'discharged') return 'secondary';
  if (status === 'on_leave') return 'warning';
  return 'outline';
}

export default async function GuardProfilePage({ params, searchParams }: { params: { id: string }; searchParams?: { tab?: string; saved?: string; notice?: string; error?: string; list?: string } }) {
  const supabase = createClient();
  const { data: guard, error } = await (supabase as any)
    .from('guards')
    .select('*')
    .eq('id', params.id)
    .maybeSingle();
  if (error || !guard) notFound();

  // ChatGPT CNIC check: values on the card that differ from this profile, for staff to settle.
  const [{ data: { user: viewer } }, cardDifferences] = await Promise.all([
    supabase.auth.getUser(),
    openCardDifferences(supabase, [guard.id]).then((map) => map.get(String(guard.id)) ?? []).catch(() => []),
  ]);
  const { data: viewerProfile } = viewer ? await (supabase as any).from('profiles').select('role,company_id,is_active').eq('id', viewer.id).maybeSingle() : { data: null };
  const canResolveCard = ['super_admin', 'administrator', 'admin', 'operations_manager', 'enroller'].includes(String(viewerProfile?.role ?? ''));

  // One person can hold several K-Nos (re-enrolment / duplicate register entries). Sub-profiles point at the
  // main profile through master_guard_id; show the whole set on either page.
  const masterId: string = guard.master_guard_id ?? guard.id;
  const { data: linkedProfiles } = await (supabase as any)
    .from('guards')
    .select('id,k_no,name,status,master_guard_id,date_of_enrollment,date_of_discharge')
    .or(`id.eq.${masterId},master_guard_id.eq.${masterId}`)
    .order('k_no', { ascending: true });
  const otherKNos = ((linkedProfiles ?? []) as any[]).filter((row) => row.id !== guard.id);
  const masterProfile = guard.master_guard_id ? otherKNos.find((row) => row.id === guard.master_guard_id) : null;
  const personIds: string[] = Array.from(new Set([String(guard.id), ...((linkedProfiles ?? []) as any[]).map((row) => String(row.id))]));

  const detailResults = await Promise.allSettled([
    (supabase as any)
      .from('documents')
      .select('id,type,module_key,category_key,document_type_key,title,original_filename,file_path,mime_type,uploaded_at,notes,ocr_status')
      // Documents filed under any K-No of this person (main profile and linked earlier K-Nos).
      .or(`entity_id.in.(${personIds.join(',')}),linked_record_id.in.(${personIds.join(',')})`)
      .or('entity_type.eq.guard,linked_record_type.eq.guard')
      .is('deleted_at', null)
      .or('status.is.null,status.neq.archived')
      .order('uploaded_at', { ascending: false })
      .limit(100),
    (supabase as any)
      .from('deployments')
      .select('id,start_date,end_date,shift_type,double_shift,assignment_type,reason,status,assignment:site_service_assignments(id,service_type,shift_type,product:products_services(name),site:sites(id,name,display_name,client:clients(id,name,display_name))),legacy_service:contract_services(id,service_type,site:sites(id,name,display_name,client:clients(id,name,display_name)))')
      .eq('guard_id', params.id)
      .order('start_date', { ascending: false })
      .limit(100),
    // Live attendance for this guard only. The v_attendance_register_monthly
    // view expands every deployment-month before filtering by guard; on
    // 2026-10-26 one profile view used ~2 GB in Postgres and got the database
    // OOM-killed. Monthly totals are summed from these rows instead.
    (supabase as any)
      .from('attendance_records')
      .select('date,status')
      .eq('guard_id', params.id)
      .is('superseded_at', null)
      .order('date', { ascending: false })
      .limit(3000),
    (supabase as any)
      .from('payroll_records')
      .select('period_year,period_month,working_days,paid_salary,ot_hours,ot_amount,total_deductions,net_salary,status,zone:zones(name)')
      .eq('guard_id', params.id)
      .neq('status', 'void')
      .order('period_year', { ascending: false })
      .order('period_month', { ascending: false })
      .limit(12),
    (supabase as any).from('uniform_issuance').select('id,issue_date,item_type,shirt_size,trouser_size,cap_size,belt_size,shoes_size,amount,notes,site:sites(name)').eq('guard_id', params.id).order('issue_date', { ascending: false }).limit(25),
    (supabase as any).from('advances').select('id,date,amount,category,reason,balance,status').eq('guard_id', params.id).order('date', { ascending: false }).limit(25),
    (supabase as any).from('verifications').select('id,cnic,cro_status,status,verified_on,cell_number,notes').eq('guard_id', params.id).order('verified_on', { ascending: false }).limit(25),
    (supabase as any).from('guard_discharge_records').select('id,discharge_date,reason,final_salary_status,outstanding_advance,uniform_assets_returned,weapon_returned,final_remarks,final_site:sites(name)').eq('guard_id', params.id).order('discharge_date', { ascending: false }).limit(10),
    (supabase as any).from('compliance_results').select('id,severity,status,title,details,detected_at').eq('entity_type', 'guard').eq('entity_id', params.id).order('detected_at', { ascending: false }).limit(20),
    (supabase as any).from('guard_identity_field_updates').select('id,field_name,old_value,new_value,source_file,source_row,match_method,match_confidence,batch_id,applied_at').eq('guard_id', params.id).order('applied_at', { ascending: false }).limit(100),
    (supabase as any).from('guard_kno_history').select('id,kno,source_file,source_row,enroll_date,discharge_date,status,is_primary,confidence,notes,created_at').eq('guard_id', params.id).order('is_primary', { ascending: false }).order('kno', { ascending: true }).limit(25),
    (supabase as any).from('attendance_capture_events').select('id,attendance_date,shift,status,validation_status,location_status,group_name,sender_name,site:sites(id,name,display_name)').eq('guard_id', params.id).order('created_at', { ascending: false }).limit(30),
    (supabase as any).from('guard_status_history').select('id,previous_status,new_status,reason,source,changed_at,changed_by,raw_payload').eq('guard_id', params.id).order('changed_at', { ascending: false }).limit(50),
    // Historical register months (imported sheets) for the same monthly totals.
    (supabase as any).from('historical_deployment_records').select('attendance_year,attendance_month,present_count,absent_count,not_present_count,duty_elsewhere_count,returned_from_leave_count').eq('guard_id', params.id).eq('status', 'active').limit(500),
  ]);

  const rows = (idx: number) => detailResults[idx].status === 'fulfilled'
    ? (detailResults[idx] as PromiseFulfilledResult<any>).value?.data ?? []
    : [];

  const documents = rows(0);
  const cnicScans = documents.filter((doc: any) => ['guard_cnic_front', 'guard_cnic_back'].includes(doc.document_type_key));
  const deployments = rows(1);
  const attendanceRows = rows(2);
  const payroll = rows(3);
  const uniforms = rows(4);
  const advances = rows(5);
  const verifications = rows(6);
  const dischargeHistory = rows(7);
  const compliance = rows(8);
  const fieldUpdates = rows(9);
  const knoHistory = rows(10);
  const captureEvents = rows(11);
  const lifecycleHistory = rows(12);

  const activePrimaryDeployments = deployments.filter((row: any) => row.status === 'active' && (row.assignment_type ?? 'standard') !== 'relief');
  const currentDeployment = activePrimaryDeployments[0] ?? null;
  const currentSite = deploymentSite(currentDeployment);
  const currentClient = deploymentClient(currentDeployment);
  const latestPhotoDocument = documents.find((doc: any) => (doc.document_type_key ?? doc.type) === 'guard_photo' && String(doc.mime_type ?? '').startsWith('image/'));
  const photoUrl = latestPhotoDocument
    ? `/api/documents/${latestPhotoDocument.id}/download?inline=1`
    : guard.photograph_url ?? guard.photo_url ?? null;

  const documentTypes = new Set(documents.map((doc: any) => doc.document_type_key ?? doc.type).filter(Boolean));
  const requiredDocuments = [
    ['guard_cnic_front', 'CNIC front'],
    ['guard_cnic_back', 'CNIC back'],
    ['guard_training_certificate', 'Training certificate'],
    ['guard_cro_document', 'CRO document'],
    ['guard_authority_letter', 'Authority letter'],
    ['guard_reference_form', 'Employee reference'],
    ['guard_photo', 'Guard photo'],
    ['guard_other', 'Other supporting'],
  ];

  const missingProfileFields = [
    ['gender', 'Gender'],
    ['father_name', 'Father name'],
    ['cell_number', 'Cell'],
    ['permanent_address', 'Permanent address'],
    ['date_of_birth', 'Date of birth'],
    ['category', 'Category'],
    ['bank_account_no', 'Bank account'],
    ['police_verification_status', 'Police verification'],
    ['medical_status', 'Medical status'],
  ].filter(([field]) => !guard[field]);

  const attendanceByMonth = new Map<string, { present: number; absent: number; rl: number; notPresent: number; dutyElsewhere: number }>();
  const monthTotals = (key: string) => attendanceByMonth.get(key) ?? { present: 0, absent: 0, rl: 0, notPresent: 0, dutyElsewhere: 0 };
  for (const row of attendanceRows) {
    const key = String(row.date ?? '').slice(0, 7);
    if (!/^\d{4}-\d{2}$/.test(key)) continue;
    const value = monthTotals(key);
    if (row.status === 'present') value.present += 1;
    else if (row.status === 'absent') value.absent += 1;
    else if (row.status === 'not_present') value.notPresent += 1;
    else if (row.status === 'duty_elsewhere' || row.status === 'duty_other_location') value.dutyElsewhere += 1;
    attendanceByMonth.set(key, value);
  }
  for (const row of rows(13)) {
    const key = `${row.attendance_year}-${String(row.attendance_month).padStart(2, '0')}`;
    const value = monthTotals(key);
    value.present += Number(row.present_count ?? 0);
    value.absent += Number(row.absent_count ?? 0);
    value.rl += Number(row.returned_from_leave_count ?? 0);
    value.notPresent += Number(row.not_present_count ?? 0);
    value.dutyElsewhere += Number(row.duty_elsewhere_count ?? 0);
    attendanceByMonth.set(key, value);
  }

  const age = ageFromDob(guard.date_of_birth);
  const tabs = [
    ['overview', 'Overview'],
    ['attendance', 'Attendance'],
    ['payroll', 'Payroll'],
    ['deployments', 'Deployment History'],
    ['documents', 'Documents'],
    ['assets', 'Uniforms / Assets'],
    ['advances', 'Loans & Advances'],
    ['verification', 'Verification'],
    ['compliance', 'Compliance'],
    ['history', 'Lifecycle / History'],
    ['settings', 'Edit Profile'],
  ];
  const requestedTab = String(searchParams?.tab ?? 'overview');
  const defaultTab = tabs.some(([value]) => value === requestedTab) ? requestedTab : 'overview';
  const list = typeof searchParams?.list === 'string' ? searchParams.list : undefined;
  const navigation = list !== undefined && viewer ? await loadGuardProfileNeighbors(guard.id, list, defaultTab).catch(() => null) : null;
  const backHref = list === undefined ? '/guards' : '/guards?' + guardListQuery(list);

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <Link href={backHref} className="flex items-center gap-1 text-sm text-muted-foreground hover:text-navy-600">
          <ArrowLeft className="h-3 w-3" /> Back to Guards
        </Link>
        {navigation ? <div className="flex items-center gap-2">
          <span className="text-xs capitalize text-muted-foreground">{navigation.label} view</span>
          {navigation.previous ? <Button variant="outline" size="sm" asChild><Link href={navigation.previous}><ChevronLeft className="h-4 w-4" />Previous</Link></Button> : <Button variant="outline" size="sm" disabled><ChevronLeft className="h-4 w-4" />Previous</Button>}
          {navigation.next ? <Button variant="outline" size="sm" asChild><Link href={navigation.next}>Next<ChevronRight className="h-4 w-4" /></Link></Button> : <Button variant="outline" size="sm" disabled>Next<ChevronRight className="h-4 w-4" /></Button>}
        </div> : list !== undefined ? <span className="text-xs text-muted-foreground">List changed or unavailable. Return to the filtered list to continue.</span> : null}
      </div>

      <PageHeader
        title={guard.name ?? 'Unknown Guard'}
        description={`${formatKNo(guard.k_no)} · ${guard.category ?? 'Guard'}${currentSite ? ` · ${currentSite.display_name ?? currentSite.name}` : ' · Not currently deployed'}`}
        actions={<Badge variant={statusVariant(guard.status) as any} className="px-3 py-1 text-sm capitalize">{String(guard.status).replaceAll('_', ' ')}</Badge>}
      />

      {masterProfile ? (
        <div className="mb-4 rounded-md border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950">
          <b>{formatKNo(guard.k_no)} is a linked K-No.</b> The same person&apos;s main profile is{' '}
          <Link href={`/guards/${masterProfile.id}`} className="font-semibold underline">{formatKNo(masterProfile.k_no)} · {masterProfile.name}</Link>.
        </div>
      ) : null}
      {otherKNos.length ? (
        <div className="mb-4 flex flex-wrap items-center gap-2 text-sm">
          <span className="text-muted-foreground">{masterProfile ? 'All K-Nos of this person:' : 'Also enrolled as:'}</span>
          {otherKNos.map((row) => (
            <Link key={row.id} href={`/guards/${row.id}`} title={`${row.name}${row.date_of_enrollment ? ` · enrolled ${formatDate(row.date_of_enrollment)}` : ''}${row.date_of_discharge ? ` · discharged ${formatDate(row.date_of_discharge)}` : ''}`}>
              <Badge variant="outline" className="hover:bg-muted">{formatKNo(row.k_no)}{row.id === masterId ? ' (main)' : ''}</Badge>
            </Link>
          ))}
        </div>
      ) : null}

      {process.env.AKSS_GUARD_MISTAKE_REMOVAL_ENABLED === 'true' && viewerProfile?.role === 'super_admin' && viewerProfile.is_active && viewerProfile.company_id === 'akss' &&
        guard.company_id === 'akss' && !guard.master_guard_id && !guard.merged_into_guard_id && (
        <details className="mb-4 rounded-lg border border-rose-200 bg-card p-3">
          <summary className="cursor-pointer text-sm font-semibold text-rose-800">Permanently delete mistaken profile</summary>
          <p className="my-2 text-sm">Only unused entries can be deleted. Linked documents, attendance, deployments, payments or employment history block deletion. This cannot be undone.</p>
          <form action={deleteUnlinkedGuard} className="grid gap-3 text-sm sm:grid-cols-2">
            <input type="hidden" name="guard_id" value={guard.id} />
            <input type="hidden" name="revision" value={guard.updated_at} />
            <label>Type DELETE K-{guard.k_no ?? 'UNASSIGNED'} to confirm<input autoComplete="off" className="block w-full rounded border p-2" name="confirm" required /></label>
            <label>Reason for deletion<input className="block w-full rounded border p-2" name="reason" required minLength={10} maxLength={300} /></label>
            <button className="rounded bg-rose-700 px-3 py-2 text-white" type="submit">Delete permanently</button>
          </form>
        </details>
      )}
      {searchParams?.notice ? <div className="mb-4 rounded-md border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">{searchParams.notice}</div> : null}
      {searchParams?.error ? <div className="mb-4 rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">{searchParams.error}</div> : null}
      {guard.enrollment_review_status === 'rejected' ? (
        <div className="mb-4 rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-950">
          <div className="font-semibold">Enrollment rejected{guard.status_updated_at ? ` on ${formatDate(guard.status_updated_at)}` : ''}. This Guard cannot be deployed.</div>
          {['super_admin', 'administrator', 'admin'].includes(String(viewerProfile?.role ?? '')) ? (
            <form action={reopenRejectedEnrollment} className="mt-2 flex flex-wrap items-center gap-2">
              <input type="hidden" name="guard_id" value={guard.id} />
              <input name="reason" required minLength={5} placeholder="Reason (e.g. joined duty again on 10 Nov)" className="h-8 w-80 max-w-full rounded-md border bg-background px-2 text-xs" />
              <Button type="submit" size="sm">Reopen enrollment &amp; allow deployment</Button>
              <span className="text-xs opacity-80">The Guard becomes active and deployable; the enrollment returns to the queue for approval.</span>
            </form>
          ) : <div className="mt-1 text-xs">An Admin can reopen it from this page.</div>}
        </div>
      ) : null}
      {searchParams?.saved === 'profile' ? <div className="mb-4 rounded-md border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900"><b>Profile saved.</b> Enrollment review, deployment candidates and Operations views have been refreshed with these changes.</div> : null}

      <Tabs defaultValue={defaultTab} className="w-full">
        <TabsList className="mb-4 h-auto w-full flex-wrap justify-start p-1">
          {tabs.map(([value, label]) => <TabsTrigger key={value} value={value}>{label}</TabsTrigger>)}
        </TabsList>

        <TabsContent value="overview" className="space-y-6">
          <CardDifferences differences={cardDifferences} returnTo={`/guards/${guard.id}`} canResolve={canResolveCard} />
          <div className="grid gap-6 xl:grid-cols-[340px_minmax(0,1fr)]">
            <div className="space-y-6">
              <GuardProfilePhoto guardId={guard.id} guardName={guard.name ?? 'Guard'} photoUrl={photoUrl} />

              <Card>
                <CardHeader className="pb-3"><CardTitle className="text-base">Current Assignment</CardTitle></CardHeader>
                <CardContent className="space-y-3 text-sm">
                  {currentDeployment ? (
                    <>
                      <div className="flex justify-between gap-4"><span className="text-muted-foreground">Client</span><span className="text-right font-medium">{currentClient?.display_name ?? currentClient?.name ?? '-'}</span></div>
                      <div className="flex justify-between gap-4"><span className="text-muted-foreground">Site</span><span className="text-right font-medium">{currentSite?.display_name ?? currentSite?.name ?? '-'}</span></div>
                      <div className="flex justify-between gap-4"><span className="text-muted-foreground">Service</span><span className="text-right font-medium">{deploymentService(currentDeployment)}</span></div>
                      <div className="flex justify-between gap-4"><span className="text-muted-foreground">Shift</span><span className="text-right font-medium capitalize">{currentDeployment.shift_type ?? '-'}</span></div>
                      <div className="flex justify-between gap-4"><span className="text-muted-foreground">Since</span><span className="text-right font-medium">{formatDate(currentDeployment.start_date)}</span></div>
                      <Button size="sm" variant="outline" asChild className="w-full"><Link href={`/deployments/${currentDeployment.id}`}>Open Deployment</Link></Button>
                    </>
                  ) : (
                    <div className="rounded-md border bg-muted/30 p-3 text-sm text-muted-foreground">No active standard deployment. Site assignment is controlled by Deployments, not by a manual profile field.</div>
                  )}
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="pb-3"><CardTitle className="text-base">Profile Readiness</CardTitle></CardHeader>
                <CardContent className="space-y-2 text-xs">
                  <div className="flex justify-between"><span className="text-muted-foreground">Missing key profile fields</span><Badge variant={missingProfileFields.length ? 'warning' : 'success'}>{missingProfileFields.length}</Badge></div>
                  <div className="flex justify-between"><span className="text-muted-foreground">Missing required documents</span><Badge variant={requiredDocuments.some(([key]) => !documentTypes.has(key)) ? 'warning' : 'success'}>{requiredDocuments.filter(([key]) => !documentTypes.has(key)).length}</Badge></div>
                  {missingProfileFields.length ? <p className="text-muted-foreground">{missingProfileFields.map(([, label]) => label).join(', ')}</p> : null}
                </CardContent>
              </Card>
            </div>

            <div className="space-y-6">
              <Card>
                <CardHeader className="pb-3"><CardTitle className="flex items-center gap-2 text-base"><User className="h-4 w-4" /> Personal Information</CardTitle></CardHeader>
                <CardContent className="grid gap-x-8 gap-y-4 text-sm md:grid-cols-2 xl:grid-cols-3">
                  {[
                    ['Full Name', guard.name],
                    ["Father's Name", guard.father_name],
                    ['Gender', guard.gender ? String(guard.gender).replaceAll('_', ' ') : null],
                    ['CNIC', guard.cnic],
                    ['Date of Birth', formatDate(guard.date_of_birth)],
                    ['Age', age],
                    ['Blood Group', guard.blood_group],
                    ['Marital Status', guard.marital_status],
                    ['Religion', guard.religion],
                    ['Education', guard.education],
                    ['Cell Number', guard.cell_number],
                    ['Alternate Cell', guard.alternate_cell],
                    ['City', guard.city],
                    ['District', guard.district],
                    ['Province', guard.province],
                    ['Permanent Address', guard.permanent_address],
                    ['Present Address', guard.present_address],
                    ['Emergency Contact', guard.emergency_contact_name ? `${guard.emergency_contact_name} (${guard.emergency_contact_relation ?? '-'}) · ${guard.emergency_contact_number ?? '-'}` : null],
                  ].map(([label, value]) => (
                    <div key={String(label)} className="border-b pb-2">
                      <div className="text-xs uppercase text-muted-foreground">{label}</div>
                      <div className="mt-1 font-medium capitalize">{value ?? '-'}</div>
                    </div>
                  ))}
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="pb-3"><CardTitle className="flex items-center gap-2 text-base"><Shield className="h-4 w-4" /> Employment & Verification</CardTitle></CardHeader>
                <CardContent className="grid gap-3 text-sm sm:grid-cols-2 xl:grid-cols-3">
                  {[
                    ['K-Number', formatKNo(guard.k_no)],
                    ['Personnel Type', String(guard.personnel_type ?? 'security_guard').replaceAll('_', ' ')],
                    ['Rank', guard.rank],
                    ['Enrollment', formatDate(guard.date_of_enrollment)],
                    ['Joining', formatDate(guard.joining_date)],
                    ['Police Verification', guard.police_verification_status ?? 'Pending'],
                    ['Medical', guard.medical_status ?? 'Pending'],
                    ['CRO', guard.cro_verification_status ?? 'Pending'],
                    ['Fingerprinting', guard.fingerprinting_status],
                    ['APSAA Training', guard.apsaa_training_status],
                    ['Biometric', guard.biometric_status],
                    ['Bank', guard.bank_name],
                    ['Account No', guard.bank_account_no],
                    ['Reference By', guard.reference_by],
                    ['ID Card Issued', guard.guard_id_card_issued ? 'Yes' : 'No'],
                  ].map(([label, value]) => (
                    <div key={String(label)} className="flex justify-between gap-3 rounded-md border px-3 py-2">
                      <span className="text-muted-foreground">{label}</span><span className="text-right font-medium capitalize">{value ?? '-'}</span>
                    </div>
                  ))}
                </CardContent>
              </Card>

              <GuardLifecycleControls
                guardId={guard.id}
                status={guard.status}
                statusReason={guard.status_reason}
                statusUpdatedAt={guard.status_updated_at}
                activePrimaryDeployments={activePrimaryDeployments.length}
              />
            </div>
          </div>
        </TabsContent>

        <TabsContent value="attendance" className="space-y-6">
          <GuardAttendancePhotos guardId={guard.id} currentMonth={getAkssBusinessDate().slice(0, 7)} />
          <Card>
            <CardHeader><CardTitle className="flex items-center gap-2 text-base"><Calendar className="h-4 w-4" /> Effective Attendance by Month</CardTitle><CardDescription>Calculated from the same unified register used by Attendance, including audited corrections and lifecycle markers.</CardDescription></CardHeader>
            <CardContent>
              {!attendanceByMonth.size ? <p className="py-4 text-center text-sm text-muted-foreground">No attendance register rows found.</p> : (
                <div className="overflow-x-auto"><table className="w-full text-sm"><thead className="text-xs uppercase text-muted-foreground"><tr><th className="py-2 text-left">Month</th><th className="py-2 text-right">P</th><th className="py-2 text-right">A</th><th className="py-2 text-right">RL</th><th className="py-2 text-right">Not Present</th><th className="py-2 text-right">Duty Elsewhere</th><th className="py-2 text-right">P+A</th></tr></thead><tbody>
                  {Array.from(attendanceByMonth.entries()).sort(([a], [b]) => b.localeCompare(a)).slice(0, 6).map(([month, c]) => <tr key={month} className="border-t"><td className="py-2.5 font-medium">{month}</td><td className="py-2.5 text-right font-semibold text-emerald-700">{c.present}</td><td className="py-2.5 text-right font-semibold text-rose-700">{c.absent}</td><td className="py-2.5 text-right font-semibold text-stone-700">{c.rl}</td><td className="py-2.5 text-right">{c.notPresent}</td><td className="py-2.5 text-right">{c.dutyElsewhere}</td><td className="py-2.5 text-right font-semibold">{c.present + c.absent}</td></tr>)}
                </tbody></table></div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle className="text-base">Attendance Capture Evidence</CardTitle></CardHeader>
            <CardContent className="space-y-2">
              {captureEvents.length ? captureEvents.map((capture: any) => <div key={capture.id} className="flex items-center justify-between rounded-md border px-3 py-2 text-sm"><div><div className="font-medium">{formatDate(capture.attendance_date)} · {capture.site?.display_name ?? capture.site?.name ?? 'Unknown site'}</div><div className="text-xs text-muted-foreground">{capture.shift ?? '-'} · {capture.status ?? '-'} · {capture.sender_name ?? 'Unknown sender'}</div></div><Badge variant={capture.validation_status === 'approved' ? 'success' : capture.location_status === 'outside_geofence' ? 'destructive' : 'warning'}>{capture.validation_status}</Badge></div>) : <p className="text-sm text-muted-foreground">No capture evidence linked to this guard.</p>}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="payroll" className="space-y-6">
          <Card><CardHeader><CardTitle className="flex items-center gap-2 text-base"><CreditCard className="h-4 w-4" /> Salary History</CardTitle></CardHeader><CardContent>
            {!payroll.length ? <p className="py-4 text-center text-sm text-muted-foreground">No payroll records found.</p> : <div className="overflow-x-auto"><table className="w-full text-sm"><thead className="text-xs uppercase text-muted-foreground"><tr><th className="py-2 text-left">Period</th><th className="py-2 text-right">Days</th><th className="py-2 text-right">Salary</th><th className="py-2 text-right">OT</th><th className="py-2 text-right">Deductions</th><th className="py-2 text-right">Net</th></tr></thead><tbody>{payroll.map((p: any) => <tr key={`${p.period_year}-${p.period_month}`} className="border-t"><td className="py-2.5 font-medium">{p.period_year}-{String(p.period_month).padStart(2, '0')}</td><td className="py-2.5 text-right">{p.working_days ?? '-'}</td><td className="py-2.5 text-right">{formatPKR(p.paid_salary)}</td><td className="py-2.5 text-right text-emerald-700">{p.ot_amount == null && Number(p.ot_hours ?? 0) > 0 ? `Rate review (${p.ot_hours}h)` : formatPKR(p.ot_amount)}</td><td className="py-2.5 text-right text-rose-700">{formatPKR(p.total_deductions)}</td><td className="py-2.5 text-right font-semibold">{formatPKR(p.net_salary)}</td></tr>)}</tbody></table></div>}
          </CardContent></Card>
        </TabsContent>

        <TabsContent value="deployments" className="space-y-6">
          <Card><CardHeader><CardTitle className="flex items-center gap-2 text-base"><MapPin className="h-4 w-4" /> Deployment History</CardTitle><CardDescription>Canonical service assignments are preferred; legacy mappings remain visible for historical records.</CardDescription></CardHeader><CardContent>
            {!deployments.length ? <p className="text-sm text-muted-foreground">No deployment history recorded.</p> : <div className="divide-y">{deployments.map((row: any) => { const site = deploymentSite(row); const client = deploymentClient(row); return <div key={row.id} className="flex flex-col gap-1 py-3 text-sm sm:flex-row sm:items-center sm:justify-between"><div><div className="font-medium">{site?.display_name ?? site?.name ?? 'Unmapped site'} · {deploymentService(row)}</div><div className="text-xs text-muted-foreground">{client?.display_name ?? client?.name ?? 'No client'} · {formatDate(row.start_date)} to {row.end_date ? formatDate(row.end_date) : 'current'} · {row.shift_type ?? '-'} · {String(row.assignment_type ?? 'standard').replaceAll('_', ' ')}</div></div><div className="flex items-center gap-2"><Badge variant={row.status === 'active' ? 'success' : 'outline'}>{row.status}</Badge><Button size="sm" variant="ghost" asChild><Link href={`/deployments/${row.id}`}>Open</Link></Button></div></div>; })}</div>}
          </CardContent></Card>
        </TabsContent>

        <TabsContent value="documents" className="space-y-6">
          <Card><CardHeader><CardTitle className="flex items-center gap-2 text-base"><FileText className="h-4 w-4" /> Documents</CardTitle></CardHeader><CardContent className="space-y-4">
            {cnicScans.length ? <div className="flex flex-wrap items-center gap-2 rounded-md border p-2 text-xs">
              <span className="font-semibold">CNIC scan status</span>
              {(['guard_cnic_front', 'guard_cnic_back'] as const).map((type) => {
                const scan = cnicScans.find((doc: any) => doc.document_type_key === type);
                const side = type === 'guard_cnic_front' ? 'Front' : 'Back';
                const label = scan?.ocr_status === 'completed' ? 'Processed' : scan?.ocr_status === 'failed' ? 'Needs review' : scan?.ocr_status === 'processing' ? 'Processing' : scan ? 'Pending' : 'Missing';
                return scan ? <Link key={type} href={`/documents/${scan.id}`} className="underline underline-offset-2">{side} · {label}</Link> : <span key={type}>{side} · {label}</span>;
              })}
              <a href={`/guards/${guard.id}?tab=documents`} className="underline underline-offset-2">Refresh scan status</a>
            </div> : null}
            <form action={uploadDocument} className="grid gap-3 md:grid-cols-[1fr_1fr_1.5fr_auto]" encType="multipart/form-data"><input type="hidden" name="module_key" value="guards" /><input type="hidden" name="linked_record_type" value="guard" /><input type="hidden" name="linked_record_id" value={guard.id} /><select name="document_type_key" className="h-10 rounded-md border bg-background px-3 text-sm">{requiredDocuments.map(([type, label]) => <option key={type} value={type}>{label}</option>)}</select><select name="category_key" className="h-10 rounded-md border bg-background px-3 text-sm">{['identity','training','verification','references','miscellaneous'].map((type) => <option key={type} value={type}>{type.replaceAll('_', ' ')}</option>)}</select><Input name="file" type="file" required /><Button type="submit">Upload</Button></form>
            {!documents.length ? <p className="text-sm text-muted-foreground">No guard documents uploaded.</p> : <div className="divide-y">{documents.map((doc: any) => <div key={doc.id} className="flex items-start gap-3 py-2 text-sm">{String(doc.mime_type ?? '').startsWith('image/') ? <a href={`/api/documents/${doc.id}/download?inline=1`} target="_blank" rel="noreferrer" className="shrink-0" title="Open full size">{/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={`/api/documents/${doc.id}/download?inline=1`} alt={doc.document_type_key ?? 'Document'} loading="lazy" className="h-20 w-32 rounded border bg-slate-50 object-contain" /></a> : null}<div className="min-w-0"><a href={`/api/documents/${doc.id}/download?inline=1`} target="_blank" rel="noreferrer" className="block truncate font-medium hover:underline">{doc.original_filename ?? doc.file_path}</a><div className="text-xs text-muted-foreground">{String(doc.document_type_key ?? doc.type ?? '').replaceAll('_', ' ')} · {formatDate(doc.uploaded_at)}</div><div className="mt-0.5 flex gap-3 text-xs"><Link href={`/documents/${doc.id}`} className="text-sky-700 hover:underline">Review</Link><a href={`/api/documents/${doc.id}/download`} className="text-sky-700 hover:underline">Download</a></div></div></div>)}</div>}
            <div className="grid gap-2 md:grid-cols-2">{requiredDocuments.map(([key, label]) => <div key={key} className="flex items-center justify-between rounded-md border px-3 py-2 text-xs"><span>{label}</span><Badge variant={documentTypes.has(key) ? 'success' : 'warning'}>{documentTypes.has(key) ? 'uploaded' : 'missing'}</Badge></div>)}</div>
          </CardContent></Card>
        </TabsContent>

        <TabsContent value="assets" className="space-y-6"><Card><CardHeader><CardTitle className="flex items-center gap-2 text-base"><PackageCheck className="h-4 w-4" /> Uniforms / Assets</CardTitle></CardHeader><CardContent>{!uniforms.length ? <p className="text-sm text-muted-foreground">No uniform/assets issued.</p> : <div className="divide-y">{uniforms.map((row: any) => <div key={row.id} className="py-3 text-sm"><div className="font-medium">{formatDate(row.issue_date)} · {row.site?.name ?? 'No site'} · {row.item_type ?? 'uniform'}</div><div className="text-xs text-muted-foreground">Shirt {row.shirt_size ?? '-'} · Trouser {row.trouser_size ?? '-'} · Shoes {row.shoes_size ?? '-'} · {formatPKR(row.amount)}</div></div>)}</div>}</CardContent></Card></TabsContent>

        <TabsContent value="advances" className="space-y-6"><Card><CardHeader><CardTitle className="flex items-center gap-2 text-base"><Landmark className="h-4 w-4" /> Loans & Advances</CardTitle></CardHeader><CardContent>{!advances.length ? <p className="text-sm text-muted-foreground">No advances or loans recorded.</p> : <div className="divide-y">{advances.map((row: any) => <div key={row.id} className="py-3 text-sm"><div className="flex justify-between gap-3"><span className="font-medium">{formatDate(row.date)} · {row.category ?? 'advance'}</span><span>{formatPKR(row.amount)}</span></div><div className="text-xs text-muted-foreground">{row.reason ?? 'No reason'} · recorded balance {formatPKR(row.balance)} · {row.status ?? 'open'} (Finance verification required)</div></div>)}</div>}</CardContent></Card></TabsContent>

        <TabsContent value="verification" className="space-y-6"><Card><CardHeader><CardTitle className="flex items-center gap-2 text-base"><Shield className="h-4 w-4" /> Verification</CardTitle></CardHeader><CardContent>{!verifications.length ? <p className="text-sm text-muted-foreground">No verification history recorded.</p> : <div className="divide-y">{verifications.map((row: any) => <div key={row.id} className="py-3 text-sm"><div className="font-medium">CRO {row.cro_status ?? 'pending'} · {row.status ?? 'pending'}</div><div className="text-xs text-muted-foreground">{formatDate(row.verified_on)} · CNIC {row.cnic ?? '-'} · {row.notes ?? ''}</div></div>)}</div>}</CardContent></Card></TabsContent>

        <TabsContent value="compliance" className="space-y-6"><Card><CardHeader><CardTitle className="flex items-center gap-2 text-base"><AlertTriangle className="h-4 w-4" /> Compliance</CardTitle></CardHeader><CardContent>{!compliance.length ? <p className="text-sm text-muted-foreground">No compliance exceptions recorded.</p> : <div className="divide-y">{compliance.map((row: any) => <div key={row.id} className="py-3 text-sm"><div className="flex items-center justify-between gap-3"><span className="font-medium">{row.title}</span><Badge variant={row.severity === 'critical' ? 'destructive' : 'warning'}>{row.severity}</Badge></div><div className="text-xs text-muted-foreground">{row.status} · {row.details ?? ''}</div></div>)}</div>}</CardContent></Card></TabsContent>

        <TabsContent value="history" className="space-y-6">
          <Card><CardHeader><CardTitle className="text-base">Lifecycle History</CardTitle><CardDescription>Every activation, deactivation and leave transition is captured by the database status-history trigger.</CardDescription></CardHeader><CardContent>{!lifecycleHistory.length ? <p className="text-sm text-muted-foreground">No lifecycle transition has been recorded since status-history tracking was enabled.</p> : <div className="divide-y">{lifecycleHistory.map((row: any) => <div key={row.id} className="py-3 text-sm"><div className="font-medium capitalize">{row.previous_status ?? 'unknown'} → {row.new_status}</div><div className="text-xs text-muted-foreground">{new Date(row.changed_at).toLocaleString('en-PK', { timeZone: 'Asia/Karachi' })} · {row.source ?? 'unknown source'} · {row.reason ?? 'No reason'}</div></div>)}</div>}</CardContent></Card>
          <Card><CardHeader><CardTitle className="flex items-center gap-2 text-base"><Phone className="h-4 w-4" /> Notes / Discharge History</CardTitle></CardHeader><CardContent className="space-y-4"><div className="rounded-md border p-3 text-sm text-muted-foreground">{guard.notes ?? 'No notes recorded.'}</div>{dischargeHistory.length ? <div className="divide-y">{dischargeHistory.map((row: any) => <div key={row.id} className="py-3 text-sm"><div className="font-medium">{formatDate(row.discharge_date)} · {row.reason ?? 'No reason'}</div><div className="text-xs text-muted-foreground">Final site: {row.final_site?.name ?? '-'} · salary: {row.final_salary_status ?? '-'} · advance: {formatPKR(row.outstanding_advance)}</div></div>)}</div> : <p className="text-sm text-muted-foreground">No discharge book entries.</p>}</CardContent></Card>
          <div className="grid gap-6 xl:grid-cols-2">
            <Card><CardHeader><CardTitle className="text-base">Identity Field Update Audit</CardTitle></CardHeader><CardContent>{fieldUpdates.length ? <div className="max-h-80 divide-y overflow-y-auto">{fieldUpdates.map((row: any) => <div key={row.id} className="py-2 text-xs"><div className="font-medium">{row.field_name}</div><div className="text-muted-foreground">{String(row.old_value ?? '-')} → {String(row.new_value ?? '-')} · {row.source_file ?? 'manual'}</div></div>)}</div> : <p className="text-sm text-muted-foreground">No identity field update audit rows.</p>}</CardContent></Card>
            <Card><CardHeader><CardTitle className="text-base">K-No History</CardTitle></CardHeader><CardContent>{knoHistory.length ? <div className="divide-y">{knoHistory.map((row: any) => <div key={row.id} className="py-2 text-xs"><div className="font-medium">{formatKNo(row.kno)} {row.is_primary ? '· Primary' : ''}</div><div className="text-muted-foreground">{row.status ?? '-'} · {row.source_file ?? 'portal'} · {row.notes ?? ''}</div></div>)}</div> : <p className="text-sm text-muted-foreground">No K-No history recorded.</p>}</CardContent></Card>
          </div>
        </TabsContent>

        <TabsContent value="settings" className="space-y-6">
          <Card>
            <CardHeader><CardTitle className="text-base">Gender</CardTitle><CardDescription>Kept separate from lifecycle status so ordinary profile edits cannot activate/deactivate a guard.</CardDescription></CardHeader>
            <CardContent><form action={updateGuardGender} className="flex max-w-md flex-col gap-3 sm:flex-row sm:items-end"><input type="hidden" name="guard_id" value={guard.id} /><div className="flex-1 space-y-1.5"><Label>Gender</Label><select name="gender" defaultValue={guard.gender ?? ''} className="h-10 w-full rounded-md border bg-background px-3 text-sm"><option value="">Not set</option><option value="male">Male</option><option value="female">Female</option><option value="other">Other</option></select></div><Button type="submit">Save Gender</Button></form></CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle className="text-base">Edit Guard Profile</CardTitle><CardDescription>Status and current site are intentionally not editable here. Use Lifecycle and Deployments.</CardDescription></CardHeader>
            <CardContent>
              <form action={updateGuardRecord} className="grid gap-3 md:grid-cols-4">
                <input type="hidden" name="id" value={guard.id} />
                <div className="space-y-1.5"><Label>Name</Label><Input name="name" defaultValue={guard.name ?? ''} required /></div>
                <div className="space-y-1.5"><Label>Father Name</Label><Input name="father_name" defaultValue={guard.father_name ?? ''} /></div>
                <div className="space-y-1.5"><Label>CNIC</Label><Input name="cnic" defaultValue={guard.cnic ?? ''} /></div>
                <div className="space-y-1.5"><Label>Date of Birth</Label><Input name="date_of_birth" type="date" defaultValue={guard.date_of_birth ?? ''} /></div>
                <div className="space-y-1.5"><Label>CNIC Issue Date</Label><Input name="cnic_issue_date" type="date" defaultValue={guard.cnic_issue_date ?? ''} /></div>
                <div className="space-y-1.5"><Label>CNIC Expiry Date</Label><Input name="cnic_expiry_date" type="date" defaultValue={guard.cnic_expiry_date ?? ''} /></div>
                <div className="space-y-1.5"><Label>Country of Stay</Label><Input name="country_of_stay" defaultValue={guard.country_of_stay ?? ''} placeholder="Pakistan" /></div>
                <div className="space-y-1.5"><Label>Enrollment Date</Label><Input name="date_of_enrollment" type="date" defaultValue={guard.date_of_enrollment ?? ''} /></div>
                <div className="space-y-1.5"><Label>Joining Date</Label><Input name="joining_date" type="date" defaultValue={guard.joining_date ?? ''} /></div>
                <div className="space-y-1.5"><Label>Cell</Label><Input name="cell_number" defaultValue={guard.cell_number ?? ''} /></div>
                <div className="space-y-1.5"><Label>Alternate Cell</Label><Input name="alternate_cell" defaultValue={guard.alternate_cell ?? ''} /></div>
                <div className="space-y-1.5"><Label>Category</Label><select name="category" defaultValue={guard.category ?? ''} className="h-10 w-full rounded-md border bg-background px-3 text-sm"><option value="">Select...</option><option value="Civilian">Civilian</option><option value="Ex-Army">Ex-Army</option></select></div>
                <div className="space-y-1.5"><Label>Personnel Type</Label><select name="personnel_type" defaultValue={guard.personnel_type ?? 'security_guard'} className="h-10 w-full rounded-md border bg-background px-3 text-sm"><option value="security_guard">Security Guard</option><option value="billable_site_supervisor">Billable Site Supervisor</option><option value="internal_supervisor">Internal Operational Supervisor</option></select></div>
                <div className="space-y-1.5"><Label>Rank</Label><Input name="rank" defaultValue={guard.rank ?? ''} /></div>
                <div className="space-y-1.5"><Label>Education</Label><Input name="education" defaultValue={guard.education ?? ''} /></div>
                <div className="space-y-1.5"><Label>Blood Group</Label><select name="blood_group" defaultValue={guard.blood_group ?? ''} className="h-10 w-full rounded-md border bg-background px-3 text-sm"><option value="">Select...</option>{['A+','A-','B+','B-','AB+','AB-','O+','O-'].map((value) => <option key={value} value={value}>{value}</option>)}</select></div>
                <div className="space-y-1.5"><Label>Marital Status</Label><select name="marital_status" defaultValue={guard.marital_status ?? ''} className="h-10 w-full rounded-md border bg-background px-3 text-sm"><option value="">Select...</option>{['single','married','divorced','widowed'].map((value) => <option key={value} value={value}>{value}</option>)}</select></div>
                <div className="space-y-1.5"><Label>Religion</Label><select name="religion" defaultValue={guard.religion ?? ''} className="h-10 w-full rounded-md border bg-background px-3 text-sm"><option value="">Select...</option>{['islam','christianity','hinduism','other'].map((value) => <option key={value} value={value}>{value}</option>)}</select></div>
                <div className="space-y-1.5"><Label>Police Station</Label><Input name="police_station" defaultValue={guard.police_station ?? ''} /></div>
                <div className="space-y-1.5"><Label>Police Verification</Label><select name="police_verification_status" defaultValue={guard.police_verification_status ?? ''} className="h-10 w-full rounded-md border bg-background px-3 text-sm"><option value="">Pending</option><option value="verified">Verified</option><option value="failed">Failed</option></select></div>
                <div className="space-y-1.5"><Label>Medical Status</Label><select name="medical_status" defaultValue={guard.medical_status ?? ''} className="h-10 w-full rounded-md border bg-background px-3 text-sm"><option value="">Pending</option><option value="fit">Fit</option><option value="unfit">Unfit</option></select></div>
                <div className="space-y-1.5"><Label>CRO Status</Label><select name="cro_verification_status" defaultValue={guard.cro_verification_status ?? ''} className="h-10 w-full rounded-md border bg-background px-3 text-sm"><option value="">Pending</option><option value="verified">Verified</option><option value="rejected">Rejected</option></select></div>
                <div className="space-y-1.5"><Label>Fingerprinting</Label><select name="fingerprinting_status" defaultValue={guard.fingerprinting_status ?? ''} className="h-10 w-full rounded-md border bg-background px-3 text-sm"><option value="pending">Pending</option><option value="done">Done</option></select></div>
                <div className="space-y-1.5"><Label>APSAA Training</Label><select name="apsaa_training_status" defaultValue={guard.apsaa_training_status ?? ''} className="h-10 w-full rounded-md border bg-background px-3 text-sm"><option value="pending">Pending</option><option value="trained">Trained</option></select></div>
                <div className="space-y-1.5"><Label>Biometric</Label><select name="biometric_status" defaultValue={guard.biometric_status ?? ''} className="h-10 w-full rounded-md border bg-background px-3 text-sm"><option value="pending">Pending</option><option value="registered">Registered</option></select></div>
                <div className="space-y-1.5"><Label>Bank Name</Label><Input name="bank_name" defaultValue={guard.bank_name ?? ''} /></div>
                <div className="space-y-1.5"><Label>Bank Account No</Label><Input name="bank_account_no" defaultValue={guard.bank_account_no ?? ''} /></div>
                <div className="space-y-1.5"><Label>Bank IBAN</Label><Input name="bank_iban" defaultValue={guard.bank_iban ?? ''} /></div>
                <div className="space-y-1.5"><Label>Bank Branch</Label><Input name="bank_branch" defaultValue={guard.bank_branch ?? ''} /></div>
                <div className="space-y-1.5"><Label>Reference By</Label><Input name="reference_by" defaultValue={guard.reference_by ?? ''} /></div>
                <div className="space-y-1.5"><Label>Employee Reference</Label><Input name="employee_reference" defaultValue={guard.employee_reference ?? ''} /></div>
                <div className="space-y-1.5"><Label>Emergency Name</Label><Input name="emergency_contact_name" defaultValue={guard.emergency_contact_name ?? ''} /></div>
                <div className="space-y-1.5"><Label>Emergency Cell</Label><Input name="emergency_contact_number" defaultValue={guard.emergency_contact_number ?? ''} /></div>
                <div className="space-y-1.5"><Label>Emergency Relation</Label><Input name="emergency_contact_relation" defaultValue={guard.emergency_contact_relation ?? ''} /></div>
                <label className="mt-7 flex items-center gap-2 text-sm"><input type="checkbox" name="weapon_qualified" defaultChecked={Boolean(guard.weapon_qualified)} /> Weapon qualified</label>
                <label className="mt-7 flex items-center gap-2 text-sm"><input type="checkbox" name="human_review_required" defaultChecked={Boolean(guard.human_review_required)} /> Needs review</label>
                <label className="mt-7 flex items-center gap-2 text-sm"><input type="checkbox" name="guard_id_card_issued" defaultChecked={Boolean(guard.guard_id_card_issued)} /> ID card issued</label>
                <div className="space-y-1.5 md:col-span-2"><Label>Permanent Address</Label><Input name="permanent_address" defaultValue={guard.permanent_address ?? ''} /></div>
                <div className="space-y-1.5 md:col-span-2"><Label>Present Address</Label><Input name="present_address" defaultValue={guard.present_address ?? ''} /></div>
                <div className="space-y-1.5 md:col-span-4"><Label>Notes</Label><Input name="notes" defaultValue={guard.notes ?? ''} /></div>
                <div className="md:col-span-4 flex justify-end"><Button type="submit">Save Profile</Button></div>
              </form>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </>
  );
}
