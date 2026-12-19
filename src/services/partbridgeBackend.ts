import {
  addDoc,
  collection,
  doc,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  updateDoc,
  type Unsubscribe,
} from "firebase/firestore";
import { db } from "../firebase/firebase";

export interface RfqRecord {
  id: string;
  buyerUid: string;
  buyerEmail: string | null;
  query: string;
  partName: string;
  quantity: number;
  hubAddress: string;
  language: string;
  status: "open" | "calling" | "quoted" | "closed";
  createdAt?: unknown;
}

export function normalizePhone(raw?: string): string {
  return (raw || "").replace(/[^+\d]/g, "").trim();
}

export function isValidSupplierPhone(phone: string): boolean {
  const digits = phone.replace(/\D/g, "");
  return digits.length >= 10 && digits.length <= 15;
}

export async function createRfqAndQueueCall(input: {
  buyerUid: string;
  buyerEmail: string | null;
  queryText: string;
  partName?: string;
  quantity?: number;
  hubAddress?: string;
  language: string;
}): Promise<{ rfqId: string; callQueued: boolean; callDetail?: string }> {
  const rfqRef = await addDoc(collection(db, "rfqs"), {
    buyerUid: input.buyerUid,
    buyerEmail: input.buyerEmail,
    query: input.queryText,
    partName: input.partName || input.queryText,
    quantity: input.quantity ?? 1,
    hubAddress: input.hubAddress || "",
    language: input.language,
    status: "open",
    autoCallRequested: true,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  const callResult = await triggerBuyerAgentCall({
    rfqId: rfqRef.id,
    language: input.language,
    queryText: input.queryText,
  });

  if (callResult.ok) {
    await updateDoc(doc(db, "rfqs", rfqRef.id), {
      status: "calling",
      updatedAt: serverTimestamp(),
    }).catch(() => {});
  }

  return {
    rfqId: rfqRef.id,
    callQueued: callResult.ok,
    callDetail: callResult.detail,
  };
}

export async function respondToLiveRfq(input: {
  rfqId: string;
  status: "quoted" | "closed";
  supplierUid: string;
  supplierCompanyName?: string;
  supplierNote?: string;
}): Promise<void> {
  await updateDoc(doc(db, "rfqs", input.rfqId), {
    status: input.status,
    supplierUid: input.supplierUid,
    supplierCompanyName: input.supplierCompanyName || "",
    supplierNote: input.supplierNote || "",
    respondedAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
}

export function subscribeSupplierRfqs(
  onUpdate: (items: RfqRecord[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const q = query(collection(db, "rfqs"), orderBy("createdAt", "desc"));
  return onSnapshot(
    q,
    (snap) => {
      const rows: RfqRecord[] = snap.docs.map((d) => {
        const data = d.data() as Record<string, unknown>;
        return {
          id: d.id,
          buyerUid: String(data.buyerUid || ""),
          buyerEmail: (data.buyerEmail as string | null) ?? null,
          query: String(data.query || ""),
          partName: String(data.partName || data.query || ""),
          quantity: Number(data.quantity || 1),
          hubAddress: String(data.hubAddress || ""),
          language: String(data.language || "en"),
          status: (data.status as RfqRecord["status"]) || "open",
          createdAt: data.createdAt,
        };
      });
      onUpdate(rows);
    },
    (err) => {
      if (onError) onError(err);
    }
  );
}

export async function triggerBuyerAgentCall(payload: {
  rfqId?: string;
  language: string;
  supplierPhone?: string;
  queryText?: string;
}): Promise<{ ok: boolean; detail: string }> {
  const webhookUrl = import.meta.env.VITE_VOICE_AGENT_WEBHOOK_URL as string | undefined;
  if (!webhookUrl) {
    return {
      ok: false,
      detail: "Set VITE_VOICE_AGENT_WEBHOOK_URL or deploy Firestore onCreate(rfqs/{rfqId}) trigger",
    };
  }
  try {
    const res = await fetch(webhookUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      return { ok: false, detail: `Voice webhook HTTP ${res.status}` };
    }
    return { ok: true, detail: "Dispatched to buyer voice agent" };
  } catch (err) {
    return {
      ok: false,
      detail: err instanceof Error ? err.message : "Voice webhook unreachable",
    };
  }
}
