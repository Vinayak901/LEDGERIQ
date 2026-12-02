import {
  ConfidenceLevel,
  ExtractedInvoiceDraft,
  InvoiceLineItem,
} from '../types/finance';
import {
  GSTIN_REGEX,
  PAN_REGEX,
  extractPanFromGstin,
  generateSafeId,
} from './validation';

const MONTH_MAP: Record<string, string> = {
  jan: '01',
  january: '01',
  feb: '02',
  february: '02',
  mar: '03',
  march: '03',
  apr: '04',
  april: '04',
  may: '05',
  jun: '06',
  june: '06',
  jul: '07',
  july: '07',
  aug: '08',
  august: '08',
  sep: '09',
  sept: '09',
  september: '09',
  oct: '10',
  october: '10',
  nov: '11',
  november: '11',
  dec: '12',
  december: '12',
};

const KNOWN_UNITS_REGEX = /\b(MTS?|KGS?|TONS?|NOS|PCS|BAGS?|LTRS?|BOX(?:ES)?|SETS?|UNITS?|SQM|MTRS?|EA)\b/i;

export function hasMeaningfulPdfText(rawText: string): boolean {
  if (!rawText || !rawText.trim()) return false;
  const alnumOnly = rawText.replace(/[^A-Za-z0-9]/g, '');
  if (alnumOnly.length < 50) return false;
  const tokens = rawText.match(/[A-Za-z0-9]{2,}/g) || [];
  return tokens.length >= 8;
}

export function parseCurrencyNumber(
  raw: string | number | null | undefined,
  decimals = 2
): number | null {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? Number(raw.toFixed(decimals)) : null;
  }
  if (!raw) return null;
  const cleaned = String(raw)
    .replace(/[₹$,\s]/g, '')
    .replace(/(INR|Rs\.?)/gi, '');
  if (!cleaned || !/^-?\d+(\.\d+)?$/.test(cleaned)) return null;
  const num = Number(cleaned);
  return Number.isFinite(num) ? Number(num.toFixed(decimals)) : null;
}

export function normalizeParsedDate(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;

  const ymd = trimmed.match(/\b(\d{4})[./-](\d{1,2})[./-](\d{1,2})\b/);
  if (ymd) {
    const year = ymd[1];
    const month = ymd[2].padStart(2, '0');
    const day = ymd[3].padStart(2, '0');
    const mNum = Number(month);
    const dNum = Number(day);
    if (mNum >= 1 && mNum <= 12 && dNum >= 1 && dNum <= 31) {
      return `${year}-${month}-${day}`;
    }
  }

  const dmy = trimmed.match(/\b(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})\b/);
  if (dmy) {
    const day = dmy[1].padStart(2, '0');
    const month = dmy[2].padStart(2, '0');
    const year = dmy[3].length === 2 ? `20${dmy[3]}` : dmy[3];
    const mNum = Number(month);
    const dNum = Number(day);
    if (mNum >= 1 && mNum <= 12 && dNum >= 1 && dNum <= 31) {
      return `${year}-${month}-${day}`;
    }
  }

  const namedMonth = trimmed.match(/\b(\d{1,2})[\s,-]+([A-Za-z]{3,9})[\s,-]+(\d{2,4})\b/);
  if (namedMonth) {
    const day = namedMonth[1].padStart(2, '0');
    const mKey = namedMonth[2].toLowerCase();
    const month = MONTH_MAP[mKey];
    const year = namedMonth[3].length === 2 ? `20${namedMonth[3]}` : namedMonth[3];
    if (month) {
      return `${year}-${month}-${day}`;
    }
  }

  return null;
}

function extractMonetaryValuesFromLine(line: string): number[] {
  // Remove percentage expressions like "18%", "9.00 %", "@ 18%" so GST rates are not confused with tax amounts
  const withoutRates = line
    .replace(/@?\s*\d+(?:\.\d+)?\s*%/g, ' ')
    .replace(/@\s*\d+(?:\.\d+)?\b/g, ' ');

  const matches = withoutRates.match(
    /(?:₹|Rs\.?|INR)?\s*([0-9]{1,3}(?:,[0-9]{2,3})+(?:\.[0-9]{1,4})?|[0-9]+(?:\.[0-9]{1,4})?)/gi
  );
  if (!matches) return [];
  const results: number[] = [];
  for (const m of matches) {
    const val = parseCurrencyNumber(m);
    if (val !== null) results.push(val);
  }
  return results;
}

