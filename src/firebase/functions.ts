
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

const functions = getFunctions(app, "asia-south1");

if (import.meta.env.DEV) {
  connectFunctionsEmulator(functions, "127.0.0.1", 5001);
}

// ---------------- REGISTRATION ----------------

export interface RegistrationRequest {
  role: "buyer" | "supplier";
  name: string;
  companyName: string;
  phone: string;
  industry: string;
  location: string;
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
  description: string;
  contentType?: string;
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
}

export interface QuotationDecisionInput {
  quoteId: string;
  decision: "quote" | "decline";
  validUntilMs?: number;
  notes?: string;
  leadTimeDays?: number;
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
  data: { orderId: string; decision: "accept" | "reject" },
) =>
  (await httpsCallable<
    { orderId: string; decision: "accept" | "reject" },
    { success: boolean; orderId: string; status: string }
  >(functions, "respondToOrder")(data)).data;

export interface BuyerEnquiryRecord {
  id: string;
  enquiryId: string;
  modelNumber: string;
  description: string;
  status: string;
  createdAt: number | null;
  submittedAt: number | null;
  photo: { contentType: string; sizeBytes: number; verified: boolean } | null;
}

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
    })[] }
  >(functions, "listSupplierInventory")(data)).data;
