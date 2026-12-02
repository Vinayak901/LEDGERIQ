import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Download,
  Eye,
  FileText,
  FolderOpen,
  Search,
  Trash2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { useFinance } from '../context/FinanceContext';
import {
  downloadLocalDocument,
  getLocalDocumentBlob,
  LocalDocumentError,
  LocalErrorCategory,
  parseSpreadsheetPreview,
  renderPdfPageToCanvas,
  SpreadsheetPreviewData,
} from '../services/documentService';
import { DocumentKind, DocumentRecord, ExtractionStatus } from '../types/finance';
import { formatDisplayDate } from '../utils/formatters';
import { DocumentExtractorPanel } from './DocumentExtractorPanel';
import { UploadDiagnosticsAlert } from './UploadDiagnosticsAlert';

export const DocumentLibrary: React.FC = () => {
  const { documents, orgRole, deleteDocumentRecord, setActiveModule } = useFinance();

  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<'all' | DocumentKind>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | ExtractionStatus>('all');
  const [sortOrder, setSortOrder] = useState<'newest' | 'oldest'>('newest');

  const [previewDoc, setPreviewDoc] = useState<DocumentRecord | null>(null);
  const [previewBlob, setPreviewBlob] = useState<Blob | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);

  // PDF.js Canvas state
  const pdfCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const [pdfPage, setPdfPage] = useState(1);
  const [pdfTotalPages, setPdfTotalPages] = useState(1);
  const [pdfScale, setPdfScale] = useState(1.25);

  // SheetJS Table preview state
  const [sheetPreview, setSheetPreview] = useState<SpreadsheetPreviewData | null>(null);

  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<DocumentRecord | null>(null);
  const [deleting, setDeleting] = useState(false);

  const [actionError, setActionError] = useState<string | null>(null);
  const [actionErrorMeta, setActionErrorMeta] = useState<{
    code?: string;
    failureCategory?: LocalErrorCategory;
  } | null>(null);
  const [retryAction, setRetryAction] = useState<(() => void) | null>(null);

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  // Render PDF page via PDF.js canvas whenever previewBlob / page / zoom updates
  useEffect(() => {
    let cancelled = false;
    if (!previewDoc || !previewBlob || previewDoc.mimeType !== 'application/pdf') return;
    const canvas = pdfCanvasRef.current;
    if (!canvas) return;

    renderPdfPageToCanvas(previewBlob, pdfPage, canvas, pdfScale)
      .then((res) => {
        if (!cancelled) {
          setPdfTotalPages(res.numPages);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setActionError(err instanceof Error ? err.message : 'Unable to render PDF preview.');
          setActionErrorMeta({ code: 'local/pdf-render-failed', failureCategory: 'parse_error' });
        }
      });

    return () => {
      cancelled = true;
    };
  }, [previewDoc, previewBlob, pdfPage, pdfScale]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = documents.filter((d) => {
      if (typeFilter !== 'all' && d.docType !== typeFilter) return false;
      if (statusFilter !== 'all' && d.extractionStatus !== statusFilter) return false;
      if (q && !d.fileName.toLowerCase().includes(q)) return false;
      return true;
    });
    return list.sort((a, b) => {
      const aDate = a.createdAt ?? '';
      const bDate = b.createdAt ?? '';
      return sortOrder === 'newest' ? bDate.localeCompare(aDate) : aDate.localeCompare(bDate);
    });
  }, [documents, typeFilter, statusFilter, search, sortOrder]);

  const captureActionError = (err: unknown, fallback: string, retry: () => void) => {
    setActionError(err instanceof Error ? err.message : fallback);
    if (err instanceof LocalDocumentError) {
      setActionErrorMeta({
        code: err.code,
        failureCategory: err.failureCategory,
      });
    } else {
      setActionErrorMeta(null);
    }
    setRetryAction(() => retry);
  };

  const clearActionError = () => {
    setActionError(null);
    setActionErrorMeta(null);
    setRetryAction(null);
  };

  const isSpreadsheetDoc = (d: DocumentRecord) => {
    const lower = d.fileName.toLowerCase();
    return lower.endsWith('.csv') || lower.endsWith('.xls') || lower.endsWith('.xlsx');
  };

  const openPreview = async (docItem: DocumentRecord) => {
    clearActionError();
    if (previewUrl) {
      URL.revokeObjectURL(previewUrl);
      setPreviewUrl(null);
    }
    setPreviewBlob(null);
    setSheetPreview(null);
    setPdfPage(1);
    setPdfTotalPages(1);
    setPreviewDoc(docItem);
    setPreviewLoading(true);

    try {
      const blob = await getLocalDocumentBlob(docItem.id);
      setPreviewBlob(blob);

      if (docItem.mimeType.startsWith('image/')) {
        setPreviewUrl(URL.createObjectURL(blob));
      } else if (isSpreadsheetDoc(docItem)) {
        const table = await parseSpreadsheetPreview(blob, 100);
        setSheetPreview(table);
      }
    } catch (err) {
      captureActionError(
        err,
        'Unable to load file preview from IndexedDB.',
        () => openPreview(docItem)
      );
      setPreviewDoc(null);
    } finally {
      setPreviewLoading(false);
    }
  };

  const handleSelectSheet = async (sheetName: string) => {
    if (!previewBlob) return;
    try {
      const table = await parseSpreadsheetPreview(previewBlob, 100, sheetName);
      setSheetPreview(table);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to switch worksheet.');
    }
  };

  const handleDownload = async (docItem: DocumentRecord) => {
    clearActionError();
    setDownloadingId(docItem.id);
    try {
      await downloadLocalDocument(docItem.id, docItem.fileName);
    } catch (err) {
      captureActionError(
        err,
        'Unable to download file from IndexedDB.',
        () => handleDownload(docItem)
      );
    } finally {
      setDownloadingId(null);
    }
  };

  const confirmDeleteDocument = async () => {
    if (!deleteTarget) return;
    clearActionError();
    setDeleting(true);
    try {
      if (previewDoc?.id === deleteTarget.id) {
        closePreview();
      }
      await deleteDocumentRecord(deleteTarget);
      setDeleteTarget(null);
    } catch (err) {
      captureActionError(
        err,
        'Unable to delete document from IndexedDB.',
        () => confirmDeleteDocument()
      );
    } finally {
      setDeleting(false);
    }
  };

  const closePreview = () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setPreviewUrl(null);
    setPreviewBlob(null);
    setSheetPreview(null);
    setPreviewDoc(null);
  };

  const formatBytes = (bytes: number) => {
    if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
    return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  };

  return (
    <div className="space-y-5">
      {/* Upload & Local Extraction Zone */}
      <DocumentExtractorPanel title="Upload Financial Document to IndexedDB" />

      {/* Filter Toolbar */}
      <div className="bg-white border border-[#E2E8F0] rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search uploaded files..."
              className="pl-8 pr-3 py-2 rounded-xl border border-[#E2E8F0] text-xs w-52 focus:outline-none focus:border-[#2563EB]"
            />
          </div>
          <select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value as 'all' | DocumentKind)}
            className="px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs bg-white"
          >
            <option value="all">All Document Types</option>
            <option value="gst_invoice">GST Invoice</option>
            <option value="invoice">Invoice</option>
            <option value="expense_receipt">Expense Receipt</option>
            <option value="bank_statement">Bank Statement</option>
            <option value="purchase_register">Purchase Register</option>
            <option value="vendor_details">Vendor Sheet</option>
            <option value="other">Other</option>
          </select>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'all' | ExtractionStatus)}
            className="px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs bg-white"
          >
            <option value="all">All Statuses</option>
            <option value="uploaded">Uploaded</option>
            <option value="extracted">Extracted</option>
            <option value="linked">Linked</option>
            <option value="failed">Failed</option>
          </select>
        </div>

        <div className="flex items-center gap-2 text-xs text-[#64748B]">
          <span>Sort:</span>
          <select
            value={sortOrder}
            onChange={(e) => setSortOrder(e.target.value as 'newest' | 'oldest')}
            className="px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs bg-white text-[#172033]"
          >
            <option value="newest">Newest First</option>
            <option value="oldest">Oldest First</option>
          </select>
        </div>
      </div>

      {actionError && (
        <UploadDiagnosticsAlert
          message={actionError}
          errorCode={actionErrorMeta?.code}
          failureCategory={actionErrorMeta?.failureCategory}
          onRetry={retryAction}
        />
      )}

      {/* Delete Confirmation Modal */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 bg-[#0F172A]/40 flex items-center justify-center p-4">
          <div className="bg-white border border-[#E2E8F0] rounded-2xl max-w-md w-full p-5 space-y-4 shadow-xl">
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-xl bg-red-50 text-red-600 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-4 h-4" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-[#172033]">Delete Document from IndexedDB?</h3>
                <p className="text-xs text-[#64748B] mt-1">
                  This will permanently remove <strong>{deleteTarget.fileName}</strong> from your browser&apos;s local IndexedDB storage. Linked invoice or expense entries will keep their ledger numbers.
                </p>
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={deleting}
                onClick={() => setDeleteTarget(null)}
                className="px-3.5 py-2 rounded-xl border border-[#E2E8F0] text-xs font-semibold text-[#172033] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={confirmDeleteDocument}
                className="px-4 py-2 rounded-xl bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
              >
                {deleting ? 'Deleting...' : 'Delete File'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Inline File Preview Panel */}
      {previewDoc && (
        <div className="bg-white border border-[#E2E8F0] rounded-2xl p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E8F0] pb-3">
            <div>
              <h3 className="text-sm font-bold text-[#172033]">{previewDoc.fileName}</h3>
              <p className="text-xs text-[#64748B]">
                {previewDoc.mimeType} • {formatBytes(previewDoc.fileSize)} • SHA-256:{' '}
                <span className="font-mono">{previewDoc.checksumSha256.slice(0, 12)}...</span>
              </p>
            </div>
            <div className="flex items-center gap-2">
              {previewDoc.mimeType === 'application/pdf' && (
                <div className="inline-flex items-center gap-1.5 border border-[#E2E8F0] rounded-xl px-2 py-1 text-xs">
                  <button
                    type="button"
                    disabled={pdfPage <= 1}
                    onClick={() => setPdfPage((p) => Math.max(1, p - 1))}
                    className="p-1 rounded hover:bg-[#F7F9FC] disabled:opacity-40 cursor-pointer"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                  </button>
                  <span className="tabular-nums text-[11px] font-semibold">
                    Page {pdfPage} / {pdfTotalPages}
                  </span>
                  <button
                    type="button"
                    disabled={pdfPage >= pdfTotalPages}
                    onClick={() => setPdfPage((p) => Math.min(pdfTotalPages, p + 1))}
                    className="p-1 rounded hover:bg-[#F7F9FC] disabled:opacity-40 cursor-pointer"
                  >
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                  <span className="text-[#CBD5E1]">|</span>
                  <button
                    type="button"
                    onClick={() => setPdfScale((s) => Math.max(0.75, Number((s - 0.25).toFixed(2))))}
                    className="p-1 rounded hover:bg-[#F7F9FC] cursor-pointer"
                  >
                    <ZoomOut className="w-3.5 h-3.5" />
                  </button>
                  <span className="tabular-nums text-[11px]">{Math.round(pdfScale * 100)}%</span>
                  <button
                    type="button"
                    onClick={() => setPdfScale((s) => Math.min(2.25, Number((s + 0.25).toFixed(2))))}
                    className="p-1 rounded hover:bg-[#F7F9FC] cursor-pointer"
                  >
                    <ZoomIn className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
              <button
                type="button"
                onClick={() => handleDownload(previewDoc)}
                className="px-3 py-1.5 rounded-xl border border-[#E2E8F0] text-xs font-semibold text-[#172033] inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Download</span>
              </button>
              <button
                type="button"
                onClick={closePreview}
                className="p-1.5 rounded-lg border border-[#E2E8F0] text-[#64748B] hover:text-[#172033] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {previewLoading ? (
            <div className="py-12 text-center text-xs text-[#64748B]">Loading file preview from IndexedDB...</div>
          ) : previewDoc.mimeType.startsWith('image/') && previewUrl ? (
            <img
              src={previewUrl}
              alt={previewDoc.fileName}
              className="max-h-[500px] mx-auto rounded-xl border border-[#E2E8F0]"
            />
          ) : previewDoc.mimeType === 'application/pdf' ? (
            <div className="max-h-[540px] overflow-auto bg-[#F7F9FC] border border-[#E2E8F0] rounded-xl p-4 flex justify-center">
              <canvas ref={pdfCanvasRef} className="shadow-sm bg-white rounded" />
            </div>
          ) : sheetPreview ? (
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex flex-wrap items-center gap-1.5">
                  {sheetPreview.sheetNames.map((name) => (
                    <button
                      key={name}
                      type="button"
                      onClick={() => handleSelectSheet(name)}
                      className={`px-2.5 py-1 rounded-lg font-semibold cursor-pointer ${
                        sheetPreview.activeSheet === name
                          ? 'bg-[#2563EB] text-white'
                          : 'bg-[#F7F9FC] text-[#475569] border border-[#E2E8F0]'
                      }`}
                    >
                      {name}
                    </button>
                  ))}
                </div>
                <span className="text-[#64748B] tabular-nums">
                  Showing {sheetPreview.rows.length} of {sheetPreview.totalRows} rows
                </span>
              </div>
              <div className="max-h-[420px] overflow-auto border border-[#E2E8F0] rounded-xl">
                <table className="w-full text-xs text-left">
                  <thead className="bg-[#F7F9FC] text-[#64748B] border-b border-[#E2E8F0] sticky top-0">
                    <tr>
                      {sheetPreview.headers.map((h, i) => (
                        <th key={i} className="px-3 py-2 font-semibold whitespace-nowrap">
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E8F0]">
                    {sheetPreview.rows.map((row, rIdx) => (
                      <tr key={rIdx} className="hover:bg-[#F7F9FC]">
                        {row.map((cell, cIdx) => (
                          <td key={cIdx} className="px-3 py-1.5 whitespace-nowrap text-[#172033]">
                            {cell}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : (
            <div className="p-6 text-center text-xs text-[#64748B]">
              Use Download to inspect this file locally.
            </div>
          )}
        </div>
      )}

      {/* Files Table */}
      <div className="bg-white border border-[#E2E8F0] rounded-2xl overflow-hidden">
        {filtered.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <FolderOpen className="w-8 h-8 text-[#93C5FD] mx-auto" />
            <div className="text-sm font-bold text-[#172033]">No documents in your archive yet</div>
            <p className="text-xs text-[#64748B]">
              Uploaded PDFs, receipts, images, CSVs, and Excel files are stored locally in IndexedDB and remain available across refreshes.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-[#F7F9FC] text-[#64748B] border-b border-[#E2E8F0]">
                <tr>
                  <th className="px-4 py-3 font-semibold">File Name</th>
                  <th className="px-4 py-3 font-semibold">Type</th>
                  <th className="px-4 py-3 font-semibold">Status</th>
                  <th className="px-4 py-3 font-semibold">Size</th>
                  <th className="px-4 py-3 font-semibold">Uploaded</th>
                  <th className="px-4 py-3 font-semibold text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {filtered.map((d) => (
                  <tr key={d.id} className="hover:bg-[#F7F9FC]">
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2">
                        <FileText className="w-4 h-4 text-[#2563EB] shrink-0" />
                        <div>
                          <div className="font-semibold text-[#172033]">{d.fileName}</div>
                          {d.linkedRecordType && (
                            <button
                              type="button"
                              onClick={() =>
                                setActiveModule(
                                  d.linkedRecordType === 'expense'
                                    ? 'expenses'
                                    : d.linkedRecordType === 'party'
                                    ? 'parties'
                                    : d.linkedRecordType === 'sales_invoice' || d.linkedRecordType === 'credit_note'
                                    ? 'sales'
                                    : d.linkedRecordType === 'bankTransactions'
                                    ? 'reconciliation'
                                    : 'purchases'
                                )
                              }
                              className="text-[11px] text-[#2563EB] hover:underline cursor-pointer"
                            >
                              Linked to {d.linkedRecordType.replace(/_/g, ' ')}
                            </button>
                          )}
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-3 capitalize text-[#475569]">{d.docType.replace('_', ' ')}</td>
                    <td className="px-4 py-3">
                      <span
                        className={`font-semibold capitalize ${
                          d.extractionStatus === 'failed'
                            ? 'text-red-600'
                            : d.extractionStatus === 'linked' || d.extractionStatus === 'extracted'
                            ? 'text-[#2563EB]'
                            : 'text-[#64748B]'
                        }`}
                      >
                        {d.extractionStatus}
                      </span>
                      {d.errorMessage && (
                        <div className="text-[11px] text-red-600 truncate max-w-[200px]" title={d.errorMessage}>
                          {d.errorMessage}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3 tabular-nums text-[#64748B]">{formatBytes(d.fileSize)}</td>
                    <td className="px-4 py-3 tabular-nums text-[#64748B]">
                      {d.createdAt ? formatDisplayDate(d.createdAt.slice(0, 10)) : 'Just now'}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          title="Preview"
                          onClick={() => openPreview(d)}
                          className="p-1.5 rounded-lg hover:bg-[#EFF6FF] text-[#2563EB] cursor-pointer"
                        >
                          <Eye className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          title="Download"
                          disabled={downloadingId === d.id}
                          onClick={() => handleDownload(d)}
                          className="p-1.5 rounded-lg hover:bg-[#EFF6FF] disabled:opacity-50 text-[#475569] cursor-pointer"
                        >
                          <Download className="w-3.5 h-3.5" />
                        </button>
                        {orgRole !== 'viewer' && (
                          <button
                            type="button"
                            title="Delete"
                            onClick={() => setDeleteTarget(d)}
                            className="p-1.5 rounded-lg hover:bg-red-50 text-red-600 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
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
    </div>
  );
};
