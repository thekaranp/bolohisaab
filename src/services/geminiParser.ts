import {
  CATEGORIES_BY_TYPE,
  ConfirmableField,
  ExtractionConfidence,
  ParsedTransactionDraft,
  ParseResult,
  PaymentMethod,
  SpeechLocale,
  TransactionType
} from '../types/ledger';
import { buildTranscriptRecord } from './pipeline/transcriptionStage';
import { normalizeUtterance } from './pipeline/normalizer';
import { segmentUtterance } from './pipeline/segmenter';
import { validateExtractedTransactions } from './pipeline/validator';
import { calculateFinancialSummary } from './pipeline/financialCalculator';
import { runTransactionPipeline } from './transactionParser';

const GEMINI_KEY_STORAGE = 'bolohisab_gemini_api_key_v1';

export function getStoredGeminiApiKey(): string {
  try {
    return localStorage.getItem(GEMINI_KEY_STORAGE) || (import.meta as any).env?.VITE_GEMINI_API_KEY || '';
  } catch {
    return '';
  }
}

export function setStoredGeminiApiKey(key: string): void {
  try {
    if (!key.trim()) {
      localStorage.removeItem(GEMINI_KEY_STORAGE);
    } else {
      localStorage.setItem(GEMINI_KEY_STORAGE, key.trim());
    }
  } catch {
    // Ignore storage quota issues
  }
}

async function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const res = reader.result as string;
      const base64 = res.includes(',') ? res.split(',')[1] : res;
      resolve(base64);
    };
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

/**
 * Optional Gemini Multimodal Audio/Text parser with mandatory Stage E Critic validation.
 * Never trusts the first LLM response blindly: runs the deterministic normalizer,
 * segmenter, and critic (`validateExtractedTransactions`) against Gemini's output.
 */
