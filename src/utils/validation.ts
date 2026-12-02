export const VALID_ID_REGEX = /^[a-zA-Z0-9_-]+$/;
export const GSTIN_REGEX = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/;
export const PAN_REGEX = /^[A-Z]{5}[0-9]{4}[A-Z]{1}$/;

export const FIELD_LIMITS = {
  idMax: 128,
  orgNameMax: 160,
  gstinMax: 15,
  panMax: 10,
  amountInWordsMax: 300,
  addressMax: 300,
  stateCodeMax: 2,
  financialYearMax: 32,
  companyNameMax: 160,
  contactNameMax: 120,
  emailMax: 160,
  phoneMax: 32,
  notesMax: 500,
  invoiceNotesMax: 1000,
  invoiceNumberMax: 80,
  placeOfSupplyMax: 80,
  hsnMax: 24,
  vendorMax: 160,
  categoryMax: 80,
  descriptionMax: 400,
  productNameMax: 160,
  productCodeMax: 64,
  unitMax: 32,
  referenceMax: 120,
  fileNameMax: 240,
  storageKeyMax: 400,
  detailMax: 500,
  explanationMax: 600,
} as const;

export const MAX_UPLOAD_BYTES = 25 * 1024 * 1024; // 25 MB per local IndexedDB file

export const ALLOWED_UPLOAD_EXTENSIONS = [
  '.pdf',
  '.png',
  '.jpg',
  '.jpeg',
  '.csv',
  '.xls',
  '.xlsx',
];

export const ALLOWED_UPLOAD_MIMES = new Set([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/jpg',
  'text/csv',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
]);

export function generateSafeId(prefix: string): string {
  const cleanPrefix = prefix.replace(/[^a-zA-Z0-9_-]/g, '');
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 12)
      : Math.random().toString(36).slice(2, 14);
  return `${cleanPrefix}-${Date.now()}-${rand}`.slice(0, FIELD_LIMITS.idMax);
}

export function clampStr(value: string | undefined | null, maxLen: number): string {
  if (!value) return '';
  return value.trim().slice(0, maxLen);
}

export function sanitizeStorageFileName(fileName: string): string {
  const base = fileName.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/^\.+/, '');
  return base.slice(0, 140) || `document_${Date.now()}`;
}

export function validateUploadFile(file: File): { valid: boolean; error?: string; normalizedMime: string } {
  const lowerName = file.name.toLowerCase();
  const hasAllowedExt = ALLOWED_UPLOAD_EXTENSIONS.some((ext) => lowerName.endsWith(ext));
  if (!hasAllowedExt) {
    return {
      valid: false,
      normalizedMime: file.type,
      error: 'Unsupported file format. Supported formats: PDF, XLS, XLSX, CSV, JPG, JPEG, and PNG.',
    };
  }

  const rawMime = (file.type || '').toLowerCase().trim();
  let normalizedMime = rawMime;

  if (lowerName.endsWith('.csv')) {
    if (
      !rawMime ||
      rawMime === 'application/octet-stream' ||
      rawMime === 'application/csv' ||
      rawMime === 'application/x-csv' ||
      rawMime === 'text/x-csv' ||
      rawMime === 'text/comma-separated-values' ||
      rawMime === 'text/plain' ||
      rawMime === 'application/vnd.ms-excel'
    ) {
      normalizedMime = 'text/csv';
    }
  } else if (lowerName.endsWith('.xlsx')) {
    if (
      !rawMime ||
      rawMime === 'application/octet-stream' ||
      rawMime === 'application/vnd.ms-excel' ||
      rawMime === 'application/zip' ||
      rawMime === 'application/x-zip-compressed'
    ) {
      normalizedMime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    }
  } else if (lowerName.endsWith('.xls')) {
    if (
      !rawMime ||
      rawMime === 'application/octet-stream' ||
      rawMime === 'application/excel' ||
      rawMime === 'application/x-excel' ||
      rawMime === 'application/x-msexcel'
    ) {
      normalizedMime = 'application/vnd.ms-excel';
    }
  } else if (lowerName.endsWith('.pdf')) {
    if (!rawMime || rawMime === 'application/octet-stream' || rawMime === 'application/x-pdf') {
      normalizedMime = 'application/pdf';
    }
  } else if (lowerName.endsWith('.png')) {
    if (!rawMime || rawMime === 'application/octet-stream' || rawMime === 'image/x-png') {
      normalizedMime = 'image/png';
    }
  } else if (lowerName.endsWith('.jpg') || lowerName.endsWith('.jpeg')) {
    if (
      !rawMime ||
      rawMime === 'application/octet-stream' ||
      rawMime === 'image/jpg' ||
      rawMime === 'image/pjpeg'
    ) {
      normalizedMime = 'image/jpeg';
    }
  }

  if (!ALLOWED_UPLOAD_MIMES.has(normalizedMime)) {
    return {
      valid: false,
      normalizedMime,
      error: `Unsupported MIME type (${file.type || 'unknown'}). Allowed: PDF, XLS, XLSX, CSV, JPG, JPEG, PNG.`,
    };
  }

  if (file.size <= 0 || file.size > MAX_UPLOAD_BYTES) {
    return {
      valid: false,
      normalizedMime,
      error: 'File size must be between 1 byte and 25 MB.',
    };
  }

  return { valid: true, normalizedMime };
}

export function isValidGstinFormat(gstin: string): boolean {
  if (!gstin.trim()) return true;
  return GSTIN_REGEX.test(gstin.trim().toUpperCase());
}

export function isValidPanFormat(pan: string): boolean {
  if (!pan.trim()) return true;
  return PAN_REGEX.test(pan.trim().toUpperCase());
}

export function extractPanFromGstin(gstin: string | null | undefined): string | null {
  if (!gstin) return null;
  const clean = gstin.trim().toUpperCase();
  if (!GSTIN_REGEX.test(clean)) return null;
  const candidate = clean.slice(2, 12);
  return PAN_REGEX.test(candidate) ? candidate : null;
}

export function stripEmptyOptionals<T extends Record<string, unknown>>(obj: T): T {
  const out: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(obj)) {
    if (val === undefined || val === null) continue;
    if (typeof val === 'string' && val === '') continue;
    out[key] = val;
  }
  return out as T;
}

export async function computeBufferSha256(buffer: ArrayBuffer): Promise<string> {
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const hashBuffer = await crypto.subtle.digest('SHA-256', buffer);
    const hashArray = Array.from(new Uint8Array(hashBuffer));
    return hashArray.map((b) => b.toString(16).padStart(2, '0')).join('');
  }
  // Fallback deterministic hash if SubtleCrypto is unavailable in non-secure context
  const bytes = new Uint8Array(buffer);
  let h1 = 0x811c9dc5;
  let h2 = 0xdeadbeef;
  for (let i = 0; i < bytes.length; i++) {
    h1 ^= bytes[i];
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= bytes[i] + i;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}-${bytes.length}`;
}
