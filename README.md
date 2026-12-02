# LEDGERIQ

**Accounting. Automation. Intelligence.**

LEDGERIQ is an enterprise financial operations and Indian GST accounting platform built with React, TypeScript, Express, and browser-native **IndexedDB** storage. It supports multi-organisation workspaces, sales and purchase ledger management, automated document extraction (including automatic OCR for scanned PDFs and invoice images), GST compliance auditing, bank/register reconciliation, inventory tracking, and portable ZIP backup & restore—with zero cloud database fees.

---

## Key Capabilities

- **Browser-Local Persistence (IndexedDB + Dexie.js)**
  - Stores organisations, customers, suppliers, invoices, purchase bills, payments, expenses, inventory, bank transactions, audit logs, and original binary files (PDF, XLSX, XLS, CSV, JPG, PNG) locally in IndexedDB with SHA-256 checksum deduplication.
- **Automated Document Extraction & Scanned-PDF OCR**
  - Upload PDFs, spreadsheets (`.xlsx`, `.xls`, `.csv`), or invoice images (`.jpg`, `.png`).
  - Attempts native text extraction via **PDF.js** first; when no embedded text layer is found (scanned PDFs or images), automatically activates **Tesseract.js** OCR (and optional server-side multimodal AI Vision via `/api/documents/extract-invoice`) with live multi-stage progress.
  - Extracts Indian GST invoice fields: Supplier & Buyer details, GSTIN & PAN, Invoice Number (prioritized separately from Document Number / IRN / E-Way Bill), Invoice Date, HSN/SAC, line items (quantity, unit, rate, taxable value), CGST/SGST/IGST, Compensation Cess, Grand Total, Amount in Words, and Reverse Charge status, plus arithmetic validation.
- **Sales, Purchases & Party Ledgers**
  - Manage customers and vendors with 15-character GSTIN and 10-character PAN format validation, create/post sales invoices, credit notes, purchase bills, purchase orders, and debit notes, and track partial/full payment settlements.
- **Indian GST Management**
  - Computes Output GST, Input Tax Credit (ITC), net GST payable/credit, and flags compliance issues (missing supplier GSTIN, GSTIN format checks, CGST/SGST imbalances) alongside a built-in GST calculator and CSV export.
- **Expense & Inventory Management**
  - Track categorised business expenses, recurring spend, product SKUs, HSN codes, stock levels, reorder alerts, and stock movements.
- **Banking & Reconciliation Centre**
  - Reconcile imported bank statements and purchase/sales registers against ledger books to surface matched, missing, duplicate, amount-mismatch, GST-mismatch, and date-mismatch items.
- **LEDGERIQ Intelligence & Financial Reports**
  - Live financial dashboard, P&L / GST / ageing summaries with CSV exports, and an optional consent-gated AI Q&A assistant grounded strictly in your stored IndexedDB workspace snapshot.
- **Portable ZIP Backup & Brand Assets**
  - Export and restore complete workspaces (metadata, ledger records, and original document binaries) as `.zip` archives using **JSZip**, and download the official LEDGERIQ logo in JPG, PNG, or SVG formats from **Settings & Backups**.

---

## Tech Stack

- **Frontend:** React 19, TypeScript, Vite, Tailwind CSS v4, Lucide Icons, Recharts, Motion
- **Local Storage & Backup:** Dexie.js (IndexedDB), JSZip
- **Document & OCR Processing:** PDF.js (`pdfjs-dist`), Tesseract.js (`tesseract.js`), SheetJS (`xlsx`)
- **Backend Server:** Node.js, Express, `tsx`, `@google/genai` (server-side only for optional AI extraction & assistant)

---

## Project Structure

