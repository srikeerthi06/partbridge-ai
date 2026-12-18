import React from 'react';
import { Edit3, Trash2, Clock, AlertCircle, CheckCircle2 } from 'lucide-react';
import { InventoryItem } from '../types';

interface InventoryTableProps {
  items: InventoryItem[];
  onEdit?: (item: InventoryItem) => void;
  onDelete?: (id: string) => void;
  onQuickStockChange?: (id: string, delta: number) => void;
  compact?: boolean;
}

export const InventoryTable: React.FC<InventoryTableProps> = ({
  items,
  onEdit,
  onDelete,
  onQuickStockChange,
  compact = false,
}) => {
  return (
    <div className="overflow-x-auto rounded-2xl border border-white/10 bg-[#0C1324]/70">
      <table className="w-full text-left border-collapse">
        <thead>
          <tr className="border-b border-white/10 text-[11px] font-mono-tech uppercase tracking-wider text-[#9AA9C2] bg-white/[0.02]">
            <th className="py-3.5 px-4">Product & Specs</th>
            <th className="py-3.5 px-4">Part Number</th>
            <th className="py-3.5 px-4">Brand</th>
            {!compact && <th className="py-3.5 px-4">Category</th>}
            <th className="py-3.5 px-4">Stock</th>
            <th className="py-3.5 px-4">Unit Price</th>
            <th className="py-3.5 px-4">Freshness & Updated</th>
            {(onEdit || onDelete) && <th className="py-3.5 px-4 text-right">Actions</th>}
          </tr>
        </thead>
        <tbody className="divide-y divide-white/5 text-xs">
          {items.length === 0 ? (
            <tr>
              <td colSpan={8} className="py-10 text-center text-[#9AA9C2]">
                No inventory items match your filter.
              </td>
            </tr>
          ) : (
            items.map((item) => {
              const lowStock = item.availableQuantity <= 8;
              const recent = item.freshnessStatus === 'Live Backend';
              return (
                <tr key={item.id} className="hover:bg-white/[0.03] transition-colors">
                  <td className="py-3.5 px-4">
                    <p className="font-semibold text-[#F5F7FF]">{item.productName}</p>
                    {!compact && (
                      <p className="text-[11px] text-[#9AA9C2] mt-0.5 line-clamp-1">
                        {item.specifications}
                      </p>
                    )}
                  </td>
                  <td className="py-3.5 px-4 font-mono-tech text-[#00D5FF]">{item.partNumber}</td>
                  <td className="py-3.5 px-4 text-[#F5F7FF]">{item.brand}</td>
                  {!compact && (
                    <td className="py-3.5 px-4">
                      <span className="rounded-lg border border-white/10 bg-white/5 px-2 py-0.5 text-[11px] text-[#9AA9C2]">
                        {item.category}
                      </span>
                    </td>
                  )}
                  <td className="py-3.5 px-4">
                    <div className="flex items-center gap-2">
                      {onQuickStockChange && (
                        <button
                          onClick={() => onQuickStockChange(item.id, -1)}
                          aria-label={`Decrease stock for ${item.partNumber}`}
                          className="w-5 h-5 rounded bg-white/5 hover:bg-white/15 text-[#9AA9C2] flex items-center justify-center cursor-pointer"
                        >
                          -
                        </button>
                      )}
                      <span
                        className={`font-semibold ${
                          lowStock ? 'text-[#FFB547]' : 'text-[#22C98A]'
                        }`}
                      >
                        {item.availableQuantity} pcs
                      </span>
                      {onQuickStockChange && (
                        <button
                          onClick={() => onQuickStockChange(item.id, 1)}
                          aria-label={`Increase stock for ${item.partNumber}`}
                          className="w-5 h-5 rounded bg-white/5 hover:bg-white/15 text-[#9AA9C2] flex items-center justify-center cursor-pointer"
                        >
                          +
                        </button>
                      )}
                    </div>
                  </td>
                  <td className="py-3.5 px-4 font-semibold text-[#F5F7FF]">
                    ₹{item.unitPrice.toLocaleString()}
                  </td>
                  <td className="py-3.5 px-4">
                    <span
                      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium ${
                        recent
                          ? 'bg-[#22C98A]/10 text-[#22C98A] border border-[#22C98A]/30'
                          : 'bg-[#FFB547]/10 text-[#FFB547] border border-[#FFB547]/30'
                      }`}
                    >
                      {recent ? (
                        <CheckCircle2 className="w-3 h-3" />
                      ) : (
                        <AlertCircle className="w-3 h-3" />
                      )}
                      {recent ? 'Synced' : item.freshnessStatus}
                    </span>
                    <p className="mt-1 text-[10px] text-[#9AA9C2] inline-flex items-center gap-1">
                      <Clock className="w-3 h-3" />
                      {item.lastUpdated}
                    </p>
                  </td>
                  {(onEdit || onDelete) && (
                    <td className="py-3.5 px-4 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        {onEdit && (
                          <button
                            onClick={() => onEdit(item)}
                            aria-label={`Edit ${item.productName}`}
                            className="rounded-lg border border-white/10 bg-white/5 p-1.5 text-[#9AA9C2] hover:text-white hover:border-[#397BFF]/50 transition-colors cursor-pointer"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {onDelete && (
                          <button
                            onClick={() => onDelete(item.id)}
                            aria-label={`Delete ${item.productName}`}
                            className="rounded-lg border border-white/10 bg-white/5 p-1.5 text-[#9AA9C2] hover:text-[#FF5368] hover:border-[#FF5368]/40 transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  )}
                </tr>
              );
            })
          )}
        </tbody>
      </table>
    </div>
  );
};
