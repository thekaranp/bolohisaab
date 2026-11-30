export type TransactionType =
  | 'INCOME'
  | 'EXPENSE'
  | 'LENA'
  | 'DENA'
  | 'REPAYMENT_IN'
  | 'REPAYMENT_OUT'
  | 'TRANSFER';

export type PaymentMethod = 'Cash' | 'UPI' | 'Bank' | 'Credit';

export type SpeechLocale = 'hi-IN' | 'en-IN';

export type ExtractionConfidence = 'HIGH' | 'MEDIUM' | 'LOW';

export type ConfirmableField =
  | 'amount'
  | 'type'
  | 'category'
  | 'person'
  | 'dateISO'
  | 'paymentMethod';

export type ValidationIssueCode =
  | 'UNACCOUNTED_AMOUNT'
  | 'POTENTIAL_MERGED_AMOUNTS'
  | 'DUPLICATE_TRANSACTION'
  | 'MISSING_AMOUNT'
  | 'MISSING_PARTY_FOR_CREDIT'
  | 'AMBIGUOUS_DIRECTION'
  | 'CONFLICTING_DIRECTION'
  | 'UNCERTAIN_DATE'
  | 'AMBIGUOUS_RATE_AMOUNT'
  | 'ASR_SUSPICION'
  | 'COUNT_MISMATCH'
  | 'RECONCILIATION_DISCREPANCY'
  | 'HISTORICAL_CONTEXT_NOTE';

export interface ValidationIssue {
  code: ValidationIssueCode;
  severity: 'ERROR' | 'WARNING' | 'INFO';
  message: string;
  relatedDraftId?: string;
  unaccountedAmount?: number;
  sourceSnippet?: string;
}

export interface ReconciliationAssertion {
  rawClause: string;
  assertedBalance: number | null;
  person: string | null;
  status: 'VERIFIED' | 'DISCREPANCY' | 'HISTORICAL_SETTLEMENT' | 'UNVERIFIED_NO_HISTORY';
  computedExpectedBalance: number | null;
  directionLabel?: string;
  message: string;
}

export interface TranscriptRecord {
  originalTranscript: string;
  workingTranscript: string;
  wasUserCorrected: boolean;
  locale: SpeechLocale;
  asrSuspicions: string[];
}

export interface ParsedTransactionDraft {
  id: string;
  amount: number | null;
  currency: 'INR';
  type: TransactionType;
  category: string;
  person: string | null;
  dateISO: string; // YYYY-MM-DD
  paymentMethod: PaymentMethod;
  note: string;
  sourceClause: string;
  confidence: ExtractionConfidence;
  confidenceReasons: string[];
  fieldsRequiringConfirmation: ConfirmableField[];
  validationWarnings: string[];
  validationError?: string | null;
}

export interface SavedTransaction {
  id: string;
  amount: number;
  currency?: 'INR';
  type: TransactionType;
  category: string;
  person: string | null;
  dateISO: string; // YYYY-MM-DD
  createdAt: number; // epoch ms
  updatedAt: number; // epoch ms
  paymentMethod: PaymentMethod;
  note: string;
  spokenTranscript: string; // Working transcript used for extraction
  originalTranscript?: string; // Immutable raw ASR transcript
  wasTranscriptCorrected?: boolean;
  sourceClause?: string;
  locale: SpeechLocale;
}

export interface ValidationReport {
  isPlausible: boolean;
  issues: ValidationIssue[];
  unaccountedAmounts: number[];
  reconciliationAssertions: ReconciliationAssertion[];
  expectedEventCount: number;
  extractedCount: number;
}

export interface FinancialSummary {
  totalIncome: number;
  totalExpense: number;
  netCashFlow: number; // Strictly totalIncome - totalExpense
  receivablesCreated: number; // LENA
  repaymentsReceived: number; // REPAYMENT_IN
  netReceivablesChange: number; // receivablesCreated - repaymentsReceived
  payablesCreated: number; // DENA
  repaymentsMade: number; // REPAYMENT_OUT
  netPayablesChange: number; // payablesCreated - repaymentsMade
  totalTransfers: number; // TRANSFER
  grossTransactionVolume: number; // Sum of absolute amounts (activity metric only)
  entryCount: number;
}

