import 'dotenv/config';
import express, { Request, Response } from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, Type } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = 3000;

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error('GEMINI_API_KEY_MISSING');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function formatGeminiError(err: unknown): { status: number; code: string; message: string } {
  const rawMessage = err instanceof Error ? err.message : String(err);
  if (rawMessage === 'GEMINI_API_KEY_MISSING') {
    return {
      status: 503,
      code: 'API_KEY_MISSING',
      message:
        'Gemini API key is not configured on the server. Using local ledger analysis instead.',
    };
  }
  if (
    rawMessage.includes('API_KEY_INVALID') ||
    rawMessage.includes('PERMISSION_DENIED') ||
    rawMessage.includes('403')
  ) {
    return {
      status: 403,
      code: 'API_KEY_INVALID',
      message:
        'The configured Gemini API key was rejected or lacks permission. Verify GEMINI_API_KEY in Settings -> Secrets.',
    };
  }
  if (rawMessage.includes('RESOURCE_EXHAUSTED') || rawMessage.includes('429')) {
    return {
      status: 429,
      code: 'RATE_LIMITED',
      message: 'Gemini API quota or rate limit exceeded. Please wait a moment and try again.',
    };
  }
  return {
    status: 502,
    code: 'AI_UPSTREAM_ERROR',
    message: `Unable to complete AI request: ${rawMessage}`,
  };
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '20mb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    const hasKey = Boolean(
      process.env.GEMINI_API_KEY?.trim() && process.env.GEMINI_API_KEY !== 'MY_GEMINI_API_KEY'
    );
    res.json({
      ok: true,
      app: 'LEDGERIQ',
      storage: 'indexeddb',
      aiConfigured: hasKey,
    });
  });

  // POST /api/assistant/chat — Optional text-only workspace Q&A over user-supplied ledger snapshot (zero raw file uploads)
  app.post('/api/assistant/chat', async (req: Request, res: Response) => {
    try {
      const { message, history, financialContext, aiConsentConfirmed } = req.body ?? {};

      if (aiConsentConfirmed !== true) {
        res.status(400).json({
          error:
            'Please confirm workspace analysis consent before sending ledger summaries to LEDGERIQ Intelligence.',
        });
        return;
      }

      if (typeof message !== 'string' || !message.trim()) {
        res.status(400).json({ error: 'Message text is required.' });
        return;
      }
      if (message.length > 4000) {
        res.status(400).json({ error: 'Message exceeds maximum length of 4000 characters.' });
        return;
      }

      const ai = getGeminiClient();

      const sanitizedHistory = Array.isArray(history)
        ? history
            .slice(-10)
            .filter(
              (item): item is { role: 'user' | 'assistant'; content: string } =>
                Boolean(item) &&
                (item.role === 'user' || item.role === 'assistant') &&
                typeof item.content === 'string' &&
                item.content.length <= 6000
            )
        : [];

      const contextBlock = financialContext
        ? `\n\nLocal IndexedDB Organisation Snapshot (real stored records):\n${JSON.stringify(financialContext, null, 2)}`
        : '\n\nNo organisation records are currently available.';

      const systemInstruction = `You are LEDGERIQ Intelligence, an enterprise accounting & financial operations assistant inside LEDGERIQ ("Accounting. Automation. Intelligence.").
Strict operating rules:
1. Answer questions using ONLY the actual stored records in the Local IndexedDB Organisation Snapshot below.
2. CRITICAL DATA INTEGRITY: NEVER invent, extrapolate, or assume missing invoices, expenses, balances, GST records, or transactions. If the snapshot shows zero records or lacks enough data to answer the user's question, explicitly state that the workspace currently has insufficient stored data and tell the user which module/documents to add first.
3. Support queries such as summarising stored purchase records, identifying pending/unpaid/overdue invoices, spotting duplicate invoice numbers, explaining GST differences (CGST, SGST, IGST, ITC), summarising monthly expenses, comparing purchase records, and highlighting unmatched reconciliation entries.
4. Structure answers clearly with concise headings, bullet points, and accurate INR (₹) values.
5. ADVISORY BOUNDARY: Clearly separate educational financial & GST explanations from professional statutory tax, audit, or legal advice. Remind users that statutory GST filings and tax decisions should be reviewed by a qualified Chartered Accountant or tax advisor.${contextBlock}`;

      const contents = [
        ...sanitizedHistory.map((m) => ({
          role: m.role === 'assistant' ? 'model' : 'user',
          parts: [{ text: m.content }],
        })),
        {
          role: 'user',
          parts: [{ text: message.trim() }],
        },
      ];

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents,
        config: {
          systemInstruction,
        },
      });

      const reply = response.text?.trim();
      if (!reply) {
        res.status(502).json({
          error: 'The AI model returned an empty response. Please try rephrasing your question.',
        });
        return;
      }

      res.json({ reply });
    } catch (err) {
      const formatted = formatGeminiError(err);
      res.status(formatted.status).json({ error: formatted.message, code: formatted.code });
    }
  });

  // POST /api/documents/extract-invoice — Structured Indian GST invoice extraction over OCR/PDF text and/or rendered page images
  app.post('/api/documents/extract-invoice', async (req: Request, res: Response) => {
    try {
      const { docType, text, pageImages } = req.body ?? {};

      const safeText = typeof text === 'string' ? text.slice(0, 150000).trim() : '';
      const rawImages = Array.isArray(pageImages) ? pageImages.slice(0, 8) : [];

      const validImages: Array<{ mimeType: 'image/jpeg' | 'image/png'; data: string }> = [];
      for (const img of rawImages) {
        if (!img || typeof img !== 'object') continue;
        const mime = (img as { mimeType?: unknown }).mimeType;
        const rawData = (img as { data?: unknown }).data;
        if (mime !== 'image/jpeg' && mime !== 'image/png') continue;
        if (typeof rawData !== 'string' || !rawData.trim()) continue;
        const base64Clean = rawData.replace(/^data:image\/(?:jpeg|jpg|png);base64,/i, '').trim();
        if (base64Clean.length > 5_500_000) {
          res.status(400).json({ error: 'A rendered document page exceeds maximum payload size.' });
          return;
        }
        if (!/^[A-Za-z0-9+/=\r\n]+$/.test(base64Clean)) {
          res.status(400).json({ error: 'Invalid base64 image encoding in pageImages.' });
          return;
        }
        validImages.push({ mimeType: mime, data: base64Clean });
      }

      if (!safeText && validImages.length === 0) {
        res.status(400).json({ error: 'Either extracted text or rendered page images are required.' });
        return;
      }

      const ai = getGeminiClient();

      const allowedDocTypes = new Set([
        'invoice',
        'gst_invoice',
        'expense_receipt',
        'vendor_details',
        'other',
      ]);
      const safeDocType =
        typeof docType === 'string' && allowedDocTypes.has(docType) ? docType : 'gst_invoice';

      const systemInstruction = `You are a precision Indian GST Tax Invoice data-extraction engine inside LEDGERIQ.
Extract structured accounting fields from the supplied invoice page images and/or OCR text.
CRITICAL EXTRACTION RULES:
1. NEVER fabricate or guess missing values. If a field is not visibly present or derivable with certainty, return null.
2. INVOICE NUMBER DISTINCTION: Many Indian ERP / SAP / Tally invoices contain BOTH a "Document No." / "Ref No." / "IRN" / "E-Way Bill No." / "Delivery Challan" AND an "Invoice No." / "Tax Invoice No.". ALWAYS extract the actual Tax Invoice Number / Invoice No. into invoiceNumber. ONLY use Document No. if there is strictly no separate Invoice No.
3. DATES: Convert invoiceDate and dueDate to YYYY-MM-DD format (note: Indian invoices normally use DD/MM/YYYY or DD.MM.YYYY, e.g., 30/10/2026 -> 2026-10-30).
4. SUPPLIER & BUYER IDENTIFICATION:
   - Supplier / Seller / Consignor (or the issuing company at the top header): extract supplierName, full postal supplierAddress, 15-char supplierGstin, and 10-char supplierPan.
   - Buyer / Billed To / Recipient / Consignee: extract buyerName, full postal buyerAddress, 15-char buyerGstin, and 10-char buyerPan.
   - If PAN is not printed separately next to GSTIN, derive the 10-character PAN from characters 3–12 (0-indexed 2..12) of a valid 15-character GSTIN.
5. AMOUNTS & INDIAN NUMBERING:
   - Parse Indian comma formats accurately (e.g., 1,12,560.08 -> 112560.08).
   - Distinguish Taxable Value / Assessable Value from Grand Total / Total Invoice Value. NEVER confuse Grand Total with Taxable Amount.
   - Extract CGST, SGST/UTGST, IGST, and Compensation Cess separately (use 0 or null cleanly; do not split IGST into CGST/SGST).
   - Extract Compensation Cess (if shown as 0.00 return 0; if absent return null).
   - Extract Amount Chargeable in Words verbatim into amountInWords.
   - Extract Reverse Charge status ("Yes" or "No") from "Tax Payable on Reverse Charge" / "Reverse Charge".
6. LINE ITEMS:
   - Extract every item row with description, hsnSacCode, quantity (preserving decimal precision e.g. 35.66), unit (e.g. MT, KG, NOS, PCS, BAG), unitPrice (Rate), taxableValue, cgstAmount, sgstAmount, igstAmount, cessAmount, totalAmount.
7. Confidence: set confidence fields ('high' | 'medium' | 'low' | 'missing') honestly based on visual clarity and arithmetic agreement.`;

      const parts: Array<{ inlineData: { mimeType: string; data: string } } | { text: string }> =
        validImages.map((img) => ({
          inlineData: {
            mimeType: img.mimeType,
            data: img.data,
          },
        }));

      const promptText = [
        `Document category: ${safeDocType}`,
        validImages.length > 0
          ? `Attached ${validImages.length} rendered page image(s) of the invoice. Read the visual layout carefully alongside the OCR text below.`
          : 'No page images attached; parse the extracted text carefully.',
        safeText ? `\n--- RECOGNIZED TEXT ---\n${safeText}` : '',
      ]
        .filter(Boolean)
        .join('\n');

      parts.push({ text: promptText });

      const lineItemSchema = {
        type: Type.OBJECT,
        properties: {
          description: { type: Type.STRING },
          hsnSacCode: { type: Type.STRING, nullable: true },
          quantity: { type: Type.NUMBER },
          unit: { type: Type.STRING, nullable: true },
          unitPrice: { type: Type.NUMBER, nullable: true },
          taxableValue: { type: Type.NUMBER },
          cgstAmount: { type: Type.NUMBER },
          sgstAmount: { type: Type.NUMBER },
          igstAmount: { type: Type.NUMBER },
          cessAmount: { type: Type.NUMBER, nullable: true },
          totalAmount: { type: Type.NUMBER },
        },
        required: [
          'description',
          'quantity',
          'taxableValue',
          'cgstAmount',
          'sgstAmount',
          'igstAmount',
          'totalAmount',
        ],
      };

      const confidenceEnum = ['high', 'medium', 'low', 'missing'];

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: { parts },
        config: {
          systemInstruction,
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              invoiceNumber: { type: Type.STRING, nullable: true },
              invoiceDate: { type: Type.STRING, nullable: true },
              dueDate: { type: Type.STRING, nullable: true },
              supplierName: { type: Type.STRING, nullable: true },
              supplierAddress: { type: Type.STRING, nullable: true },
              supplierGstin: { type: Type.STRING, nullable: true },
              supplierPan: { type: Type.STRING, nullable: true },
              buyerName: { type: Type.STRING, nullable: true },
              buyerAddress: { type: Type.STRING, nullable: true },
              buyerGstin: { type: Type.STRING, nullable: true },
              buyerPan: { type: Type.STRING, nullable: true },
              placeOfSupply: { type: Type.STRING, nullable: true },
              hsnSacCode: { type: Type.STRING, nullable: true },
              taxableAmount: { type: Type.NUMBER, nullable: true },
              cgstAmount: { type: Type.NUMBER, nullable: true },
              sgstAmount: { type: Type.NUMBER, nullable: true },
              igstAmount: { type: Type.NUMBER, nullable: true },
              cessAmount: { type: Type.NUMBER, nullable: true },
              totalAmount: { type: Type.NUMBER, nullable: true },
              amountInWords: { type: Type.STRING, nullable: true },
              reverseCharge: {
                type: Type.STRING,
                enum: ['Yes', 'No'],
                nullable: true,
              },
              lineItems: {
                type: Type.ARRAY,
                items: lineItemSchema,
              },
              confidence: {
                type: Type.OBJECT,
                properties: {
                  invoiceNumber: { type: Type.STRING, enum: confidenceEnum },
                  invoiceDate: { type: Type.STRING, enum: confidenceEnum },
                  partyName: { type: Type.STRING, enum: confidenceEnum },
                  supplierGstin: { type: Type.STRING, enum: confidenceEnum },
                  buyerGstin: { type: Type.STRING, enum: confidenceEnum },
                  taxableAmount: { type: Type.STRING, enum: confidenceEnum },
                  totalAmount: { type: Type.STRING, enum: confidenceEnum },
                },
              },
              uncertaintyNotes: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
            },
            required: ['lineItems', 'uncertaintyNotes'],
          },
        },
      });

      const rawJson = response.text?.trim();
      if (!rawJson) {
        res.status(502).json({
          error: 'AI extraction returned an empty payload.',
          code: 'AI_EMPTY_RESPONSE',
        });
        return;
      }

      let parsed: unknown;
      try {
        parsed = JSON.parse(rawJson);
      } catch {
        res.status(502).json({
          error: 'AI extraction returned invalid JSON.',
          code: 'AI_INVALID_JSON',
        });
        return;
      }

      res.json({ extracted: parsed });
    } catch (err) {
      const formatted = formatGeminiError(err);
      res.status(formatted.status).json({ error: formatted.message, code: formatted.code });
    }
  });

  if (process.env.NODE_ENV === 'production') {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`LEDGERIQ server running at http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start LEDGERIQ server:', err);
  process.exit(1);
});
