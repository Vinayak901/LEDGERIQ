import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  FileSpreadsheet,
  FileText,
  FileUp,
  HardDrive,
  Image as ImageIcon,
  Loader2,
  Plus,
  ShieldAlert,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import { useFinance } from '../context/FinanceContext';
import {
  extractInvoiceLocally,
  ExtractionProgressEvent,
  ExtractionStage,
  extractTextFromPdf,
  LocalDocumentError,
  LocalErrorCategory,
  saveLocalDocument,
} from '../services/documentService';
import { UploadDiagnosticsAlert } from './UploadDiagnosticsAlert';
import {
  DocumentKind,
  InvoiceDocKind,
  InvoiceLineItem,
  PartyType,
} from '../types/finance';
import { formatINR } from '../utils/formatters';
import { parseBankStatementFile, parseRegisterFile } from '../utils/reconciliationEngine';
import {
  generateSafeId,
  isValidGstinFormat,
  isValidPanFormat,
  validateUploadFile,
} from '../utils/validation';

interface DocumentExtractorPanelProps {
  defaultDocType?: DocumentKind;
  defaultInvoiceKind?: InvoiceDocKind;
  allowedDocTypes?: DocumentKind[];
  onSaved?: () => void;
  title?: string;
}

interface QueuedFileItem {
  queueId: string;
  file: File;
  status: 'pending' | 'saving' | 'saved' | 'duplicate' | 'error';
  progress: number;
  docId?: string;
  storageKey?: string;
  errorMessage?: string;
  errorCode?: string;
  errorCategory?: LocalErrorCategory;
  duplicateFileName?: string;
}

