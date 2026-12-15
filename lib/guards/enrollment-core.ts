import { writeActivityLog } from '@/lib/server/activity-log';
import { isEnrollmentCnic } from '@/lib/guards/enrollment-identity';

export function enrollmentCnicDocumentIds(payload: any): string[] {
  const raw: unknown[] = Array.isArray(payload?.cnic_document_ids) ? payload.cnic_document_ids : [];
  const normalized = raw
    .map((value) => String(value ?? '').trim())
    .filter((value): value is string => value.length > 0);
  return Array.from(new Set<string>(normalized)).slice(0, 3);
}

export async function validateEnrollmentCnicDocuments(admin: any, actorId: string, guardId: string | null, payload: any) {
  const documentIds = enrollmentCnicDocumentIds(payload);
  if (!documentIds.length) return [] as string[];
  if (documentIds.length !== 2 || documentIds.some((id) => !/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(id))) {
    throw new Error('Both CNIC scan documents are required before they can be linked to the Guard');
  }

  const { data: documents, error: documentError } = await admin
    .from('documents')
    .select('id,document_type_key,uploaded_by,linked_record_type,linked_record_id')
    .in('id', documentIds)
    .eq('uploaded_by', actorId);
  if (documentError) throw new Error(documentError.message);
  if ((documents ?? []).length !== 2) throw new Error('CNIC scan documents are outside your enrollment scope');

  const types = new Set((documents ?? []).map((document: any) => String(document.document_type_key ?? '')));
  if (!types.has('guard_cnic_front') || !types.has('guard_cnic_back')) {
    throw new Error('CNIC scan documents must contain one front image and one back image');
  }
  if ((documents ?? []).some((document: any) => document.linked_record_id && (
    !guardId
    || document.linked_record_type !== 'guard'
    || String(document.linked_record_id) !== guardId
  ))) {
    throw new Error('One or more CNIC scan documents are already linked to another record');
  }
  return documentIds;
}

export async function linkEnrollmentCnicDocuments(admin: any, actorId: string, guardId: string, documentIds: string[]) {
  if (!documentIds.length) return;

  const { error: updateError } = await admin.from('documents').update({
    module_key: 'guards',
    category_key: 'identity',
    linked_record_type: 'guard',
    linked_record_id: guardId,
    entity_type: 'guard',
    entity_id: guardId,
    updated_by: actorId,
    updated_at: new Date().toISOString(),
  }).in('id', documentIds);
  if (updateError) throw new Error(updateError.message);

  const { data: existingLinks, error: existingLinkError } = await admin.from('document_links')
    .select('document_id')
    .in('document_id', documentIds)
    .eq('linked_record_type', 'guard')
    .eq('linked_record_id', guardId)
    .eq('relationship_type', 'proof');
  if (existingLinkError) throw new Error(existingLinkError.message);

  const linked = new Set((existingLinks ?? []).map((row: any) => String(row.document_id)));
  const missing = documentIds.filter((id) => !linked.has(id));
  if (missing.length) {
    const { error: linkError } = await admin.from('document_links').insert(
      missing.map((documentId) => ({
        document_id: documentId,
        linked_record_type: 'guard',
        linked_record_id: guardId,
        relationship_type: 'proof',
        created_by: actorId,
      })),
    );
    if (linkError) throw new Error(linkError.message);
  }
}

/**
 * Create a Guard enrollment exactly as the enrollment wizard does. `db` is the
 * acting user's client (RLS applies); `admin` is the service client used for
 * document validation and linking. Shared by the wizard and the role MCPs.
 */
