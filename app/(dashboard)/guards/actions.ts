'use server';

import { getAkssBusinessDate } from '@/lib/date/business-date';
import { revalidatePath } from '@/lib/cache/revalidate';
import { invalidateGuardOperationalCaches } from '@/lib/cache/invalidation';
import { createAdminClient, createClient } from '@/lib/supabase/server';
import { writeActivityLog } from '@/lib/server/activity-log';
import { redirect } from 'next/navigation';
import { createGuardEnrollment, linkEnrollmentCnicDocuments, validateEnrollmentCnicDocuments } from '@/lib/guards/enrollment-core';
import { isEnrollmentCnic } from '@/lib/guards/enrollment-identity';

function clean(value: FormDataEntryValue | null) {
  const text = String(value ?? '').trim();
  return text.length ? text : null;
}

function intValue(value: FormDataEntryValue | null) {
  const parsed = Number(String(value ?? '').replace(/\D/g, ''));
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function dateValue(value: FormDataEntryValue | null) {
  const text = clean(value);
  return text && /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : null;
}

async function requireGuardEnrollmentActor(supabase: ReturnType<typeof createClient>) {
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error('Authentication required');
  const { data: profile } = await (supabase as any)
    .from('profiles')
    .select('role,is_active,company_id')
    .eq('id', user.id)
    .maybeSingle();
  const role = String(profile?.role ?? '').toLowerCase();
  if (!profile?.is_active || !['super_admin','admin','administrator','operations_manager','enroller','supervisor'].includes(role)) {
    throw new Error('Guard enrollment permission required');
  }
  return { userId: user.id, role, companyId: String(profile.company_id ?? '') };
}

export async function createGuard(formData: FormData) {
  const supabase = createClient();
  await requireGuardEnrollmentActor(supabase);
  const kNo = intValue(formData.get('k_no'));
  const name = clean(formData.get('name'));
  if (!kNo || !name) throw new Error('K-No and name are required');
  const { data, error } = await (supabase as any).from('guards').insert({
    company_id: clean(formData.get('company_id')) ?? 'akss',
    k_no: kNo,
    name,
    father_name: clean(formData.get('father_name')),
    mother_name: clean(formData.get('mother_name')),
    date_of_birth: dateValue(formData.get('date_of_birth')),
    cnic: clean(formData.get('cnic')),
    cnic_issue_date: dateValue(formData.get('cnic_issue_date')),
    cnic_expiry_date: dateValue(formData.get('cnic_expiry_date')),
    cell_number: clean(formData.get('cell_number')),
    alternate_cell: clean(formData.get('alternate_cell')),
    category: clean(formData.get('category')),
    rank: clean(formData.get('rank')),
    date_of_enrollment: dateValue(formData.get('date_of_enrollment')),
    joining_date: dateValue(formData.get('joining_date')),
    status: clean(formData.get('status')) ?? 'active',
    notes: clean(formData.get('notes')),
    blood_group: clean(formData.get('blood_group')),
    marital_status: clean(formData.get('marital_status')),
    religion: clean(formData.get('religion')),
    district: clean(formData.get('district')),
    province: clean(formData.get('province')),
    education: clean(formData.get('education')),
    personnel_type: clean(formData.get('personnel_type')) ?? 'security_guard',
    present_address: clean(formData.get('present_address')),
    permanent_address: clean(formData.get('permanent_address')),
    photograph_url: clean(formData.get('photograph_url')),
    source_flag: 'manual_entry',
    human_review_required: !clean(formData.get('cnic')) || !dateValue(formData.get('date_of_enrollment')),
  }).select('id').single();
  if (error) throw new Error(error.message);
  revalidatePath('/guards');
  await invalidateGuardOperationalCaches();
  redirect(`/guards/${data.id}`);
}

export async function updateGuardRecord(formData: FormData) {
  const id = clean(formData.get('id'));
  if (!id) throw new Error('Guard id is required');
  const supabase = createClient();
  await requireGuardEnrollmentActor(supabase);
  const userId = await getUserId(supabase);
  const cnic = clean(formData.get('cnic'));
  const cnicNormalized = cnic ? cnic.replace(/\D/g, '') : null;
  const update: Record<string, unknown> = {
    name: clean(formData.get('name')),
    father_name: clean(formData.get('father_name')),
    cnic,
    cnic_normalized: cnicNormalized,
    cnic_issue_date: dateValue(formData.get('cnic_issue_date')),
    cnic_expiry_date: dateValue(formData.get('cnic_expiry_date')),
    date_of_birth: dateValue(formData.get('date_of_birth')),
    country_of_stay: clean(formData.get('country_of_stay')),
    photograph_url: clean(formData.get('photograph_url')),
    cell_number: clean(formData.get('cell_number')),
    alternate_cell: clean(formData.get('alternate_cell')),
    mother_name: clean(formData.get('mother_name')),
    category: clean(formData.get('category')),
    rank: clean(formData.get('rank')),
    date_of_enrollment: dateValue(formData.get('date_of_enrollment')),
    joining_date: dateValue(formData.get('joining_date')),
    resignation_date: dateValue(formData.get('resignation_date')),
    termination_date: dateValue(formData.get('termination_date')),
    employment_end_reason: clean(formData.get('employment_end_reason')),
    city: clean(formData.get('city')),
    district: clean(formData.get('district')),
    province: clean(formData.get('province')),
    ethnicity: clean(formData.get('ethnicity')),
    blood_group: clean(formData.get('blood_group')),
    marital_status: clean(formData.get('marital_status')),
    religion: clean(formData.get('religion')),
    education: clean(formData.get('education')),
    personnel_type: clean(formData.get('personnel_type')) ?? 'security_guard',
    police_station: clean(formData.get('police_station')),
    cro_verification_status: clean(formData.get('cro_verification_status')),
    police_verification_status: clean(formData.get('police_verification_status')),
    fingerprinting_status: clean(formData.get('fingerprinting_status')),
    apsaa_training_status: clean(formData.get('apsaa_training_status')),
    biometric_status: clean(formData.get('biometric_status')),
    medical_status: clean(formData.get('medical_status')),
    license_status: clean(formData.get('license_status')),
    license_no: clean(formData.get('license_no')),
    license_expiry: dateValue(formData.get('license_expiry')),
    certifications_status: clean(formData.get('certifications_status')),
    uniform_status: clean(formData.get('uniform_status')),
    weapon_qualified: formData.get('weapon_qualified') === 'on',
    weapon_category: clean(formData.get('weapon_category')),
    shift_preference: clean(formData.get('shift_preference')),
    bank_name: clean(formData.get('bank_name')),
    bank_account_no: clean(formData.get('bank_account_no')),
    bank_iban: clean(formData.get('bank_iban')),
    bank_branch: clean(formData.get('bank_branch')),
    reference_by: clean(formData.get('reference_by')),
    employee_reference: clean(formData.get('employee_reference')),
    authority_letter_status: clean(formData.get('authority_letter_status')),
    permanent_address: clean(formData.get('permanent_address')),
    present_address: clean(formData.get('present_address')),
    emergency_contact_name: clean(formData.get('emergency_contact_name')),
    emergency_contact_number: clean(formData.get('emergency_contact_number')),
    emergency_contact_relation: clean(formData.get('emergency_contact_relation')),
    notes: clean(formData.get('notes')),
    human_review_required: formData.get('human_review_required') === 'on',
    guard_id_card_issued: formData.get('guard_id_card_issued') === 'on',
    updated_by: userId,
  };
  Object.keys(update).forEach((key) => update[key] === null && delete update[key]);
  const { error } = await (supabase as any).from('guards').update(update).eq('id', id);
  if (error) throw new Error(error.message);
  await writeActivityLog({ action: 'guard_update', actor_id: userId, entity_type: 'guard', entity_id: id, details: { fields: Object.keys(update) } });
  revalidatePath('/guards');
  await invalidateGuardOperationalCaches();
  revalidatePath(`/guards/${id}`);
  revalidatePath('/guards/enrollment-review');
  revalidatePath('/operations-inbox');
  revalidatePath('/deployments/new');
  redirect(`/guards/${id}?tab=settings&saved=profile`);
}

function cleanCnic(val: any): string | null {
  if (!val) return null;
  let text = String(val).trim();
  if (text.includes('e') || text.includes('E')) {
    text = Number(val).toLocaleString('fullwide', {useGrouping: false});
  }
  text = text.replace(/[^\d-]/g, '');
  if (text.length < 13) return null;
  return text;
}

function cleanPhone(val: any): string | null {
  if (!val) return null;
  let text = String(val).trim();
  if (text.includes('e') || text.includes('E')) {
    text = Number(val).toLocaleString('fullwide', {useGrouping: false});
  }
  return text;
}

function cleanKNo(val: any): string | null {
  if (!val) return null;
  let text = String(val).trim();
  text = text.replace(/^K-?/i, '').trim();
  return text || null;
}

function parseDateRobust(val: any): string | null {
  if (!val) return null;
  let text = String(val).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
  
  const parts = text.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
  if (parts) {
    const d = parts[1].padStart(2, '0');
    const m = parts[2].padStart(2, '0');
    const y = parts[3];
    return `${y}-${m}-${d}`;
  }
  
  const d = new Date(text);
  if (!isNaN(d.getTime())) {
    return d.toISOString().slice(0, 10);
  }
  
  if (/^\d{5}(\.\d+)?$/.test(text)) {
    const serial = Number(text);
    const date = new Date((serial - 25569) * 86400 * 1000);
    if (!isNaN(date.getTime())) {
      return date.toISOString().slice(0, 10);
    }
  }

  return null;
}

export async function bulkImportGuards(rows: any[]) {
  const supabase = createClient();
  
  const cnics = rows.map((r: any) => cleanCnic(r.cnic)).filter(Boolean) as string[];
  
  let existingGuardsByCnic = new Map<string, any>();
  if (cnics.length > 0) {
    // Fetch in batches if CNICs are too many
    const batchSize = 1000;
    for (let i = 0; i < cnics.length; i += batchSize) {
      const { data: existing } = await supabase.from('guards').select('*').in('cnic', cnics.slice(i, i + batchSize));
      if (existing) {
        existing.forEach((g: any) => {
          if (g.cnic) existingGuardsByCnic.set(g.cnic, g);
        });
      }
    }
  }

  const payload = rows.map((row: any) => {
    const cnic = cleanCnic(row.cnic);
    const existing = cnic ? existingGuardsByCnic.get(cnic) : null;
    
    const newName = clean(row.name);
    const newFatherName = clean(row.father_name);
    const newDob = parseDateRobust(row.date_of_birth);
    const newDoe = parseDateRobust(row.date_of_enrollment);
    
    const finalName = existing?.name ? existing.name : newName;
    const finalFatherName = existing?.father_name ? existing.father_name : newFatherName;
    const finalDob = existing?.date_of_birth ? existing.date_of_birth : newDob;
    const finalDoe = existing?.date_of_enrollment ? existing.date_of_enrollment : newDoe;
    
    const finalCell = existing?.cell_number ? existing.cell_number : cleanPhone(row.cell_number);
    const finalCategory = existing?.category ? existing.category : clean(row.category);
    const finalPresentAddr = existing?.present_address ? existing.present_address : clean(row.present_address);
    const finalPermAddr = existing?.permanent_address ? existing.permanent_address : clean(row.permanent_address);
    const finalCity = existing?.city ? existing.city : clean(row.city);

    let finalStatus = existing?.status ?? 'inactive';
    const csvStatus = clean(row.status);
    if (csvStatus) {
      finalStatus = csvStatus;
    }

    const updateIfEmpty = (existingVal: any, newVal: any) => existingVal ? existingVal : clean(newVal);
    const updateIfEmptyDate = (existingVal: any, newVal: any) => existingVal ? existingVal : parseDateRobust(newVal);

    return {
      id: existing?.id,
      company_id: existing?.company_id ?? 'akss',
      name: finalName,
      father_name: finalFatherName,
      mother_name: updateIfEmpty(existing?.mother_name, row.mother_name),
      cnic,
      cnic_issue_date: updateIfEmptyDate(existing?.cnic_issue_date, row.cnic_issue_date),
      cnic_expiry_date: updateIfEmptyDate(existing?.cnic_expiry_date, row.cnic_expiry_date),
      cell_number: finalCell,
      alternate_cell: cleanPhone(updateIfEmpty(existing?.alternate_cell, row.alternate_cell)),
      k_no: updateIfEmpty(existing?.k_no, cleanKNo(row.k_no)),
      category: finalCategory,
      rank: updateIfEmpty(existing?.rank, row.rank),
      date_of_birth: finalDob,
      date_of_enrollment: finalDoe,
      joining_date: updateIfEmptyDate(existing?.joining_date, row.joining_date),
      status: finalStatus,
      blood_group: updateIfEmpty(existing?.blood_group, row.blood_group),
      marital_status: updateIfEmpty(existing?.marital_status, row.marital_status),
      religion: updateIfEmpty(existing?.religion, row.religion),
      education: updateIfEmpty(existing?.education, row.education),
      personnel_type: updateIfEmpty(existing?.personnel_type, row.personnel_type) ?? (String(finalCategory ?? '').toLowerCase() === 'supervisor' ? 'billable_site_supervisor' : 'security_guard'),
      present_address: finalPresentAddr,
      permanent_address: finalPermAddr,
      city: finalCity,
      district: updateIfEmpty(existing?.district, row.district),
      province: updateIfEmpty(existing?.province, row.province),
      ethnicity: updateIfEmpty(existing?.ethnicity, row.ethnicity),
      emergency_contact_name: updateIfEmpty(existing?.emergency_contact_name, row.emergency_contact_name),
      emergency_contact_number: cleanPhone(updateIfEmpty(existing?.emergency_contact_number, row.emergency_contact_number)),
      emergency_contact_relation: updateIfEmpty(existing?.emergency_contact_relation, row.emergency_contact_relation),
      bank_name: updateIfEmpty(existing?.bank_name, row.bank_name),
      bank_account_no: updateIfEmpty(existing?.bank_account_no, row.bank_account_no),
      bank_iban: updateIfEmpty(existing?.bank_iban, row.bank_iban),
      bank_branch: updateIfEmpty(existing?.bank_branch, row.bank_branch),
      police_verification_status: updateIfEmpty(existing?.police_verification_status, row.police_verification_status),
      cro_verification_status: updateIfEmpty(existing?.cro_verification_status, row.cro_verification_status),
      medical_status: updateIfEmpty(existing?.medical_status, row.medical_status),
      fingerprinting_status: updateIfEmpty(existing?.fingerprinting_status, row.fingerprinting_status),
      biometric_status: updateIfEmpty(existing?.biometric_status, row.biometric_status),
      license_no: updateIfEmpty(existing?.license_no, row.license_no),
      license_expiry: updateIfEmptyDate(existing?.license_expiry, row.license_expiry),
      weapon_qualified: existing?.weapon_qualified ? existing.weapon_qualified : (clean(row.weapon_qualified) === 'true' || clean(row.weapon_qualified) === 'Yes' ? true : false),
      weapon_category: updateIfEmpty(existing?.weapon_category, row.weapon_category),
      uniform_status: updateIfEmpty(existing?.uniform_status, row.uniform_status),
      deployment_status: updateIfEmpty(existing?.deployment_status, row.deployment_status),
      shift_preference: updateIfEmpty(existing?.shift_preference, row.shift_preference),
      source_flag: 'bulk_import',
      human_review_required: existing ? existing.human_review_required : (!cnic || !finalDoe)
    };
  });

  let successCount = 0;
  let batchErrors: any[] = [];

  // Deduplicate payload by CNIC (keep the last occurrence) to prevent unique constraint batch failures
  const deduplicatedPayload = Object.values(
    payload.reduce((acc: any, row: any) => {
      if (row.cnic) {
        acc[row.cnic] = row;
      } else {
        // If no CNIC, just push it with a random key so it fails validation gracefully later
        acc[Math.random().toString()] = row;
      }
      return acc;
    }, {})
  );

  const validPayload = deduplicatedPayload.filter((row: any, index: number) => {
    if (!row.name || !row.cnic) {
      batchErrors.push({ phase: 'validation', batchIndex: index, error: `Row ${index + 1} skipped: Missing or invalid Name or CNIC (must be 13 digits).` });
      return false;
    }
    return true;
  });

  if (validPayload.length > 0) {
    const toUpdate = validPayload.filter((p: any) => p.id);
    const toInsert = validPayload.filter((p: any) => !p.id);

    const batchSize = 500;
    
    // Process inserts
    for (let i = 0; i < toInsert.length; i += batchSize) {
      const batch = toInsert.slice(i, i + batchSize);
      const { error } = await (supabase as any).from('guards').insert(batch);
      if (error) {
        batchErrors.push({ phase: 'insert', batchIndex: i, error: error.message });
      } else {
        successCount += batch.length;
      }
    }
    
    // Process updates
    for (let i = 0; i < toUpdate.length; i += batchSize) {
      const batch = toUpdate.slice(i, i + batchSize);
      const { error } = await (supabase as any).from('guards').upsert(batch, { onConflict: 'id' });
      if (error) {
        batchErrors.push({ phase: 'update', batchIndex: i, error: error.message });
      } else {
        successCount += batch.length;
      }
    }
  }

  revalidatePath('/guards');
  await invalidateGuardOperationalCaches();
  
  if (batchErrors.length > 0) {
    return { success: false, errors: batchErrors, successCount };
  }
  
  return { success: true, successCount };
}

async function getUserId(supabase: ReturnType<typeof createClient>) {
  const { data: { user } } = await supabase.auth.getUser();
  return user?.id ?? null;
}

export async function quickAddGuardNote(formData: FormData) {
  const guardId = clean(formData.get('guard_id'));
  const note = clean(formData.get('note'));
  if (!guardId || !note) throw new Error('Guard and note are required');
  const supabase = createClient();
  const userId = await getUserId(supabase);
  const { data: existing, error: readError } = await (supabase as any).from('guards').select('notes').eq('id', guardId).maybeSingle();
  if (readError) throw new Error(readError.message);
  const nextNotes = [existing?.notes, `[${new Date().toISOString()}] ${note}`].filter(Boolean).join('\n');
  const { error } = await (supabase as any).from('guards').update({ notes: nextNotes, human_review_required: true }).eq('id', guardId);
  if (error) throw new Error(error.message);
  await writeActivityLog({ action: 'guard_quick_note', actor_id: userId, entity_type: 'guard', entity_id: guardId, details: { note } });
  revalidatePath('/guards');
  await invalidateGuardOperationalCaches();
  revalidatePath(`/guards/${guardId}`);
}

export async function quickMarkGuardInactive(formData: FormData) {
  const guardId = clean(formData.get('guard_id'));
  const reason = clean(formData.get('reason')) ?? 'Marked inactive from guard quick action';
  if (!guardId) throw new Error('Guard is required');
  const supabase = createClient();
  const userId = await getUserId(supabase);
  const { error } = await (supabase as any).from('guards').update({
    status: 'inactive',
    status_reason: reason,
    status_source: 'manual_quick_action',
    status_updated_at: new Date().toISOString(),
    status_updated_by: userId,
    human_review_required: true,
  }).eq('id', guardId);
  if (error) throw new Error(error.message);
  await writeActivityLog({ action: 'guard_mark_inactive', actor_id: userId, entity_type: 'guard', entity_id: guardId, details: { reason } });
  revalidatePath('/guards');
  await invalidateGuardOperationalCaches();
  revalidatePath(`/guards/${guardId}`);
}

export async function quickCreateVerification(formData: FormData) {
  const guardId = clean(formData.get('guard_id'));
  const status = clean(formData.get('status')) ?? 'pending_review';
  const croStatus = clean(formData.get('cro_status')) ?? status;
  const notes = clean(formData.get('notes'));
  if (!guardId) throw new Error('Guard is required');
  const supabase = createClient();
  const userId = await getUserId(supabase);
  const { data: guard } = await (supabase as any).from('guards').select('cnic,cell_number').eq('id', guardId).maybeSingle();
  const { error } = await (supabase as any).from('verifications').insert({
    guard_id: guardId,
    cnic: guard?.cnic ?? null,
    cell_number: guard?.cell_number ?? null,
    cro_status: croStatus,
    status,
    verified_on: getAkssBusinessDate(),
    notes,
    source_flag: 'manual_entry',
    human_review_required: true,
    raw_payload: { source: 'guard_quick_action', created_by: userId },
  });
  if (error) throw new Error(error.message);
  await writeActivityLog({ action: 'guard_quick_verification', actor_id: userId, entity_type: 'guard', entity_id: guardId, details: { status, cro_status: croStatus, notes } });
  revalidatePath('/guards');
  await invalidateGuardOperationalCaches();
  revalidatePath(`/guards/${guardId}`);
  revalidatePath('/verifications');
}

const LIVE_ENROLLMENT_STATES = new Set(['pending_review','needs_review','pending_enroller_review','pending_operations_review','returned']);

function enrollmentUpdateFields(payload: any, cnicDigits: string) {
  return {
    name: String(payload.name ?? '').trim(),
    father_name: String(payload.father_name ?? '').trim(),
    mother_name: payload.mother_name || null,
    cnic: `${cnicDigits.slice(0, 5)}-${cnicDigits.slice(5, 12)}-${cnicDigits.slice(12)}`,
    cnic_normalized: cnicDigits,
    cnic_raw: payload.cnic,
    cnic_issue_date: payload.cnic_issue_date || null,
    cnic_expiry_date: payload.cnic_expiry_date || null,
    date_of_birth: payload.date_of_birth || null,
    date_of_enrollment: payload.date_of_enrollment || null,
    joining_date: payload.joining_date || null,
    category: payload.category || null,
    personnel_type: payload.personnel_type || 'security_guard',
    rank: payload.rank || null,
    education: payload.education || null,
    cell_number: payload.cell_number,
    alternate_cell: payload.alternate_cell || null,
    emergency_contact_name: payload.emergency_contact_name || null,
    emergency_contact_number: payload.emergency_contact_number || null,
    emergency_contact_relation: payload.emergency_contact_relation || null,
    present_address: payload.present_address || null,
    permanent_address: payload.permanent_address,
    city: payload.city,
    district: payload.district || null,
    province: payload.province || null,
    ethnicity: payload.ethnicity || null,
    police_station: payload.police_station || null,
    bank_name: payload.bank_name || null,
    bank_account_no: payload.bank_account_no || null,
    bank_iban: payload.bank_iban || null,
    bank_branch: payload.bank_branch || null,
    police_verification_status: payload.police_verification_status || null,
    cro_verification_status: payload.cro_verification_status || null,
    cro_verification_date: payload.cro_verification_date || null,
    fingerprinting_status: payload.fingerprinting_status || null,
    apsaa_training_status: payload.apsaa_training_status || null,
    biometric_status: payload.biometric_status || null,
    authority_letter_status: payload.authority_letter_status || null,
    medical_status: payload.medical_status || null,
    certifications_status: payload.certifications_status || null,
    uniform_status: payload.uniform_status || null,
    license_status: payload.license_status || null,
    license_no: payload.license_no || null,
    license_expiry: payload.license_expiry || null,
    weapon_qualified: Boolean(payload.weapon_qualified),
    weapon_category: payload.weapon_qualified ? payload.weapon_category || null : null,
    past_employment_history: payload.past_employment_history || null,
    shift_preference: payload.shift_preference || null,
    guard_id_card_issued: Boolean(payload.guard_id_card_issued),
    reference_by: payload.reference_by || null,
    employee_reference: payload.employee_reference || null,
    notes: payload.notes || null,
  };
}

export async function updateGuardEnrollmentWizardAction(guardId: string, payload: any) {
  const supabase = createClient();
  let actor: Awaited<ReturnType<typeof requireGuardEnrollmentActor>>;
  try {
    actor = await requireGuardEnrollmentActor(supabase);
  } catch (error: any) {
    return { success: false, error: error?.message ?? 'Guard enrollment permission required' };
  }

  const id = String(guardId ?? '').trim();
  const name = String(payload.name ?? '').trim();
  const fatherName = String(payload.father_name ?? '').trim();
  const cnicDigits = String(payload.cnic ?? '').replace(/\D/g, '');
  const kNo = Number(String(payload.k_no ?? '').replace(/\D/g, ''));
  const phoneDigits = String(payload.cell_number ?? '').replace(/\D/g, '');

  if (!id) return { success: false, error: 'Guard is required' };
  if (!name || !fatherName) return { success: false, error: 'Name and father name are required' };
  if (!Number.isInteger(kNo) || kNo <= 0) return { success: false, error: 'K-No must be a positive number' };
  if (!isEnrollmentCnic(payload.cnic)) return { success: false, error: 'Enter a valid CNIC with 13 digits or in 00000-0000000-0 format.' };
  if (phoneDigits && !(phoneDigits.length === 12 && phoneDigits.startsWith('923'))) return { success: false, error: 'Mobile number is optional, but if given it must be a valid Pakistani number (03xx xxxxxxx)' };
  if (!String(payload.permanent_address ?? '').trim() || !String(payload.city ?? '').trim() || !String(payload.district ?? '').trim() || !String(payload.province ?? '').trim()) {
    return { success: false, error: 'Permanent address, city, district, and province are required' };
  }

  try {
    const admin = createAdminClient() as any;
    const cnicDocumentIds = await validateEnrollmentCnicDocuments(admin, actor.userId, id, payload);
    const { data: existing, error: existingError } = await admin
      .from('guards')
      .select('id,company_id,created_by,supervisor_id,enrollment_review_status,name,k_no')
      .eq('id', id)
      .eq('company_id', actor.companyId)
      .maybeSingle();
    if (existingError || !existing) throw new Error(existingError?.message ?? 'Enrollment record not found');
    if (!LIVE_ENROLLMENT_STATES.has(String(existing.enrollment_review_status ?? ''))) {
      throw new Error('Only an active enrollment case can be corrected here');
    }
    if (actor.role === 'supervisor' && existing.created_by !== actor.userId && existing.supervisor_id !== actor.userId) {
      throw new Error('You can correct only Guards you submitted');
    }

    if (Number(existing.k_no) !== kNo) throw new Error('An existing K-No cannot be changed. Reload this enrollment.');
    const { data: duplicates, error: duplicateError } = await admin
      .from('guards')
      .select('id,k_no,name')
      .eq('company_id', actor.companyId)
      .or(`k_no.eq.${kNo},cnic_normalized.eq.${cnicDigits}`)
      .neq('id', id)
      .is('merged_into_guard_id', null)
      .limit(1);
    if (duplicateError) throw new Error(duplicateError.message);
    if (duplicates?.length) {
      throw new Error('Another profile already uses this CNIC or K-No. Check the register before continuing.');
    }

    const update = {
      ...enrollmentUpdateFields(payload, cnicDigits),
      enrollment_review_status: 'pending_enroller_review',
      enroller_review_status: 'pending',
      enroller_reviewed_by: null,
      enroller_reviewed_at: null,
      operations_review_status: 'pending',
      operations_reviewed_by: null,
      operations_reviewed_at: null,
      human_review_required: true,
      status_reason: 'Enrollment corrected; verification is pending.',
      status_source: 'enrollment_correction',
      status_updated_at: new Date().toISOString(),
      status_updated_by: actor.userId,
      updated_by: actor.userId,
      updated_at: new Date().toISOString(),
    };

    const { data: updated, error } = await admin.from('guards').update(update).eq('id', id)
      .eq('company_id', actor.companyId).eq('k_no', kNo).eq('enrollment_review_status', existing.enrollment_review_status)
      .select('id').maybeSingle();
    if (error) throw new Error(error.message);
    if (!updated) throw new Error('The enrollment stage changed. Reload the profile and try again.');
    await linkEnrollmentCnicDocuments(admin, actor.userId, id, cnicDocumentIds);

    await writeActivityLog({
      action: 'guard_enrollment_corrected',
      actor_id: actor.userId,
      entity_type: 'guard',
      entity_id: id,
      details: { previous_review_status: existing.enrollment_review_status, role: actor.role },
    });

    revalidatePath('/people/enrollment');
    revalidatePath('/guards/enrollment-review');
    revalidatePath(`/guards/${id}`);
    revalidatePath('/guards/new');
    revalidatePath('/deployments');
    return { success: true, guardId: id };
  } catch (error: any) {
    return { success: false, error: error?.message ?? 'Enrollment correction could not be saved' };
  }
}

export async function createGuardWizardAction(payload: any) {
  const supabase = createClient();
  let actor: { userId: string; role: string };
  try {
    actor = await requireGuardEnrollmentActor(supabase);
  } catch (error: any) {
    return { success: false, error: error?.message ?? 'Guard enrollment permission required' };
  }
  const userId = actor.userId;

  const result = await createGuardEnrollment(supabase as any, createAdminClient() as any, userId, payload);
  if (result.success) {
    revalidatePath('/people/enrollment');
    revalidatePath('/guards');
    await invalidateGuardOperationalCaches();
  }
  return result;
}


