import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient, createClient } from '@/lib/supabase/server';
import { normalizeExtractedFields } from '@/lib/documents/extraction-schemas';
import { mergeGuardCnicFields } from '@/lib/documents/cnic-merge';

const TERMINAL_JOB_STATES = new Set(['completed', 'failed', 'dead_letter']);
const FIELD_ENROLLMENT_ROLES = new Set(['enroller', 'supervisor']);
const FULL_DOCUMENT_STATUS_ROLES = new Set(['super_admin', 'admin', 'administrator', 'operations_manager', 'ops']);

export async function GET(request: NextRequest) {
  const session = createClient();
  const { data: { user } } = await session.auth.getUser();
  if (!user) return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });
  const { data: profile } = await (session as any).from('profiles').select('role,is_active,company_id').eq('id', user.id).maybeSingle();
  if (!profile?.is_active || profile.company_id !== 'akss') return NextResponse.json({ error: 'Account is inactive.' }, { status: 403 });
  const role = String(profile.role ?? '').toLowerCase();
  if (!FIELD_ENROLLMENT_ROLES.has(role) && !FULL_DOCUMENT_STATUS_ROLES.has(role) && role !== 'accountant') {
    return NextResponse.json({ error: 'OCR status access denied.' }, { status: 403 });
  }

  const ids = (request.nextUrl.searchParams.get('documents') ?? '')
    .split(',')
    .map((id) => id.trim())
    .filter(Boolean)
    .slice(0, 10);

  if (!ids.length || ids.some((id) => !/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(id))) {
    return NextResponse.json({ error: 'Valid document IDs are required.' }, { status: 400 });
  }

  const admin = createAdminClient() as any;
  let documentQuery = admin.from('documents')
    .select('id,module_key,uploaded_by,document_type_key,ocr_status,ai_processing_status,ocr_extracted_json,ocr_confidence,current_extraction_version,manual_review_required')
    .eq('company_id','akss').is('deleted_at',null).in('id', ids);
  if (FIELD_ENROLLMENT_ROLES.has(role)) {
    documentQuery = documentQuery.eq('uploaded_by', user.id).like('document_type_key', 'guard_cnic_%');
  } else if (role === 'accountant') {
    documentQuery = documentQuery.eq('module_key', 'expenses').eq('document_type_key', 'expense_vendor_bill');
  }

  const documentResult = await documentQuery;
  if (documentResult.error) {
    return NextResponse.json({ error: 'OCR status could not be loaded.' }, { status: 500 });
  }
  if ((documentResult.data ?? []).length !== ids.length) {
    return NextResponse.json({ error: 'One or more OCR documents are outside your allowed scope.' }, { status: 403 });
  }

  const authorizedIds = (documentResult.data ?? []).map((row: any) => row.id);
  const jobResult = authorizedIds.length
    ? await admin.from('document_processing_jobs')
        .select('id,document_id,status,attempt_count,max_attempts,available_at,started_at,completed_at,error_code,error_message,engine_name,engine_version,correlation_id,updated_at')
        .in('document_id', authorizedIds)
        .eq('job_type', 'classify_extract')
        .order('created_at', { ascending: false })
    : { data: [], error: null };
  if (jobResult.error) {
    return NextResponse.json({ error: 'OCR processing-job status could not be loaded.' }, { status: 500 });
  }

  const latestJobByDocument = new Map<string, any>();
  for (const job of jobResult.data ?? []) {
    if (!latestJobByDocument.has(job.document_id)) latestJobByDocument.set(job.document_id, job);
  }

  const byId = new Map((documentResult.data ?? []).map((row: any) => {
    const job = latestJobByDocument.get(row.id) ?? null;
    const retryable = Boolean(
      job
      && ['queued', 'retry'].includes(job.status)
      && Number(job.attempt_count ?? 0) < Number(job.max_attempts ?? 5),
    );
    const nextAttemptAt = retryable ? job.available_at : null;
    const actionRequired = job?.status === 'dead_letter'
      ? 'OCR attempts are exhausted. Review the document and integration error before manually retrying.'
      : job?.error_code === 'orchestrator_dispatch_failed'
        ? 'OCR could not reach the canonical n8n workflow. Verify the published webhook and integration credentials, then retry.'
        : row.manual_review_required && row.current_extraction_version > 0
          ? 'OCR produced a result that requires document review.'
          : null;

    return [row.id, {
      ...row,
      fields: normalizeExtractedFields(row.ocr_extracted_json),
      processing_job: job ? {
        id: job.id,
        status: job.status,
        attempt_count: Number(job.attempt_count ?? 0),
        max_attempts: Number(job.max_attempts ?? 0),
        available_at: job.available_at,
        started_at: job.started_at,
        completed_at: job.completed_at,
        error_code: job.error_code,
        error_message: job.error_message,
        engine_name: job.engine_name,
        engine_version: job.engine_version,
        correlation_id: job.correlation_id,
        retryable,
        next_attempt_at: nextAttemptAt,
        terminal: TERMINAL_JOB_STATES.has(job.status),
      } : null,
      action_required: actionRequired,
    }];
  }));

  const documents = ids.flatMap((id) => byId.has(id) ? [byId.get(id)] : []);
  const complete = documents.length === ids.length && documents.every((row: any) => row.ocr_status === 'completed');
  const failed = documents.some((row: any) =>
    row.ocr_status === 'failed'
    || row.ai_processing_status === 'failed'
    || row.processing_job?.status === 'dead_letter'
    || (row.processing_job?.status === 'failed' && !row.processing_job.retryable),
  );
  const retrying = documents.some((row: any) => row.processing_job?.retryable);
  const needsReview = documents.some((row: any) => row.ai_processing_status === 'review_required' || (row.manual_review_required && Number(row.current_extraction_version ?? 0) > 0));
  const allCnic = documents.length > 0 && documents.every((row: any) => String(row.document_type_key).startsWith('guard_cnic_'));

  return NextResponse.json({
    complete,
    failed,
    retrying,
    needsReview,
    documents,
    combinedFields: allCnic ? mergeGuardCnicFields(documents as any) : null,
  });
}
