'use server';

import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { createAdminClient, createClient } from '@/lib/supabase/server';
import { getAkssBusinessDate } from '@/lib/date/business-date';

import { CARD_COLUMNS } from '@/lib/documents/ai-review';
import { isEnrollmentCnic } from '@/lib/guards/enrollment-identity';

function text(value: FormDataEntryValue | null) {
  const cleaned = String(value ?? '').trim();
  return cleaned || null;
}

function go(path: string, kind: 'notice' | 'error', message: string) {
  redirect(`${path}?${kind}=${encodeURIComponent(message)}`);
}

async function currentActor() {
  const supabase = createClient() as any;
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error('Authentication required');
  const { data: profile, error } = await supabase.from('profiles').select('id,role,company_id,is_active').eq('id', user.id).maybeSingle();
  if (error || !profile?.is_active) throw new Error(error?.message ?? 'Active portal profile required');
  return { supabase, user, profile, role: String(profile.role), companyId: String(profile.company_id ?? 'akss') };
}

function requireManagement(role: string) {
  if (!['super_admin', 'admin', 'administrator', 'operations_manager', 'ops'].includes(role)) throw new Error('Operations management access required');
}

function refreshPeople(extra: string[] = []) {
  for (const path of ['/people', '/people/my-team', '/people/enrollment', '/people/transfers', '/guards', '/attendance', '/deployments', ...extra]) revalidatePath(path);
}

export async function createCorporateStaff(formData: FormData) {
  let kind: 'notice' | 'error' = 'notice';
  let message = 'Corporate Staff profile created.';
  try {
    const { supabase, profile, role, companyId } = await currentActor();
    requireManagement(role);
    const fullName = text(formData.get('full_name'));
    if (!fullName) throw new Error('Full name is required');
    const reportsTo = text(formData.get('reports_to_staff_id'));
    const { error } = await supabase.from('corporate_staff').insert({
      company_id: companyId,
      full_name: fullName,
      employee_code: text(formData.get('employee_code')),
      designation: text(formData.get('designation')),
      department: text(formData.get('department')) ?? 'Operations',
      reports_to_staff_id: reportsTo,
      email: text(formData.get('email')),
      phone: text(formData.get('phone')),
      joining_date: text(formData.get('joining_date')),
      status: 'active',
      created_by: profile.id,
      updated_by: profile.id,
    });
    if (error) throw new Error(error.message);
    refreshPeople();
  } catch (error: any) {
    kind = 'error'; message = error?.message ?? 'Corporate Staff profile could not be created.';
  }
  go('/people', kind, message);
}

export async function updateCorporateStaff(formData: FormData) {
  const id = text(formData.get('staff_id'));
  let path = id ? `/people/${id}` : '/people';
  let kind: 'notice' | 'error' = 'notice';
  let message = 'Staff profile updated.';
  try {
    if (!id) throw new Error('Staff profile is required');
    const { supabase, profile, role } = await currentActor();
    requireManagement(role);
    const fullName = text(formData.get('full_name'));
    if (!fullName) throw new Error('Full name is required');
    const managerId = text(formData.get('reports_to_staff_id'));
    if (managerId === id) throw new Error('A staff member cannot report to themselves');
    const { error } = await supabase.from('corporate_staff').update({
      full_name: fullName,
      employee_code: text(formData.get('employee_code')),
      designation: text(formData.get('designation')),
      department: text(formData.get('department')) ?? 'Operations',
      reports_to_staff_id: managerId,
      email: text(formData.get('email')),
      phone: text(formData.get('phone')),
      joining_date: text(formData.get('joining_date')),
      status: text(formData.get('status')) ?? 'active',
      notes: text(formData.get('notes')),
      updated_by: profile.id,
    }).eq('id', id);
    if (error) throw new Error(error.message);
    refreshPeople([path]);
  } catch (error: any) {
    kind = 'error'; message = error?.message ?? 'Staff profile could not be updated.';
  }
  go(path, kind, message);
}

export async function assignSupervisorSite(formData: FormData) {
  const supervisorId = text(formData.get('supervisor_id'));
  const siteId = text(formData.get('site_id'));
  const returnTo = text(formData.get('return_to')) ?? '/people';
  let kind: 'notice' | 'error' = 'notice';
  let message = 'Site assigned to Supervisor.';
  try {
    if (!supervisorId || !siteId) throw new Error('Supervisor and Site are required');
    const { supabase, profile, role, companyId } = await currentActor();
    requireManagement(role);
    const { error } = await supabase.from('supervisor_site_assignments').insert({
      company_id: companyId,
      supervisor_id: supervisorId,
      site_id: siteId,
      shift_type: ['day', 'night', 'both'].includes(String(formData.get('shift_type') ?? '')) ? String(formData.get('shift_type')) : 'both',
      effective_from: text(formData.get('effective_from')) ?? getAkssBusinessDate(),
      notes: text(formData.get('notes')),
      assigned_by: profile.id,
    });
    if (error) throw new Error(error.message);
    refreshPeople([returnTo]);
  } catch (error: any) {
    kind = 'error'; message = error?.message ?? 'Site could not be assigned.';
  }
  go(returnTo, kind, message);
}

