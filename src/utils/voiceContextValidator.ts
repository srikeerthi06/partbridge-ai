export interface BuyerVoiceProfileInput {
  uid?: string | null;
  name?: string | null;
  companyName?: string | null;
  email?: string | null;
  phone?: string | null;
  location?: string | null;
  deliveryAddress?: { formattedAddress?: string | null } | null;
  preferredLanguage?: string | null;
}

export interface ProductVoiceInput {
  productId?: string | null;
  enquiryId?: string | null;
  orderId?: string | null;
  sourceType?: 'active_enquiry' | 'active_order_request' | 'catalogue_product' | 'custom_requirement';
  productName?: string | null;
  modelNumber?: string | null;
  partNumber?: string | null;
  brand?: string | null;
  description?: string | null;
  specifications?: string | null;
  quantity?: number | null;
  deliveryLocation?: string | null;
  requiredByDate?: string | null;
}

export interface ValidatedBuyerVoiceContext {
  buyerUid: string;
  buyerName: string;
  companyName: string;
  email: string;
  phone: string;
  location: string;
  preferredContact: string;
  missingFields: string[];
}

export interface ValidatedProductVoiceContext {
  productId: string;
  enquiryId: string;
  orderId: string;
  sourceType: 'active_enquiry' | 'active_order_request' | 'catalogue_product' | 'custom_requirement';
  productName: string;
  modelNumber: string;
  partNumber: string;
  brand: string;
  description: string;
  specifications: string;
  quantity: number;
  deliveryLocation: string;
  requiredByDate: string;
  missingFields: string[];
}

const LITERAL_PLACEHOLDER_PATTERNS = [
  /^buyer\s*name$/i,
  /^company\s*name$/i,
  /^product\s*name$/i,
  /^product\s*quantity$/i,
  /^part\s*number$/i,
  /^model\s*number$/i,
  /^supplier\s*name$/i,
  /^your\s+name$/i,
  /^your\s+company$/i,
  /^placeholder$/i,
  /^n\/?a$/i,
  /^none$/i,
  /^null$/i,
  /^undefined$/i,
  /^unknown$/i,
  /^\{\{.*\}\}$/,
  /^\{.*\}$/,
  /^\$\{.*\}$/,
];

/**
 * Strips unresolved template placeholders, literal label tokens ("Buyer Name", "Company Name",
 * "{product_name}"), and nullish strings so TTS and OmniDimension custom_variables never speak literals.
 */
export function sanitizeDynamicField(raw: unknown, maxLen = 240): string {
  if (typeof raw !== 'string') {
    if (typeof raw === 'number' && Number.isFinite(raw)) {
      return String(raw);
    }
    return '';
  }
  const trimmed = raw.replace(/\s+/g, ' ').trim();
  if (!trimmed) return '';
  for (const rx of LITERAL_PLACEHOLDER_PATTERNS) {
    if (rx.test(trimmed)) return '';
  }
  if (/\{\{[^{}]+\}\}/.test(trimmed) || /\$\{[^{}]+\}/.test(trimmed)) {
    return '';
  }
  return trimmed.slice(0, maxLen);
}

export function hasUnresolvedPlaceholder(text: string): boolean {
  if (!text) return false;
  if (/\{\{[^{}]+\}\}/.test(text) || /\$\{[^{}]+\}/.test(text)) return true;
  return /\b(Buyer Name|Company Name|Product Name|Product Quantity)\b/.test(text);
}

export function validateBuyerVoiceContext(profile: BuyerVoiceProfileInput | null | undefined): ValidatedBuyerVoiceContext {
  const buyerUid = sanitizeDynamicField(profile?.uid, 128);
  const buyerName = sanitizeDynamicField(profile?.name, 120);
  const companyName = sanitizeDynamicField(profile?.companyName, 140);
  const email = sanitizeDynamicField(profile?.email, 160);
  const phone = sanitizeDynamicField(profile?.phone, 32);
  const location =
    sanitizeDynamicField(profile?.deliveryAddress?.formattedAddress, 220) ||
    sanitizeDynamicField(profile?.location, 220);

  const missingFields: string[] = [];
  if (!buyerName) missingFields.push('buyerName');
  if (!companyName) missingFields.push('companyName');
  if (!phone) missingFields.push('phone');
  if (!location) missingFields.push('location');

  const preferredContact = [phone, email].filter(Boolean).join(' · ');

  return {
    buyerUid,
    buyerName,
    companyName,
    email,
    phone,
    location,
    preferredContact,
    missingFields,
  };
}