function extractAmountNearLabel(
  lines: string[],
  labelPatterns: RegExp[],
  excludePattern?: RegExp
): number | null {
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (excludePattern && excludePattern.test(line)) continue;
    for (const pattern of labelPatterns) {
      const m = line.match(pattern);
      if (!m || m.index === undefined) continue;
      // Search specifically from the matched label onward so earlier/later columns on the same row do not collide
      const afterLabel = line.slice(m.index + m[0].length);
      const afterVals = extractMonetaryValuesFromLine(afterLabel);
      if (afterVals.length > 0) {
        return afterVals[0];
      }
      // Check immediate next line if value wrapped onto next line
      if (i + 1 < lines.length) {
        const nextVals = extractMonetaryValuesFromLine(lines[i + 1]);
        if (nextVals.length > 0 && nextVals.length <= 2) {
          return nextVals[nextVals.length - 1];
        }
      }
    }
  }
  return null;
}

function extractSectionBlock(lines: string[], headerRegex: RegExp, maxLines = 4): string | null {
  const idx = lines.findIndex((l) => headerRegex.test(l));
  if (idx < 0) return null;
  const collected: string[] = [];
  const firstLine = lines[idx]
    .replace(headerRegex, '')
    .replace(/^[\s:/|-]*(?:billed\s*to|bill\s*to|ship\s*to|consignee|recipient|details|name|address)?[\s:/|-]*/i, '')
    .trim();
  if (firstLine && !/^(?:to|details|name|address)$/i.test(firstLine)) {
    collected.push(firstLine);
  }
  for (let i = idx + 1; i < Math.min(lines.length, idx + 1 + maxLines); i++) {
    const next = lines[i].trim();
    if (!next) break;
    if (
      /^(invoice\s*(?:no|number|#)|tax\s*invoice|document\s*(?:no|#)|bill\s*to|billed\s*to|ship\s*to|buyer|consignee|supplier|seller|gstin|pan\b|date|sl\.?\s*no|item|description|hsn)/i.test(
        next
      )
    ) {
      break;
    }
    collected.push(next);
  }
  return collected.length > 0 ? collected.join(', ') : null;
}

function parsePdfLineItems(lines: string[], fullText: string): InvoiceLineItem[] {
  const items: InvoiceLineItem[] = [];
  const hsnPattern = /\b([0-9]{4,8})\b/;
  const hasIgstDocument = /\bigst\b|\bintegrated\s*tax\b/i.test(fullText);

  const headerIdx = lines.findIndex(
    (l) =>
      /(description|item|particulars|service|goods|product|material)/i.test(l) &&
      /(qty|quantity|rate|amount|taxable|hsn|sac|value|total|unit|uom)/i.test(l)
  );
  const start = headerIdx >= 0 ? headerIdx + 1 : 0;

  for (let i = start; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    if (
      /^(sub\s*total|taxable\s*(?:amount|value)|total\s*tax|cgst|sgst|igst|compensation\s*cess|grand\s*total|invoice\s*total|total\s*invoice\s*value|amount\s*(?:chargeable\s*)?in\s*words|bank\s*details|authorized\s*signatory|declaration)/i.test(
        line
      )
    ) {
      if (items.length > 0) break;
      continue;
    }

    const numTokens = line.match(
      /[0-9]{1,3}(?:,[0-9]{2,3})+(?:\.[0-9]{1,4})?|[0-9]+(?:\.[0-9]{1,4})?/g
    );
    if (!numTokens || numTokens.length < 2) continue;

    const cleanedLine = line.replace(/^\d+[.)]\s*/, '');
    const firstNumericMatch = cleanedLine.match(
      /\s+(?:\d{4,8}\s+|\d+(?:\.\d{1,4})?\s+(?:[A-Za-z]{1,6}\s+)?[₹RsINR0-9])/i
    );
    if (!firstNumericMatch || firstNumericMatch.index === undefined || firstNumericMatch.index < 2) {
      continue;
    }

    const description = cleanedLine.slice(0, firstNumericMatch.index).trim();
    if (!description || /^(total|gst|tax|invoice|date|gstin|pan|state|page)/i.test(description)) {
      continue;
    }

    const tail = cleanedLine.slice(firstNumericMatch.index);
    const hsnMatch = tail.match(hsnPattern);
    const hsnSacCode =
      hsnMatch &&
      hsnMatch[1].length >= 4 &&
      hsnMatch[1].length <= 8 &&
      !tail.includes(`${hsnMatch[1]}.`)
        ? hsnMatch[1]
        : undefined;

    const unitMatch = tail.match(KNOWN_UNITS_REGEX);
    const unit = unitMatch ? unitMatch[1].toUpperCase() : undefined;

    // Preserve up to 3 decimals for quantities and extract monetary values
    const rawNumericTokens =
      tail
        .replace(/@?\s*\d+(?:\.\d+)?\s*%/g, ' ')
        .match(/[0-9]{1,3}(?:,[0-9]{2,3})+(?:\.[0-9]{1,4})?|[0-9]+(?:\.[0-9]{1,4})?/g) || [];

    const nums = rawNumericTokens
      .filter((tok) => tok !== hsnSacCode)
      .map((tok, idx) => parseCurrencyNumber(tok, idx === 0 ? 3 : 2) ?? 0);

    if (nums.length === 0) continue;

    let quantity = 1;
    let unitPrice: number | undefined;
    let taxableValue = 0;
    let cgstAmount = 0;
    let sgstAmount = 0;
    let igstAmount = 0;
    let cessAmount = 0;
    let totalAmount = 0;

    if (nums.length === 1) {
      taxableValue = nums[0];
      totalAmount = nums[0];
    } else if (nums.length === 2) {
      quantity = nums[0] > 0 && nums[0] < 100000 ? nums[0] : 1;
      taxableValue = nums[1];
      totalAmount = nums[1];
    } else if (nums.length === 3) {
      quantity = nums[0] > 0 && nums[0] < 100000 ? nums[0] : 1;
      unitPrice = nums[1];
      taxableValue = nums[2];
      totalAmount = nums[2];
    } else if (nums.length === 4) {
      quantity = nums[0] > 0 && nums[0] < 100000 ? nums[0] : 1;
      unitPrice = nums[1];
      taxableValue = nums[2];
      totalAmount = nums[3];
    } else if (nums.length === 5) {
      // e.g. qty, rate, taxable, igst (or single gst), total
      quantity = nums[0] > 0 && nums[0] < 100000 ? nums[0] : 1;
      unitPrice = nums[1];
      taxableValue = nums[2];
      totalAmount = nums[4];
      const tax = nums[3];
      if (hasIgstDocument || Math.abs(taxableValue + tax - totalAmount) < 2) {
        igstAmount = tax;
      } else {
        cgstAmount = Number((tax / 2).toFixed(2));
        sgstAmount = Number((tax - cgstAmount).toFixed(2));
      }
    } else if (nums.length === 6) {
      // e.g. qty, rate, taxable, cgst, sgst, total  OR qty, rate, taxable, igst, cess, total
      quantity = nums[0] > 0 && nums[0] < 100000 ? nums[0] : 1;
      unitPrice = nums[1];
      taxableValue = nums[2];
      totalAmount = nums[5];
      if (hasIgstDocument && Math.abs(nums[2] + nums[3] + nums[4] - totalAmount) <= 2) {
        igstAmount = nums[3];
        cessAmount = nums[4];
      } else {
        cgstAmount = nums[3];
        sgstAmount = nums[4];
      }
    } else {
      // 7+ numbers: qty, rate, taxable, cgst, sgst, igst, [cess], total
      quantity = nums[0] > 0 && nums[0] < 100000 ? nums[0] : 1;
      unitPrice = nums[1];
      taxableValue = nums[2];
      cgstAmount = nums[3];
      sgstAmount = nums[4];
      igstAmount = nums[5];
      totalAmount = nums[nums.length - 1];
      if (nums.length >= 8) {
        cessAmount = nums[6];
      }
    }

    if (totalAmount <= 0 && taxableValue <= 0) continue;

    items.push({
      id: generateSafeId('li'),
      description: description.slice(0, 180),
      hsnSacCode,
      quantity: Number(quantity.toFixed(3)),
      unit,
      unitPrice,
      taxableValue: Number(taxableValue.toFixed(2)),
      cgstAmount: Number(cgstAmount.toFixed(2)),
      sgstAmount: Number(sgstAmount.toFixed(2)),
      igstAmount: Number(igstAmount.toFixed(2)),
      cessAmount: cessAmount > 0 ? Number(cessAmount.toFixed(2)) : undefined,
      totalAmount: Number(totalAmount.toFixed(2)),
    });
  }

  return items;
}

