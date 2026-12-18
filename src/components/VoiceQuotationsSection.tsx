import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowUpDown,
  Award,
  BarChart3,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Phone,
  ShoppingCart,
  Sparkles,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { GlassCard } from './GlassCard';
import { Modal } from './Modal';
import type { BuyerVoiceQuotationRecord } from '../firebase/functions';
import {
  computeAiCollectionSummary,
  computeTransparentRecommendation,
  groupVoiceQuotationsByProduct,
  maskPhoneDisplay,
  normalizeCallStatusLabel,
  type ProductQuotationGroup,
} from '../utils/buyerCalling';

type TableSortField = 'price' | 'delivery' | 'quantity';

interface Props {
  records: BuyerVoiceQuotationRecord[];
  defaultOpenSummary?: boolean;
}

const fmtCurrency = (val: number | null, currency = 'INR') => {
  if (val === null || !Number.isFinite(val)) return 'Pending';
  try {
    return new Intl.NumberFormat('en-IN', { style: 'currency', currency, maximumFractionDigits: 2 }).format(val);
  } catch {
    return `${currency} ${val}`;
  }
};

export const VoiceQuotationsSection: React.FC<Props> = ({ records, defaultOpenSummary = false }) => {
  const groups = useMemo(() => groupVoiceQuotationsByProduct(records), [records]);
  const [expandedKeys, setExpandedKeys] = useState<Record<string, boolean>>({});
  const [sortBy, setSortBy] = useState<TableSortField>('price');
  const [selectedOrderRow, setSelectedOrderRow] = useState<{ productTitle: string; requestedQuantity: number; row: BuyerVoiceQuotationRecord } | null>(null);
  const [copiedOrderText, setCopiedOrderText] = useState(false);
  const [summaryGroup, setSummaryGroup] = useState<ProductQuotationGroup | null>(() =>
    defaultOpenSummary && groups.length > 0 ? groups[0] : null,
  );

  if (records.length === 0) {
    return (
      <GlassCard className="p-5 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-base font-bold text-[#F8FAFC] flex items-center gap-2">
            <Phone className="h-4 w-4 text-[#38BDF8]" />
            AI Voice-Collected Quotations &amp; Product Comparisons
          </h3>
        </div>
        <p className="text-xs text-[#94A3B8]">
          No voice quotations yet. Open <strong className="text-white">Call &amp; Test Call</strong> to collect supplier quotes.
        </p>
      </GlassCard>
    );
  }

  const sortRows = (rows: BuyerVoiceQuotationRecord[]) => {
    const copy = [...rows];
    copy.sort((a, b) => {
      if (sortBy === 'price') {
        return (a.unitPrice ?? Number.MAX_SAFE_INTEGER) - (b.unitPrice ?? Number.MAX_SAFE_INTEGER);
      }
      if (sortBy === 'delivery') {
        return (a.deliveryTimeDays ?? Number.MAX_SAFE_INTEGER) - (b.deliveryTimeDays ?? Number.MAX_SAFE_INTEGER);
      }
      return (b.availableQuantity ?? -1) - (a.availableQuantity ?? -1);
    });
    return copy;
  };

  const activeSummary = summaryGroup ? computeAiCollectionSummary(summaryGroup) : null;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-base font-bold text-[#F8FAFC] flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-[#38BDF8]" />
            Product-Wise AI Voice Supplier Comparisons ({groups.length})
          </h3>
          <p className="text-xs text-[#94A3B8]">
            Compare quotes and select a supplier to order.
          </p>
        </div>
        <div className="flex items-center gap-2 text-xs">
          <ArrowUpDown className="h-3.5 w-3.5 text-[#38BDF8]" />
          <label htmlFor="voice-quote-sort" className="text-[#94A3B8]">Sort table:</label>
          <select
            id="voice-quote-sort"
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as TableSortField)}
            className="input-slate px-2.5 py-1.5 text-xs"
          >
            <option value="price">Lowest Unit Price</option>
            <option value="delivery">Fastest Delivery</option>
            <option value="quantity">Highest Available Qty</option>
          </select>
        </div>
      </div>

      {groups.map((group, idx) => {
        const isExpanded = expandedKeys[group.productKey] ?? idx === 0;
        const sortedRows = sortRows(group.rows);
        const rec = computeTransparentRecommendation(group.rows);

        const priceChartData = sortedRows
          .filter((r) => typeof r.unitPrice === 'number')
          .map((r) => ({ supplier: r.supplierCompanyName.slice(0, 14), unitPrice: r.unitPrice }));
        const qtyChartData = sortedRows
          .filter((r) => typeof r.availableQuantity === 'number')
          .map((r) => ({ supplier: r.supplierCompanyName.slice(0, 14), quantity: r.availableQuantity }));
        const deliveryChartData = sortedRows
          .filter((r) => typeof r.deliveryTimeDays === 'number')
          .map((r) => ({ supplier: r.supplierCompanyName.slice(0, 14), days: r.deliveryTimeDays }));

        return (
          <GlassCard key={group.productKey} className="p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => setExpandedKeys((p) => ({ ...p, [group.productKey]: !isExpanded }))}
                className="flex items-center gap-2 text-left cursor-pointer"
              >
                {isExpanded ? <ChevronUp className="h-4 w-4 text-[#38BDF8]" /> : <ChevronDown className="h-4 w-4 text-[#94A3B8]" />}
                <div>
                  <p className="text-sm font-bold text-white">PRODUCT: {group.productTitle}</p>
                  <p className="text-[11px] text-[#94A3B8]">
                    {group.rows.length} supplier call(s) · Requested qty {group.requestedQuantity}
                    {group.brand ? ` · ${group.brand}` : ''}
                  </p>
                </div>
              </button>
              <button
                type="button"
                onClick={() => setSummaryGroup(group)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#38BDF8]/40 bg-[#38BDF8]/10 px-3 py-1.5 text-xs font-semibold text-[#38BDF8] hover:bg-[#38BDF8]/20 cursor-pointer"
              >
                <BarChart3 className="h-3.5 w-3.5" />
                View AI Collection Summary
              </button>
            </div>

            {isExpanded && (
              <div className="space-y-4 pt-2 border-t border-white/[0.08]">
                {/* Graphical Comparison Charts */}
                {(priceChartData.length > 0 || qtyChartData.length > 0 || deliveryChartData.length > 0) && (
                  <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
                    {priceChartData.length > 0 && (
                      <div className="rounded-xl border border-white/[0.08] bg-[#0B1220] p-3">
                        <p className="text-[11px] font-semibold text-slate-300 mb-2">Supplier Price Comparison (₹)</p>
                        <div className="h-36">
                          <ResponsiveContainer width="100%" height="100%">
                            <BarChart data={priceChartData}>
                              <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.06)" />
                              <XAxis dataKey="supplier" tick={{ fill: '#94A3B8', fontSize: 10 }} />
                              <YAxis tick={{ fill: '#94A3B8', fontSize: 10 }} />
                              <Tooltip />
                              <Bar dataKey="unitPrice" fill="#F97316" radius={[4, 4, 0, 0]} />
                            </BarChart>
                          </ResponsiveContainer>
                        </div>
                      </div>
                    )}
                    {qtyChartData.length > 0 && (
                      <div className="rounded-xl border border-white/[0.08] bg-[#0B1220] p-3">
                        <p className="text-[11px] font-semibold text-slate-300 mb-2">Available Quantity Comparison</p>
                        <div className="h-36">
                          <ResponsiveContainer width="100%" height="100%">
                            <BarChart data={qtyChartData}>
                              <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.06)" />
                              <XAxis dataKey="supplier" tick={{ fill: '#94A3B8', fontSize: 10 }} />
                              <YAxis tick={{ fill: '#94A3B8', fontSize: 10 }} />
                              <Tooltip />
                              <Bar dataKey="quantity" fill="#06B6D4" radius={[4, 4, 0, 0]} />
                            </BarChart>
                          </ResponsiveContainer>
                        </div>
                      </div>
                    )}
                    {deliveryChartData.length > 0 && (
                      <div className="rounded-xl border border-white/[0.08] bg-[#0B1220] p-3">
                        <p className="text-[11px] font-semibold text-slate-300 mb-2">Delivery Time Comparison (Days)</p>
                        <div className="h-36">
                          <ResponsiveContainer width="100%" height="100%">
                            <BarChart data={deliveryChartData}>
                              <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.06)" />
                              <XAxis dataKey="supplier" tick={{ fill: '#94A3B8', fontSize: 10 }} />
                              <YAxis tick={{ fill: '#94A3B8', fontSize: 10 }} />
                              <Tooltip />
                              <Bar dataKey="days" fill="#22C98A" radius={[4, 4, 0, 0]} />
                            </BarChart>
                          </ResponsiveContainer>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* Sortable 10-column Comparison Table */}
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[1080px] text-left text-xs border-collapse">
                    <thead>
                      <tr className="border-b border-white/10 text-[11px] uppercase text-[#94A3B8]">
                        <th className="py-2 pr-3">Supplier Name</th>
                        <th className="py-2 pr-3">Contact Number</th>
                        <th className="py-2 pr-3">Unit Price</th>
                        <th className="py-2 pr-3">Available Qty</th>
                        <th className="py-2 pr-3">Delivery Time</th>
                        <th className="py-2 pr-3">MOQ</th>
                        <th className="py-2 pr-3">Shipping Cost</th>
                        <th className="py-2 pr-3">Warranty</th>
                        <th className="py-2 pr-3">Payment Terms</th>
                        <th className="py-2 pr-3">Call Status</th>
                        <th className="py-2 text-right">Order Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.06]">
                      {sortedRows.map((row) => (
                        <tr key={row.id}>
                          <td className="py-2.5 pr-3 font-semibold text-white">{row.supplierCompanyName}</td>
                          <td className="py-2.5 pr-3 text-slate-300">
                            <span className="inline-flex items-center gap-1">
                              <Phone className="h-3 w-3 text-[#38BDF8]" />
                              {maskPhoneDisplay(row.supplierPhone)}
                            </span>
                          </td>
                          <td className="py-2.5 pr-3 font-semibold text-emerald-300">
                            {row.unitPrice !== null ? fmtCurrency(row.unitPrice, row.currency) : 'Pending'}
                          </td>
                          <td className="py-2.5 pr-3 text-slate-200">
                            {row.availableQuantity !== null ? row.availableQuantity : 'Unknown'}
                          </td>
                          <td className="py-2.5 pr-3 text-slate-200">
                            {row.deliveryTimeDays !== null
                              ? `${row.deliveryTimeDays} days`
                              : row.deliveryEstimate !== 'unknown'
                                ? row.deliveryEstimate
                                : 'Pending'}
                          </td>
                          <td className="py-2.5 pr-3 text-slate-300">{row.moq ?? '—'}</td>
                          <td className="py-2.5 pr-3 text-slate-300">
                            {row.shippingCost !== null ? fmtCurrency(row.shippingCost, row.currency) : '—'}
                          </td>
                          <td className="py-2.5 pr-3 text-slate-300">{row.warranty !== 'unknown' ? row.warranty : '—'}</td>
                          <td className="py-2.5 pr-3 text-slate-300">{row.paymentTerms !== 'unknown' ? row.paymentTerms : '—'}</td>
                          <td className="py-2.5 pr-3">
                            <span className={`inline-block rounded-full border px-2 py-0.5 text-[10px] uppercase ${
                              row.status === 'responded'
                                ? 'border-emerald-400/35 bg-emerald-500/15 text-emerald-200'
                                : 'border-white/15 bg-white/5 text-slate-300'
                            }`}>
                              {row.status === 'responded' ? 'Responded' : normalizeCallStatusLabel(row.callStatus)}
                            </span>
                          </td>
                          <td className="py-2.5 text-right">
                            <button
                              type="button"
                              onClick={() => {
                                setCopiedOrderText(false);
                                setSelectedOrderRow({ productTitle: group.productTitle, requestedQuantity: group.requestedQuantity, row });
                              }}
                              className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-semibold cursor-pointer ${
                                selectedOrderRow?.row.id === row.id
                                  ? 'border-emerald-400/50 bg-emerald-500/20 text-emerald-200'
                                  : 'border-[#38BDF8]/40 bg-[#38BDF8]/10 text-[#38BDF8] hover:bg-[#38BDF8]/20'
                              }`}
                            >
                              {selectedOrderRow?.row.id === row.id ? <CheckCircle2 className="h-3 w-3" /> : <ShoppingCart className="h-3 w-3" />}
                              {selectedOrderRow?.row.id === row.id ? 'Selected' : 'Select & Order'}
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* Transparent AI Recommendation */}
                {(rec.lowestPrice || rec.fastestDelivery || rec.highestAvailability || rec.bestOverallMatch) && (
                  <div className="rounded-xl border border-[#38BDF8]/30 bg-[#0B1220] p-4 space-y-2 text-xs">
                    <div className="flex items-center gap-2 font-semibold text-[#38BDF8]">
                      <Award className="h-4 w-4" />
                      Transparent AI Recommendation (Requires Buyer Approval Before Ordering)
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-2.5">
                      {rec.lowestPrice && (
                        <div className="rounded-lg border border-white/[0.06] bg-[#111827] p-2.5">
                          <span className="text-[10px] uppercase text-[#64748B]">Lowest Price</span>
                          <p className="font-semibold text-white mt-0.5">{rec.lowestPrice.supplier} · {rec.lowestPrice.value}</p>
                          <p className="text-[11px] text-[#94A3B8] mt-1">{rec.lowestPrice.reason}</p>
                        </div>
                      )}
                      {rec.fastestDelivery && (
                        <div className="rounded-lg border border-white/[0.06] bg-[#111827] p-2.5">
                          <span className="text-[10px] uppercase text-[#64748B]">Fastest Delivery</span>
                          <p className="font-semibold text-white mt-0.5">{rec.fastestDelivery.supplier} · {rec.fastestDelivery.value}</p>
                          <p className="text-[11px] text-[#94A3B8] mt-1">{rec.fastestDelivery.reason}</p>
                        </div>
                      )}
                      {rec.highestAvailability && (
                        <div className="rounded-lg border border-white/[0.06] bg-[#111827] p-2.5">
                          <span className="text-[10px] uppercase text-[#64748B]">Highest Availability</span>
                          <p className="font-semibold text-white mt-0.5">{rec.highestAvailability.supplier} · {rec.highestAvailability.value}</p>
                          <p className="text-[11px] text-[#94A3B8] mt-1">{rec.highestAvailability.reason}</p>
                        </div>
                      )}
                      {rec.bestOverallMatch && (
                        <div className="rounded-lg border border-emerald-400/25 bg-emerald-500/5 p-2.5">
                          <span className="text-[10px] uppercase text-emerald-300">Best Overall Match</span>
                          <p className="font-semibold text-white mt-0.5">{rec.bestOverallMatch.supplier}</p>
                          <p className="text-[11px] text-slate-300 mt-1">{rec.bestOverallMatch.reason}</p>
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}
          </GlassCard>
        );
      })}

      {/* CONFIRM SUPPLIER SELECTION & ORDER MODAL */}
      <Modal
        isOpen={Boolean(selectedOrderRow)}
        onClose={() => setSelectedOrderRow(null)}
        title="Selected Supplier — Proceed to Order"
        subtitle={selectedOrderRow ? `Product: ${selectedOrderRow.productTitle} (Qty ${selectedOrderRow.requestedQuantity})` : undefined}
        maxWidth="max-w-lg"
      >
        {selectedOrderRow && (
          <div className="space-y-3 text-xs">
            <div className="rounded-xl border border-emerald-400/30 bg-emerald-500/5 p-3.5 space-y-1.5">
              <p className="text-sm font-bold text-white">{selectedOrderRow.row.supplierCompanyName}</p>
              <p className="text-slate-300">Phone: {maskPhoneDisplay(selectedOrderRow.row.supplierPhone)}</p>
              <p><span className="text-[#94A3B8]">Unit Price:</span> <strong className="text-emerald-300">{selectedOrderRow.row.unitPrice !== null ? fmtCurrency(selectedOrderRow.row.unitPrice, selectedOrderRow.row.currency) : 'Pending'}</strong></p>
              <p><span className="text-[#94A3B8]">Estimated Total (incl. shipping):</span> <strong className="text-white">{selectedOrderRow.row.unitPrice !== null ? fmtCurrency(selectedOrderRow.row.unitPrice * selectedOrderRow.requestedQuantity + (selectedOrderRow.row.shippingCost ?? 0), selectedOrderRow.row.currency) : 'Pending confirmation'}</strong></p>
              <p><span className="text-[#94A3B8]">Delivery Time:</span> {selectedOrderRow.row.deliveryTimeDays !== null ? `${selectedOrderRow.row.deliveryTimeDays} days` : selectedOrderRow.row.deliveryEstimate}</p>
              <p><span className="text-[#94A3B8]">MOQ / Warranty / Terms:</span> {selectedOrderRow.row.moq ?? '—'} / {selectedOrderRow.row.warranty !== 'unknown' ? selectedOrderRow.row.warranty : '—'} / {selectedOrderRow.row.paymentTerms !== 'unknown' ? selectedOrderRow.row.paymentTerms : '—'}</p>
            </div>
            <div className="flex flex-wrap justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  const summary = `Order request: ${selectedOrderRow.productTitle}, Qty ${selectedOrderRow.requestedQuantity}, Supplier: ${selectedOrderRow.row.supplierCompanyName} (${maskPhoneDisplay(selectedOrderRow.row.supplierPhone)}), Unit Price: ${selectedOrderRow.row.unitPrice ?? 'TBD'}`;
                  navigator.clipboard?.writeText(summary).catch(() => {});
                  setCopiedOrderText(true);
                }}
                className="rounded-lg border border-white/15 px-3 py-1.5 text-slate-200 cursor-pointer"
              >
                {copiedOrderText ? 'Copied Summary' : 'Copy Order Details'}
              </button>
              <Link
                to="/buyer/agent"
                className="rounded-lg border border-[#38BDF8]/40 bg-[#38BDF8]/10 px-3 py-1.5 font-semibold text-[#38BDF8]"
              >
                Open Buyer Agent
              </Link>
              <Link
                to="enquiries"
                className="btn-primary px-4 py-1.5 font-semibold"
              >
                Proceed to Order / Enquiry
              </Link>
            </div>
          </div>
        )}
      </Modal>

      {/* AI COLLECTION SUMMARY MODAL */}
      <Modal
        isOpen={Boolean(summaryGroup && activeSummary)}
        onClose={() => setSummaryGroup(null)}
        title="AI Collection Summary"
        subtitle={activeSummary ? `Product requested: ${activeSummary.productRequested}` : undefined}
        maxWidth="max-w-2xl"
      >
        {activeSummary && (
          <div className="space-y-3 text-xs">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              <div className="rounded-lg border border-white/10 bg-[#0B1220] p-2.5">
                <span className="text-[10px] text-[#64748B]">Suppliers Identified</span>
                <p className="text-base font-bold text-white">{activeSummary.suppliersIdentified}</p>
              </div>
              <div className="rounded-lg border border-white/10 bg-[#0B1220] p-2.5">
                <span className="text-[10px] text-[#64748B]">Calls Attempted</span>
                <p className="text-base font-bold text-white">{activeSummary.callsAttempted}</p>
              </div>
              <div className="rounded-lg border border-white/10 bg-[#0B1220] p-2.5">
                <span className="text-[10px] text-[#64748B]">Successful Calls</span>
                <p className="text-base font-bold text-emerald-300">{activeSummary.successfulCalls}</p>
              </div>
              <div className="rounded-lg border border-white/10 bg-[#0B1220] p-2.5">
                <span className="text-[10px] text-[#64748B]">Supplier Responses</span>
                <p className="text-base font-bold text-[#38BDF8]">{activeSummary.supplierResponses}</p>
              </div>
            </div>

            <div className="rounded-xl border border-white/10 bg-[#0B1220] p-3.5 space-y-1.5">
              <p><span className="text-[#64748B]">Best available price:</span> <strong className="text-emerald-300">{activeSummary.bestAvailablePrice}</strong></p>
              <p><span className="text-[#64748B]">Best availability:</span> <strong className="text-white">{activeSummary.bestAvailability}</strong></p>
              <p><span className="text-[#64748B]">Fastest delivery:</span> <strong className="text-white">{activeSummary.fastestDelivery}</strong></p>
            </div>

            {activeSummary.importantRemarks.length > 0 && (
              <div className="rounded-xl border border-white/10 bg-[#0B1220] p-3 space-y-1">
                <p className="font-semibold text-white">Important Supplier Remarks</p>
                {activeSummary.importantRemarks.map((r, i) => <p key={i} className="text-slate-300">• {r}</p>)}
              </div>
            )}

            {activeSummary.missingInformation.length > 0 && (
              <div className="rounded-xl border border-amber-400/30 bg-amber-500/10 p-3 space-y-1 text-amber-100">
                <p className="font-semibold">Missing Information</p>
                {activeSummary.missingInformation.map((m, i) => <p key={i}>• {m}</p>)}
              </div>
            )}

            {activeSummary.unansweredSuppliers.length > 0 && (
              <div className="rounded-xl border border-white/10 bg-[#0B1220] p-3 space-y-1">
                <p className="font-semibold text-slate-200">Unanswered Suppliers</p>
                {activeSummary.unansweredSuppliers.map((u, i) => <p key={i} className="text-[#94A3B8]">• {u}</p>)}
              </div>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
};
