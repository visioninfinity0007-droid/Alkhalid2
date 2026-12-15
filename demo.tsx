import React,{useState,useMemo} from 'react';
import {createRoot} from 'react-dom/client';
import {selectedPin,operationalPin} from './lib/sites/pin';
import {deductionValue} from './lib/payroll/review-controls';
type MapMouseEvent={lngLat:{lat:number;lng:number}};
type MarkerDragEvent=MapMouseEvent;
const Button=({children}:any)=><>{children}</>;
const CheckCircle2=(_props:{className?:string;position?:string})=>null, ExternalLink=(_props:{className?:string;position?:string})=>null, NavigationControl=(_props:{className?:string;position?:string})=>null,MapPin=(_props:{className?:string;position?:string})=>null;
const ConfirmSubmitButton=({disabled,children}:any)=><button type="button" id="verify" disabled={disabled}>{children}</button>;
const Map=({children,onClick,initialViewState}:any)=><div><button type="button" id="map" data-zoom={initialViewState.zoom} onClick={()=>onClick({lngLat:{lat:26,lng:66}})}>Select</button>{children}</div>;
const Marker=({onDragEnd}:any)=><button id="drag" type="button" onClick={()=>onDragEnd({lngLat:{lat:27,lng:67}})}>Drag</button>;
const AKSSMap=(p:any)=><output data-fence={!!p.geofence}>{p.points.length}</output>;
const useRouter=()=>({refresh(){}});
async function saveNovemberTax(...args:unknown[]):Promise<string|undefined>{document.body.dataset.saved=JSON.stringify(args);return undefined}
type Props = {
  siteId: string;
  siteName: string;
  address?: string | null;
  district?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  notes?: string | null;
};

const KARACHI = { latitude: 24.8607, longitude: 67.0011, zoom: 10 };

export function SiteCoordinatePicker(props: Props) {
  return <PinEditor key={JSON.stringify([props.siteId, props.address, props.latitude, props.longitude])} {...props} />;
}

