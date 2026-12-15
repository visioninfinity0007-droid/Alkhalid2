function decimal(value: unknown) {
  const raw = String(value ?? '').trim();
  return /^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(raw) ? Number(raw) : NaN;
}

// These limits match the verification RPC.
export function selectedPin(lat: unknown, lng: unknown) {
  const latitude = decimal(lat);
  const longitude = decimal(lng);
  return latitude >= 23 && latitude <= 38 && longitude >= 60 && longitude <= 78
    ? { latitude, longitude } : null;
}

export function operationalPin(site: {
  coordinate_status?: unknown; coordinate_review_required?: unknown;
  latitude?: unknown; longitude?: unknown;
} | null) {
  return site?.coordinate_status === 'verified' && site.coordinate_review_required === false
    ? selectedPin(site.latitude, site.longitude) : null;
}
