import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  Download,
  Edit3,
  FileDown,
  Plus,
  Receipt,
  Repeat,
  Search,
  Sparkles,
  Trash2,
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
import { useFinance } from '../context/FinanceContext';
import { downloadLocalDocument } from '../services/documentService';
import { ExpenseRecord } from '../types/finance';
import { downloadCsvFile, formatCompactINR, formatDisplayDate, formatINR } from '../utils/formatters';
import { DocumentExtractorPanel } from './DocumentExtractorPanel';

const EXPENSE_CATEGORIES = [
  'Cloud & Infrastructure',
  'Software & SaaS',
  'Professional Services',
  'Travel & Logistics',
  'Office & Operations',
  'Marketing & Events',
  'Utilities & Telecom',
  'Salaries & Contractors',
  'Other',
];

export const ExpenseAnalytics: React.FC = () => {
  const { expenses, metrics, orgRole, saveExpense, deleteExpense } = useFinance();

  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [recurringOnly, setRecurringOnly] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [showExtractor, setShowExtractor] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [form, setForm] = useState({
    date: new Date().toISOString().slice(0, 10),
    vendor: '',
    category: 'Office & Operations',
    description: '',
    amount: '',
    gstIncluded: '0',
    paymentMethod: 'Corporate Card' as ExpenseRecord['paymentMethod'],
    isRecurring: false,
    recurringFrequency: 'none' as ExpenseRecord['recurringFrequency'],
  });

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return expenses.filter((e) => {
      if (categoryFilter !== 'all' && e.category !== categoryFilter) return false;
      if (recurringOnly && !e.isRecurring) return false;
      if (q) {
        return (
          e.vendor.toLowerCase().includes(q) ||
          e.category.toLowerCase().includes(q) ||
          (e.description && e.description.toLowerCase().includes(q))
        );
      }
      return true;
    });
  }, [expenses, categoryFilter, recurringOnly, search]);

  const totalGstOnExpenses = useMemo(
    () => expenses.reduce((s, e) => s + e.gstIncluded, 0),
    [expenses]
  );

  const recurringCount = useMemo(
    () => expenses.filter((e) => e.isRecurring).length,
    [expenses]
  );

  const resetForm = () => {
    setEditingId(null);
    setForm({
      date: new Date().toISOString().slice(0, 10),
      vendor: '',
      category: 'Office & Operations',
      description: '',
      amount: '',
      gstIncluded: '0',
      paymentMethod: 'Corporate Card',
      isRecurring: false,
      recurringFrequency: 'none',
    });
    setError(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const amt = Number(form.amount);
    if (!form.vendor.trim() || !Number.isFinite(amt) || amt <= 0) {
      setError('Vendor name and positive amount are required.');
      return;
    }

    setSaving(true);
    try {
      await saveExpense(
        {
          date: form.date,
          vendor: form.vendor.trim(),
          category: form.category,
          description: form.description.trim() || undefined,
          amount: amt,
          gstIncluded: Number(form.gstIncluded) || 0,
          paymentMethod: form.paymentMethod,
          isRecurring: form.isRecurring,
          recurringFrequency: form.isRecurring
            ? form.recurringFrequency === 'none'
              ? 'monthly'
              : form.recurringFrequency
            : 'none',
        },
        editingId ?? undefined
      );
      resetForm();
      setShowForm(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save expense.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white border border-[#E2E8F0] rounded-2xl p-4">
          <div className="text-xs font-semibold text-[#64748B]">Total Expenses</div>
          <div className="text-xl font-bold text-[#172033] mt-1 tabular-nums">{formatINR(metrics.totalExpenses)}</div>
        </div>
        <div className="bg-white border border-[#E2E8F0] rounded-2xl p-4">
          <div className="text-xs font-semibold text-[#64748B]">GST Input Credit on Expenses</div>
          <div className="text-xl font-bold text-[#2563EB] mt-1 tabular-nums">{formatINR(totalGstOnExpenses)}</div>
        </div>
        <div className="bg-white border border-[#E2E8F0] rounded-2xl p-4">
          <div className="text-xs font-semibold text-[#64748B]">Recurring Commitments</div>
          <div className="text-xl font-bold text-[#172033] mt-1 tabular-nums">{recurringCount}</div>
        </div>
      </div>

      {/* Controls */}
      <div className="bg-white border border-[#E2E8F0] rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search vendor or category..."
              className="pl-8 pr-3 py-2 rounded-xl border border-[#E2E8F0] text-xs w-52 focus:outline-none focus:border-[#2563EB]"
            />
          </div>
          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            className="px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs bg-white"
          >
            <option value="all">All Categories</option>
            {EXPENSE_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => setRecurringOnly((v) => !v)}
            className={`px-3 py-2 rounded-xl border text-xs font-semibold flex items-center gap-1.5 cursor-pointer ${
              recurringOnly
                ? 'border-[#2563EB] bg-[#EFF6FF] text-[#2563EB]'
                : 'border-[#E2E8F0] text-[#64748B]'
            }`}
          >
            <Repeat className="w-3.5 h-3.5" />
            <span>Recurring</span>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {expenses.length > 0 && (
            <button
              type="button"
              onClick={() =>
                downloadCsvFile(
                  'ledgeriq-expenses.csv',
                  ['Date', 'Vendor', 'Category', 'Description', 'Amount', 'GST Included', 'Payment Method', 'Recurring'],
                  filtered.map((e) => [
                    e.date,
                    e.vendor,
                    e.category,
                    e.description ?? '',
                    e.amount,
                    e.gstIncluded,
                    e.paymentMethod,
                    e.isRecurring ? e.recurringFrequency : 'none',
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
            <>
              <button
                type="button"
                onClick={() => setShowExtractor((v) => !v)}
                className="px-3 py-2 rounded-xl border border-[#E2E8F0] bg-[#EFF6FF] text-xs font-semibold text-[#172554] flex items-center gap-1.5 cursor-pointer"
              >
                <Sparkles className="w-3.5 h-3.5 text-[#2563EB]" />
                <span>{showExtractor ? 'Hide Receipt Upload' : 'Upload Receipt'}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  resetForm();
                  setShowForm((v) => !v);
                }}
                className="px-3.5 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Log Expense</span>
              </button>
            </>
          )}
        </div>
      </div>

      {showExtractor && (
        <DocumentExtractorPanel
          defaultDocType="expense_receipt"
          allowedDocTypes={['expense_receipt']}
          title="Upload Expense Receipt to IndexedDB"
          onSaved={() => setShowExtractor(false)}
        />
      )}

      {showForm && (
        <form onSubmit={handleSubmit} className="bg-white border border-[#E2E8F0] rounded-2xl p-5 space-y-3.5">
          <div className="flex items-center justify-between border-b border-[#E2E8F0] pb-3">
            <h3 className="text-sm font-bold text-[#172033]">
              {editingId ? 'Edit Expense' : 'Log New Expense'}
            </h3>
            <button
              type="button"
              onClick={() => {
                setShowForm(false);
                resetForm();
              }}
              className="text-xs text-[#64748B] cursor-pointer"
            >
              Cancel
            </button>
          </div>
          {error && (
            <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700 flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div>
              <label className="block text-[11px] font-semibold text-[#172033] mb-1">Date *</label>
              <input
                type="date"
                required
                value={form.date}
                onChange={(e) => setForm((f) => ({ ...f, date: e.target.value }))}
                className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[#172033] mb-1">Vendor / Merchant *</label>
              <input
                type="text"
                required
                value={form.vendor}
                onChange={(e) => setForm((f) => ({ ...f, vendor: e.target.value }))}
                className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[#172033] mb-1">Category</label>
              <select
                value={form.category}
                onChange={(e) => setForm((f) => ({ ...f, category: e.target.value }))}
                className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs bg-white"
              >
                {EXPENSE_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[#172033] mb-1">Payment Method</label>
              <select
                value={form.paymentMethod}
                onChange={(e) =>
                  setForm((f) => ({ ...f, paymentMethod: e.target.value as ExpenseRecord['paymentMethod'] }))
                }
                className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs bg-white"
              >
                <option value="Corporate Card">Corporate Card</option>
                <option value="NEFT / RTGS">NEFT / RTGS</option>
                <option value="UPI Business">UPI Business</option>
                <option value="Auto-Debit">Auto-Debit</option>
                <option value="Cash">Cash</option>
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-[#172033] mb-1">Total Amount (₹) *</label>
              <input
                type="number"
                step="0.01"
                required
                value={form.amount}
                onChange={(e) => setForm((f) => ({ ...f, amount: e.target.value }))}
                className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs tabular-nums"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[#172033] mb-1">GST Included (₹)</label>
              <input
                type="number"
                step="0.01"
                value={form.gstIncluded}
                onChange={(e) => setForm((f) => ({ ...f, gstIncluded: e.target.value }))}
                className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs tabular-nums"
              />
            </div>
            <div className="lg:col-span-2">
              <label className="block text-[11px] font-semibold text-[#172033] mb-1">Description</label>
              <input
                type="text"
                value={form.description}
                onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
                className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
            <div className="flex items-center gap-3">
              <label className="flex items-center gap-2 text-xs text-[#172033] cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.isRecurring}
                  onChange={(e) => setForm((f) => ({ ...f, isRecurring: e.target.checked }))}
                  className="rounded border-[#CBD5E1] text-[#2563EB]"
                />
                <span>Recurring expense</span>
              </label>
              {form.isRecurring && (
                <select
                  value={form.recurringFrequency === 'none' ? 'monthly' : form.recurringFrequency}
                  onChange={(e) =>
                    setForm((f) => ({
                      ...f,
                      recurringFrequency: e.target.value as ExpenseRecord['recurringFrequency'],
                    }))
                  }
                  className="px-2.5 py-1 rounded-lg border border-[#E2E8F0] text-xs bg-white"
                >
                  <option value="monthly">Monthly</option>
                  <option value="quarterly">Quarterly</option>
                  <option value="annual">Annual</option>
                </select>
              )}
            </div>
            <button
              type="submit"
              disabled={saving}
              className="px-5 py-2.5 rounded-xl bg-[#2563EB] text-white text-xs font-semibold cursor-pointer"
            >
              {saving ? 'Saving...' : editingId ? 'Update Expense' : 'Save Expense'}
            </button>
          </div>
        </form>
      )}

      {/* Category Chart */}
      {metrics.expenseByCategory.length > 0 && (
        <div className="bg-white border border-[#E2E8F0] rounded-2xl p-5">
          <h3 className="text-sm font-bold text-[#172033] mb-3">Category Breakdown</h3>
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={metrics.expenseByCategory}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                <XAxis dataKey="category" tick={{ fill: '#64748B', fontSize: 11 }} />
                <YAxis
                  tick={{ fill: '#64748B', fontSize: 11 }}
                  tickFormatter={(v) => formatCompactINR(Number(v))}
                />
                <Tooltip formatter={(val) => formatINR(Number(val ?? 0))} />
                <Bar dataKey="amount" name="Spend" fill="#2563EB" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}

      {/* Table */}
      <div className="bg-white border border-[#E2E8F0] rounded-2xl overflow-hidden">
        {filtered.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <Receipt className="w-8 h-8 text-[#93C5FD] mx-auto" />
            <div className="text-sm font-bold text-[#172033]">No expenses logged yet</div>
            <p className="text-xs text-[#64748B]">
              Upload an expense receipt or log an operational expense manually.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-[#F7F9FC] text-[#64748B] border-b border-[#E2E8F0]">
                <tr>
                  <th className="px-4 py-3">Date</th>
                  <th className="px-4 py-3">Vendor</th>
                  <th className="px-4 py-3">Category</th>
                  <th className="px-4 py-3">Method</th>
                  <th className="px-4 py-3 text-right">GST</th>
                  <th className="px-4 py-3 text-right">Amount</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {filtered.map((exp) => (
                  <tr key={exp.id} className="hover:bg-[#F7F9FC]">
                    <td className="px-4 py-3 tabular-nums">{formatDisplayDate(exp.date)}</td>
                    <td className="px-4 py-3">
                      <div className="font-semibold text-[#172033]">{exp.vendor}</div>
                      {exp.description && (
                        <div className="text-[11px] text-[#64748B] truncate max-w-xs">{exp.description}</div>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <span>{exp.category}</span>
                      {exp.isRecurring && (
                        <span className="ml-2 text-[11px] font-semibold text-[#2563EB] capitalize">
                          • {exp.recurringFrequency}
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-[#64748B]">{exp.paymentMethod}</td>
                    <td className="px-4 py-3 text-right tabular-nums">{formatINR(exp.gstIncluded)}</td>
                    <td className="px-4 py-3 text-right font-bold tabular-nums">{formatINR(exp.amount)}</td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex items-center gap-1">
                        {(exp.documentId || exp.storageKey) && (
                          <button
                            type="button"
                            title="Download receipt"
                            onClick={() =>
                              downloadLocalDocument(
                                (exp.documentId || exp.storageKey)!,
                                `${exp.vendor}-receipt`
                              )
                            }
                            className="p-1.5 rounded-lg hover:bg-[#EFF6FF] text-[#2563EB] cursor-pointer"
                          >
                            <FileDown className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {orgRole !== 'viewer' && (
                          <>
                            <button
                              type="button"
                              onClick={() => {
                                setEditingId(exp.id);
                                setForm({
                                  date: exp.date,
                                  vendor: exp.vendor,
                                  category: exp.category,
                                  description: exp.description ?? '',
                                  amount: String(exp.amount),
                                  gstIncluded: String(exp.gstIncluded),
                                  paymentMethod: exp.paymentMethod,
                                  isRecurring: exp.isRecurring,
                                  recurringFrequency: exp.recurringFrequency,
                                });
                                setShowForm(true);
                              }}
                              className="p-1.5 rounded-lg hover:bg-[#EFF6FF] text-[#475569] cursor-pointer"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => deleteExpense(exp.id)}
                              className="p-1.5 rounded-lg hover:bg-red-50 text-red-600 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