export const DocumentExtractorPanel: React.FC<DocumentExtractorPanelProps> = ({
  defaultDocType = 'gst_invoice',
  defaultInvoiceKind = 'purchase_bill',
  allowedDocTypes,
  onSaved,
  title = 'Upload & Local Document Extraction (IndexedDB)',
}) => {
  const {
    activeOrg,
    orgRole,
    parties,
    invoices,
    createDocumentMetadata,
    updateDocumentMetadata,
    saveInvoice,
    saveExpense,
    saveParty,
    importBankTransactions,
  } = useFinance();

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [docType, setDocType] = useState<DocumentKind>(defaultDocType);
  const [queue, setQueue] = useState<QueuedFileItem[]>([]);
  const [isDragging, setIsDragging] = useState(false);

  const [uploadProgress, setUploadProgress] = useState<number>(0);
  const [extractionProgress, setExtractionProgress] = useState<ExtractionProgressEvent | null>(null);
  const [lastExtractionUsedOcr, setLastExtractionUsedOcr] = useState<boolean>(false);
  const [statusStep, setStatusStep] = useState<'idle' | 'uploading' | 'extracting' | 'review' | 'saving' | 'done'>('idle');
  const [lastMode, setLastMode] = useState<'upload_only' | 'extract'>('extract');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [errorMeta, setErrorMeta] = useState<{
    code?: string;
    failureCategory?: LocalErrorCategory;
  } | null>(null);
  const [duplicateTargetQueueId, setDuplicateTargetQueueId] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const [uploadedDocId, setUploadedDocId] = useState<string | null>(null);
  const [uploadedStorageKey, setUploadedStorageKey] = useState<string | null>(null);
  const [activeFileName, setActiveFileName] = useState<string | null>(null);

  // Review state: Invoice / Bill / Credit / Debit Note
  const [targetInvoiceKind, setTargetInvoiceKind] = useState<InvoiceDocKind>(defaultInvoiceKind);
  const [invoiceForm, setInvoiceForm] = useState({
    invoiceNumber: '',
    invoiceDate: new Date().toISOString().slice(0, 10),
    dueDate: '',
    partyName: '',
    supplierDetails: '',
    supplierGstin: '',
    supplierPan: '',
    buyerName: '',
    buyerDetails: '',
    buyerGstin: '',
    buyerPan: '',
    placeOfSupply: '',
    hsnSacCode: '',
    taxableAmount: '0',
    cgstAmount: '0',
    sgstAmount: '0',
    igstAmount: '0',
    cessAmount: '0',
    totalAmount: '0',
    amountInWords: '',
    reverseCharge: '' as '' | 'Yes' | 'No',
    notes: '',
  });
  const [lineItems, setLineItems] = useState<InvoiceLineItem[]>([]);
  const [confidenceMap, setConfidenceMap] = useState<Record<string, string>>({});
  const [uncertaintyNotes, setUncertaintyNotes] = useState<string[]>([]);
  const [arithmeticCheck, setArithmeticCheck] = useState<{
    arithmeticValid: boolean | null;
    expectedTotal: number | null;
    arithmeticDifference: number | null;
  } | null>(null);

  // Review state: Expense Receipt
  const [expenseForm, setExpenseForm] = useState({
    date: new Date().toISOString().slice(0, 10),
    vendor: '',
    category: 'Office & Operations',
    description: '',
    amount: '0',
    gstIncluded: '0',
    paymentMethod: 'Corporate Card' as const,
  });

  // Review state: Vendor / Party
  const [vendorForm, setVendorForm] = useState({
    partyType: 'vendor' as PartyType,
    companyName: '',
    gstin: '',
    address: '',
    stateName: '',
    stateCode: '',
    contactName: '',
    email: '',
    phone: '',
  });

  // Review state: Bank rows or Register entries
  const [bankRows, setBankRows] = useState<
    Array<{ date: string; description: string; reference: string; debit: number; credit: number; balance?: number }>
  >([]);
  const [registerRows, setRegisterRows] = useState<
    Array<{
      invoiceNumber: string;
      invoiceDate: string;
      supplierName: string;
      supplierGstin: string;
      taxableAmount: number;
      gstAmount: number;
      totalAmount: number;
    }>
  >([]);

  const allTypeOptions: Array<{ value: DocumentKind; label: string }> = [
    { value: 'gst_invoice', label: 'GST Tax Invoice / Bill' },
    { value: 'invoice', label: 'Standard Invoice' },
    { value: 'expense_receipt', label: 'Expense Receipt' },
    { value: 'vendor_details', label: 'Vendor / Party Sheet' },
    { value: 'bank_statement', label: 'Bank Statement (CSV/Excel/PDF)' },
    { value: 'purchase_register', label: 'Purchase Register (CSV/Excel/PDF)' },
    { value: 'other', label: 'General Financial Document' },
  ];
  const typeOptions = allTypeOptions.filter(
    (opt) => !allowedDocTypes || allowedDocTypes.includes(opt.value)
  );

  const duplicateInvoiceMatch = useMemo(() => {
    const num = invoiceForm.invoiceNumber.trim().toUpperCase();
    if (!num) return null;
    return invoices.find((i) => i.invoiceNumber.toUpperCase() === num) ?? null;
  }, [invoiceForm.invoiceNumber, invoices]);

  const primaryPendingItem = useMemo(
    () => queue.find((q) => q.status === 'pending' || q.status === 'error' || q.status === 'duplicate') ?? queue[0] ?? null,
    [queue]
  );

  const clearQueueAndInput = () => {
    setQueue([]);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const addFilesToQueue = (files: FileList | File[]) => {
    setErrorMsg(null);
    setErrorMeta(null);
    setDuplicateTargetQueueId(null);
    setSuccessMsg(null);

    const fileArray = Array.from(files);
    if (fileArray.length === 0) return;

    const invalidMessages: string[] = [];
    const nextItems: QueuedFileItem[] = [];

    for (const file of fileArray) {
      const validation = validateUploadFile(file);
      if (!validation.valid) {
        invalidMessages.push(`${file.name}: ${validation.error}`);
        continue;
      }
      nextItems.push({
        queueId: generateSafeId('q'),
        file,
        status: 'pending',
        progress: 0,
      });
    }

    if (invalidMessages.length > 0) {
      setErrorMsg(invalidMessages.join(' | '));
      setErrorMeta({ code: 'local/invalid-file', failureCategory: 'file_validation' });
    }

    if (nextItems.length > 0) {
      setQueue((prev) => [...prev, ...nextItems]);
      setStatusStep('idle');
      setUploadProgress(0);
    }

    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const removeQueueItem = (queueId: string) => {
    setQueue((prev) => prev.filter((item) => item.queueId !== queueId));
    if (duplicateTargetQueueId === queueId) {
      setDuplicateTargetQueueId(null);
      setErrorMsg(null);
      setErrorMeta(null);
    }
  };

  const updateQueueItem = (queueId: string, patch: Partial<QueuedFileItem>) => {
    setQueue((prev) => prev.map((item) => (item.queueId === queueId ? { ...item, ...patch } : item)));
  };

  const saveSingleQueueItemToIndexedDb = async (
    item: QueuedFileItem,
    allowDuplicate = false,
    initialStatus: 'uploaded' | 'processing' = 'uploaded'
  ): Promise<{ docId: string; storageKey: string; normalizedMime: string; fileName: string } | null> => {
    if (!activeOrg) {
      throw new Error('Create or select an organisation workspace before saving files.');
    }

    const docId = generateSafeId('doc');
    updateQueueItem(item.queueId, {
      status: 'saving',
      progress: 5,
      errorMessage: undefined,
      errorCode: undefined,
      errorCategory: undefined,
    });

    try {
      let textSnippet: string | undefined;
      if (item.file.type === 'application/pdf' || item.file.name.toLowerCase().endsWith('.pdf')) {
        try {
          const pdfText = await extractTextFromPdf(item.file);
          textSnippet = pdfText.text.slice(0, 500);
        } catch {
          // Non-fatal: still save the raw PDF binary to IndexedDB
        }
      }

      const saved = await saveLocalDocument({
        file: item.file,
        orgId: activeOrg.id,
        docId,
        docType,
        allowDuplicate,
        extractedTextSnippet: textSnippet,
        onProgress: (pct) => {
          updateQueueItem(item.queueId, { progress: pct });
          setUploadProgress(pct);
        },
      });

      await createDocumentMetadata({
        id: docId,
        fileName: saved.fileName,
        mimeType: saved.normalizedMime,
        fileSize: saved.fileSize,
        checksumSha256: saved.checksumSha256,
        storageKey: saved.storageKey,
        docType,
        extractionStatus: initialStatus,
        extractedTextSnippet: textSnippet,
      });

      updateQueueItem(item.queueId, {
        status: 'saved',
        progress: 100,
        docId,
        storageKey: saved.storageKey,
      });

      return {
        docId,
        storageKey: saved.storageKey,
        normalizedMime: saved.normalizedMime,
        fileName: saved.fileName,
      };
    } catch (err) {
      if (err instanceof LocalDocumentError) {
        updateQueueItem(item.queueId, {
          status: err.failureCategory === 'duplicate_file' ? 'duplicate' : 'error',
          progress: 0,
          errorMessage: err.message,
          errorCode: err.code,
          errorCategory: err.failureCategory,
          duplicateFileName: err.duplicateDoc?.fileName,
        });
      } else {
        updateQueueItem(item.queueId, {
          status: 'error',
          progress: 0,
          errorMessage: err instanceof Error ? err.message : 'Unable to save file to IndexedDB.',
        });
      }
      throw err;
    }
  };

  const handleSaveAllOnly = async () => {
    if (queue.length === 0) {
      setErrorMsg('Please drop or select one or more files (PDF, XLSX, XLS, CSV, JPG, or PNG).');
      return;
    }
    if (!activeOrg) {
      setErrorMsg('Create or select an organisation workspace first.');
      return;
    }

    setLastMode('upload_only');
    setErrorMsg(null);
    setErrorMeta(null);
    setDuplicateTargetQueueId(null);
    setSuccessMsg(null);
    setStatusStep('uploading');

    const targets = queue.filter((q) => q.status === 'pending' || q.status === 'error');
    if (targets.length === 0) {
      setStatusStep('idle');
      return;
    }

    let savedCount = 0;
    for (const item of targets) {
      try {
        const res = await saveSingleQueueItemToIndexedDb(item, false, 'uploaded');
        if (res) {
          savedCount += 1;
          setUploadedDocId(res.docId);
          setUploadedStorageKey(res.storageKey);
          setActiveFileName(res.fileName);
        }
      } catch (err) {
        if (targets.length === 1) {
          const msg = err instanceof Error ? err.message : 'Unable to save file.';
          setErrorMsg(msg);
          if (err instanceof LocalDocumentError) {
            setErrorMeta({ code: err.code, failureCategory: err.failureCategory });
            if (err.failureCategory === 'duplicate_file') {
              setDuplicateTargetQueueId(item.queueId);
            }
          }
          setStatusStep('idle');
          setUploadProgress(0);
          return;
        }
      }
    }

    setStatusStep(savedCount > 0 ? 'done' : 'idle');
    if (savedCount > 0) {
      setSuccessMsg(
        `Saved ${savedCount} file${savedCount === 1 ? '' : 's'} to IndexedDB and added to Document Library.`
      );
      onSaved?.();
    }
  };

  const runUploadAndExtract = async (targetItem?: QueuedFileItem, allowDuplicate = false) => {
    const item = targetItem ?? primaryPendingItem;
    if (!item) {
      setErrorMsg('Please select a file (PDF, XLSX, XLS, CSV, JPG, or PNG) first.');
      return;
    }
    if (!activeOrg) {
      setErrorMsg('Create or select an organisation workspace before saving files.');
      return;
    }
    if (orgRole === 'viewer') {
      setErrorMsg('Viewer role is read-only.');
      return;
    }

    const lowerName = item.file.name.toLowerCase();
    const isSpreadsheet =
      lowerName.endsWith('.csv') ||
      lowerName.endsWith('.xls') ||
      lowerName.endsWith('.xlsx');

    setLastMode('extract');
    setErrorMsg(null);
    setErrorMeta(null);
    setDuplicateTargetQueueId(null);
    setSuccessMsg(null);
    setStatusStep('uploading');
    setUploadProgress(0);

    let docId = item.docId ?? '';
    let storageKey = item.storageKey ?? '';
    let normalizedMime = item.file.type;
    let fileName = item.file.name;

    try {
      if (item.status !== 'saved' || !docId) {
        const saved = await saveSingleQueueItemToIndexedDb(item, allowDuplicate, 'processing');
        if (!saved) return;
        docId = saved.docId;
        storageKey = saved.storageKey;
        normalizedMime = saved.normalizedMime;
        fileName = saved.fileName;
      }

      setUploadedDocId(docId);
      setUploadedStorageKey(storageKey);
      setActiveFileName(fileName);

      // Parse spreadsheets deterministically for bank_statement / purchase_register
      if (isSpreadsheet && docType === 'bank_statement') {
        setStatusStep('extracting');
        const parsed = await parseBankStatementFile(item.file);
        setBankRows(parsed);
        await updateDocumentMetadata(docId, { extractionStatus: 'extracted' });
        setStatusStep('review');
        return;
      }

      if (isSpreadsheet && docType === 'purchase_register') {
        setStatusStep('extracting');
        const parsed = await parseRegisterFile(item.file);
        setRegisterRows(
          parsed.map((r) => ({
            invoiceNumber: r.invoiceNumber,
            invoiceDate: r.invoiceDate || new Date().toISOString().slice(0, 10),
            supplierName: r.supplierName,
            supplierGstin: r.supplierGstin,
            taxableAmount: r.taxableAmount,
            gstAmount: r.gstAmount,
            totalAmount: r.totalAmount,
          }))
        );
        await updateDocumentMetadata(docId, { extractionStatus: 'extracted' });
        setStatusStep('review');
        return;
      }

      if (!isSpreadsheet && (docType === 'bank_statement' || docType === 'purchase_register')) {
        await updateDocumentMetadata(docId, { extractionStatus: 'uploaded' });
        setStatusStep('done');
        setSuccessMsg(
          `"${fileName}" saved in IndexedDB. CSV/XLS/XLSX files support automated row extraction; preview this PDF anytime in Document Library.`
        );
        onSaved?.();
        return;
      }

      setStatusStep('extracting');
      setLastExtractionUsedOcr(false);
      setExtractionProgress({
        stage: 'reading_pages',
        isScannedOcr: false,
        detailMessage: 'Inspecting document pages...',
        progressPct: 10,
      });

      const res = await extractInvoiceLocally({
        file: item.file,
        fileName,
        mimeType: normalizedMime,
        docType,
        onProgress: (ev) => {
          setExtractionProgress(ev);
          if (ev.isScannedOcr) setLastExtractionUsedOcr(true);
        },
      });

      const ext = res.extracted;
      setLastExtractionUsedOcr(Boolean(res.usedOcr));
      setUncertaintyNotes(ext.uncertaintyNotes);
      setConfidenceMap(ext.confidence);
      setArithmeticCheck(res.validation);

      if (docType === 'invoice' || docType === 'gst_invoice' || docType === 'other') {
        setLineItems(ext.lineItems ?? []);
        setInvoiceForm({
          invoiceNumber: ext.invoiceNumber ?? '',
          invoiceDate: ext.invoiceDate ?? new Date().toISOString().slice(0, 10),
          dueDate: ext.dueDate ?? '',
          partyName: ext.supplierName ?? '',
          supplierDetails: ext.supplierDetails ?? '',
          supplierGstin: ext.supplierGstin ?? '',
          supplierPan: ext.supplierPan ?? '',
          buyerName: ext.buyerName ?? '',
          buyerDetails: ext.buyerDetails ?? '',
          buyerGstin: ext.buyerGstin ?? '',
          buyerPan: ext.buyerPan ?? '',
          placeOfSupply: ext.placeOfSupply ?? '',
          hsnSacCode: ext.hsnSacCode ?? '',
          taxableAmount: ext.taxableAmount !== null ? String(ext.taxableAmount) : '0',
          cgstAmount: ext.cgstAmount !== null ? String(ext.cgstAmount) : '0',
          sgstAmount: ext.sgstAmount !== null ? String(ext.sgstAmount) : '0',
          igstAmount: ext.igstAmount !== null ? String(ext.igstAmount) : '0',
          cessAmount: ext.cessAmount !== null ? String(ext.cessAmount) : '0',
          totalAmount: ext.totalAmount !== null ? String(ext.totalAmount) : '0',
          amountInWords: ext.amountInWords ?? '',
          reverseCharge: ext.reverseCharge ?? '',
          notes: '',
        });
      } else if (docType === 'expense_receipt') {
        const gstTotal =
          (ext.cgstAmount ?? 0) + (ext.sgstAmount ?? 0) + (ext.igstAmount ?? 0) + (ext.cessAmount ?? 0);
        setExpenseForm({
          date: ext.invoiceDate ?? new Date().toISOString().slice(0, 10),
          vendor: ext.supplierName ?? '',
          category: 'Office & Operations',
          description: ext.lineItems?.[0]?.description ?? '',
          amount: ext.totalAmount !== null ? String(ext.totalAmount) : '0',
          gstIncluded: gstTotal > 0 ? String(Number(gstTotal.toFixed(2))) : '0',
          paymentMethod: 'Corporate Card',
        });
      } else if (docType === 'vendor_details') {
        setVendorForm({
          partyType: 'vendor',
          companyName: ext.supplierName ?? '',
          gstin: ext.supplierGstin ?? '',
          address: ext.supplierDetails ?? '',
          stateName: ext.placeOfSupply ?? '',
          stateCode: ext.supplierGstin ? ext.supplierGstin.slice(0, 2) : '',
          contactName: '',
          email: '',
          phone: '',
        });
      }

      await updateDocumentMetadata(docId, {
        extractionStatus: 'extracted',
        ...(res.recognizedText ? { extractedTextSnippet: res.recognizedText.slice(0, 500) } : {}),
      });
      setExtractionProgress(null);
      setStatusStep('review');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Document processing failed.';
      setErrorMsg(msg);
      if (err instanceof LocalDocumentError) {
        setErrorMeta({
          code: err.code,
          failureCategory: err.failureCategory,
        });
        if (err.failureCategory === 'duplicate_file') {
          setDuplicateTargetQueueId(item.queueId);
        }
      }
      if (docId) {
        try {
          await updateDocumentMetadata(docId, {
            extractionStatus: 'failed',
            errorMessage: msg,
          });
        } catch {
          // Ignore if metadata row does not exist
        }
      }
      setUploadProgress(0);
      setStatusStep('idle');
    }
  };

  const handleForceSaveDuplicate = async (queueId: string) => {
    const item = queue.find((q) => q.queueId === queueId);
    if (!item) return;
    if (lastMode === 'extract') {
      await runUploadAndExtract(item, true);
    } else {
      setErrorMsg(null);
      setErrorMeta(null);
      setDuplicateTargetQueueId(null);
      setStatusStep('uploading');
      try {
        const res = await saveSingleQueueItemToIndexedDb(item, true, 'uploaded');
        if (res) {
          setUploadedDocId(res.docId);
          setUploadedStorageKey(res.storageKey);
          setActiveFileName(res.fileName);
          setStatusStep('done');
          setSuccessMsg(`Saved copy of "${res.fileName}" to IndexedDB Document Library.`);
          onSaved?.();
        }
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Failed to save duplicate copy.');
        setStatusStep('idle');
      }
    }
  };

  const recalculateFromLineItems = (rows: InvoiceLineItem[] = lineItems) => {
    const taxable = rows.reduce((s, li) => s + (Number(li.taxableValue) || 0), 0);
    const cgst = rows.reduce((s, li) => s + (Number(li.cgstAmount) || 0), 0);
    const sgst = rows.reduce((s, li) => s + (Number(li.sgstAmount) || 0), 0);
    const igst = rows.reduce((s, li) => s + (Number(li.igstAmount) || 0), 0);
    const cess = rows.reduce((s, li) => s + (Number(li.cessAmount) || 0), 0);
    const total = rows.reduce((s, li) => s + (Number(li.totalAmount) || 0), 0);
    setInvoiceForm((prev) => ({
      ...prev,
      taxableAmount: taxable.toFixed(2),
      cgstAmount: cgst.toFixed(2),
      sgstAmount: sgst.toFixed(2),
      igstAmount: igst.toFixed(2),
      cessAmount: cess.toFixed(2),
      totalAmount: total.toFixed(2),
    }));
  };

  const updateLineItemField = (
    itemId: string,
    field: keyof InvoiceLineItem,
    rawValue: string
  ) => {
    setLineItems((prev) =>
      prev.map((li) => {
        if (li.id !== itemId) return li;
        if (field === 'description' || field === 'hsnSacCode' || field === 'unit') {
          return { ...li, [field]: rawValue };
        }
        const num = Number(rawValue) || 0;
        const updated = { ...li, [field]: num };
        if (field === 'quantity' || field === 'unitPrice') {
          if (updated.unitPrice !== undefined && updated.unitPrice > 0) {
            updated.taxableValue = Number((updated.quantity * updated.unitPrice).toFixed(2));
          }
        }
        if (field !== 'totalAmount') {
          updated.totalAmount = Number(
            (
              updated.taxableValue +
              updated.cgstAmount +
              updated.sgstAmount +
              updated.igstAmount +
              (updated.cessAmount ?? 0)
            ).toFixed(2)
          );
        }
        return updated;
      })
    );
  };

  const addEmptyLineItem = () => {
    setLineItems((prev) => [
      ...prev,
      {
        id: generateSafeId('li'),
        description: '',
        hsnSacCode: invoiceForm.hsnSacCode || '',
        quantity: 1,
        unit: 'NOS',
        unitPrice: 0,
        taxableValue: 0,
        cgstAmount: 0,
        sgstAmount: 0,
        igstAmount: 0,
        cessAmount: 0,
        totalAmount: 0,
      },
    ]);
  };

  const handleSaveReviewedInvoice = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (!invoiceForm.invoiceNumber.trim() || !invoiceForm.partyName.trim()) {
      setErrorMsg('Invoice number and supplier/party name are required before saving.');
      return;
    }
    if (!isValidGstinFormat(invoiceForm.supplierGstin) || !isValidGstinFormat(invoiceForm.buyerGstin)) {
      setErrorMsg('Enter valid 15-character GSTINs or leave optional GSTIN fields blank.');
      return;
    }
    if (!isValidPanFormat(invoiceForm.supplierPan) || !isValidPanFormat(invoiceForm.buyerPan)) {
      setErrorMsg('Enter valid 10-character PANs (e.g. AAACJ6715G) or leave optional PAN fields blank.');
      return;
    }

    setStatusStep('saving');
    try {
      const matchingParty = parties.find(
        (p) => p.companyName.toLowerCase() === invoiceForm.partyName.trim().toLowerCase()
      );
      const cleanedLineItems = lineItems.filter((li) => li.description.trim() || li.totalAmount > 0);
      const cessNum = Number(invoiceForm.cessAmount) || 0;
      const saved = await saveInvoice({
        docKind: targetInvoiceKind,
        invoiceNumber: invoiceForm.invoiceNumber.trim(),
        invoiceDate: invoiceForm.invoiceDate,
        dueDate: invoiceForm.dueDate || undefined,
        partyId: matchingParty?.id,
        partyName: invoiceForm.partyName.trim(),
        supplierDetails: invoiceForm.supplierDetails.trim() || undefined,
        supplierGstin: invoiceForm.supplierGstin.trim() || undefined,
        supplierPan: invoiceForm.supplierPan.trim() || undefined,
        buyerName: invoiceForm.buyerName.trim() || undefined,
        buyerDetails: invoiceForm.buyerDetails.trim() || undefined,
        buyerGstin: invoiceForm.buyerGstin.trim() || undefined,
        buyerPan: invoiceForm.buyerPan.trim() || undefined,
        placeOfSupply: invoiceForm.placeOfSupply.trim() || undefined,
        hsnSacCode: invoiceForm.hsnSacCode.trim() || undefined,
        lineItems: cleanedLineItems.length > 0 ? cleanedLineItems : undefined,
        taxableAmount: Number(invoiceForm.taxableAmount) || 0,
        cgstAmount: Number(invoiceForm.cgstAmount) || 0,
        sgstAmount: Number(invoiceForm.sgstAmount) || 0,
        igstAmount: Number(invoiceForm.igstAmount) || 0,
        cessAmount: cessNum > 0 ? cessNum : undefined,
        totalAmount: Number(invoiceForm.totalAmount) || 0,
        amountInWords: invoiceForm.amountInWords.trim() || undefined,
        reverseCharge:
          invoiceForm.reverseCharge === 'Yes' || invoiceForm.reverseCharge === 'No'
            ? invoiceForm.reverseCharge
            : undefined,
        source: 'local_extracted',
        documentId: uploadedDocId ?? undefined,
        storageKey: uploadedStorageKey ?? undefined,
        notes: invoiceForm.notes.trim() || undefined,
        status: 'posted',
      });

      if (uploadedDocId) {
        await updateDocumentMetadata(uploadedDocId, {
          extractionStatus: 'linked',
          linkedRecordType: targetInvoiceKind,
          linkedRecordId: saved.id,
        });
      }

      setStatusStep('done');
      setSuccessMsg('Invoice saved to IndexedDB ledger & linked in Document Library.');
      clearQueueAndInput();
      onSaved?.();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to save invoice.');
      setStatusStep('review');
    }
  };

  const handleSaveReviewedExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    const amount = Number(expenseForm.amount);
    if (!expenseForm.vendor.trim() || !Number.isFinite(amount) || amount <= 0) {
      setErrorMsg('Vendor and a positive amount are required.');
      return;
    }
    setStatusStep('saving');
    try {
      const saved = await saveExpense({
        date: expenseForm.date,
        vendor: expenseForm.vendor.trim(),
        category: expenseForm.category,
        description: expenseForm.description.trim() || undefined,
        amount,
        gstIncluded: Number(expenseForm.gstIncluded) || 0,
        paymentMethod: expenseForm.paymentMethod,
        isRecurring: false,
        recurringFrequency: 'none',
        documentId: uploadedDocId ?? undefined,
        storageKey: uploadedStorageKey ?? undefined,
      });
      if (uploadedDocId) {
        await updateDocumentMetadata(uploadedDocId, {
          extractionStatus: 'linked',
          linkedRecordType: 'expense',
          linkedRecordId: saved.id,
        });
      }
      setStatusStep('done');
      setSuccessMsg('Expense saved to IndexedDB ledger & linked in Document Library.');
      clearQueueAndInput();
      onSaved?.();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to save expense.');
      setStatusStep('review');
    }
  };

  const handleSaveReviewedVendor = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (!vendorForm.companyName.trim()) {
      setErrorMsg('Company name is required.');
      return;
    }
    if (!isValidGstinFormat(vendorForm.gstin)) {
      setErrorMsg('GSTIN must match the 15-character Indian GSTIN format.');
      return;
    }
    setStatusStep('saving');
    try {
      const saved = await saveParty({
        partyType: vendorForm.partyType,
        companyName: vendorForm.companyName.trim(),
        gstin: vendorForm.gstin.trim() || undefined,
        address: vendorForm.address.trim() || undefined,
        stateName: vendorForm.stateName.trim() || undefined,
        stateCode: vendorForm.stateCode.trim() || undefined,
        contactName: vendorForm.contactName.trim() || undefined,
        email: vendorForm.email.trim() || undefined,
        phone: vendorForm.phone.trim() || undefined,
        status: 'active',
      });
      if (uploadedDocId) {
        await updateDocumentMetadata(uploadedDocId, {
          extractionStatus: 'linked',
          linkedRecordType: 'party',
          linkedRecordId: saved.id,
        });
      }
      setStatusStep('done');
      setSuccessMsg('Party profile saved to IndexedDB & linked in Document Library.');
      clearQueueAndInput();
      onSaved?.();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to save vendor.');
      setStatusStep('review');
    }
  };

  const handleSaveBankRows = async () => {
    if (bankRows.length === 0) return;
    setStatusStep('saving');
    try {
      await importBankTransactions(bankRows, {
        sourceFileName: activeFileName || 'bank_statement',
        documentId: uploadedDocId ?? undefined,
      });
      if (uploadedDocId) {
        await updateDocumentMetadata(uploadedDocId, {
          extractionStatus: 'linked',
          linkedRecordType: 'bankTransactions',
        });
      }
      setStatusStep('done');
      setSuccessMsg('Bank transactions imported to IndexedDB & linked in Document Library.');
      clearQueueAndInput();
      onSaved?.();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to import bank rows.');
      setStatusStep('review');
    }
  };

  const handleSaveRegisterEntries = async () => {
    if (registerRows.length === 0) return;
    setStatusStep('saving');
    try {
      for (const row of registerRows) {
        const halfGst = Number((row.gstAmount / 2).toFixed(2));
        await saveInvoice({
          docKind: 'purchase_bill',
          invoiceNumber: row.invoiceNumber,
          invoiceDate: row.invoiceDate,
          partyName: row.supplierName,
          supplierGstin: row.supplierGstin || undefined,
          taxableAmount: row.taxableAmount,
          cgstAmount: halfGst,
          sgstAmount: Number((row.gstAmount - halfGst).toFixed(2)),
          igstAmount: 0,
          totalAmount: row.totalAmount,
          source: 'csv_import',
          documentId: uploadedDocId ?? undefined,
          storageKey: uploadedStorageKey ?? undefined,
          status: 'posted',
        });
      }
      if (uploadedDocId) {
        await updateDocumentMetadata(uploadedDocId, {
          extractionStatus: 'linked',
          linkedRecordType: 'purchase_bill_batch',
        });
      }
      setStatusStep('done');
      setSuccessMsg('Purchase register bills imported to IndexedDB & linked in Document Library.');
      clearQueueAndInput();
      onSaved?.();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to import purchase register entries.');
      setStatusStep('review');
    }
  };

  const getFileIcon = (fileName: string) => {
    const lower = fileName.toLowerCase();
    if (lower.endsWith('.csv') || lower.endsWith('.xls') || lower.endsWith('.xlsx')) {
      return <FileSpreadsheet className="w-4 h-4 text-[#2563EB] shrink-0" />;
    }
    if (lower.endsWith('.png') || lower.endsWith('.jpg') || lower.endsWith('.jpeg')) {
      return <ImageIcon className="w-4 h-4 text-[#2563EB] shrink-0" />;
    }
    return <FileText className="w-4 h-4 text-[#2563EB] shrink-0" />;
  };

  const isInvoiceKind = docType === 'invoice' || docType === 'gst_invoice' || docType === 'other';

  return (
    <div className="bg-white border border-[#E2E8F0] rounded-2xl p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E8F0] pb-3.5">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-[#EFF6FF] text-[#2563EB] flex items-center justify-center">
            <HardDrive className="w-4 h-4" />
          </div>
          <div>
            <h2 className="text-sm font-bold text-[#172033]">{title}</h2>
            <p className="text-xs text-[#64748B]">
              Stores original files in browser IndexedDB and automatically extracts native or scanned invoices via PDF.js, Tesseract OCR &amp; SheetJS.
            </p>
          </div>
        </div>
        {statusStep === 'done' && (
          <div className="flex items-center gap-1.5 text-xs font-semibold text-[#2563EB]">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>Saved to IndexedDB</span>
          </div>
        )}
      </div>

      {statusStep === 'done' && successMsg && (
        <div className="p-3.5 rounded-xl bg-[#EFF6FF] border border-[#BFDBFE] text-xs text-[#172554] flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-[#2563EB] shrink-0" />
          <span>{successMsg}</span>
        </div>
      )}

      {errorMsg && (
        <UploadDiagnosticsAlert
          message={errorMsg}
          errorCode={errorMeta?.code}
          failureCategory={errorMeta?.failureCategory}
          onRetry={
            primaryPendingItem && statusStep === 'idle' && errorMeta?.failureCategory !== 'duplicate_file'
              ? () => (lastMode === 'upload_only' ? handleSaveAllOnly() : runUploadAndExtract(primaryPendingItem))
              : null
          }
          onForceSaveDuplicate={
            duplicateTargetQueueId ? () => handleForceSaveDuplicate(duplicateTargetQueueId) : null
          }
        />
      )}

      {/* Drag & Drop + Document Type Controls */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
        <div className="lg:col-span-4 space-y-3">
          <div>
            <label className="block text-xs font-semibold text-[#172033] mb-1.5">
              Document Type
            </label>
            <select
              value={docType}
              onChange={(e) => {
                setDocType(e.target.value as DocumentKind);
                setStatusStep('idle');
              }}
              className="w-full px-3.5 py-2.5 rounded-xl border border-[#E2E8F0] text-xs font-medium text-[#172033] bg-white focus:outline-none focus:border-[#2563EB]"
            >
              {typeOptions.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div className="flex flex-col sm:flex-row lg:flex-col gap-2">
            <button
              type="button"
              disabled={queue.length === 0 || statusStep === 'uploading' || statusStep === 'extracting' || orgRole === 'viewer'}
              onClick={handleSaveAllOnly}
              className="w-full py-2.5 px-3 rounded-xl border border-[#BFDBFE] bg-[#EFF6FF] hover:bg-[#DBEAFE] disabled:opacity-50 text-[#172554] text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
            >
              {statusStep === 'uploading' && lastMode === 'upload_only' ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Saving {uploadProgress}%</span>
                </>
              ) : (
                <>
                  <HardDrive className="w-4 h-4 text-[#2563EB]" />
                  <span>
                    Save {queue.length > 1 ? `All (${queue.length})` : 'File'} to Library
                  </span>
                </>
              )}
            </button>

            <button
              type="button"
              disabled={!primaryPendingItem || statusStep === 'uploading' || statusStep === 'extracting' || orgRole === 'viewer'}
              onClick={() => runUploadAndExtract(primaryPendingItem ?? undefined, false)}
              className="w-full py-2.5 px-3 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-50 text-white text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
            >
              {statusStep === 'uploading' && lastMode === 'extract' ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Saving {uploadProgress}%</span>
                </>
              ) : statusStep === 'extracting' ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Extracting Locally...</span>
                </>
              ) : (
                <>
                  <Sparkles className="w-4 h-4" />
                  <span>Save &amp; Extract Fields</span>
                </>
              )}
            </button>
          </div>
        </div>

        <div className="lg:col-span-8 flex flex-col">
          <label className="block text-xs font-semibold text-[#172033] mb-1.5">
            Drop Files or Browse (PDF, XLSX, XLS, CSV, JPG, PNG — max 25 MB each)
          </label>
          <label
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragging(false);
              if (e.dataTransfer.files?.length) {
                addFilesToQueue(e.dataTransfer.files);
              }
            }}
            className={`flex-1 min-h-[116px] flex flex-col items-center justify-center gap-2 px-4 py-4 rounded-xl border-2 border-dashed transition-colors cursor-pointer ${
              isDragging
                ? 'border-[#2563EB] bg-[#DBEAFE]/50'
                : 'border-[#93C5FD] bg-[#EFF6FF]/40 hover:bg-[#EFF6FF]/80'
            }`}
          >
            <div className="w-9 h-9 rounded-xl bg-white border border-[#BFDBFE] text-[#2563EB] flex items-center justify-center">
              <FileUp className="w-4 h-4" />
            </div>
            <div className="text-center">
              <div className="text-xs font-semibold text-[#172033]">
                Drag &amp; drop single or multiple documents here, or{' '}
                <span className="text-[#2563EB] underline">browse</span>
              </div>
              <div className="text-[11px] text-[#64748B] mt-0.5">
                All files are hashed (SHA-256) and stored locally in IndexedDB with zero external uploads.
              </div>
            </div>
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept=".pdf,.xlsx,.xls,.csv,.jpg,.jpeg,.png"
              onChange={(e) => {
                if (e.target.files) addFilesToQueue(e.target.files);
              }}
              className="hidden"
            />
          </label>
        </div>
      </div>

      {/* Selected File Queue */}
      {queue.length > 0 && (
        <div className="border border-[#E2E8F0] rounded-xl divide-y divide-[#E2E8F0] bg-[#F7F9FC]">
          <div className="px-3.5 py-2 flex items-center justify-between text-[11px] font-semibold text-[#64748B]">
            <span>Upload Queue ({queue.length})</span>
            <button
              type="button"
              onClick={clearQueueAndInput}
              className="text-[#64748B] hover:text-red-600 cursor-pointer"
            >
              Clear Queue
            </button>
          </div>
          {queue.map((item) => (
            <div
              key={item.queueId}
              className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 bg-white text-xs"
            >
              <div className="flex items-center gap-2 min-w-0 flex-1">
                {getFileIcon(item.file.name)}
                <div className="min-w-0">
                  <div className="font-medium text-[#172033] truncate">{item.file.name}</div>
                  <div className="text-[11px] text-[#64748B] tabular-nums">
                    {(item.file.size / 1024).toFixed(1)} KB
                    {item.status === 'saved' && ' • Stored in IndexedDB'}
                    {item.status === 'saving' && ` • Saving ${item.progress}%`}
                    {item.status === 'duplicate' && ' • Duplicate found'}
                    {item.status === 'error' && item.errorMessage ? ` • ${item.errorMessage}` : ''}
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                {item.status === 'duplicate' && (
                  <button
                    type="button"
                    onClick={() => handleForceSaveDuplicate(item.queueId)}
                    className="px-2.5 py-1 rounded-lg bg-amber-50 border border-amber-300 text-amber-800 text-[11px] font-semibold cursor-pointer"
                  >
                    Save Copy Anyway
                  </button>
                )}
                {item.status === 'saved' && (
                  <button
                    type="button"
                    onClick={() => runUploadAndExtract(item, true)}
                    className="px-2.5 py-1 rounded-lg bg-[#EFF6FF] text-[#2563EB] text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                  >
                    <Upload className="w-3 h-3" />
                    <span>Extract</span>
                  </button>
                )}
                <button
                  type="button"
                  title="Remove from queue"
                  onClick={() => removeQueueItem(item.queueId)}
                  className="p-1 rounded-lg hover:bg-red-50 text-[#64748B] hover:text-red-600 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Upload & Multi-Stage OCR Progress */}
      {(statusStep === 'uploading' || statusStep === 'extracting') && (
        <div className="p-3.5 rounded-xl bg-[#EFF6FF] border border-[#BFDBFE] space-y-2.5">
          {statusStep === 'extracting' && extractionProgress?.isScannedOcr && (
            <div className="flex items-center gap-2 text-xs font-bold text-[#172554]">
              <Loader2 className="w-4 h-4 text-[#2563EB] animate-spin shrink-0" />
              <span>
                {extractionProgress.bannerMessage ||
                  'Scanned document detected. Reading invoice using OCR...'}
              </span>
            </div>
          )}

          <div className="h-2 w-full rounded-full bg-white border border-[#BFDBFE] overflow-hidden">
            <div
              className="h-full bg-[#2563EB] transition-all duration-200"
              style={{
                width: `${
                  statusStep === 'extracting'
                    ? extractionProgress?.progressPct ?? 35
                    : uploadProgress
                }%`,
              }}
            />
          </div>

          {statusStep === 'uploading' ? (
            <p className="text-[11px] text-[#172554]">
              Saving file binary &amp; metadata to IndexedDB ({uploadProgress}%)...
            </p>
          ) : (
            <div className="space-y-2">
              <p className="text-[11px] font-medium text-[#172554]">
                {extractionProgress?.detailMessage || 'Extracting invoice information...'}
              </p>
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-1.5">
                {(
                  [
                    { id: 'reading_pages', label: 'Reading pages' },
                    { id: 'recognising_text', label: 'Recognising text' },
                    { id: 'extracting_info', label: 'Extracting invoice information' },
                    { id: 'validating_amounts', label: 'Validating amounts' },
                    { id: 'filling_form', label: 'Filling invoice form' },
                  ] as Array<{ id: ExtractionStage; label: string }>
                ).map((step, idx, arr) => {
                  const currentIdx = arr.findIndex((s) => s.id === extractionProgress?.stage);
                  const isDone = currentIdx > idx;
                  const isCurrent = currentIdx === idx;
                  return (
                    <div
                      key={step.id}
                      className={`px-2 py-1.5 rounded-lg border text-[10px] font-semibold flex items-center gap-1.5 ${
                        isDone
                          ? 'bg-white border-[#93C5FD] text-[#2563EB]'
                          : isCurrent
                          ? 'bg-[#2563EB] border-[#2563EB] text-white'
                          : 'bg-white/60 border-[#E2E8F0] text-[#64748B]'
                      }`}
                    >
                      {isDone ? (
                        <CheckCircle2 className="w-3 h-3 shrink-0" />
                      ) : isCurrent ? (
                        <Loader2 className="w-3 h-3 animate-spin shrink-0" />
                      ) : (
                        <span className="w-2 h-2 rounded-full bg-current opacity-40 shrink-0" />
                      )}
                      <span className="truncate">{step.label}</span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Human Review Form: Invoice / Bill / Credit / Debit Note */}
      {statusStep === 'review' && isInvoiceKind && (
        <form onSubmit={handleSaveReviewedInvoice} className="pt-4 border-t border-[#E2E8F0] space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-xs font-bold uppercase tracking-wider text-[#172554]">
                Verify Extracted Invoice Fields
              </h3>
              <p className="text-xs text-[#64748B]">
                Review parsed header fields and line items before posting to your local IndexedDB ledger.
              </p>
            </div>
            <select
              value={targetInvoiceKind}
              onChange={(e) => setTargetInvoiceKind(e.target.value as InvoiceDocKind)}
              className="px-3 py-1.5 rounded-lg border border-[#E2E8F0] text-xs font-semibold text-[#172033] bg-white"
            >
              <option value="purchase_bill">Post as Purchase Bill</option>
              <option value="sales_invoice">Post as Sales Invoice</option>
              <option value="credit_note">Post as Credit Note</option>
              <option value="debit_note">Post as Debit Note</option>
            </select>
          </div>

          {(duplicateInvoiceMatch ||
            (arithmeticCheck && arithmeticCheck.arithmeticValid === false) ||
            uncertaintyNotes.length > 0) && (
            <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 space-y-1.5 text-xs text-amber-900">
              {duplicateInvoiceMatch && (
                <div className="flex items-center gap-2 font-semibold">
                  <ShieldAlert className="w-4 h-4 shrink-0" />
                  <span>
                    Duplicate alert: Invoice number {duplicateInvoiceMatch.invoiceNumber} already exists in your ledger ({formatINR(duplicateInvoiceMatch.totalAmount)}).
                  </span>
                </div>
              )}
              {arithmeticCheck && arithmeticCheck.arithmeticValid === false && (
                <div className="flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>
                    Arithmetic check mismatch: Taxable + GST + Cess = {formatINR(arithmeticCheck.expectedTotal ?? 0)}, difference {formatINR(arithmeticCheck.arithmeticDifference ?? 0)}.
                  </span>
                </div>
              )}
              {lastExtractionUsedOcr && (
                <div className="text-[#172554] font-semibold">
                  • Extracted automatically from scanned document via OCR. Please confirm key numbers before posting.
                </div>
              )}
              {uncertaintyNotes.map((note, idx) => (
                <div key={idx}>• {note}</div>
              ))}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {[
              { key: 'invoiceNumber', label: 'Invoice Number *', type: 'text', required: true },
              { key: 'invoiceDate', label: 'Invoice Date *', type: 'date', required: true },
              { key: 'dueDate', label: 'Due Date', type: 'date', required: false },
              { key: 'placeOfSupply', label: 'Place of Supply', type: 'text', required: false },
              { key: 'partyName', label: 'Supplier Name *', type: 'text', required: true },
              { key: 'supplierGstin', label: 'Supplier GSTIN', type: 'text', required: false },
              { key: 'supplierPan', label: 'Supplier PAN', type: 'text', required: false },
              { key: 'hsnSacCode', label: 'HSN / SAC', type: 'text', required: false },
              { key: 'buyerName', label: 'Buyer Name', type: 'text', required: false },
              { key: 'buyerGstin', label: 'Buyer GSTIN', type: 'text', required: false },
              { key: 'buyerPan', label: 'Buyer PAN', type: 'text', required: false },
              { key: 'taxableAmount', label: 'Taxable Amount (₹)', type: 'number', required: true },
              { key: 'cgstAmount', label: 'CGST (₹)', type: 'number', required: false },
              { key: 'sgstAmount', label: 'SGST (₹)', type: 'number', required: false },
              { key: 'igstAmount', label: 'IGST (₹)', type: 'number', required: false },
              { key: 'cessAmount', label: 'Compensation Cess (₹)', type: 'number', required: false },
            ].map((field) => {
              const conf = confidenceMap[field.key];
              const isWeak = conf === 'missing' || conf === 'low';
              return (
                <div key={field.key}>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-[11px] font-semibold text-[#172033]">{field.label}</label>
                    {conf && (
                      <span
                        className={`text-[10px] font-semibold ${
                          isWeak ? 'text-amber-600' : 'text-[#2563EB]'
                        }`}
                      >
                        {conf}
                      </span>
                    )}
                  </div>
                  <input
                    type={field.type}
                    step={field.type === 'number' ? '0.01' : undefined}
                    required={field.required}
                    value={invoiceForm[field.key as keyof typeof invoiceForm]}
                    onChange={(e) =>
                      setInvoiceForm((prev) => ({ ...prev, [field.key]: e.target.value }))
                    }
                    className={`w-full px-3 py-2 rounded-xl border text-xs text-[#172033] tabular-nums focus:outline-none focus:border-[#2563EB] ${
                      isWeak ? 'border-amber-300 bg-amber-50/40' : 'border-[#E2E8F0] bg-white'
                    }`}
                  />
                </div>
              );
            })}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-semibold text-[#172033] mb-1">
                Supplier Address / Details
              </label>
              <input
                type="text"
                value={invoiceForm.supplierDetails}
                onChange={(e) =>
                  setInvoiceForm((prev) => ({ ...prev, supplierDetails: e.target.value }))
                }
                placeholder="Supplier address / details"
                className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs text-[#172033]"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[#172033] mb-1">
                Buyer Address / Details
              </label>
              <input
                type="text"
                value={invoiceForm.buyerDetails}
                onChange={(e) =>
                  setInvoiceForm((prev) => ({ ...prev, buyerDetails: e.target.value }))
                }
                placeholder="Buyer address / details"
                className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs text-[#172033]"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-2">
              <label className="block text-[11px] font-semibold text-[#172033] mb-1">
                Amount in Words
              </label>
              <input
                type="text"
                value={invoiceForm.amountInWords}
                onChange={(e) =>
                  setInvoiceForm((prev) => ({ ...prev, amountInWords: e.target.value }))
                }
                placeholder="e.g. Rupees One Lakh Thirty Two Thousand Eight Hundred Twenty and Paise Eighty Nine Only"
                className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs text-[#172033]"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[#172033] mb-1">
                Reverse Charge (RCM)
              </label>
              <select
                value={invoiceForm.reverseCharge}
                onChange={(e) =>
                  setInvoiceForm((prev) => ({
                    ...prev,
                    reverseCharge: e.target.value as '' | 'Yes' | 'No',
                  }))
                }
                className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs text-[#172033] bg-white"
              >
                <option value="">Not specified</option>
                <option value="No">No</option>
                <option value="Yes">Yes</option>
              </select>
            </div>
          </div>

          {/* Line Items Editor */}
          <div className="border border-[#E2E8F0] rounded-xl overflow-hidden">
            <div className="px-3.5 py-2.5 bg-[#F7F9FC] border-b border-[#E2E8F0] flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] font-bold uppercase tracking-wider text-[#172554]">
                Line Items ({lineItems.length})
              </span>
              <div className="flex items-center gap-2">
                {lineItems.length > 0 && (
                  <button
                    type="button"
                    onClick={() => recalculateFromLineItems()}
                    className="px-2.5 py-1 rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] text-[#172554] text-[11px] font-semibold cursor-pointer"
                  >
                    Sum Line Items into Totals
                  </button>
                )}
                <button
                  type="button"
                  onClick={addEmptyLineItem}
                  className="px-2.5 py-1 rounded-lg border border-[#E2E8F0] bg-white text-[#172033] text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3 h-3" />
                  <span>Add Row</span>
                </button>
              </div>
            </div>

            {lineItems.length === 0 ? (
              <div className="p-3 text-xs text-[#64748B] text-center">
                No table rows auto-detected. Click &quot;Add Row&quot; to attach itemized lines if needed.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-[11px] text-left">
                  <thead className="bg-[#F7F9FC] text-[#64748B] border-b border-[#E2E8F0]">
                    <tr>
                      <th className="px-2.5 py-2 min-w-[160px]">Description</th>
                      <th className="px-2 py-2 w-20">HSN/SAC</th>
                      <th className="px-2 py-2 w-20 text-right">Qty</th>
                      <th className="px-2 py-2 w-16">Unit</th>
                      <th className="px-2 py-2 w-24 text-right">Rate (₹)</th>
                      <th className="px-2 py-2 w-24 text-right">Taxable</th>
                      <th className="px-2 py-2 w-20 text-right">CGST</th>
                      <th className="px-2 py-2 w-20 text-right">SGST</th>
                      <th className="px-2 py-2 w-20 text-right">IGST</th>
                      <th className="px-2 py-2 w-18 text-right">Cess</th>
                      <th className="px-2 py-2 w-24 text-right">Total</th>
                      <th className="px-2 py-2 w-10"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E8F0]">
                    {lineItems.map((li) => (
                      <tr key={li.id}>
                        <td className="px-2 py-1.5">
                          <input
                            type="text"
                            value={li.description}
                            onChange={(e) => updateLineItemField(li.id, 'description', e.target.value)}
                            className="w-full px-2 py-1 rounded border border-[#E2E8F0] text-xs"
                          />
                        </td>
                        <td className="px-1.5 py-1.5">
                          <input
                            type="text"
                            value={li.hsnSacCode ?? ''}
                            onChange={(e) => updateLineItemField(li.id, 'hsnSacCode', e.target.value)}
                            className="w-full px-2 py-1 rounded border border-[#E2E8F0] text-xs font-mono"
                          />
                        </td>
                        <td className="px-1.5 py-1.5">
                          <input
                            type="number"
                            step="0.001"
                            value={li.quantity}
                            onChange={(e) => updateLineItemField(li.id, 'quantity', e.target.value)}
                            className="w-full px-2 py-1 rounded border border-[#E2E8F0] text-xs text-right tabular-nums"
                          />
                        </td>
                        <td className="px-1.5 py-1.5">
                          <input
                            type="text"
                            value={li.unit ?? ''}
                            placeholder="MT"
                            onChange={(e) => updateLineItemField(li.id, 'unit', e.target.value)}
                            className="w-full px-2 py-1 rounded border border-[#E2E8F0] text-xs uppercase"
                          />
                        </td>
                        <td className="px-1.5 py-1.5">
                          <input
                            type="number"
                            step="0.01"
                            value={li.unitPrice ?? ''}
                            onChange={(e) => updateLineItemField(li.id, 'unitPrice', e.target.value)}
                            className="w-full px-2 py-1 rounded border border-[#E2E8F0] text-xs text-right tabular-nums"
                          />
                        </td>
                        <td className="px-1.5 py-1.5">
                          <input
                            type="number"
                            step="0.01"
                            value={li.taxableValue}
                            onChange={(e) => updateLineItemField(li.id, 'taxableValue', e.target.value)}
                            className="w-full px-2 py-1 rounded border border-[#E2E8F0] text-xs text-right tabular-nums"
                          />
                        </td>
                        <td className="px-1.5 py-1.5">
                          <input
                            type="number"
                            step="0.01"
                            value={li.cgstAmount}
                            onChange={(e) => updateLineItemField(li.id, 'cgstAmount', e.target.value)}
                            className="w-full px-2 py-1 rounded border border-[#E2E8F0] text-xs text-right tabular-nums"
                          />
                        </td>
                        <td className="px-1.5 py-1.5">
                          <input
                            type="number"
                            step="0.01"
                            value={li.sgstAmount}
                            onChange={(e) => updateLineItemField(li.id, 'sgstAmount', e.target.value)}
                            className="w-full px-2 py-1 rounded border border-[#E2E8F0] text-xs text-right tabular-nums"
                          />
                        </td>
                        <td className="px-1.5 py-1.5">
                          <input
                            type="number"
                            step="0.01"
                            value={li.igstAmount}
                            onChange={(e) => updateLineItemField(li.id, 'igstAmount', e.target.value)}
                            className="w-full px-2 py-1 rounded border border-[#E2E8F0] text-xs text-right tabular-nums"
                          />
                        </td>
                        <td className="px-1.5 py-1.5">
                          <input
                            type="number"
                            step="0.01"
                            value={li.cessAmount ?? 0}
                            onChange={(e) => updateLineItemField(li.id, 'cessAmount', e.target.value)}
                            className="w-full px-2 py-1 rounded border border-[#E2E8F0] text-xs text-right tabular-nums"
                          />
                        </td>
                        <td className="px-1.5 py-1.5">
                          <input
                            type="number"
                            step="0.01"
                            value={li.totalAmount}
                            onChange={(e) => updateLineItemField(li.id, 'totalAmount', e.target.value)}
                            className="w-full px-2 py-1 rounded border border-[#E2E8F0] text-xs font-semibold text-right tabular-nums"
                          />
                        </td>
                        <td className="px-1.5 py-1.5 text-center">
                          <button
                            type="button"
                            onClick={() => setLineItems((prev) => prev.filter((x) => x.id !== li.id))}
                            className="p-1 text-red-600 hover:bg-red-50 rounded cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
            <div>
              <label className="block text-[11px] font-semibold text-[#172033] mb-1">
                Grand Total (₹) *
              </label>
              <input
                type="number"
                step="0.01"
                required
                value={invoiceForm.totalAmount}
                onChange={(e) =>
                  setInvoiceForm((prev) => ({ ...prev, totalAmount: e.target.value }))
                }
                className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs font-bold text-[#172033] tabular-nums"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[#172033] mb-1">Notes</label>
              <input
                type="text"
                value={invoiceForm.notes}
                onChange={(e) => setInvoiceForm((prev) => ({ ...prev, notes: e.target.value }))}
                placeholder="Optional verification memo"
                className="w-full px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs text-[#172033]"
              />
            </div>
            <button
              type="submit"
              className="py-2.5 px-4 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold cursor-pointer"
            >
              Confirm &amp; Post to Ledger
            </button>
          </div>
        </form>
      )}

      {statusStep === 'review' && docType === 'expense_receipt' && (
        <form onSubmit={handleSaveReviewedExpense} className="pt-4 border-t border-[#E2E8F0] space-y-3">
          <h3 className="text-xs font-bold uppercase tracking-wider text-[#172554]">
            Verify Extracted Receipt Details
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <input
              type="date"
              required
              value={expenseForm.date}
              onChange={(e) => setExpenseForm((p) => ({ ...p, date: e.target.value }))}
              className="px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs"
            />
            <input
              type="text"
              required
              placeholder="Vendor *"
              value={expenseForm.vendor}
              onChange={(e) => setExpenseForm((p) => ({ ...p, vendor: e.target.value }))}
              className="px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs"
            />
            <input
              type="text"
              required
              placeholder="Category"
              value={expenseForm.category}
              onChange={(e) => setExpenseForm((p) => ({ ...p, category: e.target.value }))}
              className="px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs"
            />
            <input
              type="number"
              step="0.01"
              required
              placeholder="Total Amount (₹)"
              value={expenseForm.amount}
              onChange={(e) => setExpenseForm((p) => ({ ...p, amount: e.target.value }))}
              className="px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs tabular-nums"
            />
            <input
              type="number"
              step="0.01"
              placeholder="GST Included (₹)"
              value={expenseForm.gstIncluded}
              onChange={(e) => setExpenseForm((p) => ({ ...p, gstIncluded: e.target.value }))}
              className="px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs tabular-nums"
            />
            <button
              type="submit"
              className="py-2 px-4 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold cursor-pointer"
            >
              Confirm &amp; Save Expense
            </button>
          </div>
        </form>
      )}

      {statusStep === 'review' && docType === 'vendor_details' && (
        <form onSubmit={handleSaveReviewedVendor} className="pt-4 border-t border-[#E2E8F0] space-y-3">
          <h3 className="text-xs font-bold uppercase tracking-wider text-[#172554]">
            Verify Extracted Vendor / Customer Profile
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <select
              value={vendorForm.partyType}
              onChange={(e) => setVendorForm((p) => ({ ...p, partyType: e.target.value as PartyType }))}
              className="px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs bg-white"
            >
              <option value="vendor">Vendor</option>
              <option value="customer">Customer</option>
              <option value="both">Both</option>
            </select>
            <input
              type="text"
              required
              placeholder="Company Name *"
              value={vendorForm.companyName}
              onChange={(e) => setVendorForm((p) => ({ ...p, companyName: e.target.value }))}
              className="px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs"
            />
            <input
              type="text"
              maxLength={15}
              placeholder="GSTIN (15 chars)"
              value={vendorForm.gstin}
              onChange={(e) => setVendorForm((p) => ({ ...p, gstin: e.target.value.toUpperCase() }))}
              className="px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs font-mono uppercase"
            />
            <input
              type="text"
              placeholder="Email"
              value={vendorForm.email}
              onChange={(e) => setVendorForm((p) => ({ ...p, email: e.target.value }))}
              className="px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs"
            />
            <input
              type="text"
              placeholder="Phone"
              value={vendorForm.phone}
              onChange={(e) => setVendorForm((p) => ({ ...p, phone: e.target.value }))}
              className="px-3 py-2 rounded-xl border border-[#E2E8F0] text-xs"
            />
            <button
              type="submit"
              className="py-2 px-4 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold cursor-pointer"
            >
              Confirm &amp; Save Party
            </button>
          </div>
        </form>
      )}

      {statusStep === 'review' && docType === 'bank_statement' && (
        <div className="pt-4 border-t border-[#E2E8F0] space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-bold uppercase tracking-wider text-[#172554]">
              Parsed Bank Statement Rows ({bankRows.length})
            </h3>
            <button
              type="button"
              onClick={handleSaveBankRows}
              disabled={bankRows.length === 0}
              className="px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold cursor-pointer"
            >
              Import {bankRows.length} Transactions
            </button>
          </div>
          <div className="max-h-48 overflow-y-auto border border-[#E2E8F0] rounded-xl">
            <table className="w-full text-xs text-left">
              <thead className="bg-[#F7F9FC] text-[#64748B]">
                <tr>
                  <th className="px-3 py-2">Date</th>
                  <th className="px-3 py-2">Description</th>
                  <th className="px-3 py-2 text-right">Debit</th>
                  <th className="px-3 py-2 text-right">Credit</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {bankRows.slice(0, 20).map((r, i) => (
                  <tr key={i}>
                    <td className="px-3 py-1.5 tabular-nums">{r.date}</td>
                    <td className="px-3 py-1.5 truncate max-w-xs">{r.description}</td>
                    <td className="px-3 py-1.5 text-right tabular-nums">{formatINR(r.debit)}</td>
                    <td className="px-3 py-1.5 text-right tabular-nums">{formatINR(r.credit)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {statusStep === 'review' && docType === 'purchase_register' && (
        <div className="pt-4 border-t border-[#E2E8F0] space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-bold uppercase tracking-wider text-[#172554]">
              Parsed Purchase Register Entries ({registerRows.length})
            </h3>
            <button
              type="button"
              onClick={handleSaveRegisterEntries}
              disabled={registerRows.length === 0}
              className="px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold cursor-pointer"
            >
              Import {registerRows.length} Purchase Bills
            </button>
          </div>
          <div className="max-h-48 overflow-y-auto border border-[#E2E8F0] rounded-xl">
            <table className="w-full text-xs text-left">
              <thead className="bg-[#F7F9FC] text-[#64748B]">
                <tr>
                  <th className="px-3 py-2">Invoice #</th>
                  <th className="px-3 py-2">Date</th>
                  <th className="px-3 py-2">Supplier</th>
                  <th className="px-3 py-2 text-right">Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {registerRows.slice(0, 20).map((r, i) => (
                  <tr key={i}>
                    <td className="px-3 py-1.5 font-mono">{r.invoiceNumber}</td>
                    <td className="px-3 py-1.5 tabular-nums">{r.invoiceDate}</td>
                    <td className="px-3 py-1.5">{r.supplierName}</td>
                    <td className="px-3 py-1.5 text-right tabular-nums">{formatINR(r.totalAmount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
