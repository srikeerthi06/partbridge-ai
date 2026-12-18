
import {
  getFunctions,
  httpsCallable,
  connectFunctionsEmulator,
} from "firebase/functions";
import {
  ref,
  uploadBytes,
} from "firebase/storage";

import app, { auth, storage } from "./firebase";
import type { AppLanguage } from "../utils/languages";

const functions = getFunctions(app, "asia-south1");

if (import.meta.env.DEV) {
  const functionsPort = Number(import.meta.env.VITE_FIREBASE_FUNCTIONS_EMULATOR_PORT || 5001);
  connectFunctionsEmulator(functions, "127.0.0.1", functionsPort);
}

// ---------------- REGISTRATION ----------------

export interface RegistrationRequest {
  role: "buyer" | "supplier";
  name: string;
  companyName: string;
  phone: string;
  industry: string;
  location: string;
  shopAddress?: string;
  city?: string;
  state?: string;
  latitude?: number | null;
  longitude?: number | null;
  productCategories?: string[];
}

interface RegistrationResponse {
  success: boolean;
  status: "active";
  message: string;
}

const registerAccountCallable =
  httpsCallable<RegistrationRequest, RegistrationResponse>(
    functions,
    "requestAccountRegistration"
  );

export async function requestAccountRegistration(
  data: RegistrationRequest
): Promise<RegistrationResponse> {
  const result = await registerAccountCallable(data);
  return result.data;
}

// ---------------- BUYER ENQUIRY ----------------

export interface CreateBuyerEnquiryRequest {
  idempotencyKey: string;
  modelNumber: string;
  partNumber?: string;
  brand?: string;
  quantity?: number;
  description: string;
  contentType?: string;
  deliveryAddress?: string;
}

export interface BuyerEnquiryUploadSession {
  success: boolean;
  enquiryId: string;
  status: string;
  uploadPath?: string;
  contentType?: string;
}

export interface FinalizeBuyerEnquiryRequest {
  idempotencyKey: string;
  enquiryId: string;
}

export interface BuyerEnquiryResponse {
  success: boolean;
  enquiryId: string;
  status?: string;
  message?: string;
}

const createBuyerEnquiryCallable =
  httpsCallable<
    CreateBuyerEnquiryRequest,
    BuyerEnquiryUploadSession
  >(functions, "createBuyerEnquiryUploadSession");

const finalizeBuyerEnquiryCallable =
  httpsCallable<
    FinalizeBuyerEnquiryRequest,
    BuyerEnquiryResponse
  >(functions, "finalizeBuyerEnquiry");

export async function createBuyerEnquiryUploadSession(
  data: CreateBuyerEnquiryRequest
): Promise<BuyerEnquiryUploadSession> {
  const result = await createBuyerEnquiryCallable(data);
  return result.data;
}

export async function uploadBuyerEnquiryPhoto(
  session: BuyerEnquiryUploadSession,
  file: File
): Promise<void> {
  const user = auth.currentUser;

  if (!user) {
    throw new Error("Please sign in before uploading an image.");
  }

  if (
    !session.enquiryId ||
    !/^[a-f0-9]{32}$/.test(session.enquiryId) ||
    !session.uploadPath ||
    !session.contentType ||
    session.status !== "awaiting_upload"
  ) {
    throw new Error("The upload session is invalid or has expired.");
  }

  const expectedPrefix =
    `tenants/${user.uid}/enquiry_uploads/${session.enquiryId}/`;

  if (
    !session.uploadPath.startsWith(expectedPrefix) ||
    session.uploadPath.includes("..")
  ) {
    throw new Error("The server returned an invalid upload path.");
  }

  if (file.type && file.type !== session.contentType) {
    throw new Error("The selected image type does not match the upload session.");
  }

  const imageRef = ref(storage, session.uploadPath);

  await uploadBytes(imageRef, file, {
    contentType: session.contentType,
    customMetadata: {
      ownerUid: user.uid,
      enquiryId: session.enquiryId,
    },
  });
}

export async function finalizeBuyerEnquiry(
  data: FinalizeBuyerEnquiryRequest
): Promise<BuyerEnquiryResponse> {
  const result = await finalizeBuyerEnquiryCallable(data);
  return result.data;
}

