import Dexie, { Table } from 'dexie';
import {
  ActivityLogRecord,
  BankTransactionRecord,
  DocumentRecord,
  ExpenseRecord,
  InvoiceRecord,
  Organisation,
  PartyRecord,
  PaymentRecord,
  ProductRecord,
  ReconciliationRunSummary,
  StockMovementRecord,
  WorkspaceProfile,
} from '../types/finance';

export interface StoredDocumentRow extends DocumentRecord {
  blob: Blob;
}

export type TransactionRecordKind =
  | 'payment'
  | 'expense'
  | 'bank_transaction'
  | 'product'
  | 'stock_movement'
  | 'reconciliation'
  | 'activity_log';

export interface StoredTransactionRow {
  id: string;
  orgId: string;
  recordKind: TransactionRecordKind;
  date: string;
  createdAt: string;
  updatedAt?: string;
  payload:
    | PaymentRecord
    | ExpenseRecord
    | BankTransactionRecord
    | ProductRecord
    | StockMovementRecord
    | ReconciliationRunSummary
    | ActivityLogRecord;
}

export interface StoredSettingRow {
  id: string; // e.g. 'workspace_profile' or `org:${orgId}`
  settingKind: 'workspace_profile' | 'organisation';
  orgId?: string;
  updatedAt: string;
  data: WorkspaceProfile | Organisation;
}

export class LedgeriqDatabase extends Dexie {
  documents!: Table<StoredDocumentRow, string>;
  invoices!: Table<InvoiceRecord, string>;
  customers!: Table<PartyRecord, string>;
  suppliers!: Table<PartyRecord, string>;
  transactions!: Table<StoredTransactionRow, string>;
  settings!: Table<StoredSettingRow, string>;

  constructor() {
    super('LedgerIQ_IndexedDB');
    this.version(1).stores({
      documents: 'id, orgId, docType, extractionStatus, checksumSha256, fileName, createdAt',
      invoices: 'id, orgId, docKind, invoiceNumber, invoiceDate, partyId, paymentStatus, createdAt',
      customers: 'id, orgId, companyName, gstin, status',
      suppliers: 'id, orgId, companyName, gstin, status',
      transactions: 'id, orgId, recordKind, [orgId+recordKind], date, createdAt',
      settings: 'id, settingKind, orgId, updatedAt',
    });
  }
}

export const localDb = new LedgeriqDatabase();
