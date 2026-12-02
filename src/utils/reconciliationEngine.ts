import * as XLSX from 'xlsx';
import {
  BankTransactionRecord,
  ExpenseRecord,
  InvoiceRecord,
  ReconciliationItem,
  RegisterRow,
} from '../types/finance';
import { formatINR } from './formatters';
import { generateSafeId } from './validation';

function normalizeKey(key: string): string {
  return key.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function findField(record: Record<string, unknown>, candidates: string[]): unknown {
  const map = new Map<string, unknown>();
  for (const [k, v] of Object.entries(record)) {
    map.set(normalizeKey(k), v);
  }
  for (const candidate of candidates) {
    const val = map.get(normalizeKey(candidate));
    if (val !== undefined && val !== null && String(val).trim() !== '') {
      return val;
    }
  }
  return undefined;
}

function parseNumber(val: unknown): number {
  if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
  if (typeof val === 'string') {
    const cleaned = val.replace(/[₹$,\s]/g, '');
    const num = Number(cleaned);
    return Number.isFinite(num) ? num : 0;
  }
  return 0;
}

function normalizeDateString(val: unknown): string {
  if (typeof val === 'number') {
    const parsed = XLSX.SSF.parse_date_code(val);
    if (parsed) {
      const m = String(parsed.m).padStart(2, '0');
      const d = String(parsed.d).padStart(2, '0');
      return `${parsed.y}-${m}-${d}`;
    }
  }
  const str = String(val ?? '').trim();
  if (!str) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) return str;

  const dmy = str.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (dmy) {
    return `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
  }

  const parsedDate = new Date(str);
  if (!Number.isNaN(parsedDate.getTime())) {
    return parsedDate.toISOString().slice(0, 10);
  }
  return str;
}

export async function parseRegisterFile(file: File): Promise<RegisterRow[]> {
  const buffer = await file.arrayBuffer();
  const workbook = XLSX.read(buffer, { type: 'array' });
  const firstSheetName = workbook.SheetNames[0];
  if (!firstSheetName) {
    throw new Error(`No worksheet found in ${file.name}.`);
  }
  const sheet = workbook.Sheets[firstSheetName];
  const rawRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '' });

  if (rawRows.length === 0) {
    throw new Error(`${file.name} appears empty or lacks column headers.`);
  }

  return rawRows
    .map((row, idx): RegisterRow => {
      const invoiceNumber = String(
        findField(row, ['invoice_number', 'invoiceno', 'invoicenumber', 'invno', 'billno', 'documentno']) ?? ''
      )
        .trim()
        .toUpperCase();

      const supplierName = String(
        findField(row, ['supplier_name', 'suppliername', 'vendor', 'partyname', 'supplier', 'counterparty']) ?? 'Unknown Party'
      ).trim();

      const supplierGstin = String(
        findField(row, ['supplier_gstin', 'suppliergstin', 'gstin', 'gstno', 'vendorgstin']) ?? ''
      )
        .trim()
        .toUpperCase();

      const invoiceDate = normalizeDateString(
        findField(row, ['invoice_date', 'invoicedate', 'date', 'billdate']) ?? ''
      );

      const taxableAmount = parseNumber(
        findField(row, ['taxable_amount', 'taxableamount', 'taxablevalue', 'taxable', 'baseamount']) ?? 0
      );

      let gstAmount = parseNumber(
        findField(row, ['gst_amount', 'gstamount', 'gst', 'totaltax', 'taxamount']) ?? 0
      );

      if (gstAmount === 0) {
        const cgst = parseNumber(findField(row, ['cgst', 'cgstamount']) ?? 0);
        const sgst = parseNumber(findField(row, ['sgst', 'sgstamount']) ?? 0);
        const igst = parseNumber(findField(row, ['igst', 'igstamount']) ?? 0);
        gstAmount = cgst + sgst + igst;
      }

      let totalAmount = parseNumber(
        findField(row, ['total_amount', 'totalamount', 'invoicevalue', 'total', 'amount', 'grandtotal']) ?? 0
      );

      if (totalAmount === 0 && (taxableAmount > 0 || gstAmount > 0)) {
        totalAmount = Number((taxableAmount + gstAmount).toFixed(2));
      }

      return {
        rowIndex: idx + 1,
        invoiceNumber,
        supplierName,
        supplierGstin,
        invoiceDate,
        taxableAmount: Number(taxableAmount.toFixed(2)),
        gstAmount: Number(gstAmount.toFixed(2)),
        totalAmount: Number(totalAmount.toFixed(2)),
      };
    })
    .filter((r) => r.invoiceNumber !== '' || r.totalAmount > 0);
}

export interface ParsedBankRow {
  date: string;
  description: string;
  reference: string;
  debit: number;
  credit: number;
  balance?: number;
}

export async function parseBankStatementFile(file: File): Promise<ParsedBankRow[]> {
  const buffer = await file.arrayBuffer();
  const workbook = XLSX.read(buffer, { type: 'array' });
  const firstSheetName = workbook.SheetNames[0];
  if (!firstSheetName) {
    throw new Error(`No worksheet found in ${file.name}.`);
  }
  const sheet = workbook.Sheets[firstSheetName];
  const rawRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '' });

  if (rawRows.length === 0) {
    throw new Error(`${file.name} appears empty or lacks column headers.`);
  }

  return rawRows
    .map((row): ParsedBankRow | null => {
      const date = normalizeDateString(
        findField(row, ['date', 'txndate', 'transactiondate', 'valuedate', 'postingdate']) ?? ''
      );
      const description = String(
        findField(row, ['description', 'narration', 'particulars', 'details', 'memo', 'remark']) ?? ''
      ).trim();
      const reference = String(
        findField(row, ['reference', 'refno', 'utr', 'chequeno', 'transactionid', 'invoiceno']) ?? ''
      ).trim();

      let debit = parseNumber(findField(row, ['debit', 'withdrawal', 'dr', 'paidout', 'outflow']) ?? 0);
      let credit = parseNumber(findField(row, ['credit', 'deposit', 'cr', 'received', 'inflow']) ?? 0);

      if (debit === 0 && credit === 0) {
        const signedAmount = parseNumber(findField(row, ['amount', 'value', 'txnamount']) ?? 0);
        const typeStr = String(findField(row, ['type', 'drcr', 'direction']) ?? '').toLowerCase();
        if (signedAmount < 0 || typeStr === 'dr' || typeStr === 'debit') {
          debit = Math.abs(signedAmount);
        } else if (signedAmount > 0) {
          credit = signedAmount;
        }
      }

      const balRaw = findField(row, ['balance', 'closingbalance', 'runningbalance']);
      const balance = balRaw !== undefined ? parseNumber(balRaw) : undefined;

      if (!date && !description && debit === 0 && credit === 0) {
        return null;
      }

      return {
        date: date || new Date().toISOString().slice(0, 10),
        description: (description || 'Bank Entry').slice(0, 300),
        reference: reference.slice(0, 120),
        debit: Number(debit.toFixed(2)),
        credit: Number(credit.toFixed(2)),
        balance: balance !== undefined ? Number(balance.toFixed(2)) : undefined,
      };
    })
    .filter((r): r is ParsedBankRow => r !== null);
}

function diffDays(dateA: string, dateB: string): number | null {
  if (!dateA || !dateB) return null;
  const a = new Date(`${dateA}T00:00:00`);
  const b = new Date(`${dateB}T00:00:00`);
  if (Number.isNaN(a.getTime()) || Number.isNaN(b.getTime())) return null;
  return Math.round(Math.abs(a.getTime() - b.getTime()) / (1000 * 60 * 60 * 24));
}

export interface ComputedReconciliationResult {
  totalInternalRows: number;
  totalReferenceRows: number;
  matchedCount: number;
  missingCount: number;
  duplicateCount: number;
  amountMismatchCount: number;
  gstMismatchCount: number;
  dateMismatchCount: number;
  items: ReconciliationItem[];
}

export function reconcileRegisters(
  internalRows: RegisterRow[],
  referenceRows: RegisterRow[],
  options: {
    amountTolerance?: number;
    dateWindowDays?: number;
  } = {}
): ComputedReconciliationResult {
  const amountTolerance = options.amountTolerance ?? 1.0;
  const dateWindowDays = options.dateWindowDays ?? 2;

  const items: ReconciliationItem[] = [];

  const internalGroups = new Map<string, RegisterRow[]>();
  for (const row of internalRows) {
    const key = row.invoiceNumber || `ROW-${row.rowIndex}`;
    const group = internalGroups.get(key) ?? [];
    group.push(row);
    internalGroups.set(key, group);
  }

  const referenceGroups = new Map<string, RegisterRow[]>();
  for (const row of referenceRows) {
    const key = row.invoiceNumber || `ROW-${row.rowIndex}`;
    const group = referenceGroups.get(key) ?? [];
    group.push(row);
    referenceGroups.set(key, group);
  }

  const allKeys = new Set<string>([...internalGroups.keys(), ...referenceGroups.keys()]);

  for (const key of allKeys) {
    const intList = internalGroups.get(key) ?? [];
    const refList = referenceGroups.get(key) ?? [];

    if (intList.length > 1 || refList.length > 1) {
      const primary = intList[0] ?? refList[0];
      const dupSource =
        intList.length > 1 && refList.length > 1
          ? `both registers (${intList.length}x in File A, ${refList.length}x in File B)`
          : intList.length > 1
          ? `Internal Register (${intList.length} occurrences)`
          : `Reference Register (${refList.length} occurrences)`;

      items.push({
        id: generateSafeId('rec-dup'),
        invoiceNumber: key,
        supplierName: primary.supplierName,
        supplierGstin: primary.supplierGstin,
        category: 'duplicate',
        internalRow: intList[0],
        referenceRow: refList[0],
        amountVariance:
          intList[0] && refList[0]
            ? Number((intList[0].totalAmount - refList[0].totalAmount).toFixed(2))
            : 0,
        gstVariance:
          intList[0] && refList[0]
            ? Number((intList[0].gstAmount - refList[0].gstAmount).toFixed(2))
            : 0,
        dateDiffDays:
          intList[0] && refList[0]
            ? diffDays(intList[0].invoiceDate, refList[0].invoiceDate)
            : null,
        explanation: `Duplicate invoice number ${key} detected in ${dupSource}. Review to prevent double booking or duplicate ITC claims.`,
      });
      continue;
    }

    const intRow = intList[0];
    const refRow = refList[0];

    if (intRow && !refRow) {
      items.push({
        id: generateSafeId('rec-miss-ref'),
        invoiceNumber: key,
        supplierName: intRow.supplierName,
        supplierGstin: intRow.supplierGstin,
        category: 'missing_in_reference',
        internalRow: intRow,
        amountVariance: intRow.totalAmount,
        gstVariance: intRow.gstAmount,
        dateDiffDays: null,
        explanation: `Present in File A for ${formatINR(intRow.totalAmount)} (GST ${formatINR(intRow.gstAmount)}), missing in File B.`,
      });
      continue;
    }

    if (!intRow && refRow) {
      items.push({
        id: generateSafeId('rec-miss-int'),
        invoiceNumber: key,
        supplierName: refRow.supplierName,
        supplierGstin: refRow.supplierGstin,
        category: 'missing_in_internal',
        referenceRow: refRow,
        amountVariance: -refRow.totalAmount,
        gstVariance: -refRow.gstAmount,
        dateDiffDays: null,
        explanation: `Present in File B for ${formatINR(refRow.totalAmount)} (GST ${formatINR(refRow.gstAmount)}), missing in File A.`,
      });
      continue;
    }

    const amountVariance = Number((intRow.totalAmount - refRow.totalAmount).toFixed(2));
    const gstVariance = Number((intRow.gstAmount - refRow.gstAmount).toFixed(2));
    const daysDiff = diffDays(intRow.invoiceDate, refRow.invoiceDate);
    const gstinMismatch =
      Boolean(intRow.supplierGstin && refRow.supplierGstin) &&
      intRow.supplierGstin !== refRow.supplierGstin;

    if (Math.abs(gstVariance) > amountTolerance) {
      items.push({
        id: generateSafeId('rec-gst'),
        invoiceNumber: key,
        supplierName: intRow.supplierName,
        supplierGstin: intRow.supplierGstin || refRow.supplierGstin,
        category: 'gst_mismatch',
        internalRow: intRow,
        referenceRow: refRow,
        amountVariance,
        gstVariance,
        dateDiffDays: daysDiff,
        explanation: `GST mismatch on ${key}: File A ${formatINR(intRow.gstAmount)} vs File B ${formatINR(refRow.gstAmount)} (Variance ${gstVariance >= 0 ? '+' : ''}${formatINR(gstVariance)}).`,
      });
      continue;
    }

    if (Math.abs(amountVariance) > amountTolerance || gstinMismatch) {
      const reasons: string[] = [];
      if (Math.abs(amountVariance) > amountTolerance) {
        reasons.push(
          `total differs (${formatINR(intRow.totalAmount)} vs ${formatINR(refRow.totalAmount)})`
        );
      }
      if (gstinMismatch) {
        reasons.push(`GSTIN differs (${intRow.supplierGstin} vs ${refRow.supplierGstin})`);
      }
      items.push({
        id: generateSafeId('rec-amt'),
        invoiceNumber: key,
        supplierName: intRow.supplierName,
        supplierGstin: intRow.supplierGstin || refRow.supplierGstin,
        category: 'amount_mismatch',
        internalRow: intRow,
        referenceRow: refRow,
        amountVariance,
        gstVariance,
        dateDiffDays: daysDiff,
        explanation: `Discrepancy on ${key}: ${reasons.join('; ')}.`,
      });
      continue;
    }

    if (daysDiff !== null && daysDiff > dateWindowDays) {
      items.push({
        id: generateSafeId('rec-date'),
        invoiceNumber: key,
        supplierName: intRow.supplierName,
        supplierGstin: intRow.supplierGstin || refRow.supplierGstin,
        category: 'date_mismatch',
        internalRow: intRow,
        referenceRow: refRow,
        amountVariance,
        gstVariance,
        dateDiffDays: daysDiff,
        explanation: `Amounts match (${formatINR(intRow.totalAmount)}), but dates differ by ${daysDiff} days (${intRow.invoiceDate} vs ${refRow.invoiceDate}).`,
      });
      continue;
    }

    items.push({
      id: generateSafeId('rec-match'),
      invoiceNumber: key,
      supplierName: intRow.supplierName,
      supplierGstin: intRow.supplierGstin || refRow.supplierGstin,
      category: 'matched',
      internalRow: intRow,
      referenceRow: refRow,
      amountVariance,
      gstVariance,
      dateDiffDays: daysDiff,
      explanation: `Verified exact match across invoice number, GST (${formatINR(intRow.gstAmount)}), and total (${formatINR(intRow.totalAmount)}).`,
    });
  }

  const priorityOrder: Record<ReconciliationItem['category'], number> = {
    duplicate: 1,
    gst_mismatch: 2,
    amount_mismatch: 3,
    missing_in_reference: 4,
    missing_in_internal: 5,
    date_mismatch: 6,
    matched: 7,
  };
  items.sort((a, b) => priorityOrder[a.category] - priorityOrder[b.category]);

  return {
    totalInternalRows: internalRows.length,
    totalReferenceRows: referenceRows.length,
    matchedCount: items.filter((i) => i.category === 'matched').length,
    missingCount: items.filter(
      (i) => i.category === 'missing_in_reference' || i.category === 'missing_in_internal'
    ).length,
    duplicateCount: items.filter((i) => i.category === 'duplicate').length,
    amountMismatchCount: items.filter((i) => i.category === 'amount_mismatch').length,
    gstMismatchCount: items.filter((i) => i.category === 'gst_mismatch').length,
    dateMismatchCount: items.filter((i) => i.category === 'date_mismatch').length,
    items,
  };
}

export function reconcileBankWithLedger(
  bankTransactions: BankTransactionRecord[],
  invoices: InvoiceRecord[],
  expenses: ExpenseRecord[],
  options: { amountTolerance?: number; dateWindowDays?: number } = {}
): ComputedReconciliationResult {
  const amountTolerance = options.amountTolerance ?? 1.0;
  const dateWindowDays = options.dateWindowDays ?? 5;

  // Build ledger entries from posted invoices + expenses
  const ledgerRows: RegisterRow[] = [
    ...invoices.map((inv, idx) => ({
      rowIndex: idx + 1,
      invoiceNumber: inv.invoiceNumber.toUpperCase(),
      supplierName: inv.partyName,
      supplierGstin: inv.supplierGstin ?? '',
      invoiceDate: inv.invoiceDate,
      taxableAmount: inv.taxableAmount,
      gstAmount: inv.cgstAmount + inv.sgstAmount + inv.igstAmount,
      totalAmount: inv.totalAmount,
    })),
    ...expenses.map((exp, idx) => ({
      rowIndex: invoices.length + idx + 1,
      invoiceNumber: `EXP-${exp.date.replace(/-/g, '')}-${idx + 1}`,
      supplierName: exp.vendor,
      supplierGstin: '',
      invoiceDate: exp.date,
      taxableAmount: Number((exp.amount - exp.gstIncluded).toFixed(2)),
      gstAmount: exp.gstIncluded,
      totalAmount: exp.amount,
    })),
  ];

  const items: ReconciliationItem[] = [];
  const usedLedgerIndices = new Set<number>();

  // Detect duplicate bank rows by (date + amount + description)
  const seenSig = new Map<string, number>();

  bankTransactions.forEach((tx, idx) => {
    const bankAmount = tx.credit > 0 ? tx.credit : tx.debit;
    const bankRow: RegisterRow = {
      rowIndex: idx + 1,
      invoiceNumber: tx.reference || `BANK-${idx + 1}`,
      supplierName: tx.description,
      supplierGstin: '',
      invoiceDate: tx.date,
      taxableAmount: bankAmount,
      gstAmount: 0,
      totalAmount: bankAmount,
    };

    const sig = `${tx.date}|${bankAmount.toFixed(2)}|${tx.description.toLowerCase().slice(0, 40)}`;
    const prevCount = seenSig.get(sig) ?? 0;
    seenSig.set(sig, prevCount + 1);
    if (prevCount >= 1) {
      items.push({
        id: generateSafeId('bank-dup'),
        invoiceNumber: bankRow.invoiceNumber,
        supplierName: tx.description,
        supplierGstin: '',
        category: 'duplicate',
        referenceRow: bankRow,
        amountVariance: 0,
        gstVariance: 0,
        dateDiffDays: null,
        explanation: `Duplicate bank transaction detected (${tx.date}, ${formatINR(bankAmount)}, "${tx.description}").`,
      });
      return;
    }

    // Find best matching ledger entry by reference/invoiceNumber or amount + date window
    let matchIdx = -1;
    let bestScore = -1;

    ledgerRows.forEach((lr, lIdx) => {
      if (usedLedgerIndices.has(lIdx)) return;
      const amtDiff = Math.abs(lr.totalAmount - bankAmount);
      const dDiff = diffDays(lr.invoiceDate, tx.date);
      const refMatch =
        Boolean(tx.reference && lr.invoiceNumber) &&
        (tx.reference ?? '').toUpperCase().includes(lr.invoiceNumber);

      if (refMatch && amtDiff <= amountTolerance) {
        bestScore = 100;
        matchIdx = lIdx;
      } else if (amtDiff <= amountTolerance && (dDiff === null || dDiff <= dateWindowDays)) {
        const score = 80 - (dDiff ?? 0);
        if (score > bestScore) {
          bestScore = score;
          matchIdx = lIdx;
        }
      } else if (refMatch && amtDiff > amountTolerance) {
        if (bestScore < 50) {
          bestScore = 50;
          matchIdx = lIdx;
        }
      }
    });

    if (matchIdx === -1) {
      items.push({
        id: generateSafeId('bank-unmatched'),
        invoiceNumber: bankRow.invoiceNumber,
        supplierName: tx.description,
        supplierGstin: '',
        category: 'missing_in_internal',
        referenceRow: bankRow,
        amountVariance: -bankAmount,
        gstVariance: 0,
        dateDiffDays: null,
        explanation: `Bank entry (${tx.date}, ${formatINR(bankAmount)}) has no matching invoice or expense record in LEDGERIQ.`,
      });
      return;
    }

    const matchedLedger = ledgerRows[matchIdx];
    usedLedgerIndices.add(matchIdx);
    const amtVar = Number((matchedLedger.totalAmount - bankAmount).toFixed(2));
    const dDiff = diffDays(matchedLedger.invoiceDate, tx.date);

    if (Math.abs(amtVar) > amountTolerance) {
      items.push({
        id: generateSafeId('bank-amt'),
        invoiceNumber: matchedLedger.invoiceNumber,
        supplierName: matchedLedger.supplierName,
        supplierGstin: matchedLedger.supplierGstin,
        category: 'amount_mismatch',
        internalRow: matchedLedger,
        referenceRow: bankRow,
        amountVariance: amtVar,
        gstVariance: 0,
        dateDiffDays: dDiff,
        explanation: `Reference ${matchedLedger.invoiceNumber} matches, but ledger amount ${formatINR(matchedLedger.totalAmount)} differs from bank ${formatINR(bankAmount)}.`,
      });
    } else if (dDiff !== null && dDiff > dateWindowDays) {
      items.push({
        id: generateSafeId('bank-date'),
        invoiceNumber: matchedLedger.invoiceNumber,
        supplierName: matchedLedger.supplierName,
        supplierGstin: matchedLedger.supplierGstin,
        category: 'date_mismatch',
        internalRow: matchedLedger,
        referenceRow: bankRow,
        amountVariance: amtVar,
        gstVariance: 0,
        dateDiffDays: dDiff,
        explanation: `Amount matches (${formatINR(bankAmount)}), but bank posting date differs by ${dDiff} days.`,
      });
    } else {
      items.push({
        id: generateSafeId('bank-match'),
        invoiceNumber: matchedLedger.invoiceNumber,
        supplierName: matchedLedger.supplierName,
        supplierGstin: matchedLedger.supplierGstin,
        category: 'matched',
        internalRow: matchedLedger,
        referenceRow: bankRow,
        amountVariance: amtVar,
        gstVariance: 0,
        dateDiffDays: dDiff,
        explanation: `Matched bank transaction (${tx.date}) with ledger entry ${matchedLedger.invoiceNumber} (${formatINR(bankAmount)}).`,
      });
    }
  });

  // Remaining unmatched ledger rows
  ledgerRows.forEach((lr, idx) => {
    if (usedLedgerIndices.has(idx)) return;
    items.push({
      id: generateSafeId('ledger-unmatched'),
      invoiceNumber: lr.invoiceNumber,
      supplierName: lr.supplierName,
      supplierGstin: lr.supplierGstin,
      category: 'missing_in_reference',
      internalRow: lr,
      amountVariance: lr.totalAmount,
      gstVariance: lr.gstAmount,
      dateDiffDays: null,
      explanation: `Ledger record ${lr.invoiceNumber} (${formatINR(lr.totalAmount)}) is not yet matched to an imported bank transaction.`,
    });
  });

  const priorityOrder: Record<ReconciliationItem['category'], number> = {
    duplicate: 1,
    gst_mismatch: 2,
    amount_mismatch: 3,
    missing_in_reference: 4,
    missing_in_internal: 5,
    date_mismatch: 6,
    matched: 7,
  };
  items.sort((a, b) => priorityOrder[a.category] - priorityOrder[b.category]);

  return {
    totalInternalRows: ledgerRows.length,
    totalReferenceRows: bankTransactions.length,
    matchedCount: items.filter((i) => i.category === 'matched').length,
    missingCount: items.filter(
      (i) => i.category === 'missing_in_reference' || i.category === 'missing_in_internal'
    ).length,
    duplicateCount: items.filter((i) => i.category === 'duplicate').length,
    amountMismatchCount: items.filter((i) => i.category === 'amount_mismatch').length,
    gstMismatchCount: items.filter((i) => i.category === 'gst_mismatch').length,
    dateMismatchCount: items.filter((i) => i.category === 'date_mismatch').length,
    items,
  };
}
