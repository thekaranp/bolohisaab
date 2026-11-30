# Bolohisab — Mobile-First Voice Financial Ledger

**Speak what happened with your money. Bolohisab understands, records, reconciles, and helps you track it.**

Bolohisab is a mobile-first voice financial experience designed for everyday Indian users, shopkeepers, freelancers, and vendors speaking **Hindi, Hinglish, and Indian English**.

---

## Quick Start (One-Command Docker Startup)

```bash
docker compose up --build
```

Then open **[http://localhost:5173](http://localhost:5173)** in your browser.

> **No API Key Required:** Bolohisab starts and runs out-of-the-box without any external API keys using its built-in **6-Stage Deterministic Hindi/Hinglish/English Narrative Parser, Validation Critic, and Financial Calculation Engine**, paired with the browser's Web Speech API and local IndexedDB storage.

---

## Local Node.js Development Startup

### Prerequisites
- Node.js `>= 20` and npm

### Commands
```bash
# 1. Install dependencies
npm install

# 2. Start the development server on http://localhost:5173
npm run dev -- --host 0.0.0.0 --port 5173

# 3. Run the 70-utterance automated benchmark & unit test suite
npm test

# 4. Build for production
npm run build
```

---

## Optional Environment Configuration (`.env`)

Bolohisab does **not** require a `.env` file to launch or operate.

If you want to enable the optional **Gemini Multimodal Audio-to-JSON** fallback engine (for example, on browsers without native Web Speech API), copy `.env.example` to `.env` or paste a key in the in-app **Settings (⚙️)** drawer:

```bash
cp .env.example .env
```

```env
VITE_GEMINI_API_KEY=your_gemini_api_key_here
```

---

## Architecture Overview

1. **Stage A — Raw Speech & Transcription (`src/services/pipeline/transcriptionStage.ts`)**: Captures real microphone audio (`getUserMedia`, 16-bar WebAudio frequency meter, `MediaRecorder` clip playback, `hi-IN` / `en-IN` Web Speech API) and preserves the immutable raw ASR transcript alongside any user corrections.
2. **Stage B — Language & Monetary Normalization (`src/services/pipeline/normalizer.ts`)**: Normalizes Devanagari digits (`०-९`), compound Indian number words (`5 sau`, `1 hazaar`, `डेढ़ हजार`, `ढाई हजार`, `सवा हजार`, `साढ़े तीन हजार`, `पौने दो हजार`, `2.5k`, `1.5 lakh`), resolves conversational self-repairs (`"500 nahi, 700"`), tags non-monetary numbers (quantities, dates, times, identifiers), and separates balance assertions (`"and now ₹1,000 remains"`).
3. **Stage C — Multi-Event Narrative Segmentation (`src/services/pipeline/segmenter.ts`)**: Splits compound utterances across commas, conjunctions (`aur`, `और`, `and`, `phir`), and unpunctuated ASR verb boundaries while preserving coordinated noun phrases (*"600 chai aur nashta kiya"*).
4. **Stage D — Structured Extraction & Coreference Resolution (`src/services/pipeline/extractor.ts`)**: Extracts `EXPENSE`, `INCOME`, `LENA` (Receivable), `DENA` (Payable), `REPAYMENT_IN`, `REPAYMENT_OUT`, and `TRANSFER`, resolves pronouns across narrative clauses, and reconciles historical settlements (*"Hisab clear kar diya"*, *"Ab sirf 500 baaki hai"*) against existing ledger balances.
5. **Stage E — Independent Validation & Critic Layer (`src/services/pipeline/validator.ts`)**: Audits extracted entries against transcript monetary spans for missing amounts, merged entries, missing credit parties, and balance assertion discrepancies.
6. **Stage F — Deterministic Financial & Relationship Engine (`src/services/pipeline/financialCalculator.ts`)**: Enforces `Net Cash Flow = Total Income − Total Expenses` (never conflating lending, borrowing, repayments, or transfers with ordinary cashflow) and maintains person-wise running Udhaar balances.
7. **Ask Bolohisab (`src/services/askBolohisabEngine.ts`)**: Answers natural-language voice and text queries grounded strictly in saved IndexedDB records.
8. **Bahi Pill Simulator (`src/components/BahiPillSimulator.tsx`)**: Interactive in-browser simulation of the 8-state Android floating overlay widget connected to the real parser and ledger.
