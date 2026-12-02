import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  CreditCard,
  Download,
  Edit3,
  FileCheck2,
  FileDown,
  Plus,
  Search,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { useFinance } from '../context/FinanceContext';
import { downloadLocalDocument } from '../services/documentService';
import { InvoiceDocKind, InvoiceRecord, PaymentRecord } from '../types/finance';
import { calculateGstBreakdown, downloadCsvFile, formatDisplayDate, formatINR } from '../utils/formatters';
import { isValidGstinFormat } from '../utils/validation';
import { DocumentExtractorPanel } from './DocumentExtractorPanel';

export const SalesInvoicing: React.FC = () => {
  const {
    activeOrg,
    orgRole,
    parties,
    invoices,
    payments,
    saveInvoice,
    deleteInvoice,
    recordPayment,
    updateInvoiceReconciled,
  } = useFinance();

  const [tab, setTab] = useState<'all' | 'sales_invoice' | 'credit_note' | 'payments'>('all');
  const [search, setSearch] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [showExtractor, setShowExtractor] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [paymentTarget, setPaymentTarget] = useState<InvoiceRecord | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [form, setForm] = useState({
    docKind: 'sales_invoice' as 'sales_invoice' | 'credit_note',
    invoiceNumber: '',
    invoiceDate: new Date().toISOString().slice(0, 10),
    dueDate: '',
    partyId: '',
    partyName: '',
    buyerGstin: '',
    placeOfSupply: '',
    hsnSacCode: '',
    taxableAmount: '0',
    gstRate: '18',
    supplyType: 'intra' as 'intra' | 'inter',
    cgstAmount: '0',
    sgstAmount: '0',
    igstAmount: '0',
    totalAmount: '0',
    notes: '',
  });

  const [payForm, setPayForm] = useState({
    paymentDate: new Date().toISOString().slice(0, 10),
    amount: '',
    method: 'Bank Transfer' as PaymentRecord['method'],
    referenceNumber: '',
    notes: '',
  });

  const customers = useMemo(
    () => parties.filter((p) => p.status === 'active' && (p.partyType === 'customer' || p.partyType === 'both')),
    [parties]
  );

  const salesDocs = useMemo(
    () => invoices.filter((i) => i.docKind === 'sales_invoice' || i.docKind === 'credit_note'),
    [invoices]
  );

  const receivedPayments = useMemo(
    () => payments.filter((p) => p.direction === 'received'),
    [payments]
  );

  const filteredDocs = useMemo(() => {
    const q = search.trim().toLowerCase();
    return salesDocs.filter((inv) => {
      if (tab === 'sales_invoice' && inv.docKind !== 'sales_invoice') return false;
      if (tab === 'credit_note' && inv.docKind !== 'credit_note') return false;
      if (q) {
        return (
          inv.invoiceNumber.toLowerCase().includes(q) ||
          inv.partyName.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [salesDocs, tab, search]);

  const totals = useMemo(() => {
    const billed = salesDocs
      .filter((i) => i.docKind === 'sales_invoice')
      .reduce((s, i) => s + i.totalAmount, 0);
    const credits = salesDocs
      .filter((i) => i.docKind === 'credit_note')
      .reduce((s, i) => s + i.totalAmount, 0);
    const outstanding = salesDocs
      .filter((i) => i.docKind === 'sales_invoice')
      .reduce((s, i) => s + Math.max(0, i.totalAmount - i.amountPaid), 0);
    return { billed, credits, outstanding };
  }, [salesDocs]);

  const applyGstSplit = (taxableStr: string, rateStr: string, supplyType: 'intra' | 'inter') => {
    const taxable = Number(taxableStr) || 0;
    const rateNum = (Number(rateStr) || 0) as 0 | 5 | 12 | 18 | 28;
    const calc = calculateGstBreakdown({
      amount: taxable,
      rate: rateNum,
      isInclusive: false,
      supplyType,
    });
    setForm((f) => ({
      ...f,
      taxableAmount: taxableStr,
      gstRate: rateStr,
      supplyType,
      cgstAmount: String(calc.cgstAmount),
      sgstAmount: String(calc.sgstAmount),
      igstAmount: String(calc.igstAmount),
      totalAmount: String(calc.finalInvoiceValue),
    }));
  };

  const resetForm = () => {
    setEditingId(null);
    setForm({
      docKind: 'sales_invoice',
      invoiceNumber: '',
      invoiceDate: new Date().toISOString().slice(0, 10),
      dueDate: '',
      partyId: '',
      partyName: '',
      buyerGstin: '',
      placeOfSupply: '',
      hsnSacCode: '',
      taxableAmount: '0',
      gstRate: '18',
      supplyType: 'intra',
      cgstAmount: '0',
      sgstAmount: '0',
      igstAmount: '0',
      totalAmount: '0',
      notes: '',
    });
    setError(null);
  };

  const openEdit = (inv: InvoiceRecord) => {
    setEditingId(inv.id);
    setForm({
      docKind: inv.docKind === 'credit_note' ? 'credit_note' : 'sales_invoice',
      invoiceNumber: inv.invoiceNumber,
      invoiceDate: inv.invoiceDate,
      dueDate: inv.dueDate ?? '',
      partyId: inv.partyId ?? '',
      partyName: inv.partyName,
      buyerGstin: inv.buyerGstin ?? '',
      placeOfSupply: inv.placeOfSupply ?? '',
      hsnSacCode: inv.hsnSacCode ?? '',
      taxableAmount: String(inv.taxableAmount),
      gstRate: String(inv.gstRate ?? 18),
      supplyType: inv.igstAmount > 0 ? 'inter' : 'intra',
      cgstAmount: String(inv.cgstAmount),
      sgstAmount: String(inv.sgstAmount),
      igstAmount: String(inv.igstAmount),
      totalAmount: String(inv.totalAmount),
      notes: inv.notes ?? '',
    });
    setShowForm(true);
    setError(null);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!form.invoiceNumber.trim() || !form.partyName.trim()) {
      setError('Invoice number and customer name are required.');
      return;
    }
    if (!isValidGstinFormat(form.buyerGstin)) {
      setError('Customer GSTIN must follow the 15-character Indian GSTIN format.');
      return;
    }

    setSaving(true);
    try {
      await saveInvoice(
        {
          docKind: form.docKind as InvoiceDocKind,
          invoiceNumber: form.invoiceNumber.trim(),
          invoiceDate: form.invoiceDate,
          dueDate: form.dueDate || undefined,
          partyId: form.partyId || undefined,
          partyName: form.partyName.trim(),
          supplierGstin: activeOrg?.gstin,
          buyerGstin: form.buyerGstin.trim() || undefined,
          placeOfSupply: form.placeOfSupply.trim() || undefined,
          hsnSacCode: form.hsnSacCode.trim() || undefined,
          taxableAmount: Number(form.taxableAmount) || 0,
          gstRate: Number(form.gstRate) || 0,
          cgstAmount: Number(form.cgstAmount) || 0,
          sgstAmount: Number(form.sgstAmount) || 0,
          igstAmount: Number(form.igstAmount) || 0,
          totalAmount: Number(form.totalAmount) || 0,
          source: 'manual',
          notes: form.notes.trim() || undefined,
          status: 'posted',
        },
        editingId ?? undefined
      );
      resetForm();
      setShowForm(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save sales record.');
    } finally {
      setSaving(false);
    }
  };

  const handleRecordPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!paymentTarget) return;
    const amt = Number(payForm.amount);
    if (!Number.isFinite(amt) || amt <= 0) return;

    setSaving(true);
    try {
      await recordPayment({
        direction: 'received',
        invoiceId: paymentTarget.id,
        invoiceNumber: paymentTarget.invoiceNumber,
        partyId: paymentTarget.partyId,
        partyName: paymentTarget.partyName,
        paymentDate: payForm.paymentDate,
        amount: amt,
        method: payForm.method,
        referenceNumber: payForm.referenceNumber.trim() || undefined,
        notes: payForm.notes.trim() || undefined,
      });
      setPaymentTarget(null);
      setPayForm({
        paymentDate: new Date().toISOString().slice(0, 10),
        amount: '',
        method: 'Bank Transfer',
        referenceNumber: '',
        notes: '',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleExportCsv = () => {
    downloadCsvFile(
      'ledgeriq-sales-register.csv',
      ['Doc Type', 'Invoice Number', 'Date', 'Due Date', 'Customer', 'GSTIN', 'Taxable', 'CGST', 'SGST', 'IGST', 'Total', 'Paid', 'Status'],
      salesDocs.map((i) => [
        i.docKind,
        i.invoiceNumber,
        i.invoiceDate,
        i.dueDate ?? '',
        i.partyName,
        i.buyerGstin ?? '',
        i.taxableAmount,
        i.cgstAmount,
        i.sgstAmount,
        i.igstAmount,
        i.totalAmount,
        i.amountPaid,
        i.paymentStatus,
      ])
    );
  };

  return (
    <div className="space-y-5">
      {/* KPI strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white border border-[#E2E8F0] rounded-2xl p-4">
          <div className="text-xs font-semibold text-[#64748B]">Gross Sales Billed</div>
          <div className="text-xl font-bold text-[#172033] mt-1 tabular-nums">{formatINR(totals.billed)}</div>
        </div>
        <div className="bg-white border border-[#E2E8F0] rounded-2xl p-4">
          <div className="text-xs font-semibold text-[#64748B]">Credit Notes Issued</div>
          <div className="text-xl font-bold text-[#172033] mt-1 tabular-nums">{formatINR(totals.credits)}</div>
        </div>
        <div className="bg-white border border-[#E2E8F0] rounded-2xl p-4">
          <div className="text-xs font-semibold text-[#64748B]">Outstanding Receivables</div>
          <div className="text-xl font-bold text-[#2563EB] mt-1 tabular-nums">{formatINR(totals.outstanding)}</div>
        </div>
      </div>

      {/* Controls */}
      <div className="bg-white border border-[#E2E8F0] rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {[
            { id: 'all', label: `All (${salesDocs.length})` },
            { id: 'sales_invoice', label: 'Sales Invoices' },
            { id: 'credit_note', label: 'Credit Notes' },
            { id: 'payments', label: `Payments Received (${receivedPayments.length})` },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id as typeof tab)}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold cursor-pointer ${
                tab === t.id ? 'bg-[#EFF6FF] text-[#2563EB]' : 'text-[#64748B] hover:bg-[#F7F9FC]'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search invoice # or customer..."
              className="pl-8 pr-3 py-2 rounded-xl border border-[#E2E8F0] text-xs w-52 focus:outline-none focus:border-[#2563EB]"
            />
          </div>
          {salesDocs.length > 0 && (
            <button
              type="button"
              onClick={handleExportCsv}
              className="px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs font-semibold text-[#172033] hover:bg-[#F7F9FC] flex items-center gap-1.5 cursor-pointer"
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
                <span>{showExtractor ? 'Hide Upload' : 'Upload & Extract'}</span>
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
                <span>New Sales Invoice</span>
              </button>
            </>
          )}
        </div>
      </div>

      {showExtractor && (
        <DocumentExtractorPanel
          defaultDocType="gst_invoice"
          defaultInvoiceKind="sales_invoice"
          allowedDocTypes={['gst_invoice', 'invoice']}
          title="Upload Sales Invoice / Credit Note (IndexedDB)"
          onSaved={() => setShowExtractor(false)}
        />
      )}

      {showForm && (
        <form onSubmit={handleSave} className="bg-white border border-[#E2E8F0] rounded-2xl p-5 space-y-4">
          <div className="flex items-center justify-between border-b border-[#E2E8F0] pb-3">
            <h3 className="text-sm font-bold text-[#172033]">
              {editingId ? 'Edit Sales Document' : 'Create Sales Invoice / Credit Note'}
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

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
            <div>
              <label className="block text-[11px] font-semibold text-[#172033] mb-1">Document Type</label>
              <select
                value={form.docKind}
                onChange={(e) => setForm((f) => ({ ...f, docKind: e.target.value as 'sales_invoice' | 'credit_note' }))}
                className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs bg-white"
              >
                <option value="sales_invoice">Sales Invoice</option>
                <option value="credit_note">Credit Note</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[#172033] mb-1">Invoice Number *</label>
              <input
                type="text"
                required
                value={form.invoiceNumber}
                onChange={(e) => setForm((f) => ({ ...f, invoiceNumber: e.target.value }))}
                placeholder="INV-2026-001"
                className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs font-mono"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[#172033] mb-1">Invoice Date *</label>
              <input
                type="date"
                required
                value={form.invoiceDate}
                onChange={(e) => setForm((f) => ({ ...f, invoiceDate: e.target.value }))}
                className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[#172033] mb-1">Due Date</label>
              <input
                type="date"
                value={form.dueDate}
                onChange={(e) => setForm((f) => ({ ...f, dueDate: e.target.value }))}
                className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs"
              />
            </div>

            {customers.length > 0 && (
              <div>
                <label className="block text-[11px] font-semibold text-[#172033] mb-1">Select Saved Customer</label>
                <select
                  value={form.partyId}
                  onChange={(e) => {
                    const p = customers.find((c) => c.id === e.target.value);
                    setForm((f) => ({
                      ...f,
                      partyId: e.target.value,
                      partyName: p ? p.companyName : f.partyName,
                      buyerGstin: p?.gstin ?? f.buyerGstin,
                      placeOfSupply: p?.stateName ?? f.placeOfSupply,
                    }));
                  }}
                  className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs bg-white"
                >
                  <option value="">-- Enter manually --</option>
                  {customers.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.companyName}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className={customers.length > 0 ? '' : 'lg:col-span-2'}>
              <label className="block text-[11px] font-semibold text-[#172033] mb-1">Customer Name *</label>
              <input
                type="text"
                required
                value={form.partyName}
                onChange={(e) => setForm((f) => ({ ...f, partyName: e.target.value }))}
                className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[#172033] mb-1">Customer GSTIN</label>
              <input
                type="text"
                maxLength={15}
                value={form.buyerGstin}
                onChange={(e) => setForm((f) => ({ ...f, buyerGstin: e.target.value.toUpperCase() }))}
                className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs font-mono uppercase"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[#172033] mb-1">HSN / SAC Code</label>
              <input
                type="text"
                value={form.hsnSacCode}
                onChange={(e) => setForm((f) => ({ ...f, hsnSacCode: e.target.value }))}
                className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs font-mono"
              />
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-[#172033] mb-1">Taxable Amount (₹) *</label>
              <input
                type="number"
                step="0.01"
                required
                value={form.taxableAmount}
                onChange={(e) => applyGstSplit(e.target.value, form.gstRate, form.supplyType)}
                className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs tabular-nums"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[#172033] mb-1">GST Slab (%)</label>
              <select
                value={form.gstRate}
                onChange={(e) => applyGstSplit(form.taxableAmount, e.target.value, form.supplyType)}
                className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs bg-white"
              >
                <option value="0">0%</option>
                <option value="5">5%</option>
                <option value="12">12%</option>
                <option value="18">18%</option>
                <option value="28">28%</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[#172033] mb-1">Supply Type</label>
              <select
                value={form.supplyType}
                onChange={(e) => applyGstSplit(form.taxableAmount, form.gstRate, e.target.value as 'intra' | 'inter')}
                className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs bg-white"
              >
                <option value="intra">Intra-State (CGST + SGST)</option>
                <option value="inter">Inter-State (IGST)</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[#172033] mb-1">Total Invoice (₹) *</label>
              <input
                type="number"
                step="0.01"
                required
                value={form.totalAmount}
                onChange={(e) => setForm((f) => ({ ...f, totalAmount: e.target.value }))}
                className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs font-bold tabular-nums"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
            <div className="text-xs text-[#64748B] tabular-nums">
              CGST: {formatINR(Number(form.cgstAmount) || 0)} • SGST: {formatINR(Number(form.sgstAmount) || 0)} • IGST:{' '}
              {formatINR(Number(form.igstAmount) || 0)}
            </div>
            <button
              type="submit"
              disabled={saving}
              className="px-5 py-2.5 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
            >
              {saving ? 'Saving...' : editingId ? 'Update Document' : 'Save Sales Document'}
            </button>
          </div>
        </form>
      )}

      {/* Payment Modal */}
      {paymentTarget && (
        <form onSubmit={handleRecordPayment} className="bg-[#EFF6FF] border border-[#BFDBFE] rounded-2xl p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-[#172554]">
              Record Customer Payment — {paymentTarget.invoiceNumber} ({paymentTarget.partyName})
            </h3>
            <button
              type="button"
              onClick={() => setPaymentTarget(null)}
              className="text-xs text-[#64748B] cursor-pointer"
            >
              Cancel
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
            <input
              type="date"
              required
              value={payForm.paymentDate}
              onChange={(e) => setPayForm((p) => ({ ...p, paymentDate: e.target.value }))}
              className="px-3 py-2 rounded-xl border border-[#E2E8F0] bg-white text-xs"
            />
            <input
              type="number"
              step="0.01"
              required
              placeholder="Amount (₹)"
              value={payForm.amount}
              onChange={(e) => setPayForm((p) => ({ ...p, amount: e.target.value }))}
              className="px-3 py-2 rounded-xl border border-[#E2E8F0] bg-white text-xs tabular-nums"
            />
            <select
              value={payForm.method}
              onChange={(e) => setPayForm((p) => ({ ...p, method: e.target.value as PaymentRecord['method'] }))}
              className="px-3 py-2 rounded-xl border border-[#E2E8F0] bg-white text-xs"
            >
              <option value="Bank Transfer">Bank Transfer</option>
              <option value="UPI">UPI</option>
              <option value="Card">Card</option>
              <option value="Cheque">Cheque</option>
              <option value="Cash">Cash</option>
            </select>
            <input
              type="text"
              placeholder="UTR / Reference #"
              value={payForm.referenceNumber}
              onChange={(e) => setPayForm((p) => ({ ...p, referenceNumber: e.target.value }))}
              className="px-3 py-2 rounded-xl border border-[#E2E8F0] bg-white text-xs"
            />
          </div>
          <div className="flex justify-end">
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 rounded-xl bg-[#2563EB] text-white text-xs font-semibold cursor-pointer"
            >
              Confirm Payment Received
            </button>
          </div>
        </form>
      )}

      {/* Table */}
      {tab === 'payments' ? (
        <div className="bg-white border border-[#E2E8F0] rounded-2xl overflow-hidden">
          {receivedPayments.length === 0 ? (
            <div className="p-10 text-center text-xs text-[#64748B]">
              No customer payments recorded yet.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-[#F7F9FC] text-[#64748B] border-b border-[#E2E8F0]">
                  <tr>
                    <th className="px-4 py-3">Date</th>
                    <th className="px-4 py-3">Customer</th>
                    <th className="px-4 py-3">Invoice</th>
                    <th className="px-4 py-3">Method &amp; Ref</th>
                    <th className="px-4 py-3 text-right">Amount</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0]">
                  {receivedPayments.map((p) => (
                    <tr key={p.id}>
                      <td className="px-4 py-3 tabular-nums">{formatDisplayDate(p.paymentDate)}</td>
                      <td className="px-4 py-3 font-semibold">{p.partyName}</td>
                      <td className="px-4 py-3 font-mono">{p.invoiceNumber || '—'}</td>
                      <td className="px-4 py-3 text-[#64748B]">
                        {p.method} {p.referenceNumber ? `• ${p.referenceNumber}` : ''}
                      </td>
                      <td className="px-4 py-3 text-right font-bold tabular-nums">{formatINR(p.amount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : (
        <div className="bg-white border border-[#E2E8F0] rounded-2xl overflow-hidden">
          {filteredDocs.length === 0 ? (
            <div className="p-10 text-center space-y-2">
              <FileCheck2 className="w-8 h-8 text-[#93C5FD] mx-auto" />
              <div className="text-sm font-bold text-[#172033]">No sales invoices uploaded yet</div>
              <p className="text-xs text-[#64748B]">
                Create a sales invoice manually or upload an invoice PDF/Excel/image for local extraction.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-[#F7F9FC] text-[#64748B] border-b border-[#E2E8F0]">
                  <tr>
                    <th className="px-4 py-3 font-semibold">Invoice #</th>
                    <th className="px-4 py-3 font-semibold">Date</th>
                    <th className="px-4 py-3 font-semibold">Customer</th>
                    <th className="px-4 py-3 font-semibold text-right">Taxable</th>
                    <th className="px-4 py-3 font-semibold text-right">GST</th>
                    <th className="px-4 py-3 font-semibold text-right">Total</th>
                    <th className="px-4 py-3 font-semibold">Payment</th>
                    <th className="px-4 py-3 font-semibold text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0]">
                  {filteredDocs.map((inv) => {
                    const gst = inv.cgstAmount + inv.sgstAmount + inv.igstAmount;
                    return (
                      <tr key={inv.id} className="hover:bg-[#F7F9FC]">
                        <td className="px-4 py-3">
                          <div className="font-mono font-semibold text-[#172033]">{inv.invoiceNumber}</div>
                          <div className="text-[11px] text-[#64748B] capitalize">
                            {inv.docKind.replace('_', ' ')}
                          </div>
                        </td>
                        <td className="px-4 py-3 tabular-nums text-[#475569]">
                          {formatDisplayDate(inv.invoiceDate)}
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-medium text-[#172033]">{inv.partyName}</div>
                          <div className="text-[11px] font-mono text-[#64748B]">{inv.buyerGstin || ''}</div>
                        </td>
                        <td className="px-4 py-3 text-right tabular-nums">{formatINR(inv.taxableAmount)}</td>
                        <td className="px-4 py-3 text-right tabular-nums">{formatINR(gst)}</td>
                        <td className="px-4 py-3 text-right font-bold tabular-nums">{formatINR(inv.totalAmount)}</td>
                        <td className="px-4 py-3">
                          <span
                            className={`text-xs font-semibold capitalize ${
                              inv.paymentStatus === 'paid'
                                ? 'text-[#2563EB]'
                                : inv.paymentStatus === 'overdue'
                                ? 'text-red-600'
                                : 'text-[#64748B]'
                            }`}
                          >
                            {inv.paymentStatus.replace('_', ' ')}
                          </span>
                          {inv.amountPaid > 0 && inv.amountPaid < inv.totalAmount && (
                            <div className="text-[11px] text-[#64748B] tabular-nums">
                              Paid {formatINR(inv.amountPaid)}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right">
                          <div className="inline-flex items-center gap-1">
                            {(inv.documentId || inv.storageKey) && (
                              <button
                                type="button"
                                title="Download attached file"
                                onClick={() =>
                                  downloadLocalDocument(
                                    (inv.documentId || inv.storageKey)!,
                                    `${inv.invoiceNumber}-invoice`
                                  )
                                }
                                className="p-1.5 rounded-lg hover:bg-[#EFF6FF] text-[#2563EB] cursor-pointer"
                              >
                                <FileDown className="w-3.5 h-3.5" />
                              </button>
                            )}
                            {orgRole !== 'viewer' && inv.paymentStatus !== 'paid' && inv.docKind === 'sales_invoice' && (
                              <button
                                type="button"
                                title="Record payment"
                                onClick={() => {
                                  setPaymentTarget(inv);
                                  setPayForm((p) => ({
                                    ...p,
                                    amount: String(Math.max(0, Number((inv.totalAmount - inv.amountPaid).toFixed(2)))),
                                  }));
                                }}
                                className="p-1.5 rounded-lg hover:bg-[#EFF6FF] text-[#2563EB] cursor-pointer"
                              >
                                <CreditCard className="w-3.5 h-3.5" />
                              </button>
                            )}
                            {orgRole !== 'viewer' && (
                              <>
                                <button
                                  type="button"
                                  title={inv.reconciled ? 'Mark unreconciled' : 'Mark reconciled'}
                                  onClick={() => updateInvoiceReconciled(inv.id, !inv.reconciled)}
                                  className={`p-1.5 rounded-lg hover:bg-[#EFF6FF] cursor-pointer ${
                                    inv.reconciled ? 'text-[#2563EB]' : 'text-[#94A3B8]'
                                  }`}
                                >
                                  <CheckCircle2 className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  title="Edit"
                                  onClick={() => openEdit(inv)}
                                  className="p-1.5 rounded-lg hover:bg-[#EFF6FF] text-[#475569] cursor-pointer"
                                >
                                  <Edit3 className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  title="Delete"
                                  onClick={() => deleteInvoice(inv.id)}
                                  className="p-1.5 rounded-lg hover:bg-red-50 text-red-600 cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