export async function closeSupervisorSiteAssignment(formData: FormData) {
  const assignmentId = text(formData.get('assignment_id'));
  const returnTo = text(formData.get('return_to')) ?? '/people';
  let kind: 'notice' | 'error' = 'notice';
  let message = 'Site assignment ended.';
  try {
    if (!assignmentId) throw new Error('Site assignment is required');
    const { supabase, role } = await currentActor();
    requireManagement(role);
    const { error } = await supabase.from('supervisor_site_assignments').update({ status: 'inactive', effective_to: getAkssBusinessDate() }).eq('id', assignmentId);
    if (error) throw new Error(error.message);
    refreshPeople([returnTo]);
  } catch (error: any) {
    kind = 'error'; message = error?.message ?? 'Site assignment could not be ended.';
  }
  go(returnTo, kind, message);
}

export async function assignGuardToSupervisor(formData: FormData) {
  const guardId = text(formData.get('guard_id'));
  const supervisorId = text(formData.get('supervisor_id'));
  const returnTo = text(formData.get('return_to')) ?? '/people';
  let kind: 'notice' | 'error' = 'notice';
  let message = supervisorId ? 'Guard added to Supervisor team.' : 'Guard removed from Supervisor team.';
  try {
    if (!guardId) throw new Error('Guard is required');
    const { supabase, role } = await currentActor();
    requireManagement(role);
    const { error } = await supabase.from('guards').update({ supervisor_id: supervisorId }).eq('id', guardId);
    if (error) throw new Error(error.message);
    refreshPeople([returnTo, `/guards/${guardId}`]);
  } catch (error: any) {
    kind = 'error'; message = error?.message ?? 'Supervisor team could not be updated.';
  }
  go(returnTo, kind, message);
}

export async function reviewEnrollment(formData: FormData) {
  const guardId = text(formData.get('guard_id'));
  const action = text(formData.get('action')) ?? 'approve';
  let kind: 'notice' | 'error' = 'notice';
  let message = action === 'approve'
    ? 'Enrollment updated.'
    : action === 'return'
      ? 'Enrollment returned for correction. Guard remains deployable.'
      : 'Enrollment rejected. Deployments and pay are stopped from today.';
  try {
    if (!guardId || !['approve', 'return', 'reject'].includes(action)) throw new Error('Guard and valid review action are required');
    const { supabase, role } = await currentActor();
    if (!['super_admin', 'admin', 'administrator', 'operations_manager', 'enroller'].includes(role)) {
      throw new Error('Enrollment review permission required');
    }

    const { data, error } = await supabase.rpc('review_guard_enrollment', {
      p_guard_id: guardId,
      p_action: action,
      p_reason: text(formData.get('reason')),
    });
    if (error) throw new Error(error.message);
    if (!data?.ok) throw new Error('Enrollment review was not completed');

    if (action === 'approve') {
      message = data?.completed
        ? 'Guard approved. Enrollment is complete and the Guard has left the active queue.'
        : 'Enrollment verified and sent for final approval. The Guard remains deployable.';
    } else if (action === 'reject') {
      const ended = Number(data?.rejection_effects?.ended_deployments ?? 0);
      const cancelled = Number(data?.rejection_effects?.cancelled_deployments ?? 0);
      message = `Enrollment rejected. ${ended + cancelled} deployment${ended + cancelled === 1 ? '' : 's'} stopped/cancelled and pay is zero from today.`;
    }

    refreshPeople([`/guards/${guardId}`, '/people/enrollment', '/deployments', '/payroll', '/attendance']);
  } catch (error: any) {
    kind = 'error';
    message = error?.message ?? 'Enrollment review could not be completed.';
  }
  go('/people/enrollment', kind, message);
}

