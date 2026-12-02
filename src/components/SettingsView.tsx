import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Archive,
  Building2,
  CheckCircle2,
  Download,
  FileArchive,
  HardDrive,
  Image as ImageIcon,
  Plus,
  Upload,
} from 'lucide-react';
import ledgeriqLogoImg from '../assets/images/ledgeriq_logo_1796226514430.jpg';
import { useFinance } from '../context/FinanceContext';
import { inspectBackupZip, InspectedBackupResult } from '../services/backupService';
import { downloadCsvFile, formatDisplayDate } from '../utils/formatters';
import { isValidGstinFormat } from '../utils/validation';

const LEDGERIQ_ICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128" width="1024" height="1024">
  <rect width="128" height="128" rx="28" fill="#2563EB"/>
  <g transform="translate(24 24) scale(3.3333)" fill="none" stroke="#FFFFFF" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">
    <path d="M4 5.5A1.5 1.5 0 0 1 5.5 4h7.5v16H5.5A1.5 1.5 0 0 1 4 18.5v-13Z"/>
    <path d="M13 8h5.5A1.5 1.5 0 0 1 20 9.5v9A1.5 1.5 0 0 1 18.5 20H13V8Z"/>
    <path d="M7 9h3M7 13h3M15.5 13h2"/>
  </g>
