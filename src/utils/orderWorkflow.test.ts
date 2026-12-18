import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  MAX_ORDER_CALL_ATTEMPTS,
  formatExtractedField,
  getAvailabilityLabel,
  getCallStatusMeta,
  getPresenceBadgeMeta,
  getProcurementStatusMeta,
  isCallRetryable,
  isOrderConfirmedPurchase,
} from './orderWorkflow.ts';

const ROOT = path.resolve(import.meta.dirname, '..', '..');

test('Procurement lifecycle exposes all distinct Phase 1 statuses', () => {
  const statuses = [
    ['request_submitted', 'Request submitted'],
    ['supplier_discovery_pending', 'Supplier discovery pending'],
    ['supplier_contacted', 'Supplier contacted'],
    ['supplier_responded', 'Supplier responded'],
    ['quotation_received', 'Quotation received'],
    ['awaiting_approval', 'Awaiting approval'],
    ['confirmed', 'Confirmed'],
    ['rejected', 'Rejected'],
    ['cancelled', 'Cancelled'],
  ] as const;

  for (const [key, expected] of statuses) {
    assert.equal(getProcurementStatusMeta(key).label, expected);
    assert.equal(isOrderConfirmedPurchase(key), key === 'confirmed');
  }
});

test('Presence and availability helpers distinguish unknown/offline/online cleanly', () => {
  assert.equal(getPresenceBadgeMeta('online').label, 'Online');
  assert.equal(getPresenceBadgeMeta('offline').label, 'Offline');
  assert.equal(getPresenceBadgeMeta(undefined).label, 'Presence unavailable');
  assert.equal(getAvailabilityLabel('in_stock'), 'In stock');
  assert.equal(getAvailabilityLabel('limited'), 'Limited stock');
  assert.equal(getAvailabilityLabel('out_of_stock'), 'Out of stock');
});

test('Supplier Overview removes requested cards and Sidebar keeps AI Agent & Settings only', () => {
  const overviewSrc = fs.readFileSync(path.join(ROOT, 'src/pages/SupplierDashboard.tsx'), 'utf8');
  assert.ok(!overviewSrc.includes('Edit Shop Location'), 'Edit Shop card must be removed from Overview');
  assert.ok(!overviewSrc.includes('3D Workflow'), '3D Workflow must not appear on Supplier Overview');
  assert.ok(!overviewSrc.includes('AI Supplier Voice Calls'), 'AI Supplier Voice Calls must not appear on Overview');
  assert.ok(!overviewSrc.includes('Advisory Results'), 'Advisory Results must not appear on Overview');
  assert.ok(!overviewSrc.includes('Open Agent'), 'Supplier AI Agent card must be removed from Overview');

  const sidebarSrc = fs.readFileSync(path.join(ROOT, 'src/components/Sidebar.tsx'), 'utf8');
  assert.ok(sidebarSrc.includes('/supplier/agent'), 'Sidebar must keep Supplier AI Agent');
  assert.ok(!sidebarSrc.includes('/supplier/conversations'), 'Sidebar must remove Agent Conversations');
  assert.ok(!sidebarSrc.includes('Agent Conversations'), 'Sidebar label must be removed');
  assert.ok(sidebarSrc.includes('/settings'), 'Sidebar must keep Settings');

  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const widgetMatches = html.match(/id="omnidimension-web-widget"/g) || [];
  assert.equal(widgetMatches.length, 1, 'OmniDimension web widget script must remain intact and loaded once');
});

test('Phase 2 call status, retry limits, and unknown-default formatting behave safely', () => {
  assert.equal(MAX_ORDER_CALL_ATTEMPTS, 3);
  assert.equal(getCallStatusMeta('completed').label, 'Completed');
  assert.equal(getCallStatusMeta('no_answer').label, 'Missed / No answer');
  assert.equal(getCallStatusMeta(undefined).label, 'Not started');

  assert.equal(isCallRetryable('no_answer', 1), true);
  assert.equal(isCallRetryable('failed', 2), true);
  assert.equal(isCallRetryable('failed', 3), false);
  assert.equal(isCallRetryable('completed', 1), false);
  assert.equal(isCallRetryable('queued', 0), false);

  assert.equal(formatExtractedField(undefined), 'Unknown');
  assert.equal(formatExtractedField(null), 'Unknown');
  assert.equal(formatExtractedField('unknown'), 'Unknown');
  assert.equal(formatExtractedField('  Unknown  '), 'Unknown');
  assert.equal(formatExtractedField('24 months OEM warranty'), '24 months OEM warranty');
});

test('Buyer & Supplier order UIs show unconfirmed call disclosures without phone leaks', () => {
  const buyerDiscoverySrc = fs.readFileSync(
    path.join(ROOT, 'src/components/BuyerOrderDiscoverySection.tsx'),
    'utf8',
  );
  assert.ok(
    buyerDiscoverySrc.includes('Call (Unconfirmed)') &&
      buyerDiscoverySrc.includes('Phone call terms remain unconfirmed'),
    'Must label phone call extracts unconfirmed',
  );
  assert.ok(buyerDiscoverySrc.includes('Side-by-Side Supplier Comparison'), 'Must include Phase 2 comparison table');
  assert.ok(!buyerDiscoverySrc.includes('9876543210'), 'Must never hardcode any phone numbers');

  const ordersSrc = fs.readFileSync(
    path.join(ROOT, 'src/pages/QuotationsPage.tsx'),
    'utf8',
  );
  assert.ok(ordersSrc.includes('AI Voice Call Activity'), 'Supplier Orders must display supplier own call activity');
  assert.ok(ordersSrc.includes('Phone responses are advisory only'), 'Supplier Orders must keep advisory disclaimer');
});
