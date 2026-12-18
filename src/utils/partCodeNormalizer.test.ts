import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeSpokenPartCodes } from './partCodeNormalizer.ts';

test('normalizes R two five zero six to R2506 while preserving rawText', () => {
  const res = normalizeSpokenPartCodes('Need R two five zero six bearing');
  assert.equal(res.normalizedText, 'Need R2506 bearing');
  assert.equal(res.rawText, 'Need R two five zero six bearing');
  assert.deepEqual(res.detectedCodes, ['R2506']);
  assert.equal(res.changed, true);
});

test('normalizes SKF six two zero five without merging brand into part digits', () => {
  const res = normalizeSpokenPartCodes('Need SKF six two zero five');
  assert.equal(res.normalizedText, 'Need SKF 6205');
  assert.deepEqual(res.detectedCodes, ['6205']);
});

test('normalizes HAAS V F two to HAAS VF2', () => {
  const res = normalizeSpokenPartCodes('Machine model HAAS V F two spindle bearing');
  assert.equal(res.normalizedText, 'Machine model HAAS VF2 spindle bearing');
  assert.deepEqual(res.detectedCodes, ['VF2']);
});

test('preserves letter O vs spoken zero in O two five zero six and flags confirmation', () => {
  const res = normalizeSpokenPartCodes('Part O two five zero six');
  assert.equal(res.normalizedText, 'Part O2506');
  assert.deepEqual(res.detectedCodes, ['O2506']);
  assert.equal(res.needsConfirmation, true);
  assert.ok(res.confirmationReason && res.confirmationReason.includes('"O"'));
});

test('separates quantity from part code and extracts numeric quantity', () => {
  const res = normalizeSpokenPartCodes('Need R two five zero six quantity five');
  assert.equal(res.normalizedText, 'Need R2506 quantity 5');
  assert.equal(res.detectedQuantity, 5);
  assert.deepEqual(res.detectedCodes, ['R2506']);
});

test('supports spoken hyphen inside part numbers like six two zero five dash two R S', () => {
  const res = normalizeSpokenPartCodes('Need SKF six two zero five dash two R S');
  assert.equal(res.normalizedText, 'Need SKF 6205-2RS');
  assert.deepEqual(res.detectedCodes, ['6205-2RS']);
});

test('leaves normal conversational prose unchanged', () => {
  const res = normalizeSpokenPartCodes('Hello I have a question about one order');
  assert.equal(res.normalizedText, 'Hello I have a question about one order');
  assert.equal(res.changed, false);
});
