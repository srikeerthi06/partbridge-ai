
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
