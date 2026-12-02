import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import * as XLSX from 'xlsx';
import { localDb, StoredDocumentRow } from '../lib/db';
import {
  ConfidenceLevel,
  ChatMessage,
  DocumentKind,
  DocumentRecord,
  ExtractedInvoiceDraft,
  InvoiceLineItem,
} from '../types/finance';
import {
  hasMeaningfulPdfText,
  normalizeParsedDate,
  parseCurrencyNumber,
  parseInvoiceTextToDraft,
  parseSpreadsheetRowsToDraft,
  validateExtractedArithmetic,
} from '../utils/localInvoiceParser';
import {
  clampStr,
  computeBufferSha256,
  extractPanFromGstin,
  generateSafeId,
  sanitizeStorageFileName,
  validateUploadFile,
} from '../utils/validation';

if (typeof window !== 'undefined' && pdfWorkerUrl) {
  pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
}

export type ExtractionStage =
  | 'reading_pages'
  | 'recognising_text'
  | 'extracting_info'
  | 'validating_amounts'
  | 'filling_form';

export interface ExtractionProgressEvent {
  stage: ExtractionStage;
  isScannedOcr: boolean;
  bannerMessage?: string;
  detailMessage: string;
  progressPct: number;
}

export type LocalErrorCategory =
  | 'file_validation'
  | 'duplicate_file'
  | 'storage_quota'
  | 'not_found'
  | 'parse_error'
  | 'unknown';

export class LocalDocumentError extends Error {
  readonly code: string;
  readonly failureCategory: LocalErrorCategory;
  readonly retryable: boolean;
  readonly duplicateDoc?: DocumentRecord;

  constructor(params: {
    message: string;
    code: string;
    failureCategory: LocalErrorCategory;
    retryable: boolean;
    duplicateDoc?: DocumentRecord;
  }) {
    super(params.message);
    this.name = 'LocalDocumentError';
    this.code = params.code;
    this.failureCategory = params.failureCategory;
    this.retryable = params.retryable;
    this.duplicateDoc = params.duplicateDoc;
  }
}

export interface LocalUploadResult {
  docId: string;
  storageKey: string;
  normalizedMime: string;
  fileName: string;
  fileSize: number;
  checksumSha256: string;
  retrievalVerified: boolean;
  durationMs: number;
  record: StoredDocumentRow;
}

export interface SpreadsheetPreviewData {
  sheetNames: string[];
  activeSheet: string;
  headers: string[];
  rows: string[][];
  totalRows: number;
}

export async function findDuplicateLocalDocument(
  orgId: string,
  fileName: string,
  fileSize: number,
  checksumSha256: string
): Promise<DocumentRecord | null> {
  const sameChecksum = await localDb.documents
    .where('checksumSha256')
    .equals(checksumSha256)
    .filter((d) => d.orgId === orgId)
    .first();
  if (sameChecksum) {
    const { blob: _blob, ...meta } = sameChecksum;
    return meta;
  }

  const sameNameSize = await localDb.documents
    .where('fileName')
    .equals(fileName)
    .filter((d) => d.orgId === orgId && d.fileSize === fileSize)
    .first();
  if (sameNameSize) {
    const { blob: _blob, ...meta } = sameNameSize;
    return meta;
  }

  return null;
}

