export function parseRegisterNumber(value: unknown): number | null {
  const match = typeof value === 'string' && /^(?:K-?)?([0-9]{1,6})$/i.exec(value.trim());
  return match && Number(match[1]) > 0 ? Number(match[1]) : null;
}

export function protectedNumberHolder(holder: { status?: string | null; enrollment_review_status?: string | null }) {
  return ['inactive', 'discharged', 'suspended', 'terminated'].includes(String(holder.status).toLowerCase())
    || ['approved', 'rejected'].includes(String(holder.enrollment_review_status).toLowerCase());
}