// ---------------- MARKETPLACE (Stage 1) ----------------
// Typed wrappers over the secure Cloud Functions. The client never sends a
// supplier ID, buyer ID, tenant ID or role: identity comes from Firebase Auth
// on the server.

export interface InventoryItemInput {
  itemId?: string;
  idempotencyKey?: string;
  productName: string;
  partNumber: string;
  brand: string;
  compatibleModels?: string[];
  specifications?: string;
  category?: string;
  quantity: number;
  unitPrice: number;
  currency?: "INR" | "USD" | "EUR";
  grade?: "oem" | "genuine" | "aftermarket" | "refurbished" | "unspecified";
  leadTimeDays?: number;
  deliveryInfo?: string;
  listed?: boolean;
  status?: "active" | "archived";
}

export interface CatalogueSearchRequest {
  partNumber?: string;
  machineModel?: string;
  brand?: string;
  keywords?: string;
  limit?: number;
}

export interface CatalogueResult {
  listingId: string;
  companyName: string;
  location: string;
  shopAddress?: string;
  city?: string | null;
  state?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  productName: string;
  partNumber: string;
  brand: string;
  category: string;
  grade: string;
  compatibleModels: string[];
  availability: "in_stock" | "limited" | "out_of_stock";
  leadTimeDays: number;
  verificationStatus: string;
  informationSource: "catalogue";
  matchReasons: string[];
  relevance: number;
}

export interface QuotationRequestInput {
  idempotencyKey: string;
  listingIds: string[];
  quantity: number;
  requirementSummary: string;
  deliveryLocation: string;
  requiredByDate?: string;
  buyerConfirmation: true;
}

export interface QuotationDecisionInput {
  idempotencyKey?: string;
  quoteId: string;
  decision: "quote" | "decline";
  unitPrice?: number;
  offeredQuantity?: number;
  currency?: "INR" | "USD" | "EUR";
  deliveryCharges?: number;
  taxInfo?: string;
  termsAndConditions?: string;
  validUntilMs?: number;
  notes?: string;
  leadTimeDays?: number;
  supplierConfirmation: true;
}

export interface PlaceOrderInput {
  idempotencyKey: string;
  quoteId: string;
  quantity: number;
  deliveryAddress: string;
  buyerConfirmation: true;
}

export interface PlaceOrderResult {
  success: boolean;
  orderId: string;
  quoteId: string;
  quantity: number;
  status: "pending_supplier_acceptance";
  paymentStatus: "not_started";
  totalAmount: number;
  currency: string;
}

export interface TenantRecord {
  id: string;
  status: string;
  [field: string]: unknown;
}

export const upsertInventoryItem = async (data: InventoryItemInput) =>
  (await httpsCallable<
    InventoryItemInput,
    { success: boolean; itemId: string; listed: boolean }
  >(functions, "upsertInventoryItem")(data)).data;

export const searchCatalogue = async (data: CatalogueSearchRequest) =>
  (await httpsCallable<
    CatalogueSearchRequest,
    { success: boolean; informationSource: "catalogue";
      results: CatalogueResult[] }
  >(functions, "searchCatalogue")(data)).data;

export const requestQuotations = async (data: QuotationRequestInput) =>
  (await httpsCallable<
    QuotationRequestInput,
    { success: boolean;
      quotations: { quoteId: string; supplierCompanyName: string;
        productName: string; status: string }[] }
  >(functions, "requestQuotations")(data)).data;

export const respondToQuotation = async (data: QuotationDecisionInput) =>
  (await httpsCallable<
    QuotationDecisionInput,
    { success: boolean; quoteId: string; status: string }
  >(functions, "respondToQuotation")(data)).data;

export const placeOrder = async (data: PlaceOrderInput) =>
  (await httpsCallable<PlaceOrderInput, PlaceOrderResult>(
    functions, "placeOrder")(data)).data;

