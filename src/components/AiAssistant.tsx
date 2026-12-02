import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  Loader2,
  Send,
  ShieldCheck,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { useFinance } from '../context/FinanceContext';
import { sendAssistantChat } from '../services/documentService';
import { ChatMessage } from '../types/finance';
import { formatINR } from '../utils/formatters';

const STARTER_PROMPTS = [
  'Summarise my stored sales, purchases, and expenses.',
  'Which invoices or bills are currently pending or overdue?',
  'Explain my Output GST vs Input Tax Credit (ITC) position.',
  'Highlight any unmatched bank transactions or reconciliation mismatches.',
];

export const AiAssistant: React.FC = () => {
  const {
    workspaceProfile,
    setAiConsentAccepted,
    activeOrg,
    parties,
    invoices,
    expenses,
    products,
    bankTransactions,
    reconciliations,
    metrics,
  } = useFinance();

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [consentLocal, setConsentLocal] = useState<boolean>(
    Boolean(workspaceProfile?.aiConsentAccepted)
  );

  const financialSnapshot = useMemo(
    () => ({
      organisation: activeOrg
        ? {
            name: activeOrg.name,
            gstin: activeOrg.gstin ?? null,
            financialYear: activeOrg.financialYear,
            currency: activeOrg.currency,
          }
        : null,
      recordCounts: {
        parties: parties.length,
        invoicesAndBills: invoices.length,
        expenses: expenses.length,
        products: products.length,
        bankTransactions: bankTransactions.length,
        reconciliationRuns: reconciliations.length,
      },
      metrics,
      invoices: invoices.slice(0, 60).map((i) => ({
        docKind: i.docKind,
        invoiceNumber: i.invoiceNumber,
        invoiceDate: i.invoiceDate,
        dueDate: i.dueDate,
        partyName: i.partyName,
        supplierGstin: i.supplierGstin,
        taxableAmount: i.taxableAmount,
        cgstAmount: i.cgstAmount,
        sgstAmount: i.sgstAmount,
        igstAmount: i.igstAmount,
        totalAmount: i.totalAmount,
        amountPaid: i.amountPaid,
        paymentStatus: i.paymentStatus,
        reconciled: i.reconciled,
      })),
      expenses: expenses.slice(0, 60).map((e) => ({
        date: e.date,
        vendor: e.vendor,
        category: e.category,
        amount: e.amount,
        gstIncluded: e.gstIncluded,
        isRecurring: e.isRecurring,
      })),
      reconciliations: reconciliations.slice(0, 10).map((r) => ({
        mode: r.mode,
        fileAName: r.fileAName,
        fileBName: r.fileBName,
        matchedCount: r.matchedCount,
        missingCount: r.missingCount,
        duplicateCount: r.duplicateCount,
        amountMismatchCount: r.amountMismatchCount,
        gstMismatchCount: r.gstMismatchCount,
      })),
    }),
    [activeOrg, parties.length, invoices, expenses, products.length, bankTransactions.length, reconciliations, metrics]
  );

  const buildLocalLedgerReply = (query: string): string => {
    const q = query.toLowerCase();
    if (invoices.length === 0 && expenses.length === 0 && bankTransactions.length === 0) {
      return `Your local IndexedDB workspace (${activeOrg?.name ?? 'Ledger'}) currently has 0 invoices, 0 expenses, and 0 bank transactions. Upload a PDF/Excel invoice or record a transaction to start generating insights.`;
    }

    const pendingInvoices = invoices.filter((i) => i.paymentStatus !== 'paid');
    const overdueInvoices = invoices.filter((i) => i.paymentStatus === 'overdue');

    if (q.includes('gst') || q.includes('itc') || q.includes('tax')) {
      return [
        `GST Position (${activeOrg?.name ?? 'Workspace'} — Local IndexedDB):`,
        `• Output GST (Sales): ${formatINR(metrics.outputGst)}`,
        `• Input Tax Credit (Purchases + Expenses): ${formatINR(metrics.inputTaxCredit)}`,
        `• Net GST Payable / (Credit): ${formatINR(metrics.netGstPayable)}`,
      ].join('\n');
    }

    if (q.includes('pending') || q.includes('overdue') || q.includes('unpaid')) {
      if (pendingInvoices.length === 0) {
        return 'All recorded invoices and purchase bills are currently marked paid.';
      }
      const lines = pendingInvoices.slice(0, 10).map((i) => {
        const balance = Math.max(0, i.totalAmount - i.amountPaid);
        return `• ${i.invoiceNumber} (${i.partyName}, ${i.docKind.replace('_', ' ')}): Balance ${formatINR(balance)} — ${i.paymentStatus}`;
      });
      return `Pending / Overdue Items (${pendingInvoices.length} total, ${overdueInvoices.length} overdue):\n${lines.join('\n')}`;
    }

    if (q.includes('reconcil') || q.includes('bank') || q.includes('mismatch')) {
      const lastRun = reconciliations[0];
      if (!lastRun) {
        return `No reconciliation runs saved yet. You currently have ${metrics.unmatchedBankTxCount} unmatched bank transaction(s) in IndexedDB.`;
      }
      return [
        `Latest Reconciliation (${lastRun.fileAName} vs ${lastRun.fileBName}):`,
        `• Matched: ${lastRun.matchedCount}`,
        `• Missing: ${lastRun.missingCount}`,
        `• Duplicates: ${lastRun.duplicateCount}`,
        `• Amount/GST Mismatches: ${lastRun.amountMismatchCount + lastRun.gstMismatchCount}`,
        `• Unmatched Bank Rows: ${metrics.unmatchedBankTxCount}`,
      ].join('\n');
    }

    return [
      `Local IndexedDB Summary (${activeOrg?.name ?? 'Workspace'}):`,
      `• Sales Billed: ${formatINR(metrics.totalSalesValue)} (Outstanding Receivables: ${formatINR(metrics.outstandingReceivables)})`,
      `• Purchases Billed: ${formatINR(metrics.totalPurchaseValue)} (Unpaid Payables: ${formatINR(metrics.outstandingPayables)})`,
      `• Operating Expenses: ${formatINR(metrics.totalExpenses)} across ${expenses.length} record(s)`,
      `• Net GST Position: ${formatINR(metrics.netGstPayable)} (Output ${formatINR(metrics.outputGst)} vs ITC ${formatINR(metrics.inputTaxCredit)})`,
    ].join('\n');
  };

  const sendMessage = async (text: string) => {
    const trimmed = text.trim();
    if (!trimmed || loading) return;

    setError(null);
    if (consentLocal !== workspaceProfile?.aiConsentAccepted) {
      await setAiConsentAccepted(consentLocal);
    }

    const userMsg: ChatMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      content: trimmed,
      timestamp: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, userMsg]);
    setInput('');
    setLoading(true);

    try {
      if (!consentLocal) {
        const localReply = buildLocalLedgerReply(trimmed);
        setMessages((prev) => [
          ...prev,
          {
            id: `a-${Date.now()}`,
            role: 'assistant',
            content: localReply,
            timestamp: new Date().toISOString(),
          },
        ]);
        return;
      }

      const reply = await sendAssistantChat({
        message: trimmed,
        history: messages.map((m) => ({ role: m.role, content: m.content })),
        financialContext: financialSnapshot,
        aiConsentConfirmed: true,
      });

      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: 'assistant',
          content: reply,
          timestamp: new Date().toISOString(),
        },
      ]);
    } catch {
      // Fall back cleanly to local deterministic IndexedDB analysis if remote API is unconfigured
      const fallbackReply = buildLocalLedgerReply(trimmed);
      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: 'assistant',
          content: fallbackReply,
          timestamp: new Date().toISOString(),
        },
      ]);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
      {/* Left Context Panel */}
      <div className="lg:col-span-4 space-y-4">
        <div className="bg-white border border-[#E2E8F0] rounded-2xl p-5 space-y-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-[#EFF6FF] text-[#2563EB] flex items-center justify-center">
              <Sparkles className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-[#172033]">LEDGERIQ Intelligence</h2>
              <p className="text-xs text-[#64748B]">Grounded strictly in your local IndexedDB ledger</p>
            </div>
          </div>

          <div className="p-3 rounded-xl bg-[#F7F9FC] border border-[#E2E8F0] space-y-1.5 text-xs">
            <div className="flex justify-between">
              <span className="text-[#64748B]">Invoices &amp; Bills</span>
              <span className="font-bold tabular-nums">{invoices.length}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-[#64748B]">Expenses</span>
              <span className="font-bold tabular-nums">{expenses.length}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-[#64748B]">Bank Transactions</span>
              <span className="font-bold tabular-nums">{bankTransactions.length}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-[#64748B]">Reconciliation Runs</span>
              <span className="font-bold tabular-nums">{reconciliations.length}</span>
            </div>
          </div>

          <label className="flex items-start gap-2.5 p-3 rounded-xl bg-[#EFF6FF] border border-[#BFDBFE] text-xs text-[#172554] cursor-pointer">
            <input
              type="checkbox"
              checked={consentLocal}
              onChange={(e) => setConsentLocal(e.target.checked)}
              className="mt-0.5 rounded border-[#93C5FD] text-[#2563EB]"
            />
            <span>
              Enable optional external text-only reasoning when server API is configured (leave unchecked for 100% offline local summaries).
            </span>
          </label>

          <div className="space-y-1.5 pt-1">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-[#64748B]">
              Suggested Questions
            </div>
            {STARTER_PROMPTS.map((q) => (
              <button
                key={q}
                type="button"
                onClick={() => sendMessage(q)}
                disabled={loading}
                className="w-full text-left px-3 py-2 rounded-xl border border-[#E2E8F0] hover:border-[#93C5FD] hover:bg-[#EFF6FF]/60 text-xs text-[#172033] cursor-pointer"
              >
                {q}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Chat Surface */}
      <div className="lg:col-span-8 bg-white border border-[#E2E8F0] rounded-2xl flex flex-col min-h-[540px]">
        <div className="px-5 py-3.5 border-b border-[#E2E8F0] flex items-center justify-between">
          <div className="flex items-center gap-2 text-xs text-[#64748B]">
            <ShieldCheck className="w-4 h-4 text-[#2563EB]" />
            <span>Never invents missing records • Educational guidance only (verify statutory filings with a CA)</span>
          </div>
          {messages.length > 0 && (
            <button
              type="button"
              onClick={() => setMessages([])}
              className="text-xs text-[#64748B] hover:text-red-600 inline-flex items-center gap-1 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Clear</span>
            </button>
          )}
        </div>

        <div className="flex-1 p-5 space-y-4 overflow-y-auto max-h-[460px]">
          {messages.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-center py-12 space-y-2">
              <Sparkles className="w-8 h-8 text-[#93C5FD]" />
              <div className="text-sm font-bold text-[#172033]">Ask LEDGERIQ Intelligence</div>
              <p className="text-xs text-[#64748B] max-w-md">
                Query your uploaded invoices, pending payables, GST ITC differences, monthly expenses, or reconciliation discrepancies. Works locally against your IndexedDB ledger.
              </p>
            </div>
          ) : (
            messages.map((m) => (
              <div
                key={m.id}
                className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}
              >
                <div
                  className={`max-w-[85%] rounded-2xl px-4 py-3 text-xs leading-relaxed whitespace-pre-wrap ${
                    m.role === 'user'
                      ? 'bg-[#2563EB] text-white'
                      : 'bg-[#F7F9FC] border border-[#E2E8F0] text-[#172033]'
                  }`}
                >
                  {m.content}
                </div>
              </div>
            ))
          )}
          {loading && (
            <div className="flex items-center gap-2 text-xs text-[#64748B]">
              <Loader2 className="w-4 h-4 animate-spin text-[#2563EB]" />
              <span>Analyzing your local IndexedDB records...</span>
            </div>
          )}
        </div>

        {error && (
          <div className="mx-5 mb-2 p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700 flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <form
          onSubmit={(e) => {
            e.preventDefault();
            sendMessage(input);
          }}
          className="p-4 border-t border-[#E2E8F0] flex items-center gap-2.5"
        >
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Ask about your invoices, GST ITC, expenses, or reconciliation..."
            className="flex-1 px-4 py-2.5 rounded-xl border border-[#E2E8F0] text-xs focus:outline-none focus:border-[#2563EB]"
          />
          <button
            type="submit"
            disabled={loading || !input.trim()}
            className="px-4 py-2.5 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
          >
            <Send className="w-3.5 h-3.5" />
            <span>Ask</span>
          </button>
        </form>
      </div>
    </div>
  );
};
