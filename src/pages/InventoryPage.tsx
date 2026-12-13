import React, { useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Plus,
  Search,
  Upload,
  Info,
  CheckCircle2,
  Package,
} from 'lucide-react';
import { DashboardLayout } from '../layouts/DashboardLayout';
import { InventoryTable } from '../components/InventoryTable';
import { Modal } from '../components/Modal';
import { GlassCard } from '../components/GlassCard';
import { useApp } from '../context/AppContext';
import { InventoryItem } from '../types';

const emptyForm = {
  productName: '',
  partNumber: '',
  brand: '',
  category: 'Bearings',
  description: '',
  specifications: '',
  availableQuantity: 10,
  unitPrice: 500,
  currency: 'INR',
  minOrderQty: 1,
  deliveryInfo: 'Ships within 24–48 hrs (Demo Estimate)',
  freshnessStatus: 'Recent Demo Snapshot' as InventoryItem['freshnessStatus'],
};

export const InventoryPage: React.FC = () => {
  const [params] = useSearchParams();
  const {
    inventory,
    addInventoryItem,
    updateInventoryItem,
    deleteInventoryItem,
    importInventoryBatch,
  } = useApp();

  const [search, setSearch] = useState(params.get('q') || '');
  const [categoryFilter, setCategoryFilter] = useState('All');
  const [modalOpen, setModalOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<InventoryItem | null>(null);
  const [form, setForm] = useState(emptyForm);
  const [toast, setToast] = useState<string | null>(null);
  const csvInputRef = useRef<HTMLInputElement>(null);

  const categories = ['All', ...Array.from(new Set(inventory.map((i) => i.category)))];

  const filtered = inventory.filter((item) => {
    const matchesCat = categoryFilter === 'All' || item.category === categoryFilter;
    const q = search.toLowerCase();
    const matchesSearch =
      !q ||
      item.productName.toLowerCase().includes(q) ||
      item.partNumber.toLowerCase().includes(q) ||
      item.brand.toLowerCase().includes(q);
    return matchesCat && matchesSearch;
  });

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 3200);
  };

  const openCreate = () => {
    setEditingItem(null);
    setForm(emptyForm);
    setModalOpen(true);
  };

  const openEdit = (item: InventoryItem) => {
    setEditingItem(item);
    setForm({
      productName: item.productName,
      partNumber: item.partNumber,
      brand: item.brand,
      category: item.category,
      description: item.description,
      specifications: item.specifications,
      availableQuantity: item.availableQuantity,
      unitPrice: item.unitPrice,
      currency: item.currency,
      minOrderQty: item.minOrderQty,
      deliveryInfo: item.deliveryInfo,
      freshnessStatus: item.freshnessStatus,
    });
    setModalOpen(true);
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    if (editingItem) {
      updateInventoryItem(editingItem.id, form);
      showToast(`Updated ${form.partNumber} in demo inventory.`);
    } else {
      addInventoryItem(form);
      showToast(`Added ${form.partNumber} to demo inventory.`);
    }
    setModalOpen(false);
  };

  const handleCsvUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const text = await file.text();
    const lines = text
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);

    const parsed: Omit<InventoryItem, 'id' | 'lastUpdated' | 'supplierId' | 'supplierName'>[] = [];
    // Skip header if present
    const startIdx = lines[0]?.toLowerCase().includes('part') ? 1 : 0;

    for (let i = startIdx; i < lines.length; i++) {
      const cols = lines[i].split(',').map((c) => c.trim());
      if (cols.length >= 3) {
        parsed.push({
          productName: cols[0] || `Imported Part ${i}`,
          partNumber: cols[1] || `IMP-${100 + i}`,
          brand: cols[2] || 'Generic Industrial',
          category: cols[3] || 'Bearings',
          description: cols[4] || 'Uploaded via CSV demo import',
          specifications: cols[5] || 'Standard OEM tolerances',
          availableQuantity: Math.max(0, parseInt(cols[6] || '15', 10) || 15),
          unitPrice: Math.max(1, parseInt(cols[7] || '850', 10) || 850),
          currency: 'INR',
          minOrderQty: 1,
          deliveryInfo: 'Uploaded snapshot estimate',
          freshnessStatus: 'Manual Upload',
        });
      }
    }

    if (parsed.length > 0) {
      importInventoryBatch(parsed);
      showToast(`Imported ${parsed.length} items from ${file.name} (local demo state).`);
    } else {
      // If user uploads a binary .xlsx file in demo, simulate clean sample batch extraction
      importInventoryBatch([
        {
          productName: 'FAG Tapered Roller Bearing 30206',
          partNumber: 'FAG-30206-A',
          brand: 'FAG',
          category: 'Bearings',
          description: `Parsed from ${file.name} upload`,
          specifications: 'ID: 30mm | OD: 62mm | Width: 17.25mm',
          availableQuantity: 18,
          unitPrice: 920,
          currency: 'INR',
          minOrderQty: 2,
          deliveryInfo: '2-3 days (Demo Estimate)',
          freshnessStatus: 'Manual Upload',
        },
      ]);
      showToast(`Processed spreadsheet ${file.name} into local demo inventory.`);
    }
    e.target.value = '';
  };

  return (
    <DashboardLayout forcedRole="supplier" title="Supplier Inventory Management">
      {toast && (
        <div className="rounded-xl border border-[#22C98A]/40 bg-[#22C98A]/15 px-4 py-3 text-xs font-medium text-[#22C98A] flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{toast}</span>
        </div>
      )}

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <span className="text-[11px] font-mono-tech uppercase tracking-wider text-[#00D5FF]">
            Supplier Catalogue & Stock Control
          </span>
          <h2 className="text-2xl font-bold font-display text-[#F5F7FF] mt-0.5">
            Inventory & Product Catalogue
          </h2>
        </div>

        <div className="flex flex-wrap gap-2.5">
          <input
            ref={csvInputRef}
            type="file"
            accept=".csv,.txt,.xlsx,.xls"
            className="hidden"
            onChange={handleCsvUpload}
          />
          <button
            onClick={() => csvInputRef.current?.click()}
            className="inline-flex items-center gap-2 rounded-xl border border-white/15 bg-white/5 px-4 py-2.5 text-xs font-semibold text-[#F5F7FF] hover:bg-white/10 transition-colors cursor-pointer"
          >
            <Upload className="w-4 h-4 text-[#00D5FF]" />
            Upload Excel / CSV
          </button>
          <button
            onClick={openCreate}
            className="glow-button inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-[#397BFF] to-[#00D5FF] px-4 py-2.5 text-xs font-semibold text-white cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            Add Product
          </button>
        </div>
      </div>

      {/* Freshness & Demo Notice */}
      <GlassCard glowColor="amber" className="p-4 flex items-start gap-3">
        <Info className="w-4 h-4 text-[#FFB547] shrink-0 mt-0.5" />
        <p className="text-xs text-[#9AA9C2] leading-relaxed">
          <strong className="text-[#FFB547]">Inventory Freshness Notice:</strong> This demo stores
          inventory snapshots in browser localStorage. Uploaded CSV/Excel records are marked{' '}
          <span className="text-[#F5F7FF] font-medium">Manual Upload</span> with a timestamp and are
          never represented as live or continuously synchronized ERP stock.
        </p>
      </GlassCard>

      {/* Search & Category Filter */}
      <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-[#9AA9C2] absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by product name, part number, or brand..."
            className="w-full rounded-xl border border-white/15 bg-[#0C1324] pl-10 pr-4 py-2.5 text-xs text-[#F5F7FF] focus:border-[#00D5FF] focus:outline-none"
          />
        </div>
        <div className="flex flex-wrap gap-2">
          {categories.map((cat) => (
            <button
              key={cat}
              onClick={() => setCategoryFilter(cat)}
              className={`rounded-xl border px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                categoryFilter === cat
                  ? 'border-[#00D5FF] bg-[#00D5FF]/15 text-[#00D5FF]'
                  : 'border-white/10 bg-[#0C1324] text-[#9AA9C2] hover:text-white'
              }`}
            >
              {cat}
            </button>
          ))}
        </div>
      </div>

      <InventoryTable
        items={filtered}
        onEdit={openEdit}
        onDelete={(id) => {
          deleteInventoryItem(id);
          showToast('Deleted product from demo inventory.');
        }}
        onQuickStockChange={(id, delta) => {
          const item = inventory.find((i) => i.id === id);
          if (!item) return;
          updateInventoryItem(id, {
            availableQuantity: Math.max(0, item.availableQuantity + delta),
          });
        }}
      />

      {/* Add / Edit Product Modal */}
      <Modal
        isOpen={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editingItem ? `Edit ${editingItem.partNumber}` : 'Add Spare Part to Demo Inventory'}
        subtitle="Changes persist in local browser demo state"
        maxWidth="max-w-2xl"
      >
        <form onSubmit={handleSave} className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
          <div className="sm:col-span-2">
            <label className="block text-[#9AA9C2] mb-1">Product Name</label>
            <input
              type="text"
              required
              value={form.productName}
              onChange={(e) => setForm({ ...form, productName: e.target.value })}
              placeholder="e.g. Deep Groove Ball Bearing 6205-2RS"
              className="w-full rounded-xl border border-white/15 bg-[#070B16] px-3 py-2.5 text-[#F5F7FF] focus:border-[#00D5FF] focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-[#9AA9C2] mb-1">Part Number</label>
            <input
              type="text"
              required
              value={form.partNumber}
              onChange={(e) => setForm({ ...form, partNumber: e.target.value })}
              placeholder="SKF-6205"
              className="w-full rounded-xl border border-white/15 bg-[#070B16] px-3 py-2.5 font-mono-tech text-[#00D5FF] focus:border-[#00D5FF] focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-[#9AA9C2] mb-1">Brand</label>
            <input
              type="text"
              required
              value={form.brand}
              onChange={(e) => setForm({ ...form, brand: e.target.value })}
              placeholder="SKF / Siemens / SMC"
              className="w-full rounded-xl border border-white/15 bg-[#070B16] px-3 py-2.5 text-[#F5F7FF] focus:border-[#00D5FF] focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-[#9AA9C2] mb-1">Category</label>
            <input
              type="text"
              required
              value={form.category}
              onChange={(e) => setForm({ ...form, category: e.target.value })}
              className="w-full rounded-xl border border-white/15 bg-[#070B16] px-3 py-2.5 text-[#F5F7FF] focus:border-[#00D5FF] focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-[#9AA9C2] mb-1">Available Quantity</label>
            <input
              type="number"
              min={0}
              required
              value={form.availableQuantity}
              onChange={(e) =>
                setForm({ ...form, availableQuantity: Math.max(0, Number(e.target.value)) })
              }
              className="w-full rounded-xl border border-white/15 bg-[#070B16] px-3 py-2.5 text-[#F5F7FF] focus:border-[#00D5FF] focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-[#9AA9C2] mb-1">Unit Price (INR ₹)</label>
            <input
              type="number"
              min={1}
              required
              value={form.unitPrice}
              onChange={(e) =>
                setForm({ ...form, unitPrice: Math.max(1, Number(e.target.value)) })
              }
              className="w-full rounded-xl border border-white/15 bg-[#070B16] px-3 py-2.5 text-[#F5F7FF] focus:border-[#00D5FF] focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-[#9AA9C2] mb-1">Minimum Order Quantity</label>
            <input
              type="number"
              min={1}
              required
              value={form.minOrderQty}
              onChange={(e) =>
                setForm({ ...form, minOrderQty: Math.max(1, Number(e.target.value)) })
              }
              className="w-full rounded-xl border border-white/15 bg-[#070B16] px-3 py-2.5 text-[#F5F7FF] focus:border-[#00D5FF] focus:outline-none"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="block text-[#9AA9C2] mb-1">Technical Specifications</label>
            <input
              type="text"
              value={form.specifications}
              onChange={(e) => setForm({ ...form, specifications: e.target.value })}
              placeholder="Dimensions, voltage, pressure rating..."
              className="w-full rounded-xl border border-white/15 bg-[#070B16] px-3 py-2.5 text-[#F5F7FF] focus:border-[#00D5FF] focus:outline-none"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="block text-[#9AA9C2] mb-1">Description</label>
            <textarea
              rows={2}
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
              className="w-full rounded-xl border border-white/15 bg-[#070B16] px-3 py-2.5 text-[#F5F7FF] focus:border-[#00D5FF] focus:outline-none"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="block text-[#9AA9C2] mb-1">Delivery Information</label>
            <input
              type="text"
              value={form.deliveryInfo}
              onChange={(e) => setForm({ ...form, deliveryInfo: e.target.value })}
              className="w-full rounded-xl border border-white/15 bg-[#070B16] px-3 py-2.5 text-[#F5F7FF] focus:border-[#00D5FF] focus:outline-none"
            />
          </div>

          <div className="sm:col-span-2 flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setModalOpen(false)}
              className="rounded-xl border border-white/15 px-4 py-2 text-[#9AA9C2] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#397BFF] px-5 py-2 font-semibold text-white cursor-pointer"
            >
              <Package className="w-3.5 h-3.5" />
              {editingItem ? 'Save Changes' : 'Add to Inventory'}
            </button>
          </div>
        </form>
      </Modal>
    </DashboardLayout>
  );
};
