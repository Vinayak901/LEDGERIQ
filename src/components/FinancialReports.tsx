import React, { useMemo, useState } from 'react';
import { BarChart3, Download, Printer } from 'lucide-react';
import { useFinance } from '../context/FinanceContext';
import { downloadCsvFile, formatDisplayDate, formatINR } from '../utils/formatters';

type ReportKind =
  | 'pnl'
  | 'balance_sheet'
  | 'cash_flow'
  | 'sales_summary'
  | 'purchase_summary'
  | 'expense_summary'
  | 'gst_summary'
  | 'vendor_outstanding'
  | 'customer_outstanding'
  | 'reconciliation_report';

const REPORT_TABS: Array<{ id: ReportKind; label: string }> = [
  { id: 'pnl', label: 'Profit & Loss' },
  { id: 'balance_sheet', label: 'Balance Sheet' },
  { id: 'cash_flow', label: 'Cash Flow' },
  { id: 'sales_summary', label: 'Sales Summary' },
  { id: 'purchase_summary', label: 'Purchase Summary' },
  { id: 'expense_summary', label: 'Expense Summary' },
  { id: 'gst_summary', label: 'GST Summary' },
  { id: 'vendor_outstanding', label: 'Vendor Outstanding' },
  { id: 'customer_outstanding', label: 'Customer Outstanding' },
  { id: 'reconciliation_report', label: 'Reconciliation Report' },
];