export async function parseWithGeminiMultimodal(options: {
  apiKey: string;
  originalTranscript?: string;
  transcriptText?: string;
  audioBlob?: Blob | null;
  audioMimeType?: string;
  locale?: SpeechLocale;
  todayISO: string;
}): Promise<ParseResult> {
  const {
    apiKey,
    originalTranscript,
    transcriptText,
    audioBlob,
    audioMimeType,
    locale = 'hi-IN',
    todayISO
  } = options;

  const systemPrompt = `You are Bolohisab's financial transaction extractor for Indian users speaking Hindi, Hinglish, or Indian English.
Today's date is ${todayISO}.
First segment the speech into ALL distinct financial events. Never merge separate expenses or incomes into one item. Ignore non-monetary numbers such as dates ("15 tarikh"), clock times ("9 baje"), quantities ("2 kilo", "5 litre", "4 cup"), shop numbers, and rejected self-corrections ("500 nahi 700" -> 700 only). Ignore trailing summary totals ("240 samaan, 500 petrol, total 740" -> extract 240 and 500 only).

Return ONLY valid JSON with this exact structure:
{
  "transcript": "exact transcription of what the user said without inventing details",
  "transactions": [
    {
      "amount": 2000,
      "type": "EXPENSE" | "INCOME" | "LENA" | "DENA" | "REPAYMENT_IN" | "REPAYMENT_OUT" | "TRANSFER",
      "category": "string from allowed categories",
      "person": "Ramesh" or null,
      "dateISO": "YYYY-MM-DD",
      "paymentMethod": "Cash" | "UPI" | "Bank" | "Credit",
      "note": "concise description",
      "sourceClause": "exact substring from transcript proving this item",
      "ambiguousFields": ["type", "person", "amount", "dateISO"]
    }
  ]
}
Accounting Type Rules:
- EXPENSE: ordinary money spent (stock/maal, petrol, food/chai, groceries, travel, bills, rent, wages, medical).
- INCOME: ordinary money earned/received (sales, payment received, freelance, salary received).
- LENA: money lent to someone or credit sale ("Ramesh ko 500 udhaar diye", "Mohan se 1000 lene hain").
- DENA: money borrowed from someone or supplier credit ("Suresh se 3000 udhaar liye", "Mohan ko 3000 dene hain").
- REPAYMENT_IN: recovery of previous udhaar owed TO user ("Ramesh ne udhaar ke 500 wapas diye", "2000 mein se 1200 mil gaye").
- REPAYMENT_OUT: user repaying debt/udhaar owed BY user ("Suresh ka 2000 udhaar chuka diya", "paid back 500 to Amit").
- TRANSFER: ATM cash withdrawal, cash deposited into own bank, self transfer.
- If no amount was spoken for an event, set "amount": null.`;

  const parts: any[] = [{ text: systemPrompt }];

  if (audioBlob && audioBlob.size > 0) {
    const b64 = await blobToBase64(audioBlob);
    parts.push({
      inlineData: {
        mimeType: (audioMimeType || 'audio/webm').split(';')[0],
        data: b64
      }
    });
  }

  if (transcriptText && transcriptText.trim()) {
    parts.push({ text: `User transcript: "${transcriptText.trim()}"` });
  }

  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ role: 'user', parts }],
        generationConfig: {
          responseMimeType: 'application/json',
          temperature: 0.05
        }
      })
    }
  );

  if (!response.ok) {
    throw new Error(`Gemini API HTTP ${response.status}`);
  }

  const data = await response.json();
  const rawJsonText = data?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!rawJsonText) {
    throw new Error('Empty response from Gemini API');
  }

  const parsed = JSON.parse(rawJsonText);
  const effectiveWorkingTranscript = (transcriptText?.trim() || parsed.transcript || '').trim();
  const rawOrig = originalTranscript !== undefined ? originalTranscript : effectiveWorkingTranscript;

  const rawList: any[] = Array.isArray(parsed.transactions) ? parsed.transactions : [];
  if (rawList.length === 0) {
    return runTransactionPipeline({
      originalTranscript: rawOrig,
      editedTranscript: effectiveWorkingTranscript,
      locale
    });
  }

  const transcriptRecord = buildTranscriptRecord({
    originalTranscript: rawOrig,
    editedTranscript: effectiveWorkingTranscript,
    locale
  });
  const normalized = normalizeUtterance(transcriptRecord.workingTranscript);
  const segments = segmentUtterance(normalized);

  const validTypes: TransactionType[] = [
    'INCOME',
    'EXPENSE',
    'LENA',
    'DENA',
    'REPAYMENT_IN',
    'REPAYMENT_OUT',
    'TRANSFER'
  ];
  const validMethods: PaymentMethod[] = ['Cash', 'UPI', 'Bank', 'Credit'];
  const validConfirmFields: ConfirmableField[] = [
    'amount',
    'type',
    'category',
    'person',
    'dateISO',
    'paymentMethod'
  ];

  const llmDrafts: ParsedTransactionDraft[] = rawList.map((item, idx) => {
    const tType: TransactionType = validTypes.includes(item.type) ? item.type : 'EXPENSE';
    const pMethod: PaymentMethod = validMethods.includes(item.paymentMethod)
      ? item.paymentMethod
      : tType === 'LENA' || tType === 'DENA'
      ? 'Credit'
      : 'Cash';
    const rawAmt = typeof item.amount === 'number' && item.amount > 0 ? item.amount : null;
    const allowedCats = CATEGORIES_BY_TYPE[tType];
    const cat = allowedCats.includes(item.category) ? item.category : allowedCats[0];

    const confirmFields: ConfirmableField[] = Array.isArray(item.ambiguousFields)
      ? item.ambiguousFields.filter((f: any) => validConfirmFields.includes(f))
      : [];
    if (!rawAmt && !confirmFields.includes('amount')) confirmFields.push('amount');

    const initConfidence: ExtractionConfidence = !rawAmt
      ? 'LOW'
      : confirmFields.length > 0
      ? 'MEDIUM'
      : 'HIGH';

    return {
      id: `gemini-draft-${Date.now()}-${idx}`,
      amount: rawAmt,
      currency: 'INR',
      type: tType,
      category: cat,
      person: item.person ? String(item.person).trim() : null,
      dateISO: /^\d{4}-\d{2}-\d{2}$/.test(item.dateISO) ? item.dateISO : todayISO,
      paymentMethod: pMethod,
      note: item.note ? String(item.note).trim() : effectiveWorkingTranscript,
      sourceClause: item.sourceClause
        ? String(item.sourceClause).trim()
        : item.note
        ? String(item.note).trim()
        : effectiveWorkingTranscript,
      confidence: initConfidence,
      confidenceReasons:
        initConfidence === 'HIGH'
          ? ['Extracted by Gemini AI and verified against transcript signals.']
          : ['Requires user review on highlighted fields.'],
      fieldsRequiringConfirmation: confirmFields,
      validationWarnings: [],
      validationError: rawAmt ? null : 'Amount missing — please enter ₹ amount.'
    };
  });

  // Run mandatory Stage E Critic over Gemini's extraction!
  const { validatedDrafts, report } = validateExtractedTransactions({
    transcriptRecord,
    normalized,
    segments,
    drafts: llmDrafts
  });

  const financialSummary = calculateFinancialSummary(validatedDrafts);
  const anyMissing = validatedDrafts.some((d) => d.amount === null || d.amount <= 0);
  const hasWarnings =
    report.issues.some((i) => i.severity === 'WARNING') ||
    validatedDrafts.some((d) => d.validationWarnings.length > 0 || d.confidence !== 'HIGH');

  return {
    transcriptRecord,
    rawTranscript: transcriptRecord.originalTranscript,
    normalizedTranscript: normalized.canonicalText,
    segments: segments.map((s) => s.rawSlice),
    drafts: validatedDrafts,
    validation: report,
    financialSummary,
    hasErrors: validatedDrafts.length === 0 || anyMissing,
    hasWarnings,
    errorMessage: anyMissing ? 'Please enter the missing ₹ amount before confirming.' : null,
    engineUsed: 'GEMINI_AI'
  };
}
