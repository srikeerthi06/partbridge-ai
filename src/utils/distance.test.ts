import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildOpenStreetMapDirectionsUrl,
  filterAndSortSuppliersByDistance,
  formatDistanceKm,
  formatSupplierAddress,
  haversineDistanceKm,
  parseCoordinateInputs,
} from './distance.ts';

test('Haversine distance between Nagpur Sitabuldi and Hingna MIDC is accurate (~11.8 km)', () => {
  const sitabuldi = { latitude: 21.1458, longitude: 79.0882 };
  const hingna = { latitude: 21.1068, longitude: 78.9830 };
  const km = haversineDistanceKm(sitabuldi, hingna);
  assert.ok(km > 11.4 && km < 12.2, `Expected ~11.75 km, got ${km}`);
  assert.equal(haversineDistanceKm(sitabuldi, sitabuldi), 0);
});

test('Haversine distance between Nagpur Sitabuldi and Butibori MIDC (~26.5 km)', () => {
  const sitabuldi = { latitude: 21.1458, longitude: 79.0882 };
  const butibori = { latitude: 20.9225, longitude: 78.9997 };
  const km = haversineDistanceKm(sitabuldi, butibori);
  assert.ok(km > 25.5 && km < 27.5, `Expected ~26.5 km, got ${km}`);
});

test('Coordinate validation rejects half-empty or out-of-range coordinates', () => {
  assert.deepEqual(parseCoordinateInputs('', ''), { coordinates: null, error: null });
  assert.ok(parseCoordinateInputs('21.14', '').error);
  assert.ok(parseCoordinateInputs('95', '79.08').error);
  assert.ok(parseCoordinateInputs('21.14', '190').error);
  const valid = parseCoordinateInputs('21.14581234', '79.08821234');
  assert.equal(valid.error, null);
  assert.deepEqual(valid.coordinates, { latitude: 21.145812, longitude: 79.088212 });
});

test('Nearest sorting places closer Nagpur suppliers first and handles missing coordinates cleanly', () => {
  const buyer = { latitude: 21.1458, longitude: 79.0882 }; // Sitabuldi
  const listings = [
    { listingId: 'butibori', relevance: 100, latitude: 20.9225, longitude: 78.9997 }, // ~26.5 km
    { listingId: 'missing', relevance: 120, latitude: null, longitude: null },
    { listingId: 'kamptee', relevance: 60, latitude: 21.1965, longitude: 79.1398 }, // ~7.8 km
    { listingId: 'hingna', relevance: 80, latitude: 21.1068, longitude: 78.9830 }, // ~11.8 km
  ];

  // All suppliers includes missing coordinates at the end
  const all = filterAndSortSuppliersByDistance(listings, buyer, null);
  assert.deepEqual(
    all.map((x) => x.listingId),
    ['kamptee', 'hingna', 'butibori', 'missing'],
  );
  assert.equal(formatDistanceKm(all[3].distanceKm), 'Location not available');

  // Within 10 km filters out >10 km and missing-coordinate suppliers
  const within10 = filterAndSortSuppliersByDistance(listings, buyer, 10);
  assert.deepEqual(within10.map((x) => x.listingId), ['kamptee']);

  // Within 25 km includes kamptee + hingna, excludes butibori (26.5 km) and missing
  const within25 = filterAndSortSuppliersByDistance(listings, buyer, 25);
  assert.deepEqual(within25.map((x) => x.listingId), ['kamptee', 'hingna']);

  // Without buyer location, preserves relevance order and leaves all entries visible
  const noBuyer = filterAndSortSuppliersByDistance(listings, null, 5);
  assert.deepEqual(noBuyer.map((x) => x.listingId), ['missing', 'butibori', 'hingna', 'kamptee']);
});

test('OpenStreetMap directions URL and address formatting stay free and safe', () => {
  const url = buildOpenStreetMapDirectionsUrl(
    { latitude: 21.1068, longitude: 78.9830 },
    { latitude: 21.1458, longitude: 79.0882 },
  );
  assert.ok(url.startsWith('https://www.openstreetmap.org/directions?'));
  assert.ok(url.includes('21.145800'));
  assert.ok(url.includes('78.983000'));
  assert.equal(
    formatSupplierAddress({ shopAddress: 'Plot 12, Hingna MIDC', city: 'Nagpur', state: 'Maharashtra' }),
    'Plot 12, Hingna MIDC, Nagpur, Maharashtra',
  );
});
