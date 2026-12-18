import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildCallComparisonRows,
  normalizeCallStatusLabel,
  selectListingIdsForCalling,
  summarizeCallBatchStatuses,
} from './buyerCalling.ts';
import type { CallRecordView, PreparedCallSupplier } from '../firebase/functions.ts';

const ROOT = path.resolve(import.meta.dirname, '..', '..');

test('normalizeCallStatusLabel and summarizeCallBatchStatuses cover all live call stages', () => {
  assert.equal(normalizeCallStatusLabel('queued'), 'Queued');
  assert.equal(normalizeCallStatusLabel('initiating'), 'Calling');
  assert.equal(normalizeCallStatusLabel('ringing'), 'Calling');
  assert.equal(normalizeCallStatusLabel('connected'), 'Connected');
  assert.equal(normalizeCallStatusLabel('completed'), 'Completed');
  assert.equal(normalizeCallStatusLabel('no_answer'), 'No answer');
  assert.equal(normalizeCallStatusLabel('busy'), 'No answer');
  assert.equal(normalizeCallStatusLabel('failed'), 'Failed');

  const summary = summarizeCallBatchStatuses([
    { status: 'queued' },
    { status: 'initiating' },
    { status: 'ringing' },
    { status: 'connected' },
    { status: 'completed' },
    { status: 'no_answer' },
    { status: 'failed' },
  ]);

  assert.deepEqual(summary, {
    total: 7,
    queued: 1,
    calling: 2,
    connected: 1,
    completed: 1,
    noAnswer: 1,
    failed: 1,
    cancelled: 0,
  });
});

test('selectListingIdsForCalling prioritizes opted-in suppliers and respects max batch size', () => {
  const prepared: PreparedCallSupplier[] = [
    {
      listingId: 'l1',
      supplierCompanyName: 'Opted Out Co',
      location: 'Nagpur',
      productName: 'Bearing',
      partNumber: '6205',
      brand: 'SKF',
      aiCallEligible: false,
      ineligibleReason: 'Not opted in',
      maskedPhone: 'Not set',
      matchesTestAllowlist: false,
      preferredLanguage: 'mr-IN',
      recordingConsent: false,
    },
    {
      listingId: 'l2',
      supplierCompanyName: 'Opted In Alpha',
      location: 'Nagpur',
      productName: 'Bearing',
      partNumber: '6205',
      brand: 'SKF',
      aiCallEligible: true,
      ineligibleReason: null,
      maskedPhone: '+91 ••••••1111',
      matchesTestAllowlist: false,
      preferredLanguage: 'mr-IN',
      recordingConsent: true,
    },
    {
      listingId: 'l3',
      supplierCompanyName: 'Opted In Beta',
      location: 'Pune',
      productName: 'Bearing',
      partNumber: '6205',
      brand: 'SKF',
      aiCallEligible: true,
      ineligibleReason: null,
      maskedPhone: '+91 ••••••2222',
      matchesTestAllowlist: false,
      preferredLanguage: 'en-IN',
      recordingConsent: true,
    },
  ];

  assert.deepEqual(
    selectListingIdsForCalling(['l1', 'l2', 'l3', 'l4', 'l5', 'l6'], prepared, [], 5),
    ['l2', 'l3'],
  );

  // When no supplier is opted in yet, still surfaces up to 5 visible listings so the modal explains consent status.
  assert.deepEqual(
    selectListingIdsForCalling(['a', 'b', 'c', 'd', 'e', 'f'], [], [], 5),
    ['a', 'b', 'c', 'd', 'e'],
  );
});

