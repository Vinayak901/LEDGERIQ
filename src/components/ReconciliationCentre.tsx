import React, { useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Download,
  FileSpreadsheet,
  FileUp,
  Info,
  Loader2,
  Play,
  Trash2,
} from 'lucide-react';
import { useFinance } from '../context/FinanceContext';
import {
  findDuplicateLocalDocument,
  LocalDocumentError,
  LocalErrorCategory,
  saveLocalDocument,
} from '../services/documentService';
import { UploadDiagnosticsAlert } from './UploadDiagnosticsAlert';
import {
  ReconciliationCategory,
  ReconciliationItem,
  ReconciliationRunSummary,
} from '../types/finance';
import { downloadCsvFile, formatDisplayDate, formatINR } from '../utils/formatters';
import {
  parseBankStatementFile,
  parseRegisterFile,
  reconcileBankWithLedger,
  reconcileRegisters,
} from '../utils/reconciliationEngine';
import { computeBufferSha256, generateSafeId, validateUploadFile } from '../utils/validation';

export const ReconciliationCentre: React.FC = () => {
  const {
    activeOrg,
    orgRole,
    invoices,
    expenses,
    bankTransactions,
    reconciliations,
    createDocumentMetadata,
    importBankTransactions,
    updateBankTransactionMatch,
    deleteBankTransaction,
    saveReconciliationRun,
    loadReconciliationItems,
    deleteReconciliationRun,
  } = useFinance();

  const bankInputRef = useRef<HTMLInputElement | null>(null);
  const fileAInputRef = useRef<HTMLInputElement | null>(null);
  const fileBInputRef = useRef<HTMLInputElement | null>(null);

  const [mode, setMode] = useState<'bank_vs_ledger' | 'registers'>('bank_vs_ledger');
  const [bankFile, setBankFile] = useState<File | null>(null);
  const [fileA, setFileA] = useState<File | null>(null);
  const [fileB, setFileB] = useState<File | null>(null);
  const [running, setRunning] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<number>(0);
  const [uploadStage, setUploadStage] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [errorMeta, setErrorMeta] = useState<{
    code?: string;
    failureCategory?: LocalErrorCategory;
  } | null>(null);

  const [activeRun, setActiveRun] = useState<ReconciliationRunSummary | null>(null);
  const [activeItems, setActiveItems] = useState<ReconciliationItem[]>([]);
  const [catFilter, setCatFilter] = useState<'all' | ReconciliationCategory>('all');

  const handleSelectFile = (
    file: File | null,
    setter: (f: File | null) => void,
    inputRef: React.RefObject<HTMLInputElement | null>
  ) => {
    setError(null);
    setErrorMeta(null);
    setSuccessMsg(null);
    if (!file) {
      setter(null);
      return;
    }
    const validation = validateUploadFile(file);
    if (!validation.valid) {
      setError(validation.error || 'Unsupported file.');
      setter(null);
      if (inputRef.current) inputRef.current.value = '';
      return;
    }
    setter(file);
  };

  const storeFileLocally = async (
    file: File,
    docType: 'bank_statement' | 'purchase_register',
    label: string
  ) => {
    if (!activeOrg) {
      throw new Error('Create or select an organisation workspace first.');
    }
    const validation = validateUploadFile(file);
    if (!validation.valid) throw new Error(validation.error);

    setUploadStage(`Saving ${label} to IndexedDB...`);
    setUploadProgress(15);

    const buf = await file.arrayBuffer();
    const checksum = await computeBufferSha256(buf);
    const existing = await findDuplicateLocalDocument(activeOrg.id, file.name, file.size, checksum);
    if (existing) {
      setUploadProgress(100);
      return existing.id;
    }

    const docId = generateSafeId('doc');
    const saved = await saveLocalDocument({
      file,
      orgId: activeOrg.id,
      docId,
      docType,
      allowDuplicate: true,
      onProgress: (pct) => setUploadProgress(pct),
    });

    await createDocumentMetadata({
      id: docId,
      fileName: saved.fileName,
      mimeType: saved.normalizedMime,
      fileSize: saved.fileSize,
      checksumSha256: saved.checksumSha256,
      storageKey: saved.storageKey,
      docType,
      extractionStatus: 'extracted',
    });
    return docId;
  };

  const handleImportAndReconcileBank = async () => {
    if (!activeOrg) return;
    setError(null);
    setErrorMeta(null);
    setSuccessMsg(null);
    setRunning(true);
    try {
      let currentBankRows = bankTransactions;
      let sourceLabel = 'Stored Bank Transactions';

      if (bankFile) {
        const parsed = await parseBankStatementFile(bankFile);
        if (parsed.length === 0) {
          throw new Error('No transaction rows were detected in the uploaded bank statement.');
        }
        const docId = await storeFileLocally(bankFile, 'bank_statement', bankFile.name);
        setUploadStage('Saving imported transactions to IndexedDB...');
        await importBankTransactions(parsed, {
          sourceFileName: bankFile.name,
          documentId: docId,
        });
        sourceLabel = bankFile.name;
        currentBankRows = parsed.map((r, idx) => ({
          id: `temp-${idx}`,
          orgId: activeOrg.id,
          date: r.date,
          description: r.description,
          reference: r.reference,
          debit: r.debit,
          credit: r.credit,
          balance: r.balance,
          matchStatus: 'unmatched',
        }));
      }

      if (currentBankRows.length === 0) {
        throw new Error('Upload a CSV/Excel bank statement first.');
      }

      setUploadStage('Matching transactions against ledger...');
      const result = reconcileBankWithLedger(currentBankRows, invoices, expenses, {
        amountTolerance: activeOrg.arithmeticTolerance,
        dateWindowDays: Math.max(activeOrg.dateWindowDays, 5),
      });

      const saved = await saveReconciliationRun({
        mode: 'bank_vs_ledger',
        fileAName: 'LEDGERIQ Books (Invoices & Expenses)',
        fileBName: sourceLabel,
        ...result,
      });

      setActiveRun(saved);
      setActiveItems(result.items);
      setCatFilter('all');
      setBankFile(null);
      if (bankInputRef.current) bankInputRef.current.value = '';
      setSuccessMsg(
        `Bank reconciliation saved (${saved.matchedCount} matched out of ${saved.totalInternalRows}).${sourceLabel !== 'Stored Bank Transactions' ? ` "${sourceLabel}" stored in IndexedDB & Document Library.` : ''}`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Bank reconciliation failed.');
      if (err instanceof LocalDocumentError) {
        setErrorMeta({
          code: err.code,
          failureCategory: err.failureCategory,
        });
      }
    } finally {
      setRunning(false);
      setUploadStage(null);
      setUploadProgress(0);
    }
  };

  const handleReconcileRegisters = async () => {
    if (!activeOrg || !fileA || !fileB) {
      setError('Select both File A (Internal Register) and File B (Reference / GSTR-2B Register).');
      return;
    }
    setError(null);
    setErrorMeta(null);
    setSuccessMsg(null);
    setRunning(true);
    try {
      const [rowsA, rowsB] = await Promise.all([parseRegisterFile(fileA), parseRegisterFile(fileB)]);
      await storeFileLocally(fileA, 'purchase_register', fileA.name);
      await storeFileLocally(fileB, 'purchase_register', fileB.name);

      setUploadStage('Comparing registers and saving reconciliation run...');
      const result = reconcileRegisters(rowsA, rowsB, {
        amountTolerance: activeOrg.arithmeticTolerance,
        dateWindowDays: activeOrg.dateWindowDays,
      });

      const saved = await saveReconciliationRun({
        mode: 'registers',
        fileAName: fileA.name,
        fileBName: fileB.name,
        ...result,
      });

      setActiveRun(saved);
      setActiveItems(result.items);
      setCatFilter('all');
      const uploadedNames = `${fileA.name} & ${fileB.name}`;
      setFileA(null);
      setFileB(null);
      if (fileAInputRef.current) fileAInputRef.current.value = '';
      if (fileBInputRef.current) fileBInputRef.current.value = '';
      setSuccessMsg(
        `Saved ${uploadedNames} to IndexedDB & Document Library, and stored reconciliation run (${saved.matchedCount} matched).`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Register reconciliation failed.');
      if (err instanceof LocalDocumentError) {
        setErrorMeta({
          code: err.code,
          failureCategory: err.failureCategory,
        });
      }
    } finally {
      setRunning(false);
      setUploadStage(null);
      setUploadProgress(0);
    }
  };

  const handleInspectRun = async (run: ReconciliationRunSummary) => {
    setActiveRun(run);
    const items = await loadReconciliationItems(run.id);
    setActiveItems(items);
    setCatFilter('all');
  };

  const filteredItems = useMemo(() => {
    if (catFilter === 'all') return activeItems;
    return activeItems.filter((i) => i.category === catFilter);
  }, [activeItems, catFilter]);

  const exportActiveReport = () => {
    if (!activeRun) return;
    downloadCsvFile(
      `ledgeriq-reconciliation-${activeRun.id}.csv`,
      ['Invoice/Ref', 'Party/Description', 'Category', 'Ledger Total', 'Reference Total', 'Amount Variance', 'GST Variance', 'Explanation'],
      filteredItems.map((item) => [
        item.invoiceNumber,
        item.supplierName,
        item.category,
        item.internalRow?.totalAmount ?? '',
        item.referenceRow?.totalAmount ?? '',
        item.amountVariance,
        item.gstVariance,
        item.explanation,
      ])
    );
  };

  return (
    <div className="space-y-5">
      <div className="bg-[#EFF6FF] border border-[#BFDBFE] rounded-2xl p-4 flex items-start gap-3 text-xs text-[#172554]">
        <Info className="w-4 h-4 text-[#2563EB] shrink-0 mt-0.5" />
        <div>
          <strong>File-Based Bank &amp; Register Reconciliation:</strong> Upload CSV or Excel (.xlsx/.xls) bank statements and purchase/GSTR-2B registers. Files are stored locally in browser IndexedDB and compared deterministically against your records.
        </div>
      </div>

      {/* Mode Selector */}
      <div className="bg-white border border-[#E2E8F0] rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-center gap-2 border-b border-[#E2E8F0] pb-3">
          <button
            type="button"
            onClick={() => setMode('bank_vs_ledger')}
            className={`px-3.5 py-2 rounded-xl text-xs font-semibold cursor-pointer ${
              mode === 'bank_vs_ledger'
                ? 'bg-[#2563EB] text-white'
                : 'bg-[#F7F9FC] text-[#475569] hover:text-[#172033]'
            }`}
          >
            Bank Statement vs Ledger
          </button>
          <button
            type="button"
            onClick={() => setMode('registers')}
            className={`px-3.5 py-2 rounded-xl text-xs font-semibold cursor-pointer ${
              mode === 'registers'
                ? 'bg-[#2563EB] text-white'
                : 'bg-[#F7F9FC] text-[#475569] hover:text-[#172033]'
            }`}
          >
            Register A vs Register B (GSTR-2B)
          </button>
        </div>

        {successMsg && (
          <div className="p-3 rounded-xl bg-[#EFF6FF] border border-[#BFDBFE] text-xs text-[#172554] flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-[#2563EB] shrink-0" />
            <span>{successMsg}</span>
          </div>
        )}

        {error && (
          <UploadDiagnosticsAlert
            message={error}
            errorCode={errorMeta?.code}
            failureCategory={errorMeta?.failureCategory}
            onRetry={
              ((mode === 'bank_vs_ledger' && (bankFile || bankTransactions.length > 0)) ||
                (mode === 'registers' && fileA && fileB)) &&
              !running
                ? mode === 'bank_vs_ledger'
                  ? handleImportAndReconcileBank
                  : handleReconcileRegisters
                : null
            }
          />
        )}

        {running && uploadStage && (
          <div className="space-y-1.5">
            <div className="h-2 w-full rounded-full bg-[#EFF6FF] overflow-hidden">
              <div
                className="h-full bg-[#2563EB] transition-all duration-300"
                style={{ width: `${uploadStage.includes('Saving') ? uploadProgress : 100}%` }}
              />
            </div>
            <p className="text-[11px] text-[#64748B]">
              {uploadStage.includes('Saving') ? `${uploadStage} (${uploadProgress}%)` : uploadStage}
            </p>
          </div>
        )}

        {mode === 'bank_vs_ledger' ? (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-end">
            <div className="lg:col-span-8">
              <label className="block text-xs font-semibold text-[#172033] mb-1.5">
                Upload Bank Statement (CSV or Excel) {bankTransactions.length > 0 && `• or re-run against ${bankTransactions.length} stored row(s)`}
              </label>
              <label className="flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl border border-dashed border-[#93C5FD] bg-[#EFF6FF]/40 cursor-pointer">
                <div className="flex items-center gap-2 min-w-0">
                  <FileUp className="w-4 h-4 text-[#2563EB] shrink-0" />
                  <span className="text-xs text-[#172033] truncate">
                    {bankFile ? bankFile.name : 'Choose CSV / XLSX / XLS bank statement'}
                  </span>
                </div>
                <span className="text-[11px] font-semibold text-[#2563EB]">Browse</span>
                <input
                  ref={bankInputRef}
                  type="file"
                  accept=".csv,.xls,.xlsx"
                  onChange={(e) => handleSelectFile(e.target.files?.[0] ?? null, setBankFile, bankInputRef)}
                  className="hidden"
                />
              </label>
            </div>
            <div className="lg:col-span-4">
              <button
                type="button"
                disabled={running || orgRole === 'viewer' || (!bankFile && bankTransactions.length === 0)}
                onClick={handleImportAndReconcileBank}
                className="w-full py-2.5 px-4 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-50 text-white text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer"
              >
                {running ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />}
                <span>{running ? 'Processing...' : 'Import & Run Bank Reconciliation'}</span>
              </button>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-end">
            <div className="lg:col-span-4">
              <label className="block text-xs font-semibold text-[#172033] mb-1.5">
                File A: Internal Purchase Register
              </label>
              <label className="flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl border border-dashed border-[#93C5FD] bg-[#EFF6FF]/40 cursor-pointer">
                <span className="text-xs truncate">{fileA ? fileA.name : 'Select File A (.csv/.xls/.xlsx)'}</span>
                <input
                  ref={fileAInputRef}
                  type="file"
                  accept=".csv,.xls,.xlsx"
                  onChange={(e) => handleSelectFile(e.target.files?.[0] ?? null, setFileA, fileAInputRef)}
                  className="hidden"
                />
              </label>
            </div>
            <div className="lg:col-span-4">
              <label className="block text-xs font-semibold text-[#172033] mb-1.5">
                File B: Reference / GSTR-2B Register
              </label>
              <label className="flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl border border-dashed border-[#93C5FD] bg-[#EFF6FF]/40 cursor-pointer">
                <span className="text-xs truncate">{fileB ? fileB.name : 'Select File B (.csv/.xls/.xlsx)'}</span>
                <input
                  ref={fileBInputRef}
                  type="file"
                  accept=".csv,.xls,.xlsx"
                  onChange={(e) => handleSelectFile(e.target.files?.[0] ?? null, setFileB, fileBInputRef)}
                  className="hidden"
                />
              </label>
            </div>
            <div className="lg:col-span-4">
              <button
                type="button"
                disabled={running || orgRole === 'viewer' || !fileA || !fileB}
                onClick={handleReconcileRegisters}
                className="w-full py-2.5 px-4 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-50 text-white text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer"
              >
                {running ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />}
                <span>{running ? 'Processing...' : 'Run Register Reconciliation'}</span>
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Active Reconciliation Results */}
      {activeRun && (
        <div className="bg-white border border-[#E2E8F0] rounded-2xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E8F0] pb-3">
            <div>
              <h3 className="text-sm font-bold text-[#172033]">
                {activeRun.fileAName} vs {activeRun.fileBName}
              </h3>
              <p className="text-xs text-[#64748B] tabular-nums">
                Matched: {activeRun.matchedCount} • Missing: {activeRun.missingCount} • Duplicates:{' '}
                {activeRun.duplicateCount} • Amount/GST Mismatch:{' '}
                {activeRun.amountMismatchCount + activeRun.gstMismatchCount}
              </p>
            </div>
            <button
              type="button"
              onClick={exportActiveReport}
              className="px-3.5 py-2 rounded-xl border border-[#E2E8F0] text-xs font-semibold text-[#172033] flex items-center gap-1.5 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export CSV</span>
            </button>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {[
              { id: 'all', label: `All (${activeItems.length})` },
              { id: 'matched', label: 'Matched' },
              { id: 'duplicate', label: 'Duplicates' },
              { id: 'amount_mismatch', label: 'Amount Mismatch' },
              { id: 'gst_mismatch', label: 'GST Mismatch' },
              { id: 'missing_in_reference', label: 'Unmatched Internal' },
              { id: 'missing_in_internal', label: 'Unmatched Reference' },
              { id: 'date_mismatch', label: 'Date Diff' },
            ].map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setCatFilter(f.id as typeof catFilter)}
                className={`px-3 py-1.5 rounded-xl text-xs font-semibold cursor-pointer ${
                  catFilter === f.id ? 'bg-[#EFF6FF] text-[#2563EB]' : 'text-[#64748B] hover:bg-[#F7F9FC]'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>

          <div className="overflow-x-auto border border-[#E2E8F0] rounded-xl">
            <table className="w-full text-xs text-left">
              <thead className="bg-[#F7F9FC] text-[#64748B] border-b border-[#E2E8F0]">
                <tr>
                  <th className="px-3.5 py-2.5">Ref / Invoice</th>
                  <th className="px-3.5 py-2.5">Party / Description</th>
                  <th className="px-3.5 py-2.5">Status</th>
                  <th className="px-3.5 py-2.5 text-right">Variance</th>
                  <th className="px-3.5 py-2.5">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {filteredItems.map((item) => (
                  <tr key={item.id}>
                    <td className="px-3.5 py-2.5 font-mono font-semibold">{item.invoiceNumber}</td>
                    <td className="px-3.5 py-2.5">{item.supplierName}</td>
                    <td className="px-3.5 py-2.5">
                      <span
                        className={`font-semibold capitalize ${
                          item.category === 'matched'
                            ? 'text-[#2563EB]'
                            : item.category === 'duplicate' || item.category.includes('mismatch')
                            ? 'text-amber-700'
                            : 'text-red-600'
                        }`}
                      >
                        {item.category.replace(/_/g, ' ')}
                      </span>
                    </td>
                    <td className="px-3.5 py-2.5 text-right tabular-nums">
                      {formatINR(item.amountVariance)}
                    </td>
                    <td className="px-3.5 py-2.5 text-[#64748B] max-w-md">{item.explanation}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Persisted Bank Transactions & Previous Reconciliation Runs */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-5 bg-white border border-[#E2E8F0] rounded-2xl p-5 space-y-3">
          <h3 className="text-sm font-bold text-[#172033]">Saved Reconciliation Runs ({reconciliations.length})</h3>
          {reconciliations.length === 0 ? (
            <div className="py-8 text-center space-y-2">
              <FileSpreadsheet className="w-7 h-7 text-[#93C5FD] mx-auto" />
              <p className="text-xs text-[#64748B]">
                No reconciliation runs saved yet. Upload a bank statement or two registers above.
              </p>
            </div>
          ) : (
            <div className="space-y-2 max-h-72 overflow-y-auto">
              {reconciliations.map((run) => (
                <div
                  key={run.id}
                  className={`p-3 rounded-xl border flex items-center justify-between gap-2 ${
                    activeRun?.id === run.id
                      ? 'border-[#2563EB] bg-[#EFF6FF]/60'
                      : 'border-[#E2E8F0] bg-[#F7F9FC]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => handleInspectRun(run)}
                    className="text-left min-w-0 flex-1 cursor-pointer"
                  >
                    <div className="text-xs font-bold text-[#172033] truncate">
                      {run.fileBName}
                    </div>
                    <div className="text-[11px] text-[#64748B] tabular-nums">
                      {run.matchedCount}/{run.totalInternalRows} matched •{' '}
                      {run.createdAt ? formatDisplayDate(run.createdAt.slice(0, 10)) : 'Recent'}
                    </div>
                  </button>
                  {orgRole !== 'viewer' && (
                    <button
                      type="button"
                      onClick={() => {
                        deleteReconciliationRun(run.id);
                        if (activeRun?.id === run.id) setActiveRun(null);
                      }}
                      className="p-1.5 rounded-lg hover:bg-red-50 text-red-600 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="lg:col-span-7 bg-white border border-[#E2E8F0] rounded-2xl p-5 space-y-3">
          <h3 className="text-sm font-bold text-[#172033]">
            Imported Bank Transactions ({bankTransactions.length})
          </h3>
          {bankTransactions.length === 0 ? (
            <div className="py-8 text-center text-xs text-[#64748B]">
              No bank transactions imported yet. Upload a CSV/Excel bank statement to populate this register.
            </div>
          ) : (
            <div className="overflow-x-auto max-h-72 overflow-y-auto border border-[#E2E8F0] rounded-xl">
              <table className="w-full text-xs text-left">
                <thead className="bg-[#F7F9FC] text-[#64748B] border-b border-[#E2E8F0] sticky top-0">
                  <tr>
                    <th className="px-3 py-2">Date</th>
                    <th className="px-3 py-2">Description</th>
                    <th className="px-3 py-2 text-right">Debit</th>
                    <th className="px-3 py-2 text-right">Credit</th>
                    <th className="px-3 py-2">Status</th>
                    <th className="px-3 py-2 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0]">
                  {bankTransactions.slice(0, 50).map((tx) => (
                    <tr key={tx.id}>
                      <td className="px-3 py-2 tabular-nums">{formatDisplayDate(tx.date)}</td>
                      <td className="px-3 py-2 truncate max-w-[180px]">{tx.description}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{formatINR(tx.debit)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{formatINR(tx.credit)}</td>
                      <td className="px-3 py-2">
                        <span
                          className={`font-semibold capitalize ${
                            tx.matchStatus === 'matched' ? 'text-[#2563EB]' : 'text-[#64748B]'
                          }`}
                        >
                          {tx.matchStatus}
                        </span>
                      </td>
                      <td className="px-3 py-2 text-right">
                        {orgRole !== 'viewer' && (
                          <div className="inline-flex gap-1">
                            <button
                              type="button"
                              title="Toggle matched"
                              onClick={() =>
                                updateBankTransactionMatch(
                                  tx.id,
                                  tx.matchStatus === 'matched' ? 'unmatched' : 'matched'
                                )
                              }
                              className="p-1 rounded hover:bg-[#EFF6FF] text-[#2563EB] cursor-pointer"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              title="Delete"
                              onClick={() => deleteBankTransaction(tx.id)}
                              className="p-1 rounded hover:bg-red-50 text-red-600 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
