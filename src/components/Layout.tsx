import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  BarChart3,
  Bell,
  Building2,
  Calculator,
  Calendar,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Download,
  FileCheck2,
  FileSpreadsheet,
  FolderOpen,
  HardDrive,
  LayoutDashboard,
  Menu,
  Package,
  Plus,
  Receipt,
  Search,
  Settings,
  ShoppingCart,
  Sparkles,
  Users,
  X,
} from 'lucide-react';
import { useFinance } from '../context/FinanceContext';
import { ModuleId } from '../types/finance';
import { formatINR } from '../utils/formatters';
import { LedgeriqLogo } from './AuthGate';

interface NavGroup {
  label: string;
  items: { id: ModuleId; label: string; icon: React.ComponentType<{ className?: string }> }[];
}

const NAV_GROUPS: NavGroup[] = [
  {
    label: 'Accounting',
    items: [
      { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
      { id: 'parties', label: 'Customers & Vendors', icon: Users },
      { id: 'sales', label: 'Sales & Invoicing', icon: FileCheck2 },
      { id: 'purchases', label: 'Purchase Management', icon: ShoppingCart },
    ],
  },
  {
    label: 'Tax & Treasury',
    items: [
      { id: 'gst', label: 'GST Management', icon: Calculator },
      { id: 'expenses', label: 'Expense Management', icon: Receipt },
      { id: 'reconciliation', label: 'Banking & Reconciliation', icon: FileSpreadsheet },
      { id: 'inventory', label: 'Inventory', icon: Package },
    ],
  },
  {
    label: 'Documents & Insights',
    items: [
      { id: 'documents', label: 'Document Library', icon: FolderOpen },
      { id: 'reports', label: 'Financial Reports', icon: BarChart3 },
      { id: 'assistant', label: 'LEDGERIQ Intelligence', icon: Sparkles },
      { id: 'settings', label: 'Settings & Backups', icon: Settings },
    ],
  },
];

const MODULE_TITLES: Record<ModuleId, { title: string; subtitle: string }> = {
  dashboard: { title: 'Financial Dashboard', subtitle: 'Live overview computed from your local IndexedDB ledger' },
  parties: { title: 'Customers & Vendors', subtitle: 'Manage counterparties, GSTIN validation, and party ledgers' },
  sales: { title: 'Sales & Invoicing', subtitle: 'Sales invoices, credit notes, receivables, and local PDF extraction' },
  purchases: { title: 'Purchase Management', subtitle: 'Purchase bills, purchase orders, debit notes, and payables' },
  gst: { title: 'GST Management', subtitle: 'Output tax, input tax credit (ITC), mismatch checks, and GST calculator' },
  expenses: { title: 'Expense Management', subtitle: 'Receipt capture, recurring spend tracking, and category analytics' },
  reconciliation: { title: 'Banking & Reconciliation', subtitle: 'Bank statement matching and register discrepancy analysis' },
  inventory: { title: 'Inventory Management', subtitle: 'Product catalog, HSN codes, stock levels, and stock movements' },
  documents: { title: 'Document Library', subtitle: 'Browser-local IndexedDB archive with PDF.js/SheetJS preview and ZIP backup' },
  reports: { title: 'Financial Reports', subtitle: 'Live statements and operational summaries with CSV export' },
  assistant: { title: 'LEDGERIQ Intelligence', subtitle: 'Financial insights grounded in your local IndexedDB ledger' },
  settings: { title: 'Settings & Backups', subtitle: 'Organisation preferences, full ZIP backup/restore, audit logs, and storage controls' },
};

export const Layout: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const {
    workspaceProfile,
    activeModule,
    setActiveModule,
    globalSearchQuery,
    setGlobalSearchQuery,
    activeOrg,
    organisations,
    selectOrganisation,
    parties,
    invoices,
    expenses,
    documents,
    metrics,
    backupReminderDue,
    dismissBackupReminder,
    exportBackupZip,
  } = useFinance();

  const [collapsed, setCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [quickOpen, setQuickOpen] = useState(false);
  const [alertsOpen, setAlertsOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [searchFocused, setSearchFocused] = useState(false);
  const [exportingBackup, setExportingBackup] = useState(false);

  const todayFormatted = useMemo(() => {
    return new Date().toLocaleDateString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });
  }, []);

  const operationalAlerts = useMemo(() => {
    const items: Array<{ id: string; label: string; module: ModuleId }> = [];
    if (backupReminderDue) {
      items.push({
        id: 'backup-due',
        label: 'Export a ZIP backup to safeguard your local browser IndexedDB data.',
        module: 'settings',
      });
    }
    if (metrics.overdueInvoicesCount > 0) {
      items.push({
        id: 'overdue',
        label: `${metrics.overdueInvoicesCount} overdue invoice(s) awaiting settlement`,
        module: 'sales',
      });
    }
    if (metrics.lowStockCount > 0) {
      items.push({
        id: 'low-stock',
        label: `${metrics.lowStockCount} inventory item(s) at or below reorder level`,
        module: 'inventory',
      });
    }
    if (metrics.unmatchedBankTxCount > 0) {
      items.push({
        id: 'bank-unmatched',
        label: `${metrics.unmatchedBankTxCount} imported bank transaction(s) unmatched`,
        module: 'reconciliation',
      });
    }
    return items;
  }, [backupReminderDue, metrics.overdueInvoicesCount, metrics.lowStockCount, metrics.unmatchedBankTxCount]);

  const searchResults = useMemo(() => {
    const q = globalSearchQuery.trim().toLowerCase();
    if (!q) return [];
    const results: Array<{ id: string; title: string; meta: string; module: ModuleId }> = [];

    for (const inv of invoices) {
      if (
        inv.invoiceNumber.toLowerCase().includes(q) ||
        inv.partyName.toLowerCase().includes(q)
      ) {
        results.push({
          id: inv.id,
          title: `${inv.invoiceNumber} — ${inv.partyName}`,
          meta: `${inv.docKind.replace('_', ' ')} • ${formatINR(inv.totalAmount)}`,
          module: inv.docKind === 'sales_invoice' || inv.docKind === 'credit_note' ? 'sales' : 'purchases',
        });
      }
      if (results.length >= 6) break;
    }

    for (const p of parties) {
      if (
        p.companyName.toLowerCase().includes(q) ||
        (p.gstin && p.gstin.toLowerCase().includes(q))
      ) {
        results.push({
          id: p.id,
          title: p.companyName,
          meta: `${p.partyType} ${p.gstin ? `• ${p.gstin}` : ''}`,
          module: 'parties',
        });
      }
      if (results.length >= 8) break;
    }

    for (const exp of expenses) {
      if (exp.vendor.toLowerCase().includes(q) || exp.category.toLowerCase().includes(q)) {
        results.push({
          id: exp.id,
          title: `${exp.vendor} (${exp.category})`,
          meta: `Expense • ${formatINR(exp.amount)}`,
          module: 'expenses',
        });
      }
      if (results.length >= 10) break;
    }

    for (const docItem of documents) {
      if (docItem.fileName.toLowerCase().includes(q)) {
        results.push({
          id: docItem.id,
          title: docItem.fileName,
          meta: `Document • ${docItem.docType.replace('_', ' ')}`,
          module: 'documents',
        });
      }
      if (results.length >= 12) break;
    }

    return results.slice(0, 8);
  }, [globalSearchQuery, invoices, parties, expenses, documents]);

  const workspaceInitials = useMemo(() => {
    const name = workspaceProfile?.displayName || activeOrg?.name || 'LQ';
    return name
      .split(/\s+/)
      .slice(0, 2)
      .map((s) => s[0]?.toUpperCase() ?? '')
      .join('');
  }, [workspaceProfile?.displayName, activeOrg?.name]);

  const activeHeader = MODULE_TITLES[activeModule];

  const handleNavClick = (id: ModuleId) => {
    setActiveModule(id);
    setMobileMenuOpen(false);
  };

  const handleQuickBackup = async () => {
    setExportingBackup(true);
    try {
      await exportBackupZip();
    } finally {
      setExportingBackup(false);
    }
  };

  const renderSidebarContent = (isMobile = false) => (
    <div className="flex flex-col h-full bg-white border-r border-[#E2E8F0]">
      <div className="h-16 px-4 flex items-center justify-between border-b border-[#E2E8F0] shrink-0">
        <LedgeriqLogo compact={collapsed && !isMobile} />
        {!isMobile ? (
          <button
            type="button"
            onClick={() => setCollapsed((c) => !c)}
            title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            className="p-1.5 rounded-lg text-[#64748B] hover:text-[#172033] hover:bg-[#F7F9FC] transition-colors cursor-pointer"
          >
            {collapsed ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
          </button>
        ) : (
          <button
            type="button"
            onClick={() => setMobileMenuOpen(false)}
            className="p-1.5 rounded-lg text-[#64748B] hover:text-[#172033]"
          >
            <X className="w-5 h-5" />
          </button>
        )}
      </div>

      {(!collapsed || isMobile) && activeOrg && (
        <div className="px-3.5 py-3 border-b border-[#E2E8F0]">
          <div className="flex items-center gap-2 px-2.5 py-2 rounded-xl bg-[#F7F9FC] border border-[#E2E8F0]">
            <Building2 className="w-4 h-4 text-[#2563EB] shrink-0" />
            <div className="min-w-0 flex-1">
              {organisations.length > 1 ? (
                <select
                  value={activeOrg.id}
                  onChange={(e) => selectOrganisation(e.target.value)}
                  className="w-full text-xs font-semibold text-[#172033] bg-transparent focus:outline-none truncate cursor-pointer"
                >
                  {organisations.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.name}
                    </option>
                  ))}
                </select>
              ) : (
                <div className="text-xs font-semibold text-[#172033] truncate">{activeOrg.name}</div>
              )}
              <div className="text-[11px] text-[#64748B] truncate">
                {activeOrg.financialYear} • IndexedDB Local
              </div>
            </div>
          </div>
        </div>
      )}

      <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-5">
        {NAV_GROUPS.map((group) => (
          <div key={group.label}>
            {(!collapsed || isMobile) && (
              <div className="px-2.5 mb-1.5 text-[10.5px] font-semibold uppercase tracking-wider text-[#64748B]">
                {group.label}
              </div>
            )}
            <div className="space-y-0.5">
              {group.items.map((item) => {
                const Icon = item.icon;
                const isActive = activeModule === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleNavClick(item.id)}
                    title={collapsed && !isMobile ? item.label : undefined}
                    className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-[13px] font-medium transition-colors cursor-pointer ${
                      isActive
                        ? 'bg-[#EFF6FF] text-[#2563EB] font-semibold'
                        : 'text-[#475569] hover:bg-[#F7F9FC] hover:text-[#172033]'
                    }`}
                  >
                    <Icon
                      className={`w-4 h-4 shrink-0 ${
                        isActive ? 'text-[#2563EB]' : 'text-[#64748B]'
                      }`}
                    />
                    {(!collapsed || isMobile) && <span className="truncate">{item.label}</span>}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </nav>

      <div className="p-3 border-t border-[#E2E8F0]">
        <div
          className={`flex items-center gap-2.5 p-2 rounded-xl bg-[#F7F9FC] border border-[#E2E8F0] ${
            collapsed && !isMobile ? 'justify-center' : ''
          }`}
        >
          <div className="w-8 h-8 rounded-lg bg-[#DBEAFE] text-[#172554] text-xs font-bold flex items-center justify-center shrink-0">
            <HardDrive className="w-4 h-4 text-[#2563EB]" />
          </div>
          {(!collapsed || isMobile) && (
            <div className="min-w-0 flex-1">
              <div className="text-xs font-semibold text-[#172033] truncate">
                {workspaceProfile?.displayName || 'Local Workspace'}
              </div>
              <div className="text-[11px] text-[#64748B] truncate">
                Browser IndexedDB Storage
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#F7F9FC] text-[#172033] flex">
      {/* Desktop Sidebar */}
      <aside
        className={`hidden lg:block shrink-0 transition-all duration-200 ${
          collapsed ? 'w-[72px]' : 'w-64'
        }`}
      >
        <div className="sticky top-0 h-screen">{renderSidebarContent(false)}</div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-[#172554]/30"
            onClick={() => setMobileMenuOpen(false)}
          />
          <div className="relative z-10 w-72 max-w-[85vw] h-full">
            {renderSidebarContent(true)}
          </div>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Bar */}
        <header className="sticky top-0 z-30 h-16 bg-white/95 backdrop-blur-xs border-b border-[#E2E8F0] px-4 lg:px-6 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 rounded-xl border border-[#E2E8F0] text-[#475569] hover:bg-[#F7F9FC]"
            >
              <Menu className="w-4 h-4" />
            </button>
            <div className="min-w-0">
              <h1 className="text-[15px] font-bold text-[#172033] truncate">
                {activeHeader.title}
              </h1>
              <p className="text-xs text-[#64748B] truncate hidden sm:block">
                {activeHeader.subtitle}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            {/* Global Search */}
            <div className="relative hidden md:block w-64 lg:w-72">
              <Search className="w-4 h-4 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={globalSearchQuery}
                onFocus={() => setSearchFocused(true)}
                onBlur={() => setTimeout(() => setSearchFocused(false), 180)}
                onChange={(e) => setGlobalSearchQuery(e.target.value)}
                placeholder="Search invoices, parties, files..."
                className="w-full pl-9 pr-3 py-1.5 rounded-xl border border-[#E2E8F0] bg-[#F7F9FC] text-xs text-[#172033] placeholder:text-[#94A3B8] focus:outline-none focus:bg-white focus:border-[#2563EB]"
              />
              {searchFocused && globalSearchQuery.trim() !== '' && (
                <div className="absolute left-0 right-0 top-10 bg-white border border-[#E2E8F0] rounded-xl shadow-lg p-1.5 z-50">
                  {searchResults.length === 0 ? (
                    <div className="px-3 py-3 text-xs text-[#64748B]">
                      No matching stored records found.
                    </div>
                  ) : (
                    searchResults.map((res) => (
                      <button
                        key={res.id}
                        type="button"
                        onMouseDown={() => {
                          setActiveModule(res.module);
                          setGlobalSearchQuery('');
                        }}
                        className="w-full text-left px-3 py-2 rounded-lg hover:bg-[#EFF6FF] transition-colors cursor-pointer"
                      >
                        <div className="text-xs font-semibold text-[#172033] truncate">{res.title}</div>
                        <div className="text-[11px] text-[#64748B] capitalize">{res.meta}</div>
                      </button>
                    ))
                  )}
                </div>
              )}
            </div>

            {/* Date */}
            <div className="hidden xl:flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#F7F9FC] border border-[#E2E8F0] text-xs text-[#475569] tabular-nums">
              <Calendar className="w-3.5 h-3.5 text-[#2563EB]" />
              <span>{todayFormatted}</span>
            </div>

            {/* Operational Alerts */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setAlertsOpen((v) => !v);
                  setQuickOpen(false);
                  setProfileOpen(false);
                }}
                className="relative p-2 rounded-xl border border-[#E2E8F0] bg-white hover:bg-[#F7F9FC] text-[#475569] cursor-pointer"
                title="Workspace alerts"
              >
                <Bell className="w-4 h-4" />
                {operationalAlerts.length > 0 && (
                  <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-[#2563EB] text-white text-[10px] font-bold flex items-center justify-center">
                    {operationalAlerts.length}
                  </span>
                )}
              </button>

              {alertsOpen && (
                <div className="absolute right-0 mt-2 w-80 bg-white border border-[#E2E8F0] rounded-xl shadow-lg p-3 z-50 space-y-2">
                  <div className="flex items-center justify-between border-b border-[#E2E8F0] pb-2">
                    <span className="text-xs font-bold text-[#172033]">Workspace Alerts</span>
                    <span className="text-[11px] text-[#64748B]">
                      {operationalAlerts.length} active
                    </span>
                  </div>
                  {operationalAlerts.length === 0 ? (
                    <p className="text-xs text-[#64748B] py-2">
                      No pending alerts right now. Operational alerts appear automatically from overdue invoices, low inventory, unmatched bank rows, or pending backups.
                    </p>
                  ) : (
                    operationalAlerts.map((alert) => (
                      <button
                        key={alert.id}
                        type="button"
                        onClick={() => {
                          setActiveModule(alert.module);
                          setAlertsOpen(false);
                        }}
                        className="w-full text-left p-2.5 rounded-lg bg-[#EFF6FF] hover:bg-[#DBEAFE] text-xs text-[#172554] flex items-start gap-2 cursor-pointer"
                      >
                        <AlertTriangle className="w-3.5 h-3.5 text-[#2563EB] shrink-0 mt-0.5" />
                        <span>{alert.label}</span>
                      </button>
                    ))
                  )}
                </div>
              )}
            </div>

            {/* Quick Action */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setQuickOpen((v) => !v);
                  setAlertsOpen(false);
                  setProfileOpen(false);
                }}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold transition-colors cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Quick Action</span>
                <ChevronDown className="w-3.5 h-3.5" />
              </button>

              {quickOpen && (
                <div className="absolute right-0 mt-2 w-56 bg-white border border-[#E2E8F0] rounded-xl shadow-lg p-1.5 z-50">
                  {[
                    { label: 'Upload Financial Document', module: 'documents' as ModuleId },
                    { label: 'Create Sales Invoice', module: 'sales' as ModuleId },
                    { label: 'Record Purchase Bill', module: 'purchases' as ModuleId },
                    { label: 'Log Business Expense', module: 'expenses' as ModuleId },
                    { label: 'Add Customer / Vendor', module: 'parties' as ModuleId },
                    { label: 'Reconcile Bank / Register', module: 'reconciliation' as ModuleId },
                    { label: 'Export Full ZIP Backup', module: 'settings' as ModuleId },
                  ].map((action) => (
                    <button
                      key={action.label}
                      type="button"
                      onClick={() => {
                        setActiveModule(action.module);
                        setQuickOpen(false);
                      }}
                      className="w-full text-left px-3 py-2 rounded-lg text-xs font-medium text-[#172033] hover:bg-[#EFF6FF] hover:text-[#2563EB] cursor-pointer"
                    >
                      {action.label}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Workspace Menu Dropdown */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setProfileOpen((v) => !v);
                  setQuickOpen(false);
                  setAlertsOpen(false);
                }}
                className="flex items-center gap-2 pl-1.5 pr-2.5 py-1 rounded-xl border border-[#E2E8F0] bg-white hover:bg-[#F7F9FC] cursor-pointer"
              >
                <div className="w-6 h-6 rounded-md bg-[#DBEAFE] text-[#172554] text-[11px] font-bold flex items-center justify-center">
                  {workspaceInitials}
                </div>
                <ChevronDown className="w-3.5 h-3.5 text-[#64748B]" />
              </button>

              {profileOpen && (
                <div className="absolute right-0 mt-2 w-64 bg-white border border-[#E2E8F0] rounded-xl shadow-lg p-2 z-50">
                  <div className="px-2.5 py-2 border-b border-[#E2E8F0]">
                    <div className="text-xs font-bold text-[#172033] truncate">
                      {workspaceProfile?.displayName || 'Local Workspace'}
                    </div>
                    <div className="text-[11px] text-[#64748B] truncate">
                      {activeOrg?.name} • IndexedDB
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      handleQuickBackup();
                      setProfileOpen(false);
                    }}
                    className="w-full text-left px-2.5 py-2 mt-1 rounded-lg text-xs font-medium text-[#2563EB] hover:bg-[#EFF6FF] flex items-center gap-2 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Export Full ZIP Backup</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveModule('settings');
                      setProfileOpen(false);
                    }}
                    className="w-full text-left px-2.5 py-2 rounded-lg text-xs font-medium text-[#172033] hover:bg-[#EFF6FF] flex items-center gap-2 cursor-pointer"
                  >
                    <Settings className="w-3.5 h-3.5 text-[#64748B]" />
                    <span>Organisation &amp; Backups</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>

        {/* Browser Storage Backup Reminder Banner */}
        {backupReminderDue && (
          <div className="bg-amber-50 border-b border-amber-200 px-4 lg:px-6 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-900">
            <div className="flex items-center gap-2 min-w-0">
              <Archive className="w-4 h-4 text-amber-600 shrink-0" />
              <span>
                <strong>Local Browser Storage Notice:</strong> Your invoices and documents are stored in browser IndexedDB. Export a ZIP backup regularly so clearing browser data never causes data loss.
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={exportingBackup}
                onClick={handleQuickBackup}
                className="px-3 py-1 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-semibold cursor-pointer disabled:opacity-50"
              >
                {exportingBackup ? 'Creating ZIP...' : 'Export Backup Now'}
              </button>
              <button
                type="button"
                onClick={() => dismissBackupReminder()}
                className="px-2 py-1 rounded-lg border border-amber-300 text-amber-800 hover:bg-amber-100/70 cursor-pointer"
              >
                Remind Later
              </button>
            </div>
          </div>
        )}

        {/* Main Workspace Body */}
        <main className="flex-1 p-4 lg:p-6 max-w-[1440px] w-full mx-auto">{children}</main>
      </div>
    </div>
  );
};