export function validateExtractedArithmetic(draft: {
  taxableAmount: number | null;
  cgstAmount: number | null;
  sgstAmount: number | null;
  igstAmount: number | null;
  cessAmount?: number | null;
  totalAmount: number | null;
}): {
  arithmeticValid: boolean | null;
  expectedTotal: number | null;
  arithmeticDifference: number | null;
} {
  if (draft.taxableAmount === null || draft.totalAmount === null) {
    return {
      arithmeticValid: null,
      expectedTotal: null,
      arithmeticDifference: null,
    };
  }
  const expectedTotal = Number(
    (
      draft.taxableAmount +
      (draft.cgstAmount ?? 0) +
      (draft.sgstAmount ?? 0) +
      (draft.igstAmount ?? 0) +
      (draft.cessAmount ?? 0)
    ).toFixed(2)
  );
  const diff = Number((draft.totalAmount - expectedTotal).toFixed(2));
  return {
    arithmeticValid: Math.abs(diff) <= 1.0,
    expectedTotal,
    arithmeticDifference: diff,
  };
}

function extractInvoiceNumberWithPriority(lines: string[]): {
  invoiceNumber: string | null;
  usedDocumentNumberFallback: boolean;
} {
  const noiseWords = /^(DATE|GSTIN|AMOUNT|TAX|PAGE|ORIGINAL|DUPLICATE|NUMBER|VALUE|TOTAL|YES|NO|NA|NIL)$/i;

  const tryMatchPattern = (pattern: RegExp): string | null => {
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      // Skip IRN / E-Way Bill / PO / Challan lines when looking for Invoice No
      if (/\b(?:e-?way\s*bill|irn\s*no|challan\s*no|lr\s*no|po\s*no)\b/i.test(line) && !/invoice\s*(?:no|number|#)/i.test(line)) {
        continue;
      }
      const m = line.match(pattern);
      if (m && m[1]) {
        const candidate = m[1].trim().replace(/[,.;]+$/, '').toUpperCase();
        if (candidate.length >= 3 && candidate.length <= 40 && !noiseWords.test(candidate)) {
          return candidate;
        }
      }
      // Support label on line i and value on line i+1
      const labelOnlyPattern = new RegExp(pattern.source.replace(/\\s\*\[.*$/, ''), 'i');
      if (labelOnlyPattern.test(line) && /[:\-]\s*$/.test(line) && i + 1 < lines.length) {
        const nextTok = lines[i + 1].trim().split(/\s+/)[0]?.replace(/[,.;]+$/, '').toUpperCase();
        if (
          nextTok &&
          /^[A-Z0-9/_-]{3,40}$/.test(nextTok) &&
          !noiseWords.test(nextTok)
        ) {
          return nextTok;
        }
      }
    }
    return null;
  };

  // Tier 1: Explicit Tax Invoice No / Invoice No / Inv No
  const tier1 = tryMatchPattern(
    /(?:tax\s+invoice\s*(?:no\.?|number|#)|invoice\s*(?:no\.?|number|#)|inv\.?\s*(?:no\.?|number|#))\s*[:.\-]?\s*([A-Z0-9][A-Z0-9/_-]{2,39})/i
  );
  if (tier1) return { invoiceNumber: tier1, usedDocumentNumberFallback: false };

  // Tier 2: Bill No
  const tier2 = tryMatchPattern(
    /(?:bill\s*(?:no\.?|number|#))\s*[:.\-]?\s*([A-Z0-9][A-Z0-9/_-]{2,39})/i
  );
  if (tier2) return { invoiceNumber: tier2, usedDocumentNumberFallback: false };

  // Tier 3: Fallback to Document No only when Invoice No is genuinely absent
  const tier3 = tryMatchPattern(
    /(?:document\s*(?:no\.?|number|#)|doc\.?\s*(?:no\.?|#))\s*[:.\-]?\s*([A-Z0-9][A-Z0-9/_-]{2,39})/i
  );
  if (tier3) return { invoiceNumber: tier3, usedDocumentNumberFallback: true };

  return { invoiceNumber: null, usedDocumentNumberFallback: false };
}

export function parseInvoiceTextToDraft(rawText: string): ExtractedInvoiceDraft {
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter(Boolean);

  const uncertaintyNotes: string[] = [];
  const confidence: Record<string, ConfidenceLevel> = {};

  if (lines.length === 0) {
    return {
      invoiceNumber: null,
      invoiceDate: null,
      dueDate: null,
      supplierName: null,
      supplierDetails: null,
      supplierGstin: null,
      supplierPan: null,
      buyerName: null,
      buyerDetails: null,
      buyerGstin: null,
      buyerPan: null,
      placeOfSupply: null,
      hsnSacCode: null,
      lineItems: [],
      taxableAmount: null,
      cgstAmount: null,
      sgstAmount: null,
      igstAmount: null,
      cessAmount: null,
      totalAmount: null,
      amountInWords: null,
      reverseCharge: null,
      confidence: {
        invoiceNumber: 'missing',
        invoiceDate: 'missing',
        partyName: 'missing',
        totalAmount: 'missing',
      },
      uncertaintyNotes: [
        'No readable text could be extracted from this document. Verify the fields below before saving.',
      ],
      rawText,
    };
  }

  // GSTINs & PANs in document order
  const gstinMatches = Array.from(
    new Set(
      (
        rawText.toUpperCase().match(/\b[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]\b/g) || []
      ).filter((g) => GSTIN_REGEX.test(g))
    )
  );

  const panMatches = Array.from(
    new Set(
      (rawText.toUpperCase().match(/\b[A-Z]{5}[0-9]{4}[A-Z]\b/g) || []).filter((p) =>
        PAN_REGEX.test(p)
      )
    )
  );

  // Invoice Number (strict priority: Invoice No > Bill No > Document No)
  const { invoiceNumber, usedDocumentNumberFallback } = extractInvoiceNumberWithPriority(lines);
  confidence.invoiceNumber = invoiceNumber
    ? usedDocumentNumberFallback
      ? 'low'
      : 'high'
    : 'missing';
  if (!invoiceNumber) {
    uncertaintyNotes.push('Invoice number could not be reliably detected.');
  } else if (usedDocumentNumberFallback) {
    uncertaintyNotes.push('Used Document No. as fallback because an explicit Invoice No. label was not found.');
  }

  // Invoice Date & Due Date
  let invoiceDate: string | null = null;
  let dueDate: string | null = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (
      !invoiceDate &&
      /(?:tax\s*invoice\s*date|invoice\s*date|inv\.?\s*date|bill\s*date|date\s*of\s*issue|dated)\b/i.test(
        line
      )
    ) {
      invoiceDate =
        normalizeParsedDate(line) ?? (i + 1 < lines.length ? normalizeParsedDate(lines[i + 1]) : null);
    }
    if (!dueDate && /(?:due\s*date|payment\s*due)\b/i.test(line)) {
      dueDate =
        normalizeParsedDate(line) ?? (i + 1 < lines.length ? normalizeParsedDate(lines[i + 1]) : null);
    }
  }
  if (!invoiceDate) {
    for (const line of lines.slice(0, 25)) {
      if (/\b(?:e-?way|lr|po|order)\s*date\b/i.test(line)) continue;
      const candidate = normalizeParsedDate(line);
      if (candidate) {
        invoiceDate = candidate;
        break;
      }
    }
  }
  confidence.invoiceDate = invoiceDate ? 'high' : 'missing';
  confidence.dueDate = dueDate ? 'medium' : 'missing';
  if (!invoiceDate) {
    uncertaintyNotes.push('Invoice date was not found; defaulted to today in the review form.');
  }

  // Supplier & Buyer details
  let supplierDetails = extractSectionBlock(
    lines,
    /^(?:supplier|seller|consignor|from|billed\s*by|vendor)\s*(?:details|name)?/i,
    4
  );
  let buyerDetails = extractSectionBlock(
    lines,
    /^(?:buyer|bill\s*to|billed\s*to|consignee|customer|recipient|ship\s*to|name\s*&\s*address\s*of\s*recipient)\s*(?:details|name)?/i,
    4
  );

  let supplierName: string | null = null;
  if (supplierDetails) {
    supplierName = supplierDetails.split(',')[0].trim() || null;
  } else {
    const headerIdx = lines.findIndex(
      (l) =>
        l.length >= 4 &&
        l.length <= 95 &&
        !/^(tax\s*invoice|invoice|original|duplicate|triplicate|gstin|pan\b|date|page|e-?way|irn|document)/i.test(
          l
        )
    );
    if (headerIdx >= 0) {
      supplierName = lines[headerIdx];
      const addrLines: string[] = [lines[headerIdx]];
      for (let i = headerIdx + 1; i < Math.min(lines.length, headerIdx + 4); i++) {
        if (/^(gstin|pan\b|invoice|document|buyer|bill\s*to|billed\s*to|consignee|date)/i.test(lines[i])) {
          break;
        }
        addrLines.push(lines[i]);
      }
      supplierDetails = addrLines.join(', ');
    }
  }

  let buyerName: string | null = null;
  if (buyerDetails) {
    buyerName = buyerDetails.split(',')[0].trim() || null;
  }

  const supplierGstin =
    lines
      .find((l) => /(supplier|seller|consignor|from|our|vendor).*gstin/i.test(l))
      ?.toUpperCase()
      .match(/\b[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]\b/)?.[0] ||
    gstinMatches[0] ||
    null;

  const buyerGstin =
    lines
      .find((l) => /(buyer|bill\s*to|billed\s*to|consignee|customer|recipient).*gstin/i.test(l))
      ?.toUpperCase()
      .match(/\b[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]\b/)?.[0] ||
    gstinMatches.find((g) => g !== supplierGstin) ||
    null;

  const explicitSupplierPan =
    lines
      .find((l) => /(supplier|seller|consignor|from|our|vendor).*pan\b/i.test(l))
      ?.toUpperCase()
      .match(/\b[A-Z]{5}[0-9]{4}[A-Z]\b/)?.[0] || null;

  const explicitBuyerPan =
    lines
      .find((l) => /(buyer|bill\s*to|billed\s*to|consignee|customer|recipient).*pan\b/i.test(l))
      ?.toUpperCase()
      .match(/\b[A-Z]{5}[0-9]{4}[A-Z]\b/)?.[0] || null;

  const supplierPan =
    explicitSupplierPan || extractPanFromGstin(supplierGstin) || panMatches[0] || null;
  const buyerPan =
    explicitBuyerPan ||
    extractPanFromGstin(buyerGstin) ||
    panMatches.find((p) => p !== supplierPan) ||
    null;

  confidence.partyName = supplierName ? 'medium' : 'missing';
  confidence.supplierGstin = supplierGstin ? 'high' : 'missing';
  confidence.buyerGstin = buyerGstin ? 'high' : 'missing';

  // Place of supply & HSN/SAC
  let placeOfSupply: string | null = null;
  for (const line of lines) {
    const m = line.match(/place\s*of\s*supply\s*[:.\-]?\s*([A-Za-z0-9\s(),/-]{2,50})/i);
    if (m && m[1]) {
      placeOfSupply = m[1].trim();
      break;
    }
  }

  let hsnSacCode: string | null = null;
  for (const line of lines) {
    const m = line.match(/(?:hsn|sac)\s*(?:code|no)?\s*[:.\-]?\s*([0-9]{4,8})/i);
    if (m && m[1]) {
      hsnSacCode = m[1];
      break;
    }
  }

  const lineItems = parsePdfLineItems(lines, rawText);
  if (!hsnSacCode && lineItems.length > 0) {
    hsnSacCode = lineItems.find((li) => li.hsnSacCode)?.hsnSacCode ?? null;
  }

  let taxableAmount = extractAmountNearLabel(lines, [
    /\btaxable\s*(?:value|amount|total)\b/i,
    /\bassessable\s*value\b/i,
    /\bsub\s*total\b/i,
    /\btotal\s*before\s*tax\b/i,
  ]);
  let cgstAmount = extractAmountNearLabel(lines, [/\bcgst\b/i, /\bcentral\s*tax\b/i]);
  let sgstAmount = extractAmountNearLabel(lines, [
    /\bsgst\b/i,
    /\butgst\b/i,
    /\bstate\s*tax\b/i,
  ]);
  let igstAmount = extractAmountNearLabel(lines, [/\bigst\b/i, /\bintegrated\s*tax\b/i]);
  let cessAmount = extractAmountNearLabel(lines, [
    /\bcompensation\s*cess\b/i,
    /\bgst\s*cess\b/i,
    /\bcomp\.?\s*cess\b/i,
    /\bcess\s*(?:amount|payable|@|:)/i,
  ]);
  let totalAmount = extractAmountNearLabel(
    lines,
    [
      /\bgrand\s*total\b/i,
      /\btotal\s*invoice\s*value\b/i,
      /\binvoice\s*total\b/i,
      /\bnet\s*(?:payable|amount)\b/i,
      /\brounded\s*total\b/i,
      /\btotal\s*amount\b/i,
    ],
    /\btaxable\s*(?:value|amount)\b/i
  );

  // Amount in words
  let amountInWords: string | null = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const m = line.match(
      /(?:amount\s*chargeable\s*\(?in\s*words\)?|total\s*(?:invoice\s*)?amount\s*\(?in\s*words\)?|amount\s*\(?in\s*words\)?)\s*[:.\-]?\s*(.+)?/i
    );
    if (m) {
      const candidate = (m[1] || '').trim() || (i + 1 < lines.length ? lines[i + 1].trim() : '');
      if (
        candidate &&
        candidate.length >= 6 &&
        /[A-Za-z]{3,}\s+[A-Za-z]{3,}/.test(candidate) &&
        !/^\d+[.)]\s/.test(candidate)
      ) {
        amountInWords = candidate.slice(0, 280);
        break;
      }
    }
  }
  if (!amountInWords) {
    const wordsLine = lines.find((l) =>
      /^(?:INR|Rupees|Rs\.?)\s+[A-Za-z\s,&-]+\bOnly\b/i.test(l)
    );
    if (wordsLine) amountInWords = wordsLine.slice(0, 280);
  }

  // Reverse charge status
  let reverseCharge: 'Yes' | 'No' | null = null;
  for (const line of lines) {
    const m = line.match(
      /(?:tax\s*payable\s*on\s*reverse\s*charge|reverse\s*charge(?:\s*mechanism)?|rcm)\s*[:.\-]?\s*(yes|no|y|n)\b/i
    );
    if (m && m[1]) {
      reverseCharge = /^y/i.test(m[1]) ? 'Yes' : 'No';
      break;
    }
  }

  if (lineItems.length > 0) {
    if (taxableAmount === null) {
      taxableAmount = Number(lineItems.reduce((s, li) => s + li.taxableValue, 0).toFixed(2));
    }
    if (cgstAmount === null) {
      const sum = lineItems.reduce((s, li) => s + li.cgstAmount, 0);
      if (sum > 0) cgstAmount = Number(sum.toFixed(2));
    }
    if (sgstAmount === null) {
      const sum = lineItems.reduce((s, li) => s + li.sgstAmount, 0);
      if (sum > 0) sgstAmount = Number(sum.toFixed(2));
    }
    if (igstAmount === null) {
      const sum = lineItems.reduce((s, li) => s + li.igstAmount, 0);
      if (sum > 0) igstAmount = Number(sum.toFixed(2));
    }
    if (cessAmount === null) {
      const sum = lineItems.reduce((s, li) => s + (li.cessAmount ?? 0), 0);
      if (sum > 0) cessAmount = Number(sum.toFixed(2));
    }
    if (totalAmount === null) {
      totalAmount = Number(lineItems.reduce((s, li) => s + li.totalAmount, 0).toFixed(2));
    }
  }

  if (totalAmount !== null && taxableAmount === null) {
    const taxSum =
      (cgstAmount ?? 0) + (sgstAmount ?? 0) + (igstAmount ?? 0) + (cessAmount ?? 0);
    if (taxSum > 0 && totalAmount >= taxSum) {
      taxableAmount = Number((totalAmount - taxSum).toFixed(2));
    }
  }

  confidence.taxableAmount = taxableAmount !== null ? 'medium' : 'missing';
  confidence.cgstAmount = cgstAmount !== null ? 'medium' : 'low';
  confidence.sgstAmount = sgstAmount !== null ? 'medium' : 'low';
  confidence.igstAmount = igstAmount !== null ? 'medium' : 'low';
  confidence.totalAmount = totalAmount !== null ? 'high' : 'missing';

  if (totalAmount === null) {
    uncertaintyNotes.push(
      'Total invoice amount was not automatically matched; confirm all numeric fields before saving.'
    );
  }

  return {
    invoiceNumber,
    invoiceDate,
    dueDate,
    supplierName,
    supplierDetails,
    supplierGstin,
    supplierPan,
    buyerName,
    buyerDetails,
    buyerGstin,
    buyerPan,
    placeOfSupply,
    hsnSacCode,
    lineItems,
    taxableAmount,
    cgstAmount,
    sgstAmount,
    igstAmount,
    cessAmount,
    totalAmount,
    amountInWords,
    reverseCharge,
    extractionMethod: 'pdf_text',
    confidence,
    uncertaintyNotes,
    rawText,
  };
}

function normKey(k: string): string {
  return k.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function pickCol(row: Record<string, unknown>, names: string[]): unknown {
  const m = new Map<string, unknown>();
  for (const [k, v] of Object.entries(row)) {
    m.set(normKey(k), v);
  }
  for (const name of names) {
    const val = m.get(normKey(name));
    if (val !== undefined && val !== null && String(val).trim() !== '') return val;
  }
  return undefined;
}

export function parseSpreadsheetRowsToDraft(rows: Record<string, unknown>[]): ExtractedInvoiceDraft {
  if (!rows || rows.length === 0) {
    return parseInvoiceTextToDraft('');
  }

  const first = rows[0];
  const invoiceNumber =
    String(pickCol(first, ['invoice_number', 'invoicenumber', 'invoiceno', 'invno', 'billno']) ?? '').trim() || null;
  const invoiceDate = normalizeParsedDate(
    String(pickCol(first, ['invoice_date', 'invoicedate', 'date', 'billdate']) ?? '')
  );
  const dueDate = normalizeParsedDate(String(pickCol(first, ['due_date', 'duedate']) ?? ''));
  const supplierName =
    String(pickCol(first, ['supplier_name', 'suppliername', 'supplier', 'vendor', 'partyname']) ?? '').trim() || null;
  const supplierGstin =
    String(pickCol(first, ['supplier_gstin', 'suppliergstin', 'gstin', 'vendorgstin']) ?? '')
      .trim()
      .toUpperCase() || null;
  const supplierPan =
    String(pickCol(first, ['supplier_pan', 'supplierpan', 'vendorpan']) ?? '')
      .trim()
      .toUpperCase() || extractPanFromGstin(supplierGstin);
  const buyerName =
    String(pickCol(first, ['buyer_name', 'buyername', 'customer', 'buyer']) ?? '').trim() || null;
  const buyerGstin =
    String(pickCol(first, ['buyer_gstin', 'buyergstin', 'customergstin']) ?? '')
      .trim()
      .toUpperCase() || null;
  const buyerPan =
    String(pickCol(first, ['buyer_pan', 'buyerpan', 'customerpan']) ?? '')
      .trim()
      .toUpperCase() || extractPanFromGstin(buyerGstin);
  const placeOfSupply =
    String(pickCol(first, ['place_of_supply', 'placeofsupply', 'state']) ?? '').trim() || null;

  const lineItems: InvoiceLineItem[] = rows
    .map((row, idx): InvoiceLineItem | null => {
      const desc = String(
        pickCol(row, ['description', 'item', 'itemname', 'particulars', 'product', 'service']) ?? `Line Item ${idx + 1}`
      ).trim();
      const hsn = String(pickCol(row, ['hsn', 'hsnsac', 'hsncode', 'sac']) ?? '').trim() || undefined;
      const qty = parseCurrencyNumber(pickCol(row, ['quantity', 'qty']) as string | number, 3) ?? 1;
      const unit = String(pickCol(row, ['unit', 'uom']) ?? '').trim().toUpperCase() || undefined;
      const unitPrice = parseCurrencyNumber(pickCol(row, ['unitprice', 'rate', 'price']) as string | number) ?? undefined;
      const taxable =
        parseCurrencyNumber(pickCol(row, ['taxable_value', 'taxablevalue', 'taxableamount', 'taxable', 'amount']) as string | number) ??
        (unitPrice !== undefined ? Number((qty * unitPrice).toFixed(2)) : 0);
      const cgst = parseCurrencyNumber(pickCol(row, ['cgst', 'cgstamount']) as string | number) ?? 0;
      const sgst = parseCurrencyNumber(pickCol(row, ['sgst', 'sgstamount']) as string | number) ?? 0;
      const igst = parseCurrencyNumber(pickCol(row, ['igst', 'igstamount']) as string | number) ?? 0;
      const cess = parseCurrencyNumber(pickCol(row, ['cess', 'cessamount', 'compensationcess']) as string | number) ?? 0;
      const explicitTotal = parseCurrencyNumber(
        pickCol(row, ['total_amount', 'totalamount', 'total', 'grandtotal', 'invoicevalue']) as string | number
      );
      const total = explicitTotal ?? Number((taxable + cgst + sgst + igst + cess).toFixed(2));
      if (taxable === 0 && total === 0 && !pickCol(row, ['description', 'item', 'particulars'])) {
        return null;
      }
      return {
        id: generateSafeId('li'),
        description: desc,
        hsnSacCode: hsn,
        quantity: qty,
        unit,
        unitPrice,
        taxableValue: taxable,
        cgstAmount: cgst,
        sgstAmount: sgst,
        igstAmount: igst,
        cessAmount: cess > 0 ? cess : undefined,
        totalAmount: total,
      };
    })
    .filter((x): x is InvoiceLineItem => x !== null);

  const taxableAmount =
    lineItems.length > 0 ? Number(lineItems.reduce((s, li) => s + li.taxableValue, 0).toFixed(2)) : null;
  const cgstAmount =
    lineItems.length > 0 ? Number(lineItems.reduce((s, li) => s + li.cgstAmount, 0).toFixed(2)) : null;
  const sgstAmount =
    lineItems.length > 0 ? Number(lineItems.reduce((s, li) => s + li.sgstAmount, 0).toFixed(2)) : null;
  const igstAmount =
    lineItems.length > 0 ? Number(lineItems.reduce((s, li) => s + li.igstAmount, 0).toFixed(2)) : null;
  const cessAmount =
    lineItems.length > 0 ? Number(lineItems.reduce((s, li) => s + (li.cessAmount ?? 0), 0).toFixed(2)) : null;
  const totalAmount =
    lineItems.length > 0 ? Number(lineItems.reduce((s, li) => s + li.totalAmount, 0).toFixed(2)) : null;

  const uncertaintyNotes: string[] = [];
  if (!invoiceNumber) uncertaintyNotes.push('No invoice number column matched in the spreadsheet.');
  if (!supplierName) uncertaintyNotes.push('No supplier/vendor column matched in the spreadsheet.');

  return {
    invoiceNumber,
    invoiceDate,
    dueDate,
    supplierName,
    supplierDetails: supplierName,
    supplierGstin,
    supplierPan,
    buyerName,
    buyerDetails: buyerName,
    buyerGstin,
    buyerPan,
    placeOfSupply,
    hsnSacCode: lineItems.find((li) => li.hsnSacCode)?.hsnSacCode ?? null,
    lineItems,
    taxableAmount,
    cgstAmount,
    sgstAmount,
    igstAmount,
    cessAmount: cessAmount && cessAmount > 0 ? cessAmount : null,
    totalAmount,
    amountInWords: null,
    reverseCharge: null,
    extractionMethod: 'spreadsheet',
    confidence: {
      invoiceNumber: invoiceNumber ? 'high' : 'missing',
      invoiceDate: invoiceDate ? 'high' : 'missing',
      partyName: supplierName ? 'high' : 'missing',
      taxableAmount: taxableAmount !== null ? 'high' : 'missing',
      totalAmount: totalAmount !== null ? 'high' : 'missing',
    },
    uncertaintyNotes,
  };
}
