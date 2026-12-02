import React from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  Calculator,
  Clock,
  FileCheck2,
  FileSpreadsheet,
  FolderOpen,
  Package,
  Plus,
  Receipt,
  Sparkles,
  Upload,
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
import { formatCompactINR, formatDisplayDate, formatINR } from '../utils/formatters';

export const DashboardView: React.FC = () => {
  const {
    activeOrg,
    invoices,
    expenses,
    documents,
    activityLogs,
    metrics,
    setActiveModule,
  } = useFinance();

  const hasAnyData =
    invoices.length > 0 ||
    expenses.length > 0 ||
    documents.length > 0 ||
    metrics.totalDocumentsCount > 0;

  return (
    <div className="space-y-6">
      {/* Workspace Header */}
      <div className="bg-white border border-[#E2E8F0] rounded-2xl p-6 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          <div className="text-xs font-semibold uppercase tracking-wider text-[#2563EB]">
            {activeOrg?.financialYear ?? 'Workspace'} • Local IndexedDB Ledger
          </div>
          <h2 className="text-xl font-bold text-[#172033] mt-1">
            {activeOrg?.name}
          </h2>
          <p className="text-sm text-[#64748B] mt-0.5">
            {hasAnyData
              ? 'All KPIs, tax summaries, and trend charts below are calculated strictly from your stored records.'
              : 'Your financial workspace is ready. Upload your first document or record a transaction to get started.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => setActiveModule('documents')}
            className="px-4 py-2.5 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold flex items-center gap-2 transition-colors cursor-pointer"
          >
            <Upload className="w-4 h-4" />
            <span>Upload Document</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveModule('sales')}
            className="px-3.5 py-2.5 rounded-xl border border-[#E2E8F0] bg-white hover:bg-[#F7F9FC] text-xs font-semibold text-[#172033] flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5 text-[#2563EB]" />
            <span>Sales Invoice</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveModule('purchases')}
            className="px-3.5 py-2.5 rounded-xl border border-[#E2E8F0] bg-white hover:bg-[#F7F9FC] text-xs font-semibold text-[#172033] flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5 text-[#2563EB]" />
            <span>Purchase Bill</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveModule('assistant')}
            className="px-3.5 py-2.5 rounded-xl bg-[#EFF6FF] hover:bg-[#DBEAFE] text-[#172554] text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
          >
            <Sparkles className="w-3.5 h-3.5 text-[#2563EB]" />
            <span>Ask LEDGERIQ</span>
          </button>
        </div>
      </div>

      {/* Primary KPI Grid (6 metrics — real 0 when empty) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4">
        {[
          {
            label: 'Total Receivables',
            value: formatINR(metrics.totalReceivables),
            sub: `Outstanding: ${formatINR(metrics.outstandingReceivables)}`,
            icon: ArrowDownLeft,
            module: 'sales' as const,
          },
          {
            label: 'Total Payables',
            value: formatINR(metrics.totalPayables),
            sub: `Unpaid Bills: ${formatINR(metrics.outstandingPayables)}`,
            icon: ArrowUpRight,
            module: 'purchases' as const,
          },
          {
            label: 'Outstanding Invoices',
            value: String(metrics.outstandingInvoicesCount),
            sub: `${metrics.overdueInvoicesCount} overdue • ${metrics.totalInvoicesCount} total invoices`,
            icon: FileCheck2,
            module: 'sales' as const,
          },
          {
            label: 'Total Expenses',
            value: formatINR(metrics.totalExpenses),
            sub: `${expenses.length} recorded expense(s)`,
            icon: Receipt,
            module: 'expenses' as const,
          },
          {
            label: 'GST Overview (Net)',
            value: formatINR(metrics.netGstPayable),
            sub: `Output ${formatCompactINR(metrics.outputGst)} • ITC ${formatCompactINR(metrics.inputTaxCredit)}`,
            icon: Calculator,
            module: 'gst' as const,
          },
          {
            label: 'Reconciliation Status',
            value:
              metrics.reconciliationMatchRate !== null
                ? `${metrics.reconciliationMatchRate}% Matched`
                : 'Not Run Yet',
            sub: `${metrics.reconciledInvoicesCount}/${metrics.totalInvoicesCount} invoices reconciled • ${metrics.unmatchedBankTxCount} unmatched bank rows`,
            icon: FileSpreadsheet,
            module: 'reconciliation' as const,
          },
        ].map((kpi) => {
          const Icon = kpi.icon;
          return (
            <button
              key={kpi.label}
              type="button"
              onClick={() => setActiveModule(kpi.module)}
              className="text-left bg-white border border-[#E2E8F0] hover:border-[#93C5FD] rounded-2xl p-5 transition-colors cursor-pointer"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-[#64748B]">{kpi.label}</span>
                <div className="w-8 h-8 rounded-lg bg-[#EFF6FF] text-[#2563EB] flex items-center justify-center">
                  <Icon className="w-4 h-4" />
                </div>
              </div>
              <div className="text-2xl font-bold text-[#172033] mt-2.5 tabular-nums">
                {kpi.value}
              </div>
              <div className="text-xs text-[#64748B] mt-1 tabular-nums">{kpi.sub}</div>
            </button>
          );
        })}
      </div>

      {/* Empty State Onboarding Card OR Charts */}
      {!hasAnyData ? (
        <div className="bg-white border border-[#E2E8F0] rounded-2xl p-8 text-center space-y-4">
          <div className="w-12 h-12 rounded-2xl bg-[#EFF6FF] text-[#2563EB] flex items-center justify-center mx-auto">
            <FolderOpen className="w-6 h-6" />
          </div>
          <div className="max-w-lg mx-auto space-y-1.5">
            <h3 className="text-base font-bold text-[#172033]">Your financial workspace is ready.</h3>
            <p className="text-xs text-[#64748B] leading-relaxed">
              No invoices uploaded yet. Upload your first document (PDF/image invoice, expense receipt, bank statement, or purchase register CSV/Excel) or add customers, vendors, and inventory items manually.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2.5 pt-2">
            <button
              type="button"
              onClick={() => setActiveModule('documents')}
              className="px-4 py-2 rounded-xl bg-[#2563EB] text-white text-xs font-semibold cursor-pointer"
            >
              Upload Your First Document
            </button>
            <button
              type="button"
              onClick={() => setActiveModule('parties')}
              className="px-4 py-2 rounded-xl border border-[#E2E8F0] text-[#172033] text-xs font-semibold cursor-pointer"
            >
              Add Customers &amp; Vendors
            </button>
            <button
              type="button"
              onClick={() => setActiveModule('inventory')}
              className="px-4 py-2 rounded-xl border border-[#E2E8F0] text-[#172033] text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              <Package className="w-3.5 h-3.5 text-[#2563EB]" />
              <span>Add Inventory Item</span>
            </button>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Monthly Financial Trends */}
          <div className="lg:col-span-8 bg-white border border-[#E2E8F0] rounded-2xl p-5">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h3 className="text-sm font-bold text-[#172033]">Monthly Financial Trends</h3>
                <p className="text-xs text-[#64748B]">
                  Sales, purchases, and operating expenses aggregated from stored records
                </p>
              </div>
            </div>
            {metrics.monthlyTrends.length === 0 ? (
              <div className="h-64 flex items-center justify-center text-xs text-[#64748B]">
                Monthly chart will appear once dated invoices or expenses are added.
              </div>
            ) : (
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={metrics.monthlyTrends}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                    <XAxis dataKey="label" tick={{ fill: '#64748B', fontSize: 11 }} />
                    <YAxis
                      tick={{ fill: '#64748B', fontSize: 11 }}
                      tickFormatter={(v) => formatCompactINR(Number(v))}
                    />
                    <Tooltip
                      formatter={(val) => formatINR(Number(val ?? 0))}
                      contentStyle={{
                        borderRadius: 12,
                        border: '1px solid #E2E8F0',
                        fontSize: 12,
                      }}
                    />
                    <Bar dataKey="sales" name="Sales" fill="#2563EB" radius={[6, 6, 0, 0]} />
                    <Bar dataKey="purchases" name="Purchases" fill="#60A5FA" radius={[6, 6, 0, 0]} />
                    <Bar dataKey="expenses" name="Expenses" fill="#172554" radius={[6, 6, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>

          {/* Recent Activity Feed */}
          <div className="lg:col-span-4 bg-white border border-[#E2E8F0] rounded-2xl p-5 flex flex-col">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-sm font-bold text-[#172033]">Recent Activities</h3>
              <button
                type="button"
                onClick={() => setActiveModule('settings')}
                className="text-xs font-semibold text-[#2563EB] hover:underline cursor-pointer"
              >
                Audit Logs
              </button>
            </div>
            {activityLogs.length === 0 ? (
              <div className="flex-1 flex items-center justify-center text-xs text-[#64748B] py-8 text-center">
                No audit events recorded yet. Actions on invoices, payments, and files appear here automatically.
              </div>
            ) : (
              <div className="space-y-2.5 overflow-y-auto max-h-64 pr-1">
                {activityLogs.slice(0, 8).map((log) => (
                  <div
                    key={log.id}
                    className="p-2.5 rounded-xl bg-[#F7F9FC] border border-[#E2E8F0] space-y-1"
                  >
                    <div className="text-xs font-medium text-[#172033]">{log.detail}</div>
                    <div className="flex items-center justify-between text-[11px] text-[#64748B]">
                      <span>{log.action.replace(/_/g, ' ')}</span>
                      <span className="inline-flex items-center gap-1 tabular-nums">
                        <Clock className="w-3 h-3" />
                        {log.createdAt ? formatDisplayDate(log.createdAt.slice(0, 10)) : 'Just now'}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
