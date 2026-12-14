import React, { createContext, useContext, useEffect, useState } from 'react';
import {
  ActivityItem,
  DemoUser,
  EnquiryItem,
  InventoryItem,
  NotificationItem,
  OrderItem,
  OrderStatus,
  QuotationItem,
  SecurityEvent,
  SupplierAgentConfig,
  SupplierAgentProfile,
  SupplierResponseItem,
  UserRole,
} from '../types';
import {
  DEMO_BUYER_USER,
  DEMO_SUPPLIER_USER,
  INITIAL_ACTIVITIES,
  INITIAL_AGENT_CONFIG,
  INITIAL_ENQUIRIES,
  INITIAL_INVENTORY,
  INITIAL_NOTIFICATIONS,
  INITIAL_ORDERS,
  INITIAL_QUOTATIONS,
  INITIAL_SECURITY_EVENTS,
  INITIAL_SUPPLIER_AGENTS,
  INITIAL_SUPPLIER_RESPONSES,
} from '../data/demoData';

const STORAGE_KEY = 'partbridge_ai_demo_state_v1';

interface PersistedState {
  user: DemoUser | null;
  inventory: InventoryItem[];
  enquiries: EnquiryItem[];
  responses: SupplierResponseItem[];
  quotations: QuotationItem[];
  orders: OrderItem[];
  securityEvents: SecurityEvent[];
  supplierAgents: SupplierAgentProfile[];
  activities: ActivityItem[];
  agentConfig: SupplierAgentConfig;
  notifications: NotificationItem[];
  reducedMotionOverride: boolean;
}

interface AppContextValue extends PersistedState {
  loginDemo: (role: UserRole, customUser?: Partial<DemoUser>) => void;
  registerDemo: (role: UserRole, details: Omit<DemoUser, 'id' | 'role' | 'isSimulatedAuth'>) => void;
  logout: () => void;
  switchDemoRole: (role: UserRole) => void;
  addInventoryItem: (item: Omit<InventoryItem, 'id' | 'lastUpdated' | 'supplierId' | 'supplierName'>) => void;
  updateInventoryItem: (id: string, updates: Partial<InventoryItem>) => void;
  deleteInventoryItem: (id: string) => void;
  importInventoryBatch: (items: Omit<InventoryItem, 'id' | 'lastUpdated' | 'supplierId' | 'supplierName'>[]) => void;
  submitBuyerEnquiry: (payload: {
    partQuery: string;
    partNumber: string;
    quantity: number;
    specifications: string;
    imageAttachmentName?: string;
  }) => EnquiryItem;
  submitBuyerRequirement: (payload: {
    modelNumber: string;
    description: string;
    photoName: string;
  }) => EnquiryItem;
  requestQuotationFromResponse: (response: SupplierResponseItem) => QuotationItem;
  submitSupplierQuotation: (quotationId: string, unitPrice: number) => void;
  acceptQuotationCreateOrder: (quotation: QuotationItem) => OrderItem;
  updateOrderStatus: (orderId: string, status: OrderStatus) => void;
  approveIncomingEnquiry: (enquiryId: string) => void;
  escalateEnquiryToHuman: (enquiryId: string) => void;
  saveAgentConfig: (config: SupplierAgentConfig) => void;
  updateAgentSecurityStatus: (
    agentId: string,
    status: SupplierAgentProfile['status'],
    reason: string
  ) => void;
  reviewSecurityEvent: (eventId: string, status: SecurityEvent['status']) => void;
  appendSecurityEvent: (event: Omit<SecurityEvent, 'id' | 'timestamp'>) => void;
  appendActivity: (activity: Omit<ActivityItem, 'id' | 'timestamp' | 'isSimulated'>) => void;
  markAllNotificationsRead: () => void;
  setReducedMotionOverride: (val: boolean) => void;
  resetDemoState: () => void;
}

