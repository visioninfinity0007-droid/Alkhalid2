import { EnrollmentIntake } from '../../people/enrollment/intake';
import Link from 'next/link';
import { CheckCircle2, RotateCcw, ShieldCheck, UserCheck, UserX } from 'lucide-react';
import { createClient } from '@/lib/supabase/server';
import { getCurrentRole } from '@/lib/data/_shared';
import { PageHeader } from '@/components/layout/page-header';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ConfirmSubmitButton } from '@/components/shared/confirm-submit-button';
import { reviewGuardEnrollment } from './actions';
import { isEnrollmentCnic } from '@/lib/guards/enrollment-identity';

const ENROLLER_STAGE_ROLES = new Set(['enroller', 'admin', 'administrator', 'super_admin']);
const OPERATIONS_STAGE_ROLES = new Set(['operations_manager', 'admin', 'administrator', 'super_admin']);
const PRIVILEGED_ADMIN_ROLES = new Set(['admin', 'administrator', 'super_admin']);

function stageFor(guard: any): 'enroller' | 'operations' {
  return guard.enroller_review_status === 'verified' ? 'operations' : 'enroller';
}

function missingOperationsControls(guard: any) {
  const missing: string[] = [];
  if (String(guard.police_verification_status ?? '').trim().toLowerCase() !== 'verified') missing.push('Police verification');
  if (String(guard.medical_status ?? '').trim().toLowerCase() !== 'fit') missing.push('Medical fitness');
  if (String(guard.cro_verification_status ?? '').trim().toLowerCase() !== 'verified') missing.push('CRO verification');
  if (String(guard.fingerprinting_status ?? '').trim().toLowerCase() !== 'done') missing.push('Fingerprinting');
  if (String(guard.apsaa_training_status ?? '').trim().toLowerCase() !== 'trained') missing.push('APSAA training');
  if (String(guard.biometric_status ?? '').trim().toLowerCase() !== 'registered') missing.push('Biometric registration');
  return missing;
}

function statusText(value: unknown) {
  const text = String(value ?? '').trim();
  return text || 'Pending';
}