export function validateProductVoiceContext(
  input: ProductVoiceInput | null | undefined,
  fallbackLocation = '',
): ValidatedProductVoiceContext {
  const productId = sanitizeDynamicField(input?.productId, 128);
  const enquiryId = sanitizeDynamicField(input?.enquiryId, 128);
  const orderId = sanitizeDynamicField(input?.orderId, 128);
  const productName = sanitizeDynamicField(input?.productName, 150);
  const modelNumber = sanitizeDynamicField(input?.modelNumber, 100);
  const partNumber = sanitizeDynamicField(input?.partNumber, 80);
  const brand = sanitizeDynamicField(input?.brand, 80);
  const description = sanitizeDynamicField(input?.description, 500);
  const specifications = sanitizeDynamicField(input?.specifications, 500);
  const deliveryLocation =
    sanitizeDynamicField(input?.deliveryLocation, 220) ||
    sanitizeDynamicField(fallbackLocation, 220);
  const requiredByDate = sanitizeDynamicField(input?.requiredByDate, 24);
  const rawQty = Number(input?.quantity);
  const quantity = Number.isInteger(rawQty) && rawQty >= 1 && rawQty <= 1000000 ? rawQty : 0;

  const missingFields: string[] = [];
  if (!productName && !partNumber && !modelNumber) missingFields.push('productSelection');
  if (quantity < 1) missingFields.push('quantity');
  if (!deliveryLocation) missingFields.push('deliveryLocation');

  return {
    productId,
    enquiryId,
    orderId,
    sourceType: input?.sourceType || 'custom_requirement',
    productName,
    modelNumber,
    partNumber,
    brand,
    description,
    specifications,
    quantity: quantity >= 1 ? quantity : 1,
    deliveryLocation,
    requiredByDate,
    missingFields,
  };
}

/**
 * Builds a guaranteed placeholder-free greeting or supplier introduction sentence
 * using verified buyer/product details, or graceful neutral phrasing when unavailable.
 */
export function buildSafeVoiceGreeting(
  buyer: ValidatedBuyerVoiceContext,
  product: ValidatedProductVoiceContext,
): string {
  const identityPhrase = buyer.buyerName && buyer.companyName
    ? `Hi ${buyer.buyerName} from ${buyer.companyName}`
    : buyer.buyerName
      ? `Hi ${buyer.buyerName}`
      : buyer.companyName
        ? `Hello, connected with ${buyer.companyName}`
        : 'Hello, I am your PARTBRIDGE AI purchasing assistant';

  const productLabel = [product.brand, product.productName || product.partNumber || product.modelNumber]
    .filter(Boolean)
    .join(' ')
    .trim();

  if (productLabel) {
    return `${identityPhrase}. I am ready to check matching suppliers and collect quotes for ${productLabel} (Qty ${product.quantity}).`;
  }
  return `${identityPhrase}. Select an active enquiry, open order, or spare part above so I can discover matching suppliers and collect quotations.`;
}

/**
 * Builds clean server-safe custom_variables dictionary containing strictly validated non-empty fields.
 */
export function buildCustomVariablesPayload(params: {
  buyer: ValidatedBuyerVoiceContext;
  product: ValidatedProductVoiceContext;
  sessionId: string;
  language: string;
  supplierCount: number;
  supplierSummary: string;
}): Record<string, string | number> {
  const vars: Record<string, string | number> = {
    buyer_uid: params.buyer.buyerUid,
    calling_session_id: sanitizeDynamicField(params.sessionId, 128),
    requested_quantity: params.product.quantity,
    matched_supplier_count: Math.max(0, params.supplierCount),
    __languages: sanitizeDynamicField(params.language, 16) || 'en-IN',
  };

  const optionalPairs: Array<[string, string]> = [
    ['buyer_name', params.buyer.buyerName],
    ['company_name', params.buyer.companyName],
    ['buyer_email', params.buyer.email],
    ['buyer_phone', params.buyer.phone],
    ['buyer_location', params.buyer.location],
    ['preferred_contact', params.buyer.preferredContact],
    ['selected_product_id', params.product.productId],
    ['enquiry_id', params.product.enquiryId],
    ['order_id', params.product.orderId],
    ['product_name', params.product.productName],
    ['model_number', params.product.modelNumber],
    ['part_number', params.product.partNumber],
    ['brand', params.product.brand],
    ['product_description', params.product.description],
    ['specifications', params.product.specifications],
    ['delivery_location', params.product.deliveryLocation],
    ['required_delivery_date', params.product.requiredByDate],
    ['matched_suppliers', sanitizeDynamicField(params.supplierSummary, 400)],
  ];

  for (const [key, value] of optionalPairs) {
    if (value) {
      vars[key] = value;
    }
  }
  return vars;
}
