import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildCallComparisonRows,
  computeAiCollectionSummary,
  computeTransparentRecommendation,
  groupVoiceQuotationsByProduct,
  maskPhoneDisplay,
  normalizeCallStatusLabel,
  selectListingIdsForCalling,
  summarizeCallBatchStatuses,
} from './buyerCalling.ts';
import type {
  BuyerVoiceQuotationRecord,
  CallRecordView,
  PreparedCallSupplier,
} from '../firebase/functions.ts';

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

test('Buyer Call & Test Call route, Sidebar, VoiceQuotationsSection and role guards are connected cleanly', () => {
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
  assert.ok(
    buyerPageSrc.includes('/buyer/calls'),
    'BuyerAgentPage must navigate calling action to dedicated Call & Test Call route',
  );

  const callingPageSrc = fs.readFileSync(path.join(ROOT, 'src/pages/BuyerVoiceCallingPage.tsx'), 'utf8');
  assert.ok(callingPageSrc.includes('AI Supplier Calling'), 'Must display AI Supplier Calling title');
  assert.ok(callingPageSrc.includes('Start Conversation'), 'Must display voice assistant Start Conversation control');
  assert.ok(callingPageSrc.includes('Start AI Supplier Calls'), 'Must expose Start AI Supplier Calls button');
  assert.ok(callingPageSrc.includes('View Collected Quotations'), 'Must link to collected quotations');
  assert.ok(callingPageSrc.includes('View AI Collection Summary'), 'Must link to AI collection summary');

  const sidebarSrc = fs.readFileSync(path.join(ROOT, 'src/components/Sidebar.tsx'), 'utf8');
  assert.ok(sidebarSrc.includes("to: '/buyer/calls'") && sidebarSrc.includes('Call & Test Call'), 'Sidebar must link Call & Test Call to /buyer/calls');

  const appSrc = fs.readFileSync(path.join(ROOT, 'src/App.tsx'), 'utf8');
  assert.ok(appSrc.includes('path="calls"'), 'App must register /buyer/calls under buyer ProtectedRoute');
  assert.ok(appSrc.includes("location.pathname === '/buyer/calls'"), 'Floating widget must only unlock on authenticated /buyer/calls');

  const voiceQuotesSrc = fs.readFileSync(path.join(ROOT, 'src/components/VoiceQuotationsSection.tsx'), 'utf8');
  assert.ok(voiceQuotesSrc.includes('View AI Collection Summary'), 'Quotations page must render AI Collection Summary button');
  assert.ok(voiceQuotesSrc.includes('Supplier Price Comparison'), 'Quotations page must include price chart');
  assert.ok(voiceQuotesSrc.includes('Transparent AI Recommendation'), 'Quotations page must include transparent recommendation');

  const supplierDashSrc = fs.readFileSync(path.join(ROOT, 'src/pages/SupplierDashboard.tsx'), 'utf8');
  assert.ok(supplierDashSrc.includes('AI Voice Call Consent'), 'Supplier Dashboard must provide AI Voice Call Consent control');
  assert.ok(supplierDashSrc.includes('updateSupplierCallConsent'), 'Supplier Dashboard must invoke authenticated consent backend');
});