/** Settle one ChatGPT card-check difference: use the value read from the CNIC, or keep the profile value. */
export async function resolveCardDifference(formData: FormData) {
  const reviewId = text(formData.get('review_id'));
  const field = text(formData.get('field')) ?? '';
  const decision = text(formData.get('decision')) === 'apply' ? 'applied' : 'kept';
  let kind: 'notice' | 'error' = 'notice';
  let message = 'Saved.';
  try {
    const { user, role, companyId } = await currentActor();
    if (!['super_admin', 'administrator', 'admin', 'operations_manager', 'enroller'].includes(role)) throw new Error('Your role cannot change Guard identity details.');
    if (!reviewId || !CARD_COLUMNS.includes(field)) throw new Error('Unknown card difference.');
    const admin = createAdminClient() as any;
    const { data: review } = await admin.from('document_ai_reviews').select('id,guard_id,document_id,guard_conflicts,conflicts_resolved').eq('id', reviewId).maybeSingle();
    const conflict = ((review?.guard_conflicts ?? []) as any[]).find((row) => row.field === field);
    if (!review?.guard_id || !conflict) throw new Error('This difference no longer exists.');
    const { data: guard } = await admin.from('guards').select(`id,k_no,name,${field}`).eq('id', review.guard_id).maybeSingle();
    if (!guard) throw new Error('Guard not found.');
    const when = new Date().toISOString();
    if (decision === 'applied') {
      if (field === 'cnic' && !isEnrollmentCnic(conflict.document_value)) {
        throw new Error('The scanned CNIC format is invalid. Check the original scan and correct the enrollment details.');
      }
      const update: Record<string, unknown> = { [field]: conflict.document_value, updated_at: when, updated_by: user.id };
      if (field === 'cnic') update.cnic_normalized = String(conflict.document_value ?? '').replace(/\D/g, '') || null;
      const { error } = await admin.from('guards').update(update).eq('id', guard.id);
      if (error) throw new Error(error.code === '23505' ? 'Another Guard already has this value (CNIC). Check for a duplicate profile.' : error.message);
    }
    await admin.from('document_ai_reviews').update({
      conflicts_resolved: [...((review.conflicts_resolved ?? []) as any[]), { field, decision, by: user.id, at: when }],
    }).eq('id', review.id);
    await admin.from('audit_logs').insert({
      company_id: companyId, actor_id: user.id, action: 'guard_field_from_card_check', entity_type: 'guard', entity_id: guard.id,
      details: { field, decision, profile_value: guard[field] ?? null, card_value: conflict.document_value, review_id: review.id, document_id: review.document_id },
    });
    message = decision === 'applied' ? `K-${guard.k_no ?? '—'}: ${field.replaceAll('_', ' ')} updated from the CNIC.` : `K-${guard.k_no ?? '—'}: kept the profile ${field.replaceAll('_', ' ')}.`;
    refreshPeople([`/guards/${guard.id}`, '/people/enrollment', '/guards/enrollment-review', '/guards']);
  } catch (error: any) {
    kind = 'error';
    message = error?.message ?? 'Could not save.';
  }
  go(text(formData.get('return_to')) ?? '/people/enrollment', kind, message);
}

export async function moveGuardWithinTeam(formData: FormData) {
  let kind: 'notice' | 'error' = 'notice';
  let message = 'Guard moved to the selected Site.';
  try {
    const guardId = text(formData.get('guard_id'));
    const sourceDeploymentId = text(formData.get('source_deployment_id'));
    const assignmentId = text(formData.get('site_service_assignment_id'));
    const shift = text(formData.get('shift'));
    if (!guardId || !sourceDeploymentId || !assignmentId || !shift) throw new Error('Guard, current posting, destination service and shift are required');
    const { supabase, profile, role } = await currentActor();
    if (role !== 'supervisor') throw new Error('This quick movement flow is for Supervisors');
    const { data: guard } = await supabase.from('guards').select('id,supervisor_id').eq('id', guardId).maybeSingle();
    if (!guard || guard.supervisor_id !== profile.id) throw new Error('Guard is outside your Supervisor team');
    const { data, error } = await supabase.rpc('create_deployments_transaction', { p_payload: {
      operation: 'transfer',
      source_deployment_id: sourceDeploymentId,
      site_service_assignment_id: assignmentId,
      guard_ids: [guardId],
      shift_type: shift,
      start_date: getAkssBusinessDate(),
      assignment_type: 'standard',
      reason: text(formData.get('reason')) ?? 'Supervisor movement within assigned Sites',
    } });
    if (error) throw new Error(error.message);
    if (!data?.ok) throw new Error(data?.error ?? 'Guard movement was not completed');
    refreshPeople([`/guards/${guardId}`]);
  } catch (error: any) {
    kind = 'error'; message = error?.message ?? 'Guard could not be moved.';
  }
  go('/people/my-team', kind, message);
}

