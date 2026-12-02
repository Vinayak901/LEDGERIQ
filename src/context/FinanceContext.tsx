import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { localDb, StoredSettingRow, StoredTransactionRow } from '../lib/db';
import {
  BackupManifest,
  exportWorkspaceBackupZip,
  InspectedBackupResult,
  restoreWorkspaceBackupZip,
} from '../services/backupService';
import {
  deleteLocalDocument,
  findDuplicateLocalDocument,
} from '../services/documentService';
import {
  ActivityLogRecord,
  BankTransactionRecord,
  DocumentKind,
  DocumentRecord,
  ExpenseRecord,
  ExtractionStatus,
  InvoiceRecord,
  ModuleId,
  OrgRole,
  Organisation,
  PartyRecord,
  PaymentRecord,
  PaymentStatus,
  ProductRecord,
  ReconciliationItem,
  ReconciliationRunSummary,
  StockMovementRecord,
  WorkspaceProfile,
} from '../types/finance';
import {
  FIELD_LIMITS,
  clampStr,
  computeBufferSha256,
  generateSafeId,
  stripEmptyOptionals,
} from '../utils/validation';

function getCurrentFinancialYear(): string {
  const now = new Date();
  const year = now.getFullYear();
  const month = now.getMonth() + 1;
  const startYear = month >= 4 ? year : year - 1;
  return `FY ${startYear}-${String(startYear + 1).slice(2)}`;
}

export interface DashboardMetrics {
  totalReceivables: number;
  totalPayables: number;
  outstandingReceivables: number;
  outstandingPayables: number;
  outstandingInvoicesCount: number;
  overdueInvoicesCount: number;
  totalExpenses: number;
  totalSalesValue: number;
  totalPurchaseValue: number;
  outputGst: number;
  inputTaxCredit: number;
  netGstPayable: number;
  totalInvoicesCount: number;
  reconciledInvoicesCount: number;
  reconciliationMatchRate: number | null;
  lowStockCount: number;
  totalDocumentsCount: number;
  unmatchedBankTxCount: number;
  monthlyTrends: Array<{
    monthKey: string;
    label: string;
    sales: number;
    purchases: number;
    expenses: number;
    outputGst: number;
    inputGst: number;
  }>;
  expenseByCategory: Array<{ category: string; amount: number }>;
}

interface CreateOrgInput {
  name: string;
  gstin?: string;
  address?: string;
  stateCode?: string;
  financialYear?: string;
}

interface UpdateOrgInput {
  name: string;
  gstin?: string;
  address?: string;
  stateCode?: string;
  financialYear: string;
  arithmeticTolerance: number;
  dateWindowDays: number;
}

export interface FinanceContextValue {
  // Local Workspace Boot
  workspaceReady: boolean;
  workspaceProfile: WorkspaceProfile | null;
  updateWorkspaceProfile: (
    patch: Partial<Pick<WorkspaceProfile, 'displayName' | 'aiConsentAccepted'>>
  ) => Promise<void>;
  setAiConsentAccepted: (accepted: boolean) => Promise<void>;

  // Navigation
  activeModule: ModuleId;
  setActiveModule: (module: ModuleId) => void;
  globalSearchQuery: string;
  setGlobalSearchQuery: (q: string) => void;

  // Organisation Management
  organisations: Organisation[];
  activeOrg: Organisation | null;
  orgRole: OrgRole;
  loadingWorkspace: boolean;
  createOrganisation: (input: CreateOrgInput) => Promise<Organisation>;
  selectOrganisation: (orgId: string) => Promise<void>;
  updateOrganisation: (input: UpdateOrgInput) => Promise<void>;
  deleteOrganisation: (orgId: string) => Promise<void>;

  // Domain Collections
  parties: PartyRecord[];
  invoices: InvoiceRecord[];
  payments: PaymentRecord[];
  expenses: ExpenseRecord[];
  products: ProductRecord[];
  stockMovements: StockMovementRecord[];
  bankTransactions: BankTransactionRecord[];
  reconciliations: ReconciliationRunSummary[];
  documents: DocumentRecord[];
  activityLogs: ActivityLogRecord[];
  metrics: DashboardMetrics;

  // Backup & Safety
  backupReminderDue: boolean;
  dismissBackupReminder: () => Promise<void>;
  exportBackupZip: () => Promise<BackupManifest>;
  restoreBackupZip: (file: File, mode: 'replace' | 'merge') => Promise<InspectedBackupResult>;
  reloadWorkspace: () => Promise<void>;
  checkDuplicateDocument: (file: File) => Promise<DocumentRecord | null>;

  // CRUD Actions
  saveParty: (
    data: Omit<PartyRecord, 'id' | 'orgId' | 'createdAt' | 'updatedAt'>,
    existingId?: string
  ) => Promise<PartyRecord>;
  archiveOrRestoreParty: (partyId: string, status: 'active' | 'archived') => Promise<void>;
  deleteParty: (partyId: string) => Promise<void>;

  saveInvoice: (
    data: Omit<
      InvoiceRecord,
      'id' | 'orgId' | 'createdAt' | 'updatedAt' | 'amountPaid' | 'paymentStatus' | 'reconciled'
    > & {
      amountPaid?: number;
      paymentStatus?: PaymentStatus;
      reconciled?: boolean;
    },
    existingId?: string
  ) => Promise<InvoiceRecord>;
  updateInvoiceReconciled: (invoiceId: string, reconciled: boolean) => Promise<void>;
  deleteInvoice: (invoiceId: string) => Promise<void>;

  recordPayment: (
    data: Omit<PaymentRecord, 'id' | 'orgId' | 'createdAt' | 'updatedAt'>
  ) => Promise<PaymentRecord>;
  deletePayment: (paymentId: string) => Promise<void>;

  saveExpense: (
    data: Omit<ExpenseRecord, 'id' | 'orgId' | 'createdAt' | 'updatedAt'>,
    existingId?: string
  ) => Promise<ExpenseRecord>;
  deleteExpense: (expenseId: string) => Promise<void>;

  saveProduct: (
    data: Omit<ProductRecord, 'id' | 'orgId' | 'createdAt' | 'updatedAt'>,
    existingId?: string
  ) => Promise<ProductRecord>;
  deleteProduct: (productId: string) => Promise<void>;
  recordStockMovement: (
    data: Omit<StockMovementRecord, 'id' | 'orgId' | 'createdAt'>
  ) => Promise<void>;

  importBankTransactions: (
    rows: Array<{
      date: string;
      description: string;
      reference?: string;
      debit: number;
      credit: number;
      balance?: number;
    }>,
    meta: { sourceFileName: string; documentId?: string }
  ) => Promise<number>;
  updateBankTransactionMatch: (
    txId: string,
    matchStatus: 'unmatched' | 'matched' | 'duplicate',
    matchedRecordId?: string
  ) => Promise<void>;
  deleteBankTransaction: (txId: string) => Promise<void>;

  saveReconciliationRun: (
    run: Omit<ReconciliationRunSummary, 'id' | 'orgId' | 'createdAt'>
  ) => Promise<ReconciliationRunSummary>;
  loadReconciliationItems: (recId: string) => Promise<ReconciliationItem[]>;
  deleteReconciliationRun: (recId: string) => Promise<void>;

  createDocumentMetadata: (params: {
    id: string;
    fileName: string;
    mimeType: string;
    fileSize: number;
    checksumSha256: string;
    storageKey: string;
    docType: DocumentKind;
    extractionStatus?: ExtractionStatus;
    extractedTextSnippet?: string;
  }) => Promise<DocumentRecord>;
  updateDocumentMetadata: (
    docId: string,
    patch: {
      extractionStatus?: ExtractionStatus;
      linkedRecordType?: string;
      linkedRecordId?: string;
      errorMessage?: string;
      docType?: DocumentKind;
      extractedTextSnippet?: string;
    }
  ) => Promise<void>;
  deleteDocumentRecord: (docRecord: DocumentRecord) => Promise<void>;

  wipeOrganisationData: () => Promise<void>;
}

const FinanceContext = createContext<FinanceContextValue | undefined>(undefined);

const PROFILE_SETTING_ID = 'workspace_profile';