test('groupVoiceQuotationsByProduct, computeAiCollectionSummary and computeTransparentRecommendation aggregate actual values', () => {
  const sample: BuyerVoiceQuotationRecord[] = [
    {
      id: 'c1',
      quotationId: 'c1',
      callId: 'c1',
      batchId: 'b1',
      callSessionId: 's1',
      enquiryId: 'e1',
      productId: 'p1',
      listingId: 'l1',
      supplierId: 'sup1',
      supplierCompanyName: 'Supplier A',
      supplierContactPerson: 'Ramesh',
      supplierPhone: '+919820011111',
      supplierLocation: 'Hingna MIDC, Nagpur',
      productName: 'Industrial Motor',
      partNumber: 'IM-55',
      modelNumber: 'M-5',
      brand: 'ABB',
      requestedQuantity: 15,
      callStatus: 'completed',
      callDuration: 38,
      availability: 'in_stock',
      unitPrice: 12000,
      currency: 'INR',
      availableQuantity: 20,
      deliveryTimeDays: 3,
      deliveryEstimate: '3 days',
      moq: 5,
      shippingCost: 250,
      bulkPricing: '5% off above 25',
      warranty: '12 months',
      paymentTerms: 'Net 15',
      taxInfo: '18% GST extra',
      supplierRemarks: 'Immediate dispatch possible',
      callSummary: 'Stock confirmed',
      status: 'responded',
      informationSource: 'ai_voice_call',
      isFormalQuotation: false,
      collectedAtMs: 1000,
    },
    {
      id: 'c2',
      quotationId: 'c2',
      callId: 'c2',
      batchId: 'b1',
      callSessionId: 's1',
      enquiryId: 'e1',
      productId: 'p1',
      listingId: 'l2',
      supplierId: 'sup2',
      supplierCompanyName: 'Supplier B',
      supplierContactPerson: 'Suresh',
      supplierPhone: '+919820022222',
      supplierLocation: 'Butibori MIDC, Nagpur',
      productName: 'Industrial Motor',
      partNumber: 'IM-55',
      modelNumber: 'M-5',
      brand: 'ABB',
      requestedQuantity: 15,
      callStatus: 'completed',
      callDuration: 41,
      availability: 'in_stock',
      unitPrice: 11500,
      currency: 'INR',
      availableQuantity: 15,
      deliveryTimeDays: 5,
      deliveryEstimate: '5 days',
      moq: 10,
      shippingCost: 400,
      bulkPricing: 'unknown',
      warranty: '6 months',
      paymentTerms: 'Advance',
      taxInfo: '18% GST',
      supplierRemarks: 'Dispatch Friday',
      callSummary: 'Stock confirmed',
      status: 'responded',
      informationSource: 'ai_voice_call',
      isFormalQuotation: false,
      collectedAtMs: 1001,
    },
    {
      id: 'c3',
      quotationId: 'c3',
      callId: 'c3',
      batchId: 'b1',
      callSessionId: 's1',
      enquiryId: 'e1',
      productId: 'p1',
      listingId: 'l3',
      supplierId: 'sup3',
      supplierCompanyName: 'Supplier C',
      supplierContactPerson: 'Mahesh',
      supplierPhone: '+919820033333',
      supplierLocation: 'Kamptee Road, Nagpur',
      productName: 'Industrial Motor',
      partNumber: 'IM-55',
      modelNumber: 'M-5',
      brand: 'ABB',
      requestedQuantity: 15,
      callStatus: 'no_answer',
      callDuration: 0,
      availability: 'unknown',
      unitPrice: null,
      currency: 'INR',
      availableQuantity: null,
      deliveryTimeDays: null,
      deliveryEstimate: 'unknown',
      moq: null,
      shippingCost: null,
      bulkPricing: 'unknown',
      warranty: 'unknown',
      paymentTerms: 'unknown',
      taxInfo: 'unknown',
      supplierRemarks: '',
      callSummary: 'Missed call',
      status: 'no_response',
      informationSource: 'ai_voice_call',
      isFormalQuotation: false,
      collectedAtMs: 1002,
    },
  ];

  const groups = groupVoiceQuotationsByProduct(sample);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].rows.length, 3);

  const summary = computeAiCollectionSummary(groups[0]);
  assert.equal(summary.suppliersIdentified, 3);
  assert.equal(summary.callsAttempted, 3);
  assert.equal(summary.successfulCalls, 2);
  assert.equal(summary.supplierResponses, 2);
  assert.ok(summary.bestAvailablePrice.includes('11,500'));
  assert.ok(summary.bestAvailability.includes('20'));
  assert.ok(summary.fastestDelivery.includes('3 day'));
  assert.equal(summary.unansweredSuppliers.length, 1);
  assert.ok(summary.unansweredSuppliers[0].includes('Supplier C'));

  const rec = computeTransparentRecommendation(groups[0].rows);
  assert.equal(rec.lowestPrice?.supplier, 'Supplier B');
  assert.equal(rec.fastestDelivery?.supplier, 'Supplier A');
  assert.equal(rec.highestAvailability?.supplier, 'Supplier A');
  assert.ok(rec.bestOverallMatch?.reason.includes('Buyer approval is still required'));
});

test('buyer calling modals default to selectable Simulated Practice Calls and pass practiceSimulationConfirmed cleanly', () => {
  const pageSrc = fs.readFileSync(
    path.join(ROOT, 'src', 'pages', 'BuyerVoiceCallingPage.tsx'),
    'utf8',
  );
  const panelSrc = fs.readFileSync(
    path.join(ROOT, 'src', 'components', 'BuyerCallPanel.tsx'),
    'utf8',
  );

  // Dedicated BuyerVoiceCallingPage defaults to mock_demo, highlights SELECTED, disables real mode cleanly
  assert.ok(pageSrc.includes("setCallMode('mock_demo')"));
  assert.ok(pageSrc.includes('disabled={!realTestModeAllowed || launchingCalls}'));
  assert.ok(pageSrc.includes("callMode === 'mock_demo' && ("));
  assert.ok(pageSrc.includes('Simulation Confirmation:'));
  assert.ok(pageSrc.includes('practiceSimulationConfirmed: true'));
  assert.ok(pageSrc.includes('Start Simulated Practice Calls'));

  // Shared BuyerCallPanel mirrors selectable mock_demo default, disabled real test mode, and simulation checkbox
  assert.ok(panelSrc.includes('disabled={launching || !canSelectRealMode}'));
  assert.ok(panelSrc.includes('Simulated Call (Practice)'));
  assert.ok(panelSrc.includes('Simulation Confirmation:'));
  assert.ok(panelSrc.includes('practiceSimulationConfirmed'));

  // BuyerAgentPage -> BuyerVoiceCallingPage carries product/spec context into OmniDimension voice turns
  const agentPageSrc = fs.readFileSync(
    path.join(ROOT, 'src', 'pages', 'BuyerAgentPage.tsx'),
    'utf8',
  );
  assert.ok(agentPageSrc.includes("qs.set('specs'"));
  assert.ok(pageSrc.includes("specifications: params.get('specs') || ''"));
  assert.ok(pageSrc.includes('specifications: productCtx.specifications'));
});

test('maskPhoneDisplay masks raw supplier numbers while preserving masked/simulated labels', () => {
  assert.equal(maskPhoneDisplay('+919822224400'), '+91 ••••••4400');
  assert.equal(maskPhoneDisplay('9822224400'), '••••••4400');
  assert.equal(maskPhoneDisplay('+91 ••••••4400'), '+91 ••••••4400');
  assert.equal(maskPhoneDisplay('Simulated (No real phone used)'), 'Simulated (No real phone used)');
  assert.equal(maskPhoneDisplay(''), 'Contact pending');
});