export const respondToOrder = async (
  data: {
    orderId: string;
    decision: "accept" | "reject";
    reason?: string;
    supplierConfirmation: true;
  },
) =>
  (await httpsCallable<
    {
      orderId: string;
      decision: "accept" | "reject";
      reason?: string;
      supplierConfirmation: true;
    },
    { success: boolean; orderId: string; status: string }
  >(functions, "respondToOrder")(data)).data;

export interface BuyerEnquiryRecord {
  id: string;
  enquiryId: string;
  modelNumber: string;
  partNumber: string | null;
  brand?: string | null;
  quantity: number;
  description: string;
  deliveryAddress?: string | null;
  status: string;
  createdAt: number | null;
  submittedAt: number | null;
  photo: { contentType: string; sizeBytes: number; verified: boolean } | null;
}

export interface BuyerDeliveryAddressInput {
  place?: string;
  mandal?: string;
  district?: string;
  state?: string;
  pincode?: string;
  country?: string;
  formattedAddress?: string;
}

export interface BuyerDeliveryAddressRecord {
  place: string;
  mandal: string;
  district: string;
  state: string;
  pincode: string;
  country: string;
  formattedAddress: string;
}

export const updateMyBuyerAddress = async (data: BuyerDeliveryAddressInput) =>
  (await httpsCallable<
    BuyerDeliveryAddressInput,
    { success: boolean; deliveryAddress: BuyerDeliveryAddressRecord }
  >(functions, "updateMyBuyerAddress")(data)).data;

export const listMyEnquiries = async (data: { limit?: number } = {}) =>
  (await httpsCallable<
    { limit?: number },
    { success: boolean; records: BuyerEnquiryRecord[] }
  >(functions, "listMyEnquiries")(data)).data;

export const listTenantRecords = async (
  data: { kind: "quotations" | "orders"; limit?: number },
) =>
  (await httpsCallable<
    { kind: "quotations" | "orders"; limit?: number },
    { success: boolean; records: TenantRecord[] }
  >(functions, "listTenantRecords")(data)).data;


export const listSupplierInventory = async (data: { limit?: number } = {}) =>
  (await httpsCallable<
    { limit?: number },
    { success: boolean; records: (TenantRecord & {
      productName: string; partNumber: string; brand: string; category: string;
      quantity: number; unitPrice: number; currency: string; leadTimeDays?: number; specifications?: string;
      deliveryInfo?: string; status: string; listed: boolean; compatibleModels?: string[];
      grade?: 'oem' | 'genuine' | 'aftermarket' | 'refurbished' | 'unspecified';
    })[] }
  >(functions, "listSupplierInventory")(data)).data;

export const updateMyLanguagePreference = async (data: {
  preferredLanguage: AppLanguage;
}) =>
  (await httpsCallable<
    { preferredLanguage: AppLanguage },
    { success: boolean; preferredLanguage: AppLanguage }
  >(functions, "updateMyLanguagePreference")(data)).data;

export interface SupplierLocationInput {
  shopAddress: string;
  city?: string;
  state?: string;
  latitude?: number | null;
  longitude?: number | null;
}

export interface SupplierLocationRecord {
  shopAddress: string;
  city: string;
  state: string;
  location: string;
  latitude: number | null;
  longitude: number | null;
}

export const updateMySupplierLocation = async (data: SupplierLocationInput) =>
  (await httpsCallable<
    SupplierLocationInput,
    { success: boolean; location: SupplierLocationRecord }
  >(functions, "updateMySupplierLocation")(data)).data;

export interface SupplierCallConsentRecord {
  optedIn: boolean;
  preferredLanguage: AppLanguage;
  recordingConsent: boolean;
  policyVersion: string;
  optedInAtMs: number | null;
  withdrawnAtMs: number | null;
  validPhone?: boolean;
  maskedPhone: string;
  ownPhone?: string;
}

export type CallMode = 'mock_demo' | 'real_test';

export interface RealTestCallReadiness {
  allowlistConfigured: boolean;
  maskedAllowlistPhone: string;
  providerReady: boolean;
  providerName: string | null;
  missingRequirements: string[];
}

export interface PreparedCallSupplier {
  listingId: string;
  supplierCompanyName: string;
  location: string;
  productName: string;
  partNumber: string;
  brand: string;
  aiCallEligible: boolean;
  matchesTestAllowlist?: boolean;
  maskedPhone: string;
  ineligibleReason: string | null;
  preferredLanguage: AppLanguage;
  recordingConsent: boolean;
}

