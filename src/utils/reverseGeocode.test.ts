import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatStructuredAddress,
  parseNominatimResponse,
  reverseGeocodeCoordinates,
} from './reverseGeocode.ts';

test('parses Nominatim Indian rural/semi-urban address into place, mandal, district, state, pincode, country', () => {
  const parsed = parseNominatimResponse({
    display_name: 'Hingna, Hingna Tahsil, Nagpur District, Maharashtra, 441110, India',
    address: {
      village: 'Hingna',
      county: 'Hingna Tahsil',
      state_district: 'Nagpur District',
      state: 'Maharashtra',
      postcode: '441110',
      country: 'India',
    },
  });
  assert.equal(parsed.place, 'Hingna');
  assert.equal(parsed.mandal, 'Hingna Tahsil');
  assert.equal(parsed.district, 'Nagpur District');
  assert.equal(parsed.state, 'Maharashtra');
  assert.equal(parsed.pincode, '441110');
  assert.equal(parsed.country, 'India');
  assert.ok(parsed.formattedAddress.includes('441110'));
});

test('does not invent missing pincode or mandal when Nominatim omits them', () => {
  const parsed = parseNominatimResponse({
    address: {
      suburb: 'Sitabuldi',
      city: 'Nagpur',
      state: 'Maharashtra',
      country: 'India',
    },
  });
  assert.equal(parsed.place, 'Sitabuldi');
  assert.equal(parsed.mandal, '');
  assert.equal(parsed.district, 'Nagpur');
  assert.equal(parsed.pincode, '');
  assert.equal(parsed.country, 'India');
});

test('formatStructuredAddress deduplicates empty and repeated parts', () => {
  const text = formatStructuredAddress({
    place: 'Butibori',
    mandal: 'Nagpur Rural',
    district: 'Nagpur',
    state: 'Maharashtra',
    pincode: '',
    country: 'India',
  });
  assert.equal(text, 'Butibori, Nagpur Rural, Nagpur, Maharashtra, India');
});

test('reverseGeocodeCoordinates handles network failure cleanly via mock fetch', async () => {
  const fakeFetch = async () =>
    new Response(JSON.stringify({}), { status: 503 }) as unknown as Response;

  await assert.rejects(
    () => reverseGeocodeCoordinates(21.1458, 79.0882, fakeFetch as typeof fetch),
    /Address lookup returned status 503/,
  );
});