export interface PersonLedgerItem {
  transaction: SavedTransaction;
  runningNetBalance: number; // Positive = they owe user (Lena Baaki), Negative = user owes them (Dena Baaki)
  effectOnBalance: number;
}

export type SettlementStatus = 'LENA_BAAKI' | 'DENA_BAAKI' | 'SETTLED' | 'CASH_ONLY';

export interface PersonRelationshipSummary {
  personKey: string;
  displayName: string;
  totalLent: number; // LENA
  totalRepaymentIn: number; // REPAYMENT_IN
  totalBorrowed: number; // DENA
  totalRepaymentOut: number; // REPAYMENT_OUT
  totalCashIncome: number; // INCOME
  totalCashExpense: number; // EXPENSE
  netBalance: number; // > 0 means Lena Baaki (Receivable), < 0 means Dena Baaki (Payable), 0 means Settled
  outstandingReceivable: number; // max(0, netBalance)
  outstandingPayable: number; // max(0, -netBalance)
  status: SettlementStatus;
  lastUpdatedAt: number;
  lastQuote: string;
  transactionCount: number;
  history: PersonLedgerItem[]; // Chronological or reverse-chronological with running balance
}

export interface ParseResult {
  transcriptRecord: TranscriptRecord;
  rawTranscript: string;
  normalizedTranscript: string;
  segments: string[];
  drafts: ParsedTransactionDraft[];
  validation: ValidationReport;
  financialSummary: FinancialSummary;
  hasErrors: boolean;
  hasWarnings: boolean;
  errorMessage: string | null;
  engineUsed: 'DETERMINISTIC_NLU' | 'GEMINI_AI';
}

export type AppErrorCode =
  | 'MIC_PERMISSION_DENIED'
  | 'MIC_NOT_FOUND'
  | 'MIC_BUSY_OR_FAILED'
  | 'STT_UNSUPPORTED'
  | 'STT_NO_SPEECH'
  | 'STT_NETWORK_OR_ENGINE_ERROR'
  | 'PARSE_FAILED'
  | 'STORAGE_LOAD_FAILED'
  | 'STORAGE_SAVE_FAILED'
  | 'STORAGE_DELETE_FAILED';

export interface AppErrorState {
  code: AppErrorCode;
  title: string;
  message: string;
  recoverableAction?: string;
}

export const CATEGORIES_BY_TYPE: Record<TransactionType, string[]> = {
  EXPENSE: [
    'Purchase / Stock (Maal)',
    'Fuel / Petrol',
    'Food & Chai',
    'Groceries & Household',
    'Transport / Travel',
    'Bills & Electricity',
    'Shop / Home Rent',
    'Wages / Salary Paid',
    'Medical / Health',
    'General Expense'
  ],
  INCOME: [
    'Sales / Counter Sale',
    'Payment Received',
    'Freelance / Service',
    'Salary Received',
    'Commission / Bonus',
    'Other Income'
  ],
  LENA: [
    'Udhaar Diya (Lent)',
    'Credit Sale (Maal Udhaar)',
    'Customer Advance / Due'
  ],
  DENA: [
    'Udhaar Liya (Borrowed)',
    'Supplier Due (Maal Credit)',
    'Pending Bill / Payable'
  ],
  REPAYMENT_IN: [
    'Udhaar Wapas Mila (Recovery)',
    'Customer Dues Settled'
  ],
  REPAYMENT_OUT: [
    'Udhaar Chukaya (Debt Repaid)',
    'Supplier Dues Settled'
  ],
  TRANSFER: [
    'ATM Cash Withdrawal',
    'Cash Deposited to Bank',
    'Self Account Transfer'
  ]
};