export interface CallExtractResult {
  requestedPartNumber?: string;
  compatibleModels?: string;
  availability: string;
  availableQuantity: number | null;
  partGrade?: string;
  condition?: string;
  unitPrice: number | null;
  currency: string;
  deliveryTimeDays: number | null;
  deliveryCharges: number | null;
  totalEstimatedPrice?: number | null;
  taxInfo: string;
  warranty?: string;
  returnPolicy?: string;
  deliveryEstimate?: string;
  supplierDecision?: string;
  validityNote: string;
  supplierNotes: string;
  informationSource: 'phone_call_unconfirmed';
}

export interface CallRecordView {
  callId: string;
  batchId: string;
  sessionId?: string;
  listingId: string;
  parentBuyerOrderId?: string;
  buyerOrderRef?: string;
  supplierOrderId?: string;
  supplierOrderRef?: string;
  supplierCompanyName?: string;
  buyerCompanyName?: string;
  maskedPhone?: string;
  productName: string;
  partNumber: string;
  brand: string;
  machineModel: string;
  quantity: number;
  language: AppLanguage;
  mode: string;
  callMode?: CallMode;
  isDemoMode: boolean;
  status: string;
  processingStatus?: string;
  errorStatus?: string;
  agentRef?: string;
  durationSeconds: number;
  attempts: number;
  initiatedAtMs?: number | null;
  completedAtMs?: number | null;
  informationSource: 'phone_call_unconfirmed';
  callSummary: string;
  extracted: CallExtractResult | null;
  transcript: string | null;
  transcriptAvailable: boolean;
  createdAtMs: number;
}

export interface CallBatchView {
  batchId: string;
  mode: string;
  callMode?: CallMode;
  isDemoMode: boolean;
  language: AppLanguage;
  maxConcurrentCalls: number;
  quantity: number;
  machineModel: string;
  partNumber: string;
  brand: string;
  callPurpose: string;
  authorizedAtMs: number;
  calls: CallRecordView[];
}

export const getSupplierCallConsent = async () =>
  (await httpsCallable<
    Record<string, never>,
    { success: boolean; consent: SupplierCallConsentRecord }
  >(functions, "getSupplierCallConsent")({})).data;

export const updateSupplierCallConsent = async (data: {
  optedIn: boolean;
  preferredLanguage: AppLanguage;
  policyVersion: string;
  recordingConsent: boolean;
  phone?: string;
}) =>
  (await httpsCallable<
    typeof data,
    { success: boolean; consent: SupplierCallConsentRecord }
  >(functions, "updateSupplierCallConsent")(data)).data;

export const prepareBuyerCallBatch = async (data: { listingIds: string[] }) =>
  (await httpsCallable<
    { listingIds: string[] },
    {
      success: boolean;
      mode: string;
      isDemoMode: boolean;
      estimatedCostPerMinInr: number;
      policyNotice: string;
      realTestCall?: RealTestCallReadiness;
      suppliers: PreparedCallSupplier[];
    }
  >(functions, "prepareBuyerCallBatch")(data)).data;

export const authorizeBuyerCallBatch = async (data: {
  idempotencyKey: string;
  listingIds: string[];
  quantity: number;
  machineModel: string;
  partNumber: string;
  brand: string;
  callPurpose: string;
  language: AppLanguage;
  maxConcurrentCalls: number;
  buyerConfirmation: true;
  recordingNoticeAcknowledged: true;
  callMode?: CallMode;
  testCallConfirmation?: boolean;
}) =>
  (await httpsCallable<
    typeof data,
    {
      success: boolean;
      batchId: string;
      mode: string;
      callMode?: CallMode;
      isDemoMode: boolean;
      maxConcurrentCalls: number;
      calls: CallRecordView[];
    }
  >(functions, "authorizeBuyerCallBatch")(data)).data;

export const cancelPendingCalls = async (data: { batchId: string }) =>
  (await httpsCallable<
    { batchId: string },
    { success: boolean; batchId: string; cancelledCount: number }
  >(functions, "cancelPendingCalls")(data)).data;