export async function saveLocalDocument(params: {
  file: File;
  orgId: string;
  docId: string;
  docType: DocumentKind;
  onProgress?: (progressPct: number) => void;
  allowDuplicate?: boolean;
  extractedTextSnippet?: string;
}): Promise<LocalUploadResult> {
  const { file, orgId, docId, docType, onProgress, allowDuplicate = false } = params;
  const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const elapsedMs = () =>
    Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - startedAt);

  onProgress?.(5);
  const validation = validateUploadFile(file);
  if (!validation.valid) {
    throw new LocalDocumentError({
      code: 'local/invalid-file',
      failureCategory: 'file_validation',
      retryable: false,
      message: validation.error || 'Unsupported file.',
    });
  }

  onProgress?.(25);
  let arrayBuffer: ArrayBuffer;
  try {
    arrayBuffer = await file.arrayBuffer();
  } catch (err) {
    throw new LocalDocumentError({
      code: 'local/read-failed',
      failureCategory: 'file_validation',
      retryable: true,
      message: err instanceof Error ? err.message : 'Unable to read file bytes from disk.',
    });
  }

  onProgress?.(50);
  const checksumSha256 = await computeBufferSha256(arrayBuffer);

  onProgress?.(65);
  if (!allowDuplicate) {
    const existing = await findDuplicateLocalDocument(orgId, file.name, file.size, checksumSha256);
    if (existing) {
      throw new LocalDocumentError({
        code: 'local/duplicate-file',
        failureCategory: 'duplicate_file',
        retryable: false,
        duplicateDoc: existing,
        message: `Duplicate detected: "${existing.fileName}" already exists in this workspace.`,
      });
    }
  }

  const safeName = sanitizeStorageFileName(file.name);
  const storageKey = `idb://${orgId}/${docId}/${safeName}`;
  const now = new Date().toISOString();
  const storedBlob = new Blob([arrayBuffer], { type: validation.normalizedMime });

  const row: StoredDocumentRow = {
    id: docId,
    orgId,
    fileName: clampStr(file.name, 240),
    mimeType: validation.normalizedMime,
    fileSize: file.size,
    checksumSha256,
    storageKey,
    docType,
    extractionStatus: 'uploaded',
    extractedTextSnippet: params.extractedTextSnippet
      ? clampStr(params.extractedTextSnippet, 600)
      : undefined,
    createdAt: now,
    updatedAt: now,
    blob: storedBlob,
  };

  onProgress?.(85);
  try {
    await localDb.documents.put(row);
    const verifiedRow = await localDb.documents.get(docId);
    if (!verifiedRow || !verifiedRow.blob || verifiedRow.blob.size !== file.size) {
      throw new LocalDocumentError({
        code: 'local/verify-failed',
        failureCategory: 'storage_quota',
        retryable: true,
        message: 'IndexedDB could not verify the saved file contents.',
      });
    }
    onProgress?.(100);
    return {
      docId,
      storageKey,
      normalizedMime: validation.normalizedMime,
      fileName: row.fileName,
      fileSize: row.fileSize,
      checksumSha256,
      retrievalVerified: true,
      durationMs: elapsedMs(),
      record: verifiedRow,
    };
  } catch (err) {
    if (err instanceof LocalDocumentError) throw err;
    const msg = err instanceof Error ? err.message : 'Unable to write file to IndexedDB.';
    const isQuota =
      msg.toLowerCase().includes('quota') ||
      (err as { name?: string })?.name === 'QuotaExceededError';
    throw new LocalDocumentError({
      code: isQuota ? 'local/quota-exceeded' : 'local/indexeddb-write-failed',
      failureCategory: isQuota ? 'storage_quota' : 'unknown',
      retryable: !isQuota,
      message: isQuota
        ? 'Browser IndexedDB storage quota exceeded. Export a ZIP backup and remove unused documents to free space.'
        : `Failed to store document in browser IndexedDB: ${msg}`,
    });
  }
}

export async function getLocalDocumentRecord(docIdOrStorageKey: string): Promise<StoredDocumentRow> {
  if (!docIdOrStorageKey) {
    throw new LocalDocumentError({
      code: 'local/not-found',
      failureCategory: 'not_found',
      retryable: false,
      message: 'Document reference is missing.',
    });
  }

  let found = await localDb.documents.get(docIdOrStorageKey);
  if (!found) {
    found = await localDb.documents
      .filter((d) => d.storageKey === docIdOrStorageKey)
      .first();
  }
  if (!found || !found.blob) {
    throw new LocalDocumentError({
      code: 'local/not-found',
      failureCategory: 'not_found',
      retryable: false,
      message: 'Requested file could not be found in local IndexedDB storage.',
    });
  }
  return found;
}

export async function getLocalDocumentBlob(docIdOrStorageKey: string): Promise<Blob> {
  const row = await getLocalDocumentRecord(docIdOrStorageKey);
  return row.blob;
}

