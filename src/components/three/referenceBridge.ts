export type RefBridgeInbound =
  | { type: "PARTBRIDGE_REF_READY" }
  | { type: "LANG_SYNC"; code: string }
  | { type: "LOCATION_SAVED"; role: "buyer" | "supplier"; address: string; lat: number; lng: number }
  | { type: "RFQ_SUBMIT"; query: string; partName?: string; quantity?: number; hubAddress?: string }
  | { type: "QUOTE_APPROVE"; quoteId: string }
  | { type: "VOICE_CALL_START"; language: string; supplierPhone?: string; rfqId?: string }
  | {
      type: "AUTH_REGISTER";
      email: string;
      password: string;
      fullName?: string;
      role?: "buyer" | "supplier";
      phone?: string;
    }
  | { type: "AUTH_LOGIN"; email: string; password: string };

export type RefBridgeOutbound =
  | {
      type: "AUTH_STATE";
      authenticated: boolean;
      uid: string | null;
      email: string | null;
      role: "buyer" | "supplier" | "guest";
      displayName: string;
      phone?: string | null;
    }
  | { type: "LANG_SYNC"; code: string }
  | {
      type: "PROFILE_SYNC";
      role: "buyer" | "supplier";
      hubAddress: string;
      lat: number;
      lng: number;
    }
  | { type: "RFQ_CREATED"; rfqId: string; status: "open" | "calling" }
  | { type: "SUPPLIER_RFQS"; rfqs: unknown[] }
  | { type: "VOICE_CALL_STATUS"; rfqId?: string; status: "queued" | "failed"; detail?: string }
  | { type: "BRIDGE_ACK"; ackType: string; ok: boolean; detail?: string };

export function isRefBridgeMessage(data: unknown): data is RefBridgeInbound {
  if (!data || typeof data !== "object") return false;
  const t = (data as { type?: unknown }).type;
  return (
    t === "PARTBRIDGE_REF_READY" ||
    t === "LANG_SYNC" ||
    t === "LOCATION_SAVED" ||
    t === "RFQ_SUBMIT" ||
    t === "QUOTE_APPROVE" ||
    t === "VOICE_CALL_START" ||
    t === "AUTH_REGISTER" ||
    t === "AUTH_LOGIN"
  );
}