export const listBuyerCallBatches = async (data: { limit?: number } = {}) =>
  (await httpsCallable<
    { limit?: number },
    { success: boolean; batches: CallBatchView[] }
  >(functions, "listBuyerCallBatches")(data)).data;

export const listSupplierCalls = async (data: { limit?: number } = {}) =>
  (await httpsCallable<
    { limit?: number },
    { success: boolean; calls: CallRecordView[] }
  >(functions, "listSupplierCalls")(data)).data;

// ---------------- PHASE 1: PROCUREMENT ORDER WORKFLOW & PRESENCE ----------------

export interface OrderDiscoverySupplier {
  supplierMatchId: string;
  supplierOrderId: string;
  supplierOrderRef: string;
  listingId: string;
  supplierCompanyName: string;
  location: string;
  shopAddress?: string;
  city?: string | null;
  state?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  hasCoordinates?: boolean;
  distanceKm?: number | null;
  productName: string;
  partNumber: string;
  brand?: string;
  compatibleModels?: string[];
  availability: "in_stock" | "limited" | "out_of_stock";
  meetsRequestedQuantity?: boolean;
  leadTimeDays?: number;
  verificationStatus?: string;
  matchReasons?: string[];
  relevance?: number;
  presenceStatus?: "online" | "offline" | "unknown";
  lastSeenAtMs?: number | null;
  callConsentEligible?: boolean;
  callIneligibleReason?: string | null;
  preferredLanguage?: AppLanguage;
  discoveryStatus: string;
  supplierResponseStatus: string;
  quotationId?: string | null;
  quotationStatus: string;
  callId?: string;
  callBatchId?: string;
  callStatus?: string;
  callProcessingStatus?: string;
  callErrorStatus?: string;
  callAttemptCount?: number;
  callDurationSeconds?: number;
  callDateMs?: number | null;
  callCompletedAtMs?: number | null;
  callSummary?: string;
  callExtracted?: CallExtractResult | null;
  callTranscript?: string | null;
  callTranscriptAvailable?: boolean;
  callAgentRef?: string;
  callInformationSource?: 'phone_call_unconfirmed';
  quotedUnitPrice?: number;
  quotedQuantity?: number;
  deliveryCharges?: number;
  totalAmount?: number;
  currency?: string;
  validUntilMs?: number;
  taxInfo?: string;
  termsAndConditions?: string;
  matchedAtMs?: number | null;
  contactedAtMs?: number | null;
  respondedAtMs?: number | null;
}

export interface CreateBuyerOrderRequestInput {
  idempotencyKey: string;
  enquiryId?: string;
  productName?: string;
  partNumber?: string;
  modelNumber?: string;
  brand?: string;
  description: string;
  quantity: number;
  deliveryAddress: string;
  buyerLatitude?: number | null;
  buyerLongitude?: number | null;
  contactMatchedSuppliers?: boolean;
  buyerConfirmation?: boolean;
}

export interface CreateBuyerOrderRequestResult {
  success: boolean;
  orderId: string;
  buyerOrderRef: string;
  status: string;
  discoveryStatus: string;
  matchedSupplierCount: number;
  discoverySuppliers: OrderDiscoverySupplier[];
}

export const updateMyPresence = async (data: {
  status: "online" | "offline";
}) =>
  (await httpsCallable<
    { status: "online" | "offline" },
    { success: boolean; presenceStatus: string; lastSeenAtMs: number }
  >(functions, "updateMyPresence")(data)).data;

export const createBuyerOrderRequest = async (
  data: CreateBuyerOrderRequestInput,
) =>
  (await httpsCallable<
    CreateBuyerOrderRequestInput,
    CreateBuyerOrderRequestResult
  >(functions, "createBuyerOrderRequest")(data)).data;

export const refreshOrderDiscovery = async (data: {
  orderId: string;
  buyerLatitude?: number | null;
  buyerLongitude?: number | null;
}) =>
  (await httpsCallable<
    typeof data,
    {
      success: boolean;
      orderId: string;
      status: string;
      discoveryStatus: string;
      matchedSupplierCount: number;
      discoverySuppliers: OrderDiscoverySupplier[];
    }
  >(functions, "refreshOrderDiscovery")(data)).data;

