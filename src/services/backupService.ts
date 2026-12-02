import JSZip from 'jszip';
import {
  localDb,
  StoredDocumentRow,
  StoredSettingRow,
  StoredTransactionRow,
} from '../lib/db';
import {
  DocumentRecord,
  InvoiceRecord,
  PartyRecord,
  WorkspaceProfile,
} from '../types/finance';
import { sanitizeStorageFileName } from '../utils/validation';

export interface BackupManifest {
  app: 'LEDGERIQ';
  schemaVersion: number;
  exportedAt: string;
  counts: {
    documents: number;
    invoices: number;
    customers: number;
    suppliers: number;
    transactions: number;
    settings: number;
  };
  documentEntries: Array<{
    id: string;
    fileName: string;
    mimeType: string;
    fileSize: number;
    zipPath: string;
  }>;
}

export interface InspectedBackupResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
  manifest: BackupManifest | null;
  documentsCount: number;
  invoicesCount: number;
  customersCount: number;
  suppliersCount: number;
  transactionsCount: number;
  organisationsCount: number;
}

interface ParsedBackupPayload {
  manifest: BackupManifest;
  documents: StoredDocumentRow[];
  invoices: InvoiceRecord[];
  customers: PartyRecord[];
  suppliers: PartyRecord[];
  transactions: StoredTransactionRow[];
  settings: StoredSettingRow[];
}

function getBackupZipPath(doc: DocumentRecord): string {
  return `files/${doc.id}/${sanitizeStorageFileName(doc.fileName)}`;
}

export async function buildWorkspaceBackupZipBlob(): Promise<{
  blob: Blob;
  fileName: string;
  manifest: BackupManifest;
}> {
  const [docs, invoices, customers, suppliers, transactions, settings] = await Promise.all([
    localDb.documents.toArray(),
    localDb.invoices.toArray(),
    localDb.customers.toArray(),
    localDb.suppliers.toArray(),
    localDb.transactions.toArray(),
    localDb.settings.toArray(),
  ]);

  const zip = new JSZip();
  const docMetadata: DocumentRecord[] = [];
  const documentEntries: BackupManifest['documentEntries'] = [];

  for (const row of docs) {
    const { blob, ...meta } = row;
    docMetadata.push(meta);
    const zipPath = getBackupZipPath(meta);
    if (blob) {
      const buf = await blob.arrayBuffer();
      zip.file(zipPath, buf, { binary: true });
    }
    documentEntries.push({
      id: meta.id,
      fileName: meta.fileName,
      mimeType: meta.mimeType,
      fileSize: meta.fileSize,
      zipPath,
    });
  }

  const now = new Date().toISOString();
  const manifest: BackupManifest = {
    app: 'LEDGERIQ',
    schemaVersion: 1,
    exportedAt: now,
    counts: {
      documents: docMetadata.length,
      invoices: invoices.length,
      customers: customers.length,
      suppliers: suppliers.length,
      transactions: transactions.length,
      settings: settings.length,
    },
    documentEntries,
  };

  zip.file('manifest.json', JSON.stringify(manifest, null, 2));
  zip.file('data/documents.json', JSON.stringify(docMetadata, null, 2));
  zip.file('data/invoices.json', JSON.stringify(invoices, null, 2));
  zip.file('data/customers.json', JSON.stringify(customers, null, 2));
  zip.file('data/suppliers.json', JSON.stringify(suppliers, null, 2));
  zip.file('data/transactions.json', JSON.stringify(transactions, null, 2));
  zip.file('data/settings.json', JSON.stringify(settings, null, 2));

  const blob = await zip.generateAsync({
    type: 'blob',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });

  if (!blob || blob.size === 0) {
    throw new Error('Generated backup archive was empty.');
  }

  // Record lastBackupAt in settings
  const profileRow = await localDb.settings.get('workspace_profile');
  if (profileRow && profileRow.settingKind === 'workspace_profile') {
    const profile = profileRow.data as WorkspaceProfile;
    await localDb.settings.put({
      ...profileRow,
      updatedAt: now,
      data: {
        ...profile,
        lastBackupAt: now,
        updatedAt: now,
      },
    });
  }

  const dateTag = now.slice(0, 10);
  return {
    blob,
    fileName: `ledgeriq-backup-${dateTag}.zip`,
    manifest,
  };
}

export async function exportWorkspaceBackupZip(): Promise<BackupManifest> {
  const { blob, fileName, manifest } = await buildWorkspaceBackupZipBlob();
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
  return manifest;
}

