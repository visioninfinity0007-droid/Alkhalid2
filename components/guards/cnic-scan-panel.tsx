'use client';

import { useEffect, useRef, useState } from 'react';
import { Camera, CheckCircle2, Loader2, RotateCcw, ScanLine, TriangleAlert } from 'lucide-react';
import { Button } from '@/components/ui/button';

export type CnicScanResult = {
  fields: Record<string, unknown>;
  needsReview: boolean;
  documentIds: string[];
};

type Phase = 'idle' | 'uploading' | 'reading' | 'done' | 'failed' | 'handoff';

const PHASES: { key: Exclude<Phase, 'idle' | 'done' | 'failed' | 'handoff'>; label: string }[] = [
  { key: 'uploading', label: 'Uploading both sides' },
  { key: 'reading', label: 'Reading front and back' },
];

// The local OCR worker usually answers within a minute; poll for 3 minutes,
// then hand off to Documents.
const POLL_INTERVAL_MS = 2000;
const POLL_ATTEMPTS = 90;

function SideTile({
  label,
  hint,
  file,
  onPick,
  disabled,
}: {
  label: string;
  hint: string;
  file: File | null;
  onPick: (file: File | null) => void;
  disabled: boolean;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<string | null>(null);

  useEffect(() => {
    if (!file) {
      setPreview(null);
      return;
    }
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  return (
    <div className="space-y-1.5">
      <p className="text-xs font-medium">{label}</p>
      <button
        type="button"
        disabled={disabled}
        onClick={() => inputRef.current?.click()}
        className="group relative flex h-36 w-full items-center justify-center overflow-hidden rounded-lg border border-dashed border-primary/30 bg-background transition hover:border-primary/60 hover:bg-primary/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:cursor-not-allowed disabled:opacity-70"
        aria-label={file ? `Change ${label} photo` : `Add ${label} photo`}
      >
        {preview ? (
          <>
            {/* eslint-disable-next-line @next/next/no-img-element -- local blob preview */}
            <img src={preview} alt={`${label} preview`} className="h-full w-full object-contain" />
            <span className="absolute bottom-2 right-2 inline-flex items-center gap-1 rounded-md bg-background/90 px-2 py-1 text-[11px] font-medium shadow-sm">
              <RotateCcw className="h-3 w-3" /> Change
            </span>
          </>
        ) : (
          <span className="flex flex-col items-center gap-1.5 px-4 text-center text-muted-foreground">
            <Camera className="h-6 w-6 text-primary/70" />
            <span className="text-xs font-medium text-foreground">Take or choose photo</span>
            <span className="text-[11px]">{hint}</span>
          </span>
        )}
      </button>
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="sr-only"
        data-cnic-side={label.toLowerCase().includes('back') ? 'back' : 'front'}
        onChange={(event) => onPick(event.target.files?.[0] ?? null)}
      />
      <p className="truncate text-[11px] text-muted-foreground">{file ? file.name : 'No photo yet'}</p>
    </div>
  );
}

export function CnicScanPanel({ onResult }: { onResult: (result: CnicScanResult) => void }) {
  const [front, setFront] = useState<File | null>(null);
  const [back, setBack] = useState<File | null>(null);
  const [phase, setPhase] = useState<Phase>('idle');
  const [elapsed, setElapsed] = useState(0);
  const [message, setMessage] = useState<string | null>(null);
  const latestResult = useRef(onResult);
  useEffect(() => { latestResult.current = onResult; }, [onResult]);
  const [savedIds,setSavedIds] = useState<string[]>([]);
  const busy = phase === 'uploading' || phase === 'reading';

  useEffect(() => {
    if (!busy) return;
    const started = Date.now() - elapsed * 1000;
    const timer = setInterval(() => setElapsed(Math.floor((Date.now() - started) / 1000)), 1000);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- restart only when busy toggles
  }, [busy]);

  const scan = async () => {
    if (!front || !back) return;
    setElapsed(0);
    setMessage(null);
    try {
      let documentIds = savedIds;
      if (!documentIds.length) {
        setPhase('uploading');
        const form = new FormData();
        form.append('document_type', 'CNIC');
        form.append('file', front);
        form.append('file', back);
        const response = await fetch('/api/ocr/process', { method: 'POST', body: form });
        const data = await response.json().catch(() => null);
        if (!response.ok || !Array.isArray(data?.documentIds) || data.documentIds.length !== 2 ||
            !data.documentIds.every((id: unknown) => typeof id === 'string' && /^[0-9a-f-]{36}$/i.test(id)) ||
            data.documentIds[0] === data.documentIds[1]) {
          throw new Error(data?.error || 'Both CNIC uploads must be confirmed. Check Documents before retrying.');
        }
        documentIds = data.documentIds;
        setSavedIds(documentIds);
      }
      setPhase('reading');
      const ids = encodeURIComponent(documentIds.join(','));
      for (let attempt = 0; attempt < POLL_ATTEMPTS; attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
        const statusResponse = await fetch(`/api/ocr/status?documents=${ids}`, { cache: 'no-store' });
        const status = await statusResponse.json().catch(() => null);
        if (!statusResponse.ok || !status) throw new Error(status?.error || 'Could not check your saved scans. Check again without uploading.');
        if (status?.failed && !status?.retrying) {
          throw new Error('The card could not be read. Retake clear, well-lit photos of both sides, or type the details.');
        }
        if (status?.complete && !status.retrying) {
          const sides = new Set((status.documents ?? []).map((doc: any) => doc.document_type_key));
          if (!sides.has('guard_cnic_front') || !sides.has('guard_cnic_back')) {
            throw new Error('The scan needs one front and one back. Check the saved photos before retrying.');
          }
          const numbers = new Set((status.documents ?? []).map((doc: any) => String(doc.fields?.cnic || doc.fields?.cnic_number || '').replace(/\D/g, '')).filter(Boolean));
          if (numbers.size > 1) throw new Error('The two sides show different CNIC numbers. Verify the photos before continuing.');
          const fields = status.combinedFields ?? {};
          if (!Object.values(fields).some(value => typeof value === 'string' && value.trim())) {
            setPhase('handoff');
            setMessage('The photos were processed but no readable fields were returned. Review the saved scans, retake clear photos or type the details.');
            latestResult.current({ fields: {}, needsReview: true, documentIds });
            return;
          }
          setPhase('done');
          latestResult.current({ fields, needsReview: Boolean(status.needsReview), documentIds });
          return;
        }
      }
      latestResult.current({ fields: {}, needsReview: true, documentIds });
      setPhase('handoff');
      setMessage('Still reading. The photos are saved in Documents. Carry on typing; you do not need to upload them again.');
    } catch (error: any) {
      setPhase('failed');
      setMessage(error?.message || 'Something went wrong while reading the card.');
    }
  };

  const activeIndex = PHASES.findIndex((item) => item.key === phase);

  return (
    <section className="space-y-4 rounded-lg border border-primary/20 bg-primary/5 p-4" aria-labelledby="cnic-scan-title">
      <div>
        <h4 id="cnic-scan-title" className="flex items-center text-sm font-medium text-primary">
          <ScanLine className="mr-2 h-4 w-4" /> Fill from CNIC photos
        </h4>
        <p className="mt-1 text-xs text-muted-foreground">
          Photograph both sides flat, in good light, with the whole card in frame. Name, father&apos;s name, CNIC number
          and dates are filled in for you to check. Urdu addresses on the back are often not readable; type them if so.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <SideTile label="CNIC front" hint="Side with the photo" file={front} onPick={file => { setFront(file); setSavedIds([]); setMessage(null); setPhase('idle'); latestResult.current({fields:{},needsReview:true,documentIds:[]}); }} disabled={busy} />
        <SideTile label="CNIC back" hint="Side with the QR code" file={back} onPick={file => { setBack(file); setSavedIds([]); setMessage(null); setPhase('idle'); latestResult.current({fields:{},needsReview:true,documentIds:[]}); }} disabled={busy} />
      </div>

      {busy ? (
        <div className="rounded-md border bg-background p-3" role="status" aria-live="polite">
          <ol className="space-y-2">
            {PHASES.map((item, index) => {
              const state = index < activeIndex ? 'done' : index === activeIndex ? 'active' : 'todo';
              return (
                <li key={item.key} className="flex items-center gap-2 text-xs">
                  {state === 'done' ? (
                    <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                  ) : state === 'active' ? (
                    <Loader2 className="h-4 w-4 animate-spin text-primary" />
                  ) : (
                    <span className="h-4 w-4 rounded-full border" />
                  )}
                  <span className={state === 'todo' ? 'text-muted-foreground' : 'font-medium'}>{item.label}</span>
                </li>
              );
            })}
          </ol>
          <p className="mt-2 text-[11px] text-muted-foreground">
            {elapsed}s elapsed Â· usually under a minute Â· you can keep filling the form below
          </p>
        </div>
      ) : null}

      {(phase === 'failed' || phase === 'handoff') && message ? (
        <div className="flex gap-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-200" role="alert">
          <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{message}</span>
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" variant="secondary" onClick={scan} disabled={busy || !front || !back}>
          {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <ScanLine className="mr-2 h-4 w-4" />}
          {busy ? 'Reading cardâ€¦' : savedIds.length ? 'Check saved scans' : 'Read CNIC'}
        </Button>
        {savedIds.map((id, index) => <a key={id} className="text-xs underline" href={'/documents/'+id} target="_blank" rel="noreferrer">Review {index ? 'back' : 'front'}</a>)}
        {!front || !back ? <span className="text-[11px] text-muted-foreground">Add both sides to start.</span> : null}
      </div>
    </section>
  );
}