export async function downloadLocalDocument(
  docIdOrStorageKey: string,
  fallbackFileName?: string
): Promise<void> {
  const row = await getLocalDocumentRecord(docIdOrStorageKey);
  const url = URL.createObjectURL(row.blob);
  try {
    const a = document.createElement('a');
    a.href = url;
    a.download = row.fileName || fallbackFileName || 'ledgeriq-document';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function deleteLocalDocument(docIdOrStorageKey: string): Promise<void> {
  if (!docIdOrStorageKey) return;
  const existing = await localDb.documents.get(docIdOrStorageKey);
  if (existing) {
    await localDb.documents.delete(existing.id);
    return;
  }
  const byKey = await localDb.documents
    .filter((d) => d.storageKey === docIdOrStorageKey)
    .first();
  if (byKey) {
    await localDb.documents.delete(byKey.id);
  }
}

// ---------- PDF.js Client-Side Engine ----------

async function loadPdfDocument(blob: Blob) {
  const data = new Uint8Array(await blob.arrayBuffer());
  const loadingTask = pdfjsLib.getDocument({ data });
  return await loadingTask.promise;
}

export async function extractTextFromPdf(blob: Blob): Promise<{
  pageCount: number;
  text: string;
}> {
  const pdf = await loadPdfDocument(blob);
  const pageTexts: string[] = [];

  for (let p = 1; p <= pdf.numPages; p++) {
    const page = await pdf.getPage(p);
    const content = await page.getTextContent();
    const linesMap = new Map<number, Array<{ x: number; str: string }>>();

    for (const item of content.items) {
      if (!('str' in item)) continue;
      const textStr = item.str;
      if (!textStr.trim()) continue;
      const transform = item.transform;
      const x = Array.isArray(transform) ? Number(transform[4] ?? 0) : 0;
      const y = Array.isArray(transform) ? Math.round(Number(transform[5] ?? 0) / 3) * 3 : 0;
      const bucket = linesMap.get(y) ?? [];
      bucket.push({ x, str: textStr });
      linesMap.set(y, bucket);
    }

    const sortedYs = Array.from(linesMap.keys()).sort((a, b) => b - a);
    const pageLines = sortedYs.map((y) =>
      linesMap
        .get(y)!
        .sort((a, b) => a.x - b.x)
        .map((token) => token.str)
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim()
    );
    pageTexts.push(pageLines.join('\n'));
  }

  return {
    pageCount: pdf.numPages,
    text: pageTexts.join('\n'),
  };
}

export async function getPdfPageCount(blob: Blob): Promise<number> {
  const pdf = await loadPdfDocument(blob);
  return pdf.numPages;
}

export async function renderPdfPageToCanvas(
  blob: Blob,
  pageNum: number,
  canvas: HTMLCanvasElement,
  scale = 1.35
): Promise<{ numPages: number; width: number; height: number }> {
  const pdf = await loadPdfDocument(blob);
  const safePage = Math.max(1, Math.min(pdf.numPages, pageNum));
  const page = await pdf.getPage(safePage);
  const viewport = page.getViewport({ scale });
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas 2D context is unavailable for PDF rendering.');
  }

  canvas.width = Math.floor(viewport.width);
  canvas.height = Math.floor(viewport.height);
  await page.render({ canvas, canvasContext: ctx, viewport }).promise;

  return {
    numPages: pdf.numPages,
    width: canvas.width,
    height: canvas.height,
  };
}

export interface RenderedPageImage {
  pageNumber: number;
  dataUrl: string;
  base64: string;
  mimeType: 'image/jpeg' | 'image/png';
}

export async function renderPdfPagesToImages(
  blob: Blob,
  maxPages = 8
): Promise<{ totalPages: number; pages: RenderedPageImage[] }> {
  const pdf = await loadPdfDocument(blob);
  const count = Math.min(pdf.numPages, maxPages);
  const pages: RenderedPageImage[] = [];

  for (let p = 1; p <= count; p++) {
    const page = await pdf.getPage(p);
    const baseViewport = page.getViewport({ scale: 1 });
    const maxDim = Math.max(baseViewport.width, baseViewport.height, 1);
    const scale = Math.min(2.2, Math.max(1.5, 2000 / maxDim));
    const viewport = page.getViewport({ scale });

    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.floor(viewport.width));
    canvas.height = Math.max(1, Math.floor(viewport.height));
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Canvas 2D context is unavailable for OCR page rendering.');
    }
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    await page.render({ canvas, canvasContext: ctx, viewport }).promise;
    const dataUrl = canvas.toDataURL('image/jpeg', 0.88);
    const base64 = dataUrl.split(',')[1] || '';
    pages.push({
      pageNumber: p,
      dataUrl,
      base64,
      mimeType: 'image/jpeg',
    });
  }

  return { totalPages: pdf.numPages, pages };
}