function PinEditor({ siteId, siteName, address, district, latitude, longitude, notes }: Props) {
  const hint = selectedPin(latitude, longitude);
  const [lat, setLatitudeValue] = useState('');
  const [lng, setLongitudeValue] = useState('');
  const selection = selectedPin(lat, lng);
  const latitudeValue = selection?.latitude;
  const longitudeValue = selection?.longitude;
  const showMap = true;
  const mapsQuery = useMemo(() => encodeURIComponent([address, siteName, district, 'Pakistan'].filter(Boolean).join(', ')), [address, siteName, district]);
  const hasValidPin = selection !== null;

  function setCoordinates(nextLatitude: number, nextLongitude: number) {
    setLatitudeValue(nextLatitude.toFixed(6));
    setLongitudeValue(nextLongitude.toFixed(6));
  }

  function setFromMap(event: MapMouseEvent) {
    setCoordinates(event.lngLat.lat, event.lngLat.lng);
  }

  function setFromDrag(event: MarkerDragEvent) {
    setCoordinates(event.lngLat.lat, event.lngLat.lng);
  }

  return (
    <form  className="space-y-3">
      <input type="hidden" name="site_id" value={siteId} />
      <p className="rounded-md bg-amber-50 p-3 text-sm text-amber-950">
        {hint && <>Unverified previous pin · {hint.latitude}, {hint.longitude}. </>}
        Search opens a separate map and leaves this selection unchanged. Click here on the map or enter both coordinates for this site.
      </p>
      <input type="hidden" name="latitude" value={latitudeValue ?? ''} />
      <input type="hidden" name="longitude" value={longitudeValue ?? ''} />

      {showMap ? (
        <div className="h-72 overflow-hidden rounded-lg border bg-muted">
          <Map
            
            initialViewState={KARACHI}
            style={{ width: '100%', height: '100%' }}
            mapStyle="test"
            onClick={setFromMap}
          >
            <NavigationControl position="top-right" />
            {hasValidPin ? (
              <Marker latitude={latitudeValue!} longitude={longitudeValue!} draggable onDragEnd={setFromDrag}>
                <div className="rounded-full border-2 border-white bg-primary p-2 text-primary-foreground shadow-lg" title="Drag to the exact Site location">
                  <MapPin className="h-4 w-4" />
                </div>
              </Marker>
            ) : null}
          </Map>
        </div>
      ) : (
        <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
          Embedded map is unavailable because `map` is not configured. Enter verified coordinates below and use the external address lookup as a cross-check.
        </div>
      )}

      <div className="grid gap-3 md:grid-cols-[1fr_1fr_1.6fr_auto]">
        <label className="text-xs text-muted-foreground">Latitude
            <input inputMode="decimal" value={lat} placeholder="23 to 38" onChange={event => setLatitudeValue(event.target.value)} className="mt-1 h-9 w-full rounded-md border px-3 text-sm" />
        </label>
        <label className="text-xs text-muted-foreground">Longitude
            <input inputMode="decimal" value={lng} placeholder="60 to 78" onChange={event => setLongitudeValue(event.target.value)} className="mt-1 h-9 w-full rounded-md border px-3 text-sm" />
        </label>
        <label className="text-xs text-muted-foreground">Verification note
          <input name="notes" defaultValue={notes ?? ''} placeholder="Confirmed from actual Site / map pin" className="mt-1 h-9 w-full rounded-md border px-3 text-sm" />
        </label>
        <div className="flex items-end gap-2">
          <Button asChild type="button" variant="outline" size="sm"><a href={`#${mapsQuery}`} target="_blank" rel="noreferrer"><ExternalLink className="mr-1 h-3.5 w-3.5" />Search address externally</a></Button>
          <ConfirmSubmitButton disabled={!hasValidPin} size="sm" confirmMessage={`Verify the selected pin for ${siteName}? It will become authoritative for the operational map/geofence.`} pendingLabel="Verifying…"><CheckCircle2 className="mr-1 h-3.5 w-3.5" />Verify pin</ConfirmSubmitButton>
        </div>
      </div>
      <p className="text-xs text-muted-foreground">
        {hasValidPin
          ? `Selected coordinates: ${latitudeValue}, ${longitudeValue}. Confirm only after matching the actual Site.`
          : 'No coordinate is selected. Click the map or enter verified latitude/longitude before the Verify button is enabled.'}
      </p>
    </form>
  );
}

export type TaxDecision = {estimate:number|null; by:string|null; at:string|null; allowed:boolean};

export function RowTax({id,revision,label,value,decision,disabled}:{
  id:string;revision:string;label:string;value:number;decision:TaxDecision;disabled:boolean;
}) {
  const [raw,setRaw]=useState(String(value));
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const router=useRouter();
  const amount=deductionValue(raw);
  const changed=amount!==value;
  const verified=decision.at && decision.by && !changed;
  async function save(verify:boolean) {
    if (busy || disabled || !decision.allowed || amount===null) return;
    setBusy(true);
    try {
      const problem=await saveNovemberTax(id,revision,raw,verify);
      if (problem) setError(problem);
      else {setError('');router.refresh();}
    } catch {setError('Save failed. Reload to check the saved amount.');}
    finally {setBusy(false);}
  }
  return <div className="min-w-44 space-y-1 whitespace-normal text-left font-sans text-xs">
    <div>System estimate · {decision.estimate===null?'Unavailable':decision.estimate.toFixed(2)}</div>
    <input aria-label={'Income Tax to Deduct for '+label} inputMode="decimal" className="w-full rounded border px-2 py-1 text-right font-mono" value={raw}
      disabled={!decision.allowed || busy || disabled} onChange={e=>{setRaw(e.target.value);setError('');}} />
    {amount===null ? <div role="alert">Enter zero or a positive amount with up to two decimals.</div> :
      decision.estimate!==null && <div>Difference · {(amount-decision.estimate).toFixed(2)}</div>}
    {verified ? <div className="break-all text-emerald-700">Verified by {decision.by} · {new Date(decision.at!).toLocaleString('en-GB',{timeZone:'Asia/Karachi'})} PKT</div> :
      decision.allowed && <div className="flex gap-2">
        {changed && <button type="button" className="underline" disabled={busy||disabled||amount===null} onClick={()=>void save(false)}>Save edit</button>}
        <button type="button" className="rounded bg-primary px-2 py-1 text-primary-foreground" disabled={busy||disabled||amount===null} onClick={()=>void save(true)}>Mark verified</button>
      </div>}
    {changed && <div className="text-amber-800">Unsaved. Save this row before leaving.</div>}
    {error && <div role="alert" className="text-red-700">{error}</div>}
  </div>;
}