export const contactOrderSuppliers = async (data: {
  idempotencyKey: string;
  orderId: string;
  supplierMatchIds: string[];
  requiredByDate?: string;
  notes?: string;
  buyerConfirmation: true;
}) =>
  (await httpsCallable<
    typeof data,
    {
      success: boolean;
      orderId: string;
      status: string;
      quotationIds: string[];
    }
  >(functions, "contactOrderSuppliers")(data)).data;

export const respondToSupplierOrderRequest = async (data: {
  orderId: string;
  decision: "available" | "unavailable" | "decline";
  notes?: string;
  supplierConfirmation: true;
}) =>
  (await httpsCallable<
    typeof data,
    {
      success: boolean;
      orderId: string;
      status: string;
      supplierResponseStatus: string;
    }
  >(functions, "respondToSupplierOrderRequest")(data)).data;

export const submitQuotationForSupplierOrder = async (data: {
  idempotencyKey: string;
  orderId: string;
  unitPrice: number;
  offeredQuantity: number;
  currency?: "INR" | "USD" | "EUR";
  deliveryCharges?: number;
  taxInfo?: string;
  termsAndConditions?: string;
  validUntilMs: number;
  notes?: string;
  leadTimeDays?: number;
  supplierConfirmation: true;
}) =>
  (await httpsCallable<
    typeof data,
    {
      success: boolean;
      orderId: string;
      quoteId: string;
      status: string;
      totalAmount: number;
      currency: string;
    }
  >(functions, "submitQuotationForSupplierOrder")(data)).data;

export const approveOrderQuotation = async (data: {
  idempotencyKey: string;
  orderId: string;
  quoteId: string;
  quantity: number;
  deliveryAddress: string;
  buyerConfirmation: true;
}) =>
  (await httpsCallable<
    typeof data,
    {
      success: boolean;
      orderId: string;
      supplierOrderId: string;
      quoteId: string;
      status: string;
      paymentStatus: string;
      totalAmount: number;
      currency: string;
    }
  >(functions, "approveOrderQuotation")(data)).data;

export const cancelBuyerOrderRequest = async (data: {
  orderId: string;
  reason?: string;
  buyerConfirmation: true;
}) =>
  (await httpsCallable<
    typeof data,
    { success: boolean; orderId: string; status: string }
  >(functions, "cancelBuyerOrderRequest")(data)).data;

export const authorizeOrderSupplierCalls = async (data: {
  idempotencyKey: string;
  orderId: string;
  supplierMatchIds: string[];
  callPurpose?: string;
  language: AppLanguage;
  maxConcurrentCalls: number;
  buyerConfirmation: true;
  recordingNoticeAcknowledged: true;
  callMode?: CallMode;
  testCallConfirmation?: boolean;
}) =>
  (await httpsCallable<
    typeof data,
    {
      success: boolean;
      orderId: string;
      batchId: string;
      mode: string;
      callMode?: CallMode;
      isDemoMode: boolean;
      maxConcurrentCalls: number;
      calls: CallRecordView[];
    }
  >(functions, "authorizeOrderSupplierCalls")(data)).data;

export const retryOrderSupplierCall = async (data: {
  idempotencyKey: string;
  orderId: string;
  supplierOrderId: string;
  language: AppLanguage;
  callMode?: CallMode;
  buyerConfirmation: true;
  recordingNoticeAcknowledged: true;
  testCallConfirmation?: boolean;
}) =>
  (await httpsCallable<
    typeof data,
    {
      success: boolean;
      orderId: string;
      batchId: string;
      callMode?: CallMode;
      isDemoMode: boolean;
      mode: string;
      calls: CallRecordView[];
    }
  >(functions, "retryOrderSupplierCall")(data)).data;

export const listOrderCalls = async (data: { orderId: string }) =>
  (await httpsCallable<
    { orderId: string },
    { success: boolean; orderId: string; calls: CallRecordView[] }
  >(functions, "listOrderCalls")(data)).data;
