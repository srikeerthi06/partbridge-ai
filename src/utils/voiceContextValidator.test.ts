import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCustomVariablesPayload,
  buildSafeVoiceGreeting,
  hasUnresolvedPlaceholder,
  sanitizeDynamicField,
  validateBuyerVoiceContext,
  validateProductVoiceContext,
} from './voiceContextValidator.ts';

test('sanitizeDynamicField strips literal placeholder strings and unresolved template braces', () => {
  assert.equal(sanitizeDynamicField('Buyer Name'), '');
  assert.equal(sanitizeDynamicField('Company Name'), '');
  assert.equal(sanitizeDynamicField('Product Name'), '');
  assert.equal(sanitizeDynamicField('Product Quantity'), '');
  assert.equal(sanitizeDynamicField('{{buyer_name}}'), '');
  assert.equal(sanitizeDynamicField('${companyName}'), '');
  assert.equal(sanitizeDynamicField('undefined'), '');
  assert.equal(sanitizeDynamicField(null), '');
  assert.equal(sanitizeDynamicField('Ravi Kulkarni'), 'Ravi Kulkarni');
  assert.equal(sanitizeDynamicField('Vidarbha CNC Works'), 'Vidarbha CNC Works');
});

test('validateBuyerVoiceContext & validateProductVoiceContext inject real buyer & product details cleanly', () => {
  const buyer = validateBuyerVoiceContext({
    uid: 'buyer_123',
    name: 'Ravi Kulkarni',
    companyName: 'Vidarbha CNC Works',
    email: 'ravi@vidarbhacnc.in',
    phone: '+919820011122',
    location: 'Hingna MIDC, Nagpur',
  });
  assert.equal(buyer.buyerName, 'Ravi Kulkarni');
  assert.equal(buyer.companyName, 'Vidarbha CNC Works');
  assert.deepEqual(buyer.missingFields, []);

  const product = validateProductVoiceContext({
    productId: 'prod-6205',
    enquiryId: 'enq-abc',
    productName: 'Deep Groove Bearing',
    modelNumber: 'HAAS-VF2',
    partNumber: 'SKF-6205',
    brand: 'SKF',
    quantity: 10,
  }, buyer.location);

  const greeting = buildSafeVoiceGreeting(buyer, product);
  assert.ok(greeting.includes('Ravi Kulkarni'));
  assert.ok(greeting.includes('Vidarbha CNC Works'));
  assert.ok(greeting.includes('SKF Deep Groove Bearing'));
  assert.equal(hasUnresolvedPlaceholder(greeting), false);

  const vars = buildCustomVariablesPayload({
    buyer,
    product,
    sessionId: 'sess-1',
    language: 'en-IN',
    supplierCount: 2,
    supplierSummary: 'Apex Bearings, Nagpur Spares',
  });
  assert.equal(vars.buyer_name, 'Ravi Kulkarni');
  assert.equal(vars.company_name, 'Vidarbha CNC Works');
  assert.equal(vars.product_name, 'Deep Groove Bearing');
  assert.equal(vars.requested_quantity, 10);
});

test('missing profile or placeholder values produce neutral greeting without unresolved tokens', () => {
  const buyer = validateBuyerVoiceContext({
    uid: 'buyer_empty',
    name: 'Buyer Name',
    companyName: '{{company_name}}',
    email: null,
    phone: '',
    location: 'N/A',
  });
  assert.equal(buyer.buyerName, '');
  assert.equal(buyer.companyName, '');
  assert.ok(buyer.missingFields.includes('buyerName'));
  assert.ok(buyer.missingFields.includes('companyName'));

  const product = validateProductVoiceContext({
    productName: 'Product Name',
    quantity: 0,
  });
  const greeting = buildSafeVoiceGreeting(buyer, product);
  assert.equal(hasUnresolvedPlaceholder(greeting), false);
  assert.ok(!greeting.includes('Buyer Name'));
  assert.ok(!greeting.includes('Company Name'));
});
