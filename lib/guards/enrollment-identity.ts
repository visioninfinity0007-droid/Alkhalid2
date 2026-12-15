/** Accept digits or the printed CNIC format. Reject placeholders and malformed input. */
export function isEnrollmentCnic(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  const cnic = value.trim();
  return /^(?:[0-9]{13}|[0-9]{5}-[0-9]{7}-[0-9])$/.test(cnic) && !cnic.startsWith('00000');
}
