import Link from 'next/link';
import { AlertTriangle, CheckCircle2, Clock3, ShieldCheck, UserPlus, XCircle } from 'lucide-react';
import { createClient } from '@/lib/supabase/server';
import { PageHeader } from '@/components/layout/page-header';
import { KpiCard } from '@/components/dashboard/kpi-card';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { ActionFeedback } from '@/components/shared/action-feedback';
import { reviewEnrollment } from '../actions';
import { CardDifferences } from '@/components/guards/card-differences';
import { openCardDifferences } from '@/lib/documents/ai-review';
import { isEnrollmentCnic } from '@/lib/guards/enrollment-identity';
import { EnrollmentIntake } from './intake';

export const dynamic = 'force-dynamic';

const LIVE_ENROLLMENT_STATES = ['pending_review', 'needs_review', 'pending_enroller_review', 'pending_operations_review', 'returned'];

function stageFor(guard: any) {
  const workflow = String(guard.enrollment_review_status ?? '');
  if (workflow === 'pending_operations_review') return 'operations';
  return 'enroller';
}

function readinessMissing(guard: any) {
  const missing: string[] = [];
  if (String(guard.police_verification_status ?? '').toLowerCase() !== 'verified') missing.push('Police');
  if (String(guard.medical_status ?? '').toLowerCase() !== 'fit') missing.push('Medical');
  if (String(guard.cro_verification_status ?? '').toLowerCase() !== 'verified') missing.push('CRO');
  if (String(guard.fingerprinting_status ?? '').toLowerCase() !== 'done') missing.push('Fingerprint');
  if (!['trained', 'completed'].includes(String(guard.apsaa_training_status ?? '').toLowerCase())) missing.push('APSAA');
  if (!['registered', 'done'].includes(String(guard.biometric_status ?? '').toLowerCase())) missing.push('Biometric');
  return missing;
}