const defaultState: PersistedState = {
  user: null,
  inventory: INITIAL_INVENTORY,
  enquiries: INITIAL_ENQUIRIES,
  responses: INITIAL_SUPPLIER_RESPONSES,
  quotations: INITIAL_QUOTATIONS,
  orders: INITIAL_ORDERS,
  securityEvents: INITIAL_SECURITY_EVENTS,
  supplierAgents: INITIAL_SUPPLIER_AGENTS,
  activities: INITIAL_ACTIVITIES,
  agentConfig: INITIAL_AGENT_CONFIG,
  notifications: INITIAL_NOTIFICATIONS,
  reducedMotionOverride: false,
};

const nowTimeString = () => {
  const d = new Date();
  return d.toLocaleTimeString('en-IN', { hour12: false }) + ' IST';
};

const nowDateTimeString = () => {
  const d = new Date();
  return `${d.toISOString().slice(0, 10)} ${d.toLocaleTimeString('en-IN', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })} IST`;
};

const AppContext = createContext<AppContextValue | undefined>(undefined);

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [state, setState] = useState<PersistedState>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<PersistedState>;
        return { ...defaultState, ...parsed };
      }
    } catch {
      // Fallback safely to default state
    }
    return defaultState;
  });

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // Ignore storage quota issues in demo
    }
  }, [state]);

  useEffect(() => {
    if (state.reducedMotionOverride) {
      document.documentElement.classList.add('reduced-motion');
    } else {
      document.documentElement.classList.remove('reduced-motion');
    }
  }, [state.reducedMotionOverride]);

  const loginDemo = (role: UserRole, customUser?: Partial<DemoUser>) => {
    const base = role === 'buyer' ? DEMO_BUYER_USER : DEMO_SUPPLIER_USER;
    setState((prev) => ({
      ...prev,
      user: { ...base, ...customUser, role, isSimulatedAuth: true },
    }));
  };

  const registerDemo = (
    role: UserRole,
    details: Omit<DemoUser, 'id' | 'role' | 'isSimulatedAuth'>
  ) => {
    const newUser: DemoUser = {
      ...details,
      id: `${role}-${Date.now().toString().slice(-4)}`,
      role,
      isSimulatedAuth: true,
    };
    setState((prev) => ({
      ...prev,
      user: newUser,
      notifications: [
        {
          id: `notif-${Date.now()}`,
          title: `Welcome, ${details.companyName}`,
          description: `Simulated ${role} onboarding complete. Demo environment active.`,
          time: 'Just now',
          read: false,
          type: 'agent',
        },
        ...prev.notifications,
      ],
    }));
  };

  const logout = () => {
    setState((prev) => ({ ...prev, user: null }));
  };

  const switchDemoRole = (role: UserRole) => {
    const base = role === 'buyer' ? DEMO_BUYER_USER : DEMO_SUPPLIER_USER;
    setState((prev) => ({ ...prev, user: base }));
  };

  const addInventoryItem = (
    item: Omit<InventoryItem, 'id' | 'lastUpdated' | 'supplierId' | 'supplierName'>
  ) => {
    const newItem: InventoryItem = {
      ...item,
      id: `inv-${Date.now().toString().slice(-5)}`,
      supplierId: 'sup-01',
      supplierName: state.user?.role === 'supplier' ? state.user.companyName : DEMO_SUPPLIER_USER.companyName,
      lastUpdated: nowDateTimeString(),
    };
    setState((prev) => ({
      ...prev,
      inventory: [newItem, ...prev.inventory],
      activities: [
        {
          id: `act-${Date.now()}`,
          actor: 'Supplier AI',
          message: `Indexed demo catalogue entry ${newItem.partNumber} (${newItem.availableQuantity} units).`,
          timestamp: nowTimeString(),
          level: 'info',
          isSimulated: true,
        },
        ...prev.activities,
      ],
    }));
  };

  const updateInventoryItem = (id: string, updates: Partial<InventoryItem>) => {
    setState((prev) => ({
      ...prev,
      inventory: prev.inventory.map((item) =>
        item.id === id
          ? {
              ...item,
              ...updates,
              lastUpdated: nowDateTimeString(),
              freshnessStatus: updates.freshnessStatus ?? 'Recent Demo Snapshot',
            }
          : item
      ),
    }));
  };

  const deleteInventoryItem = (id: string) => {
    setState((prev) => ({
      ...prev,
      inventory: prev.inventory.filter((item) => item.id !== id),
    }));
  };

  const importInventoryBatch = (
    items: Omit<InventoryItem, 'id' | 'lastUpdated' | 'supplierId' | 'supplierName'>[]
  ) => {
    const timestamp = nowDateTimeString();
    const mapped: InventoryItem[] = items.map((item, idx) => ({
      ...item,
      id: `inv-${Date.now()}-${idx}`,
      supplierId: 'sup-01',
      supplierName: state.user?.role === 'supplier' ? state.user.companyName : DEMO_SUPPLIER_USER.companyName,
      lastUpdated: timestamp,
      freshnessStatus: 'Manual Upload',
    }));
    setState((prev) => ({
      ...prev,
      inventory: [...mapped, ...prev.inventory],
      notifications: [
        {
          id: `notif-${Date.now()}`,
          title: `Imported ${mapped.length} Inventory Records`,
          description: 'Uploaded snapshot stored locally in browser demo state.',
          time: 'Just now',
          read: false,
          type: 'inventory',
        },
        ...prev.notifications,
      ],
    }));
  };

  const submitBuyerEnquiry: AppContextValue['submitBuyerEnquiry'] = ({
    partQuery,
    partNumber,
    quantity,
    specifications,
    imageAttachmentName,
  }) => {
    const enqId = `ENQ-${Math.floor(2050 + Math.random() * 899)}`;
    const normalizedCode = (partNumber || partQuery.split(' ').slice(0, 2).join('-')).toUpperCase();
    const buyerCompany =
      state.user?.role === 'buyer' ? state.user.companyName : DEMO_BUYER_USER.companyName;

    // Match against local demo inventory or synthesize deterministic responses
    const matchingInventory = state.inventory.find(
      (i) =>
        i.partNumber.toLowerCase().includes(normalizedCode.toLowerCase()) ||
        partQuery.toLowerCase().includes(i.partNumber.toLowerCase()) ||
        partQuery.toLowerCase().includes(i.brand.toLowerCase())
    );

    const basePrice = matchingInventory?.unitPrice ?? 1250;
    const matchedPartName = matchingInventory?.productName ?? partQuery;
    const matchedPartNo = matchingInventory?.partNumber ?? normalizedCode;

    const generatedResponses: SupplierResponseItem[] = [
      {
        id: `resp-${Date.now()}-1`,
        enquiryId: enqId,
        supplierId: 'sup-01',
        supplierName: 'Bharat Industrial Bearings & Drives',
        agentId: 'SUP-AGT-101',
        partNumber: matchedPartNo,
        partName: matchedPartName,
        availableQuantity: matchingInventory ? matchingInventory.availableQuantity : quantity + 5,
        requestedQuantity: quantity,
        unitPrice: basePrice,
        estimatedDelivery: '1–2 Days (Demo Estimate)',
        compatibilityStatus: matchingInventory
          ? 'Exact Part Match (Demo)'
          : 'Unverified Compatibility',
        responseTime: '1.1s',
        verificationStatus: matchingInventory
          ? 'Demo Inventory Verified'
          : 'Pending Supplier Confirmation',
        notes: matchingInventory
          ? `Matched local demo catalogue (${matchingInventory.availableQuantity} in snapshot).`
          : 'Simulated supplier agent response pending specification verification.',
      },
      {
        id: `resp-${Date.now()}-2`,
        enquiryId: enqId,
        supplierId: 'sup-02',
        supplierName: 'PrecisionTech Motion Systems',
        agentId: 'SUP-AGT-102',
        partNumber: matchedPartNo,
        partName: matchedPartName,
        availableQuantity: quantity + 15,
        requestedQuantity: quantity,
        unitPrice: Math.round(basePrice * 0.96),
        estimatedDelivery: '24 Hours (Demo Estimate)',
        compatibilityStatus: 'Exact Part Match (Demo)',
        responseTime: '0.9s',
        verificationStatus: 'Demo Inventory Verified',
        notes: 'Competitive simulated offer from Pune hub.',
      },
      {
        id: `resp-${Date.now()}-3`,
        enquiryId: enqId,
        supplierId: 'sup-03',
        supplierName: 'Deccan Engineering Spares Co.',
        agentId: 'SUP-AGT-103',
        partNumber: matchedPartNo,
        partName: matchedPartName,
        availableQuantity: Math.max(2, Math.floor(quantity * 0.45)),
        requestedQuantity: quantity,
        unitPrice: Math.round(basePrice * 1.04),
        estimatedDelivery: '3 Days (Demo Estimate)',
        compatibilityStatus: 'Partial Stock / Alternative Review',
        responseTime: '1.7s',
        verificationStatus: 'Escalated to Human',
        notes: 'Partial demo stock available; escalated remainder to sales engineer.',
      },
    ];

    const newEnquiry: EnquiryItem = {
      id: enqId,
      partQuery,
      partNumber: matchedPartNo,
      quantity,
      specifications: specifications || 'Standard industrial spec',
      buyerCompany,
      status: 'Responses Received',
      responsesCount: generatedResponses.length,
      createdAt: nowDateTimeString(),
      imageAttachmentName,
    };

    const ts = nowTimeString();
    const newActivities: ActivityItem[] = [
      {
        id: `act-${Date.now()}-4`,
        actor: 'Buyer AI',
        message: `Compared ${generatedResponses.length} simulated supplier responses for ${matchedPartNo}.`,
        timestamp: ts,
        level: 'success',
        isSimulated: true,
      },
      {
        id: `act-${Date.now()}-3`,
        actor: 'Supplier AI',
        message: `SUP-AGT-101 & SUP-AGT-102 checked isolated demo inventories for ${quantity}x ${matchedPartNo}.`,
        timestamp: ts,
        level: 'info',
        isSimulated: true,
      },
      {
        id: `act-${Date.now()}-2`,
        actor: 'Security Gateway',
        message: `Validated enquiry ${enqId} schema and authenticated buyer agent session.`,
        timestamp: ts,
        level: 'success',
        isSimulated: true,
      },
      {
        id: `act-${Date.now()}-1`,
        actor: 'Buyer AI',
        message: `Parsed requirement "${partQuery}" (${quantity} units)${imageAttachmentName ? ` + attachment ${imageAttachmentName}` : ''}.`,
        timestamp: ts,
        level: 'info',
        isSimulated: true,
      },
    ];

    setState((prev) => ({
      ...prev,
      enquiries: [newEnquiry, ...prev.enquiries],
      responses: [...generatedResponses, ...prev.responses],
      activities: [...newActivities, ...prev.activities],
      securityEvents: [
        {
          id: `SEC-${Math.floor(782 + Math.random() * 200)}`,
          timestamp: ts,
          agentId: 'BUY-AGT-001',
          agentRole: 'Buyer Agent',
          eventType: `Authorized RFQ broadcast (${enqId}) to ${generatedResponses.length} supplier agents`,
          riskLevel: 'Low',
          actionTaken: 'Allowed',
          status: 'Resolved',
          details: `Verified payload for ${matchedPartNo} qty ${quantity}.`,
        },
        ...prev.securityEvents,
      ],
    }));

    return newEnquiry;
  };

  const submitBuyerRequirement: AppContextValue['submitBuyerRequirement'] = ({
    modelNumber,
    description,
    photoName,
  }) => {
    const enqId = `ENQ-${Math.floor(2050 + Math.random() * 899)}`;
    const buyerCompany =
      state.user?.role === 'buyer' ? state.user.companyName : DEMO_BUYER_USER.companyName;

    const newEnquiry: EnquiryItem = {
      id: enqId,
      partQuery: description.trim(),
      partNumber: modelNumber.trim().toUpperCase(),
      quantity: 1,
      specifications: description.trim(),
      buyerCompany,
      status: 'Processing',
      responsesCount: 0,
      createdAt: nowDateTimeString(),
      imageAttachmentName: photoName,
    };

    setState((prev) => ({
      ...prev,
      enquiries: [newEnquiry, ...prev.enquiries],
    }));

    return newEnquiry;
  };

  const requestQuotationFromResponse = (response: SupplierResponseItem): QuotationItem => {
    const newQuote: QuotationItem = {
      id: `QT-${Math.floor(9013 + Math.random() * 900)}`,
      enquiryId: response.enquiryId,
      partNumber: response.partNumber,
      partName: response.partName,
      quantity: response.requestedQuantity,
      unitPrice: response.unitPrice,
      totalPrice: response.unitPrice * response.requestedQuantity,
      supplierId: response.supplierId,
      supplierName: response.supplierName,
      buyerCompany:
        state.user?.role === 'buyer' ? state.user.companyName : DEMO_BUYER_USER.companyName,
      deliveryEstimate: response.estimatedDelivery,
      validityDate: '2026-12-28',
      status: 'Submitted',
      createdAt: nowDateTimeString(),
    };

    setState((prev) => ({
      ...prev,
      quotations: [newQuote, ...prev.quotations],
      enquiries: prev.enquiries.map((e) =>
        e.id === response.enquiryId ? { ...e, status: 'Quotation Requested' } : e
      ),
      activities: [
        {
          id: `act-${Date.now()}`,
          actor: 'Buyer AI',
          message: `Generated simulated quotation ${newQuote.id} with ${response.supplierName}.`,
          timestamp: nowTimeString(),
          level: 'info',
          isSimulated: true,
        },
        ...prev.activities,
      ],
    }));

    return newQuote;
  };

  const submitSupplierQuotation = (quotationId: string, unitPrice: number) => {
    setState((prev) => ({
      ...prev,
      quotations: prev.quotations.map((q) =>
        q.id === quotationId
          ? { ...q, unitPrice, totalPrice: unitPrice * q.quantity, status: 'Submitted' }
          : q
      ),
    }));
  };

  const acceptQuotationCreateOrder = (quotation: QuotationItem): OrderItem => {
    const newOrder: OrderItem = {
      id: `ORD-${Math.floor(5505 + Math.random() * 400)}`,
      quotationId: quotation.id,
      partNumber: quotation.partNumber,
      partName: quotation.partName,
      quantity: quotation.quantity,
      totalAmount: quotation.totalPrice,
      supplierName: quotation.supplierName,
      buyerCompany: quotation.buyerCompany,
      status: 'Awaiting approval',
      updatedAt: nowDateTimeString(),
      isSimulated: true,
    };

    setState((prev) => ({
      ...prev,
      quotations: prev.quotations.map((q) =>
        q.id === quotation.id ? { ...q, status: 'Accepted' } : q
      ),
      orders: [newOrder, ...prev.orders],
      activities: [
        {
          id: `act-${Date.now()}`,
          actor: 'Security Gateway',
          message: `Simulated PO ${newOrder.id} created in "Awaiting approval" (human sign-off required).`,
          timestamp: nowTimeString(),
          level: 'warning',
          isSimulated: true,
        },
        ...prev.activities,
      ],
    }));

    return newOrder;
  };

  const updateOrderStatus = (orderId: string, status: OrderStatus) => {
    setState((prev) => ({
      ...prev,
      orders: prev.orders.map((o) =>
        o.id === orderId ? { ...o, status, updatedAt: nowDateTimeString() } : o
      ),
    }));
  };

  const approveIncomingEnquiry = (enquiryId: string) => {
    setState((prev) => ({
      ...prev,
      enquiries: prev.enquiries.map((e) =>
        e.id === enquiryId ? { ...e, status: 'Completed' } : e
      ),
      activities: [
        {
          id: `act-${Date.now()}`,
          actor: 'Supplier AI',
          message: `Approved automated demo response for ${enquiryId}.`,
          timestamp: nowTimeString(),
          level: 'success',
          isSimulated: true,
        },
        ...prev.activities,
      ],
    }));
  };

  const escalateEnquiryToHuman = (enquiryId: string) => {
    setState((prev) => ({
      ...prev,
      enquiries: prev.enquiries.map((e) =>
        e.id === enquiryId ? { ...e, status: 'Escalated to Human' } : e
      ),
      activities: [
        {
          id: `act-${Date.now()}`,
          actor: 'Supplier AI',
          message: `Escalated ${enquiryId} to human sales engineer for special review.`,
          timestamp: nowTimeString(),
          level: 'warning',
          isSimulated: true,
        },
        ...prev.activities,
      ],
    }));
  };

  const saveAgentConfig = (config: SupplierAgentConfig) => {
    setState((prev) => ({
      ...prev,
      agentConfig: config,
      activities: [
        {
          id: `act-${Date.now()}`,
          actor: 'Supplier AI',
          message: `Saved agent policy & guardrails for "${config.agentName}".`,
          timestamp: nowTimeString(),
          level: 'success',
          isSimulated: true,
        },
        ...prev.activities,
      ],
    }));
  };

  const updateAgentSecurityStatus = (
    agentId: string,
    status: SupplierAgentProfile['status'],
    reason: string
  ) => {
    const ts = nowTimeString();
    setState((prev) => ({
      ...prev,
      supplierAgents: prev.supplierAgents.map((a) =>
        a.agentId === agentId ? { ...a, status } : a
      ),
      securityEvents: [
        {
          id: `SEC-${Math.floor(800 + Math.random() * 199)}`,
          timestamp: ts,
          agentId,
          agentRole: 'Supplier Agent',
          eventType: `Demo admin action: Agent status set to ${status.toUpperCase()}`,
          riskLevel: status === 'online' ? 'Low' : 'High',
          actionTaken: status === 'online' ? 'Allowed' : 'Blocked',
          status: status === 'online' ? 'Resolved' : 'Blocked',
          details: reason,
        },
        ...prev.securityEvents,
      ],
    }));
  };

  const reviewSecurityEvent = (eventId: string, status: SecurityEvent['status']) => {
    setState((prev) => ({
      ...prev,
      securityEvents: prev.securityEvents.map((ev) =>
        ev.id === eventId ? { ...ev, status } : ev
      ),
    }));
  };

  const appendSecurityEvent = (event: Omit<SecurityEvent, 'id' | 'timestamp'>) => {
    setState((prev) => ({
      ...prev,
      securityEvents: [
        {
          ...event,
          id: `SEC-${Math.floor(800 + Math.random() * 199)}`,
          timestamp: nowTimeString(),
        },
        ...prev.securityEvents,
      ],
    }));
  };

  const appendActivity = (activity: Omit<ActivityItem, 'id' | 'timestamp' | 'isSimulated'>) => {
    setState((prev) => ({
      ...prev,
      activities: [
        {
          ...activity,
          id: `act-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          timestamp: nowTimeString(),
          isSimulated: true,
        },
        ...prev.activities,
      ],
    }));
  };

  const markAllNotificationsRead = () => {
    setState((prev) => ({
      ...prev,
      notifications: prev.notifications.map((n) => ({ ...n, read: true })),
    }));
  };

  const setReducedMotionOverride = (val: boolean) => {
    setState((prev) => ({ ...prev, reducedMotionOverride: val }));
  };

  const resetDemoState = () => {
    localStorage.removeItem(STORAGE_KEY);
    setState(defaultState);
  };

  return (
    <AppContext.Provider
      value={{
        ...state,
        loginDemo,
        registerDemo,
        logout,
        switchDemoRole,
        addInventoryItem,
        updateInventoryItem,
        deleteInventoryItem,
        importInventoryBatch,
        submitBuyerEnquiry,
        submitBuyerRequirement,
        requestQuotationFromResponse,
        submitSupplierQuotation,
        acceptQuotationCreateOrder,
        updateOrderStatus,
        approveIncomingEnquiry,
        escalateEnquiryToHuman,
        saveAgentConfig,
        updateAgentSecurityStatus,
        reviewSecurityEvent,
        appendSecurityEvent,
        appendActivity,
        markAllNotificationsRead,
        setReducedMotionOverride,
        resetDemoState,
      }}
    >
      {children}
    </AppContext.Provider>
  );
};

export const useApp = () => {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
};
