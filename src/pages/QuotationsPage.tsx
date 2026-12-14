import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { FileText, ShoppingBag, CheckCircle2, Info, ArrowRight } from 'lucide-react';
import { DashboardLayout } from '../layouts/DashboardLayout';
import { GlassCard } from '../components/GlassCard';
import { Modal } from '../components/Modal';
import { useApp } from '../context/AppContext';
import { OrderStatus, QuotationItem, UserRole } from '../types';

interface QuotationsPageProps {
  role: UserRole;
  defaultTab?: 'quotations' | 'orders';
}

const ORDER_STATUSES: OrderStatus[] = [
  'Draft',
  'Awaiting approval',
  'Confirmed',
  'Processing',
  'Completed',
  'Cancelled',
];

export const QuotationsPage: React.FC<QuotationsPageProps> = ({
  role,
  defaultTab = 'quotations',
}) => {
  const {
    quotations,
    orders,
    submitSupplierQuotation,
    acceptQuotationCreateOrder,
    updateOrderStatus,
  } = useApp();

  const navigate = useNavigate();
  const [tab, setTab] = useState<'quotations' | 'orders'>(defaultTab);
  const [editingQuote, setEditingQuote] = useState<QuotationItem | null>(null);
  const [quoteUnitPrice, setQuoteUnitPrice] = useState(450);
  const [compareQuote, setCompareQuote] = useState<QuotationItem | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    setTab(defaultTab);
  }, [defaultTab]);

  const activeView = role === 'buyer' ? defaultTab : tab;

  const notify = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 3200);
  };

  return (
    <DashboardLayout
      forcedRole={role}
      title={activeView === 'quotations' ? 'Quotations' : 'Orders'}
    >
      {toast && (
        <div className="rounded-xl border border-[#22C98A]/40 bg-[#22C98A]/15 px-4 py-3 text-xs font-medium text-[#22C98A] flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{toast}</span>
        </div>
      )}

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <span className="text-[11px] font-mono-tech uppercase tracking-wider text-[#00D5FF]">
            {role.toUpperCase()} COMMERCIAL WORKFLOW
          </span>
          <h2 className="text-2xl font-bold font-display text-[#F5F7FF] mt-0.5">
            {role === 'buyer'
              ? activeView === 'quotations'
                ? 'Quotations'
                : 'Orders'
              : 'Quotations & Order Pipeline'}
          </h2>
        </div>

        {role === 'supplier' && (
          <div className="inline-flex rounded-xl border border-white/10 bg-[#0C1324] p-1">
            <button
              onClick={() => setTab('quotations')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-semibold cursor-pointer ${
                tab === 'quotations'
                  ? 'bg-[#397BFF] text-white'
                  : 'text-[#9AA9C2] hover:text-white'
              }`}
            >
              <FileText className="w-3.5 h-3.5" />
              Quotations ({quotations.length})
            </button>
            <button
              onClick={() => setTab('orders')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-semibold cursor-pointer ${
                tab === 'orders'
                  ? 'bg-[#397BFF] text-white'
                  : 'text-[#9AA9C2] hover:text-white'
              }`}
            >
              <ShoppingBag className="w-3.5 h-3.5" />
              Orders ({orders.length})
            </button>
          </div>
        )}
      </div>

      <GlassCard glowColor="amber" className="p-3.5 flex items-start gap-2.5 text-xs text-[#9AA9C2]">
        <Info className="w-4 h-4 text-[#FFB547] shrink-0 mt-0.5" />
        <span>
          <strong className="text-[#FFB547]">Prototype Disclaimer:</strong> All quotation approvals
          and order transitions are simulated locally for demonstration purposes and do not initiate
          real financial purchases.
        </span>
      </GlassCard>

      {activeView === 'quotations' ? (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {quotations.map((q) => (
            <GlassCard key={q.id} glowColor="blue" className="p-5 space-y-4">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <span className="font-mono-tech text-xs text-[#00D5FF]">
                    {q.id} • Ref {q.enquiryId}
                  </span>
                  <h3 className="text-base font-bold text-[#F5F7FF] mt-1">{q.partName}</h3>
                  <p className="text-xs text-[#9AA9C2]">
                    {role === 'buyer' ? `Supplier: ${q.supplierName}` : `Buyer: ${q.buyerCompany}`}
                  </p>
                </div>
                <span
                  className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${
                    q.status === 'Accepted'
                      ? 'border-[#22C98A]/40 bg-[#22C98A]/10 text-[#22C98A]'
                      : q.status === 'Submitted'
                      ? 'border-[#00D5FF]/40 bg-[#00D5FF]/10 text-[#00D5FF]'
                      : 'border-[#FFB547]/40 bg-[#FFB547]/10 text-[#FFB547]'
                  }`}
                >
                  {q.status}
                </span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 rounded-xl bg-[#0C1324] border border-white/5 p-3 text-xs">
                <div>
                  <span className="text-[10px] text-[#9AA9C2] block">Part No</span>
                  <span className="font-mono-tech text-[#00D5FF]">{q.partNumber}</span>
                </div>
                <div>
                  <span className="text-[10px] text-[#9AA9C2] block">Unit Price</span>
                  <span className="font-semibold text-[#F5F7FF]">₹{q.unitPrice.toLocaleString()}</span>
                </div>
                <div>
                  <span className="text-[10px] text-[#9AA9C2] block">Total ({q.quantity}x)</span>
                  <span className="font-bold text-[#22C98A]">₹{q.totalPrice.toLocaleString()}</span>
                </div>
                <div>
                  <span className="text-[10px] text-[#9AA9C2] block">Validity</span>
                  <span className="text-[#9AA9C2]">{q.validityDate}</span>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs">
                <span className="text-[#9AA9C2]">Delivery: {q.deliveryEstimate}</span>
                <div className="flex gap-2">
                  {role === 'buyer' ? (
                    <>
                      <button
                        onClick={() => setCompareQuote(q)}
                        className="rounded-xl border border-white/15 bg-white/5 px-3 py-1.5 text-xs text-[#F5F7FF] hover:bg-white/10 cursor-pointer"
                      >
                        Compare Offer
                      </button>
                      {q.status !== 'Accepted' && (
                        <button
                          onClick={() => {
                            const ord = acceptQuotationCreateOrder(q);
                            notify(`Simulated order ${ord.id} created (Awaiting approval).`);
                            if (role === 'buyer') {
                              navigate('/buyer/orders');
                            } else {
                              setTab('orders');
                            }
                          }}
                          className="inline-flex items-center gap-1 rounded-xl bg-[#397BFF] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#2a68eb] cursor-pointer"
                        >
                          Simulate Order
                          <ArrowRight className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </>
                  ) : (
                    <button
                      onClick={() => {
                        setEditingQuote(q);
                        setQuoteUnitPrice(q.unitPrice);
                      }}
                      className="rounded-xl bg-[#875BFF] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#7446f3] cursor-pointer"
                    >
                      {q.status === 'Requested' ? 'Prepare & Submit Offer' : 'Update Offer'}
                    </button>
                  )}
                </div>
              </div>
            </GlassCard>
          ))}
        </div>
      ) : (
        <div className="space-y-4">
          {orders.map((ord) => (
            <GlassCard key={ord.id} className="p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-mono-tech text-xs text-[#00D5FF]">{ord.id}</span>
                  <span className="rounded-md bg-white/5 border border-white/10 px-2 py-0.5 text-[10px] font-mono-tech text-[#FFB547]">
                    SIMULATED ORDER
                  </span>
                </div>
                <h3 className="text-base font-bold text-[#F5F7FF] mt-1">
                  {ord.partName} ({ord.partNumber})
                </h3>
                <p className="text-xs text-[#9AA9C2] mt-0.5">
                  Qty: {ord.quantity} pcs • Total: ₹{ord.totalAmount.toLocaleString()} •{' '}
                  {role === 'buyer' ? ord.supplierName : ord.buyerCompany}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <span className="text-xs text-[#9AA9C2]">Status:</span>
                <select
                  value={ord.status}
                  onChange={(e) => {
                    updateOrderStatus(ord.id, e.target.value as OrderStatus);
                    notify(`Updated ${ord.id} status to ${e.target.value} (Demo).`);
                  }}
                  aria-label={`Order status for ${ord.id}`}
                  className="rounded-xl border border-[#397BFF]/40 bg-[#0C1324] px-3 py-2 text-xs font-semibold text-[#F5F7FF] focus:border-[#00D5FF] focus:outline-none"
                >
                  {ORDER_STATUSES.map((st) => (
                    <option key={st} value={st}>
                      {st}
                    </option>
                  ))}
                </select>
              </div>
            </GlassCard>
          ))}
        </div>
      )}

      {/* Supplier Offer Modal */}
      <Modal
        isOpen={Boolean(editingQuote)}
        onClose={() => setEditingQuote(null)}
        title={`Prepare Offer — ${editingQuote?.id || ''}`}
        subtitle={`${editingQuote?.partName} (${editingQuote?.quantity} units)`}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!editingQuote) return;
            submitSupplierQuotation(editingQuote.id, quoteUnitPrice);
            notify(`Submitted simulated quotation ${editingQuote.id}.`);
            setEditingQuote(null);
          }}
          className="space-y-4 text-xs"
        >
          <div>
            <label className="block text-[#9AA9C2] mb-1">Unit Price (INR ₹)</label>
            <input
              type="number"
              min={1}
              value={quoteUnitPrice}
              onChange={(e) => setQuoteUnitPrice(Math.max(1, Number(e.target.value)))}
              className="w-full rounded-xl border border-white/15 bg-[#070B16] px-3.5 py-2.5 text-sm text-[#F5F7FF]"
            />
          </div>
          <p className="text-[#9AA9C2]">
            New Simulated Total:{' '}
            <strong className="text-[#22C98A]">
              ₹{(quoteUnitPrice * (editingQuote?.quantity || 1)).toLocaleString()}
            </strong>
          </p>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setEditingQuote(null)}
              className="rounded-xl border border-white/15 px-4 py-2 text-[#9AA9C2] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="rounded-xl bg-[#875BFF] px-5 py-2 font-semibold text-white cursor-pointer"
            >
              Submit Demo Offer
            </button>
          </div>
        </form>
      </Modal>

      {/* Buyer Offer Comparison Modal */}
      <Modal
        isOpen={Boolean(compareQuote)}
        onClose={() => setCompareQuote(null)}
        title={`Offer Comparison — ${compareQuote?.partNumber || ''}`}
      >
        {compareQuote && (
          <div className="space-y-3 text-xs">
            <p className="text-[#9AA9C2]">
              Comparing {compareQuote.supplierName} offer against baseline demo benchmark:
            </p>
            <div className="rounded-xl border border-white/10 bg-[#070B16] p-4 space-y-2">
              <p>
                <span className="text-[#9AA9C2]">Quoted Unit Rate:</span>{' '}
                <strong className="text-[#22C98A]">₹{compareQuote.unitPrice}</strong>
              </p>
              <p>
                <span className="text-[#9AA9C2]">Delivery Window:</span>{' '}
                {compareQuote.deliveryEstimate}
              </p>
              <p>
                <span className="text-[#9AA9C2]">Quotation Valid Until:</span>{' '}
                {compareQuote.validityDate}
              </p>
            </div>
          </div>
        )}
      </Modal>
    </DashboardLayout>
  );
};