async function prepareImageBlobForOcr(blob: Blob): Promise<RenderedPageImage[]> {
  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Unable to decode image for OCR processing.'));
      el.src = url;
    });

    const maxDim = Math.max(img.naturalWidth || 1, img.naturalHeight || 1);
    const scale = maxDim > 2100 ? 2100 / maxDim : 1;
    const width = Math.max(1, Math.floor((img.naturalWidth || 1200) * scale));
    const height = Math.max(1, Math.floor((img.naturalHeight || 1600) * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Canvas 2D context is unavailable for image OCR.');
    }
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);

    const dataUrl = canvas.toDataURL('image/jpeg', 0.9);
    const base64 = dataUrl.split(',')[1] || '';
    return [
      {
        pageNumber: 1,
        dataUrl,
        base64,
        mimeType: 'image/jpeg',
      },
    ];
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function runTesseractOcrOnImages(
  pages: RenderedPageImage[],
  onProgress?: (pageIdx: number, totalPages: number, pagePct: number) => void
): Promise<string> {
  if (pages.length === 0) return '';
  const { createWorker } = await import('tesseract.js');
  let activePage = 0;

  const worker = await createWorker('eng', 1, {
    logger: (m) => {
      if (m.status === 'recognizing text' && typeof m.progress === 'number') {
        onProgress?.(activePage, pages.length, Math.round(m.progress * 100));
      }
    },
  });

  try {
    const pageTexts: string[] = [];
    for (let i = 0; i < pages.length; i++) {
      activePage = i + 1;
      onProgress?.(activePage, pages.length, 0);
      const { data } = await worker.recognize(pages[i].dataUrl);
      const recognized = (data?.text || '').trim();
      if (recognized) {
        pageTexts.push(`--- PAGE ${pages[i].pageNumber} ---\n${recognized}`);
      }
      onProgress?.(activePage, pages.length, 100);
    }
    return pageTexts.join('\n\n');
  } finally {
    await worker.terminate();
  }
}

interface ServerAiExtractedPayload {
  invoiceNumber?: string | null;
  invoiceDate?: string | null;
  dueDate?: string | null;
  supplierName?: string | null;
  supplierAddress?: string | null;
  supplierGstin?: string | null;
  supplierPan?: string | null;
  buyerName?: string | null;
  buyerAddress?: string | null;
  buyerGstin?: string | null;
  buyerPan?: string | null;
  placeOfSupply?: string | null;
  hsnSacCode?: string | null;
  taxableAmount?: number | null;
  cgstAmount?: number | null;
  sgstAmount?: number | null;
  igstAmount?: number | null;
  cessAmount?: number | null;
  totalAmount?: number | null;
  amountInWords?: string | null;
  reverseCharge?: 'Yes' | 'No' | null;
  lineItems?: Array<{
    description?: string;
    hsnSacCode?: string | null;
    quantity?: number;
    unit?: string | null;
    unitPrice?: number | null;
    taxableValue?: number;
    cgstAmount?: number;
    sgstAmount?: number;
    igstAmount?: number;
    cessAmount?: number | null;
    totalAmount?: number;
  }>;
  confidence?: Record<string, ConfidenceLevel>;
  uncertaintyNotes?: string[];
}