</svg>`;

export const SettingsView: React.FC = () => {
  const {
    workspaceProfile,
    updateWorkspaceProfile,
    setAiConsentAccepted,
    activeOrg,
    organisations,
    selectOrganisation,
    orgRole,
    activityLogs,
    updateOrganisation,
    createOrganisation,
    exportBackupZip,
    restoreBackupZip,
    wipeOrganisationData,
  } = useFinance();

  const triggerBlobDownload = (blob: Blob, fileName: string) => {
    const url = URL.createObjectURL(blob);
    try {
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    } finally {
      URL.revokeObjectURL(url);
    }
  };

  const handleDownloadLogoPhoto = async () => {
    const res = await fetch(ledgeriqLogoImg);
    const blob = await res.blob();
    triggerBlobDownload(blob, 'ledgeriq-logo.jpg');
  };

  const handleDownloadLogoSvg = () => {
    const blob = new Blob([LEDGERIQ_ICON_SVG], { type: 'image/svg+xml;charset=utf-8' });
    triggerBlobDownload(blob, 'ledgeriq-icon.svg');
  };

  const handleDownloadLogoPng = () => {
    const svgBlob = new Blob([LEDGERIQ_ICON_SVG], { type: 'image/svg+xml;charset=utf-8' });
    const svgUrl = URL.createObjectURL(svgBlob);
    const img = new Image();
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = 1024;
        canvas.height = 1024;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(img, 0, 0, 1024, 1024);
          canvas.toBlob((pngBlob) => {
            if (pngBlob) triggerBlobDownload(pngBlob, 'ledgeriq-icon-1024.png');
          }, 'image/png');
        }
      } finally {
        URL.revokeObjectURL(svgUrl);
      }
    };
    img.onerror = () => URL.revokeObjectURL(svgUrl);
    img.src = svgUrl;
  };

  const [orgForm, setOrgForm] = useState({
    name: activeOrg?.name ?? '',
    gstin: activeOrg?.gstin ?? '',
    address: activeOrg?.address ?? '',
    stateCode: activeOrg?.stateCode ?? '',
    financialYear: activeOrg?.financialYear ?? 'FY 2025-26',
    arithmeticTolerance: String(activeOrg?.arithmeticTolerance ?? 1),
    dateWindowDays: String(activeOrg?.dateWindowDays ?? 2),
  });

  useEffect(() => {
    setOrgForm({
      name: activeOrg?.name ?? '',
      gstin: activeOrg?.gstin ?? '',
      address: activeOrg?.address ?? '',
      stateCode: activeOrg?.stateCode ?? '',
      financialYear: activeOrg?.financialYear ?? 'FY 2025-26',
      arithmeticTolerance: String(activeOrg?.arithmeticTolerance ?? 1),
      dateWindowDays: String(activeOrg?.dateWindowDays ?? 2),
    });
  }, [activeOrg]);

  const [profileName, setProfileName] = useState(workspaceProfile?.displayName ?? 'Local Workspace');
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [newOrgName, setNewOrgName] = useState('');

  // ZIP Backup & Restore state
  const restoreInputRef = useRef<HTMLInputElement | null>(null);
  const [exportingZip, setExportingZip] = useState(false);
  const [restoreFile, setRestoreFile] = useState<File | null>(null);
  const [restoreInspection, setRestoreInspection] = useState<InspectedBackupResult | null>(null);
  const [restoreMode, setRestoreMode] = useState<'replace' | 'merge'>('replace');
  const [showRestoreModal, setShowRestoreModal] = useState(false);
  const [restoringZip, setRestoringZip] = useState(false);

  // Wipe workspace confirmation
  const [wipeConfirmText, setWipeConfirmText] = useState('');
  const [showWipeModal, setShowWipeModal] = useState(false);
  const [wiping, setWiping] = useState(false);

  const handleSaveOrg = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setStatusMsg(null);
    if (!orgForm.name.trim()) {
      setErrorMsg('Organisation name is required.');
      return;
    }
    if (!isValidGstinFormat(orgForm.gstin)) {
      setErrorMsg('GSTIN must match the 15-character Indian GSTIN format.');
      return;
    }
    setSaving(true);
    try {
      await updateOrganisation({
        name: orgForm.name.trim(),
        gstin: orgForm.gstin.trim() || undefined,
        address: orgForm.address.trim() || undefined,
        stateCode: orgForm.stateCode.trim() || undefined,
        financialYear: orgForm.financialYear,
        arithmeticTolerance: Number(orgForm.arithmeticTolerance) || 0,
        dateWindowDays: Number(orgForm.dateWindowDays) || 0,
      });
      setStatusMsg('Organisation settings saved to IndexedDB.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to save settings.');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveProfileName = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profileName.trim()) return;
    setSaving(true);
    setErrorMsg(null);
    try {
      await updateWorkspaceProfile({ displayName: profileName.trim() });
      setStatusMsg('Local workspace profile updated.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to update workspace profile.');
    } finally {
      setSaving(false);
    }
  };

  const handleCreateAnotherOrg = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newOrgName.trim().length < 2) return;
    setSaving(true);
    setErrorMsg(null);
    try {
      await createOrganisation({ name: newOrgName.trim() });
      setNewOrgName('');
      setStatusMsg('Created and switched to new local organisation workspace.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to create organisation.');
    } finally {
      setSaving(false);
    }
  };

  const handleExportZip = async () => {
    setErrorMsg(null);
    setStatusMsg(null);
    setExportingZip(true);
    try {
      const manifest = await exportBackupZip();
      setStatusMsg(
        `Exported ZIP archive (${manifest.counts.documents} files, ${manifest.counts.invoices} invoices/bills, ${manifest.counts.customers + manifest.counts.suppliers} parties).`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to export workspace backup ZIP.');
    } finally {
      setExportingZip(false);
    }
  };

  const handleSelectBackupZip = async (file: File | null) => {
    setErrorMsg(null);
    setStatusMsg(null);
    setRestoreFile(null);
    setRestoreInspection(null);
    if (!file) return;
    try {
      const inspected = await inspectBackupZip(file);
      setRestoreFile(file);
      setRestoreInspection(inspected);
      if (!inspected.valid) {
        setErrorMsg(inspected.errors.join(' '));
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to inspect backup archive.');
    }
  };

  const handleConfirmRestore = async () => {
    if (!restoreFile || !restoreInspection?.valid) return;
    setRestoringZip(true);
    setErrorMsg(null);
    try {
      const restored = await restoreBackupZip(restoreFile, restoreMode);
      setShowRestoreModal(false);
      setRestoreFile(null);
      setRestoreInspection(null);
      if (restoreInputRef.current) restoreInputRef.current.value = '';
      setStatusMsg(
        `Restored workspace from ZIP (${restored.documentsCount} documents, ${restored.invoicesCount} invoices/bills, ${restored.organisationsCount} organisation(s)).`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to restore ZIP backup.');
    } finally {
      setRestoringZip(false);
    }
  };

  const handleWipeWorkspace = async () => {
    if (wipeConfirmText !== 'DELETE') return;
    setWiping(true);
    setErrorMsg(null);
    try {
      await wipeOrganisationData();
      setWipeConfirmText('');
      setShowWipeModal(false);
      setStatusMsg('All financial records and uploaded files in this workspace have been deleted from IndexedDB.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to wipe workspace data.');
    } finally {
      setWiping(false);
    }
  };

  return (
    <div className="space-y-6">
      {statusMsg && (
        <div className="p-3.5 rounded-xl bg-[#EFF6FF] border border-[#BFDBFE] text-xs text-[#172554] flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-[#2563EB] shrink-0" />
          <span>{statusMsg}</span>
        </div>
      )}
      {errorMsg && (
        <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Confirm Restore Modal */}
      {showRestoreModal && restoreInspection && (
        <div className="fixed inset-0 z-50 bg-[#0F172A]/40 flex items-center justify-center p-4">
          <div className="bg-white border border-[#E2E8F0] rounded-2xl max-w-md w-full p-5 space-y-4 shadow-xl">
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-xl bg-[#EFF6FF] text-[#2563EB] flex items-center justify-center shrink-0">
                <FileArchive className="w-4 h-4" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-[#172033]">
                  Confirm Backup Restore ({restoreMode === 'replace' ? 'Replace All Data' : 'Merge Records'})
                </h3>
                <p className="text-xs text-[#64748B] mt-1">
                  {restoreMode === 'replace'
                    ? 'Replacing will clear all current IndexedDB records and files before restoring the archive.'
                    : 'Merging will add and update matching IDs from the backup archive while preserving other local entries.'}
                </p>
                <div className="mt-2 p-2.5 rounded-xl bg-[#F7F9FC] border border-[#E2E8F0] text-[11px] text-[#172033] tabular-nums">
                  {restoreInspection.documentsCount} documents • {restoreInspection.invoicesCount} invoices •{' '}
                  {restoreInspection.customersCount + restoreInspection.suppliersCount} parties •{' '}
                  {restoreInspection.transactionsCount} transactions
                </div>
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={restoringZip}
                onClick={() => setShowRestoreModal(false)}
                className="px-3.5 py-2 rounded-xl border border-[#E2E8F0] text-xs font-semibold text-[#172033] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={restoringZip}
                onClick={handleConfirmRestore}
                className="px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
              >
                {restoringZip ? 'Restoring...' : 'Confirm Restore'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirm Wipe Modal */}
      {showWipeModal && (
        <div className="fixed inset-0 z-50 bg-[#0F172A]/40 flex items-center justify-center p-4">
          <div className="bg-white border border-[#E2E8F0] rounded-2xl max-w-md w-full p-5 space-y-4 shadow-xl">
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-xl bg-red-50 text-red-600 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-4 h-4" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-[#172033]">Permanently Wipe Workspace?</h3>
                <p className="text-xs text-[#64748B] mt-1">
                  All invoices, bills, parties, expenses, bank transactions, reconciliations, and original files for{' '}
                  <strong>{activeOrg?.name}</strong> will be deleted from IndexedDB. Export a ZIP backup first if needed.
                </p>
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={wiping}
                onClick={() => setShowWipeModal(false)}
                className="px-3.5 py-2 rounded-xl border border-[#E2E8F0] text-xs font-semibold text-[#172033] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={wiping}
                onClick={handleWipeWorkspace}
                className="px-4 py-2 rounded-xl bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
              >
                {wiping ? 'Deleting...' : 'Confirm Wipe'}
              </button>
            </div>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Organisation Profile */}
        <form onSubmit={handleSaveOrg} className="lg:col-span-7 bg-white border border-[#E2E8F0] rounded-2xl p-5 space-y-4">
          <div className="flex items-center gap-2 border-b border-[#E2E8F0] pb-3">
            <Building2 className="w-4 h-4 text-[#2563EB]" />
            <h3 className="text-sm font-bold text-[#172033]">Organisation Settings</h3>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div className="sm:col-span-2">
              <label className="block text-[11px] font-semibold text-[#172033] mb-1">Organisation Name *</label>
              <input
                type="text"
                required
                disabled={orgRole !== 'admin'}
                value={orgForm.name}
                onChange={(e) => setOrgForm((f) => ({ ...f, name: e.target.value }))}
                className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs disabled:bg-[#F7F9FC]"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[#172033] mb-1">GSTIN</label>
              <input
                type="text"
                maxLength={15}
                disabled={orgRole !== 'admin'}
                value={orgForm.gstin}
                onChange={(e) => setOrgForm((f) => ({ ...f, gstin: e.target.value.toUpperCase() }))}
                className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs font-mono uppercase disabled:bg-[#F7F9FC]"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[#172033] mb-1">Financial Year</label>
              <select
                disabled={orgRole !== 'admin'}
                value={orgForm.financialYear}
                onChange={(e) => setOrgForm((f) => ({ ...f, financialYear: e.target.value }))}
                className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs bg-white disabled:bg-[#F7F9FC]"
              >
                <option value="FY 2024-25">FY 2024-25</option>
                <option value="FY 2025-26">FY 2025-26</option>
                <option value="FY 2026-27">FY 2026-27</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[#172033] mb-1">State Code</label>
              <input
                type="text"
                maxLength={2}
                disabled={orgRole !== 'admin'}
                value={orgForm.stateCode}
                onChange={(e) => setOrgForm((f) => ({ ...f, stateCode: e.target.value.replace(/\D/g, '').slice(0, 2) }))}
                className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs font-mono disabled:bg-[#F7F9FC]"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[#172033] mb-1">Address</label>
              <input
                type="text"
                disabled={orgRole !== 'admin'}
                value={orgForm.address}
                onChange={(e) => setOrgForm((f) => ({ ...f, address: e.target.value }))}
                className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs disabled:bg-[#F7F9FC]"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[#172033] mb-1">
                Reconciliation Tolerance (₹)
              </label>
              <input
                type="number"
                step="0.5"
                min="0"
                max="1000"
                disabled={orgRole !== 'admin'}
                value={orgForm.arithmeticTolerance}
                onChange={(e) => setOrgForm((f) => ({ ...f, arithmeticTolerance: e.target.value }))}
                className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs tabular-nums disabled:bg-[#F7F9FC]"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[#172033] mb-1">
                Date Window Tolerance (Days)
              </label>
              <input
                type="number"
                min="0"
                max="60"
                disabled={orgRole !== 'admin'}
                value={orgForm.dateWindowDays}
                onChange={(e) => setOrgForm((f) => ({ ...f, dateWindowDays: e.target.value }))}
                className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs tabular-nums disabled:bg-[#F7F9FC]"
              />
            </div>
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold cursor-pointer"
            >
              {saving ? 'Saving...' : 'Save Organisation Settings'}
            </button>
          </div>
        </form>

        {/* Local Workspace Profile & Organisations */}
        <div className="lg:col-span-5 space-y-5">
          <div className="bg-white border border-[#E2E8F0] rounded-2xl p-5 space-y-3">
            <div className="flex items-center gap-2">
              <HardDrive className="w-4 h-4 text-[#2563EB]" />
              <h3 className="text-sm font-bold text-[#172033]">Local Storage &amp; Profile</h3>
            </div>
            <p className="text-xs text-[#64748B]">
              All documents and ledgers are stored locally in browser IndexedDB (<span className="font-mono">LedgerIQ_IndexedDB</span>) with zero cloud subscription required.
            </p>

            <form onSubmit={handleSaveProfileName} className="flex gap-2">
              <input
                type="text"
                value={profileName}
                onChange={(e) => setProfileName(e.target.value)}
                placeholder="Workspace owner name"
                className="flex-1 px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs"
              />
              <button
                type="submit"
                disabled={saving}
                className="px-3.5 py-2 rounded-xl border border-[#E2E8F0] hover:bg-[#F7F9FC] text-xs font-semibold text-[#172033] cursor-pointer"
              >
                Update
              </button>
            </form>

            <label className="flex items-start gap-2.5 p-3 rounded-xl bg-[#F7F9FC] border border-[#E2E8F0] text-xs text-[#64748B] cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(workspaceProfile?.aiConsentAccepted)}
                onChange={(e) => setAiConsentAccepted(e.target.checked)}
                className="mt-0.5 rounded border-[#CBD5E1] text-[#2563EB]"
              />
              <span>
                Allow optional text-only ledger analysis in LEDGERIQ Intelligence (uploaded documents always stay strictly in-browser).
              </span>
            </label>
          </div>

          <div className="bg-white border border-[#E2E8F0] rounded-2xl p-5 space-y-3">
            <h3 className="text-sm font-bold text-[#172033]">Organisations ({organisations.length})</h3>
            {organisations.length > 1 && (
              <select
                value={activeOrg?.id ?? ''}
                onChange={(e) => selectOrganisation(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs bg-white"
              >
                {organisations.map((org) => (
                  <option key={org.id} value={org.id}>
                    {org.name} ({org.financialYear})
                  </option>
                ))}
              </select>
            )}
            <form onSubmit={handleCreateAnotherOrg} className="flex gap-2">
              <input
                type="text"
                value={newOrgName}
                onChange={(e) => setNewOrgName(e.target.value)}
                placeholder="New company name..."
                className="flex-1 px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs"
              />
              <button
                type="submit"
                disabled={saving || newOrgName.trim().length < 2}
                className="px-3.5 py-2 rounded-xl bg-[#2563EB] disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Create</span>
              </button>
            </form>
          </div>
        </div>
      </div>

      {/* Backup & Restore (ZIP Archive) */}
      <div className="bg-white border border-[#E2E8F0] rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E8F0] pb-3">
          <div className="flex items-center gap-2">
            <Archive className="w-4 h-4 text-[#2563EB]" />
            <div>
              <h3 className="text-sm font-bold text-[#172033]">Backup &amp; Restore (Portable ZIP Archive)</h3>
              <p className="text-xs text-[#64748B]">
                Packages all IndexedDB records, invoices, parties, transactions, and original PDF/Excel/image files into one ZIP file.
              </p>
            </div>
          </div>
          <div className="text-xs text-[#64748B]">
            Last backup:{' '}
            <strong className="text-[#172033]">
              {workspaceProfile?.lastBackupAt
                ? formatDisplayDate(workspaceProfile.lastBackupAt.slice(0, 10))
                : 'Never backed up'}
            </strong>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          <div className="lg:col-span-5 p-4 rounded-xl bg-[#F7F9FC] border border-[#E2E8F0] space-y-3">
            <div className="text-xs font-bold text-[#172033]">Export Workspace Backup</div>
            <p className="text-xs text-[#64748B]">
              Because IndexedDB lives in your browser profile, exporting a ZIP backup periodically protects your records if you clear site data or switch devices.
            </p>
            <button
              type="button"
              disabled={exportingZip}
              onClick={handleExportZip}
              className="px-4 py-2.5 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-2 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{exportingZip ? 'Generating ZIP...' : 'Export Full Workspace ZIP'}</span>
            </button>
          </div>

          <div className="lg:col-span-7 p-4 rounded-xl bg-[#F7F9FC] border border-[#E2E8F0] space-y-3">
            <div className="text-xs font-bold text-[#172033]">Restore from Backup ZIP</div>
            <div className="flex flex-wrap items-center gap-3">
              <label className="px-3.5 py-2 rounded-xl border border-dashed border-[#93C5FD] bg-white text-xs font-semibold text-[#2563EB] inline-flex items-center gap-1.5 cursor-pointer">
                <Upload className="w-3.5 h-3.5" />
                <span>{restoreFile ? restoreFile.name : 'Choose .zip backup file'}</span>
                <input
                  ref={restoreInputRef}
                  type="file"
                  accept=".zip,application/zip"
                  onChange={(e) => handleSelectBackupZip(e.target.files?.[0] ?? null)}
                  className="hidden"
                />
              </label>

              <select
                value={restoreMode}
                onChange={(e) => setRestoreMode(e.target.value as 'replace' | 'merge')}
                className="px-3 py-2 rounded-xl border border-[#E2E8F0] bg-white text-xs"
              >
                <option value="replace">Replace Current Workspace Data</option>
                <option value="merge">Merge Into Current Workspace</option>
              </select>

              {restoreInspection?.valid && (
                <button
                  type="button"
                  onClick={() => setShowRestoreModal(true)}
                  className="px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold cursor-pointer"
                >
                  Restore Archive
                </button>
              )}
            </div>

            {restoreInspection && restoreInspection.valid && (
              <div className="p-3 rounded-xl bg-[#EFF6FF] border border-[#BFDBFE] text-xs text-[#172554] space-y-1">
                <div className="font-semibold">
                  Verified LEDGERIQ Backup ({restoreInspection.manifest?.exportedAt.slice(0, 10)})
                </div>
                <div className="tabular-nums">
                  {restoreInspection.organisationsCount} organisation(s) • {restoreInspection.documentsCount} files •{' '}
                  {restoreInspection.invoicesCount} invoices/bills •{' '}
                  {restoreInspection.customersCount + restoreInspection.suppliersCount} parties •{' '}
                  {restoreInspection.transactionsCount} transactions
                </div>
                {restoreInspection.warnings.length > 0 && (
                  <div className="text-amber-700">{restoreInspection.warnings.join(' ')}</div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Brand Logo & Downloadable Assets */}
      <div className="bg-white border border-[#E2E8F0] rounded-2xl p-5 space-y-4">
        <div className="flex items-center gap-2 border-b border-[#E2E8F0] pb-3">
          <ImageIcon className="w-4 h-4 text-[#2563EB]" />
          <div>
            <h3 className="text-sm font-bold text-[#172033]">Brand Logo &amp; Downloadable Assets</h3>
            <p className="text-xs text-[#64748B]">
              Download the official LEDGERIQ brand logo photo or vector icon for invoices, letterheads, and presentations.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-5">
          <img
            src={ledgeriqLogoImg}
            alt="LEDGERIQ Official Brand Logo"
            referrerPolicy="no-referrer"
            className="w-28 h-28 rounded-xl border border-[#E2E8F0] object-contain bg-white p-1 shrink-0"
          />
          <div className="space-y-3 flex-1 min-w-[240px]">
            <div className="text-xs text-[#475569]">
              Includes the full LEDGERIQ wordmark logo photo (JPG) as well as high-resolution (1024×1024 PNG) and scalable vector (SVG) app icons.
            </div>
            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={handleDownloadLogoPhoto}
                className="px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Download Logo Photo (JPG)</span>
              </button>
              <button
                type="button"
                onClick={handleDownloadLogoPng}
                className="px-3.5 py-2 rounded-xl border border-[#BFDBFE] bg-[#EFF6FF] hover:bg-[#DBEAFE] text-[#172554] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 text-[#2563EB]" />
                <span>Download Icon (PNG)</span>
              </button>
              <button
                type="button"
                onClick={handleDownloadLogoSvg}
                className="px-3.5 py-2 rounded-xl border border-[#E2E8F0] bg-white hover:bg-[#F7F9FC] text-[#172033] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 text-[#64748B]" />
                <span>Download Vector (SVG)</span>
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Activity & Audit Logs */}
      <div className="bg-white border border-[#E2E8F0] rounded-2xl p-5 space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-bold text-[#172033]">Audit &amp; Activity Logs ({activityLogs.length})</h3>
          {activityLogs.length > 0 && (
            <button
              type="button"
              onClick={() =>
                downloadCsvFile(
                  'ledgeriq-audit-logs.csv',
                  ['Timestamp', 'Action', 'Entity', 'Detail'],
                  activityLogs.map((l) => [
                    l.createdAt ?? '',
                    l.action,
                    l.entityType,
                    l.detail,
                  ])
                )
              }
              className="px-3 py-1.5 rounded-xl border border-[#E2E8F0] text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export Audit CSV</span>
            </button>
          )}
        </div>
        {activityLogs.length === 0 ? (
          <p className="text-xs text-[#64748B]">No audit events recorded yet.</p>
        ) : (
          <div className="max-h-60 overflow-y-auto border border-[#E2E8F0] rounded-xl">
            <table className="w-full text-xs text-left">
              <thead className="bg-[#F7F9FC] text-[#64748B] border-b border-[#E2E8F0] sticky top-0">
                <tr>
                  <th className="px-3 py-2">Date</th>
                  <th className="px-3 py-2">Action</th>
                  <th className="px-3 py-2">Entity</th>
                  <th className="px-3 py-2">Detail</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {activityLogs.map((log) => (
                  <tr key={log.id}>
                    <td className="px-3 py-2 tabular-nums text-[#64748B]">
                      {log.createdAt ? formatDisplayDate(log.createdAt.slice(0, 10)) : 'Recent'}
                    </td>
                    <td className="px-3 py-2 font-mono text-[11px]">{log.action}</td>
                    <td className="px-3 py-2 text-[#475569]">{log.entityType}</td>
                    <td className="px-3 py-2">{log.detail}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Workspace Data Deletion */}
      {orgRole === 'admin' && (
        <div className="bg-white border border-red-200 rounded-2xl p-5 space-y-3">
          <h3 className="text-sm font-bold text-red-700">Delete All Workspace Data</h3>
          <p className="text-xs text-[#64748B]">
            Permanently deletes all invoices, purchase bills, parties, expenses, inventory, bank transactions, reconciliations, audit logs, and stored files for <strong>{activeOrg?.name}</strong> from IndexedDB. Type <span className="font-mono font-bold text-[#172033]">DELETE</span> to enable deletion.
          </p>
          <div className="flex flex-wrap items-center gap-2.5">
            <input
              type="text"
              value={wipeConfirmText}
              onChange={(e) => setWipeConfirmText(e.target.value)}
              placeholder='Type "DELETE"'
              className="px-3 py-2 rounded-xl border border-red-200 text-xs font-mono w-44"
            />
            <button
              type="button"
              disabled={wipeConfirmText !== 'DELETE' || wiping}
              onClick={() => setShowWipeModal(true)}
              className="px-4 py-2 rounded-xl bg-red-600 hover:bg-red-700 disabled:opacity-40 text-white text-xs font-semibold cursor-pointer"
            >
              Permanently Delete Workspace Data
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
