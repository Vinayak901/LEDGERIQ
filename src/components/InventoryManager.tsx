import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownUp,
  Download,
  Edit3,
  Package,
  Plus,
  Search,
  Trash2,
} from 'lucide-react';
import { useFinance } from '../context/FinanceContext';
import { ProductRecord } from '../types/finance';
import { downloadCsvFile, formatDisplayDate, formatINR } from '../utils/formatters';

export const InventoryManager: React.FC = () => {
  const {
    products,
    stockMovements,
    orgRole,
    saveProduct,
    deleteProduct,
    recordStockMovement,
  } = useFinance();

  const [search, setSearch] = useState('');
  const [showProductForm, setShowProductForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [movementTarget, setMovementTarget] = useState<ProductRecord | null>(null);
  const [saving, setSaving] = useState(false);

  const [form, setForm] = useState({
    name: '',
    code: '',
    hsn: '',
    unit: 'pcs',
    purchasePrice: '0',
    sellingPrice: '0',
    stockQuantity: '0',
    reorderLevel: '5',
  });

  const [moveForm, setMoveForm] = useState({
    movementType: 'in' as 'in' | 'out' | 'adjustment',
    quantity: '1',
    reference: '',
    date: new Date().toISOString().slice(0, 10),
    notes: '',
  });

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return products;
    return products.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.code.toLowerCase().includes(q) ||
        (p.hsn && p.hsn.toLowerCase().includes(q))
    );
  }, [products, search]);

  const inventoryStats = useMemo(() => {
    const valuation = products.reduce((s, p) => s + p.stockQuantity * p.purchasePrice, 0);
    const lowStock = products.filter((p) => p.stockQuantity <= p.reorderLevel).length;
    return { valuation, lowStock };
  }, [products]);

  const resetForm = () => {
    setEditingId(null);
    setForm({
      name: '',
      code: '',
      hsn: '',
      unit: 'pcs',
      purchasePrice: '0',
      sellingPrice: '0',
      stockQuantity: '0',
      reorderLevel: '5',
    });
  };

  const handleSaveProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.name.trim() || !form.code.trim()) return;
    setSaving(true);
    try {
      await saveProduct(
        {
          name: form.name.trim(),
          code: form.code.trim().toUpperCase(),
          hsn: form.hsn.trim() || undefined,
          unit: form.unit.trim() || 'pcs',
          purchasePrice: Number(form.purchasePrice) || 0,
          sellingPrice: Number(form.sellingPrice) || 0,
          stockQuantity: Number(form.stockQuantity) || 0,
          reorderLevel: Number(form.reorderLevel) || 0,
        },
        editingId ?? undefined
      );
      resetForm();
      setShowProductForm(false);
    } finally {
      setSaving(false);
    }
  };

  const handleStockMovement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!movementTarget) return;
    setSaving(true);
    try {
      await recordStockMovement({
        productId: movementTarget.id,
        productName: movementTarget.name,
        movementType: moveForm.movementType,
        quantity: Number(moveForm.quantity) || 0,
        unitCost: movementTarget.purchasePrice,
        reference: moveForm.reference.trim() || undefined,
        date: moveForm.date,
        notes: moveForm.notes.trim() || undefined,
      });
      setMovementTarget(null);
      setMoveForm({
        movementType: 'in',
        quantity: '1',
        reference: '',
        date: new Date().toISOString().slice(0, 10),
        notes: '',
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white border border-[#E2E8F0] rounded-2xl p-4">
          <div className="text-xs font-semibold text-[#64748B]">Catalog SKUs</div>
          <div className="text-xl font-bold text-[#172033] mt-1 tabular-nums">{products.length}</div>
        </div>
        <div className="bg-white border border-[#E2E8F0] rounded-2xl p-4">
          <div className="text-xs font-semibold text-[#64748B]">Stock Valuation (Cost)</div>
          <div className="text-xl font-bold text-[#172033] mt-1 tabular-nums">{formatINR(inventoryStats.valuation)}</div>
        </div>
        <div className="bg-white border border-[#E2E8F0] rounded-2xl p-4">
          <div className="text-xs font-semibold text-[#64748B]">Low Stock Alerts</div>
          <div className="text-xl font-bold text-[#2563EB] mt-1 tabular-nums">{inventoryStats.lowStock}</div>
        </div>
      </div>

      {/* Controls */}
      <div className="bg-white border border-[#E2E8F0] rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search SKU, product name, HSN..."
            className="pl-8 pr-3 py-2 rounded-xl border border-[#E2E8F0] text-xs w-64 focus:outline-none focus:border-[#2563EB]"
          />
        </div>
        <div className="flex items-center gap-2">
          {products.length > 0 && (
            <button
              type="button"
              onClick={() =>
                downloadCsvFile(
                  'ledgeriq-inventory.csv',
                  ['Code', 'Name', 'HSN', 'Unit', 'Purchase Price', 'Selling Price', 'Stock Qty', 'Reorder Level'],
                  products.map((p) => [
                    p.code,
                    p.name,
                    p.hsn ?? '',
                    p.unit,
                    p.purchasePrice,
                    p.sellingPrice,
                    p.stockQuantity,
                    p.reorderLevel,
                  ])
                )
              }
              className="px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs font-semibold text-[#172033] flex items-center gap-1.5 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export CSV</span>
            </button>
          )}
          {orgRole !== 'viewer' && (
            <button
              type="button"
              onClick={() => {
                resetForm();
                setShowProductForm((v) => !v);
              }}
              className="px-3.5 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add Product</span>
            </button>
          )}
        </div>
      </div>

      {showProductForm && (
        <form onSubmit={handleSaveProduct} className="bg-white border border-[#E2E8F0] rounded-2xl p-5 space-y-3.5">
          <div className="flex items-center justify-between border-b border-[#E2E8F0] pb-3">
            <h3 className="text-sm font-bold text-[#172033]">
              {editingId ? 'Edit Product / Service' : 'Add Product / Service'}
            </h3>
            <button
              type="button"
              onClick={() => {
                setShowProductForm(false);
                resetForm();
              }}
              className="text-xs text-[#64748B] cursor-pointer"
            >
              Cancel
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="lg:col-span-2">
              <label className="block text-[11px] font-semibold text-[#172033] mb-1">Product / Item Name *</label>
              <input
                type="text"
                required
                value={form.name}
                onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[#172033] mb-1">SKU / Code *</label>
              <input
                type="text"
                required
                value={form.code}
                onChange={(e) => setForm((f) => ({ ...f, code: e.target.value.toUpperCase() }))}
                className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs font-mono uppercase"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[#172033] mb-1">HSN / SAC</label>
              <input
                type="text"
                value={form.hsn}
                onChange={(e) => setForm((f) => ({ ...f, hsn: e.target.value }))}
                className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs font-mono"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[#172033] mb-1">Unit</label>
              <input
                type="text"
                required
                value={form.unit}
                onChange={(e) => setForm((f) => ({ ...f, unit: e.target.value }))}
                className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[#172033] mb-1">Purchase Price (₹)</label>
              <input
                type="number"
                step="0.01"
                required
                value={form.purchasePrice}
                onChange={(e) => setForm((f) => ({ ...f, purchasePrice: e.target.value }))}
                className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs tabular-nums"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[#172033] mb-1">Selling Price (₹)</label>
              <input
                type="number"
                step="0.01"
                required
                value={form.sellingPrice}
                onChange={(e) => setForm((f) => ({ ...f, sellingPrice: e.target.value }))}
                className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs tabular-nums"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              {!editingId && (
                <div>
                  <label className="block text-[11px] font-semibold text-[#172033] mb-1">Opening Qty</label>
                  <input
                    type="number"
                    required
                    value={form.stockQuantity}
                    onChange={(e) => setForm((f) => ({ ...f, stockQuantity: e.target.value }))}
                    className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs tabular-nums"
                  />
                </div>
              )}
              <div className={editingId ? 'col-span-2' : ''}>
                <label className="block text-[11px] font-semibold text-[#172033] mb-1">Reorder Level</label>
                <input
                  type="number"
                  required
                  value={form.reorderLevel}
                  onChange={(e) => setForm((f) => ({ ...f, reorderLevel: e.target.value }))}
                  className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs tabular-nums"
                />
              </div>
            </div>
          </div>
          <div className="flex justify-end">
            <button
              type="submit"
              disabled={saving}
              className="px-5 py-2.5 rounded-xl bg-[#2563EB] text-white text-xs font-semibold cursor-pointer"
            >
              {saving ? 'Saving...' : editingId ? 'Update Product' : 'Save Product'}
            </button>
          </div>
        </form>
      )}

      {movementTarget && (
        <form onSubmit={handleStockMovement} className="bg-[#EFF6FF] border border-[#BFDBFE] rounded-2xl p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-[#172554]">
              Record Stock Movement — {movementTarget.name} (Current: {movementTarget.stockQuantity} {movementTarget.unit})
            </h3>
            <button
              type="button"
              onClick={() => setMovementTarget(null)}
              className="text-xs text-[#64748B] cursor-pointer"
            >
              Cancel
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
            <select
              value={moveForm.movementType}
              onChange={(e) => setMoveForm((m) => ({ ...m, movementType: e.target.value as 'in' | 'out' | 'adjustment' }))}
              className="px-3 py-2 rounded-xl border border-[#E2E8F0] bg-white text-xs"
            >
              <option value="in">Stock In (+)</option>
              <option value="out">Stock Out (-)</option>
              <option value="adjustment">Set Exact Count</option>
            </select>
            <input
              type="number"
              required
              value={moveForm.quantity}
              onChange={(e) => setMoveForm((m) => ({ ...m, quantity: e.target.value }))}
              placeholder="Quantity"
              className="px-3 py-2 rounded-xl border border-[#E2E8F0] bg-white text-xs tabular-nums"
            />
            <input
              type="date"
              required
              value={moveForm.date}
              onChange={(e) => setMoveForm((m) => ({ ...m, date: e.target.value }))}
              className="px-3 py-2 rounded-xl border border-[#E2E8F0] bg-white text-xs"
            />
            <input
              type="text"
              placeholder="Reference (PO / Invoice #)"
              value={moveForm.reference}
              onChange={(e) => setMoveForm((m) => ({ ...m, reference: e.target.value }))}
              className="px-3 py-2 rounded-xl border border-[#E2E8F0] bg-white text-xs"
            />
          </div>
          <div className="flex justify-end">
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 rounded-xl bg-[#2563EB] text-white text-xs font-semibold cursor-pointer"
            >
              Apply Stock Movement
            </button>
          </div>
        </form>
      )}

      {/* Products Table */}
      <div className="bg-white border border-[#E2E8F0] rounded-2xl overflow-hidden">
        {filtered.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <Package className="w-8 h-8 text-[#93C5FD] mx-auto" />
            <div className="text-sm font-bold text-[#172033]">No inventory items added yet</div>
            <p className="text-xs text-[#64748B]">
              Add products or services with HSN codes, pricing, and reorder thresholds.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-[#F7F9FC] text-[#64748B] border-b border-[#E2E8F0]">
                <tr>
                  <th className="px-4 py-3 font-semibold">Item &amp; SKU</th>
                  <th className="px-4 py-3 font-semibold">HSN</th>
                  <th className="px-4 py-3 font-semibold text-right">Purchase Price</th>
                  <th className="px-4 py-3 font-semibold text-right">Selling Price</th>
                  <th className="px-4 py-3 font-semibold text-right">Stock Qty</th>
                  <th className="px-4 py-3 font-semibold text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {filtered.map((p) => {
                  const isLow = p.stockQuantity <= p.reorderLevel;
                  return (
                    <tr key={p.id} className="hover:bg-[#F7F9FC]">
                      <td className="px-4 py-3">
                        <div className="font-semibold text-[#172033]">{p.name}</div>
                        <div className="text-[11px] font-mono text-[#64748B]">{p.code}</div>
                      </td>
                      <td className="px-4 py-3 font-mono text-[#64748B]">{p.hsn || '—'}</td>
                      <td className="px-4 py-3 text-right tabular-nums">{formatINR(p.purchasePrice)}</td>
                      <td className="px-4 py-3 text-right tabular-nums">{formatINR(p.sellingPrice)}</td>
                      <td className="px-4 py-3 text-right tabular-nums">
                        <span className={`font-bold ${isLow ? 'text-red-600' : 'text-[#172033]'}`}>
                          {p.stockQuantity} {p.unit}
                        </span>
                        {isLow && (
                          <div className="inline-flex items-center gap-1 ml-2 text-[11px] text-red-600">
                            <AlertTriangle className="w-3 h-3" />
                            <span>Low</span>
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right">
                        {orgRole !== 'viewer' && (
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              title="Stock movement"
                              onClick={() => setMovementTarget(p)}
                              className="p-1.5 rounded-lg hover:bg-[#EFF6FF] text-[#2563EB] cursor-pointer"
                            >
                              <ArrowDownUp className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              title="Edit"
                              onClick={() => {
                                setEditingId(p.id);
                                setForm({
                                  name: p.name,
                                  code: p.code,
                                  hsn: p.hsn ?? '',
                                  unit: p.unit,
                                  purchasePrice: String(p.purchasePrice),
                                  sellingPrice: String(p.sellingPrice),
                                  stockQuantity: String(p.stockQuantity),
                                  reorderLevel: String(p.reorderLevel),
                                });
                                setShowProductForm(true);
                              }}
                              className="p-1.5 rounded-lg hover:bg-[#EFF6FF] text-[#475569] cursor-pointer"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              title="Delete"
                              onClick={() => deleteProduct(p.id)}
                              className="p-1.5 rounded-lg hover:bg-red-50 text-red-600 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Recent Stock Movements */}
      {stockMovements.length > 0 && (
        <div className="bg-white border border-[#E2E8F0] rounded-2xl p-5 space-y-3">
          <h3 className="text-sm font-bold text-[#172033]">Recent Stock Movements</h3>
          <div className="space-y-2 max-h-48 overflow-y-auto">
            {stockMovements.slice(0, 15).map((m) => (
              <div
                key={m.id}
                className="p-2.5 rounded-xl bg-[#F7F9FC] border border-[#E2E8F0] flex items-center justify-between text-xs"
              >
                <div>
                  <span className="font-semibold text-[#172033]">{m.productName}</span>
                  <span className="text-[#64748B] ml-2">
                    ({m.movementType.toUpperCase()} {m.quantity}) {m.reference ? `• ${m.reference}` : ''}
                  </span>
                </div>
                <span className="text-[#64748B] tabular-nums">{formatDisplayDate(m.date)}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
