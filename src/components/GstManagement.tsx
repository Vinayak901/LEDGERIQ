import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Calculator,
  CheckCircle2,
  Download,
  Info,
} from 'lucide-react';
import { useFinance } from '../context/FinanceContext';
import { calculateGstBreakdown, downloadCsvFile, formatDisplayDate, formatINR } from '../utils/formatters';
import { isValidGstinFormat } from '../utils/validation';

export const GstManagement: React.FC = () => {
  const { invoices, expenses, metrics } = useFinance();
  const [activeTab, setActiveTab] = useState<'summary' | 'mismatches' | 'calculator'>('summary');

  // Interactive Calculator State
  const [calcAmount, setCalcAmount] = useState('10000');
  const [calcRate, setCalcRate] = useState<0 | 5 | 12 | 18 | 28>(18);
  const [calcInclusive, setCalcInclusive] = useState(false);
  const [calcSupplyType, setCalcSupplyType] = useState<'intra' | 'inter'>('intra');

  const calcResult = useMemo(() => {
    const amt = Number(calcAmount);
    return calculateGstBreakdown({
      amount: Number.isFinite(amt) && amt >= 0 ? amt : 0,
      rate: calcRate,
      isInclusive: calcInclusive,
      supplyType: calcSupplyType,
    });
  }, [calcAmount, calcRate, calcInclusive, calcSupplyType]);

  const taxBreakdown = useMemo(() => {
    const active = invoices.filter((i) => i.status !== 'cancelled');
    const sales = active.filter((i) => i.docKind === 'sales_invoice');
    const credits = active.filter((i) => i.docKind === 'credit_note');
    const purchases = active.filter((i) => i.docKind === 'purchase_bill');
    const debits = active.filter((i) => i.docKind === 'debit_note');

    const outCgst = sales.reduce((s, i) => s + i.cgstAmount, 0) - credits.reduce((s, i) => s + i.cgstAmount, 0);
    const outSgst = sales.reduce((s, i) => s + i.sgstAmount, 0) - credits.reduce((s, i) => s + i.sgstAmount, 0);
    const outIgst = sales.reduce((s, i) => s + i.igstAmount, 0) - credits.reduce((s, i) => s + i.igstAmount, 0);

    const inCgst = purchases.reduce((s, i) => s + i.cgstAmount, 0) - debits.reduce((s, i) => s + i.cgstAmount, 0);
    const inSgst = purchases.reduce((s, i) => s + i.sgstAmount, 0) - debits.reduce((s, i) => s + i.sgstAmount, 0);
    const inIgst = purchases.reduce((s, i) => s + i.igstAmount, 0) - debits.reduce((s, i) => s + i.igstAmount, 0);
    const expGst = expenses.reduce((s, e) => s + e.gstIncluded, 0);

    return { outCgst, outSgst, outIgst, inCgst, inSgst, inIgst, expGst };
  }, [invoices, expenses]);

  // GST Mismatches & Compliance Checks across stored invoices
  const gstAnomalies = useMemo(() => {
    const issues: Array<{ id: string; invoiceNumber: string; partyName: string; issue: string }> = [];
    for (const inv of invoices) {
      if (inv.status === 'cancelled') continue;
      const gstTotal = inv.cgstAmount + inv.sgstAmount + inv.igstAmount;

      if (inv.docKind === 'purchase_bill' && gstTotal > 0 && !inv.supplierGstin) {
        issues.push({
          id: `${inv.id}-no-gstin`,
          invoiceNumber: inv.invoiceNumber,
          partyName: inv.partyName,
          issue: 'Input tax claimed on purchase bill without supplier GSTIN.',
        });
      }
      if (inv.supplierGstin && !isValidGstinFormat(inv.supplierGstin)) {
        issues.push({
          id: `${inv.id}-bad-sup-gstin`,
          invoiceNumber: inv.invoiceNumber,
          partyName: inv.partyName,
          issue: `Supplier GSTIN "${inv.supplierGstin}" fails 15-character checksum format.`,
        });
      }
      if (inv.buyerGstin && !isValidGstinFormat(inv.buyerGstin)) {
        issues.push({
          id: `${inv.id}-bad-buy-gstin`,
          invoiceNumber: inv.invoiceNumber,
          partyName: inv.partyName,
          issue: `Buyer GSTIN "${inv.buyerGstin}" fails 15-character format.`,
        });
      }
      if (Math.abs(inv.cgstAmount - inv.sgstAmount) > 1.0 && (inv.cgstAmount > 0 || inv.sgstAmount > 0)) {
        issues.push({
          id: `${inv.id}-cgst-sgst`,
          invoiceNumber: inv.invoiceNumber,
          partyName: inv.partyName,
          issue: `CGST (${formatINR(inv.cgstAmount)}) and SGST (${formatINR(inv.sgstAmount)}) are unequal.`,
        });
      }
      const expected = inv.taxableAmount + gstTotal;
      if (Math.abs(expected - inv.totalAmount) > 1.0) {
        issues.push({
          id: `${inv.id}-arith`,
          invoiceNumber: inv.invoiceNumber,
          partyName: inv.partyName,
          issue: `Taxable + GST (${formatINR(expected)}) differs from invoice total (${formatINR(inv.totalAmount)}).`,
        });
      }
    }
    return issues;
  }, [invoices]);

  const handleExportGstSummary = () => {
    downloadCsvFile(
      'ledgeriq-gst-register.csv',
      ['Doc Kind', 'Invoice #', 'Date', 'Party', 'Supplier GSTIN', 'Buyer GSTIN', 'Taxable', 'CGST', 'SGST', 'IGST', 'Total'],
      invoices.map((i) => [
        i.docKind,
        i.invoiceNumber,
        i.invoiceDate,
        i.partyName,
        i.supplierGstin ?? '',
        i.buyerGstin ?? '',
        i.taxableAmount,
        i.cgstAmount,
        i.sgstAmount,
        i.igstAmount,
        i.totalAmount,
      ])
    );
  };

  return (
    <div className="space-y-5">
      {/* Compliance Notice */}
      <div className="bg-[#EFF6FF] border border-[#BFDBFE] rounded-2xl p-4 flex items-start gap-3 text-xs text-[#172554]">
        <Info className="w-4 h-4 text-[#2563EB] shrink-0 mt-0.5" />
        <div>
          <strong>Internal GST Calculation &amp; Audit Summary:</strong> LEDGERIQ computes Output GST, Input Tax Credit (ITC), and tax mismatches strictly from your stored sales, purchase, and expense records. LEDGERIQ is not an official GSTN filing portal; consult a qualified Chartered Accountant before filing statutory GSTR-1 / GSTR-3B returns.
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white border border-[#E2E8F0] rounded-2xl p-4">
          <div className="text-xs font-semibold text-[#64748B]">Output GST Liability</div>
          <div className="text-xl font-bold text-[#172033] mt-1 tabular-nums">{formatINR(metrics.outputGst)}</div>
          <div className="text-[11px] text-[#64748B] mt-1 tabular-nums">
            CGST {formatINR(taxBreakdown.outCgst)} • SGST {formatINR(taxBreakdown.outSgst)} • IGST {formatINR(taxBreakdown.outIgst)}
          </div>
        </div>
        <div className="bg-white border border-[#E2E8F0] rounded-2xl p-4">
          <div className="text-xs font-semibold text-[#64748B]">Input Tax Credit (ITC)</div>
          <div className="text-xl font-bold text-[#172033] mt-1 tabular-nums">{formatINR(metrics.inputTaxCredit)}</div>
          <div className="text-[11px] text-[#64748B] mt-1 tabular-nums">
            Bills + Expense GST ({formatINR(taxBreakdown.expGst)})
          </div>
        </div>
        <div className="bg-white border border-[#E2E8F0] rounded-2xl p-4">
          <div className="text-xs font-semibold text-[#64748B]">
            {metrics.netGstPayable >= 0 ? 'Net GST Payable' : 'Net Excess ITC Credit'}
          </div>
          <div className="text-xl font-bold text-[#2563EB] mt-1 tabular-nums">
            {formatINR(Math.abs(metrics.netGstPayable))}
          </div>
          <div className="text-[11px] text-[#64748B] mt-1">
            {gstAnomalies.length} GST anomaly flag(s) detected
          </div>
        </div>
      </div>

      {/* Tabs */}
      <div className="bg-white border border-[#E2E8F0] rounded-2xl p-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2">
          {[
            { id: 'summary', label: 'GST Tax Register' },
            { id: 'mismatches', label: `Mismatch Audit (${gstAnomalies.length})` },
            { id: 'calculator', label: 'Interactive GST Calculator' },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveTab(t.id as typeof activeTab)}
              className={`px-3.5 py-2 rounded-xl text-xs font-semibold cursor-pointer ${
                activeTab === t.id ? 'bg-[#EFF6FF] text-[#2563EB]' : 'text-[#64748B] hover:bg-[#F7F9FC]'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
        {invoices.length > 0 && (
          <button
            type="button"
            onClick={handleExportGstSummary}
            className="px-3.5 py-2 rounded-xl border border-[#E2E8F0] text-xs font-semibold text-[#172033] flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export GST CSV</span>
          </button>
        )}
      </div>

      {activeTab === 'summary' && (
        <div className="bg-white border border-[#E2E8F0] rounded-2xl overflow-hidden">
          {invoices.length === 0 ? (
            <div className="p-10 text-center space-y-2">
              <Calculator className="w-8 h-8 text-[#93C5FD] mx-auto" />
              <div className="text-sm font-bold text-[#172033]">No GST records yet</div>
              <p className="text-xs text-[#64748B]">
                Add sales invoices, purchase bills, or expenses with GST amounts to populate your live GST register.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-[#F7F9FC] text-[#64748B] border-b border-[#E2E8F0]">
                  <tr>
                    <th className="px-4 py-3">Document</th>
                    <th className="px-4 py-3">Date</th>
                    <th className="px-4 py-3">Party &amp; GSTIN</th>
                    <th className="px-4 py-3 text-right">Taxable</th>
                    <th className="px-4 py-3 text-right">CGST</th>
                    <th className="px-4 py-3 text-right">SGST</th>
                    <th className="px-4 py-3 text-right">IGST</th>
                    <th className="px-4 py-3 text-right">Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0]">
                  {invoices.map((inv) => (
                    <tr key={inv.id} className="hover:bg-[#F7F9FC]">
                      <td className="px-4 py-3">
                        <div className="font-mono font-semibold">{inv.invoiceNumber}</div>
                        <div className="text-[11px] text-[#64748B] capitalize">{inv.docKind.replace('_', ' ')}</div>
                      </td>
                      <td className="px-4 py-3 tabular-nums">{formatDisplayDate(inv.invoiceDate)}</td>
                      <td className="px-4 py-3">
                        <div className="font-medium">{inv.partyName}</div>
                        <div className="text-[11px] font-mono text-[#64748B]">
                          {inv.supplierGstin || inv.buyerGstin || 'Unregistered'}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums">{formatINR(inv.taxableAmount)}</td>
                      <td className="px-4 py-3 text-right tabular-nums">{formatINR(inv.cgstAmount)}</td>
                      <td className="px-4 py-3 text-right tabular-nums">{formatINR(inv.sgstAmount)}</td>
                      <td className="px-4 py-3 text-right tabular-nums">{formatINR(inv.igstAmount)}</td>
                      <td className="px-4 py-3 text-right font-bold tabular-nums">{formatINR(inv.totalAmount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {activeTab === 'mismatches' && (
        <div className="bg-white border border-[#E2E8F0] rounded-2xl p-5">
          {gstAnomalies.length === 0 ? (
            <div className="py-8 text-center space-y-2">
              <CheckCircle2 className="w-8 h-8 text-[#2563EB] mx-auto" />
              <div className="text-sm font-bold text-[#172033]">No GST discrepancies detected</div>
              <p className="text-xs text-[#64748B]">
                All stored invoices pass GSTIN format, CGST/SGST symmetry, and tax arithmetic checks.
              </p>
            </div>
          ) : (
            <div className="space-y-2.5">
              {gstAnomalies.map((item) => (
                <div
                  key={item.id}
                  className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 flex items-start gap-2.5 text-xs text-amber-900"
                >
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" />
                  <div>
                    <span className="font-bold font-mono">{item.invoiceNumber}</span> ({item.partyName}) —{' '}
                    <span>{item.issue}</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {activeTab === 'calculator' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-6 bg-white border border-[#E2E8F0] rounded-2xl p-5 space-y-4">
            <h3 className="text-sm font-bold text-[#172033]">GST Tax Slab Calculator</h3>
            <div>
              <label className="block text-xs font-semibold text-[#172033] mb-1.5">Amount (₹)</label>
              <input
                type="number"
                min="0"
                step="0.01"
                value={calcAmount}
                onChange={(e) => setCalcAmount(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl border border-[#E2E8F0] text-sm font-bold tabular-nums focus:outline-none focus:border-[#2563EB]"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#172033] mb-1.5">GST Rate</label>
              <div className="grid grid-cols-5 gap-2">
                {([0, 5, 12, 18, 28] as const).map((r) => (
                  <button
                    key={r}
                    type="button"
                    onClick={() => setCalcRate(r)}
                    className={`py-2 rounded-xl text-xs font-bold border cursor-pointer ${
                      calcRate === r
                        ? 'bg-[#2563EB] text-white border-[#2563EB]'
                        : 'bg-white text-[#172033] border-[#E2E8F0]'
                    }`}
                  >
                    {r}%
                  </button>
                ))}
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-[#172033] mb-1.5">Tax Mode</label>
                <select
                  value={calcInclusive ? 'inclusive' : 'exclusive'}
                  onChange={(e) => setCalcInclusive(e.target.value === 'inclusive')}
                  className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs bg-white"
                >
                  <option value="exclusive">GST Exclusive (Add GST)</option>
                  <option value="inclusive">GST Inclusive (Extract GST)</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#172033] mb-1.5">Supply Type</label>
                <select
                  value={calcSupplyType}
                  onChange={(e) => setCalcSupplyType(e.target.value as 'intra' | 'inter')}
                  className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs bg-white"
                >
                  <option value="intra">Intra-State (CGST + SGST)</option>
                  <option value="inter">Inter-State (IGST)</option>
                </select>
              </div>
            </div>
          </div>

          <div className="lg:col-span-6 bg-white border border-[#E2E8F0] rounded-2xl p-5 space-y-3">
            <h3 className="text-sm font-bold text-[#172033]">Calculated Breakdown</h3>
            <div className="space-y-2.5 text-xs">
              <div className="flex justify-between py-2 border-b border-[#E2E8F0]">
                <span className="text-[#64748B]">Taxable Value</span>
                <span className="font-semibold tabular-nums">{formatINR(calcResult.taxableValue)}</span>
              </div>
              <div className="flex justify-between py-2 border-b border-[#E2E8F0]">
                <span className="text-[#64748B]">CGST ({calcResult.cgstRate}%)</span>
                <span className="font-semibold tabular-nums">{formatINR(calcResult.cgstAmount)}</span>
              </div>
              <div className="flex justify-between py-2 border-b border-[#E2E8F0]">
                <span className="text-[#64748B]">SGST ({calcResult.sgstRate}%)</span>
                <span className="font-semibold tabular-nums">{formatINR(calcResult.sgstAmount)}</span>
              </div>
              <div className="flex justify-between py-2 border-b border-[#E2E8F0]">
                <span className="text-[#64748B]">IGST ({calcResult.igstRate}%)</span>
                <span className="font-semibold tabular-nums">{formatINR(calcResult.igstAmount)}</span>
              </div>
              <div className="flex justify-between py-2 border-b border-[#E2E8F0]">
                <span className="text-[#64748B]">Total GST</span>
                <span className="font-bold text-[#2563EB] tabular-nums">{formatINR(calcResult.totalTax)}</span>
              </div>
              <div className="flex justify-between py-2 text-sm">
                <span className="font-bold text-[#172033]">Final Invoice Value</span>
                <span className="font-bold text-[#172033] tabular-nums">
                  {formatINR(calcResult.finalInvoiceValue)}
                </span>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