```text
├── server.ts                          # Express server (port 3000), Vite dev middleware & /api/* routes
├── index.html                         # HTML entry point & metadata
├── metadata.json                      # Application metadata and server-side Gemini capability declaration
├── .env.example                       # Environment variable template
├── package.json                       # Scripts and dependencies
└── src/
    ├── App.tsx                        # Root application shell
    ├── main.tsx                       # React entry point
    ├── index.css                      # Global styles & Tailwind CSS import
    ├── assets/images/                 # Generated brand assets (e.g. LEDGERIQ logo)
    ├── components/                    # UI modules (Dashboard, Sales, Purchases, GST, OCR Extractor, Settings, etc.)
    ├── context/FinanceContext.tsx     # IndexedDB workspace state & CRUD actions
    ├── lib/db.ts                      # Dexie.js IndexedDB schema & stores
    ├── services/
    │   ├── backupService.ts           # ZIP backup export, inspection, and restore
    │   └── documentService.ts         # Local file storage, PDF.js rendering, Tesseract OCR & extraction client
    ├── types/finance.ts               # Shared TypeScript interfaces
    └── utils/
        ├── formatters.ts              # INR currency & date formatting, CSV export
        ├── localInvoiceParser.ts      # Deterministic Indian GST invoice & spreadsheet parser
        ├── reconciliationEngine.ts    # Bank & register matching engine
        └── validation.ts              # GSTIN, PAN, file upload & SHA-256 validation helpers
```

---

## Prerequisites

- **Node.js** 20+ (tested on Node.js 22)
- **npm** (or **Bun**)

---

## Getting Started

1. **Install dependencies**

   ```bash
   npm install
   ```

2. **Configure environment variables (optional)**

   Copy `.env.example` to `.env` if you want to enable server-side AI features (`LEDGERIQ Intelligence` chat and multimodal Vision assistance for complex/scanned invoices):

   ```bash
   cp .env.example .env
   ```

   Edit `.env`:
   - `GEMINI_API_KEY`: Optional server-side API key for `@google/genai`. When omitted, LEDGERIQ continues to operate offline using local PDF.js, Tesseract.js OCR, and deterministic invoice parsing.
   - `APP_URL`: Public/runtime URL where the app is hosted.

3. **Run in development mode**

   ```bash
   npm run dev
   ```

   The server starts on `http://localhost:3000`.

4. **Type-check and build for production**

   ```bash
   npm run lint
   npm run build
   npm run start
   ```

---

## Available Scripts

| Script | Command | Description |
| :--- | :--- | :--- |
| `dev` | `tsx server.ts` | Starts Express + Vite dev server on port `3000` |
| `build` | `vite build` | Builds the production frontend bundle into `dist/` |
| `start` | `tsx server.ts` | Serves the Express API and built assets on port `3000` |
| `preview` | `vite preview` | Previews the Vite production build |
| `lint` | `tsc --noEmit` | Runs TypeScript type checking across the project |
| `clean` | `rm -rf dist server.js` | Cleans build artifacts |

---

## API Endpoints

- `GET /api/health` — Returns service health, storage mode (`indexeddb`), and whether `GEMINI_API_KEY` is configured.
- `POST /api/documents/extract-invoice` — Accepts extracted text and/or validated base64 page images (up to 8 pages) for structured Indian GST invoice extraction when `GEMINI_API_KEY` is present; returns HTTP `503` (`API_KEY_MISSING`) when unconfigured so the client seamlessly completes extraction locally via Tesseract.js and `localInvoiceParser`.
- `POST /api/assistant/chat` — Consent-gated workspace Q&A endpoint operating strictly on user-supplied ledger summaries.

---

## Data Privacy & Security Notes

- **Local-First Storage:** All uploaded documents, customer/supplier records, invoices, and financial transactions remain in your browser's IndexedDB database. Export regular `.zip` backups from **Settings & Backups** to protect data against browser profile resets.
- **Server-Side Key Isolation:** `GEMINI_API_KEY` is read strictly on the Node.js server (`server.ts`) and never exposed to client bundles.
- **Statutory Disclaimer:** LEDGERIQ is an operational accounting and GST calculation platform, not an official GSTN filing portal. Always have statutory GST returns (GSTR-1 / GSTR-3B) and tax filings reviewed by a qualified Chartered Accountant.