export default async function EnrollmentQueuePage({ searchParams }: { searchParams: { notice?: string; error?: string; k_no?: string; scans?: string } }) {
  const supabase = createClient() as any;
  const { data: { user } } = await supabase.auth.getUser();
  const { data: profile } = user ? await supabase.from('profiles').select('id,role,company_id,is_active').eq('id', user.id).maybeSingle() : { data: null };
  if (!profile?.is_active || profile.company_id !== 'akss') return <p>Active AKSS access is required.</p>;
  const role = String(profile?.role ?? 'viewer');
  const canReview = ['super_admin', 'admin', 'administrator', 'operations_manager', 'enroller'].includes(role);

  const { data: guards, error } = await supabase.from('guards')
    .select('id,k_no,name,father_name,cnic,cell_number,status,status_reason,status_source,supervisor_id,enrollment_submitted_by_role,enrollment_review_status,enroller_review_status,operations_review_status,provisional_operational_eligibility,human_review_required,police_verification_status,medical_status,cro_verification_status,fingerprinting_status,apsaa_training_status,biometric_status,created_at,supervisor:profiles!guards_supervisor_id_fkey(full_name,email)')
    .eq('company_id', profile.company_id)
    .in('enrollment_review_status', LIVE_ENROLLMENT_STATES)
    .is('merged_into_guard_id', null)
    .is('master_guard_id', null)
    .or('duplicate_status.is.null,duplicate_status.neq.duplicate_linked')
    .order('created_at', { ascending: false })
    .limit(501);

  const rows: any[] = (guards ?? []).slice(0,500);
  const { data: profileMatchRows, error: profileMatchError } = rows.length
    ? await supabase.rpc('get_guard_enrollment_profile_matches', { p_guard_ids: rows.map((guard) => guard.id) })
    : { data: [], error: null };

  const matchesByGuard = new Map<string, any[]>();
  for (const match of profileMatchRows ?? []) {
    const key = String(match.queue_guard_id);
    matchesByGuard.set(key, [...(matchesByGuard.get(key) ?? []), match]);
  }

  const differencesByGuard = await openCardDifferences(supabase, rows.map((guard) => String(guard.id))).catch(() => new Map());

  const returned = rows.filter((guard) => String(guard.enrollment_review_status ?? '') === 'returned');
  const enrollerQueue = rows.filter((guard) => stageFor(guard) === 'enroller');
  const operationsQueue = rows.filter((guard) => stageFor(guard) === 'operations');
  const visibleRows = role === 'enroller' ? enrollerQueue : role === 'operations_manager' ? operationsQueue : rows;
  const stageLabel = role === 'enroller' ? 'Identity / Enroller verification' : role === 'operations_manager' ? 'Operations approval' : 'All live enrollment stages';

  return <>
    <PageHeader
      title="Guard Enrollment Queue"
      description={`${stageLabel}. The Deployable now badge identifies Guards eligible for provisional posting. Final approval closes the enrollment case.`}
      actions={<Button asChild><Link href="/guards/new"><UserPlus className="mr-2 h-4 w-4" />Enroll Guard</Link></Button>}
    />
    <ActionFeedback notice={searchParams.notice} error={searchParams.error} />
    {(canReview || role === "supervisor") && <EnrollmentIntake role={role} query={searchParams.k_no} page={searchParams.scans} />}
    {guards?.length > 500 && <p role="alert">Showing the most recent 500 submissions. Counts reflect these submissions only.</p>}

    <div className="mb-6 grid grid-cols-2 gap-4 lg:grid-cols-4">
      <KpiCard label="Identity / Enroller Review" value={enrollerQueue.length} icon={Clock3} hint="Identity and data verification" tone={enrollerQueue.length ? 'warn' : 'good'} />
      <KpiCard label="Operations Review" value={operationsQueue.length} icon={ShieldCheck} hint="Final operational approval" tone={operationsQueue.length ? 'warn' : 'good'} />
      <KpiCard label="Returned" value={returned.length} icon={XCircle} hint="Needs correction" tone={returned.length ? 'warn' : 'good'} />
      <KpiCard label="Visible Queue" value={visibleRows.length} icon={CheckCircle2} hint={stageLabel} tone="default" />
    </div>

    {error ? <Card className="mb-5 border-red-200 bg-red-50"><CardContent className="p-4 text-sm text-red-900">Enrollment queue could not load completely: {error.message}</CardContent></Card> : null}
    {profileMatchError ? <Card className="mb-5 border-amber-200 bg-amber-50"><CardContent className="p-4 text-sm text-amber-950">Existing-profile evidence is temporarily unavailable. Approval remains protected by the database identity gate.</CardContent></Card> : null}

    {error ? null : !canReview ? <Card><CardContent className="p-8 text-sm text-muted-foreground">Your role can view Guard profiles but cannot perform enrollment verification or approval.</CardContent></Card> : !visibleRows.length ? <Card><CardContent className="p-10 text-center text-sm text-muted-foreground">No submitted guard needs your approval. Scans awaiting document review appear separately above. To enter a new guard manually, choose Enroll Guard.</CardContent></Card> : <div className="space-y-4">
      {visibleRows.map((guard) => {
        const stage = stageFor(guard);
        const supervisor = Array.isArray(guard.supervisor) ? guard.supervisor[0] : guard.supervisor;
        const matches = matchesByGuard.get(String(guard.id)) ?? [];
        const deterministicMatch = matches.find((match) => ['verified_kno_alias', 'exact_cnic'].includes(String(match.match_kind)));
        const sameNameMatches = matches.filter((match) => match.match_kind === 'same_name');
        const realCnic = isEnrollmentCnic(guard.cnic);
        const missingReadiness = readinessMissing(guard);
        const adminCompleter = ['super_admin', 'admin', 'administrator'].includes(role);
        // Final approval is Super Admin / Admin only; an Enroller may still verify and send the case on.
        const canApprove = adminCompleter || (role === 'enroller' && stage === 'enroller');
        const approvalBlocked = !realCnic || Boolean(deterministicMatch) || !canApprove;
        const stageActionable = role === 'enroller'
          ? stage === 'enroller'
          : role === 'operations_manager'
            ? stage === 'operations'
            : ['enroller', 'operations'].includes(stage);
        const approveLabel = stage === 'operations' || adminCompleter ? 'Approve' : 'Verify & Send';

        return <Card key={guard.id} className={approvalBlocked ? 'border-amber-200' : guard.provisional_operational_eligibility ? 'border-blue-200' : ''}><CardContent className="p-4"><div className="grid gap-4 lg:grid-cols-[1.2fr_.8fr] lg:items-start">
          <div>
            <div className="flex flex-wrap items-center gap-2"><Link href={`/guards/${guard.id}`} className="text-base font-semibold hover:underline">K-{guard.k_no ?? '—'} · {guard.name}</Link><Badge variant={String(guard.enrollment_review_status) === 'returned' ? 'destructive' : stage === 'enroller' ? 'warning' : 'outline'}>{String(guard.enrollment_review_status) === 'returned' ? 'Returned for correction' : stage === 'enroller' ? 'Verify enrollment' : 'Final approval'}</Badge>{guard.provisional_operational_eligibility ? <Badge variant="outline">Deployable now</Badge> : null}</div>
            <div className="mt-2 grid gap-2 text-xs text-muted-foreground sm:grid-cols-2"><div>Father: {guard.father_name ?? 'Missing'}</div><div>CNIC: {guard.cnic ?? 'Missing'}</div><div>Phone: {guard.cell_number ?? 'Missing'}</div><div>Supervisor: {supervisor?.full_name ?? supervisor?.email ?? 'Not assigned'}</div></div>
            <div className="mt-2 text-xs">Workflow: <strong>{String(guard.enrollment_review_status ?? 'pending').replaceAll('_', ' ')}</strong></div>
            {guard.status_source === 'enrollment_correction' ? <Badge className="mt-2" variant="secondary">Existing case updated</Badge> : null}
            <div className="mt-3"><CardDifferences differences={differencesByGuard.get(String(guard.id)) ?? []} returnTo="/people/enrollment" canResolve={canReview} /></div>

            {!realCnic ? <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950"><div className="flex items-center gap-2 font-semibold"><AlertTriangle className="h-4 w-4" />Identity incomplete</div><div className="mt-1 text-xs">A real CNIC or a verified existing-profile link is required before the enrollment case can be approved. Deployment remains provisional until the case is rejected or approved.</div></div> : null}
            {deterministicMatch ? <div className="mt-3 rounded-lg border border-blue-200 bg-blue-50/60 p-3 text-sm"><div className="font-semibold">Existing Guard profile found</div><div className="mt-1 text-xs">{deterministicMatch.match_kind === 'exact_cnic' ? 'Exact CNIC' : 'Verified K-No alias'} matches <Link className="font-semibold underline" href={`/guards/${deterministicMatch.candidate_guard_id}`}>K-{deterministicMatch.candidate_k_no} · {deterministicMatch.candidate_name}</Link>. Do not approve a second Guard record.</div></div> : sameNameMatches.length ? <div className="mt-3 rounded-lg border bg-muted/20 p-3 text-sm"><div className="font-semibold">Possible same-name profiles</div><div className="mt-1 text-xs text-muted-foreground">Name alone is not enough to merge. Verify CNIC/father/site-history evidence first.</div><div className="mt-2 flex flex-wrap gap-2">{sameNameMatches.slice(0, 4).map((match) => <Button key={match.candidate_guard_id} asChild variant="outline" size="sm"><Link href={`/guards/${match.candidate_guard_id}`}>K-{match.candidate_k_no} · {match.candidate_name}{match.candidate_father_name ? ` · ${match.candidate_father_name}` : ''}</Link></Button>)}</div></div> : null}
            <div className={`mt-3 rounded-lg border p-3 text-xs ${missingReadiness.length ? 'border-amber-200 bg-amber-50/60 text-amber-950' : 'border-emerald-200 bg-emerald-50/50 text-emerald-950'}`}>
              <div className="font-semibold">{missingReadiness.length ? `${missingReadiness.length} compliance follow-up item${missingReadiness.length === 1 ? '' : 's'}` : 'Compliance checks complete'}</div>
              <div className="mt-1">{missingReadiness.length ? missingReadiness.join(' · ') : 'Police · Medical · CRO · Fingerprint · APSAA · Biometric'}</div>
              <div className="mt-1 text-[11px] opacity-80">{missingReadiness.length ? 'These items do not block deployment or enrollment approval.' : 'No compliance follow-up is currently missing.'}</div>
            </div>
            {guard.status_reason ? <div className="mt-2 text-xs text-muted-foreground">{guard.status_reason}</div> : null}
            <Button asChild variant="outline" size="sm" className="mt-3"><Link href={`/guards/new?guard_id=${guard.id}`}>Edit enrollment details</Link></Button>

          </div>

          {stageActionable ? <div className="rounded-lg border bg-muted/20 p-3"><form action={reviewEnrollment} className="space-y-2"><input type="hidden" name="guard_id" value={guard.id} /><Input name="reason" placeholder="Optional approval note; reason recommended for Return/Reject" /><Button name="action" value="approve" type="submit" size="sm" className="w-full" disabled={approvalBlocked}><CheckCircle2 className="mr-1 h-4 w-4" />{approveLabel}</Button><div className="grid grid-cols-2 gap-2"><Button name="action" value="return" type="submit" size="sm" variant="outline">Return for correction</Button><Button name="action" value="reject" type="submit" size="sm" variant="destructive">Reject & stop duty/pay</Button></div>{!canApprove ? <div className="text-xs text-muted-foreground">Approval is done by a Super Admin or Admin. You can return or reject the case.</div> : !realCnic || deterministicMatch ? <div className="text-xs text-amber-800">Approval is locked until identity is resolved.</div> : adminCompleter ? <div className="text-xs text-muted-foreground">Admin approval closes the enrollment case immediately. The row disappears from this queue after approval.</div> : stage === 'enroller' ? <div className="text-xs text-muted-foreground">Verification sends the case to final approval; the Guard remains deployable while waiting.</div> : <div className="text-xs text-muted-foreground">Approval closes the case. Reject stops active/future deployment and pay from today.</div>}</form></div> : <div className="text-sm text-muted-foreground">This case is waiting for the other review stage.</div>}
        </div></CardContent></Card>;
      })}
    </div>}
  </>;
}