async function parseAndValidateBackupZip(
  source: File | Blob | ArrayBuffer | Uint8Array
): Promise<{
  inspection: InspectedBackupResult;
  payload: ParsedBackupPayload | null;
}> {
  const errors: string[] = [];
  const warnings: string[] = [];

  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(source);
  } catch {
    return {
      inspection: {
        valid: false,
        errors: ['Selected file is not a valid ZIP archive.'],
        warnings: [],
        manifest: null,
        documentsCount: 0,
        invoicesCount: 0,
        customersCount: 0,
        suppliersCount: 0,
        transactionsCount: 0,
        organisationsCount: 0,
      },
      payload: null,
    };
  }

  const manifestFile = zip.file('manifest.json');
  if (!manifestFile) {
    errors.push('Missing manifest.json inside backup ZIP.');
    return {
      inspection: {
        valid: false,
        errors,
        warnings,
        manifest: null,
        documentsCount: 0,
        invoicesCount: 0,
        customersCount: 0,
        suppliersCount: 0,
        transactionsCount: 0,
        organisationsCount: 0,
      },
      payload: null,
    };
  }

  let manifest: BackupManifest;
  try {
    manifest = JSON.parse(await manifestFile.async('string')) as BackupManifest;
    if (manifest.app !== 'LEDGERIQ' || typeof manifest.schemaVersion !== 'number') {
      errors.push('Backup manifest is not a recognized LEDGERIQ archive.');
    }
  } catch {
    errors.push('manifest.json could not be parsed as valid JSON.');
    return {
      inspection: {
        valid: false,
        errors,
        warnings,
        manifest: null,
        documentsCount: 0,
        invoicesCount: 0,
        customersCount: 0,
        suppliersCount: 0,
        transactionsCount: 0,
        organisationsCount: 0,
      },
      payload: null,
    };
  }

  async function readJsonArray<T>(path: string): Promise<T[]> {
    const f = zip.file(path);
    if (!f) {
      errors.push(`Missing required data file: ${path}`);
      return [];
    }
    try {
      const parsed = JSON.parse(await f.async('string'));
      if (!Array.isArray(parsed)) {
        errors.push(`${path} must contain a JSON array.`);
        return [];
      }
      return parsed as T[];
    } catch {
      errors.push(`Corrupted JSON in ${path}.`);
      return [];
    }
  }

  const [docMetas, invoices, customers, suppliers, transactions, settings] = await Promise.all([
    readJsonArray<DocumentRecord>('data/documents.json'),
    readJsonArray<InvoiceRecord>('data/invoices.json'),
    readJsonArray<PartyRecord>('data/customers.json'),
    readJsonArray<PartyRecord>('data/suppliers.json'),
    readJsonArray<StoredTransactionRow>('data/transactions.json'),
    readJsonArray<StoredSettingRow>('data/settings.json'),
  ]);

  const restoredDocs: StoredDocumentRow[] = [];
  for (const meta of docMetas) {
    const entryMeta = manifest.documentEntries?.find((e) => e.id === meta.id);
    const expectedPath = entryMeta?.zipPath || getBackupZipPath(meta);
    const fileEntry = zip.file(expectedPath);
    if (!fileEntry) {
      warnings.push(`Document binary missing from archive: "${meta.fileName}".`);
      continue;
    }
    const bytes = await fileEntry.async('uint8array');
    const blob = new Blob([bytes.buffer as ArrayBuffer], {
      type: meta.mimeType || 'application/octet-stream',
    });
    restoredDocs.push({
      ...meta,
      blob,
    });
  }

  const organisationsCount = settings.filter((s) => s.settingKind === 'organisation').length;
  const valid = errors.length === 0;

  return {
    inspection: {
      valid,
      errors,
      warnings,
      manifest,
      documentsCount: restoredDocs.length,
      invoicesCount: invoices.length,
      customersCount: customers.length,
      suppliersCount: suppliers.length,
      transactionsCount: transactions.length,
      organisationsCount,
    },
    payload: valid
      ? {
          manifest,
          documents: restoredDocs,
          invoices,
          customers,
          suppliers,
          transactions,
          settings,
        }
      : null,
  };
}

export async function inspectBackupZip(
  source: File | Blob | ArrayBuffer | Uint8Array
): Promise<InspectedBackupResult> {
  const { inspection } = await parseAndValidateBackupZip(source);
  return inspection;
}

export async function restoreWorkspaceBackupZip(
  source: File | Blob | ArrayBuffer | Uint8Array,
  mode: 'replace' | 'merge' = 'replace'
): Promise<InspectedBackupResult> {
  const { inspection, payload } = await parseAndValidateBackupZip(source);
  if (!inspection.valid || !payload) {
    throw new Error(inspection.errors.join(' ') || 'Invalid LEDGERIQ backup ZIP archive.');
  }

  await localDb.transaction(
    'rw',
    [
      localDb.documents,
      localDb.invoices,
      localDb.customers,
      localDb.suppliers,
      localDb.transactions,
      localDb.settings,
    ],
    async () => {
      if (mode === 'replace') {
        await Promise.all([
          localDb.documents.clear(),
          localDb.invoices.clear(),
          localDb.customers.clear(),
          localDb.suppliers.clear(),
          localDb.transactions.clear(),
          localDb.settings.clear(),
        ]);
      }

      if (payload.documents.length > 0) await localDb.documents.bulkPut(payload.documents);
      if (payload.invoices.length > 0) await localDb.invoices.bulkPut(payload.invoices);
      if (payload.customers.length > 0) await localDb.customers.bulkPut(payload.customers);
      if (payload.suppliers.length > 0) await localDb.suppliers.bulkPut(payload.suppliers);
      if (payload.transactions.length > 0) await localDb.transactions.bulkPut(payload.transactions);
      if (payload.settings.length > 0) await localDb.settings.bulkPut(payload.settings);
    }
  );

  return inspection;
}
