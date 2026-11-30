import { describe, expect, it } from 'vitest';
import {
  BENCHMARK_CASES,
  BENCHMARK_FIXED_NOW,
  evaluateBenchmarkSuite
} from './pipeline/benchmarkSuite';
import { runTransactionPipeline } from './transactionParser';
import { validateExtractedTransactions } from './pipeline/validator';
import { normalizeUtterance } from './pipeline/normalizer';
import { segmentUtterance } from './pipeline/segmenter';
import { buildTranscriptRecord } from './pipeline/transcriptionStage';
import {
  calculateFinancialSummary,
  calculatePersonRelationships
} from './pipeline/financialCalculator';
import { answerBolohisabQuery } from './askBolohisabEngine';
import { SavedTransaction } from '../types/ledger';

describe('Bolohisab 50+ Utterance Automated Extraction & Accounting Benchmark', () => {
  it('contains at least 50 diverse benchmark utterances across all required categories', () => {
    expect(BENCHMARK_CASES.length).toBeGreaterThanOrEqual(50);
  });

  it('evaluates the full benchmark suite and reports accuracy metrics', () => {
    const metrics = evaluateBenchmarkSuite(BENCHMARK_CASES);

    console.log('\n=============================================================');
    console.log('BOLOHISAB TRANSACTION INTELLIGENCE BENCHMARK REPORT');
    console.log('=============================================================');
    console.log(`Total Test Utterances        : ${metrics.totalCases}`);
    console.log(`Total Expected Transactions  : ${metrics.totalExpectedTransactions}`);
    console.log(`Total Extracted Transactions : ${metrics.totalExtractedTransactions}`);
    console.log(`Transaction Count Accuracy   : ${metrics.transactionCountAccuracyPct}% (${metrics.exactCountMatchCases}/${metrics.totalCases})`);
    console.log(`Amount Accuracy              : ${metrics.amountAccuracyPct}% (${metrics.amountMatches}/${metrics.totalExpectedTransactions})`);
    console.log(`Direction / Type Accuracy    : ${metrics.typeAccuracyPct}% (${metrics.typeMatches}/${metrics.totalExpectedTransactions})`);
    console.log(`Category Accuracy            : ${metrics.categoryAccuracyPct}% (${metrics.categoryMatches}/${metrics.totalExpectedTransactions})`);
    console.log(`Party Accuracy               : ${metrics.partyAccuracyPct}% (${metrics.partyMatches}/${metrics.totalExpectedTransactions})`);
    console.log(`Missing Transaction Rate     : ${metrics.missingTransactionRatePct}% (${metrics.missingTransactions}/${metrics.totalExpectedTransactions})`);
    console.log(`Spurious Extra Extractions   : ${metrics.spuriousExtractions}`);
    console.log(`Incorrect Item Extractions   : ${metrics.incorrectExtractions}`);
    console.log(`Validation Failure Rate      : ${metrics.validationFailureRatePct}%`);
    console.log(`Financial Calc Accuracy      : ${metrics.financialCalcAccuracyPct}% (${metrics.financialCalcMatches}/${metrics.totalCases})`);
    if (metrics.failures.length > 0) {
      console.log('Failures:', JSON.stringify(metrics.failures, null, 2));
    }
    console.log('=============================================================\n');

    expect(metrics.transactionCountAccuracyPct).toBeGreaterThanOrEqual(95);
    expect(metrics.amountAccuracyPct).toBeGreaterThanOrEqual(95);
    expect(metrics.typeAccuracyPct).toBeGreaterThanOrEqual(95);
    expect(metrics.financialCalcAccuracyPct).toBeGreaterThanOrEqual(95);
  });

  it('handles the exact 4-item compound prompt utterance with accurate Net Cash Flow', () => {
    const utterance =
      'Aaj 240 ka samaan liya, 500 ka petrol bharwaya, 600 chai aur nashta kiya aur 1000 ka payment mila.';
    const res = runTransactionPipeline({
      originalTranscript: utterance,
      editedTranscript: utterance,
      now: BENCHMARK_FIXED_NOW
    });

    expect(res.drafts).toHaveLength(4);
    expect(res.drafts.map((d) => ({ amount: d.amount, type: d.type }))).toEqual([
      { amount: 240, type: 'EXPENSE' },
      { amount: 500, type: 'EXPENSE' },
      { amount: 600, type: 'EXPENSE' },
      { amount: 1000, type: 'INCOME' }
    ]);

    expect(res.financialSummary.totalIncome).toBe(1000);
    expect(res.financialSummary.totalExpense).toBe(1340);
    expect(res.financialSummary.netCashFlow).toBe(-340);
    expect(res.financialSummary.grossTransactionVolume).toBe(2340);
  });

  it('preserves immutable originalTranscript when user edits speech', () => {
    const res = runTransactionPipeline({
      originalTranscript: 'Aaj 500 ka mal kharida',
      editedTranscript: 'Aaj 700 ka maal kharida',
      now: BENCHMARK_FIXED_NOW
    });

    expect(res.transcriptRecord.originalTranscript).toBe('Aaj 500 ka mal kharida');
    expect(res.transcriptRecord.workingTranscript).toBe('Aaj 700 ka maal kharida');
    expect(res.transcriptRecord.wasUserCorrected).toBe(true);
    expect(res.drafts[0].amount).toBe(700);
  });

  it('Stage E Critic catches missing amounts and merged LLM extractions', () => {
    const utterance = 'Aaj 240 ka samaan liya, 500 ka petrol bharwaya aur 1000 ka payment mila';
    const tRec = buildTranscriptRecord({ originalTranscript: utterance });
    const norm = normalizeUtterance(tRec.workingTranscript);
    const segs = segmentUtterance(norm);

    // Simulate a flawed LLM response that dropped the ₹500 petrol transaction!
    const incompleteDrafts = [
      {
        id: 'sim-1',
        amount: 240,
        currency: 'INR' as const,
        type: 'EXPENSE' as const,
        category: 'Purchase / Stock (Maal)',
        person: null,
        dateISO: '2026-11-30',
        paymentMethod: 'Cash' as const,
        note: '240 ka samaan liya',
        sourceClause: 'Aaj 240 ka samaan liya',
        confidence: 'HIGH' as const,
        confidenceReasons: [],
        fieldsRequiringConfirmation: [],
        validationWarnings: [],
        validationError: null
      },
      {
        id: 'sim-2',
        amount: 1000,
        currency: 'INR' as const,
        type: 'INCOME' as const,
        category: 'Payment Received',
        person: null,
        dateISO: '2026-11-30',
        paymentMethod: 'Cash' as const,
        note: '1000 ka payment mila',
        sourceClause: '1000 ka payment mila',
        confidence: 'HIGH' as const,
        confidenceReasons: [],
        fieldsRequiringConfirmation: [],
        validationWarnings: [],
        validationError: null
      }
    ];

    const { report } = validateExtractedTransactions({
      transcriptRecord: tRec,
      normalized: norm,
      segments: segs,
      drafts: incompleteDrafts
    });

    expect(report.isPlausible).toBe(false);
    expect(report.unaccountedAmounts).toEqual([500]);
    expect(report.issues.some((i) => i.code === 'UNACCOUNTED_AMOUNT')).toBe(true);
    expect(report.issues.some((i) => i.code === 'COUNT_MISMATCH')).toBe(true);
  });

  it('Stage F Financial Calculator never conflates lending/borrowing/transfers into Cash Flow', () => {
    const summary = calculateFinancialSummary([
      { amount: 2000, type: 'INCOME' },
      { amount: 500, type: 'EXPENSE' },
      { amount: 3000, type: 'LENA' },
      { amount: 1000, type: 'REPAYMENT_IN' },
      { amount: 4000, type: 'DENA' },
      { amount: 1500, type: 'REPAYMENT_OUT' },
      { amount: 5000, type: 'TRANSFER' }
    ]);

    expect(summary.totalIncome).toBe(2000);
    expect(summary.totalExpense).toBe(500);
    expect(summary.netCashFlow).toBe(1500); // Strictly 2000 - 500
    expect(summary.receivablesCreated).toBe(3000);
    expect(summary.repaymentsReceived).toBe(1000);
    expect(summary.netReceivablesChange).toBe(2000); // 3000 - 1000
    expect(summary.payablesCreated).toBe(4000);
    expect(summary.repaymentsMade).toBe(1500);
    expect(summary.netPayablesChange).toBe(2500); // 4000 - 1500
    expect(summary.totalTransfers).toBe(5000);
    expect(summary.grossTransactionVolume).toBe(17000);
  });

  it('reconciles balance assertions ("I took ₹4,000 from Mantu, returned ₹3,000, and now ₹1,000 remains") without double-counting', () => {
    const utterance = 'I took ₹4,000 from Mantu, returned ₹3,000, and now ₹1,000 remains.';
    const res = runTransactionPipeline({
      originalTranscript: utterance,
      editedTranscript: utterance,
      now: BENCHMARK_FIXED_NOW
    });

    expect(res.drafts).toHaveLength(2);
    expect(res.drafts[0]).toMatchObject({
      amount: 4000,
      type: 'DENA',
      person: 'Mantu'
    });
    expect(res.drafts[1]).toMatchObject({
      amount: 3000,
      type: 'REPAYMENT_OUT',
      person: 'Mantu'
    });

    expect(res.financialSummary.payablesCreated).toBe(4000);
    expect(res.financialSummary.repaymentsMade).toBe(3000);
    expect(res.financialSummary.netPayablesChange).toBe(1000);
    expect(res.validation.reconciliationAssertions).toHaveLength(1);
    expect(res.validation.reconciliationAssertions[0].status).toBe('VERIFIED');
    expect(res.validation.reconciliationAssertions[0].assertedBalance).toBe(1000);

    // Also verify discrepancy detection if the user says "now ₹500 remains" when 4000 - 3000 = 1000
    const badRes = runTransactionPipeline({
      originalTranscript: 'I took ₹4,000 from Mantu, returned ₹3,000, and now ₹500 remains.',
      now: BENCHMARK_FIXED_NOW
    });
    expect(badRes.drafts).toHaveLength(2);
    expect(badRes.validation.reconciliationAssertions[0].status).toBe('DISCREPANCY');
    expect(badRes.hasWarnings).toBe(true);
  });

  it('interprets historical settlements ("Ab sirf 500 baaki hai", "Hisab clear kar diya", "Usne mujhe paise wapas kar diye", "Maine uska udhaar chuka diya") against existing ledger', () => {
    const existingLedger: SavedTransaction[] = [
      {
        id: 'hist-1',
        amount: 2000,
        type: 'LENA',
        category: 'Udhaar Diya (Lent)',
        person: 'Ramesh',
        dateISO: '2026-11-25',
        createdAt: 1000,
        updatedAt: 1000,
        paymentMethod: 'Credit',
        note: 'Ramesh ko 2000 udhaar diye',
        spokenTranscript: 'Ramesh ko 2000 udhaar diye',
        locale: 'hi-IN'
      }
    ];

    // 1. "Ab sirf 500 baaki hai" -> implies ₹1,500 REPAYMENT_IN from Ramesh
    const r1 = runTransactionPipeline({
      originalTranscript: 'Ab sirf 500 baaki hai.',
      existingTransactions: existingLedger,
      now: BENCHMARK_FIXED_NOW
    });
    expect(r1.drafts).toHaveLength(1);
    expect(r1.drafts[0].type).toBe('REPAYMENT_IN');
    expect(r1.drafts[0].amount).toBe(1500);
    expect(r1.drafts[0].person).toBe('Ramesh');

    // 2. "Usne mujhe paise wapas kar diye" -> settles Ramesh's ₹2,000 receivable
    const r2 = runTransactionPipeline({
      originalTranscript: 'Usne mujhe paise wapas kar diye.',
      existingTransactions: existingLedger,
      now: BENCHMARK_FIXED_NOW
    });
    expect(r2.drafts[0].type).toBe('REPAYMENT_IN');
    expect(r2.drafts[0].amount).toBe(2000);
    expect(r2.drafts[0].person).toBe('Ramesh');

    // 3. "Maine uska udhaar chuka diya" against Mantu's ₹1,000 payable
    const payableLedger: SavedTransaction[] = [
      {
        id: 'hist-2',
        amount: 4000,
        type: 'DENA',
        category: 'Udhaar Liya (Borrowed)',
        person: 'Mantu',
        dateISO: '2026-11-20',
        createdAt: 1000,
        updatedAt: 1000,
        paymentMethod: 'Credit',
        note: 'Borrowed 4000 from Mantu',
        spokenTranscript: 'I took 4000 from Mantu',
        locale: 'en-IN'
      },
      {
        id: 'hist-3',
        amount: 3000,
        type: 'REPAYMENT_OUT',
        category: 'Udhaar Chukaya (Debt Repaid)',
        person: 'Mantu',
        dateISO: '2026-11-21',
        createdAt: 2000,
        updatedAt: 2000,
        paymentMethod: 'Cash',
        note: 'Returned 3000 to Mantu',
        spokenTranscript: 'Returned 3000',
        locale: 'en-IN'
      }
    ];
    const r3 = runTransactionPipeline({
      originalTranscript: 'Maine uska udhaar chuka diya.',
      existingTransactions: payableLedger,
      now: BENCHMARK_FIXED_NOW
    });
    expect(r3.drafts[0].type).toBe('REPAYMENT_OUT');
    expect(r3.drafts[0].amount).toBe(1000);
    expect(r3.drafts[0].person).toBe('Mantu');
  });

  it('grounds Ask Bolohisab answers and Person Relationship balances in deterministic ledger data', () => {
    const sampleLedger: SavedTransaction[] = [
      {
        id: 'tx-1',
        amount: 500,
        type: 'EXPENSE',
        category: 'Fuel / Petrol',
        person: null,
        dateISO: '2026-11-30',
        createdAt: 1000,
        updatedAt: 1000,
        paymentMethod: 'Cash',
        note: 'Petrol',
        spokenTranscript: 'Aaj 500 petrol bharwaya',
        locale: 'hi-IN'
      },
      {
        id: 'tx-2',
        amount: 4000,
        type: 'DENA',
        category: 'Udhaar Liya (Borrowed)',
        person: 'Mantu',
        dateISO: '2026-10-15',
        createdAt: 2000,
        updatedAt: 2000,
        paymentMethod: 'Credit',
        note: 'Borrowed from Mantu',
        spokenTranscript: 'I took 4000 from Mantu',
        locale: 'en-IN'
      },
      {
        id: 'tx-3',
        amount: 3000,
        type: 'REPAYMENT_OUT',
        category: 'Udhaar Chukaya (Debt Repaid)',
        person: 'Mantu',
        dateISO: '2026-11-10',
        createdAt: 3000,
        updatedAt: 3000,
        paymentMethod: 'Cash',
        note: 'Repaid Mantu',
        spokenTranscript: 'Returned 3000 to Mantu',
        locale: 'en-IN'
      },
      {
        id: 'tx-4',
        amount: 2500,
        type: 'LENA',
        category: 'Udhaar Diya (Lent)',
        person: 'Ramesh',
        dateISO: '2026-11-28',
        createdAt: 4000,
        updatedAt: 4000,
        paymentMethod: 'Credit',
        note: 'Lent to Ramesh',
        spokenTranscript: 'Ramesh ko 2500 udhaar diye',
        locale: 'hi-IN'
      }
    ];

    const rels = calculatePersonRelationships(sampleLedger);
    const mantuRel = rels.find((r) => r.personKey === 'mantu')!;
    expect(mantuRel.outstandingPayable).toBe(1000);
    expect(mantuRel.status).toBe('DENA_BAAKI');

    const q1 = answerBolohisabQuery('Aaj kitna kharch kiya?', sampleLedger, '2026-11-30');
    expect(q1.headlineValue).toBe('−₹500');

    const q2 = answerBolohisabQuery('Mantu ko kitne paise dene hain?', sampleLedger, '2026-11-30');
    expect(q2.headlineValue).toBe('₹1,000');

    const q3 = answerBolohisabQuery('Ramesh se kitna lena baaki hai?', sampleLedger, '2026-11-30');
    expect(q3.headlineValue).toBe('₹2,500');

    const q4 = answerBolohisabQuery('Petrol par kitna kharch hua?', sampleLedger, '2026-11-30');
    expect(q4.headlineValue).toBe('₹500');

    const q5 = answerBolohisabQuery('Maine last month kitna udhaar liya?', sampleLedger, '2026-11-30');
    expect(q5.headlineValue).toBe('₹4,000');

    const q6 = answerBolohisabQuery('Mera total outstanding kitna hai?', sampleLedger, '2026-11-30');
    expect(q6.headlineValue).toBe('Lena ₹2,500 · Dena ₹1,000');
  });
});
