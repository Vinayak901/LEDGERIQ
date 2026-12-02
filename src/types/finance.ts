export type ModuleId =
  | 'dashboard'
  | 'parties'
  | 'sales'
  | 'purchases'
  | 'gst'
  | 'expenses'
  | 'reconciliation'
  | 'inventory'
  | 'documents'
  | 'reports'
  | 'assistant'
  | 'settings';

export type OrgRole = 'admin' | 'accountant' | 'viewer';

export interface WorkspaceProfile {
  id: string;
  displayName: string;
  activeOrgId?: string;
  aiConsentAccepted: boolean;
  lastBackupAt?: string;
  backupReminderDismissedAt?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface Organisation {
  id: string;
  name: string;
  gstin?: string;
  address?: string;
  stateCode?: string;
  financialYear: string;
  currency: 'INR';
  arithmeticTolerance: number;
  dateWindowDays: number;
  createdAt?: string;
  updatedAt?: string;
}

export type PartyType = 'customer' | 'vendor' | 'both';

export interface PartyRecord {
  id: string;
  orgId: string;
  partyType: PartyType;
  companyName: string;
  gstin?: string;
  address?: string;
  stateName?: string;
  stateCode?: string;
  contactName?: string;
  email?: string;
  phone?: string;
  notes?: string;
  status: 'active' | 'archived';
  createdAt?: string;
  updatedAt?: string;
}

export type InvoiceDocKind =
  | 'sales_invoice'
  | 'credit_note'
  | 'purchase_bill'
  | 'purchase_order'
  | 'debit_note';

export type PaymentStatus = 'unpaid' | 'partially_paid' | 'paid' | 'overdue';

export interface InvoiceLineItem {
  id: string;
  description: string;
  hsnSacCode?: string;
  quantity: number;
  unit?: string;
  unitPrice?: number;
  taxableValue: number;
  cgstAmount: number;
  sgstAmount: number;
  igstAmount: number;
  cessAmount?: number;
  totalAmount: number;
}

export interface InvoiceRecord {
  id: string;
  orgId: string;
  docKind: InvoiceDocKind;
  invoiceNumber: string;
  invoiceDate: string; // YYYY-MM-DD
  dueDate?: string; // YYYY-MM-DD
  partyId?: string;
  partyName: string;
  supplierDetails?: string;
  supplierGstin?: string;
  supplierPan?: string;
  buyerName?: string;
  buyerDetails?: string;
  buyerGstin?: string;
  buyerPan?: string;
  placeOfSupply?: string;
  hsnSacCode?: string;
  lineItems?: InvoiceLineItem[];
  taxableAmount: number;
  gstRate?: number;
  cgstAmount: number;
  sgstAmount: number;
  igstAmount: number;
  cessAmount?: number;
  totalAmount: number;
  amountInWords?: string;
  reverseCharge?: 'Yes' | 'No';
  amountPaid: number;
  paymentStatus: PaymentStatus;
  reconciled: boolean;
  source: 'manual' | 'local_extracted' | 'csv_import';
  documentId?: string;
  storageKey?: string;
  notes?: string;
  status: 'draft' | 'posted' | 'cancelled';
  createdAt?: string;
  updatedAt?: string;
}

export interface PaymentRecord {
  id: string;
  orgId: string;
  direction: 'received' | 'paid';
  invoiceId?: string;
  invoiceNumber?: string;
  partyId?: string;
  partyName: string;
  paymentDate: string;
  amount: number;
  method: 'Bank Transfer' | 'UPI' | 'Card' | 'Cheque' | 'Cash';
  referenceNumber?: string;
  notes?: string;
  createdAt?: string;
  updatedAt?: string;
}

export type ExpenseCategory =
  | 'Cloud & Infrastructure'
  | 'Software & SaaS'
  | 'Professional Services'
  | 'Travel & Logistics'
  | 'Office & Operations'
  | 'Marketing & Events'
  | 'Utilities & Telecom'
  | 'Salaries & Contractors'
  | 'Other';

export interface ExpenseRecord {
  id: string;
  orgId: string;
  date: string; // YYYY-MM-DD
  vendor: string;
  partyId?: string;
  category: string;
  description?: string;
  amount: number;
  gstIncluded: number;
  paymentMethod: 'Corporate Card' | 'NEFT / RTGS' | 'UPI Business' | 'Auto-Debit' | 'Cash';
  isRecurring: boolean;
  recurringFrequency: 'none' | 'monthly' | 'quarterly' | 'annual';
  documentId?: string;
  storageKey?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface ProductRecord {
  id: string;
  orgId: string;
  name: string;
  code: string;
  hsn?: string;
  unit: string;
  purchasePrice: number;
  sellingPrice: number;
  stockQuantity: number;
  reorderLevel: number;
  createdAt?: string;
  updatedAt?: string;
}

export interface StockMovementRecord {
  id: string;
  orgId: string;
  productId: string;
  productName: string;
  movementType: 'in' | 'out' | 'adjustment';
  quantity: number;
  unitCost?: number;
  reference?: string;
  date: string;
  notes?: string;
  createdAt?: string;
}

export interface BankTransactionRecord {
  id: string;
  orgId: string;
  date: string;
  description: string;
  reference?: string;
  debit: number;
  credit: number;
  balance?: number;
  sourceFileName?: string;
  documentId?: string;
  matchedRecordId?: string;
  matchStatus: 'unmatched' | 'matched' | 'duplicate';
  createdAt?: string;
  updatedAt?: string;
}

export type DocumentKind =
  | 'invoice'
  | 'gst_invoice'
  | 'bank_statement'
  | 'purchase_register'
  | 'expense_receipt'
  | 'vendor_details'
  | 'other';

export type ExtractionStatus =
  | 'uploaded'
  | 'processing'
  | 'extracted'
  | 'reviewed'
  | 'linked'
  | 'failed';

export interface DocumentRecord {
  id: string;
  orgId: string;
  fileName: string;
  mimeType: string;
  fileSize: number;
  checksumSha256: string;
  storageKey: string;
  docType: DocumentKind;
  extractionStatus: ExtractionStatus;
  extractedTextSnippet?: string;
  linkedRecordType?: string;
  linkedRecordId?: string;
  errorMessage?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface ActivityLogRecord {
  id: string;
  orgId: string;
  action: string;
  entityType: string;
  entityId?: string;
  detail: string;
  createdAt?: string;
}

export type ConfidenceLevel = 'high' | 'medium' | 'low' | 'missing';

export interface ExtractedInvoiceDraft {
  invoiceNumber: string | null;
  invoiceDate: string | null;
  dueDate: string | null;
  supplierName: string | null;
  supplierDetails: string | null;
  supplierGstin: string | null;
  supplierPan: string | null;
  buyerName: string | null;
  buyerDetails: string | null;
  buyerGstin: string | null;
  buyerPan: string | null;
  placeOfSupply: string | null;
  hsnSacCode: string | null;
  lineItems: InvoiceLineItem[];
  taxableAmount: number | null;
  cgstAmount: number | null;
  sgstAmount: number | null;
  igstAmount: number | null;
  cessAmount: number | null;
  totalAmount: number | null;
  amountInWords: string | null;
  reverseCharge: 'Yes' | 'No' | null;
  extractionMethod?: 'pdf_text' | 'ocr_tesseract' | 'ocr_vision_ai' | 'spreadsheet';
  confidence: Record<string, ConfidenceLevel>;
  uncertaintyNotes: string[];
  rawText?: string;
}

export interface RegisterRow {
  rowIndex: number;
  invoiceNumber: string;
  supplierName: string;
  supplierGstin: string;
  invoiceDate: string;
  taxableAmount: number;
  gstAmount: number;
  totalAmount: number;
}

export type ReconciliationCategory =
  | 'matched'
  | 'missing_in_reference'
  | 'missing_in_internal'
  | 'duplicate'
  | 'amount_mismatch'
  | 'gst_mismatch'
  | 'date_mismatch';

export interface ReconciliationItem {
  id: string;
  invoiceNumber: string;
  supplierName: string;
  supplierGstin: string;
  category: ReconciliationCategory;
  internalRow?: RegisterRow;
  referenceRow?: RegisterRow;
  amountVariance: number;
  gstVariance: number;
  dateDiffDays: number | null;
  explanation: string;
}

export interface ReconciliationRunSummary {
  id: string;
  orgId: string;
  mode: 'registers' | 'bank_vs_ledger';
  fileAName: string;
  fileBName: string;
  totalInternalRows: number;
  totalReferenceRows: number;
  matchedCount: number;
  missingCount: number;
  duplicateCount: number;
  amountMismatchCount: number;
  gstMismatchCount: number;
  dateMismatchCount: number;
  createdAt?: string;
  items: ReconciliationItem[];
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: string;
  error?: boolean;
}