async function callServerInvoiceExtractor(params: {
  docType: DocumentKind;
  text: string;
  pageImages?: RenderedPageImage[];
}): Promise<ExtractedInvoiceDraft | null> {
  try {
    const response = await fetch('/api/documents/extract-invoice', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        docType: params.docType,
        text: params.text,
        pageImages: (params.pageImages || []).slice(0, 8).map((p) => ({
          mimeType: p.mimeType,
          data: p.base64,
        })),
      }),
    });

    if (!response.ok) {
      return null;
    }

    const json = (await response.json()) as { extracted?: ServerAiExtractedPayload };
    const ai = json.extracted;
    if (!ai || typeof ai !== 'object') return null;

    const supplierGstin = ai.supplierGstin?.trim().toUpperCase() || null;
    const buyerGstin = ai.buyerGstin?.trim().toUpperCase() || null;
    const supplierPan = ai.supplierPan?.trim().toUpperCase() || extractPanFromGstin(supplierGstin);
    const buyerPan = ai.buyerPan?.trim().toUpperCase() || extractPanFromGstin(buyerGstin);

    const lineItems: InvoiceLineItem[] = Array.isArray(ai.lineItems)
      ? ai.lineItems
          .filter((li) => li && (li.description || Number(li.totalAmount) > 0))
          .map((li) => ({
            id: generateSafeId('li'),
            description: String(li.description || 'Item').trim().slice(0, 180),
            hsnSacCode: li.hsnSacCode ? String(li.hsnSacCode).trim() : undefined,
            quantity: Number((Number(li.quantity) || 1).toFixed(3)),
            unit: li.unit ? String(li.unit).trim().toUpperCase() : undefined,
            unitPrice:
              li.unitPrice !== undefined && li.unitPrice !== null
                ? parseCurrencyNumber(li.unitPrice) ?? undefined
                : undefined,
            taxableValue: parseCurrencyNumber(li.taxableValue) ?? 0,
            cgstAmount: parseCurrencyNumber(li.cgstAmount) ?? 0,
            sgstAmount: parseCurrencyNumber(li.sgstAmount) ?? 0,
            igstAmount: parseCurrencyNumber(li.igstAmount) ?? 0,
            cessAmount:
              li.cessAmount !== undefined && li.cessAmount !== null && Number(li.cessAmount) > 0
                ? parseCurrencyNumber(li.cessAmount) ?? undefined
                : undefined,
            totalAmount: parseCurrencyNumber(li.totalAmount) ?? 0,
          }))
      : [];

    const supplierDetails =
      [ai.supplierName, ai.supplierAddress].filter(Boolean).join(', ').trim() || null;
    const buyerDetails =
      [ai.buyerName, ai.buyerAddress].filter(Boolean).join(', ').trim() || null;

    return {
      invoiceNumber: ai.invoiceNumber?.trim() || null,
      invoiceDate: normalizeParsedDate(ai.invoiceDate),
      dueDate: normalizeParsedDate(ai.dueDate),
      supplierName: ai.supplierName?.trim() || null,
      supplierDetails,
      supplierGstin,
      supplierPan,
      buyerName: ai.buyerName?.trim() || null,
      buyerDetails,
      buyerGstin,
      buyerPan,
      placeOfSupply: ai.placeOfSupply?.trim() || null,
      hsnSacCode:
        ai.hsnSacCode?.trim() || lineItems.find((li) => li.hsnSacCode)?.hsnSacCode || null,
      lineItems,
      taxableAmount: parseCurrencyNumber(ai.taxableAmount),
      cgstAmount: parseCurrencyNumber(ai.cgstAmount),
      sgstAmount: parseCurrencyNumber(ai.sgstAmount),
      igstAmount: parseCurrencyNumber(ai.igstAmount),
      cessAmount: parseCurrencyNumber(ai.cessAmount),
      totalAmount: parseCurrencyNumber(ai.totalAmount),
      amountInWords: ai.amountInWords?.trim() || null,
      reverseCharge:
        ai.reverseCharge === 'Yes' || ai.reverseCharge === 'No' ? ai.reverseCharge : null,
      extractionMethod:
        params.pageImages && params.pageImages.length > 0 ? 'ocr_vision_ai' : 'pdf_text',
      confidence: ai.confidence || {
        invoiceNumber: ai.invoiceNumber ? 'high' : 'missing',
        invoiceDate: ai.invoiceDate ? 'high' : 'missing',
        partyName: ai.supplierName ? 'high' : 'missing',
        totalAmount: ai.totalAmount !== null && ai.totalAmount !== undefined ? 'high' : 'missing',
      },
      uncertaintyNotes: Array.isArray(ai.uncertaintyNotes) ? ai.uncertaintyNotes : [],
      rawText: params.text || undefined,
    };
  } catch {
    return null;
  }
}

function mergeDraftsPreferringAi(
  aiDraft: ExtractedInvoiceDraft | null,
  localDraft: ExtractedInvoiceDraft,
  usedOcr: boolean
): ExtractedInvoiceDraft {
  if (!aiDraft) {
    return {
      ...localDraft,
      extractionMethod: usedOcr ? 'ocr_tesseract' : localDraft.extractionMethod ?? 'pdf_text',
    };
  }

  const supplierGstin = aiDraft.supplierGstin ?? localDraft.supplierGstin;
  const buyerGstin = aiDraft.buyerGstin ?? localDraft.buyerGstin;
  return {
    invoiceNumber: aiDraft.invoiceNumber ?? localDraft.invoiceNumber,
    invoiceDate: aiDraft.invoiceDate ?? localDraft.invoiceDate,
    dueDate: aiDraft.dueDate ?? localDraft.dueDate,
    supplierName: aiDraft.supplierName ?? localDraft.supplierName,
    supplierDetails: aiDraft.supplierDetails ?? localDraft.supplierDetails,
    supplierGstin,
    supplierPan:
      aiDraft.supplierPan ?? localDraft.supplierPan ?? extractPanFromGstin(supplierGstin),
    buyerName: aiDraft.buyerName ?? localDraft.buyerName,
    buyerDetails: aiDraft.buyerDetails ?? localDraft.buyerDetails,
    buyerGstin,
    buyerPan: aiDraft.buyerPan ?? localDraft.buyerPan ?? extractPanFromGstin(buyerGstin),
    placeOfSupply: aiDraft.placeOfSupply ?? localDraft.placeOfSupply,
    hsnSacCode: aiDraft.hsnSacCode ?? localDraft.hsnSacCode,
    lineItems: aiDraft.lineItems.length > 0 ? aiDraft.lineItems : localDraft.lineItems,
    taxableAmount: aiDraft.taxableAmount ?? localDraft.taxableAmount,
    cgstAmount: aiDraft.cgstAmount ?? localDraft.cgstAmount,
    sgstAmount: aiDraft.sgstAmount ?? localDraft.sgstAmount,
    igstAmount: aiDraft.igstAmount ?? localDraft.igstAmount,
    cessAmount: aiDraft.cessAmount ?? localDraft.cessAmount,
    totalAmount: aiDraft.totalAmount ?? localDraft.totalAmount,
    amountInWords: aiDraft.amountInWords ?? localDraft.amountInWords,
    reverseCharge: aiDraft.reverseCharge ?? localDraft.reverseCharge,
    extractionMethod: aiDraft.extractionMethod ?? (usedOcr ? 'ocr_vision_ai' : 'pdf_text'),
    confidence: {
      ...localDraft.confidence,
      ...aiDraft.confidence,
    },
    uncertaintyNotes: aiDraft.uncertaintyNotes,
    rawText: localDraft.rawText || aiDraft.rawText,
  };
}

