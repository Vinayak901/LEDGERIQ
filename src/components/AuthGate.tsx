import React, { useRef, useState } from 'react';
import {
  AlertCircle,
  ArchiveRestore,
  ArrowRight,
  Building2,
  CheckCircle2,
  Database,
  FileSpreadsheet,
  HardDrive,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import { useFinance } from '../context/FinanceContext';
import { inspectBackupZip, InspectedBackupResult } from '../services/backupService';
import { isValidGstinFormat } from '../utils/validation';

export const LedgeriqLogo: React.FC<{ compact?: boolean }> = ({ compact }) => (
  <div className="flex items-center gap-2.5 select-none">
    <div className="w-9 h-9 rounded-xl bg-[#2563EB] flex items-center justify-center shadow-xs shrink-0">
      <svg viewBox="0 0 24 24" className="w-5 h-5 text-white" fill="none" stroke="currentColor" strokeWidth="2.1">
        <path strokeLinecap="round" strokeLinejoin="round" d="M4 5.5A1.5 1.5 0 0 1 5.5 4h7.5v16H5.5A1.5 1.5 0 0 1 4 18.5v-13Z" />
        <path strokeLinecap="round" strokeLinejoin="round" d="M13 8h5.5A1.5 1.5 0 0 1 20 9.5v9A1.5 1.5 0 0 1 18.5 20H13V8Z" />
        <path strokeLinecap="round" strokeLinejoin="round" d="M7 9h3M7 13h3M15.5 13h2" />
      </svg>
    </div>
    {!compact && (
      <div>
        <div className="text-[15px] font-bold tracking-tight text-[#172033] leading-none">
          LEDGER<span className="text-[#2563EB]">IQ</span>
        </div>
        <div className="text-[10.5px] font-medium text-[#64748B] tracking-wide mt-0.5">
          Accounting. Automation. Intelligence.
        </div>
      </div>
    )}
  </div>
);

export const AuthGate: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const {
    workspaceReady,
    activeOrg,
    loadingWorkspace,
    createOrganisation,
    restoreBackupZip,
  } = useFinance();

  const restoreInputRef = useRef<HTMLInputElement | null>(null);
  const [orgName, setOrgName] = useState('');
  const [gstin, setGstin] = useState('');
  const [address, setAddress] = useState('');
  const [stateCode, setStateCode] = useState('');
  const [financialYear, setFinancialYear] = useState('FY 2025-26');
  const [creatingOrg, setCreatingOrg] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [restoreFile, setRestoreFile] = useState<File | null>(null);
  const [restoreInspection, setRestoreInspection] = useState<InspectedBackupResult | null>(null);
  const [restoring, setRestoring] = useState(false);

  if (!workspaceReady || (loadingWorkspace && !activeOrg)) {
    return (
      <div className="min-h-screen bg-[#F7F9FC] flex items-center justify-center p-6">
        <div className="bg-white border border-[#E2E8F0] rounded-2xl p-8 w-full max-w-md text-center shadow-xs">
          <div className="flex justify-center mb-5">
            <LedgeriqLogo />
          </div>
          <div className="w-8 h-8 border-2 border-[#DBEAFE] border-t-[#2563EB] rounded-full animate-spin mx-auto mb-3" />
          <p className="text-sm font-medium text-[#172033]">Opening your local accounting workspace</p>
          <p className="text-xs text-[#64748B] mt-1">Loading IndexedDB document archive and ledger stores...</p>
        </div>
      </div>
    );
  }

  // First-time Organisation Onboarding (or Restore from ZIP Backup)
  if (!activeOrg) {
    const handleCreateOrg = async (e: React.FormEvent) => {
      e.preventDefault();
      setFormError(null);
      if (orgName.trim().length < 2) {
        setFormError('Enter your company or workspace name (at least 2 characters).');
        return;
      }
      if (gstin.trim() && !isValidGstinFormat(gstin)) {
        setFormError('GSTIN must match the standard 15-character Indian GSTIN format (e.g., 27AABCU9603R1ZM).');
        return;
      }
      if (stateCode.trim() && !/^\d{2}$/.test(stateCode.trim())) {
        setFormError('State code must be a 2-digit number (e.g., 27 for Maharashtra).');
        return;
      }

      setCreatingOrg(true);
      try {
        await createOrganisation({
          name: orgName.trim(),
          gstin: gstin.trim() || undefined,
          address: address.trim() || undefined,
          stateCode: stateCode.trim() || undefined,
          financialYear: financialYear.trim() || 'FY 2025-26',
        });
      } catch (err) {
        setFormError(err instanceof Error ? err.message : 'Unable to create organisation.');
      } finally {
        setCreatingOrg(false);
      }
    };

    const handleInspectZip = async (file: File | null) => {
      setFormError(null);
      setRestoreFile(file);
      setRestoreInspection(null);
      if (!file) return;
      const result = await inspectBackupZip(file);
      setRestoreInspection(result);
      if (!result.valid) {
        setFormError(result.errors.join(' '));
      }
    };

    const handleConfirmRestore = async () => {
      if (!restoreFile || !restoreInspection?.valid) return;
      setRestoring(true);
      setFormError(null);
      try {
        await restoreBackupZip(restoreFile, 'replace');
      } catch (err) {
        setFormError(err instanceof Error ? err.message : 'Unable to restore backup ZIP.');
      } finally {
        setRestoring(false);
      }
    };

    return (
      <div className="min-h-screen bg-[#F7F9FC] flex flex-col justify-between p-6 lg:p-10">
        <header className="max-w-6xl w-full mx-auto flex items-center justify-between">
          <LedgeriqLogo />
          <div className="flex items-center gap-2 text-xs text-[#64748B]">
            <HardDrive className="w-4 h-4 text-[#2563EB]" />
            <span>Free Browser-Local IndexedDB Workspace</span>
          </div>
        </header>

        <main className="max-w-5xl w-full mx-auto my-8 grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          <div className="lg:col-span-6 space-y-5">
            <div className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#2563EB]">
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>100% Free Local Accounting &amp; Document Storage</span>
            </div>
            <h1 className="text-3xl font-bold text-[#172033] tracking-tight leading-[1.18]">
              Structured GST accounting and document storage right in your browser.
            </h1>
            <p className="text-sm text-[#64748B] leading-relaxed">
              LEDGERIQ runs completely inside your browser using IndexedDB, PDF.js, SheetJS, and ZIP backups — zero paid cloud subscriptions, zero forced sign-in, and zero preloaded mock data.
            </p>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
              {[
                {
                  icon: Database,
                  title: 'Persistent IndexedDB Archive',
                  desc: 'Original PDFs, Excel/CSV sheets, images, invoices, and ledgers survive browser reloads.',
                },
                {
                  icon: FileSpreadsheet,
                  title: 'Client-Side PDF & Sheet Engine',
                  desc: 'Extract invoice details, line items, and reconciliations locally without external uploads.',
                },
              ].map((feat) => (
                <div
                  key={feat.title}
                  className="bg-white border border-[#E2E8F0] rounded-xl p-4 flex items-start gap-3"
                >
                  <div className="w-8 h-8 rounded-lg bg-[#EFF6FF] text-[#2563EB] flex items-center justify-center shrink-0">
                    <feat.icon className="w-4 h-4" />
                  </div>
                  <div>
                    <h3 className="text-xs font-semibold text-[#172033]">{feat.title}</h3>
                    <p className="text-xs text-[#64748B] mt-0.5 leading-relaxed">{feat.desc}</p>
                  </div>
                </div>
              ))}
            </div>

            {/* Restore Existing ZIP Backup */}
            <div className="bg-white border border-[#E2E8F0] rounded-2xl p-5 space-y-3">
              <div className="flex items-center gap-2">
                <ArchiveRestore className="w-4 h-4 text-[#2563EB]" />
                <h2 className="text-xs font-bold text-[#172033] uppercase tracking-wider">
                  Have a LEDGERIQ Backup (.zip)?
                </h2>
              </div>
              <p className="text-xs text-[#64748B]">
                Restore your full accounting database and all saved original PDF/Excel/image files from a previous ZIP export.
              </p>

              <label className="flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl border border-dashed border-[#93C5FD] bg-[#EFF6FF]/40 hover:bg-[#EFF6FF] cursor-pointer">
                <div className="flex items-center gap-2 min-w-0">
                  <Upload className="w-4 h-4 text-[#2563EB] shrink-0" />
                  <span className="text-xs text-[#172033] truncate">
                    {restoreFile ? restoreFile.name : 'Choose a LEDGERIQ .zip backup archive'}
                  </span>
                </div>
                <span className="text-[11px] font-semibold text-[#2563EB]">Browse</span>
                <input
                  ref={restoreInputRef}
                  type="file"
                  accept=".zip,application/zip"
                  onChange={(e) => handleInspectZip(e.target.files?.[0] ?? null)}
                  className="hidden"
                />
              </label>

              {restoreInspection?.valid && (
                <div className="p-3 rounded-xl bg-[#EFF6FF] border border-[#BFDBFE] text-xs text-[#172554] space-y-2">
                  <div className="flex items-center gap-1.5 font-semibold">
                    <CheckCircle2 className="w-4 h-4 text-[#2563EB]" />
                    <span>Valid LEDGERIQ Archive Verified</span>
                  </div>
                  <div className="text-[11px] text-[#475569]">
                    {restoreInspection.organisationsCount} organisation(s) • {restoreInspection.documentsCount} file(s) •{' '}
                    {restoreInspection.invoicesCount} invoice(s) • {restoreInspection.customersCount + restoreInspection.suppliersCount} party(s)
                  </div>
                  <button
                    type="button"
                    disabled={restoring}
                    onClick={handleConfirmRestore}
                    className="w-full py-2 px-3 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                  >
                    {restoring ? 'Restoring Backup...' : 'Restore Workspace from Backup'}
                  </button>
                </div>
              )}
            </div>
          </div>

          <div className="lg:col-span-6">
            <div className="bg-white border border-[#E2E8F0] rounded-2xl p-7 shadow-xs">
              <div className="flex items-center gap-3 mb-5">
                <div className="w-10 h-10 rounded-xl bg-[#EFF6FF] text-[#2563EB] flex items-center justify-center">
                  <Building2 className="w-5 h-5" />
                </div>
                <div>
                  <h2 className="text-lg font-bold text-[#172033]">Set Up Local Organisation Workspace</h2>
                  <p className="text-xs text-[#64748B]">
                    Starts completely empty — only your uploaded documents and entered records appear.
                  </p>
                </div>
              </div>

              <form onSubmit={handleCreateOrg} className="space-y-4">
                {formError && (
                  <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700 flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{formError}</span>
                  </div>
                )}

                <div>
                  <label className="block text-xs font-semibold text-[#172033] mb-1.5">
                    Organisation / Business Name <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    value={orgName}
                    onChange={(e) => setOrgName(e.target.value)}
                    placeholder="e.g., Acme Precision Engineering Pvt Ltd"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-[#E2E8F0] text-sm text-[#172033] focus:outline-none focus:border-[#2563EB]"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-semibold text-[#172033] mb-1.5">
                      GSTIN (Optional)
                    </label>
                    <input
                      type="text"
                      maxLength={15}
                      value={gstin}
                      onChange={(e) => {
                        const val = e.target.value.toUpperCase();
                        setGstin(val);
                        if (/^\d{2}/.test(val) && !stateCode) {
                          setStateCode(val.slice(0, 2));
                        }
                      }}
                      placeholder="27AABCU9603R1ZM"
                      className="w-full px-3.5 py-2.5 rounded-xl border border-[#E2E8F0] text-sm uppercase font-mono text-[#172033] focus:outline-none focus:border-[#2563EB]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#172033] mb-1.5">
                      State Code
                    </label>
                    <input
                      type="text"
                      maxLength={2}
                      value={stateCode}
                      onChange={(e) => setStateCode(e.target.value.replace(/\D/g, '').slice(0, 2))}
                      placeholder="27"
                      className="w-full px-3.5 py-2.5 rounded-xl border border-[#E2E8F0] text-sm font-mono text-[#172033] focus:outline-none focus:border-[#2563EB]"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div>
                    <label className="block text-xs font-semibold text-[#172033] mb-1.5">
                      Financial Year
                    </label>
                    <select
                      value={financialYear}
                      onChange={(e) => setFinancialYear(e.target.value)}
                      className="w-full px-3.5 py-2.5 rounded-xl border border-[#E2E8F0] text-sm text-[#172033] bg-white focus:outline-none focus:border-[#2563EB]"
                    >
                      <option value="FY 2024-25">FY 2024-25</option>
                      <option value="FY 2025-26">FY 2025-26</option>
                      <option value="FY 2026-27">FY 2026-27</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#172033] mb-1.5">
                      Registered Address (Optional)
                    </label>
                    <input
                      type="text"
                      value={address}
                      onChange={(e) => setAddress(e.target.value)}
                      placeholder="City, State"
                      className="w-full px-3.5 py-2.5 rounded-xl border border-[#E2E8F0] text-sm text-[#172033] focus:outline-none focus:border-[#2563EB]"
                    />
                  </div>
                </div>

                <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-[11px] text-amber-900 leading-relaxed">
                  <strong>Browser Storage Notice:</strong> All records and documents are saved locally in your browser&apos;s IndexedDB. Clearing browser site data will remove local records unless you export a ZIP backup.
                </div>

                <button
                  type="submit"
                  disabled={creatingOrg}
                  className="w-full py-3 px-4 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-50 text-white font-semibold text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer"
                >
                  <span>{creatingOrg ? 'Creating workspace...' : 'Create Local Organisation Workspace'}</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </form>
            </div>
          </div>
        </main>

        <footer className="max-w-6xl w-full mx-auto flex flex-wrap items-center justify-between gap-2 text-xs text-[#64748B] border-t border-[#E2E8F0] pt-4">
          <span>LEDGERIQ — Accounting. Automation. Intelligence.</span>
          <span>INR Ledger • GST Analytics • IndexedDB Browser Persistence</span>
        </footer>
      </div>
    );
  }

  return <>{children}</>;
};
