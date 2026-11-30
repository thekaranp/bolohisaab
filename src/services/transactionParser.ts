import { ParseResult, SavedTransaction, SpeechLocale } from '../types/ledger';
import { buildTranscriptRecord } from './pipeline/transcriptionStage';
import { normalizeUtterance } from './pipeline/normalizer';
import { segmentUtterance } from './pipeline/segmenter';
import { extractTransactionsFromSegments } from './pipeline/extractor';
import { validateExtractedTransactions } from './pipeline/validator';
import { calculateFinancialSummary } from './pipeline/financialCalculator';

/**
 * Helper to extract the primary monetary amount from a single clause
 * using Stage B normalization (filters dates, quantities, times, and resolves self-repairs).
 */
export function extractAmountFromClause(rawClause: string): number | null {
  const norm = normalizeUtterance(rawClause);
  if (norm.monetarySpans.length === 0) return null;
  return norm.monetarySpans[0].value;
}

export interface ParsePipelineOptions {
  originalTranscript?: string;
  editedTranscript?: string;
  locale?: SpeechLocale;
  now?: Date;
  existingTransactions?: SavedTransaction[];
}

/**
 * Orchestrates the 6-stage Transaction Intelligence Pipeline:
 * Stage A: Raw Speech & Transcription Preservation (`transcriptionStage.ts`)
 * Stage B: Language & Indian Monetary Normalization (`normalizer.ts`)
 * Stage C: Multi-Event Narrative Segmentation (`segmenter.ts`)
 * Stage D: Structured Per-Segment & Historical Context Extraction (`extractor.ts`)
 * Stage E: Independent Validation, Critic & Reconciliation Pass (`validator.ts`)
 * Stage F: Deterministic Accounting Summary (`financialCalculator.ts`)
 */
export function runTransactionPipeline(options: ParsePipelineOptions): ParseResult {
  const now = options.now || new Date();
  const existingTransactions = options.existingTransactions || [];
  const transcriptRecord = buildTranscriptRecord({
    originalTranscript: options.originalTranscript ?? options.editedTranscript ?? '',
    editedTranscript: options.editedTranscript,
    locale: options.locale || 'hi-IN'
  });

  if (!transcriptRecord.workingTranscript) {
    const emptySummary = calculateFinancialSummary([]);
    return {
      transcriptRecord,
      rawTranscript: transcriptRecord.originalTranscript,
      normalizedTranscript: '',
      segments: [],
      drafts: [],
      validation: {
        isPlausible: false,
        issues: [
          {
            code: 'MISSING_AMOUNT',
            severity: 'ERROR',
            message: 'No speech transcript was provided.'
          }
        ],
        unaccountedAmounts: [],
        reconciliationAssertions: [],
        expectedEventCount: 0,
        extractedCount: 0
      },
      financialSummary: emptySummary,
      hasErrors: true,
      hasWarnings: false,
      errorMessage:
        'No speech transcript was provided. Please speak a transaction or type what happened.',
      engineUsed: 'DETERMINISTIC_NLU'
    };
  }

  // Stage B: Language & Monetary Span Normalization
  const normalized = normalizeUtterance(transcriptRecord.workingTranscript);

  // Stage C: Multi-Event Narrative Segmentation
  const segments = segmentUtterance(normalized);

  // Stage D: Structured Extraction with Coreference & Historical Ledger Context
  const rawDrafts = extractTransactionsFromSegments(segments, now, existingTransactions);

  // Stage E: Validation, Critic & Balance Reconciliation Pass
  const { validatedDrafts, report } = validateExtractedTransactions({
    transcriptRecord,
    normalized,
    segments,
    drafts: rawDrafts,
    existingTransactions
  });

  // Stage F: Deterministic Financial Summary
  const financialSummary = calculateFinancialSummary(validatedDrafts);

  const anyMissingAmount = validatedDrafts.some(
    (d) => d.amount === null || isNaN(d.amount) || d.amount <= 0
  );
  const hasErrors = validatedDrafts.length === 0 || anyMissingAmount;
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
    hasErrors,
    hasWarnings,
    errorMessage: anyMissingAmount
      ? 'At least one extracted transaction is missing an amount (₹). Please fill or confirm the highlighted amount before saving.'
      : null,
    engineUsed: 'DETERMINISTIC_NLU'
  };
}

/**
 * Convenience wrapper compatible with existing callers and tests.
 */
export function parseSpokenTransactions(
  rawTranscript: string,
  now = new Date(),
  originalTranscript?: string,
  locale: SpeechLocale = 'hi-IN',
  existingTransactions: SavedTransaction[] = []
): ParseResult {
  return runTransactionPipeline({
    originalTranscript: originalTranscript ?? rawTranscript,
    editedTranscript: rawTranscript,
    locale,
    now,
    existingTransactions
  });
}
