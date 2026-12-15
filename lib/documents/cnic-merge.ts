import { isEnrollmentCnic } from '../guards/enrollment-identity';
// Current CNICs print issue and expiry dates on the front; the back has none.
const FRONT_FIELDS = ['name','father_name','cnic','date_of_birth','gender','country_of_stay','identity_issue_date','cnic_issue_date','identity_expiry_date','cnic_expiry_date'] as const;
const BACK_FIELDS = ['cnic','present_address','permanent_address','identity_issue_date','cnic_issue_date'] as const;

export function mergeGuardCnicFields(documents: Array<{document_type_key?: string|null;fields?:Record<string,unknown>}>) {
  const identities = new Set(documents.map(d => String(d.fields?.cnic || d.fields?.cnic_number || '').replace(/\D/g, '')).filter(Boolean));
  if (identities.size > 1) return {};
  const merged: Record<string, unknown> = {};
  for (const document of documents) {
    const allowed = document.document_type_key === 'guard_cnic_front' ? FRONT_FIELDS : document.document_type_key === 'guard_cnic_back' ? BACK_FIELDS : [];
    for (const key of allowed) {
      const value = key === 'cnic' ? document.fields?.cnic || document.fields?.cnic_number : document.fields?.[key];
      if (key === 'cnic' && !isEnrollmentCnic(value)) continue;
      if (value !== undefined && value !== null && String(value).trim() !== '') merged[key] = value;
    }
  }
  return merged;
}