export async function requestGuardTransfer(formData: FormData) {
  let kind: 'notice' | 'error' = 'notice';
  let message = 'Transfer request sent to Operations.';
  try {
    const guardId = text(formData.get('guard_id'));
    const sourceDeploymentId = text(formData.get('source_deployment_id'));
    const toSupervisorId = text(formData.get('to_supervisor_id'));
    const toSiteId = text(formData.get('to_site_id'));
    const assignmentId = text(formData.get('target_site_service_assignment_id'));
    const shift = text(formData.get('target_shift'));
    const reason = text(formData.get('reason'));
    if (!guardId || !sourceDeploymentId || !toSupervisorId || !toSiteId || !assignmentId || !shift || !reason) throw new Error('Complete the destination and reason before submitting');
    const { supabase, profile, role, companyId } = await currentActor();
    if (role !== 'supervisor') throw new Error('Supervisor access required');
    const { data: guard } = await supabase.from('guards').select('id,supervisor_id').eq('id', guardId).maybeSingle();
    if (!guard || guard.supervisor_id !== profile.id) throw new Error('Guard is outside your Supervisor team');
    const { error } = await supabase.from('guard_transfer_requests').insert({
      company_id: companyId,
      guard_id: guardId,
      source_deployment_id: sourceDeploymentId,
      from_supervisor_id: profile.id,
      to_supervisor_id: toSupervisorId,
      to_site_id: toSiteId,
      target_site_service_assignment_id: assignmentId,
      target_shift: shift,
      reason,
      requested_by: profile.id,
    });
    if (error) throw new Error(error.message);
    refreshPeople();
  } catch (error: any) {
    kind = 'error'; message = error?.message ?? 'Transfer request could not be submitted.';
  }
  go('/people/transfers', kind, message);
}

export async function approveTransferRequest(formData: FormData) {
  const requestId = text(formData.get('request_id'));
  let kind: 'notice' | 'error' = 'notice';
  let message = 'Transfer approved and Guard moved atomically.';
  try {
    if (!requestId) throw new Error('Transfer request is required');
    const { supabase, role } = await currentActor();
    requireManagement(role);
    const { data, error } = await supabase.rpc('approve_guard_transfer_request', { p_request_id: requestId, p_review_notes: text(formData.get('review_notes')) });
    if (error) throw new Error(error.message);
    if (!data?.ok) throw new Error('Transfer approval did not complete');
    refreshPeople();
  } catch (error: any) {
    kind = 'error'; message = error?.message ?? 'Transfer could not be approved.';
  }
  go('/people/transfers', kind, message);
}

export async function rejectTransferRequest(formData: FormData) {
  const requestId = text(formData.get('request_id'));
  const reason = text(formData.get('reason'));
  let kind: 'notice' | 'error' = 'notice';
  let message = 'Transfer request rejected.';
  try {
    if (!requestId || !reason) throw new Error('Transfer request and rejection reason are required');
    const { supabase, role } = await currentActor();
    requireManagement(role);
    const { data, error } = await supabase.rpc('reject_guard_transfer_request', { p_request_id: requestId, p_reason: reason });
    if (error) throw new Error(error.message);
    if (!data?.ok) throw new Error('Transfer rejection did not complete');
    refreshPeople();
  } catch (error: any) {
    kind = 'error'; message = error?.message ?? 'Transfer request could not be rejected.';
  }
  go('/people/transfers', kind, message);
}

/** Reopen a rejected enrollment so the Guard can be deployed again (Admin / Super Admin). */
export async function reopenRejectedEnrollment(formData: FormData) {
  const guardId = text(formData.get('guard_id'));
  const reason = text(formData.get('reason')) ?? '';
  let kind: 'notice' | 'error' = 'notice';
  let message = 'Enrollment reopened. The Guard is active and can be deployed again.';
  try {
    const { supabase, role } = await currentActor();
    if (!['super_admin', 'administrator', 'admin'].includes(role)) throw new Error('Only an Admin can reopen a rejected enrollment.');
    if (!guardId) throw new Error('Guard is required.');
    if (reason.length < 5) throw new Error('Enter a reason of at least 5 characters.');
    const { error } = await supabase.rpc('admin_reopen_guard_enrollment', { p_guard_id: guardId, p_reason: reason });
    if (error) throw new Error(error.message);
    refreshPeople([`/guards/${guardId}`]);
  } catch (error: any) {
    kind = 'error';
    message = error?.message ?? 'The enrollment could not be reopened.';
  }
  go(`/guards/${guardId}`, kind, message);
}
