export interface StructuredAddress {
  place: string;
  mandal: string;
  district: string;
  state: string;
  pincode: string;
  country: string;
  formattedAddress: string;
}

export interface NominatimRawAddress {
  village?: string;
  hamlet?: string;
  suburb?: string;
  neighbourhood?: string;
  locality?: string;
  town?: string;
  city_district?: string;
  city?: string;
  county?: string;
  subdistrict?: string;
  municipality?: string;
  state_district?: string;
  state?: string;
  postcode?: string;
  country?: string;
}

export interface NominatimReversePayload {
  display_name?: string;
  address?: NominatimRawAddress;
}

const cache = new Map<string, StructuredAddress>();
let lastRequestAtMs = 0;

function pickFirst(values: Array<string | undefined>): string {
  for (const val of values) {
    if (typeof val === 'string' && val.trim()) {
      return val.trim();
    }
  }
  return '';
}

export function formatStructuredAddress(addr: Omit<StructuredAddress, 'formattedAddress'>): string {
  const parts = [
    addr.place,
    addr.mandal,
    addr.district,
    addr.state,
    addr.pincode,
    addr.country,
  ]
    .map((p) => p.trim())
    .filter(Boolean);
  return Array.from(new Set(parts)).join(', ');
}

/**
 * Parses OpenStreetMap Nominatim JSON into clean Indian address fields.
 * Never invents missing fields (leaves empty strings when unavailable).
 */
export function parseNominatimResponse(payload: NominatimReversePayload): StructuredAddress {
  const a = payload?.address || {};
  const place = pickFirst([
    a.village,
    a.hamlet,
    a.neighbourhood,
    a.suburb,
    a.locality,
    a.town,
    a.city_district,
    a.city,
  ]);
  const rawMandal = pickFirst([a.subdistrict, a.county, a.municipality]);
  const rawDistrict = pickFirst([a.state_district, a.city && a.city !== place ? a.city : undefined]);
  const mandal = rawMandal && rawMandal !== rawDistrict ? rawMandal : rawMandal || '';
  const district = rawDistrict || '';
  const state = pickFirst([a.state]);
  const pincode = pickFirst([a.postcode]);
  const country = pickFirst([a.country]);

  const formattedAddress =
    formatStructuredAddress({ place, mandal, district, state, pincode, country }) ||
    (typeof payload?.display_name === 'string' ? payload.display_name.trim() : '');

  return {
    place,
    mandal,
    district,
    state,
    pincode,
    country,
    formattedAddress,
  };
}

export async function reverseGeocodeCoordinates(
  latitude: number,
  longitude: number,
  fetchImpl: typeof fetch = fetch,
): Promise<StructuredAddress> {
  const key = `${latitude.toFixed(4)},${longitude.toFixed(4)}`;
  const cached = cache.get(key);
  if (cached) return cached;

  // Respect OpenStreetMap Nominatim <= 1 req/sec fair-use policy.
  const elapsed = Date.now() - lastRequestAtMs;
  if (lastRequestAtMs > 0 && elapsed < 1100) {
    await new Promise((resolve) => setTimeout(resolve, 1100 - elapsed));
  }
  lastRequestAtMs = Date.now();

  const url =
    `https://nominatim.openstreetmap.org/reverse?format=jsonv2` +
    `&lat=${encodeURIComponent(String(latitude))}` +
    `&lon=${encodeURIComponent(String(longitude))}` +
    `&addressdetails=1&zoom=18&accept-language=en`;

  const response = await fetchImpl(url, {
    method: 'GET',
    headers: {
      Accept: 'application/json',
    },
  });

  if (!response.ok) {
    throw new Error(`Address lookup returned status ${response.status}. You can enter your address manually below.`);
  }

  const payload = (await response.json()) as NominatimReversePayload;
  const parsed = parseNominatimResponse(payload);
  if (!parsed.formattedAddress) {
    throw new Error('Could not resolve an address for these coordinates. Please type your address manually.');
  }
  cache.set(key, parsed);
  return parsed;
}
