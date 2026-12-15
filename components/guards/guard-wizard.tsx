'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Card, CardContent, CardHeader, CardTitle, CardDescription, CardFooter } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { PhoneInput } from '@/components/ui/phone-input';
import { ArrowLeft, ArrowRight, User, MapPin, CheckCircle2, Save, Loader2, ShieldAlert, TriangleAlert } from 'lucide-react';
import { toast } from 'sonner';
import { createGuardWizardAction, updateGuardEnrollmentWizardAction } from '@/app/(dashboard)/guards/actions';
import { PAKISTAN_GEO, getCityOptions, getDistrictsForProvince, placeForCity, provinceForDistrict, validatePakistanPhone } from '@/lib/pakistan-geo';
import { placeFromAddress } from '@/lib/documents/place-from-address';
import { getAkssBusinessDate } from '@/lib/date/business-date';
import { InfoTip } from '@/components/shared/info-tip';
import { CnicScanPanel, type CnicScanResult } from '@/components/guards/cnic-scan-panel';

const STEPS = ['Personal Info', 'Contact & Address', 'Bank & References', 'Compliance & Ops', 'Review & Finish'];

function normalizeOcrDate(value: unknown) {
  const text = String(value ?? '').trim();
  if (!text) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
  const match = text.match(/^(\d{1,2})[.\/-](\d{1,2})[.\/-](\d{4})$/);
  if (!match) return '';
  const [, day, month, year] = match;
  return `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
}

// Form fields the CNIC scan can fill, with the OCR keys that feed each one.
const CNIC_SCAN_FIELDS: { field: string; label: string; step: number; sources: string[]; date?: boolean }[] = [
  { field: 'name', label: 'Full name', step: 0, sources: ['name'] },
  { field: 'father_name', label: "Father's name", step: 0, sources: ['father_name'] },
  { field: 'cnic', label: 'CNIC number', step: 0, sources: ['cnic'] },
  { field: 'date_of_birth', label: 'Date of birth', step: 0, sources: ['date_of_birth'], date: true },
  { field: 'cnic_issue_date', label: 'CNIC issue date', step: 0, sources: ['identity_issue_date', 'cnic_issue_date', 'date_of_issue'], date: true },
  { field: 'cnic_expiry_date', label: 'CNIC expiry date', step: 0, sources: ['identity_expiry_date', 'cnic_expiry_date', 'date_of_expiry'], date: true },
  { field: 'present_address', label: 'Present address', step: 1, sources: ['present_address'] },
  { field: 'permanent_address', label: 'Permanent address', step: 1, sources: ['permanent_address'] },
];

const CNIC_DRAFT_KEY = 'akss-guard-wizard-cnic-draft';

type ScanFieldState = { status: 'filled' | 'conflict' | 'missing' | 'edited'; cardValue?: string };

export function GuardWizard({
  initialKno = '',
  returnTo = '/dashboard',
  existingGuardId = null,
  initialData = null,
  canOpenReview = false,
}: {
  initialKno?: string;
  returnTo?: string;
  existingGuardId?: string | null;
  initialData?: Record<string, any> | null;
  /** Continue on the document review page after a scan (office and field roles). */
  canOpenReview?: boolean;
}) {
  const router = useRouter();
  const [currentStep, setCurrentStep] = useState(0);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [cnicDocumentIds, setCnicDocumentIds] = useState<string[]>([]);
  const [scanFields, setScanFields] = useState<Record<string, ScanFieldState> | null>(null);
  const [scanNeedsReview, setScanNeedsReview] = useState(false);
  const safeInitialData = Object.fromEntries(
    Object.entries(initialData ?? {}).map(([key, value]) => [
      key,
      key === 'weapon_qualified' || key === 'guard_id_card_issued'
        ? Boolean(value)
        : value == null
          ? ''
          : String(value),
    ]),
  );

  const [formData, setFormData] = useState({
    name: '',
    father_name: '',
    mother_name: '',
    cnic: '',
    cnic_issue_date: '',
    cnic_expiry_date: '',
    date_of_birth: '',
    blood_group: '',
    marital_status: '',
    religion: '',
    education: '',
    category: '',
    personnel_type: 'security_guard',
    rank: '',
    date_of_enrollment: getAkssBusinessDate(),
    joining_date: '',
    cell_number: '',
    alternate_cell: '',
    emergency_contact_name: '',
    emergency_contact_number: '',
    emergency_contact_relation: '',
    present_address: '',
    permanent_address: '',
    city: '',
    district: '',
    province: '',
    ethnicity: '',
    police_station: '',
    bank_name: '',
    bank_account_no: '',
    bank_iban: '',
    bank_branch: '',
    reference_by: '',
    employee_reference: '',
    police_verification_status: '',
    cro_verification_status: '',
    cro_verification_date: '',
    fingerprinting_status: '',
    apsaa_training_status: '',
    biometric_status: '',
    authority_letter_status: '',
    medical_status: '',
    certifications_status: '',
    uniform_status: '',
    license_status: '',
    license_no: '',
    license_expiry: '',
    weapon_category: '',
    past_employment_history: '',
    deployment_status: 'available',
    shift_preference: '',
    status: 'active',
    notes: '',
    ...safeInitialData,
    k_no: initialData?.k_no != null ? String(initialData.k_no) : initialKno,
    weapon_qualified: Boolean(initialData?.weapon_qualified ?? false),
    guard_id_card_issued: Boolean(initialData?.guard_id_card_issued ?? false),
  });

  // Province → district → city. A saved value that is not on the list (older records) stays selectable.
  const provinceOptions = PAKISTAN_GEO.map((province) => province.name);
  const districtOptions = formData.province ? getDistrictsForProvince(formData.province) : [];
  const cityOptions = getCityOptions(formData.province, formData.district);
  const savedProvince = formData.province && !provinceOptions.includes(formData.province) ? formData.province : '';
  const savedDistrict = formData.district && !districtOptions.includes(formData.district) ? formData.district : '';

  const changeProvince = (province: string) => setFormData((previous) => ({
    ...previous,
    province,
    // Keep the district only if it belongs to the new province.
    district: getDistrictsForProvince(province).includes(previous.district) ? previous.district : '',
  }));

  const changeDistrict = (district: string) => setFormData((previous) => ({
    ...previous,
    district,
    province: previous.province || provinceForDistrict(district) || '',
  }));

  // Typing or picking a listed town fills an empty district / province.
  const completeFromCity = () => {
    const place = placeForCity(formData.city);
    if (!place) return;
    setFormData((previous) => ({
      ...previous,
      district: previous.district || place.district,
      province: previous.province || place.province,
    }));
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    const { name, value } = e.target;
    setFormData(prev => ({ ...prev, [name]: value }));
    // Once someone edits a scanned field it is theirs; drop the "from card" marker.
    setScanFields(prev => (prev?.[name] && prev[name].status !== 'missing' ? { ...prev, [name]: { status: 'edited' } } : prev));
  };

  const applyCnicScan = ({ fields, needsReview, documentIds }: CnicScanResult) => {
    setCnicDocumentIds(documentIds);
    if (!Object.keys(fields).length) return;
    const states: Record<string, ScanFieldState> = {};
    const updates: Record<string, string> = {};
    for (const item of CNIC_SCAN_FIELDS) {
      const raw = item.sources.map((key) => fields[key]).find((value) => value != null && String(value).trim() !== '');
      const cardValue = raw == null ? '' : item.date ? normalizeOcrDate(raw) : String(raw).trim();
      const current = String((formData as Record<string, unknown>)[item.field] ?? '').trim();
      if (!cardValue) states[item.field] = { status: 'missing' };
      else if (!current || current === cardValue) {
        updates[item.field] = cardValue;
        states[item.field] = { status: 'filled' };
      } else {
        // Never overwrite what the enroller typed; offer the card value instead.
        states[item.field] = { status: 'conflict', cardValue };
      }
    }
    // City / district / province from the card's addresses, only where the form is still empty.
    const place = placeFromAddress(updates.permanent_address ?? formData.permanent_address, updates.present_address ?? formData.present_address);
    const sameProvince = !formData.province.trim() || formData.province === place.province;
    if (place.district && !formData.district.trim() && sameProvince) updates.district = place.district;
    if (place.province && !formData.province.trim()) updates.province = place.province;
    if (place.city && !formData.city.trim() && sameProvince) updates.city = place.city;
    setFormData(prev => ({ ...prev, ...updates }));
    setScanFields(states);
    setScanNeedsReview(needsReview);
    const filled = Object.values(states).filter((state) => state.status === 'filled').length;
    if (canOpenReview && documentIds.length === 2 && Object.keys(fields).length > 0) {
      // Same review page as Documents > Scan Document. The half-filled
      // enrollment is kept and restored by "Continue enrollment".
      try {
        sessionStorage.setItem(CNIC_DRAFT_KEY, JSON.stringify({
          savedAt: Date.now(), existingGuardId,
          formData: { ...formData, ...updates },
          scanFields: states,
          scanNeedsReview: needsReview,
          cnicDocumentIds: documentIds,
          currentStep,
        }));
        const params = new URLSearchParams(window.location.search);
        params.set('resume', '1');
        const back = `${window.location.pathname}?${params.toString()}`;
        toast.success('CNIC read. Opening the review page', { description: 'Check both sides there, then press Continue enrollment.' });
        router.push(`/documents/${documentIds[0]}?pair=${documentIds[1]}&returnTo=${encodeURIComponent(back)}`);
        return;
      } catch {
        // Storage blocked: stay on the form with the fields filled in.
      }
    }
    if (!filled) toast.warning('No fields were filled automatically. Review the photos or enter the details manually.');
    else if (needsReview) toast.warning(`${filled} fields filled. Check them against the card`, { description: 'Some parts of the card were hard to read.' });
    else toast.success(`${filled} fields filled from the CNIC`, { description: 'Check them against the card before continuing.' });
  };

  const applyCardValue = (field: string) => {
    const cardValue = scanFields?.[field]?.cardValue;
    if (!cardValue) return;
    setFormData(prev => ({ ...prev, [field]: cardValue }));
    setScanFields(prev => (prev ? { ...prev, [field]: { status: 'filled' } } : prev));
  };

  const scanInputClass = (field: string) => {
    const state = scanFields?.[field]?.status;
    if (state === 'filled') return scanNeedsReview ? 'border-amber-400 bg-amber-50/60 dark:bg-amber-950/30' : 'border-emerald-400 bg-emerald-50/60 dark:bg-emerald-950/30';
    if (state === 'conflict') return 'border-amber-400';
    return '';
  };

  const scanTag = (field: string) => {
    const state = scanFields?.[field];
    if (!state || state.status === 'missing' || state.status === 'edited') return null;
    if (state.status === 'conflict') {
      return (
        <button type="button" onClick={() => applyCardValue(field)} className="ml-2 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-900 hover:bg-amber-200 dark:bg-amber-900/50 dark:text-amber-100">
          Card shows {state.cardValue} · use it
        </button>
      );
    }
    return <span className="ml-2 rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-medium text-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-200">From card</span>;
  };

  const cnicExpired = Boolean(formData.cnic_expiry_date) && formData.cnic_expiry_date < getAkssBusinessDate();

  useEffect(() => {
    // Returning from the review page: restore the enrollment and pick up any
    // corrections the reviewer saved on the CNIC documents.
    if (new URLSearchParams(window.location.search).get('resume') !== '1') return;
    let draft: any = null;
    try {
      draft = JSON.parse(sessionStorage.getItem(CNIC_DRAFT_KEY) ?? 'null');
      sessionStorage.removeItem(CNIC_DRAFT_KEY);
    } catch {
      draft = null;
    }
    if (!draft || (draft.existingGuardId ?? null) !== (existingGuardId ?? null) || Date.now() - Number(draft.savedAt ?? 0) > 6 * 60 * 60 * 1000) return;
    const restoredForm = draft.formData ?? {};
    const restoredStates: Record<string, ScanFieldState> = draft.scanFields ?? {};
    const ids: string[] = Array.isArray(draft.cnicDocumentIds) ? draft.cnicDocumentIds : [];
    setFormData(prev => ({ ...prev, ...restoredForm }));
    setScanFields(restoredStates);
    setScanNeedsReview(Boolean(draft.scanNeedsReview));
    if (ids.length === 2) setCnicDocumentIds(ids);
    if (typeof draft.currentStep === 'number') setCurrentStep(draft.currentStep);
    if (ids.length !== 2) return;
    fetch(`/api/ocr/status?documents=${encodeURIComponent(ids.join(','))}`, { cache: 'no-store' })
      .then((response) => (response.ok ? response.json() : null))
      .then((status) => {
        const reviewed = status?.combinedFields ?? {};
        const corrections: Record<string, string> = {};
        for (const item of CNIC_SCAN_FIELDS) {
          if (restoredStates[item.field]?.status !== 'filled' && restoredStates[item.field]?.status !== 'missing') continue;
          const raw = item.sources.map((key) => reviewed[key]).find((value: unknown) => value != null && String(value).trim() !== '');
          const value = raw == null ? '' : item.date ? normalizeOcrDate(raw) : String(raw).trim();
          if (value && value !== String(restoredForm[item.field] ?? '').trim()) corrections[item.field] = value;
        }
        if (!Object.keys(corrections).length) return;
        setFormData(prev => ({ ...prev, ...corrections }));
        setScanFields(prev => {
          const next = { ...(prev ?? {}) };
          for (const field of Object.keys(corrections)) next[field] = { status: 'filled' };
          return next;
        });
        toast.success(`${Object.keys(corrections).length} reviewed correction(s) applied from the review page`);
      })
      .catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- run once on mount
  }, []);

  const handleNext = async () => {
    if (currentStep === 0) {
      const cnicDigits = formData.cnic.replace(/\D/g, '');
      if (!formData.name.trim() || !formData.cnic.trim() || !formData.father_name.trim() || !formData.k_no) {
        toast.error('Validation Error', { description: 'K-No, name, father name, and CNIC are required.' });
        return;
      }
      if (cnicDigits.length !== 13) {
        toast.error('Validation Error', { description: 'CNIC must contain exactly 13 digits.' });
        return;
      }
      // Check for duplicates
      try {
        setIsSubmitting(true);
        const duplicateCheckPayload: any = { cnic: formData.cnic };
        if (formData.k_no) duplicateCheckPayload.k_no = formData.k_no;
        if (existingGuardId) duplicateCheckPayload.exclude_guard_id = existingGuardId;
        
        const res = await fetch('/api/guards/check-duplicate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(duplicateCheckPayload)
        });
        const json = await res.json().catch(() => null);
        setIsSubmitting(false);
        if (!res.ok || !json) {
          toast.error('Duplicate check unavailable', { description: json?.error || 'Enrollment cannot continue until identity verification succeeds.' });
          return;
        }
        if (json.duplicates && json.duplicates.length > 0) {
          const occupied = json.duplicates.some((row: { numberTaken: boolean }) => row.numberTaken);
          toast.error(occupied ? 'K-No already assigned' : 'CNIC already registered', { description: occupied ? 'Check this K-No in the Enrollment Queue against the paper register. Inactive profiles can still hold a number.' : 'Check the existing Guard profile before enrolling this person again.' });
          return;
        }
      } catch (err) {
        setIsSubmitting(false);
        console.error('Duplicate check failed', err);
        toast.error('Duplicate check unavailable', { description: 'Enrollment cannot continue until identity verification succeeds.' });
        return;
      }
    }
    if (currentStep === 1) {
      // Mobile is optional; only a number that was typed must be valid.
      const phone = validatePakistanPhone(formData.cell_number);
      if (formData.cell_number.replace(/\D/g, '').length > 2 && !phone.valid) {
        toast.error('Validation Error', { description: phone.error || 'Enter a valid Pakistani mobile number, or leave it empty.' });
        return;
      }
      if (!formData.permanent_address.trim() || !formData.city.trim() || !formData.district.trim() || !formData.province.trim()) {
        toast.error('Validation Error', { description: 'Permanent address, city, district, and province are required.' });
        return;
      }
    }
    if (currentStep < STEPS.length - 1) {
      setCurrentStep(prev => prev + 1);
    }
  };

  const handleBack = () => {
    if (currentStep > 0) {
      setCurrentStep(prev => prev - 1);
    } else {
      router.push(returnTo);
    }
  };

  const handleSubmit = async () => {
    setIsSubmitting(true);
    try {
      const payload = { ...formData, cnic_document_ids: cnicDocumentIds };
      const result = existingGuardId
        ? await updateGuardEnrollmentWizardAction(existingGuardId, payload)
        : await createGuardWizardAction(payload);
      if (result.success) {
        toast.success(existingGuardId ? 'Enrollment corrections saved' : 'Guard added and deployable', {
          description: existingGuardId
            ? 'The case is back in the verification queue. The Guard remains deployable unless rejected.'
            : 'The Guard can be deployed immediately while enrollment verification continues. Rejection will stop deployment and pay from the rejection date.',
        });
        router.push(returnTo);
      } else {
        toast.error('Error', { description: result.error });
      }
    } catch (err: any) {
      toast.error('Error', { description: err.message || 'Failed to create guard.' });
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="max-w-4xl mx-auto">
      {/* Stepper */}
      <div className="flex items-center justify-between mb-8">
        {STEPS.map((step, index) => (
          <div key={step} className="flex flex-col items-center relative z-10">
            <div className={`w-10 h-10 rounded-full flex items-center justify-center font-semibold text-sm border-2 ${
              index < currentStep ? 'bg-primary text-primary-foreground border-primary' :
              index === currentStep ? 'bg-background text-primary border-primary' :
              'bg-muted text-muted-foreground border-muted'
            }`}>
              {index < currentStep ? <CheckCircle2 className="w-5 h-5" /> : index + 1}
            </div>
            <span className={`mt-2 text-xs font-medium ${index <= currentStep ? 'text-primary' : 'text-muted-foreground'}`}>
              {step}
            </span>
            {index < STEPS.length - 1 && (
              <div className={`absolute top-5 left-10 w-full h-0.5 -z-10 ${
                index < currentStep ? 'bg-primary' : 'bg-muted'
              }`} style={{ width: 'calc(100% + 4rem)' }} />
            )}
          </div>
        ))}
      </div>

      <Card className="min-h-[400px] flex flex-col shadow-sm">
        <CardHeader>
          <CardTitle className="text-xl">{existingGuardId && currentStep === STEPS.length - 1 ? 'Review Corrections' : STEPS[currentStep]}</CardTitle>
          <CardDescription>
            {currentStep === 0 && "Enter the guard's official identification details."}
            {currentStep === 1 && "Where does the guard currently live and how to reach them?"}
            {currentStep === 2 && "Payroll and background check references."}
            {currentStep === 3 && "Compliance verification and operational parameters."}
            {currentStep === 4 && (existingGuardId ? "Review the corrected details. Saving returns the case to verification without blocking deployment." : "Review the details. Once saved, this Guard becomes immediately available for deployment while verification continues.")}
          </CardDescription>
        </CardHeader>
        
        <CardContent className="flex-1">
          {currentStep === 0 && (
            <div className="space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500">
              
              <CnicScanPanel onResult={applyCnicScan} />

              {scanFields ? (
                <div className="rounded-lg border bg-background p-4" aria-live="polite">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-sm font-medium">What the card filled</p>
                    <p className="text-xs text-muted-foreground">Compare every highlighted field with the card before you continue.</p>
                  </div>
                  <ul className="mt-3 grid grid-cols-1 gap-x-6 gap-y-1.5 text-xs sm:grid-cols-2">
                    {CNIC_SCAN_FIELDS.map((item) => {
                      const state = scanFields[item.field]?.status ?? 'missing';
                      const tone = state === 'filled' ? (scanNeedsReview ? 'text-amber-700 dark:text-amber-300' : 'text-emerald-700 dark:text-emerald-300')
                        : state === 'conflict' ? 'text-amber-700 dark:text-amber-300'
                        : state === 'edited' ? 'text-foreground' : 'text-muted-foreground';
                      const text = state === 'filled' ? (scanNeedsReview ? 'Filled, please check' : 'Filled')
                        : state === 'conflict' ? 'Differs from what you typed'
                        : state === 'edited' ? 'Edited by you' : 'Not read, type it';
                      return (
                        <li key={item.field} className="flex items-center justify-between gap-3 border-b border-dashed py-1 last:border-0">
                          <span>{item.label}{item.step === 1 ? <span className="text-muted-foreground"> (next step)</span> : null}</span>
                          <span className={`font-medium ${tone}`}>{text}</span>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              ) : null}

              {cnicExpired ? (
                <div className="flex gap-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-200" role="alert">
                  <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>This CNIC expired on {formData.cnic_expiry_date}. Ask the guard for a renewed card or NADRA token before deployment.</span>
                </div>
              ) : null}

              {/* Form Fields */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-1.5"><Label htmlFor="guard-k-no">K-No (Guard ID) *</Label><Input id="guard-k-no" readOnly={Boolean(existingGuardId)} name="k_no" type="number" min="1" value={formData.k_no} onChange={handleChange} placeholder="e.g. 10452" required /></div>
                <div className="space-y-1.5"><Label htmlFor="guard-name">Full Name *{scanTag('name')}</Label><Input id="guard-name" name="name" className={scanInputClass('name')} value={formData.name} onChange={handleChange} placeholder="e.g. Muhammad Ali" required /></div>
                <div className="space-y-1.5"><Label htmlFor="guard-father-name">Father&apos;s Name *{scanTag('father_name')}</Label><Input id="guard-father-name" name="father_name" className={scanInputClass('father_name')} value={formData.father_name} onChange={handleChange} required /></div>
                <div className="space-y-1.5"><Label>Mother&apos;s Name</Label><Input name="mother_name" value={formData.mother_name} onChange={handleChange} /></div>
                <div className="space-y-1.5"><Label htmlFor="guard-cnic">CNIC Number *{scanTag('cnic')}</Label><Input id="guard-cnic" name="cnic" className={scanInputClass('cnic')} value={formData.cnic} onChange={handleChange} placeholder="42101-0000000-0" inputMode="numeric" required /></div>
                <div className="space-y-1.5"><Label>CNIC Issue Date{scanTag('cnic_issue_date')}</Label><Input type="date" name="cnic_issue_date" className={scanInputClass('cnic_issue_date')} value={formData.cnic_issue_date} onChange={handleChange} /></div>
                <div className="space-y-1.5"><Label>CNIC Expiry Date{scanTag('cnic_expiry_date')}</Label><Input type="date" name="cnic_expiry_date" className={scanInputClass('cnic_expiry_date')} value={formData.cnic_expiry_date} onChange={handleChange} /></div>
                <div className="space-y-1.5"><Label>Date of Birth{scanTag('date_of_birth')}</Label><Input type="date" name="date_of_birth" className={scanInputClass('date_of_birth')} value={formData.date_of_birth} onChange={handleChange} /></div>
                <div className="space-y-1.5"><Label>Date of Enrollment</Label><Input type="date" name="date_of_enrollment" value={formData.date_of_enrollment} onChange={handleChange} /></div>
                <div className="space-y-1.5"><Label>Joining Date</Label><Input type="date" name="joining_date" value={formData.joining_date} onChange={handleChange} /></div>
                
                <div className="space-y-1.5"><Label>Blood Group</Label>
                  <select name="blood_group" value={formData.blood_group} onChange={handleChange} className="h-10 w-full rounded-md border bg-background px-3 text-sm">
                    <option value="">Select...</option>
                    {['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'].map(bg => <option key={bg} value={bg}>{bg}</option>)}
                  </select>
                </div>
                <div className="space-y-1.5"><Label>Marital Status</Label>
                  <select name="marital_status" value={formData.marital_status} onChange={handleChange} className="h-10 w-full rounded-md border bg-background px-3 text-sm">
                    <option value="">Select...</option>
                    {['single', 'married', 'divorced', 'widowed'].map(s => <option key={s} value={s}>{s}</option>)}
                  </select>
                </div>
                <div className="space-y-1.5"><Label>Religion</Label>
                  <select name="religion" value={formData.religion} onChange={handleChange} className="h-10 w-full rounded-md border bg-background px-3 text-sm">
                    <option value="">Select...</option>
                    {['islam', 'christianity', 'hinduism', 'other'].map(r => <option key={r} value={r}>{r}</option>)}
                  </select>
                </div>
                <div className="space-y-1.5"><Label>Education</Label><Input name="education" value={formData.education} onChange={handleChange} placeholder="e.g. Matric" /></div>

                <div className="space-y-1.5"><Label>Category</Label>
                  <select name="category" value={formData.category} onChange={handleChange} className="h-10 w-full rounded-md border bg-background px-3 text-sm">
                    <option value="">Select Category...</option>
                    <option value="Ex-Army">Ex-Army</option>
                    <option value="Civilian">Civilian</option>
                  </select>
                </div>
                <div className="space-y-1.5"><Label className="flex items-center gap-1">Personnel Type<InfoTip text="Security Guards and billable site supervisors are client-deployable. Internal supervisors manage operational teams and are not client-billable." /></Label><select name="personnel_type" value={formData.personnel_type} onChange={handleChange} className="h-10 w-full rounded-md border bg-background px-3 text-sm"><option value="security_guard">Security Guard</option><option value="billable_site_supervisor">Billable Site Supervisor</option><option value="internal_supervisor">Internal Operational Supervisor</option></select></div>
                <div className="space-y-1.5"><Label>Rank</Label><Input name="rank" value={formData.rank} onChange={handleChange} placeholder="Military/service rank if applicable" /></div>
              </div>
            </div>
          )}

          {currentStep === 1 && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 animate-in fade-in slide-in-from-bottom-4 duration-500">
              <div className="space-y-1.5"><Label htmlFor="guard-cell">Primary Cell Number (optional)</Label><PhoneInput id="guard-cell" name="cell_number" value={formData.cell_number} onChange={(v) => setFormData(p => ({ ...p, cell_number: v }))} /></div>
              <div className="space-y-1.5"><Label htmlFor="guard-alternate-cell">Alternate Number</Label><PhoneInput id="guard-alternate-cell" name="alternate_cell" value={formData.alternate_cell} onChange={(v) => setFormData(p => ({ ...p, alternate_cell: v }))} /></div>
              <div className="space-y-1.5"><Label>Emergency Contact Name</Label><Input name="emergency_contact_name" value={formData.emergency_contact_name} onChange={handleChange} /></div>
              <div className="space-y-1.5"><Label htmlFor="guard-emergency-cell">Emergency Contact Number</Label><PhoneInput id="guard-emergency-cell" name="emergency_contact_number" value={formData.emergency_contact_number} onChange={(v) => setFormData(p => ({ ...p, emergency_contact_number: v }))} /></div>
              <div className="space-y-1.5"><Label>Emergency Contact Relation</Label><Input name="emergency_contact_relation" value={formData.emergency_contact_relation} onChange={handleChange} /></div>
              <div className="space-y-1.5 md:col-span-2"><Label>Present Address{scanTag('present_address')}</Label><Input name="present_address" dir="auto" className={scanInputClass('present_address')} value={formData.present_address} onChange={handleChange} /></div>
              <div className="space-y-1.5 md:col-span-2"><Label>Permanent Address *{scanTag('permanent_address')}</Label><Input name="permanent_address" dir="auto" className={scanInputClass('permanent_address')} required value={formData.permanent_address} onChange={handleChange} /></div>
              <div className="space-y-1.5"><Label htmlFor="guard-province">Province *</Label>
                <select id="guard-province" name="province" required value={formData.province} onChange={(event) => changeProvince(event.target.value)} className="h-10 w-full rounded-md border bg-background px-3 text-sm">
                  <option value="">Select province...</option>
                  {savedProvince ? <option value={savedProvince}>{savedProvince} (saved, not on list)</option> : null}
                  {provinceOptions.map((province) => <option key={province} value={province}>{province}</option>)}
                </select>
              </div>
              <div className="space-y-1.5"><Label htmlFor="guard-district">District *</Label>
                <select id="guard-district" name="district" required value={formData.district} onChange={(event) => changeDistrict(event.target.value)} disabled={!formData.province} className="h-10 w-full rounded-md border bg-background px-3 text-sm">
                  <option value="">{formData.province ? 'Select district...' : 'Select province first'}</option>
                  {savedDistrict ? <option value={savedDistrict}>{savedDistrict} (saved, not on list)</option> : null}
                  {districtOptions.map((district) => <option key={district} value={district}>{district}</option>)}
                </select>
              </div>
              <div className="space-y-1.5"><Label htmlFor="guard-city">City / town *</Label>
                <Input id="guard-city" name="city" required list="guard-city-options" autoComplete="off" value={formData.city} onChange={handleChange} onBlur={completeFromCity} placeholder={formData.district ? 'Pick from the list or type the town' : 'e.g. Dadu'} />
                <datalist id="guard-city-options">{cityOptions.map((city) => <option key={city} value={city} />)}</datalist>
                <p className="text-xs text-muted-foreground">Not on the list? Type the town name.</p>
              </div>
              <div className="space-y-1.5"><Label>Ethnicity</Label><Input name="ethnicity" value={formData.ethnicity} onChange={handleChange} /></div>
              <div className="space-y-1.5"><Label>Police Station</Label><Input name="police_station" value={formData.police_station} onChange={handleChange} /></div>
            </div>
          )}

          {currentStep === 2 && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 animate-in fade-in slide-in-from-bottom-4 duration-500">
              <div className="space-y-1.5"><Label>Bank Name</Label><Input name="bank_name" value={formData.bank_name} onChange={handleChange} placeholder="e.g. HBL" /></div>
              <div className="space-y-1.5"><Label>Bank Account Number</Label><Input name="bank_account_no" value={formData.bank_account_no} onChange={handleChange} placeholder="Optional" /></div>
              <div className="space-y-1.5"><Label>Bank IBAN</Label><Input name="bank_iban" value={formData.bank_iban} onChange={handleChange} placeholder="PK00..." /></div>
              <div className="space-y-1.5"><Label>Bank Branch</Label><Input name="bank_branch" value={formData.bank_branch} onChange={handleChange} /></div>
              <div className="space-y-1.5"><Label>Reference By (External)</Label><Input name="reference_by" value={formData.reference_by} onChange={handleChange} placeholder="Name of referee" /></div>
              <div className="space-y-1.5"><Label>Employee Reference</Label><Input name="employee_reference" value={formData.employee_reference} onChange={handleChange} placeholder="Referenced by AKSS Staff?" /></div>
              <div className="space-y-1.5 md:col-span-2"><Label>Internal Notes</Label><Input name="notes" value={formData.notes} onChange={handleChange} /></div>
            </div>
          )}

          {currentStep === 3 && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 animate-in fade-in slide-in-from-bottom-4 duration-500">
              <div className="space-y-1.5"><Label>Police Verification Status</Label>
                <select name="police_verification_status" value={formData.police_verification_status} onChange={handleChange} className="h-10 w-full rounded-md border bg-background px-3 text-sm">
                  <option value="">Select Status...</option>
                  <option value="pending">Pending</option>
                  <option value="verified">Verified</option>
                  <option value="failed">Failed</option>
                </select>
              </div>
              <div className="space-y-1.5"><Label>Medical Status</Label>
                <select name="medical_status" value={formData.medical_status} onChange={handleChange} className="h-10 w-full rounded-md border bg-background px-3 text-sm">
                  <option value="">Select Status...</option>
                  <option value="fit">Fit</option>
                  <option value="unfit">Unfit</option>
                  <option value="pending">Pending</option>
                </select>
              </div>
              <div className="space-y-1.5"><Label>CRO Verification</Label><select name="cro_verification_status" value={formData.cro_verification_status} onChange={handleChange} className="h-10 w-full rounded-md border bg-background px-3 text-sm"><option value="">Select Status...</option><option value="pending">Pending</option><option value="verified">Verified</option><option value="failed">Failed</option></select></div>
              <div className="space-y-1.5"><Label>CRO Verification Date</Label><Input type="date" name="cro_verification_date" value={formData.cro_verification_date} onChange={handleChange} /></div>
              <div className="space-y-1.5"><Label>Fingerprinting</Label><select name="fingerprinting_status" value={formData.fingerprinting_status} onChange={handleChange} className="h-10 w-full rounded-md border bg-background px-3 text-sm"><option value="">Select Status...</option><option value="pending">Pending</option><option value="done">Done</option><option value="not_required">Not Required</option></select></div>
              <div className="space-y-1.5"><Label>Biometric</Label><select name="biometric_status" value={formData.biometric_status} onChange={handleChange} className="h-10 w-full rounded-md border bg-background px-3 text-sm"><option value="">Select Status...</option><option value="pending">Pending</option><option value="registered">Registered</option><option value="failed">Failed</option></select></div>
              <div className="space-y-1.5"><Label>APSAA Training</Label><select name="apsaa_training_status" value={formData.apsaa_training_status} onChange={handleChange} className="h-10 w-full rounded-md border bg-background px-3 text-sm"><option value="">Select Status...</option><option value="pending">Pending</option><option value="trained">Trained</option><option value="not_required">Not Required</option></select></div>
              <div className="space-y-1.5"><Label>Authority Letter</Label><select name="authority_letter_status" value={formData.authority_letter_status} onChange={handleChange} className="h-10 w-full rounded-md border bg-background px-3 text-sm"><option value="">Select Status...</option><option value="pending">Pending</option><option value="issued">Issued</option><option value="not_required">Not Required</option></select></div>
              <div className="space-y-1.5"><Label>Certifications</Label><Input name="certifications_status" value={formData.certifications_status} onChange={handleChange} placeholder="Status or certificate details" /></div>
              <div className="space-y-1.5"><Label>Uniform Status</Label><select name="uniform_status" value={formData.uniform_status} onChange={handleChange} className="h-10 w-full rounded-md border bg-background px-3 text-sm"><option value="">Select Status...</option><option value="pending">Pending</option><option value="issued">Issued</option><option value="complete">Complete</option></select></div>
              <div className="space-y-1.5"><Label>License Status</Label><select name="license_status" value={formData.license_status} onChange={handleChange} className="h-10 w-full rounded-md border bg-background px-3 text-sm"><option value="">Select Status...</option><option value="not_required">Not Required</option><option value="pending">Pending</option><option value="valid">Valid</option><option value="expired">Expired</option></select></div>
              <div className="space-y-1.5"><Label>License Number</Label><Input name="license_no" value={formData.license_no} onChange={handleChange} /></div>
              <div className="space-y-1.5"><Label>License Expiry</Label><Input type="date" name="license_expiry" value={formData.license_expiry} onChange={handleChange} /></div>
              <div className="space-y-1.5"><Label>Shift Preference</Label><select name="shift_preference" value={formData.shift_preference} onChange={handleChange} className="h-10 w-full rounded-md border bg-background px-3 text-sm"><option value="">No preference</option><option value="day">Day</option><option value="night">Night</option><option value="evening">Evening</option><option value="flexible">Flexible</option></select></div>
              <div className="space-y-1.5"><Label>Weapon Category</Label><Input name="weapon_category" value={formData.weapon_category} onChange={handleChange} disabled={!formData.weapon_qualified} placeholder="e.g. Pistol" /></div>
              <div className="space-y-1.5 md:col-span-2"><Label>Past Employment History</Label><Input name="past_employment_history" value={formData.past_employment_history} onChange={handleChange} /></div>
              <label className="flex items-center gap-2 rounded-md border p-3 text-sm"><input type="checkbox" checked={formData.weapon_qualified} onChange={(event) => setFormData((previous) => ({ ...previous, weapon_qualified: event.target.checked, weapon_category: event.target.checked ? previous.weapon_category : '' }))} /> Weapon qualified</label>
              <label className="flex items-center gap-2 rounded-md border p-3 text-sm"><input type="checkbox" checked={formData.guard_id_card_issued} onChange={(event) => setFormData((previous) => ({ ...previous, guard_id_card_issued: event.target.checked }))} /> Guard ID card issued</label>
            </div>
          )}

          {currentStep === 4 && (
            <div className="space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500">
              <div className="grid grid-cols-2 gap-4 text-sm">
                <div className="p-4 border rounded-lg bg-muted/20">
                  <h4 className="font-semibold mb-2 flex items-center"><User className="w-4 h-4 mr-2 text-primary" /> Guard Identity</h4>
                  <p><span className="text-muted-foreground w-24 inline-block">K-No:</span> <Badge variant="outline">{formData.k_no || 'Auto-generated'}</Badge></p>
                  <p><span className="text-muted-foreground w-24 inline-block">Name:</span> {formData.name}</p>
                  <p><span className="text-muted-foreground w-24 inline-block">CNIC:</span> {formData.cnic || 'N/A'}</p>
                  <p><span className="text-muted-foreground w-24 inline-block">Category:</span> {formData.category || 'N/A'}</p>
                  <p><span className="text-muted-foreground w-24 inline-block">Type:</span> {formData.personnel_type.replaceAll('_', ' ')}</p>
                  <p><span className="text-muted-foreground w-24 inline-block">DOB:</span> {formData.date_of_birth || 'N/A'}</p>
                  <p><span className="text-muted-foreground w-24 inline-block">Enrolled:</span> {formData.date_of_enrollment || 'N/A'}</p>
                </div>
                <div className="p-4 border rounded-lg bg-muted/20">
                  <h4 className="font-semibold mb-2 flex items-center"><MapPin className="w-4 h-4 mr-2 text-primary" /> Contact Details</h4>
                  <p><span className="text-muted-foreground w-24 inline-block">Phone:</span> {formData.cell_number || 'N/A'}</p>
                  <p><span className="text-muted-foreground w-24 inline-block">City:</span> {formData.city || 'N/A'}</p>
                  <p><span className="text-muted-foreground w-24 inline-block">District:</span> {formData.district || 'N/A'}</p>
                  <p><span className="text-muted-foreground w-24 inline-block">Province:</span> {formData.province || 'N/A'}</p>
                  <p className="mt-1"><span className="text-muted-foreground">Address:</span> {formData.permanent_address || 'N/A'}</p>
                </div>
              </div>
              <div className="grid grid-cols-1 gap-4 text-sm md:grid-cols-2">
                <div className="rounded-lg border bg-muted/20 p-4"><h4 className="mb-2 font-semibold">Payroll & References</h4><p><span className="text-muted-foreground">Bank:</span> {formData.bank_name || 'Not provided'}</p><p><span className="text-muted-foreground">Account:</span> {formData.bank_account_no || 'Not provided'}</p><p><span className="text-muted-foreground">Reference:</span> {formData.reference_by || formData.employee_reference || 'Not provided'}</p></div>
                <div className="rounded-lg border bg-muted/20 p-4"><h4 className="mb-2 font-semibold">Compliance</h4><p><span className="text-muted-foreground">Police:</span> {formData.police_verification_status || 'Not recorded'}</p><p><span className="text-muted-foreground">Medical:</span> {formData.medical_status || 'Not recorded'}</p><p><span className="text-muted-foreground">Biometric:</span> {formData.biometric_status || 'Not recorded'}</p><p><span className="text-muted-foreground">Fingerprinting:</span> {formData.fingerprinting_status || 'Not recorded'}</p></div>
              </div>
              <div className="p-4 border rounded-lg bg-yellow-500/10 border-yellow-500/20 text-yellow-800 dark:text-yellow-400">
                <h4 className="font-semibold mb-1 flex items-center"><ShieldAlert className="w-4 h-4 mr-2" /> Enrollment & Deployment</h4>
                <p className="text-xs">Saving this record makes the Guard immediately deployable while enrollment verification continues. Approval closes the verification case; rejection immediately stops active/future duty and pay from the rejection date.</p>
              </div>
            </div>
          )}
        </CardContent>

        <CardFooter className="flex justify-between border-t p-4 bg-muted/10">
          <Button variant="outline" onClick={handleBack} disabled={isSubmitting}>
            <ArrowLeft className="mr-2 h-4 w-4" /> {currentStep === 0 ? 'Cancel' : 'Back'}
          </Button>
          {currentStep < STEPS.length - 1 ? (
            <Button onClick={handleNext}>Next Step <ArrowRight className="ml-2 h-4 w-4" /></Button>
          ) : (
            <Button onClick={handleSubmit} disabled={isSubmitting}>
              {isSubmitting ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
              {existingGuardId ? 'Save Corrections' : 'Add Guard'}
            </Button>
          )}
        </CardFooter>
      </Card>
    </div>
  );
}