export interface LocalDocumentExtractionResponse {
  docType: DocumentKind;
  extracted: ExtractedInvoiceDraft;
  validation: {
    arithmeticValid: boolean | null;
    expectedTotal: number | null;
    arithmeticDifference: number | null;
  };
  pageCount?: number;
  usedOcr?: boolean;
  recognizedText?: string;
}

export async function extractInvoiceLocally(params: {
  file: Blob;
  fileName: string;
  mimeType: string;
  docType: DocumentKind;
  onProgress?: (ev: ExtractionProgressEvent) => void;
}): Promise<LocalDocumentExtractionResponse> {
  const lower = params.fileName.toLowerCase();
  const isPdf = params.mimeType === 'application/pdf' || lower.endsWith('.pdf');
  const isImage =
    params.mimeType.startsWith('image/') ||
    lower.endsWith('.png') ||
    lower.endsWith('.jpg') ||
    lower.endsWith('.jpeg');

  if (isPdf) {
    params.onProgress?.({
      stage: 'reading_pages',
      isScannedOcr: false,
      detailMessage: 'Inspecting PDF text layer...',
      progressPct: 12,
    });

    const { pageCount, text } = await extractTextFromPdf(params.file);
    const hasEmbeddedText = hasMeaningfulPdfText(text);

    if (hasEmbeddedText) {
      params.onProgress?.({
        stage: 'extracting_info',
        isScannedOcr: false,
        detailMessage: 'Extracting invoice information from embedded PDF text...',
        progressPct: 55,
      });

      const localDraft = parseInvoiceTextToDraft(text);
      const aiDraft = await callServerInvoiceExtractor({
        docType: params.docType,
        text,
      });
      const draft = mergeDraftsPreferringAi(aiDraft, localDraft, false);

      params.onProgress?.({
        stage: 'validating_amounts',
        isScannedOcr: false,
        detailMessage: 'Validating GST breakdown, PAN/GSTIN & arithmetic totals...',
        progressPct: 88,
      });
      const validation = validateExtractedArithmetic(draft);

      params.onProgress?.({
        stage: 'filling_form',
        isScannedOcr: false,
        detailMessage: 'Filling invoice review form...',
        progressPct: 100,
      });

      return {
        docType: params.docType,
        extracted: draft,
        validation,
        pageCount,
        usedOcr: false,
        recognizedText: text,
      };
    }

    // Automatic Scanned PDF OCR Fallback
    const ocrBanner = 'Scanned document detected. Reading invoice using OCR...';
    params.onProgress?.({
      stage: 'reading_pages',
      isScannedOcr: true,
      bannerMessage: ocrBanner,
      detailMessage: `Rendering ${pageCount} PDF page${pageCount === 1 ? '' : 's'} at high resolution...`,
      progressPct: 22,
    });

    const rendered = await renderPdfPagesToImages(params.file, 8);

    params.onProgress?.({
      stage: 'recognising_text',
      isScannedOcr: true,
      bannerMessage: ocrBanner,
      detailMessage: `Recognising text across ${rendered.pages.length} page${rendered.pages.length === 1 ? '' : 's'} using OCR...`,
      progressPct: 42,
    });

    let ocrText = '';
    try {
      ocrText = await runTesseractOcrOnImages(rendered.pages, (pageIdx, total, pct) => {
        const overall = Math.min(72, Math.round(42 + ((pageIdx - 1 + pct / 100) / Math.max(1, total)) * 30));
        params.onProgress?.({
          stage: 'recognising_text',
          isScannedOcr: true,
          bannerMessage: ocrBanner,
          detailMessage: `Recognising text (page ${pageIdx} of ${total} • ${pct}%)...`,
          progressPct: overall,
        });
      });
    } catch {
      // If Tesseract OCR engine is unavailable, Vision AI below can still read rendered.pages directly
      ocrText = '';
    }

    params.onProgress?.({
      stage: 'extracting_info',
      isScannedOcr: true,
      bannerMessage: ocrBanner,
      detailMessage: 'Extracting invoice information from recognised pages...',
      progressPct: 78,
    });

    const localOcrDraft = parseInvoiceTextToDraft(ocrText);
    const aiVisionDraft = await callServerInvoiceExtractor({
      docType: params.docType,
      text: ocrText,
      pageImages: rendered.pages,
    });

    if (!ocrText.trim() && !aiVisionDraft) {
      throw new LocalDocumentError({
        code: 'local/ocr-failed',
        failureCategory: 'parse_error',
        retryable: true,
        message:
          'Scanned document OCR could not recognise text on these pages. Check network connectivity for OCR / Vision extraction or retry.',
      });
    }

    const draft = mergeDraftsPreferringAi(aiVisionDraft, localOcrDraft, true);
    if (aiVisionDraft && rendered.totalPages > 8) {
      draft.uncertaintyNotes = [
        ...draft.uncertaintyNotes,
        `Processed first 8 of ${rendered.totalPages} pages for OCR extraction.`,
      ];
    }

    params.onProgress?.({
      stage: 'validating_amounts',
      isScannedOcr: true,
      bannerMessage: ocrBanner,
      detailMessage: 'Validating extracted amounts, GSTINs & PANs...',
      progressPct: 92,
    });
    const validation = validateExtractedArithmetic(draft);

    params.onProgress?.({
      stage: 'filling_form',
      isScannedOcr: true,
      bannerMessage: ocrBanner,
      detailMessage: 'Filling invoice review form...',
      progressPct: 100,
    });

    return {
      docType: params.docType,
      extracted: draft,
      validation,
      pageCount: rendered.totalPages,
      usedOcr: true,
      recognizedText: ocrText,
    };
  }

  if (lower.endsWith('.csv') || lower.endsWith('.xls') || lower.endsWith('.xlsx')) {
    params.onProgress?.({
      stage: 'reading_pages',
      isScannedOcr: false,
      detailMessage: 'Reading spreadsheet workbook...',
      progressPct: 30,
    });
    const buf = await params.file.arrayBuffer();
    const workbook = XLSX.read(buf, { type: 'array' });
    const firstSheet = workbook.SheetNames[0];
    if (!firstSheet) {
      throw new LocalDocumentError({
        code: 'local/empty-spreadsheet',
        failureCategory: 'parse_error',
        retryable: false,
        message: `No worksheet found in "${params.fileName}".`,
      });
    }
    params.onProgress?.({
      stage: 'extracting_info',
      isScannedOcr: false,
      detailMessage: 'Mapping spreadsheet columns to invoice fields...',
      progressPct: 65,
    });
    const rawRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(workbook.Sheets[firstSheet], {
      defval: '',
    });
    const draft = parseSpreadsheetRowsToDraft(rawRows);
    params.onProgress?.({
      stage: 'validating_amounts',
      isScannedOcr: false,
      detailMessage: 'Validating row totals & GST values...',
      progressPct: 90,
    });
    const validation = validateExtractedArithmetic(draft);
    params.onProgress?.({
      stage: 'filling_form',
      isScannedOcr: false,
      detailMessage: 'Filling invoice review form...',
      progressPct: 100,
    });
    return {
      docType: params.docType,
      extracted: draft,
      validation,
      usedOcr: false,
    };
  }

  if (isImage) {
    const ocrBanner = 'Scanned document detected. Reading invoice using OCR...';
    params.onProgress?.({
      stage: 'reading_pages',
      isScannedOcr: true,
      bannerMessage: ocrBanner,
      detailMessage: 'Preparing image for OCR text recognition...',
      progressPct: 20,
    });
    const renderedPages = await prepareImageBlobForOcr(params.file);

    params.onProgress?.({
      stage: 'recognising_text',
      isScannedOcr: true,
      bannerMessage: ocrBanner,
      detailMessage: 'Recognising text from invoice image...',
      progressPct: 45,
    });
    let ocrText = '';
    try {
      ocrText = await runTesseractOcrOnImages(renderedPages, (_p, _t, pct) => {
        params.onProgress?.({
          stage: 'recognising_text',
          isScannedOcr: true,
          bannerMessage: ocrBanner,
          detailMessage: `Recognising text (${pct}%)...`,
          progressPct: Math.min(72, Math.round(45 + pct * 0.27)),
        });
      });
    } catch {
      ocrText = '';
    }

    params.onProgress?.({
      stage: 'extracting_info',
      isScannedOcr: true,
      bannerMessage: ocrBanner,
      detailMessage: 'Extracting invoice information from recognised text...',
      progressPct: 80,
    });
    const localOcrDraft = parseInvoiceTextToDraft(ocrText);
    const aiVisionDraft = await callServerInvoiceExtractor({
      docType: params.docType,
      text: ocrText,
      pageImages: renderedPages,
    });

    if (!ocrText.trim() && !aiVisionDraft) {
      throw new LocalDocumentError({
        code: 'local/ocr-failed',
        failureCategory: 'parse_error',
        retryable: true,
        message: 'Could not extract text from this image. Please ensure the invoice text is legible and retry.',
      });
    }

    const draft = mergeDraftsPreferringAi(aiVisionDraft, localOcrDraft, true);

    params.onProgress?.({
      stage: 'validating_amounts',
      isScannedOcr: true,
      bannerMessage: ocrBanner,
      detailMessage: 'Validating extracted amounts, GSTINs & PANs...',
      progressPct: 92,
    });
    const validation = validateExtractedArithmetic(draft);

    params.onProgress?.({
      stage: 'filling_form',
      isScannedOcr: true,
      bannerMessage: ocrBanner,
      detailMessage: 'Filling invoice review form...',
      progressPct: 100,
    });

    return {
      docType: params.docType,
      extracted: draft,
      validation,
      pageCount: 1,
      usedOcr: true,
      recognizedText: ocrText,
    };
  }

  throw new LocalDocumentError({
    code: 'local/unsupported-format',
    failureCategory: 'file_validation',
    retryable: false,
    message: `Unsupported file format for "${params.fileName}".`,
  });
}

