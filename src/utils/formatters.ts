export function formatINR(value: number, showDecimals = true): string {
  if (!Number.isFinite(value)) return '₹0.00';
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: showDecimals ? 2 : 0,
    maximumFractionDigits: showDecimals ? 2 : 0,
  }).format(value);
}

export function formatCompactINR(value: number): string {
  if (!Number.isFinite(value)) return '₹0';
  const abs = Math.abs(value);
  const sign = value < 0 ? '-' : '';
  if (abs >= 10000000) return `${sign}₹${(abs / 10000000).toFixed(2)} Cr`;
  if (abs >= 100000) return `${sign}₹${(abs / 100000).toFixed(2)} L`;
  if (abs >= 1000) return `${sign}₹${(abs / 1000).toFixed(1)}K`;
  return formatINR(value, false);
}

export function formatDisplayDate(isoDate: string): string {
  if (!isoDate) return '—';
  const parsed = new Date(`${isoDate}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) return isoDate;
  return parsed.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

export interface GstCalculationInput {
  amount: number;
  rate: 0 | 5 | 12 | 18 | 28;
  isInclusive: boolean;
  supplyType: 'intra' | 'inter';
}

export interface GstCalculationResult {
  taxableValue: number;
  cgstRate: number;
  sgstRate: number;
  igstRate: number;
  cgstAmount: number;
  sgstAmount: number;
  igstAmount: number;
  totalTax: number;
  finalInvoiceValue: number;
}

export function calculateGstBreakdown(input: GstCalculationInput): GstCalculationResult {
  const { amount, rate, isInclusive, supplyType } = input;

  let taxableValue: number;
  let totalTax: number;
  let finalInvoiceValue: number;

  if (isInclusive) {
    taxableValue = amount / (1 + rate / 100);
    totalTax = amount - taxableValue;
    finalInvoiceValue = amount;
  } else {
    taxableValue = amount;
    totalTax = (amount * rate) / 100;
    finalInvoiceValue = amount + totalTax;
  }

  const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

  const roundedTaxable = round2(taxableValue);
  const roundedTotalTax = round2(totalTax);
  const roundedFinal = round2(finalInvoiceValue);

  if (supplyType === 'intra') {
    const halfTax = round2(roundedTotalTax / 2);
    const secondHalf = round2(roundedTotalTax - halfTax);
    return {
      taxableValue: roundedTaxable,
      cgstRate: rate / 2,
      sgstRate: rate / 2,
      igstRate: 0,
      cgstAmount: halfTax,
      sgstAmount: secondHalf,
      igstAmount: 0,
      totalTax: roundedTotalTax,
      finalInvoiceValue: roundedFinal,
    };
  }

  return {
    taxableValue: roundedTaxable,
    cgstRate: 0,
    sgstRate: 0,
    igstRate: rate,
    cgstAmount: 0,
    sgstAmount: 0,
    igstAmount: roundedTotalTax,
    totalTax: roundedTotalTax,
    finalInvoiceValue: roundedFinal,
  };
}

export function downloadCsvFile(filename: string, headers: string[], rows: Array<Array<string | number | null | undefined>>): void {
  const escapeCell = (cell: string | number | null | undefined) => {
    const str = cell === null || cell === undefined ? '' : String(cell);
    if (str.includes(',') || str.includes('"') || str.includes('\n')) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };

  const lines = [
    headers.map(escapeCell).join(','),
    ...rows.map((row) => row.map(escapeCell).join(',')),
  ];

  const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}