export async function createGuardEnrollment(db: any, admin: any, userId: string, payload: any): Promise<{ success: true; guardId: string } | { success: false; error: string }> {
  const name = String(payload.name ?? '').trim();
  const fatherName = String(payload.father_name ?? '').trim();
  const cnicDigits = String(payload.cnic ?? '').replace(/\D/g, '');
  const kNo = Number(String(payload.k_no ?? '').replace(/\D/g, ''));
  if (!name || !fatherName) return { success: false, error: 'Name and father name are required' };
  if (!Number.isInteger(kNo) || kNo <= 0) {
    return { success: false, error: 'K-No must be a positive number' };
  }
  if (!isEnrollmentCnic(payload.cnic)) return { success: false, error: 'Enter a valid CNIC with 13 digits or in 00000-0000000-0 format.' };
  const phoneDigits = String(payload.cell_number ?? '').replace(/\D/g, '');
  // Mobile is optional (many guards join before sharing one); when given it must be valid.
  if (phoneDigits && !(phoneDigits.length === 12 && phoneDigits.startsWith('923'))) return { success: false, error: 'Mobile number is optional, but if given it must be a valid Pakistani number (03xx xxxxxxx)' };
  if (!String(payload.permanent_address ?? '').trim() || !String(payload.city ?? '').trim() || !String(payload.district ?? '').trim() || !String(payload.province ?? '').trim()) {
    return { success: false, error: 'Permanent address, city, district, and province are required' };
  }

  try {
    const cnicDocumentIds = await validateEnrollmentCnicDocuments(admin, userId, null, payload);
    const { data: duplicate, error: duplicateError } = await db
      .from('guards').select('id,k_no,name,cnic').or(`k_no.eq.${kNo},cnic_normalized.eq.${cnicDigits}`).is('merged_into_guard_id', null).limit(1).maybeSingle();
    if (duplicateError) throw duplicateError;
    if (duplicate) return { success: false, error: `Duplicate guard detected (${duplicate.name}, K-${duplicate.k_no})` };

    const { data: guardData, error: guardError } = await db.from('guards').insert({
      company_id: 'akss',
      k_no: kNo,
      name,
      father_name: fatherName,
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
      cell_number: phoneDigits ? payload.cell_number : null,
      alternate_cell: payload.alternate_cell,
      emergency_contact_name: payload.emergency_contact_name,
      emergency_contact_number: payload.emergency_contact_number,
      emergency_contact_relation: payload.emergency_contact_relation,
      present_address: payload.present_address,
      permanent_address: payload.permanent_address,
      city: payload.city,
      district: payload.district || null,
      province: payload.province || null,
      ethnicity: payload.ethnicity || null,
      police_station: payload.police_station || null,
      bank_name: payload.bank_name,
      bank_account_no: payload.bank_account_no,
      bank_iban: payload.bank_iban,
      bank_branch: payload.bank_branch,
      police_verification_status: payload.police_verification_status,
      cro_verification_status: payload.cro_verification_status || null,
      cro_verification_date: payload.cro_verification_date || null,
      fingerprinting_status: payload.fingerprinting_status || null,
      apsaa_training_status: payload.apsaa_training_status || null,
      biometric_status: payload.biometric_status || null,
      authority_letter_status: payload.authority_letter_status || null,
      medical_status: payload.medical_status,
      certifications_status: payload.certifications_status || null,
      uniform_status: payload.uniform_status || null,
      license_status: payload.license_status || null,
      license_no: payload.license_no || null,
      license_expiry: payload.license_expiry || null,
      weapon_qualified: Boolean(payload.weapon_qualified),
      weapon_category: payload.weapon_qualified ? payload.weapon_category || null : null,
      past_employment_history: payload.past_employment_history || null,
      deployment_status: payload.deployment_status || 'available',
      shift_preference: payload.shift_preference || null,
      guard_id_card_issued: Boolean(payload.guard_id_card_issued),
      reference_by: payload.reference_by,
      employee_reference: payload.employee_reference,
      status: payload.status || 'active',
      notes: payload.notes,
      source_flag: 'manual_entry',
      created_by: userId,
      updated_by: userId,
      human_review_required: !payload.police_verification_status || !payload.medical_status,
      is_master_profile: true,
      duplicate_status: 'master',
    }).select('id').single();

    if (guardError?.code === '23505') return {success:false,error:'This K-No or CNIC is occupied. Check the register before creating another profile.'};
    if (guardError) throw guardError;

    await linkEnrollmentCnicDocuments(admin, userId, String(guardData.id), cnicDocumentIds);

    // Log Activity
    await writeActivityLog({
      action: 'guard_created',
      actor_id: userId,
      entity_type: 'guard',
      entity_id: guardData.id,
      details: { k_no: kNo, name: payload.name },
    });

    return { success: true, guardId: String(guardData.id) };
  } catch (error: any) {
    return { success: false, error: error.message };
  }
}