export async function parseSpreadsheetPreview(
  blob: Blob,
  maxRows = 100,
  preferredSheet?: string
): Promise<SpreadsheetPreviewData> {
  const buf = await blob.arrayBuffer();
  const workbook = XLSX.read(buf, { type: 'array' });
  const sheetNames = workbook.SheetNames;
  if (sheetNames.length === 0) {
    return { sheetNames: [], activeSheet: '', headers: [], rows: [], totalRows: 0 };
  }
  const activeSheet =
    preferredSheet && sheetNames.includes(preferredSheet) ? preferredSheet : sheetNames[0];
  const sheet = workbook.Sheets[activeSheet];
  const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: '' });
  if (matrix.length === 0) {
    return { sheetNames, activeSheet, headers: [], rows: [], totalRows: 0 };
  }

  const headers = (matrix[0] || []).map((cell, i) =>
    String(cell ?? '').trim() || `Column ${i + 1}`
  );
  const body = matrix.slice(1, 1 + maxRows).map((r) =>
    headers.map((_, colIdx) => String(r[colIdx] ?? ''))
  );
  return {
    sheetNames,
    activeSheet,
    headers,
    rows: body,
    totalRows: Math.max(0, matrix.length - 1),
  };
}

export async function sendAssistantChat(params: {
  message: string;
  history: Pick<ChatMessage, 'role' | 'content'>[];
  financialContext: Record<string, unknown>;
  aiConsentConfirmed: boolean;
}): Promise<string> {
  if (!params.aiConsentConfirmed) {
    throw new Error('Please enable workspace analysis consent before sending queries.');
  }

  const response = await fetch('/api/assistant/chat', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      message: params.message,
      history: params.history,
      financialContext: params.financialContext,
      aiConsentConfirmed: true,
    }),
  });

  const data = (await response.json()) as { reply?: string; error?: string };
  if (!response.ok) {
    throw new Error(data.error || `Assistant request failed (HTTP ${response.status}).`);
  }
  return data.reply ?? '';
}
