import React, { useEffect, useRef, useState } from 'react';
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
import { InventoryItem } from '../types';
import { listSupplierInventory, upsertInventoryItem } from '../firebase/functions';
import { auth } from '../firebase/firebase';
import { useAuth } from '../context/AuthContext';

const emptyForm = {
  productName: '',
  partNumber: '',
  brand: '',
  category: 'Bearings',
  compatibleModelsText: '',
  grade: 'unspecified' as 'oem' | 'genuine' | 'aftermarket' | 'refurbished' | 'unspecified',
  listed: true,
  description: '',
  specifications: '',
  availableQuantity: 0,
  unitPrice: 1,
  currency: 'INR',
  leadTimeDays: 0,
  minOrderQty: 1,
  deliveryInfo: '',
  freshnessStatus: 'Live Backend' as InventoryItem['freshnessStatus'],
};

export const InventoryPage: React.FC = () => {
  const [params] = useSearchParams();
  const { profile } = useAuth();
  const [inventory, setInventory] = useState<InventoryItem[]>([]);
  const [loadingInventory, setLoadingInventory] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [saveError, setSaveError] = useState('');

  const refreshInventory = async () => {
    setLoadingInventory(true);
    setLoadError('');
    try {
      const result = await listSupplierInventory({ limit: 200 });
      setInventory(result.records.filter((record) => record.status !== 'archived').map((record) => ({
        id: record.id,
        productName: record.productName,
        partNumber: record.partNumber,
        brand: record.brand,
        category: record.category || 'General',
        description: record.specifications || '',
        specifications: record.specifications || '',
        availableQuantity: Number(record.quantity ?? 0),
        unitPrice: Number(record.unitPrice ?? 0),
        currency: record.currency || 'INR',
        leadTimeDays: record.leadTimeDays ?? 0,
        minOrderQty: 1,
        deliveryInfo: record.deliveryInfo || '',
        compatibleModels: Array.isArray(record.compatibleModels) ? record.compatibleModels : [],
        grade: record.grade || 'unspecified',
        listed: record.listed !== false,
        freshnessStatus: 'Live Backend' as InventoryItem['freshnessStatus'],
        supplierId: auth.currentUser?.uid || '',
        supplierName: profile?.companyName || 'Your Company',
        lastUpdated: new Date(Number(record.updatedAt || Date.now())).toLocaleString(),
      })));
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Unable to load private inventory.';
      console.error('InventoryPage listSupplierInventory error:', error);
      setLoadError(msg);
    } finally {
      setLoadingInventory(false);
    }
  };

  useEffect(() => { void refreshInventory(); }, []);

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
      compatibleModelsText: (item.compatibleModels || []).join(', '),
      grade: item.grade || 'unspecified',
      listed: item.listed !== false,
      description: item.description,
      specifications: item.specifications,
      availableQuantity: item.availableQuantity,
      unitPrice: item.unitPrice,
      currency: item.currency,
      leadTimeDays: item.leadTimeDays ?? 2,
      minOrderQty: item.minOrderQty,
      deliveryInfo: item.deliveryInfo,
      freshnessStatus: item.freshnessStatus,
    });
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const compatibleModels = form.compatibleModelsText
      .split(',')
      .map((model) => model.trim())
      .filter(Boolean);
    try {
      await upsertInventoryItem({
        ...(editingItem ? { itemId: editingItem.id } : { idempotencyKey: crypto.randomUUID() }),
        productName: form.productName,
        partNumber: form.partNumber,
        brand: form.brand,
        category: form.category,
        compatibleModels,
        specifications: form.specifications || form.description,
        quantity: form.availableQuantity,
        unitPrice: form.unitPrice,
        currency: form.currency as 'INR' | 'USD' | 'EUR',
        grade: form.grade,
        leadTimeDays: form.leadTimeDays,
        deliveryInfo: form.deliveryInfo,
        listed: form.listed,
        status: 'active',
      });
      await refreshInventory();
      setSaveError('');
      showToast(editingItem ? `Updated ${form.partNumber} in secure inventory.` : `Added ${form.partNumber} to secure inventory.`);
      setModalOpen(false);
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Unable to save inventory item.';
      console.error('InventoryPage upsertInventoryItem error:', error);
      setSaveError(msg);
      showToast(msg);
    }
  };

  const handleCsvUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.name.toLowerCase().endsWith('.csv') && !file.name.toLowerCase().endsWith('.txt')) {
      showToast('Please export your spreadsheet as CSV before uploading.');
      e.target.value = '';
      return;
    }
    try {
      const lines = (await file.text()).split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
      const start = lines[0]?.toLowerCase().includes('part') ? 1 : 0;
      let saved = 0;
      for (let i = start; i < lines.length; i++) {
        const cols = lines[i].split(',').map((value) => value.trim());
        if (cols.length < 3 || !cols[0] || !cols[1] || !cols[2]) continue;
        await upsertInventoryItem({
          idempotencyKey: crypto.randomUUID(),
          productName: cols[0], partNumber: cols[1], brand: cols[2],
          category: cols[3] || 'General', specifications: cols[4] || '',
          quantity: Math.max(0, Number(cols[5] || 0)),
          unitPrice: Math.max(1, Number(cols[6] || 1)), currency: 'INR',
          grade: 'unspecified', leadTimeDays: Math.max(0, Number(cols[7] || 2)), listed: true, status: 'active',
        });
        saved++;
      }
      await refreshInventory();
      showToast(`Uploaded ${saved} CSV rows to your private supplier inventory.`);
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'CSV import failed.');
      await refreshInventory();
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
            accept=".csv,.txt"
            className="hidden"
            onChange={handleCsvUpload}
          />
          <button
            onClick={() => csvInputRef.current?.click()}
            className="inline-flex items-center gap-2 rounded-xl border border-white/15 bg-white/5 px-4 py-2.5 text-xs font-semibold text-[#F5F7FF] hover:bg-white/10 transition-colors cursor-pointer"
          >
            <Upload className="w-4 h-4 text-[#00D5FF]" />
            Upload CSV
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

      <GlassCard glowColor="emerald" className="p-4 flex items-start gap-3">
        <Info className="w-4 h-4 text-[#22C98A] shrink-0 mt-0.5" />
        <p className="text-xs text-[#9AA9C2] leading-relaxed">
          <strong className="text-[#22C98A]">Private inventory:</strong> Only your company can see exact unit prices and stock counts. Public catalogue search displays availability status only.
        </p>
      </GlassCard>
      {loadError && <div role="alert" className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-xs text-rose-200">{loadError}</div>}
      {saveError && <div role="alert" className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-xs text-rose-200">{saveError}</div>}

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

      {loadingInventory ? <p className="py-8 text-center text-sm text-slate-400">Loading inventory…</p> : (
        <InventoryTable
          items={filtered}
          onEdit={openEdit}
          onDelete={async (id) => {
            const item = inventory.find((entry) => entry.id === id);
            if (!item) return;
            try {
              await upsertInventoryItem({ itemId: id, productName: item.productName, partNumber: item.partNumber, brand: item.brand, category: item.category, compatibleModels: item.compatibleModels || [], specifications: item.specifications, quantity: item.availableQuantity, unitPrice: item.unitPrice, currency: item.currency as 'INR' | 'USD' | 'EUR', grade: item.grade || 'unspecified', leadTimeDays: item.leadTimeDays ?? 2, deliveryInfo: item.deliveryInfo, listed: false, status: 'archived' });
              await refreshInventory();
              showToast('Product archived in your secure inventory.');
            } catch (error) { showToast(error instanceof Error ? error.message : 'Unable to archive product.'); }
          }}
          onQuickStockChange={async (id, delta) => {
            const item = inventory.find((entry) => entry.id === id);
            if (!item) return;
            try {
              await upsertInventoryItem({ itemId: id, productName: item.productName, partNumber: item.partNumber, brand: item.brand, category: item.category, compatibleModels: item.compatibleModels || [], specifications: item.specifications, quantity: Math.max(0, item.availableQuantity + delta), unitPrice: item.unitPrice, currency: item.currency as 'INR' | 'USD' | 'EUR', grade: item.grade || 'unspecified', leadTimeDays: item.leadTimeDays ?? 2, deliveryInfo: item.deliveryInfo, listed: item.listed !== false, status: 'active' });
              await refreshInventory();
            } catch (error) { showToast(error instanceof Error ? error.message : 'Unable to update stock.'); }
          }}
        />
      )}

      {/* Add / Edit Product Modal */}
      <Modal
        isOpen={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editingItem ? `Edit ${editingItem.partNumber}` : 'Add Spare Part to Inventory'}
        subtitle="Saved directly to your company inventory"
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
            <label className="block text-[#9AA9C2] mb-1">Unit Price ({form.currency})</label>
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
            <label className="block text-[#9AA9C2] mb-1">Currency</label>
            <select
              value={form.currency}
              onChange={(e) => setForm({ ...form, currency: e.target.value as 'INR' | 'USD' | 'EUR' })}
              className="w-full rounded-xl border border-white/15 bg-[#070B16] px-3 py-2.5 text-[#F5F7FF] focus:border-[#00D5FF] focus:outline-none"
            >
              <option value="INR">INR ₹</option>
              <option value="USD">USD $</option>
              <option value="EUR">EUR €</option>
            </select>
          </div>
          <div>
            <label className="block text-[#9AA9C2] mb-1">Lead Time (days)</label>
            <input
              type="number"
              min={0}
              max={365}
              required
              value={form.leadTimeDays}
              onChange={(e) => setForm({ ...form, leadTimeDays: Math.max(0, Number(e.target.value)) })}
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
            <label className="block text-[#9AA9C2] mb-1">Compatible Machine Models (comma separated)</label>
            <input
              type="text"
              value={form.compatibleModelsText}
              onChange={(e) => setForm({ ...form, compatibleModelsText: e.target.value })}
              placeholder="e.g. HAAS-VF2, MAZAK-VCN530"
              className="w-full rounded-xl border border-white/15 bg-[#070B16] px-3 py-2.5 font-mono-tech text-[#F5F7FF] focus:border-[#00D5FF] focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-[#9AA9C2] mb-1">Part Grade</label>
            <select
              value={form.grade}
              onChange={(e) => setForm({ ...form, grade: e.target.value as typeof form.grade })}
              className="w-full rounded-xl border border-white/15 bg-[#070B16] px-3 py-2.5 text-[#F5F7FF] focus:border-[#00D5FF] focus:outline-none"
            >
              <option value="oem">OEM</option>
              <option value="genuine">Genuine</option>
              <option value="aftermarket">Aftermarket</option>
              <option value="refurbished">Refurbished</option>
              <option value="unspecified">Unspecified</option>
            </select>
          </div>
          <label className="flex items-center gap-2 rounded-xl border border-white/15 bg-[#070B16] px-3 py-2.5 text-[#F5F7FF] self-end cursor-pointer">
            <input
              type="checkbox"
              checked={form.listed}
              onChange={(e) => setForm({ ...form, listed: e.target.checked })}
            />
            <span>List in public buyer catalogue</span>
          </label>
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