test('buildCallComparisonRows compares responses honestly and keeps phone extracts separate from formal quotes', () => {
  const calls: CallRecordView[] = [
    {
      callId: 'c1',
      batchId: 'b1',
      supplierCompanyName: 'Apex Bearings',
      maskedPhone: '+91 ••••••1234',
      listingId: 'l1',
      productName: 'SKF Bearing',
      partNumber: '6205-2RS',
      brand: 'SKF',
      machineModel: 'HAAS VF2',
      quantity: 5,
      language: 'en-IN',
      mode: 'mock_demo',
      isDemoMode: true,
      status: 'completed',
      attempts: 1,
      durationSeconds: 42,
      informationSource: 'phone_call_unconfirmed',
      transcriptAvailable: true,
      transcript: 'AI: Hello\nSupplier: Yes 10 units at INR 850',
      callSummary: 'In stock 10 units',
      extracted: {
        availability: 'in_stock',
        availableQuantity: 10,
        unitPrice: 850,
        currency: 'INR',
        deliveryTimeDays: 2,
        deliveryCharges: 100,
        taxInfo: '18% GST extra',
        validityNote: '3 days',
        supplierNotes: 'OEM sealed box ready',
        informationSource: 'phone_call_unconfirmed',
      },
      createdAtMs: 1000,
      completedAtMs: 2000,
    },
    {
      callId: 'c2',
      batchId: 'b1',
      supplierCompanyName: 'Precision Spares',
      maskedPhone: '+91 ••••••9999',
      listingId: 'l2',
      productName: 'SKF Bearing',
      partNumber: '6205-2RS',
      brand: 'SKF',
      machineModel: 'HAAS VF2',
      quantity: 5,
      language: 'en-IN',
      mode: 'mock_demo',
      isDemoMode: true,
      status: 'no_answer',
      attempts: 1,
      durationSeconds: 0,
      informationSource: 'phone_call_unconfirmed',
      transcriptAvailable: false,
      transcript: '',
      callSummary: 'No answer from supplier',
      extracted: null,
      createdAtMs: 1000,
      completedAtMs: 2000,
    },
  ];

  const rows = buildCallComparisonRows(calls);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].supplierName, 'Apex Bearings');
  assert.equal(rows[0].availability, 'in stock');
  assert.equal(rows[0].quantityConfirmed, '10 unit(s)');
  assert.equal(rows[0].priceQuoted, 'INR 850');
  assert.equal(rows[0].deliveryEstimate, '2 day(s)');
  assert.equal(rows[0].callStatus, 'Completed');
  assert.equal(rows[0].isFormalQuotation, false);

  assert.equal(rows[1].availability, 'Unconfirmed');
  assert.equal(rows[1].quantityConfirmed, 'Unconfirmed');
  assert.equal(rows[1].priceQuoted, 'Unconfirmed');
  assert.equal(rows[1].deliveryEstimate, 'Unconfirmed');
  assert.equal(rows[1].callStatus, 'No answer');
  assert.equal(rows[1].isFormalQuotation, false);
});

test('BuyerAgentPage and BuyerCallPanel expose AI SUPPLIER CALLING authorization and comparison UI', () => {
  const buyerPageSrc = fs.readFileSync(path.join(ROOT, 'src/pages/BuyerAgentPage.tsx'), 'utf8');
  assert.ok(buyerPageSrc.includes('AI SUPPLIER CALLING'), 'BuyerAgentPage must render AI SUPPLIER CALLING section');
  assert.ok(
    buyerPageSrc.includes('Authorize AI Agent to Make Calls'),
    'BuyerAgentPage must render Authorize AI Agent to Make Calls button',
  );
  assert.ok(
    buyerPageSrc.includes('runCatalogueDiscovery(nextConfirmed)'),
    'Submitting requirement must trigger supplier discovery automatically',
  );

  const callPanelSrc = fs.readFileSync(path.join(ROOT, 'src/components/BuyerCallPanel.tsx'), 'utf8');
  assert.ok(
    callPanelSrc.includes('Supplier Response Comparison (Advisory Call Extracts)'),
    'BuyerCallPanel must include comparison table',
  );
  assert.ok(
    callPanelSrc.includes('Unconfirmed phone extracts'),
    'Comparison table must separate phone extracts from formal quotes',
  );
  assert.ok(
    callPanelSrc.includes('authorizeBuyerCallBatch'),
    'BuyerCallPanel must invoke authorizeBuyerCallBatch',
  );
});
