export type UserRole = 'buyer' | 'supplier';

export interface DemoUser {
  id: string;
  role: UserRole;
  name: string;
  companyName: string;
  email: string;
  phone: string;
  industry: string;
  location: string;
  productCategories?: string[];
  isSimulatedAuth: true;
}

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
  minOrderQty: number;
  deliveryInfo: string;
  lastUpdated: string;
  freshnessStatus: 'Recent Demo Snapshot' | 'Needs Review' | 'Manual Upload' | 'Live Backend';
}

export interface SupplierAgentProfile {
  id: string;
  agentId: string;
  agentName: string;
  companyName: string;
  location: string;
  specialties: string[];
  status: 'online' | 'busy' | 'suspended' | 'revoked';
  responseTimeSec: number;
  automaticRate: number;
  verifiedSupplierBadge: boolean;
  reliabilityScore: number;
}

export interface SupplierResponseItem {
  id: string;
  enquiryId: string;
  supplierId: string;
  supplierName: string;
  agentId: string;
  partNumber: string;
  partName: string;
  availableQuantity: number;
  requestedQuantity: number;
  unitPrice: number;
  estimatedDelivery: string;
  compatibilityStatus: 'Exact Part Match (Demo)' | 'Partial Stock / Alternative Review' | 'Unverified Compatibility';
  responseTime: string;
  verificationStatus: 'Demo Inventory Verified' | 'Pending Supplier Confirmation' | 'Escalated to Human';
  notes: string;
}

export interface EnquiryItem {
  id: string;
  partQuery: string;
  partNumber: string;
  quantity: number;
  specifications: string;
  buyerCompany: string;
  status: 'Processing' | 'Responses Received' | 'Escalated to Human' | 'Quotation Requested' | 'Completed';
  responsesCount: number;
  createdAt: string;
  imageAttachmentName?: string;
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
  isSimulated: true;
}

export interface SecurityEvent {
  id: string;
  timestamp: string;
  agentId: string;
  agentRole: 'Buyer Agent' | 'Supplier Agent' | 'External Probe';
  eventType: string;
  riskLevel: 'Low' | 'Medium' | 'High' | 'Critical';
  actionTaken: 'Allowed' | 'Blocked' | 'Rate Limited' | 'Escalated';
  status: 'Resolved' | 'Active Alert' | 'Under Review' | 'Blocked';
  details: string;
}

export interface ActivityItem {
  id: string;
  actor: 'Buyer AI' | 'Supplier AI' | 'Security Gateway';
  message: string;
  timestamp: string;
  level: 'info' | 'success' | 'warning' | 'danger';
  isSimulated: true;
}

export interface SupplierAgentConfig {
  agentName: string;
  avatarStyle: 'cyan-core' | 'emerald-shield' | 'violet-neural' | 'amber-forge';
  businessIdentity: string;
  supportedLanguages: string[];
  workingHours: string;
  autoEnquiryHandling: boolean;
  humanEscalation: boolean;
  pricingRule: 'Fixed Catalogue Only' | 'Volume Tier (±5%)' | 'Strict Escalation for Discounts';
  channels: string[];
  responseStyle: 'Concise & Technical' | 'Formal Enterprise' | 'Consultative Engineering';
  guardrails: {
    inventoryOnly: boolean;
    neverInventStock: boolean;
    protectConfidentialData: boolean;
    isolatedTenantScope: boolean;
    escalateCompatibility: boolean;
    humanApprovalForOrders: boolean;
  };
}

export interface ChatMessage {
  id: string;
  sender: 'buyer' | 'buyer-ai' | 'supplier-agent' | 'gateway';
  senderLabel: string;
  text: string;
  timestamp: string;
  badge?: string;
  attachmentName?: string;
}

export interface NotificationItem {
  id: string;
  title: string;
  description: string;
  time: string;
  read: boolean;
  type: 'agent' | 'security' | 'quotation' | 'inventory';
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