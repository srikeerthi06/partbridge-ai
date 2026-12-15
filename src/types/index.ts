export type UserRole = 'buyer' | 'supplier';

export type AgentStatusStage =
  | 'Listening'
  | 'Understanding'
  | 'Searching'
  | 'Contacting suppliers'
  | 'Comparing responses'
  | 'Completed';

export interface InventoryItem {
  id: string;
  supplierId: string;
  supplierName: string;
  productName: string;
  partNumber: string;
  brand: string;
  category: string;
  description: string;
  specifications: string;
  availableQuantity: number;
  unitPrice: number;
  currency: string;
  leadTimeDays?: number;
  minOrderQty: number;
  deliveryInfo: string;
  lastUpdated: string;
  freshnessStatus: 'Needs Review' | 'Manual Upload' | 'Live Backend';
}

export type OrderStatus =
  | 'Draft'
  | 'Awaiting approval'
  | 'Confirmed'
  | 'Processing'
  | 'Completed'
  | 'Cancelled';

export interface QuotationItem {
  id: string;
  enquiryId: string;
  partNumber: string;
  partName: string;
  quantity: number;
  unitPrice: number;
  totalPrice: number;
  supplierId: string;
  supplierName: string;
  buyerCompany: string;
  deliveryEstimate: string;
  validityDate: string;
  status: 'Requested' | 'Submitted' | 'Accepted' | 'Declined';
  createdAt: string;
}

export interface OrderItem {
  id: string;
  quotationId: string;
  partNumber: string;
  partName: string;
  quantity: number;
  totalAmount: number;
  supplierName: string;
  buyerCompany: string;
  status: OrderStatus;
  updatedAt: string;
}

export type AccountStatus =
  | 'pending'
  | 'active'
  | 'suspended'
  | 'rejected';

export interface AuthUserProfile {
  uid: string;
  role: UserRole;
  name: string;
  companyName: string;
  email: string;
  phone: string;
  industry: string;
  location: string;
  productCategories?: string[];
  status: AccountStatus;
  emailVerified: boolean;
  createdAt?: string;
}