export const FinanceProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [workspaceReady, setWorkspaceReady] = useState(false);
  const [workspaceProfile, setWorkspaceProfile] = useState<WorkspaceProfile | null>(null);
  const [activeModule, setActiveModule] = useState<ModuleId>('dashboard');
  const [globalSearchQuery, setGlobalSearchQuery] = useState('');

  const [organisations, setOrganisations] = useState<Organisation[]>([]);
  const [activeOrg, setActiveOrg] = useState<Organisation | null>(null);
  const [loadingWorkspace, setLoadingWorkspace] = useState(false);

  const [parties, setParties] = useState<PartyRecord[]>([]);
  const [invoices, setInvoices] = useState<InvoiceRecord[]>([]);
  const [payments, setPayments] = useState<PaymentRecord[]>([]);
  const [expenses, setExpenses] = useState<ExpenseRecord[]>([]);
  const [products, setProducts] = useState<ProductRecord[]>([]);
  const [stockMovements, setStockMovements] = useState<StockMovementRecord[]>([]);
  const [bankTransactions, setBankTransactions] = useState<BankTransactionRecord[]>([]);
  const [reconciliations, setReconciliations] = useState<ReconciliationRunSummary[]>([]);
  const [documents, setDocuments] = useState<DocumentRecord[]>([]);
  const [activityLogs, setActivityLogs] = useState<ActivityLogRecord[]>([]);

  const loadOrgCollections = useCallback(async (orgId: string | null) => {
    if (!orgId) {
      setParties([]);
      setInvoices([]);
      setPayments([]);
      setExpenses([]);
      setProducts([]);
      setStockMovements([]);
      setBankTransactions([]);
      setReconciliations([]);
      setDocuments([]);
      setActivityLogs([]);
      return;
    }

    const [customerRows, supplierRows, invoiceRows, txRows, docRows] = await Promise.all([
      localDb.customers.where('orgId').equals(orgId).toArray(),
      localDb.suppliers.where('orgId').equals(orgId).toArray(),
      localDb.invoices.where('orgId').equals(orgId).toArray(),
      localDb.transactions.where('orgId').equals(orgId).toArray(),
      localDb.documents.where('orgId').equals(orgId).toArray(),
    ]);

    // Merge customers and suppliers into unified parties list (deduping 'both')
    const partyMap = new Map<string, PartyRecord>();
    for (const p of [...customerRows, ...supplierRows]) {
      partyMap.set(p.id, p);
    }
    const mergedParties = Array.from(partyMap.values()).sort((a, b) =>
      a.companyName.localeCompare(b.companyName)
    );
    setParties(mergedParties);

    invoiceRows.sort((a, b) => b.invoiceDate.localeCompare(a.invoiceDate));
    setInvoices(invoiceRows);

    const nextPayments: PaymentRecord[] = [];
    const nextExpenses: ExpenseRecord[] = [];
    const nextProducts: ProductRecord[] = [];
    const nextMovements: StockMovementRecord[] = [];
    const nextBank: BankTransactionRecord[] = [];
    const nextRecs: ReconciliationRunSummary[] = [];
    const nextLogs: ActivityLogRecord[] = [];

    for (const row of txRows) {
      switch (row.recordKind) {
        case 'payment':
          nextPayments.push(row.payload as PaymentRecord);
          break;
        case 'expense':
          nextExpenses.push(row.payload as ExpenseRecord);
          break;
        case 'product':
          nextProducts.push(row.payload as ProductRecord);
          break;
        case 'stock_movement':
          nextMovements.push(row.payload as StockMovementRecord);
          break;
        case 'bank_transaction':
          nextBank.push(row.payload as BankTransactionRecord);
          break;
        case 'reconciliation':
          nextRecs.push(row.payload as ReconciliationRunSummary);
          break;
        case 'activity_log':
          nextLogs.push(row.payload as ActivityLogRecord);
          break;
      }
    }

    nextPayments.sort((a, b) => b.paymentDate.localeCompare(a.paymentDate));
    nextExpenses.sort((a, b) => b.date.localeCompare(a.date));
    nextProducts.sort((a, b) => a.name.localeCompare(b.name));
    nextMovements.sort((a, b) => (b.createdAt ?? b.date).localeCompare(a.createdAt ?? a.date));
    nextBank.sort((a, b) => b.date.localeCompare(a.date));
    nextRecs.sort((a, b) => (b.createdAt ?? '').localeCompare(a.createdAt ?? ''));
    nextLogs.sort((a, b) => (b.createdAt ?? '').localeCompare(a.createdAt ?? ''));

    setPayments(nextPayments);
    setExpenses(nextExpenses);
    setProducts(nextProducts);
    setStockMovements(nextMovements);
    setBankTransactions(nextBank);
    setReconciliations(nextRecs);
    setActivityLogs(nextLogs.slice(0, 150));

    const docMetas: DocumentRecord[] = docRows
      .map(({ blob: _blob, ...meta }) => meta)
      .sort((a, b) => (b.createdAt ?? '').localeCompare(a.createdAt ?? ''));
    setDocuments(docMetas);
  }, []);

  const reloadWorkspace = useCallback(async () => {
    setLoadingWorkspace(true);
    try {
      const now = new Date().toISOString();
      const allSettings = await localDb.settings.toArray();
      let profileRow = allSettings.find((s) => s.id === PROFILE_SETTING_ID);

      let profile: WorkspaceProfile;
      if (profileRow && profileRow.settingKind === 'workspace_profile') {
        profile = profileRow.data as WorkspaceProfile;
      } else {
        profile = {
          id: PROFILE_SETTING_ID,
          displayName: 'Local Workspace',
          aiConsentAccepted: false,
          createdAt: now,
          updatedAt: now,
        };
        await localDb.settings.put({
          id: PROFILE_SETTING_ID,
          settingKind: 'workspace_profile',
          updatedAt: now,
          data: profile,
        });
      }

      const orgList = allSettings
        .filter((s) => s.settingKind === 'organisation')
        .map((s) => s.data as Organisation)
        .sort((a, b) => (a.createdAt ?? '').localeCompare(b.createdAt ?? ''));

      const chosen =
        (profile.activeOrgId && orgList.find((o) => o.id === profile.activeOrgId)) ||
        orgList[0] ||
        null;

      setWorkspaceProfile(profile);
      setOrganisations(orgList);
      setActiveOrg(chosen);
      await loadOrgCollections(chosen?.id ?? null);
    } finally {
      setLoadingWorkspace(false);
      setWorkspaceReady(true);
    }
  }, [loadOrgCollections]);

  useEffect(() => {
    reloadWorkspace();
  }, [reloadWorkspace]);

  const updateWorkspaceProfile = useCallback(
    async (patch: Partial<Pick<WorkspaceProfile, 'displayName' | 'aiConsentAccepted'>>) => {
      const now = new Date().toISOString();
      const current = workspaceProfile ?? {
        id: PROFILE_SETTING_ID,
        displayName: 'Local Workspace',
        aiConsentAccepted: false,
        createdAt: now,
      };
      const updated: WorkspaceProfile = {
        ...current,
        ...patch,
        updatedAt: now,
      };
      const settingRow: StoredSettingRow = {
        id: PROFILE_SETTING_ID,
        settingKind: 'workspace_profile',
        updatedAt: now,
        data: updated,
      };
      await localDb.settings.put(settingRow);
      setWorkspaceProfile(updated);
    },
    [workspaceProfile]
  );

  const setAiConsentAccepted = useCallback(
    async (accepted: boolean) => {
      await updateWorkspaceProfile({ aiConsentAccepted: accepted });
    },
    [updateWorkspaceProfile]
  );

  const logActivity = useCallback(
    async (params: {
      orgId: string;
      action: string;
      entityType: string;
      entityId?: string;
      detail: string;
    }) => {
      const logId = generateSafeId('log');
      const now = new Date().toISOString();
      const payload: ActivityLogRecord = stripEmptyOptionals({
        id: logId,
        orgId: params.orgId,
        action: clampStr(params.action, 120),
        entityType: clampStr(params.entityType, 64),
        entityId: params.entityId ? clampStr(params.entityId, 128) : undefined,
        detail: clampStr(params.detail, FIELD_LIMITS.detailMax),
        createdAt: now,
      });
      const row: StoredTransactionRow = {
        id: logId,
        orgId: params.orgId,
        recordKind: 'activity_log',
        date: now.slice(0, 10),
        createdAt: now,
        payload,
      };
      await localDb.transactions.put(row);
      setActivityLogs((prev) => [payload, ...prev].slice(0, 150));
    },
    []
  );

  const requireOrg = useCallback((): Organisation => {
    if (!activeOrg) {
      throw new Error('Create or select an organisation workspace first.');
    }
    return activeOrg;
  }, [activeOrg]);

  const createOrganisation = useCallback(
    async (input: CreateOrgInput): Promise<Organisation> => {
      const orgId = generateSafeId('org');
      const now = new Date().toISOString();
      const fy = clampStr(
        input.financialYear || getCurrentFinancialYear(),
        FIELD_LIMITS.financialYearMax
      );
      const created: Organisation = stripEmptyOptionals({
        id: orgId,
        name: clampStr(input.name, FIELD_LIMITS.orgNameMax),
        gstin: input.gstin ? clampStr(input.gstin.toUpperCase(), FIELD_LIMITS.gstinMax) : undefined,
        address: input.address ? clampStr(input.address, FIELD_LIMITS.addressMax) : undefined,
        stateCode: input.stateCode ? clampStr(input.stateCode, FIELD_LIMITS.stateCodeMax) : undefined,
        financialYear: fy,
        currency: 'INR' as const,
        arithmeticTolerance: 1.0,
        dateWindowDays: 2,
        createdAt: now,
        updatedAt: now,
      });

      const currentProfile = workspaceProfile ?? {
        id: PROFILE_SETTING_ID,
        displayName: 'Local Workspace',
        aiConsentAccepted: false,
        createdAt: now,
      };
      const updatedProfile: WorkspaceProfile = {
        ...currentProfile,
        activeOrgId: orgId,
        updatedAt: now,
      };

      await localDb.settings.bulkPut([
        {
          id: `org:${orgId}`,
          settingKind: 'organisation',
          orgId,
          updatedAt: now,
          data: created,
        },
        {
          id: PROFILE_SETTING_ID,
          settingKind: 'workspace_profile',
          updatedAt: now,
          data: updatedProfile,
        },
      ]);

      setWorkspaceProfile(updatedProfile);
      setOrganisations((prev) => [...prev, created]);
      setActiveOrg(created);
      await loadOrgCollections(orgId);

      await logActivity({
        orgId,
        action: 'ORGANISATION_CREATED',
        entityType: 'organisation',
        entityId: orgId,
        detail: `Created local organisation "${created.name}" (${fy})`,
      });

      return created;
    },
    [workspaceProfile, loadOrgCollections, logActivity]
  );

  const selectOrganisation = useCallback(
    async (orgId: string) => {
      const found = organisations.find((o) => o.id === orgId);
      if (!found) return;
      const now = new Date().toISOString();
      const updatedProfile: WorkspaceProfile = {
        ...(workspaceProfile ?? {
          id: PROFILE_SETTING_ID,
          displayName: 'Local Workspace',
          aiConsentAccepted: false,
          createdAt: now,
        }),
        activeOrgId: orgId,
        updatedAt: now,
      };
      await localDb.settings.put({
        id: PROFILE_SETTING_ID,
        settingKind: 'workspace_profile',
        updatedAt: now,
        data: updatedProfile,
      });
      setWorkspaceProfile(updatedProfile);
      setActiveOrg(found);
      await loadOrgCollections(orgId);
    },
    [organisations, workspaceProfile, loadOrgCollections]
  );

  const updateOrganisation = useCallback(
    async (input: UpdateOrgInput) => {
      const org = requireOrg();
      const now = new Date().toISOString();
      const updated: Organisation = stripEmptyOptionals({
        ...org,
        name: clampStr(input.name, FIELD_LIMITS.orgNameMax),
        gstin: input.gstin ? clampStr(input.gstin.toUpperCase(), FIELD_LIMITS.gstinMax) : undefined,
        address: input.address ? clampStr(input.address, FIELD_LIMITS.addressMax) : undefined,
        stateCode: input.stateCode ? clampStr(input.stateCode, FIELD_LIMITS.stateCodeMax) : undefined,
        financialYear: clampStr(input.financialYear, FIELD_LIMITS.financialYearMax),
        arithmeticTolerance: Math.max(0, Math.min(1000, Number(input.arithmeticTolerance) || 0)),
        dateWindowDays: Math.max(0, Math.min(60, Math.round(Number(input.dateWindowDays) || 0))),
        updatedAt: now,
      });

      await localDb.settings.put({
        id: `org:${org.id}`,
        settingKind: 'organisation',
        orgId: org.id,
        updatedAt: now,
        data: updated,
      });

      setActiveOrg(updated);
      setOrganisations((prev) => prev.map((o) => (o.id === org.id ? updated : o)));

      await logActivity({
        orgId: org.id,
        action: 'ORGANISATION_UPDATED',
        entityType: 'organisation',
        entityId: org.id,
        detail: `Updated organisation settings for "${updated.name}"`,
      });
    },
    [requireOrg, logActivity]
  );

  const deleteOrganisation = useCallback(
    async (orgId: string) => {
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
          await Promise.all([
            localDb.documents.where('orgId').equals(orgId).delete(),
            localDb.invoices.where('orgId').equals(orgId).delete(),
            localDb.customers.where('orgId').equals(orgId).delete(),
            localDb.suppliers.where('orgId').equals(orgId).delete(),
            localDb.transactions.where('orgId').equals(orgId).delete(),
            localDb.settings.delete(`org:${orgId}`),
          ]);
        }
      );
      await reloadWorkspace();
    },
    [reloadWorkspace]
  );

  // Parties (stored in customers and/or suppliers object stores)
  const saveParty = useCallback(
    async (
      data: Omit<PartyRecord, 'id' | 'orgId' | 'createdAt' | 'updatedAt'>,
      existingId?: string
    ): Promise<PartyRecord> => {
      const org = requireOrg();
      const id = existingId || generateSafeId('pty');
      const now = new Date().toISOString();
      const existing = existingId ? parties.find((p) => p.id === existingId) : undefined;

      const record: PartyRecord = stripEmptyOptionals({
        id,
        orgId: org.id,
        partyType: data.partyType,
        companyName: clampStr(data.companyName, FIELD_LIMITS.companyNameMax),
        gstin: data.gstin ? clampStr(data.gstin.toUpperCase(), FIELD_LIMITS.gstinMax) : undefined,
        address: data.address ? clampStr(data.address, FIELD_LIMITS.addressMax) : undefined,
        stateName: data.stateName ? clampStr(data.stateName, 64) : undefined,
        stateCode: data.stateCode ? clampStr(data.stateCode, FIELD_LIMITS.stateCodeMax) : undefined,
        contactName: data.contactName ? clampStr(data.contactName, FIELD_LIMITS.contactNameMax) : undefined,
        email: data.email ? clampStr(data.email, FIELD_LIMITS.emailMax) : undefined,
        phone: data.phone ? clampStr(data.phone, FIELD_LIMITS.phoneMax) : undefined,
        notes: data.notes ? clampStr(data.notes, FIELD_LIMITS.notesMax) : undefined,
        status: data.status || existing?.status || 'active',
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
      });

      await localDb.transaction('rw', [localDb.customers, localDb.suppliers], async () => {
        if (record.partyType === 'customer') {
          await localDb.customers.put(record);
          await localDb.suppliers.delete(id);
        } else if (record.partyType === 'vendor') {
          await localDb.suppliers.put(record);
          await localDb.customers.delete(id);
        } else {
          await localDb.customers.put(record);
          await localDb.suppliers.put(record);
        }
      });

      setParties((prev) => {
        const filtered = prev.filter((p) => p.id !== id);
        return [...filtered, record].sort((a, b) => a.companyName.localeCompare(b.companyName));
      });

      await logActivity({
        orgId: org.id,
        action: existingId ? 'PARTY_UPDATED' : 'PARTY_CREATED',
        entityType: 'party',
        entityId: id,
        detail: `${existingId ? 'Updated' : 'Added'} ${record.partyType} "${record.companyName}"`,
      });

      return record;
    },
    [requireOrg, parties, logActivity]
  );

  const archiveOrRestoreParty = useCallback(
    async (partyId: string, status: 'active' | 'archived') => {
      const org = requireOrg();
      const target = parties.find((p) => p.id === partyId);
      if (!target) return;
      const updated: PartyRecord = {
        ...target,
        status,
        updatedAt: new Date().toISOString(),
      };
      await localDb.transaction('rw', [localDb.customers, localDb.suppliers], async () => {
        if (updated.partyType === 'customer' || updated.partyType === 'both') {
          await localDb.customers.put(updated);
        }
        if (updated.partyType === 'vendor' || updated.partyType === 'both') {
          await localDb.suppliers.put(updated);
        }
      });
      setParties((prev) => prev.map((p) => (p.id === partyId ? updated : p)));
      await logActivity({
        orgId: org.id,
        action: status === 'archived' ? 'PARTY_ARCHIVED' : 'PARTY_RESTORED',
        entityType: 'party',
        entityId: partyId,
        detail: `Changed party "${target.companyName}" status to ${status}`,
      });
    },
    [requireOrg, parties, logActivity]
  );

  const deleteParty = useCallback(
    async (partyId: string) => {
      const org = requireOrg();
      await localDb.transaction('rw', [localDb.customers, localDb.suppliers], async () => {
        await Promise.all([localDb.customers.delete(partyId), localDb.suppliers.delete(partyId)]);
      });
      setParties((prev) => prev.filter((p) => p.id !== partyId));
      await logActivity({
        orgId: org.id,
        action: 'PARTY_DELETED',
        entityType: 'party',
        entityId: partyId,
        detail: `Deleted customer/vendor record ${partyId}`,
      });
    },
    [requireOrg, logActivity]
  );

  // Invoices CRUD
  const saveInvoice = useCallback(
    async (
      data: Omit<
        InvoiceRecord,
        'id' | 'orgId' | 'createdAt' | 'updatedAt' | 'amountPaid' | 'paymentStatus' | 'reconciled'
      > & {
        amountPaid?: number;
        paymentStatus?: PaymentStatus;
        reconciled?: boolean;
      },
      existingId?: string
    ): Promise<InvoiceRecord> => {
      const org = requireOrg();
      const id = existingId || generateSafeId('inv');
      const now = new Date().toISOString();
      const existing = existingId ? invoices.find((i) => i.id === existingId) : undefined;

      const totalAmount = Number(Number(data.totalAmount).toFixed(2));
      const amountPaid = Number((data.amountPaid ?? existing?.amountPaid ?? 0).toFixed(2));

      let paymentStatus: PaymentStatus = data.paymentStatus ?? 'unpaid';
      if (amountPaid >= totalAmount && totalAmount > 0) {
        paymentStatus = 'paid';
      } else if (amountPaid > 0) {
        paymentStatus = 'partially_paid';
      } else if (data.dueDate && data.dueDate < now.slice(0, 10)) {
        paymentStatus = 'overdue';
      }

      const record: InvoiceRecord = stripEmptyOptionals({
        id,
        orgId: org.id,
        docKind: data.docKind,
        invoiceNumber: clampStr(data.invoiceNumber, FIELD_LIMITS.invoiceNumberMax),
        invoiceDate: data.invoiceDate,
        dueDate: data.dueDate || undefined,
        partyId: data.partyId ? clampStr(data.partyId, FIELD_LIMITS.idMax) : undefined,
        partyName: clampStr(data.partyName, FIELD_LIMITS.companyNameMax),
        supplierDetails: data.supplierDetails ? clampStr(data.supplierDetails, 320) : undefined,
        supplierGstin: data.supplierGstin ? clampStr(data.supplierGstin.toUpperCase(), FIELD_LIMITS.gstinMax) : undefined,
        supplierPan: data.supplierPan ? clampStr(data.supplierPan.toUpperCase(), FIELD_LIMITS.panMax) : undefined,
        buyerName: data.buyerName ? clampStr(data.buyerName, FIELD_LIMITS.companyNameMax) : undefined,
        buyerDetails: data.buyerDetails ? clampStr(data.buyerDetails, 320) : undefined,
        buyerGstin: data.buyerGstin ? clampStr(data.buyerGstin.toUpperCase(), FIELD_LIMITS.gstinMax) : undefined,
        buyerPan: data.buyerPan ? clampStr(data.buyerPan.toUpperCase(), FIELD_LIMITS.panMax) : undefined,
        placeOfSupply: data.placeOfSupply ? clampStr(data.placeOfSupply, FIELD_LIMITS.placeOfSupplyMax) : undefined,
        hsnSacCode: data.hsnSacCode ? clampStr(data.hsnSacCode, FIELD_LIMITS.hsnMax) : undefined,
        lineItems: data.lineItems && data.lineItems.length > 0 ? data.lineItems : undefined,
        taxableAmount: Number(Number(data.taxableAmount).toFixed(2)),
        gstRate: data.gstRate !== undefined ? Number(data.gstRate) : undefined,
        cgstAmount: Number(Number(data.cgstAmount).toFixed(2)),
        sgstAmount: Number(Number(data.sgstAmount).toFixed(2)),
        igstAmount: Number(Number(data.igstAmount).toFixed(2)),
        cessAmount:
          data.cessAmount !== undefined ? Number(Number(data.cessAmount).toFixed(2)) : undefined,
        totalAmount,
        amountInWords: data.amountInWords ? clampStr(data.amountInWords, FIELD_LIMITS.amountInWordsMax) : undefined,
        reverseCharge: data.reverseCharge,
        amountPaid,
        paymentStatus,
        reconciled: Boolean(data.reconciled ?? existing?.reconciled),
        source: data.source || existing?.source || 'manual',
        documentId: data.documentId || existing?.documentId,
        storageKey: data.storageKey || existing?.storageKey,
        notes: data.notes ? clampStr(data.notes, FIELD_LIMITS.invoiceNotesMax) : undefined,
        status: data.status || 'posted',
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
      });

      await localDb.invoices.put(record);
      setInvoices((prev) => {
        const filtered = prev.filter((i) => i.id !== id);
        return [...filtered, record].sort((a, b) => b.invoiceDate.localeCompare(a.invoiceDate));
      });

      await logActivity({
        orgId: org.id,
        action: existingId ? 'INVOICE_UPDATED' : 'INVOICE_CREATED',
        entityType: record.docKind,
        entityId: id,
        detail: `${existingId ? 'Updated' : 'Created'} ${record.docKind.replace('_', ' ')} ${record.invoiceNumber} (${record.partyName}) for ₹${totalAmount.toFixed(2)}`,
      });

      return record;
    },
    [requireOrg, invoices, logActivity]
  );

  const updateInvoiceReconciled = useCallback(
    async (invoiceId: string, reconciled: boolean) => {
      const org = requireOrg();
      const target = invoices.find((i) => i.id === invoiceId);
      if (!target) return;
      const updated: InvoiceRecord = {
        ...target,
        reconciled,
        updatedAt: new Date().toISOString(),
      };
      await localDb.invoices.put(updated);
      setInvoices((prev) => prev.map((i) => (i.id === invoiceId ? updated : i)));
      await logActivity({
        orgId: org.id,
        action: 'INVOICE_RECONCILED_UPDATED',
        entityType: 'invoice',
        entityId: invoiceId,
        detail: `Marked ${target.invoiceNumber} as ${reconciled ? 'reconciled' : 'unreconciled'}`,
      });
    },
    [requireOrg, invoices, logActivity]
  );

  const deleteInvoice = useCallback(
    async (invoiceId: string) => {
      const org = requireOrg();
      await localDb.invoices.delete(invoiceId);
      setInvoices((prev) => prev.filter((i) => i.id !== invoiceId));
      await logActivity({
        orgId: org.id,
        action: 'INVOICE_DELETED',
        entityType: 'invoice',
        entityId: invoiceId,
        detail: `Deleted invoice/bill record ${invoiceId}`,
      });
    },
    [requireOrg, logActivity]
  );

  // Payments CRUD
  const recordPayment = useCallback(
    async (
      data: Omit<PaymentRecord, 'id' | 'orgId' | 'createdAt' | 'updatedAt'>
    ): Promise<PaymentRecord> => {
      const org = requireOrg();
      const id = generateSafeId('pay');
      const now = new Date().toISOString();
      const amount = Number(Number(data.amount).toFixed(2));

      const record: PaymentRecord = stripEmptyOptionals({
        id,
        orgId: org.id,
        direction: data.direction,
        invoiceId: data.invoiceId ? clampStr(data.invoiceId, FIELD_LIMITS.idMax) : undefined,
        invoiceNumber: data.invoiceNumber ? clampStr(data.invoiceNumber, FIELD_LIMITS.invoiceNumberMax) : undefined,
        partyId: data.partyId ? clampStr(data.partyId, FIELD_LIMITS.idMax) : undefined,
        partyName: clampStr(data.partyName, FIELD_LIMITS.companyNameMax),
        paymentDate: data.paymentDate,
        amount,
        method: data.method,
        referenceNumber: data.referenceNumber ? clampStr(data.referenceNumber, FIELD_LIMITS.referenceMax) : undefined,
        notes: data.notes ? clampStr(data.notes, FIELD_LIMITS.notesMax) : undefined,
        createdAt: now,
        updatedAt: now,
      });

      const linkedInv = data.invoiceId ? invoices.find((inv) => inv.id === data.invoiceId) : undefined;
      let updatedInvoice: InvoiceRecord | undefined;
      if (linkedInv) {
        const newPaid = Number((linkedInv.amountPaid + amount).toFixed(2));
        const nextStatus: PaymentStatus =
          newPaid >= linkedInv.totalAmount - 0.01 ? 'paid' : newPaid > 0 ? 'partially_paid' : 'unpaid';
        updatedInvoice = {
          ...linkedInv,
          amountPaid: Math.min(linkedInv.totalAmount, newPaid),
          paymentStatus: nextStatus,
          updatedAt: now,
        };
      }

      await localDb.transaction('rw', [localDb.transactions, localDb.invoices], async () => {
        await localDb.transactions.put({
          id,
          orgId: org.id,
          recordKind: 'payment',
          date: record.paymentDate,
          createdAt: now,
          updatedAt: now,
          payload: record,
        });
        if (updatedInvoice) {
          await localDb.invoices.put(updatedInvoice);
        }
      });

      setPayments((prev) => [record, ...prev].sort((a, b) => b.paymentDate.localeCompare(a.paymentDate)));
      if (updatedInvoice) {
        setInvoices((prev) => prev.map((inv) => (inv.id === updatedInvoice!.id ? updatedInvoice! : inv)));
      }

      await logActivity({
        orgId: org.id,
        action: 'PAYMENT_RECORDED',
        entityType: 'payment',
        entityId: id,
        detail: `Recorded ${data.direction} payment of ₹${amount.toFixed(2)} (${data.partyName})`,
      });

      return record;
    },
    [requireOrg, invoices, logActivity]
  );

  const deletePayment = useCallback(
    async (paymentId: string) => {
      const org = requireOrg();
      const pay = payments.find((p) => p.id === paymentId);
      const linkedInv = pay?.invoiceId ? invoices.find((inv) => inv.id === pay.invoiceId) : undefined;
      let updatedInvoice: InvoiceRecord | undefined;

      if (pay && linkedInv) {
        const nextPaid = Math.max(0, Number((linkedInv.amountPaid - pay.amount).toFixed(2)));
        const today = new Date().toISOString().slice(0, 10);
        const nextStatus: PaymentStatus =
          nextPaid >= linkedInv.totalAmount - 0.01
            ? 'paid'
            : nextPaid > 0
            ? 'partially_paid'
            : linkedInv.dueDate && linkedInv.dueDate < today
            ? 'overdue'
            : 'unpaid';
        updatedInvoice = {
          ...linkedInv,
          amountPaid: nextPaid,
          paymentStatus: nextStatus,
          updatedAt: new Date().toISOString(),
        };
      }

      await localDb.transaction('rw', [localDb.transactions, localDb.invoices], async () => {
        await localDb.transactions.delete(paymentId);
        if (updatedInvoice) {
          await localDb.invoices.put(updatedInvoice);
        }
      });

      setPayments((prev) => prev.filter((p) => p.id !== paymentId));
      if (updatedInvoice) {
        setInvoices((prev) => prev.map((inv) => (inv.id === updatedInvoice!.id ? updatedInvoice! : inv)));
      }

      await logActivity({
        orgId: org.id,
        action: 'PAYMENT_DELETED',
        entityType: 'payment',
        entityId: paymentId,
        detail: `Deleted payment record ${paymentId}`,
      });
    },
    [requireOrg, payments, invoices, logActivity]
  );

  // Expenses CRUD
  const saveExpense = useCallback(
    async (
      data: Omit<ExpenseRecord, 'id' | 'orgId' | 'createdAt' | 'updatedAt'>,
      existingId?: string
    ): Promise<ExpenseRecord> => {
      const org = requireOrg();
      const id = existingId || generateSafeId('exp');
      const now = new Date().toISOString();
      const existing = existingId ? expenses.find((e) => e.id === existingId) : undefined;
      const amount = Number(Number(data.amount).toFixed(2));
      const gstIncluded = Number(Number(data.gstIncluded || 0).toFixed(2));

      const record: ExpenseRecord = stripEmptyOptionals({
        id,
        orgId: org.id,
        date: data.date,
        vendor: clampStr(data.vendor, FIELD_LIMITS.vendorMax),
        partyId: data.partyId ? clampStr(data.partyId, FIELD_LIMITS.idMax) : undefined,
        category: clampStr(data.category, FIELD_LIMITS.categoryMax),
        description: data.description ? clampStr(data.description, FIELD_LIMITS.descriptionMax) : undefined,
        amount,
        gstIncluded,
        paymentMethod: data.paymentMethod,
        isRecurring: Boolean(data.isRecurring),
        recurringFrequency: data.recurringFrequency || 'none',
        documentId: data.documentId || existing?.documentId,
        storageKey: data.storageKey || existing?.storageKey,
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
      });

      await localDb.transactions.put({
        id,
        orgId: org.id,
        recordKind: 'expense',
        date: record.date,
        createdAt: record.createdAt ?? now,
        updatedAt: now,
        payload: record,
      });

      setExpenses((prev) => {
        const filtered = prev.filter((e) => e.id !== id);
        return [...filtered, record].sort((a, b) => b.date.localeCompare(a.date));
      });

      await logActivity({
        orgId: org.id,
        action: existingId ? 'EXPENSE_UPDATED' : 'EXPENSE_CREATED',
        entityType: 'expense',
        entityId: id,
        detail: `${existingId ? 'Updated' : 'Logged'} expense "${record.vendor}" (${record.category}) for ₹${amount.toFixed(2)}`,
      });

      return record;
    },
    [requireOrg, expenses, logActivity]
  );

  const deleteExpense = useCallback(
    async (expenseId: string) => {
      const org = requireOrg();
      await localDb.transactions.delete(expenseId);
      setExpenses((prev) => prev.filter((e) => e.id !== expenseId));
      await logActivity({
        orgId: org.id,
        action: 'EXPENSE_DELETED',
        entityType: 'expense',
        entityId: expenseId,
        detail: `Deleted expense record ${expenseId}`,
      });
    },
    [requireOrg, logActivity]
  );

  // Inventory Products & Stock Movements
  const saveProduct = useCallback(
    async (
      data: Omit<ProductRecord, 'id' | 'orgId' | 'createdAt' | 'updatedAt'>,
      existingId?: string
    ): Promise<ProductRecord> => {
      const org = requireOrg();
      const id = existingId || generateSafeId('prd');
      const now = new Date().toISOString();
      const existing = existingId ? products.find((p) => p.id === existingId) : undefined;

      const record: ProductRecord = stripEmptyOptionals({
        id,
        orgId: org.id,
        name: clampStr(data.name, FIELD_LIMITS.productNameMax),
        code: clampStr(data.code, FIELD_LIMITS.productCodeMax),
        hsn: data.hsn ? clampStr(data.hsn, FIELD_LIMITS.hsnMax) : undefined,
        unit: clampStr(data.unit, FIELD_LIMITS.unitMax),
        purchasePrice: Number(Number(data.purchasePrice).toFixed(2)),
        sellingPrice: Number(Number(data.sellingPrice).toFixed(2)),
        stockQuantity: Math.max(0, Number(existing ? existing.stockQuantity : data.stockQuantity)),
        reorderLevel: Math.max(0, Number(data.reorderLevel)),
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
      });

      await localDb.transactions.put({
        id,
        orgId: org.id,
        recordKind: 'product',
        date: now.slice(0, 10),
        createdAt: record.createdAt ?? now,
        updatedAt: now,
        payload: record,
      });

      setProducts((prev) => {
        const filtered = prev.filter((p) => p.id !== id);
        return [...filtered, record].sort((a, b) => a.name.localeCompare(b.name));
      });

      await logActivity({
        orgId: org.id,
        action: existingId ? 'PRODUCT_UPDATED' : 'PRODUCT_CREATED',
        entityType: 'product',
        entityId: id,
        detail: `${existingId ? 'Updated' : 'Added'} inventory item "${record.name}" (${record.code})`,
      });

      return record;
    },
    [requireOrg, products, logActivity]
  );

  const deleteProduct = useCallback(
    async (productId: string) => {
      const org = requireOrg();
      await localDb.transactions.delete(productId);
      setProducts((prev) => prev.filter((p) => p.id !== productId));
      await logActivity({
        orgId: org.id,
        action: 'PRODUCT_DELETED',
        entityType: 'product',
        entityId: productId,
        detail: `Deleted product ${productId}`,
      });
    },
    [requireOrg, logActivity]
  );

  const recordStockMovement = useCallback(
    async (
      data: Omit<StockMovementRecord, 'id' | 'orgId' | 'createdAt'>
    ) => {
      const org = requireOrg();
      const product = products.find((p) => p.id === data.productId);
      if (!product) {
        throw new Error('Selected product not found.');
      }

      const now = new Date().toISOString();
      const qty = Number(data.quantity);
      const nextStock =
        data.movementType === 'in'
          ? product.stockQuantity + Math.abs(qty)
          : data.movementType === 'out'
          ? Math.max(0, product.stockQuantity - Math.abs(qty))
          : Math.max(0, qty);

      const moveId = generateSafeId('stk');
      const moveRecord: StockMovementRecord = stripEmptyOptionals({
        id: moveId,
        orgId: org.id,
        productId: product.id,
        productName: clampStr(product.name, FIELD_LIMITS.productNameMax),
        movementType: data.movementType,
        quantity: qty,
        unitCost: data.unitCost !== undefined ? Number(data.unitCost) : undefined,
        reference: data.reference ? clampStr(data.reference, FIELD_LIMITS.referenceMax) : undefined,
        date: data.date,
        notes: data.notes ? clampStr(data.notes, FIELD_LIMITS.descriptionMax) : undefined,
        createdAt: now,
      });

      const updatedProduct: ProductRecord = {
        ...product,
        stockQuantity: nextStock,
        updatedAt: now,
      };

      await localDb.transactions.bulkPut([
        {
          id: moveId,
          orgId: org.id,
          recordKind: 'stock_movement',
          date: data.date,
          createdAt: now,
          payload: moveRecord,
        },
        {
          id: product.id,
          orgId: org.id,
          recordKind: 'product',
          date: now.slice(0, 10),
          createdAt: product.createdAt ?? now,
          updatedAt: now,
          payload: updatedProduct,
        },
      ]);

      setStockMovements((prev) => [moveRecord, ...prev]);
      setProducts((prev) => prev.map((p) => (p.id === product.id ? updatedProduct : p)));

      await logActivity({
        orgId: org.id,
        action: 'STOCK_MOVEMENT_RECORDED',
        entityType: 'stockMovement',
        entityId: moveId,
        detail: `${data.movementType.toUpperCase()} ${qty} ${product.unit} for "${product.name}" (Stock: ${nextStock})`,
      });
    },
    [requireOrg, products, logActivity]
  );

  // Bank Transactions
  const importBankTransactions = useCallback(
    async (
      rows: Array<{
        date: string;
        description: string;
        reference?: string;
        debit: number;
        credit: number;
        balance?: number;
      }>,
      meta: { sourceFileName: string; documentId?: string }
    ): Promise<number> => {
      const org = requireOrg();
      if (rows.length === 0) return 0;
      const now = new Date().toISOString();

      const records: BankTransactionRecord[] = rows.map((r) =>
        stripEmptyOptionals({
          id: generateSafeId('bnk'),
          orgId: org.id,
          date: r.date,
          description: clampStr(r.description, 300),
          reference: r.reference ? clampStr(r.reference, FIELD_LIMITS.referenceMax) : undefined,
          debit: Math.max(0, Number(Number(r.debit).toFixed(2))),
          credit: Math.max(0, Number(Number(r.credit).toFixed(2))),
          balance: r.balance !== undefined ? Number(Number(r.balance).toFixed(2)) : undefined,
          sourceFileName: clampStr(meta.sourceFileName, 200),
          documentId: meta.documentId ? clampStr(meta.documentId, FIELD_LIMITS.idMax) : undefined,
          matchStatus: 'unmatched' as const,
          createdAt: now,
          updatedAt: now,
        })
      );

      const txRows: StoredTransactionRow[] = records.map((rec) => ({
        id: rec.id,
        orgId: org.id,
        recordKind: 'bank_transaction',
        date: rec.date,
        createdAt: now,
        updatedAt: now,
        payload: rec,
      }));

      await localDb.transactions.bulkPut(txRows);
      setBankTransactions((prev) => [...records, ...prev].sort((a, b) => b.date.localeCompare(a.date)));

      await logActivity({
        orgId: org.id,
        action: 'BANK_TRANSACTIONS_IMPORTED',
        entityType: 'bankTransaction',
        detail: `Imported ${rows.length} bank transactions from "${meta.sourceFileName}"`,
      });

      return rows.length;
    },
    [requireOrg, logActivity]
  );

  const updateBankTransactionMatch = useCallback(
    async (
      txId: string,
      matchStatus: 'unmatched' | 'matched' | 'duplicate',
      matchedRecordId?: string
    ) => {
      const org = requireOrg();
      const target = bankTransactions.find((t) => t.id === txId);
      if (!target) return;
      const now = new Date().toISOString();
      const updated: BankTransactionRecord = stripEmptyOptionals({
        ...target,
        matchStatus,
        matchedRecordId: matchedRecordId ? clampStr(matchedRecordId, FIELD_LIMITS.idMax) : undefined,
        updatedAt: now,
      });

      await localDb.transactions.put({
        id: txId,
        orgId: org.id,
        recordKind: 'bank_transaction',
        date: updated.date,
        createdAt: updated.createdAt ?? now,
        updatedAt: now,
        payload: updated,
      });

      setBankTransactions((prev) => prev.map((t) => (t.id === txId ? updated : t)));
      await logActivity({
        orgId: org.id,
        action: 'BANK_TX_MATCH_UPDATED',
        entityType: 'bankTransaction',
        entityId: txId,
        detail: `Updated bank transaction ${txId} status to ${matchStatus}`,
      });
    },
    [requireOrg, bankTransactions, logActivity]
  );

  const deleteBankTransaction = useCallback(
    async (txId: string) => {
      const org = requireOrg();
      await localDb.transactions.delete(txId);
      setBankTransactions((prev) => prev.filter((t) => t.id !== txId));
      await logActivity({
        orgId: org.id,
        action: 'BANK_TX_DELETED',
        entityType: 'bankTransaction',
        entityId: txId,
        detail: `Deleted bank transaction ${txId}`,
      });
    },
    [requireOrg, logActivity]
  );

  // Reconciliations
  const saveReconciliationRun = useCallback(
    async (
      run: Omit<ReconciliationRunSummary, 'id' | 'orgId' | 'createdAt'>
    ): Promise<ReconciliationRunSummary> => {
      const org = requireOrg();
      const recId = generateSafeId('rec');
      const now = new Date().toISOString();

      const summaryRecord: ReconciliationRunSummary = {
        ...run,
        id: recId,
        orgId: org.id,
        fileAName: clampStr(run.fileAName, 200),
        fileBName: clampStr(run.fileBName, 200),
        createdAt: now,
      };

      await localDb.transactions.put({
        id: recId,
        orgId: org.id,
        recordKind: 'reconciliation',
        date: now.slice(0, 10),
        createdAt: now,
        payload: summaryRecord,
      });

      setReconciliations((prev) => [summaryRecord, ...prev]);

      await logActivity({
        orgId: org.id,
        action: 'RECONCILIATION_RUN_SAVED',
        entityType: 'reconciliation',
        entityId: recId,
        detail: `Reconciled "${run.fileAName}" vs "${run.fileBName}" (${run.matchedCount} matched)`,
      });

      return summaryRecord;
    },
    [requireOrg, logActivity]
  );

  const loadReconciliationItems = useCallback(
    async (recId: string): Promise<ReconciliationItem[]> => {
      const existing = reconciliations.find((r) => r.id === recId);
      if (existing && Array.isArray(existing.items) && existing.items.length > 0) {
        return existing.items;
      }
      const row = await localDb.transactions.get(recId);
      if (row && row.recordKind === 'reconciliation') {
        const rec = row.payload as ReconciliationRunSummary;
        return rec.items ?? [];
      }
      return [];
    },
    [reconciliations]
  );

  const deleteReconciliationRun = useCallback(
    async (recId: string) => {
      const org = requireOrg();
      await localDb.transactions.delete(recId);
      setReconciliations((prev) => prev.filter((r) => r.id !== recId));
      await logActivity({
        orgId: org.id,
        action: 'RECONCILIATION_DELETED',
        entityType: 'reconciliation',
        entityId: recId,
        detail: `Deleted reconciliation run ${recId}`,
      });
    },
    [requireOrg, logActivity]
  );

  // Documents Metadata & Local IndexedDB Sync
  const checkDuplicateDocument = useCallback(
    async (file: File): Promise<DocumentRecord | null> => {
      if (!activeOrg) return null;
      const buf = await file.arrayBuffer();
      const sha = await computeBufferSha256(buf);
      return await findDuplicateLocalDocument(activeOrg.id, file.name, file.size, sha);
    },
    [activeOrg]
  );

  const createDocumentMetadata = useCallback(
    async (params: {
      id: string;
      fileName: string;
      mimeType: string;
      fileSize: number;
      checksumSha256: string;
      storageKey: string;
      docType: DocumentKind;
      extractionStatus?: ExtractionStatus;
      extractedTextSnippet?: string;
    }): Promise<DocumentRecord> => {
      const org = requireOrg();
      const now = new Date().toISOString();
      const existingRow = await localDb.documents.get(params.id);

      const meta: DocumentRecord = stripEmptyOptionals({
        id: params.id,
        orgId: org.id,
        fileName: clampStr(params.fileName, FIELD_LIMITS.fileNameMax),
        mimeType: clampStr(params.mimeType, 120),
        fileSize: Math.max(1, Math.round(params.fileSize)),
        checksumSha256: params.checksumSha256,
        storageKey: clampStr(params.storageKey, FIELD_LIMITS.storageKeyMax),
        docType: params.docType,
        extractionStatus: params.extractionStatus ?? 'uploaded',
        extractedTextSnippet: params.extractedTextSnippet
          ? clampStr(params.extractedTextSnippet, 600)
          : undefined,
        createdAt: existingRow?.createdAt ?? now,
        updatedAt: now,
      });

      if (existingRow) {
        await localDb.documents.put({
          ...existingRow,
          ...meta,
        });
      }

      setDocuments((prev) => {
        const filtered = prev.filter((d) => d.id !== params.id);
        return [meta, ...filtered].sort((a, b) => (b.createdAt ?? '').localeCompare(a.createdAt ?? ''));
      });

      await logActivity({
        orgId: org.id,
        action: 'DOCUMENT_UPLOADED',
        entityType: 'document',
        entityId: params.id,
        detail: `Saved ${params.docType.replace('_', ' ')} "${params.fileName}" to IndexedDB`,
      });

      return meta;
    },
    [requireOrg, logActivity]
  );

  const updateDocumentMetadata = useCallback(
    async (
      docId: string,
      patch: {
        extractionStatus?: ExtractionStatus;
        linkedRecordType?: string;
        linkedRecordId?: string;
        errorMessage?: string;
        docType?: DocumentKind;
        extractedTextSnippet?: string;
      }
    ) => {
      requireOrg();
      const existingRow = await localDb.documents.get(docId);
      const now = new Date().toISOString();

      if (existingRow) {
        const updatedRow = stripEmptyOptionals({
          ...existingRow,
          extractionStatus: patch.extractionStatus ?? existingRow.extractionStatus,
          docType: patch.docType ?? existingRow.docType,
          linkedRecordType:
            patch.linkedRecordType !== undefined
              ? patch.linkedRecordType
                ? clampStr(patch.linkedRecordType, 64)
                : undefined
              : existingRow.linkedRecordType,
          linkedRecordId:
            patch.linkedRecordId !== undefined
              ? patch.linkedRecordId
                ? clampStr(patch.linkedRecordId, 128)
                : undefined
              : existingRow.linkedRecordId,
          errorMessage:
            patch.errorMessage !== undefined
              ? patch.errorMessage
                ? clampStr(patch.errorMessage, 400)
                : undefined
              : existingRow.errorMessage,
          extractedTextSnippet:
            patch.extractedTextSnippet !== undefined
              ? clampStr(patch.extractedTextSnippet, 600)
              : existingRow.extractedTextSnippet,
          updatedAt: now,
        });
        await localDb.documents.put(updatedRow);
        const { blob: _blob, ...meta } = updatedRow;
        setDocuments((prev) => prev.map((d) => (d.id === docId ? meta : d)));
      }
    },
    [requireOrg]
  );

  const deleteDocumentRecord = useCallback(
    async (docRecord: DocumentRecord) => {
      const org = requireOrg();
      await deleteLocalDocument(docRecord.id || docRecord.storageKey);
      setDocuments((prev) => prev.filter((d) => d.id !== docRecord.id));
      await logActivity({
        orgId: org.id,
        action: 'DOCUMENT_DELETED',
        entityType: 'document',
        entityId: docRecord.id,
        detail: `Deleted file "${docRecord.fileName}" from local IndexedDB storage`,
      });
    },
    [requireOrg, logActivity]
  );

  // Full Organisation Workspace Data Wipe
  const wipeOrganisationData = useCallback(async () => {
    const org = requireOrg();
    await localDb.transaction(
      'rw',
      [
        localDb.documents,
        localDb.invoices,
        localDb.customers,
        localDb.suppliers,
        localDb.transactions,
      ],
      async () => {
        await Promise.all([
          localDb.documents.where('orgId').equals(org.id).delete(),
          localDb.invoices.where('orgId').equals(org.id).delete(),
          localDb.customers.where('orgId').equals(org.id).delete(),
          localDb.suppliers.where('orgId').equals(org.id).delete(),
          localDb.transactions.where('orgId').equals(org.id).delete(),
        ]);
      }
    );
    await loadOrgCollections(org.id);
  }, [requireOrg, loadOrgCollections]);

  // Backup Reminder & ZIP Controls
  const backupReminderDue = useMemo(() => {
    const hasWorkspaceData =
      documents.length > 0 || invoices.length > 0 || expenses.length > 0 || parties.length > 0;
    if (!hasWorkspaceData) return false;

    const nowMs = Date.now();
    if (workspaceProfile?.backupReminderDismissedAt) {
      const dismissedMs = Date.parse(workspaceProfile.backupReminderDismissedAt);
      if (!Number.isNaN(dismissedMs) && nowMs - dismissedMs < 24 * 60 * 60 * 1000) {
        return false;
      }
    }

    if (!workspaceProfile?.lastBackupAt) return true;
    const lastMs = Date.parse(workspaceProfile.lastBackupAt);
    if (Number.isNaN(lastMs)) return true;
    return nowMs - lastMs > 7 * 24 * 60 * 60 * 1000;
  }, [
    documents.length,
    invoices.length,
    expenses.length,
    parties.length,
    workspaceProfile?.lastBackupAt,
    workspaceProfile?.backupReminderDismissedAt,
  ]);

  const dismissBackupReminder = useCallback(async () => {
    const now = new Date().toISOString();
    const current = workspaceProfile ?? {
      id: PROFILE_SETTING_ID,
      displayName: 'Local Workspace',
      aiConsentAccepted: false,
      createdAt: now,
    };
    const updated: WorkspaceProfile = {
      ...current,
      backupReminderDismissedAt: now,
      updatedAt: now,
    };
    await localDb.settings.put({
      id: PROFILE_SETTING_ID,
      settingKind: 'workspace_profile',
      updatedAt: now,
      data: updated,
    });
    setWorkspaceProfile(updated);
  }, [workspaceProfile]);

  const exportBackupZip = useCallback(async (): Promise<BackupManifest> => {
    const manifest = await exportWorkspaceBackupZip();
    const profileRow = await localDb.settings.get(PROFILE_SETTING_ID);
    if (profileRow && profileRow.settingKind === 'workspace_profile') {
      setWorkspaceProfile(profileRow.data as WorkspaceProfile);
    }
    if (activeOrg) {
      await logActivity({
        orgId: activeOrg.id,
        action: 'BACKUP_EXPORTED',
        entityType: 'backup',
        detail: `Exported ZIP backup (${manifest.counts.documents} files, ${manifest.counts.invoices} invoices)`,
      });
    }
    return manifest;
  }, [activeOrg, logActivity]);

  const restoreBackupZip = useCallback(
    async (file: File, mode: 'replace' | 'merge'): Promise<InspectedBackupResult> => {
      const result = await restoreWorkspaceBackupZip(file, mode);
      await reloadWorkspace();
      return result;
    },
    [reloadWorkspace]
  );

  // Real-time financial metrics computed strictly from stored records
  const metrics: DashboardMetrics = useMemo(() => {
    const activeInvoices = invoices.filter((i) => i.status !== 'cancelled');
    const salesDocs = activeInvoices.filter((i) => i.docKind === 'sales_invoice');
    const creditNotes = activeInvoices.filter((i) => i.docKind === 'credit_note');
    const purchaseBills = activeInvoices.filter((i) => i.docKind === 'purchase_bill');
    const debitNotes = activeInvoices.filter((i) => i.docKind === 'debit_note');

    const totalSalesValue = Number(
      (
        salesDocs.reduce((s, i) => s + i.totalAmount, 0) -
        creditNotes.reduce((s, i) => s + i.totalAmount, 0)
      ).toFixed(2)
    );

    const totalPurchaseValue = Number(
      (
        purchaseBills.reduce((s, i) => s + i.totalAmount, 0) -
        debitNotes.reduce((s, i) => s + i.totalAmount, 0)
      ).toFixed(2)
    );

    const outstandingReceivables = Number(
      salesDocs.reduce((s, i) => s + Math.max(0, i.totalAmount - i.amountPaid), 0).toFixed(2)
    );

    const outstandingPayables = Number(
      purchaseBills.reduce((s, i) => s + Math.max(0, i.totalAmount - i.amountPaid), 0).toFixed(2)
    );

    const outstandingInvoicesCount = activeInvoices.filter(
      (i) =>
        (i.docKind === 'sales_invoice' || i.docKind === 'purchase_bill') &&
        i.paymentStatus !== 'paid'
    ).length;

    const overdueInvoicesCount = activeInvoices.filter(
      (i) => i.paymentStatus === 'overdue'
    ).length;

    const totalExpenses = Number(expenses.reduce((s, e) => s + e.amount, 0).toFixed(2));

    const sumGst = (list: InvoiceRecord[]) =>
      list.reduce((s, i) => s + i.cgstAmount + i.sgstAmount + i.igstAmount, 0);

    const outputGst = Number((sumGst(salesDocs) - sumGst(creditNotes)).toFixed(2));
    const inputTaxCredit = Number(
      (
        sumGst(purchaseBills) -
        sumGst(debitNotes) +
        expenses.reduce((s, e) => s + e.gstIncluded, 0)
      ).toFixed(2)
    );
    const netGstPayable = Number((outputGst - inputTaxCredit).toFixed(2));

    const totalInvoicesCount = activeInvoices.length;
    const reconciledInvoicesCount = activeInvoices.filter((i) => i.reconciled).length;

    const latestRec = reconciliations[0];
    const reconciliationMatchRate =
      latestRec && latestRec.totalInternalRows > 0
        ? Math.round((latestRec.matchedCount / latestRec.totalInternalRows) * 100)
        : null;

    const lowStockCount = products.filter((p) => p.stockQuantity <= p.reorderLevel).length;
    const unmatchedBankTxCount = bankTransactions.filter((t) => t.matchStatus === 'unmatched').length;

    const monthMap = new Map<
      string,
      { sales: number; purchases: number; expenses: number; outputGst: number; inputGst: number }
    >();
    const ensureMonth = (ym: string) => {
      if (!ym || ym.length < 7) return null;
      const key = ym.slice(0, 7);
      if (!monthMap.has(key)) {
        monthMap.set(key, { sales: 0, purchases: 0, expenses: 0, outputGst: 0, inputGst: 0 });
      }
      return monthMap.get(key)!;
    };

    for (const inv of activeInvoices) {
      const bucket = ensureMonth(inv.invoiceDate);
      if (!bucket) continue;
      const gst = inv.cgstAmount + inv.sgstAmount + inv.igstAmount;
      if (inv.docKind === 'sales_invoice') {
        bucket.sales += inv.totalAmount;
        bucket.outputGst += gst;
      } else if (inv.docKind === 'credit_note') {
        bucket.sales -= inv.totalAmount;
        bucket.outputGst -= gst;
      } else if (inv.docKind === 'purchase_bill') {
        bucket.purchases += inv.totalAmount;
        bucket.inputGst += gst;
      } else if (inv.docKind === 'debit_note') {
        bucket.purchases -= inv.totalAmount;
        bucket.inputGst -= gst;
      }
    }

    for (const exp of expenses) {
      const bucket = ensureMonth(exp.date);
      if (!bucket) continue;
      bucket.expenses += exp.amount;
      bucket.inputGst += exp.gstIncluded;
    }

    const monthlyTrends = Array.from(monthMap.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([monthKey, val]) => {
        const [y, m] = monthKey.split('-');
        const label = new Date(Number(y), Number(m) - 1, 1).toLocaleDateString('en-IN', {
          month: 'short',
          year: '2-digit',
        });
        return {
          monthKey,
          label,
          sales: Number(val.sales.toFixed(2)),
          purchases: Number(val.purchases.toFixed(2)),
          expenses: Number(val.expenses.toFixed(2)),
          outputGst: Number(val.outputGst.toFixed(2)),
          inputGst: Number(val.inputGst.toFixed(2)),
        };
      });

    const catMap = new Map<string, number>();
    for (const exp of expenses) {
      catMap.set(exp.category, (catMap.get(exp.category) ?? 0) + exp.amount);
    }
    const expenseByCategory = Array.from(catMap.entries())
      .map(([category, amount]) => ({ category, amount: Number(amount.toFixed(2)) }))
      .sort((a, b) => b.amount - a.amount);

    return {
      totalReceivables: totalSalesValue,
      totalPayables: totalPurchaseValue,
      outstandingReceivables,
      outstandingPayables,
      outstandingInvoicesCount,
      overdueInvoicesCount,
      totalExpenses,
      totalSalesValue,
      totalPurchaseValue,
      outputGst,
      inputTaxCredit,
      netGstPayable,
      totalInvoicesCount,
      reconciledInvoicesCount,
      reconciliationMatchRate,
      lowStockCount,
      totalDocumentsCount: documents.length,
      unmatchedBankTxCount,
      monthlyTrends,
      expenseByCategory,
    };
  }, [invoices, expenses, reconciliations, products, documents.length, bankTransactions]);

  const value: FinanceContextValue = {
    workspaceReady,
    workspaceProfile,
    updateWorkspaceProfile,
    setAiConsentAccepted,

    activeModule,
    setActiveModule,
    globalSearchQuery,
    setGlobalSearchQuery,

    organisations,
    activeOrg,
    orgRole: 'admin',
    loadingWorkspace,
    createOrganisation,
    selectOrganisation,
    updateOrganisation,
    deleteOrganisation,

    parties,
    invoices,
    payments,
    expenses,
    products,
    stockMovements,
    bankTransactions,
    reconciliations,
    documents,
    activityLogs,
    metrics,

    backupReminderDue,
    dismissBackupReminder,
    exportBackupZip,
    restoreBackupZip,
    reloadWorkspace,
    checkDuplicateDocument,

    saveParty,
    archiveOrRestoreParty,
    deleteParty,
    saveInvoice,
    updateInvoiceReconciled,
    deleteInvoice,
    recordPayment,
    deletePayment,
    saveExpense,
    deleteExpense,
    saveProduct,
    deleteProduct,
    recordStockMovement,
    importBankTransactions,
    updateBankTransactionMatch,
    deleteBankTransaction,
    saveReconciliationRun,
    loadReconciliationItems,
    deleteReconciliationRun,
    createDocumentMetadata,
    updateDocumentMetadata,
    deleteDocumentRecord,
    wipeOrganisationData,
  };

  return <FinanceContext.Provider value={value}>{children}</FinanceContext.Provider>;
};

export function useFinance(): FinanceContextValue {
  const ctx = useContext(FinanceContext);
  if (!ctx) {
    throw new Error('useFinance must be used within a FinanceProvider.');
  }
  return ctx;
}
