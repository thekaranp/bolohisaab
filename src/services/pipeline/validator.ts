import {
  ConfirmableField,
  ParsedTransactionDraft,
  ReconciliationAssertion,
  SavedTransaction,
  TranscriptRecord,
  ValidationIssue,
  ValidationReport
} from '../../types/ledger';
import { calculateFinancialSummary, findPersonRelationship } from './financialCalculator';
import { NormalizedUtterance } from './normalizer';
import { TransactionSegment } from './segmenter';

function addConfirmField(draft: ParsedTransactionDraft, field: ConfirmableField) {
  if (!draft.fieldsRequiringConfirmation.includes(field)) {
    draft.fieldsRequiringConfirmation.push(field);
  }
}

function addDraftWarning(draft: ParsedTransactionDraft, warning: string) {
  if (!draft.validationWarnings.includes(warning)) {
    draft.validationWarnings.push(warning);
  }
}

/**
 * STAGE E: Independent Validation, Critic & Reconciliation Layer
 *
 * Audits extracted transaction drafts (from either Deterministic NLU or Gemini AI)
 * against the original/working transcript, normalized monetary spans, balance assertions,
 * and historical ledger relationships.
 */
export function validateExtractedTransactions(options: {
  transcriptRecord: TranscriptRecord;
  normalized: NormalizedUtterance;
  segments: TransactionSegment[];
  drafts: ParsedTransactionDraft[];
  existingTransactions?: SavedTransaction[];
}): {
  validatedDrafts: ParsedTransactionDraft[];
  report: ValidationReport;
} {
  const {
    transcriptRecord,
    normalized,
    segments,
    existingTransactions = []
  } = options;

  const drafts: ParsedTransactionDraft[] = options.drafts.map((d) => ({
    ...d,
    fieldsRequiringConfirmation: [...(d.fieldsRequiringConfirmation || [])],
    validationWarnings: [...(d.validationWarnings || [])],
    confidenceReasons: [...(d.confidenceReasons || [])]
  }));

  const issues: ValidationIssue[] = [];
  const reconciliationAssertions: ReconciliationAssertion[] = [];

  // 1. Propagate ASR / Transcription suspicions
  for (const suspicion of transcriptRecord.asrSuspicions) {
    issues.push({
      code: 'ASR_SUSPICION',
      severity: 'WARNING',
      message: suspicion
    });
  }

  // 2. Evaluate Intra-Narrative Balance Assertions (e.g. "I took ₹4,000 from Mantu, returned ₹3,000, and now ₹1,000 remains")
  if (normalized.balanceAssertionSpans && normalized.balanceAssertionSpans.length > 0) {
    const batchSummary = calculateFinancialSummary(drafts);
    const primaryPerson = drafts.find((d) => d.person)?.person || null;
    const netBatchPayable = batchSummary.netPayablesChange; // DENA - REPAYMENT_OUT
    const netBatchReceivable = batchSummary.netReceivablesChange; // LENA - REPAYMENT_IN

    const computedNet =
      Math.abs(netBatchPayable) >= Math.abs(netBatchReceivable)
        ? Math.abs(netBatchPayable)
        : Math.abs(netBatchReceivable);

    const directionLabel =
      netBatchPayable > 0
        ? `Remaining Payable (Dena Baaki)${primaryPerson ? ` to ${primaryPerson}` : ''}`
        : netBatchReceivable > 0
        ? `Remaining Receivable (Lena Baaki)${primaryPerson ? ` from ${primaryPerson}` : ''}`
        : 'Remaining Balance';

    for (const bSpan of normalized.balanceAssertionSpans) {
      const matchesBatch = Math.abs(bSpan.value - computedNet) < 0.01;
      if (matchesBatch) {
        reconciliationAssertions.push({
          rawClause: `₹${bSpan.value.toLocaleString('en-IN')} remaining`,
          assertedBalance: bSpan.value,
          person: primaryPerson,
          status: 'VERIFIED',
          computedExpectedBalance: computedNet,
          directionLabel,
          message: `Reconciled ✓: ${directionLabel} is ₹${computedNet.toLocaleString(
            'en-IN'
          )} (assertion verified and not double-counted as an extra transaction).`
        });
      } else {
        const msg = `Reconciliation discrepancy: Speech stated ₹${bSpan.value.toLocaleString(
          'en-IN'
        )} remains, but extracted transactions leave ₹${computedNet.toLocaleString(
          'en-IN'
        )}. Please verify the amounts.`;
        reconciliationAssertions.push({
          rawClause: `₹${bSpan.value.toLocaleString('en-IN')} remaining`,
          assertedBalance: bSpan.value,
          person: primaryPerson,
          status: 'DISCREPANCY',
          computedExpectedBalance: computedNet,
          directionLabel,
          message: msg
        });
        issues.push({
          code: 'RECONCILIATION_DISCREPANCY',
          severity: 'WARNING',
          message: msg
        });
      }
    }
  }

  // 3. Propagate Historical Reconciliation Warnings / Settlements from Drafts
  for (const draft of drafts) {
    for (const w of draft.validationWarnings) {
      if (w.startsWith('Reconciliation discrepancy:')) {
        reconciliationAssertions.push({
          rawClause: draft.sourceClause,
          assertedBalance: draft.amount,
          person: draft.person,
          status: 'UNVERIFIED_NO_HISTORY',
          computedExpectedBalance: null,
          message: w
        });
        issues.push({
          code: 'RECONCILIATION_DISCREPANCY',
          severity: 'WARNING',
          message: w,
          relatedDraftId: draft.id
        });
      } else if (w.startsWith('Reconciled with Khata:')) {
        const rel = findPersonRelationship(existingTransactions, draft.person);
        reconciliationAssertions.push({
          rawClause: draft.sourceClause,
          assertedBalance: 0,
          person: draft.person,
          status: 'HISTORICAL_SETTLEMENT',
          computedExpectedBalance: rel ? Math.abs(rel.netBalance) : draft.amount,
          message: w
        });
      }
    }
  }

  // 4. Check for Missing Amounts on individual drafts
  for (const draft of drafts) {
    if (draft.amount === null || isNaN(draft.amount) || draft.amount <= 0) {
      addConfirmField(draft, 'amount');
      draft.confidence = 'LOW';
      draft.validationError =
        draft.validationError ||
        'Amount is missing or ₹0. Please enter the exact ₹ amount before saving.';
      issues.push({
        code: 'MISSING_AMOUNT',
        severity: 'ERROR',
        message: `Missing ₹ amount for "${draft.sourceClause || draft.category}".`,
        relatedDraftId: draft.id,
        sourceSnippet: draft.sourceClause
      });
    }
  }

  // 5. Reconcile Monetary Spans in Transcript vs Extracted Draft Amounts
  const expectedMonetarySpans = normalized.monetarySpans;
  const matchedSpanIndices = new Set<number>();
  const matchedDraftIds = new Set<string>();

  for (const draft of drafts) {
    if (draft.amount === null || draft.amount <= 0) continue;

    const exactSpan = expectedMonetarySpans.find(
      (sp) =>
        !matchedSpanIndices.has(sp.index) &&
        (Math.abs(sp.value - draft.amount!) < 0.01 ||
          (sp.rateCalculation && Math.abs(sp.rateCalculation.impliedTotal - draft.amount!) < 0.01))
    );

    if (exactSpan) {
      matchedSpanIndices.add(exactSpan.index);
      matchedDraftIds.add(draft.id);
    } else if (draft.validationWarnings.some((w) => w.startsWith('Reconciled with Khata:'))) {
      // Historical balance delta ("ab sirf 500 baaki" -> 1500 repayment) accounts for the assertion span
      if (expectedMonetarySpans.length === 1) {
        matchedSpanIndices.add(expectedMonetarySpans[0].index);
        matchedDraftIds.add(draft.id);
      }
    }
  }

  // 6. Detect Potentially Merged Transactions (e.g. two separate spans summed into 1 draft)
  const unmatchedSpans = expectedMonetarySpans.filter((sp) => !matchedSpanIndices.has(sp.index));
  if (unmatchedSpans.length >= 2) {
    for (const draft of drafts) {
      if (draft.amount === null || matchedDraftIds.has(draft.id)) continue;
      const sumUnmatched = unmatchedSpans.reduce((s, sp) => s + sp.value, 0);
      if (Math.abs(draft.amount - sumUnmatched) < 0.01) {
        const msg = `₹${draft.amount.toLocaleString('en-IN')} appears to merge ${
          unmatchedSpans.length
        } separate amounts (${unmatchedSpans
          .map((u) => '₹' + u.value)
          .join(' + ')}). Split if these were separate events.`;
        addDraftWarning(draft, msg);
        addConfirmField(draft, 'amount');
        draft.confidence = 'LOW';
        issues.push({
          code: 'POTENTIAL_MERGED_AMOUNTS',
          severity: 'WARNING',
          message: msg,
          relatedDraftId: draft.id
        });
        unmatchedSpans.forEach((u) => matchedSpanIndices.add(u.index));
      }
    }
  }

  // Remaining unaccounted monetary amounts in transcript
  const finalUnaccountedSpans = expectedMonetarySpans.filter(
    (sp) => !matchedSpanIndices.has(sp.index)
  );
  const unaccountedAmounts = finalUnaccountedSpans.map((sp) => sp.value);

  for (const miss of finalUnaccountedSpans) {
    issues.push({
      code: 'UNACCOUNTED_AMOUNT',
      severity: 'WARNING',
      message: `Amount ₹${miss.value.toLocaleString('en-IN')} ("${miss.rawText}") in your transcript was not extracted into any entry.`,
      unaccountedAmount: miss.value,
      sourceSnippet: miss.rawText
    });
  }

  // 7. Detect Unsupported / Hallucinated Amounts or Parties
  const allTranscriptNumbers = new Set<number>();
  for (const sp of normalized.numberSpans) {
    allTranscriptNumbers.add(sp.value);
    if (sp.rateCalculation) {
      allTranscriptNumbers.add(sp.rateCalculation.impliedTotal);
    }
  }

  const lowerWorking = transcriptRecord.workingTranscript.toLowerCase();

  for (const draft of drafts) {
    const isHistoricalInferred = draft.validationWarnings.some((w) =>
      w.startsWith('Reconciled with Khata:')
    );

    if (
      !isHistoricalInferred &&
      draft.amount !== null &&
      draft.amount > 0 &&
      normalized.numberSpans.length > 0
    ) {
      const existsInText = [...allTranscriptNumbers].some(
        (v) => Math.abs(v - draft.amount!) < 0.01
      );
      if (!existsInText) {
        const msg = `Extracted amount ₹${draft.amount} does not directly appear in the transcript — please verify.`;
        addDraftWarning(draft, msg);
        addConfirmField(draft, 'amount');
        draft.confidence = 'LOW';
        issues.push({
          code: 'AMBIGUOUS_RATE_AMOUNT',
          severity: 'WARNING',
          message: msg,
          relatedDraftId: draft.id
        });
      }
    }

    if (draft.person && !isHistoricalInferred) {
      const firstToken = draft.person.split(/\s+/)[0].toLowerCase();
      if (firstToken.length >= 3 && !lowerWorking.includes(firstToken)) {
        const msg = `Party "${draft.person}" was not found verbatim in transcript — please confirm name.`;
        addDraftWarning(draft, msg);
        addConfirmField(draft, 'person');
        if (draft.confidence === 'HIGH') draft.confidence = 'MEDIUM';
      }
    }
  }

  // 8. Detect Duplicate Extractions
  const seenSignatures = new Map<string, number>();
  for (const draft of drafts) {
    if (draft.amount === null) continue;
    const sig = `${draft.amount}|${draft.type}|${draft.category}|${(draft.person || '').toLowerCase()}`;
    const prevCount = seenSignatures.get(sig) || 0;
    seenSignatures.set(sig, prevCount + 1);

    const spanOccurrences = expectedMonetarySpans.filter(
      (sp) => Math.abs(sp.value - draft.amount!) < 0.01
    ).length;

    if (prevCount + 1 > Math.max(1, spanOccurrences)) {
      const msg = `Possible duplicate transaction for ₹${draft.amount} (${draft.category}). Remove if repeated.`;
      addDraftWarning(draft, msg);
      draft.confidence = 'LOW';
      issues.push({
        code: 'DUPLICATE_TRANSACTION',
        severity: 'WARNING',
        message: msg,
        relatedDraftId: draft.id
      });
    }
  }

  // 9. Semantic Direction Critic (Lending vs Repayment vs Income vs Expense)
  for (const draft of drafts) {
    const clauseLower = (draft.sourceClause || '').toLowerCase();

    if (
      ['LENA', 'DENA', 'REPAYMENT_IN', 'REPAYMENT_OUT'].includes(draft.type) &&
      !draft.person
    ) {
      const msg = 'Who is this Udhaar / Repayment with? Please fill Person / Party.';
      if (draft.validationWarnings.length === 0) {
        addDraftWarning(draft, msg);
      }
      addConfirmField(draft, 'person');
      if (draft.confidence === 'HIGH') draft.confidence = 'MEDIUM';
      if (!issues.some((i) => i.relatedDraftId === draft.id && i.code === 'MISSING_PARTY_FOR_CREDIT')) {
        issues.push({
          code: 'MISSING_PARTY_FOR_CREDIT',
          severity: 'WARNING',
          message: msg,
          relatedDraftId: draft.id
        });
      }
    }

    if (
      /(?:^|\s)(?:wapas|waapas|वापस|chukaya|chuka diya|चुकाया|चुका दिया|lauta diye|लौटा दिए)(?=$|\s)/i.test(
        clauseLower
      ) &&
      !['REPAYMENT_IN', 'REPAYMENT_OUT'].includes(draft.type)
    ) {
      const msg =
        'Phrase mentions returning/repaying ("wapas / chukaya") — verify whether this is a Repayment rather than new Udhaar/Expense.';
      addDraftWarning(draft, msg);
      addConfirmField(draft, 'type');
      if (draft.confidence === 'HIGH') draft.confidence = 'MEDIUM';
    }

    if (
      /(?:^|\s)(?:udhaar diye|udhar diye|उधार दिए|उधार दिया)(?=$|\s)/i.test(clauseLower) &&
      draft.type === 'EXPENSE'
    ) {
      const msg =
        'Phrase mentions lending ("udhaar diye") — verify if Type should be Lena Hai (Receivable) instead of Expense.';
      addDraftWarning(draft, msg);
      addConfirmField(draft, 'type');
      draft.confidence = 'LOW';
    }

    if (draft.fieldsRequiringConfirmation.includes('type') && draft.validationWarnings.length > 0) {
      issues.push({
        code: 'AMBIGUOUS_DIRECTION',
        severity: 'WARNING',
        message: draft.validationWarnings[0],
        relatedDraftId: draft.id
      });
    }
    if (draft.fieldsRequiringConfirmation.includes('dateISO')) {
      issues.push({
        code: 'UNCERTAIN_DATE',
        severity: 'WARNING',
        message: `Uncertain date on Entry (${draft.sourceClause}) — verify date.`,
        relatedDraftId: draft.id
      });
    }
  }

  // 10. Plausibility of Transaction Count vs Detected Event Count
  const expectedEventCount = Math.max(segments.length, expectedMonetarySpans.length);
  if (expectedEventCount > 0 && drafts.length < expectedEventCount) {
    issues.push({
      code: 'COUNT_MISMATCH',
      severity: 'WARNING',
      message: `Speech appears to contain ${expectedEventCount} financial events, but only ${drafts.length} ${
        drafts.length === 1 ? 'entry was' : 'entries were'
      } extracted.`
    });
  }

  const hasBlockingError = issues.some((i) => i.severity === 'ERROR');
  const hasDiscrepancy = reconciliationAssertions.some((r) => r.status === 'DISCREPANCY');
  const isPlausible =
    !hasBlockingError &&
    !hasDiscrepancy &&
    unaccountedAmounts.length === 0 &&
    drafts.length > 0 &&
    drafts.length >= expectedMonetarySpans.length;

  return {
    validatedDrafts: drafts,
    report: {
      isPlausible,
      issues,
      unaccountedAmounts,
      reconciliationAssertions,
      expectedEventCount,
      extractedCount: drafts.length
    }
  };
}