export default async function GuardEnrollmentReviewPage() {
  const supabase = createClient() as any;
  const role = await getCurrentRole();
  const { data: { user } } = await supabase.auth.getUser();
  const canReviewAnyStage = ENROLLER_STAGE_ROLES.has(role) || OPERATIONS_STAGE_ROLES.has(role);

  if (!canReviewAnyStage) {
    return <>
      <PageHeader
        title="Guard Enrollment Review"
        description="Two-stage enrollment review: identity verification first, then Operations approval. Outstanding compliance remains visible for follow-up instead of blocking deployment or final approval."
        actions={<Button asChild variant="outline"><Link href="/guards">Back to Guards</Link></Button>}
      />
      <Card className="border-amber-200 bg-amber-50">
        <CardContent className="p-6 text-sm text-amber-950">
          Your role ({String(role).replaceAll('_', ' ')}) does not have enrollment-review authority.
        </CardContent>
      </Card>
    </>;
  }

  const { data, error } = await supabase.from('guards')
    .select('id,k_no,name,father_name,cnic,cell_number,date_of_enrollment,police_verification_status,medical_status,cro_verification_status,fingerprinting_status,apsaa_training_status,biometric_status,enrollment_review_status,enroller_review_status,enroller_reviewed_by,operations_review_status,status,status_reason,created_at')
    .eq('company_id','akss')
    .or('enrollment_review_status.in.(pending_review,pending_enroller_review,pending_operations_review,needs_review,returned),status.eq.pending_enrollment')
    .is('merged_into_guard_id', null)
    .is('master_guard_id', null)
    .or('duplicate_status.is.null,duplicate_status.neq.duplicate_linked')
    .order('created_at', { ascending: true });

  const rows = data ?? [];

  return <>
    <PageHeader
      title="Guard Enrollment Review"
      description="Stage 1 verifies identity. Stage 2 records Operations approval; Police, Medical, CRO, Fingerprint, APSAA and Biometric gaps remain follow-up warnings rather than approval blockers."
      actions={<div className="flex items-center gap-2"><Badge variant="outline" className="capitalize">{String(role).replaceAll('_', ' ')}</Badge><Button asChild variant="outline"><Link href="/guards">Back to Guards</Link></Button></div>}
    />

    {error ? <Card className="mb-5 border-destructive/40 bg-destructive/5"><CardContent className="p-4 text-sm text-destructive">Enrollment queue could not be loaded: {error.message}</CardContent></Card> : null}

    <EnrollmentIntake role={role} />
    {!error && !rows.length ? <Card className="border-emerald-200 bg-emerald-50"><CardContent className="p-8 text-center"><CheckCircle2 className="mx-auto mb-2 h-8 w-8 text-emerald-700" /><div className="font-semibold text-emerald-900">No submitted guard awaiting approval. Review unlinked scans separately above.</div></CardContent></Card> : <div className="grid gap-4 xl:grid-cols-2">{rows.map((guard: any) => {
      const stage = stageFor(guard);
      const identityReady = Boolean(guard.name && guard.k_no && isEnrollmentCnic(guard.cnic));
      const operationsMissing = missingOperationsControls(guard);
      const privilegedAdmin = PRIVILEGED_ADMIN_ROLES.has(role);
      const sameReviewer = stage === 'operations' && !privilegedAdmin && Boolean(user?.id && guard.enroller_reviewed_by === user.id);
      const roleCanAct = stage === 'enroller' ? ENROLLER_STAGE_ROLES.has(role) : OPERATIONS_STAGE_ROLES.has(role);
      const canAct = roleCanAct && !sameReviewer;
      // Final approval is Super Admin / Admin only; an Enroller may still verify and send the case on.
      const canApprove = privilegedAdmin || (stage === 'enroller' && ENROLLER_STAGE_ROLES.has(role));
      const approvalReady = identityReady && canApprove;
      const oneClickAdminApproval = stage === 'enroller' && privilegedAdmin;
      const approveLabel = oneClickAdminApproval ? 'Verify & approve' : stage === 'enroller' ? 'Verify identity' : 'Final approve';
      const pendingLabel = oneClickAdminApproval ? 'Approving…' : stage === 'enroller' ? 'Verifying…' : 'Approving…';
      const confirmMessage = oneClickAdminApproval
        ? `Verify ${guard.name}'s identity and grant final enrollment approval now? Outstanding compliance items remain visible as follow-up and do not block deployment.`
        : stage === 'enroller'
          ? `Verify ${guard.name}'s identity and send this enrollment to Operations review? This does not grant final enrollment approval.`
          : `Grant final Operations approval to ${guard.name}? Outstanding compliance items remain visible as follow-up and do not block deployment.`;

      return <Card key={guard.id} className={!approvalReady ? 'border-amber-200' : ''}>
        <CardHeader className="pb-3">
          <div className="flex items-start justify-between gap-3">
            <div>
              <CardTitle className="text-base">{guard.name} {guard.k_no ? `· K-${guard.k_no}` : ''}</CardTitle>
              <div className="mt-1 text-sm text-muted-foreground">Father: {guard.father_name ?? '—'} · Mobile: {guard.cell_number ?? '—'}</div>
            </div>
            <div className="flex flex-col items-end gap-1">
              <Badge variant={stage === 'operations' ? 'warning' : 'secondary'}>{stage === 'operations' ? 'Stage 2 · Operations' : 'Stage 1 · Identity'}</Badge>
              <Badge variant={guard.enrollment_review_status === 'returned' ? 'warning' : 'outline'} className="capitalize">{String(guard.enrollment_review_status).replaceAll('_',' ')}</Badge>
            </div>
          </div>
        </CardHeader>

        <CardContent className="space-y-4">
          <div className="grid gap-2 rounded-lg bg-muted/50 p-3 text-sm sm:grid-cols-2 lg:grid-cols-3">
            <div><span className="text-xs text-muted-foreground">CNIC</span><div>{guard.cnic ?? 'Missing'}</div></div>
            <div><span className="text-xs text-muted-foreground">Enrollment date</span><div>{guard.date_of_enrollment ?? 'Missing'}</div></div>
            <div><span className="text-xs text-muted-foreground">Police verification</span><div>{statusText(guard.police_verification_status)}</div></div>
            <div><span className="text-xs text-muted-foreground">Medical</span><div>{statusText(guard.medical_status)}</div></div>
            <div><span className="text-xs text-muted-foreground">CRO</span><div>{statusText(guard.cro_verification_status)}</div></div>
            <div><span className="text-xs text-muted-foreground">Fingerprinting</span><div>{statusText(guard.fingerprinting_status)}</div></div>
            <div><span className="text-xs text-muted-foreground">APSAA training</span><div>{statusText(guard.apsaa_training_status)}</div></div>
            <div><span className="text-xs text-muted-foreground">Biometric</span><div>{statusText(guard.biometric_status)}</div></div>
          </div>

          {!identityReady ? <div className="rounded-md border border-amber-200 bg-amber-50 p-2 text-xs text-amber-900">Stage 1 locked: name, K-No and a real 13-digit CNIC are required. Synthetic migration CNICs such as 00000-… are not identity credentials.</div> : null}

          {stage === 'operations' && operationsMissing.length ? <div className="rounded-md border border-amber-200 bg-amber-50 p-2 text-xs text-amber-900"><span className="font-semibold">Compliance follow-up remains open.</span> Final enrollment approval can proceed; these items remain visible until completed: {operationsMissing.join(', ')}.</div> : null}

          {sameReviewer ? <div className="rounded-md border border-amber-200 bg-amber-50 p-2 text-xs text-amber-900"><span className="font-semibold">Maker-checker control:</span> you performed Stage 1. A different Operations reviewer must complete Stage 2.</div> : null}

          {!roleCanAct ? <div className="rounded-md border bg-muted/40 p-2 text-xs text-muted-foreground">{stage === 'operations' ? 'Waiting for Operations Manager / Admin / Administrator / Super Admin review.' : 'Waiting for an Enroller-authorized reviewer.'}</div> : null}

          {guard.status_reason ? <div className="rounded-md border border-amber-200 bg-amber-50 p-2 text-xs text-amber-900">{guard.status_reason}</div> : null}

          <Button asChild size="sm" variant="outline"><Link href={`/guards/${guard.id}?tab=settings`}>Review full Guard profile</Link></Button>

          {canAct ? <div className="grid gap-2 sm:grid-cols-3">
            <form action={reviewGuardEnrollment}>
              <input type="hidden" name="guard_id" value={guard.id} />
              <input type="hidden" name="action" value="approve" />
              <input name="reason" placeholder={stage === 'enroller' ? 'Verification note' : 'Approval note'} className="mb-2 h-8 w-full rounded-md border px-2 text-xs" />
              <ConfirmSubmitButton disabled={!approvalReady} size="sm" className="w-full" confirmMessage={confirmMessage} pendingLabel={pendingLabel}>
                {stage === 'enroller' ? <ShieldCheck className="mr-1 h-3.5 w-3.5" /> : <UserCheck className="mr-1 h-3.5 w-3.5" />}{approveLabel}
              </ConfirmSubmitButton>
            </form>

            <form action={reviewGuardEnrollment}>
              <input type="hidden" name="guard_id" value={guard.id} />
              <input type="hidden" name="action" value="return" />
              <input name="reason" required placeholder="Correction required" className="mb-2 h-8 w-full rounded-md border px-2 text-xs" />
              <ConfirmSubmitButton size="sm" variant="outline" className="w-full" confirmMessage={`Return ${guard.name}'s enrollment for correction?`} pendingLabel="Returning…"><RotateCcw className="mr-1 h-3.5 w-3.5" />Return</ConfirmSubmitButton>
            </form>

            <form action={reviewGuardEnrollment}>
              <input type="hidden" name="guard_id" value={guard.id} />
              <input type="hidden" name="action" value="reject" />
              <input name="reason" required placeholder="Rejection reason" className="mb-2 h-8 w-full rounded-md border px-2 text-xs" />
              <ConfirmSubmitButton size="sm" variant="destructive" className="w-full" confirmMessage={`Reject ${guard.name}'s enrollment? The Guard will be inactive and non-deployable.`} pendingLabel="Rejecting…"><UserX className="mr-1 h-3.5 w-3.5" />Reject</ConfirmSubmitButton>
            </form>
          </div> : null}
        </CardContent>
      </Card>;
    })}</div>}
  </>;
}