export const FinancialReports: React.FC = () => {
  const {
    activeOrg,
    invoices,
    expenses,
    payments,
    products,
    reconciliations,
    bankTransactions,
  } = useFinance();

  const [report, setReport] = useState<ReportKind>('pnl');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');

  const inRange = (dateStr: string) => {
    if (!dateStr) return true;
    if (fromDate && dateStr < fromDate) return false;
    if (toDate && dateStr > toDate) return false;
    return true;
  };

  const fInvoices = useMemo(
    () => invoices.filter((i) => i.status !== 'cancelled' && inRange(i.invoiceDate)),
    [invoices, fromDate, toDate]
  );
  const fExpenses = useMemo(() => expenses.filter((e) => inRange(e.date)), [expenses, fromDate, toDate]);
  const fPayments = useMemo(() => payments.filter((p) => inRange(p.paymentDate)), [payments, fromDate, toDate]);

  const hasData =
    fInvoices.length > 0 ||
    fExpenses.length > 0 ||
    fPayments.length > 0 ||
    products.length > 0 ||
    reconciliations.length > 0 ||
    bankTransactions.length > 0;

  const computed = useMemo(() => {
    const sales = fInvoices.filter((i) => i.docKind === 'sales_invoice');
    const credits = fInvoices.filter((i) => i.docKind === 'credit_note');
    const purchases = fInvoices.filter((i) => i.docKind === 'purchase_bill');
    const debits = fInvoices.filter((i) => i.docKind === 'debit_note');

    const netSales =
      sales.reduce((s, i) => s + i.taxableAmount, 0) -
      credits.reduce((s, i) => s + i.taxableAmount, 0);
    const netPurchases =
      purchases.reduce((s, i) => s + i.taxableAmount, 0) -
      debits.reduce((s, i) => s + i.taxableAmount, 0);
    const netExpensesExclGst = fExpenses.reduce(
      (s, e) => s + Math.max(0, e.amount - e.gstIncluded),
      0
    );
    const netProfit = netSales - netPurchases - netExpensesExclGst;

    const receivables = sales.reduce((s, i) => s + Math.max(0, i.totalAmount - i.amountPaid), 0);
    const payables = purchases.reduce((s, i) => s + Math.max(0, i.totalAmount - i.amountPaid), 0);
    const inventoryVal = products.reduce((s, p) => s + p.stockQuantity * p.purchasePrice, 0);

    const cashIn = fPayments
      .filter((p) => p.direction === 'received')
      .reduce((s, p) => s + p.amount, 0);
    const cashOutPayments = fPayments
      .filter((p) => p.direction === 'paid')
      .reduce((s, p) => s + p.amount, 0);
    const cashOutExpenses = fExpenses.reduce((s, e) => s + e.amount, 0);
    const netCashFlow = cashIn - cashOutPayments - cashOutExpenses;

    const outGst =
      sales.reduce((s, i) => s + i.cgstAmount + i.sgstAmount + i.igstAmount, 0) -
      credits.reduce((s, i) => s + i.cgstAmount + i.sgstAmount + i.igstAmount, 0);
    const inGst =
      purchases.reduce((s, i) => s + i.cgstAmount + i.sgstAmount + i.igstAmount, 0) -
      debits.reduce((s, i) => s + i.cgstAmount + i.sgstAmount + i.igstAmount, 0) +
      fExpenses.reduce((s, e) => s + e.gstIncluded, 0);

    // Outstanding grouped by party
    const groupOutstanding = (docs: typeof fInvoices) => {
      const map = new Map<string, { party: string; billed: number; paid: number; due: number; count: number }>();
      for (const d of docs) {
        const due = Math.max(0, d.totalAmount - d.amountPaid);
        if (due <= 0.01) continue;
        const prev = map.get(d.partyName) ?? { party: d.partyName, billed: 0, paid: 0, due: 0, count: 0 };
        prev.billed += d.totalAmount;
        prev.paid += d.amountPaid;
        prev.due += due;
        prev.count += 1;
        map.set(d.partyName, prev);
      }
      return Array.from(map.values()).sort((a, b) => b.due - a.due);
    };

    const vendorOutstanding = groupOutstanding(purchases);
    const customerOutstanding = groupOutstanding(sales);

    return {
      sales,
      purchases,
      netSales,
      netPurchases,
      netExpensesExclGst,
      netProfit,
      receivables,
      payables,
      inventoryVal,
      cashIn,
      cashOutPayments,
      cashOutExpenses,
      netCashFlow,
      outGst,
      inGst,
      vendorOutstanding,
      customerOutstanding,
    };
  }, [fInvoices, fExpenses, fPayments, products]);

  const handleExportCurrentCsv = () => {
    if (report === 'pnl') {
      downloadCsvFile(
        'ledgeriq-profit-and-loss.csv',
        ['Line Item', 'Amount (INR)'],
        [
          ['Net Sales Revenue (Excl. GST)', computed.netSales.toFixed(2)],
          ['Net Purchase Cost (Excl. GST)', computed.netPurchases.toFixed(2)],
          ['Operating Expenses (Excl. GST)', computed.netExpensesExclGst.toFixed(2)],
          ['Net Operating Profit / Loss', computed.netProfit.toFixed(2)],
        ]
      );
    } else if (report === 'sales_summary') {
      downloadCsvFile(
        'ledgeriq-sales-summary.csv',
        ['Invoice #', 'Date', 'Customer', 'Taxable', 'GST', 'Total', 'Status'],
        computed.sales.map((i) => [
          i.invoiceNumber,
          i.invoiceDate,
          i.partyName,
          i.taxableAmount,
          i.cgstAmount + i.sgstAmount + i.igstAmount,
          i.totalAmount,
          i.paymentStatus,
        ])
      );
    } else if (report === 'purchase_summary') {
      downloadCsvFile(
        'ledgeriq-purchase-summary.csv',
        ['Bill #', 'Date', 'Vendor', 'Taxable', 'GST', 'Total', 'Status'],
        computed.purchases.map((i) => [
          i.invoiceNumber,
          i.invoiceDate,
          i.partyName,
          i.taxableAmount,
          i.cgstAmount + i.sgstAmount + i.igstAmount,
          i.totalAmount,
          i.paymentStatus,
        ])
      );
    } else if (report === 'expense_summary') {
      downloadCsvFile(
        'ledgeriq-expense-summary.csv',
        ['Date', 'Vendor', 'Category', 'Amount', 'GST Included', 'Method'],
        fExpenses.map((e) => [e.date, e.vendor, e.category, e.amount, e.gstIncluded, e.paymentMethod])
      );
    } else if (report === 'vendor_outstanding') {
      downloadCsvFile(
        'ledgeriq-vendor-outstanding.csv',
        ['Vendor', 'Open Bills', 'Total Billed', 'Paid', 'Balance Due'],
        computed.vendorOutstanding.map((v) => [v.party, v.count, v.billed, v.paid, v.due])
      );
    } else if (report === 'customer_outstanding') {
      downloadCsvFile(
        'ledgeriq-customer-outstanding.csv',
        ['Customer', 'Open Invoices', 'Total Billed', 'Paid', 'Balance Due'],
        computed.customerOutstanding.map((c) => [c.party, c.count, c.billed, c.paid, c.due])
      );
    } else {
      downloadCsvFile(
        `ledgeriq-${report}.csv`,
        ['Metric', 'Value (INR)'],
        [
          ['Accounts Receivable', computed.receivables.toFixed(2)],
          ['Accounts Payable', computed.payables.toFixed(2)],
          ['Inventory Stock Valuation', computed.inventoryVal.toFixed(2)],
          ['Net Cash Flow', computed.netCashFlow.toFixed(2)],
          ['Net GST Position', (computed.outGst - computed.inGst).toFixed(2)],
        ]
      );
    }
  };

  return (
    <div className="space-y-5">
      {/* Filter & Actions */}
      <div className="bg-white border border-[#E2E8F0] rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="font-semibold text-[#64748B]">Date Range:</span>
          <input
            type="date"
            value={fromDate}
            onChange={(e) => setFromDate(e.target.value)}
            className="px-2.5 py-1.5 rounded-xl border border-[#E2E8F0] text-xs"
          />
          <span className="text-[#64748B]">to</span>
          <input
            type="date"
            value={toDate}
            onChange={(e) => setToDate(e.target.value)}
            className="px-2.5 py-1.5 rounded-xl border border-[#E2E8F0] text-xs"
          />
          {(fromDate || toDate) && (
            <button
              type="button"
              onClick={() => {
                setFromDate('');
                setToDate('');
              }}
              className="text-xs font-semibold text-[#2563EB] hover:underline cursor-pointer"
            >
              Reset
            </button>
          )}
        </div>

        <div className="flex items-center gap-2">
          {hasData && (
            <>
              <button
                type="button"
                onClick={handleExportCurrentCsv}
                className="px-3.5 py-2 rounded-xl border border-[#E2E8F0] text-xs font-semibold text-[#172033] flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Export CSV</span>
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                className="px-3.5 py-2 rounded-xl bg-[#2563EB] text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>Print / PDF</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* Report Navigation Tabs */}
      <div className="bg-white border border-[#E2E8F0] rounded-2xl p-2 flex flex-wrap gap-1.5">
        {REPORT_TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setReport(t.id)}
            className={`px-3 py-2 rounded-xl text-xs font-semibold cursor-pointer ${
              report === t.id ? 'bg-[#EFF6FF] text-[#2563EB]' : 'text-[#64748B] hover:bg-[#F7F9FC]'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Report Surface */}
      {!hasData ? (
        <div className="bg-white border border-[#E2E8F0] rounded-2xl p-12 text-center space-y-2">
          <BarChart3 className="w-9 h-9 text-[#93C5FD] mx-auto" />
          <h3 className="text-base font-bold text-[#172033]">
            Your reports will appear here once data is available.
          </h3>
          <p className="text-xs text-[#64748B] max-w-md mx-auto">
            Add sales invoices, purchase bills, expenses, payments, or inventory records in your workspace to generate live financial statements.
          </p>
        </div>
      ) : (
        <div className="bg-white border border-[#E2E8F0] rounded-2xl p-6 space-y-4">
          <div className="border-b border-[#E2E8F0] pb-3 flex items-center justify-between">
            <div>
              <div className="text-xs font-semibold uppercase tracking-wider text-[#2563EB]">
                {activeOrg?.name} • {activeOrg?.financialYear}
              </div>
              <h3 className="text-lg font-bold text-[#172033]">
                {REPORT_TABS.find((r) => r.id === report)?.label}
              </h3>
            </div>
            <div className="text-xs text-[#64748B]">
              {fromDate || toDate ? `${fromDate || 'Start'} to ${toDate || 'Present'}` : 'All stored periods'}
            </div>
          </div>

          {report === 'pnl' && (
            <div className="space-y-2.5 text-sm max-w-2xl">
              <div className="flex justify-between py-2 border-b border-[#E2E8F0]">
                <span className="text-[#475569]">Net Sales Revenue (Excl. GST)</span>
                <span className="font-semibold tabular-nums">{formatINR(computed.netSales)}</span>
              </div>
              <div className="flex justify-between py-2 border-b border-[#E2E8F0]">
                <span className="text-[#475569]">Less: Purchase Cost (Excl. GST)</span>
                <span className="font-semibold tabular-nums">({formatINR(computed.netPurchases)})</span>
              </div>
              <div className="flex justify-between py-2 border-b border-[#E2E8F0]">
                <span className="text-[#475569]">Less: Operating Expenses (Excl. GST)</span>
                <span className="font-semibold tabular-nums">({formatINR(computed.netExpensesExclGst)})</span>
              </div>
              <div className="flex justify-between py-3 text-base">
                <span className="font-bold text-[#172033]">Net Operating Profit / (Loss)</span>
                <span className="font-bold text-[#2563EB] tabular-nums">{formatINR(computed.netProfit)}</span>
              </div>
            </div>
          )}

          {report === 'balance_sheet' && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6 text-sm">
              <div className="space-y-2">
                <h4 className="text-xs font-bold uppercase tracking-wider text-[#172554]">Recorded Assets</h4>
                <div className="flex justify-between py-2 border-b border-[#E2E8F0]">
                  <span>Accounts Receivable</span>
                  <span className="font-semibold tabular-nums">{formatINR(computed.receivables)}</span>
                </div>
                <div className="flex justify-between py-2 border-b border-[#E2E8F0]">
                  <span>Inventory Valuation (at Cost)</span>
                  <span className="font-semibold tabular-nums">{formatINR(computed.inventoryVal)}</span>
                </div>
                <div className="flex justify-between py-2 border-b border-[#E2E8F0]">
                  <span>Net Cash Position (Recorded Flows)</span>
                  <span className="font-semibold tabular-nums">{formatINR(computed.netCashFlow)}</span>
                </div>
              </div>
              <div className="space-y-2">
                <h4 className="text-xs font-bold uppercase tracking-wider text-[#172554]">Recorded Liabilities &amp; Surplus</h4>
                <div className="flex justify-between py-2 border-b border-[#E2E8F0]">
                  <span>Accounts Payable</span>
                  <span className="font-semibold tabular-nums">{formatINR(computed.payables)}</span>
                </div>
                <div className="flex justify-between py-2 border-b border-[#E2E8F0]">
                  <span>Net GST Liability / (Credit)</span>
                  <span className="font-semibold tabular-nums">{formatINR(computed.outGst - computed.inGst)}</span>
                </div>
                <div className="flex justify-between py-2 border-b border-[#E2E8F0]">
                  <span>Retained Operating Surplus</span>
                  <span className="font-semibold tabular-nums">{formatINR(computed.netProfit)}</span>
                </div>
              </div>
            </div>
          )}

          {report === 'cash_flow' && (
            <div className="space-y-2.5 text-sm max-w-2xl">
              <div className="flex justify-between py-2 border-b border-[#E2E8F0]">
                <span>Customer Payments Received</span>
                <span className="font-semibold tabular-nums">{formatINR(computed.cashIn)}</span>
              </div>
              <div className="flex justify-between py-2 border-b border-[#E2E8F0]">
                <span>Less: Vendor Bill Payments Paid</span>
                <span className="font-semibold tabular-nums">({formatINR(computed.cashOutPayments)})</span>
              </div>
              <div className="flex justify-between py-2 border-b border-[#E2E8F0]">
                <span>Less: Direct Operating Expenses</span>
                <span className="font-semibold tabular-nums">({formatINR(computed.cashOutExpenses)})</span>
              </div>
              <div className="flex justify-between py-3 text-base">
                <span className="font-bold">Net Operating Cash Flow</span>
                <span className="font-bold text-[#2563EB] tabular-nums">{formatINR(computed.netCashFlow)}</span>
              </div>
            </div>
          )}

          {(report === 'sales_summary' || report === 'purchase_summary') && (
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-[#F7F9FC] text-[#64748B] border-b border-[#E2E8F0]">
                  <tr>
                    <th className="px-3 py-2.5">Doc #</th>
                    <th className="px-3 py-2.5">Date</th>
                    <th className="px-3 py-2.5">Party</th>
                    <th className="px-3 py-2.5 text-right">Taxable</th>
                    <th className="px-3 py-2.5 text-right">GST</th>
                    <th className="px-3 py-2.5 text-right">Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0]">
                  {(report === 'sales_summary' ? computed.sales : computed.purchases).map((i) => (
                    <tr key={i.id}>
                      <td className="px-3 py-2 font-mono">{i.invoiceNumber}</td>
                      <td className="px-3 py-2 tabular-nums">{formatDisplayDate(i.invoiceDate)}</td>
                      <td className="px-3 py-2">{i.partyName}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{formatINR(i.taxableAmount)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">
                        {formatINR(i.cgstAmount + i.sgstAmount + i.igstAmount)}
                      </td>
                      <td className="px-3 py-2 text-right font-bold tabular-nums">{formatINR(i.totalAmount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {report === 'expense_summary' && (
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-[#F7F9FC] text-[#64748B] border-b border-[#E2E8F0]">
                  <tr>
                    <th className="px-3 py-2.5">Date</th>
                    <th className="px-3 py-2.5">Vendor</th>
                    <th className="px-3 py-2.5">Category</th>
                    <th className="px-3 py-2.5 text-right">GST</th>
                    <th className="px-3 py-2.5 text-right">Amount</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0]">
                  {fExpenses.map((e) => (
                    <tr key={e.id}>
                      <td className="px-3 py-2 tabular-nums">{formatDisplayDate(e.date)}</td>
                      <td className="px-3 py-2 font-medium">{e.vendor}</td>
                      <td className="px-3 py-2">{e.category}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{formatINR(e.gstIncluded)}</td>
                      <td className="px-3 py-2 text-right font-bold tabular-nums">{formatINR(e.amount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {report === 'gst_summary' && (
            <div className="space-y-2.5 text-sm max-w-2xl">
              <div className="flex justify-between py-2 border-b border-[#E2E8F0]">
                <span>Output GST Collected (Sales - Credit Notes)</span>
                <span className="font-semibold tabular-nums">{formatINR(computed.outGst)}</span>
              </div>
              <div className="flex justify-between py-2 border-b border-[#E2E8F0]">
                <span>Input Tax Credit (Purchase Bills + Expenses)</span>
                <span className="font-semibold tabular-nums">{formatINR(computed.inGst)}</span>
              </div>
              <div className="flex justify-between py-3 text-base">
                <span className="font-bold">Net GST Payable / (Excess ITC)</span>
                <span className="font-bold text-[#2563EB] tabular-nums">
                  {formatINR(computed.outGst - computed.inGst)}
                </span>
              </div>
            </div>
          )}

          {(report === 'vendor_outstanding' || report === 'customer_outstanding') && (
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-[#F7F9FC] text-[#64748B] border-b border-[#E2E8F0]">
                  <tr>
                    <th className="px-3 py-2.5">Party</th>
                    <th className="px-3 py-2.5 text-right">Open Docs</th>
                    <th className="px-3 py-2.5 text-right">Billed</th>
                    <th className="px-3 py-2.5 text-right">Paid</th>
                    <th className="px-3 py-2.5 text-right">Balance Due</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0]">
                  {(report === 'vendor_outstanding'
                    ? computed.vendorOutstanding
                    : computed.customerOutstanding
                  ).map((row) => (
                    <tr key={row.party}>
                      <td className="px-3 py-2 font-semibold">{row.party}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{row.count}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{formatINR(row.billed)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{formatINR(row.paid)}</td>
                      <td className="px-3 py-2 text-right font-bold text-[#2563EB] tabular-nums">
                        {formatINR(row.due)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {report === 'reconciliation_report' && (
            <div className="overflow-x-auto">
              {reconciliations.length === 0 ? (
                <p className="text-xs text-[#64748B]">No reconciliation runs saved yet.</p>
              ) : (
                <table className="w-full text-xs text-left">
                  <thead className="bg-[#F7F9FC] text-[#64748B] border-b border-[#E2E8F0]">
                    <tr>
                      <th className="px-3 py-2.5">Comparison</th>
                      <th className="px-3 py-2.5 text-right">Matched</th>
                      <th className="px-3 py-2.5 text-right">Missing</th>
                      <th className="px-3 py-2.5 text-right">Duplicates</th>
                      <th className="px-3 py-2.5 text-right">Amt / GST Mismatch</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E8F0]">
                    {reconciliations.map((r) => (
                      <tr key={r.id}>
                        <td className="px-3 py-2 font-medium">
                          {r.fileAName} vs {r.fileBName}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums">{r.matchedCount}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{r.missingCount}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{r.duplicateCount}</td>
                        <td className="px-3 py-2 text-right tabular-nums">
                          {r.amountMismatchCount + r.gstMismatchCount}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
