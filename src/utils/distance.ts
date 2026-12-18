export interface Coordinates {
  latitude: number;
  longitude: number;
}

export interface NagpurPreset {
  id: string;
  label: string;
  latitude: number;
  longitude: number;
}

export const DEFAULT_SUPPLIER_CITY = 'Nagpur';
export const DEFAULT_SUPPLIER_STATE = 'Maharashtra';

// Reference center of Nagpur for map viewport framing or manual fallback selection only.
// Never used as a fabricated supplier location.
export const NAGPUR_CENTER: Coordinates = {
  latitude: 21.1458,
  longitude: 79.0882,
};

export const NAGPUR_AREA_PRESETS: readonly NagpurPreset[] = [
  { id: 'sitabuldi', label: 'Sitabuldi / Central Nagpur', latitude: 21.1458, longitude: 79.0882 },
  { id: 'hingna-midc', label: 'Hingna MIDC', latitude: 21.1068, longitude: 78.9830 },
  { id: 'butibori-midc', label: 'Butibori MIDC', latitude: 20.9225, longitude: 78.9997 },
  { id: 'kamptee-road', label: 'Kamptee Road Industrial Area', latitude: 21.1965, longitude: 79.1398 },
  { id: 'wadi-amravati', label: 'Wadi / Amravati Road', latitude: 21.1497, longitude: 79.0022 },
];

export const DISTANCE_FILTERS: readonly { value: number | null; label: string }[] = [
  { value: null, label: 'All suppliers' },
  { value: 5, label: 'Within 5 km' },
  { value: 10, label: 'Within 10 km' },
  { value: 25, label: 'Within 25 km' },
  { value: 50, label: 'Within 50 km' },
];

const EARTH_RADIUS_KM = 6371;

function toRadians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

export function isValidCoordinatePair(
  latitude: unknown,
  longitude: unknown,
): boolean {
  if (
    typeof latitude !== 'number' ||
    typeof longitude !== 'number' ||
    !Number.isFinite(latitude) ||
    !Number.isFinite(longitude)
  ) {
    return false;
  }
  return latitude >= -90 && latitude <= 90 && longitude >= -180 && longitude <= 180;
}

export function parseCoordinateInputs(
  latText: string,
  lngText: string,
): { coordinates: Coordinates | null; error: string | null } {
  const cleanLat = latText.trim();
  const cleanLng = lngText.trim();
  if (!cleanLat && !cleanLng) {
    return { coordinates: null, error: null };
  }
  if (!cleanLat || !cleanLng) {
    return {
      coordinates: null,
      error: 'Enter both latitude and longitude, or leave both blank.',
    };
  }
  const lat = Number(cleanLat);
  const lng = Number(cleanLng);
  if (!isValidCoordinatePair(lat, lng)) {
    return {
      coordinates: null,
      error: 'Enter valid latitude (-90 to 90) and longitude (-180 to 180).',
    };
  }
  return {
    coordinates: {
      latitude: Math.round(lat * 1_000_000) / 1_000_000,
      longitude: Math.round(lng * 1_000_000) / 1_000_000,
    },
    error: null,
  };
}

/**
 * Great-circle Haversine distance in kilometres between two WGS84 points.
 * Represents straight-line distance, not road driving distance.
 */
export function haversineDistanceKm(a: Coordinates, b: Coordinates): number {
  const dLat = toRadians(b.latitude - a.latitude);
  const dLng = toRadians(b.longitude - a.longitude);
  const lat1 = toRadians(a.latitude);
  const lat2 = toRadians(b.latitude);

  const sinDLat = Math.sin(dLat / 2);
  const sinDLng = Math.sin(dLng / 2);
  const h =
    sinDLat * sinDLat +
    Math.cos(lat1) * Math.cos(lat2) * sinDLng * sinDLng;
  const clampedH = Math.min(1, Math.max(0, h));
  const c = 2 * Math.atan2(Math.sqrt(clampedH), Math.sqrt(1 - clampedH));
  return EARTH_RADIUS_KM * c;
}

export function formatDistanceKm(distanceKm: number | null): string {
  if (distanceKm === null || !Number.isFinite(distanceKm)) {
    return 'Location not available';
  }
  if (distanceKm < 1) {
    return `${distanceKm.toFixed(2)} km`;
  }
  return `${distanceKm.toFixed(1)} km`;
}

export interface LocatableListing {
  listingId: string;
  relevance?: number;
  latitude?: number | null;
  longitude?: number | null;
  shopAddress?: string;
  city?: string | null;
  state?: string | null;
  location?: string;
}

export type ListingWithDistance<T extends LocatableListing> = T & {
  distanceKm: number | null;
  hasCoordinates: boolean;
};

export function filterAndSortSuppliersByDistance<T extends LocatableListing>(
  listings: readonly T[],
  buyerCoords: Coordinates | null,
  maxDistanceKm: number | null,
): ListingWithDistance<T>[] {
  const enriched: ListingWithDistance<T>[] = listings.map((item) => {
    const hasCoords = isValidCoordinatePair(item.latitude, item.longitude);
    const distanceKm =
      buyerCoords && hasCoords
        ? haversineDistanceKm(buyerCoords, {
            latitude: item.latitude as number,
            longitude: item.longitude as number,
          })
        : null;
    return {
      ...item,
      distanceKm,
      hasCoordinates: hasCoords,
    };
  });

  const filtered =
    buyerCoords && maxDistanceKm !== null
      ? enriched.filter(
          (item) => item.distanceKm !== null && item.distanceKm <= maxDistanceKm,
        )
      : enriched;

  return filtered.sort((a, b) => {
    if (buyerCoords) {
      if (a.distanceKm !== null && b.distanceKm !== null) {
        const diff = a.distanceKm - b.distanceKm;
        if (Math.abs(diff) > 1e-6) return diff;
      } else if (a.distanceKm !== null) {
        return -1;
      } else if (b.distanceKm !== null) {
        return 1;
      }
    }
    return (b.relevance ?? 0) - (a.relevance ?? 0);
  });
}

export function buildOpenStreetMapDirectionsUrl(
  destination: Coordinates,
  origin?: Coordinates | null,
): string {
  const dest = `${destination.latitude.toFixed(6)},${destination.longitude.toFixed(6)}`;
  if (origin && isValidCoordinatePair(origin.latitude, origin.longitude)) {
    const src = `${origin.latitude.toFixed(6)},${origin.longitude.toFixed(6)}`;
    return `https://www.openstreetmap.org/directions?engine=fossgis_osrm_car&route=${encodeURIComponent(`${src};${dest}`)}`;
  }
  return `https://www.openstreetmap.org/?mlat=${destination.latitude.toFixed(6)}&mlon=${destination.longitude.toFixed(6)}#map=15/${destination.latitude.toFixed(6)}/${destination.longitude.toFixed(6)}`;
}

export function formatSupplierAddress(item: {
  shopAddress?: string | null;
  city?: string | null;
  state?: string | null;
  location?: string | null;
}): string {
  const structured = [item.shopAddress, item.city, item.state]
    .filter((part): part is string => typeof part === 'string' && part.trim().length > 0)
    .map((part) => part.trim());
  if (structured.length > 0) {
    return Array.from(new Set(structured)).join(', ');
  }
  return (item.location || '').trim() || 'Address not provided';
}
