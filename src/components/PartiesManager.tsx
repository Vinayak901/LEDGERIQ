import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  Archive,
  Building2,
  Edit3,
  History,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  Users,
} from 'lucide-react';
import { useFinance } from '../context/FinanceContext';
import { PartyRecord, PartyType } from '../types/finance';
import { formatDisplayDate, formatINR } from '../utils/formatters';
import { isValidGstinFormat } from '../utils/validation';
import { DocumentExtractorPanel } from './DocumentExtractorPanel';

export const PartiesManager: React.FC = () => {
  const {
    parties,
    invoices,
    expenses,
    payments,
    orgRole,
    saveParty,
    archiveOrRestoreParty,
    deleteParty,
  } = useFinance();

  const [filterType, setFilterType] = useState<'all' | 'customer' | 'vendor' | 'archived'>('all');
  const [search, setSearch] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [showExtractor, setShowExtractor] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [selectedParty, setSelectedParty] = useState<PartyRecord | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [form, setForm] = useState({
    partyType: 'customer' as PartyType,
    companyName: '',
    gstin: '',
    address: '',
    stateName: '',
    stateCode: '',
    contactName: '',
    email: '',
    phone: '',
    notes: '',
  });

  const resetForm = () => {
    setEditingId(null);
    setForm({
      partyType: 'customer',
      companyName: '',
      gstin: '',
      address: '',
      stateName: '',
      stateCode: '',
      contactName: '',
      email: '',
      phone: '',
      notes: '',
    });
    setError(null);
  };

  const openEdit = (party: PartyRecord) => {
    setEditingId(party.id);
    setForm({
      partyType: party.partyType,
      companyName: party.companyName,
      gstin: party.gstin ?? '',
      address: party.address ?? '',
      stateName: party.stateName ?? '',
      stateCode: party.stateCode ?? '',
      contactName: party.contactName ?? '',
      email: party.email ?? '',
      phone: party.phone ?? '',
      notes: party.notes ?? '',
    });
    setShowForm(true);
    setError(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!form.companyName.trim()) {
      setError('Company name is required.');
      return;
    }
    if (!isValidGstinFormat(form.gstin)) {
      setError('GSTIN must follow the 15-character Indian GSTIN format (e.g., 27AABCU9603R1ZM).');
      return;
    }
    if (form.stateCode.trim() && !/^\d{2}$/.test(form.stateCode.trim())) {
      setError('State code must be 2 digits.');
      return;
    }

    setSaving(true);
    try {
      await saveParty(
        {
          partyType: form.partyType,
          companyName: form.companyName.trim(),
          gstin: form.gstin.trim() || undefined,
          address: form.address.trim() || undefined,
          stateName: form.stateName.trim() || undefined,
          stateCode: form.stateCode.trim() || undefined,
          contactName: form.contactName.trim() || undefined,
          email: form.email.trim() || undefined,
          phone: form.phone.trim() || undefined,
          notes: form.notes.trim() || undefined,
          status: 'active',
        },
        editingId ?? undefined
      );
      resetForm();
      setShowForm(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save party.');
    } finally {
      setSaving(false);
    }
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return parties.filter((p) => {
      if (filterType === 'archived' && p.status !== 'archived') return false;
      if (filterType !== 'archived' && p.status === 'archived') return false;
      if (filterType === 'customer' && p.partyType !== 'customer' && p.partyType !== 'both') return false;
      if (filterType === 'vendor' && p.partyType !== 'vendor' && p.partyType !== 'both') return false;
      if (q) {
        return (
          p.companyName.toLowerCase().includes(q) ||
          (p.gstin && p.gstin.toLowerCase().includes(q)) ||
          (p.contactName && p.contactName.toLowerCase().includes(q))
        );
      }
      return true;
    });
  }, [parties, filterType, search]);

  const partyLedger = useMemo(() => {
    if (!selectedParty) return { invs: [], exps: [], pays: [] };
    const nameLower = selectedParty.companyName.toLowerCase();
    const invs = invoices.filter(
      (i) => i.partyId === selectedParty.id || i.partyName.toLowerCase() === nameLower
    );
    const exps = expenses.filter(
      (e) => e.partyId === selectedParty.id || e.vendor.toLowerCase() === nameLower
    );
    const pays = payments.filter(
      (p) => p.partyId === selectedParty.id || p.partyName.toLowerCase() === nameLower
    );
    return { invs, exps, pays };
  }, [selectedParty, invoices, expenses, payments]);

  return (
    <div className="space-y-5">
      {/* Toolbar */}
      <div className="bg-white border border-[#E2E8F0] rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {[
            { id: 'all', label: `All Active (${parties.filter((p) => p.status === 'active').length})` },
            { id: 'customer', label: 'Customers' },
            { id: 'vendor', label: 'Vendors' },
            { id: 'archived', label: 'Archived' },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilterType(tab.id as typeof filterType)}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold cursor-pointer ${
                filterType === tab.id
                  ? 'bg-[#EFF6FF] text-[#2563EB]'
                  : 'text-[#64748B] hover:bg-[#F7F9FC]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search name or GSTIN..."
              className="pl-8 pr-3 py-2 rounded-xl border border-[#E2E8F0] text-xs w-52 focus:outline-none focus:border-[#2563EB]"
            />
          </div>
          {orgRole !== 'viewer' && (
            <>
              <button
                type="button"
                onClick={() => setShowExtractor((v) => !v)}
                className="px-3.5 py-2 rounded-xl border border-[#E2E8F0] bg-white hover:bg-[#F7F9FC] text-xs font-semibold text-[#172033] cursor-pointer"
              >
                {showExtractor ? 'Hide AI Extractor' : 'Extract Vendor Sheet'}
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
                <span>Add Customer / Vendor</span>
              </button>
            </>
          )}
        </div>
      </div>

      {showExtractor && (
        <DocumentExtractorPanel
          defaultDocType="vendor_details"
          allowedDocTypes={['vendor_details']}
          title="Extract Vendor / Customer Sheet"
          onSaved={() => setShowExtractor(false)}
        />
      )}

      {showForm && (
        <form onSubmit={handleSubmit} className="bg-white border border-[#E2E8F0] rounded-2xl p-5 space-y-4">
          <div className="flex items-center justify-between border-b border-[#E2E8F0] pb-3">
            <h3 className="text-sm font-bold text-[#172033]">
              {editingId ? 'Edit Customer / Vendor' : 'Add New Customer / Vendor'}
            </h3>
            <button
              type="button"
              onClick={() => {
                setShowForm(false);
                resetForm();
              }}
              className="text-xs text-[#64748B] hover:text-[#172033] cursor-pointer"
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
              <label className="block text-[11px] font-semibold text-[#172033] mb-1">Party Type *</label>
              <select
                value={form.partyType}
                onChange={(e) => setForm((f) => ({ ...f, partyType: e.target.value as PartyType }))}
                className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs bg-white"
              >
                <option value="customer">Customer</option>
                <option value="vendor">Vendor</option>
                <option value="both">Both (Customer &amp; Vendor)</option>
              </select>
            </div>
            <div className="lg:col-span-2">
              <label className="block text-[11px] font-semibold text-[#172033] mb-1">Company Name *</label>
              <input
                type="text"
                required
                value={form.companyName}
                onChange={(e) => setForm((f) => ({ ...f, companyName: e.target.value }))}
                placeholder="Registered legal name"
                className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[#172033] mb-1">GSTIN (15-char)</label>
              <input
                type="text"
                maxLength={15}
                value={form.gstin}
                onChange={(e) => {
                  const val = e.target.value.toUpperCase();
                  setForm((f) => ({
                    ...f,
                    gstin: val,
                    stateCode: /^\d{2}/.test(val) && !f.stateCode ? val.slice(0, 2) : f.stateCode,
                  }));
                }}
                placeholder="27AABCU9603R1ZM"
                className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs font-mono uppercase"
              />
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-[#172033] mb-1">Contact Name</label>
              <input
                type="text"
                value={form.contactName}
                onChange={(e) => setForm((f) => ({ ...f, contactName: e.target.value }))}
                className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[#172033] mb-1">Email</label>
              <input
                type="email"
                value={form.email}
                onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))}
                className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[#172033] mb-1">Phone</label>
              <input
                type="text"
                value={form.phone}
                onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))}
                className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[#172033] mb-1">State &amp; Code</label>
              <div className="flex gap-2">
                <input
                  type="text"
                  placeholder="State"
                  value={form.stateName}
                  onChange={(e) => setForm((f) => ({ ...f, stateName: e.target.value }))}
                  className="flex-1 px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs"
                />
                <input
                  type="text"
                  maxLength={2}
                  placeholder="27"
                  value={form.stateCode}
                  onChange={(e) => setForm((f) => ({ ...f, stateCode: e.target.value.replace(/\D/g, '').slice(0, 2) }))}
                  className="w-14 px-2 py-2 rounded-xl border border-[#E2E8F0] text-xs font-mono text-center"
                />
              </div>
            </div>
            <div className="sm:col-span-2 lg:col-span-3">
              <label className="block text-[11px] font-semibold text-[#172033] mb-1">Address</label>
              <input
                type="text"
                value={form.address}
                onChange={(e) => setForm((f) => ({ ...f, address: e.target.value }))}
                className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs"
              />
            </div>
            <div className="flex items-end">
              <button
                type="submit"
                disabled={saving}
                className="w-full py-2.5 px-4 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
              >
                {saving ? 'Saving...' : editingId ? 'Update Party' : 'Save Party'}
              </button>
            </div>
          </div>
        </form>
      )}

      {/* Main List + Transaction History Split */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className={`${selectedParty ? 'lg:col-span-7' : 'lg:col-span-12'} bg-white border border-[#E2E8F0] rounded-2xl overflow-hidden`}>
          {filtered.length === 0 ? (
            <div className="p-10 text-center space-y-2">
              <Users className="w-8 h-8 text-[#93C5FD] mx-auto" />
              <div className="text-sm font-bold text-[#172033]">No customers or vendors recorded yet</div>
              <p className="text-xs text-[#64748B]">
                Add counterparties manually or extract vendor profiles from an uploaded document.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-[#F7F9FC] text-[#64748B] border-b border-[#E2E8F0]">
                  <tr>
                    <th className="px-4 py-3 font-semibold">Company</th>
                    <th className="px-4 py-3 font-semibold">Type</th>
                    <th className="px-4 py-3 font-semibold">GSTIN</th>
                    <th className="px-4 py-3 font-semibold">Contact</th>
                    <th className="px-4 py-3 font-semibold text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0]">
                  {filtered.map((party) => (
                    <tr
                      key={party.id}
                      className={`hover:bg-[#F7F9FC] ${selectedParty?.id === party.id ? 'bg-[#EFF6FF]/50' : ''}`}
                    >
                      <td className="px-4 py-3">
                        <div className="font-semibold text-[#172033]">{party.companyName}</div>
                        <div className="text-[11px] text-[#64748B]">{party.stateName || party.address || '—'}</div>
                      </td>
                      <td className="px-4 py-3 capitalize font-medium text-[#2563EB]">
                        {party.partyType}
                      </td>
                      <td className="px-4 py-3 font-mono text-[#172033]">
                        {party.gstin || <span className="text-[#94A3B8]">Unregistered</span>}
                      </td>
                      <td className="px-4 py-3 text-[#64748B]">
                        <div>{party.contactName || '—'}</div>
                        <div className="text-[11px]">{party.email || party.phone || ''}</div>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setSelectedParty(party)}
                            title="Transaction history"
                            className="p-1.5 rounded-lg hover:bg-[#EFF6FF] text-[#2563EB] cursor-pointer"
                          >
                            <History className="w-3.5 h-3.5" />
                          </button>
                          {orgRole !== 'viewer' && (
                            <>
                              <button
                                type="button"
                                onClick={() => openEdit(party)}
                                title="Edit"
                                className="p-1.5 rounded-lg hover:bg-[#EFF6FF] text-[#475569] cursor-pointer"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  archiveOrRestoreParty(
                                    party.id,
                                    party.status === 'archived' ? 'active' : 'archived'
                                  )
                                }
                                title={party.status === 'archived' ? 'Restore' : 'Archive'}
                                className="p-1.5 rounded-lg hover:bg-[#EFF6FF] text-[#475569] cursor-pointer"
                              >
                                {party.status === 'archived' ? (
                                  <RotateCcw className="w-3.5 h-3.5" />
                                ) : (
                                  <Archive className="w-3.5 h-3.5" />
                                )}
                              </button>
                              <button
                                type="button"
                                onClick={() => deleteParty(party.id)}
                                title="Delete"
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

        {selectedParty && (
          <div className="lg:col-span-5 bg-white border border-[#E2E8F0] rounded-2xl p-5 space-y-4">
            <div className="flex items-start justify-between gap-2 border-b border-[#E2E8F0] pb-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-[#EFF6FF] text-[#2563EB] flex items-center justify-center">
                  <Building2 className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-[#172033]">{selectedParty.companyName}</h3>
                  <p className="text-xs text-[#64748B] font-mono">
                    {selectedParty.gstin || 'No GSTIN'} • {selectedParty.partyType}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedParty(null)}
                className="text-xs text-[#64748B] hover:text-[#172033] cursor-pointer"
              >
                Close
              </button>
            </div>

            <div className="space-y-3">
              <div className="text-xs font-semibold text-[#172033]">
                Linked Invoices &amp; Bills ({partyLedger.invs.length})
              </div>
              {partyLedger.invs.length === 0 ? (
                <p className="text-xs text-[#64748B]">No invoices or bills linked to this party yet.</p>
              ) : (
                <div className="space-y-2 max-h-56 overflow-y-auto">
                  {partyLedger.invs.map((inv) => (
                    <div
                      key={inv.id}
                      className="p-2.5 rounded-xl bg-[#F7F9FC] border border-[#E2E8F0] flex items-center justify-between text-xs"
                    >
                      <div>
                        <div className="font-semibold text-[#172033] font-mono">{inv.invoiceNumber}</div>
                        <div className="text-[11px] text-[#64748B]">
                          {formatDisplayDate(inv.invoiceDate)} • {inv.docKind.replace('_', ' ')}
                        </div>
                      </div>
                      <div className="text-right tabular-nums">
                        <div className="font-bold text-[#172033]">{formatINR(inv.totalAmount)}</div>
                        <div className="text-[11px] text-[#2563EB] capitalize">
                          {inv.paymentStatus.replace('_', ' ')}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <div className="text-xs font-semibold text-[#172033] pt-2">
                Payments ({partyLedger.pays.length}) &amp; Direct Expenses ({partyLedger.exps.length})
              </div>
              {partyLedger.pays.length === 0 && partyLedger.exps.length === 0 ? (
                <p className="text-xs text-[#64748B]">No recorded payments or expenses for this party.</p>
              ) : (
                <div className="space-y-2 max-h-40 overflow-y-auto">
                  {partyLedger.pays.map((p) => (
                    <div
                      key={p.id}
                      className="p-2.5 rounded-xl bg-[#EFF6FF]/60 border border-[#DBEAFE] flex items-center justify-between text-xs"
                    >
                      <span>
                        Payment {p.direction} • {formatDisplayDate(p.paymentDate)}
                      </span>
                      <span className="font-bold tabular-nums">{formatINR(p.amount)}</span>
                    </div>
                  ))}
                  {partyLedger.exps.map((e) => (
                    <div
                      key={e.id}
                      className="p-2.5 rounded-xl bg-[#F7F9FC] border border-[#E2E8F0] flex items-center justify-between text-xs"
                    >
                      <span>
                        Expense ({e.category}) • {formatDisplayDate(e.date)}
                      </span>
                      <span className="font-bold tabular-nums">{formatINR(e.amount)}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