export function SiteMapPanel({ site, captures = [] }: { site: any; captures?: any[] }) {
  const pin = operationalPin(site);
  const points = [
    ...(pin ? [{ id: site.id, label: site.display_name ?? site.name ?? 'Site', ...pin, status: 'verified' as const }] : []),
    ...captures.map((capture: any) => ({
      id: capture.id,
      label: `${capture.guard?.name ?? capture.guard_name ?? 'Capture'} / ${capture.validation_status ?? 'review'}`,
      latitude: capture.latitude,
      longitude: capture.longitude,
      status: capture.location_status === 'outside_geofence' ? 'danger' as const : capture.validation_status === 'approved' ? 'verified' as const : 'review' as const,
    })),
  ];
  return <AKSSMap title="Site Map & Attendance Evidence" subtitle="Pin, geofence, latest captures, and review-needed locations" points={points} geofence={pin ? { ...pin, radiusMeters: site.geofence_radius_meters ?? 150 } : undefined} />;
}

export function AttendanceCaptureMap({ capture }: { capture: any }) {
  const site = capture?.site;
  const pin = operationalPin(site);
  return <AKSSMap title="Attendance Capture Location" subtitle="Submitted capture vs expected site/geofence" points={[
    { id: 'capture', label: 'Submitted capture', latitude: capture?.latitude, longitude: capture?.longitude, status: capture?.location_status === 'outside_geofence' ? 'danger' : 'review' },
    ...(pin ? [{ id: 'site', label: site.display_name ?? site.name ?? 'Expected site', ...pin, status: 'verified' as const }] : []),
  ]} geofence={pin ? { ...pin, radiusMeters: site.geofence_radius_meters ?? site.geofence_radius_m ?? 150 } : undefined} />;
}

export function ZoneCoverageMap({ zone, sites = [] }: { zone: any; sites?: any[] }) {
  return <AKSSMap title="Zone Coverage Map" subtitle={`${zone?.district?.name ?? 'District pending'} / ${zone?.police_station?.name ?? 'Police station pending'}`} points={(sites ?? []).filter(site => operationalPin(site)).map((site: any) => ({ id: site.id, label: site.display_name ?? site.name, latitude: site.latitude, longitude: site.longitude, status: 'verified' as const }))} center={zone?.latitude && zone?.longitude ? { latitude: Number(zone.latitude), longitude: Number(zone.longitude) } : undefined} />;
}

function Demo(){
 const [site,setSite]=useState(1);
 const [verified,setVerified]=useState(false);
 const current={id:String(site),siteId:String(site),siteName:'Sample',address:site===1?'Alpha':'Beta',latitude:site===3?null:25,longitude:site===3?null:65,coordinate_status:verified?'verified':'legacy',coordinate_review_required:!verified};
 return <>
  <button id="switch" onClick={()=>setSite(site+1)}>Next site</button>
  <button id="trusted" onClick={()=>setVerified(!verified)}>Toggle status</button>
  <SiteCoordinatePicker {...current}/>
  <SiteMapPanel site={current}/><AttendanceCaptureMap capture={{site:current,latitude:28,longitude:68}}/><ZoneCoverageMap zone={{}} sites={[current]}/>
  {[1,2,3].map(i=><section key={i}><RowTax id={String(i)} revision="1" label={String(i)} value={50} disabled={i===3} decision={{by:'Reviewer',at:'2030-01-01',estimate:i===1?90:null,allowed:true}}/></section>)}
 </>;
}
createRoot(document.getElementById('demo')!).render(<Demo/>);
