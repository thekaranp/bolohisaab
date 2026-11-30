import { PaymentMethod, TransactionType } from '../../types/ledger';
import { runTransactionPipeline } from '../transactionParser';

export interface ExpectedDraftSpec {
  amount: number | null;
  type: TransactionType;
  category: string;
  person: string | null;
  dateISO?: string;
  paymentMethod?: PaymentMethod;
}

export interface BenchmarkCase {
  id: string;
  group: string;
  utterance: string;
  expectedDrafts: ExpectedDraftSpec[];
  expectedNetCashFlow: number;
  expectedIncome: number;
  expectedExpense: number;
  expectValidationFlag?: boolean; // True when ambiguous, missing amount, missing party, or ASR suspicion should trigger
}

// Reference date for deterministic benchmark runs: 2026-11-30
export const BENCHMARK_FIXED_NOW = new Date(2026, 10, 30, 14, 0, 0); // 30 Nov 2026 local

export const BENCHMARK_CASES: BenchmarkCase[] = [
  // =========================================================================
  // 1. SIMPLE EXPENSES (Hindi, Hinglish, English)
  // =========================================================================
  {
    id: 'EXP-01',
    group: 'Simple Expense',
    utterance: 'Aaj 500 rupaye petrol mein kharch hue.',
    expectedDrafts: [
      { amount: 500, type: 'EXPENSE', category: 'Fuel / Petrol', person: null, dateISO: '2026-11-30', paymentMethod: 'Cash' }
    ],
    expectedIncome: 0,
    expectedExpense: 500,
    expectedNetCashFlow: -500
  },
  {
    id: 'EXP-02',
    group: 'Simple Expense',
    utterance: 'आज 1500 रुपये का माल खरीदा',
    expectedDrafts: [
      { amount: 1500, type: 'EXPENSE', category: 'Purchase / Stock (Maal)', person: null, dateISO: '2026-11-30' }
    ],
    expectedIncome: 0,
    expectedExpense: 1500,
    expectedNetCashFlow: -1500
  },
  {
    id: 'EXP-03',
    group: 'Simple Expense',
    utterance: 'Paid 850 for electricity bill via UPI today',
    expectedDrafts: [
      { amount: 850, type: 'EXPENSE', category: 'Bills & Electricity', person: null, paymentMethod: 'UPI' }
    ],
    expectedIncome: 0,
    expectedExpense: 850,
    expectedNetCashFlow: -850
  },
  {
    id: 'EXP-04',
    group: 'Simple Expense',
    utterance: 'Makan malik ko 8000 kiraya diya bank transfer se',
    expectedDrafts: [
      { amount: 8000, type: 'EXPENSE', category: 'Shop / Home Rent', person: null, paymentMethod: 'Bank' }
    ],
    expectedIncome: 0,
    expectedExpense: 8000,
    expectedNetCashFlow: -8000
  },
  {
    id: 'EXP-05',
    group: 'Simple Expense (Vendor Role)',
    utterance: 'Driver ko 600 rupaye diye',
    expectedDrafts: [
      { amount: 600, type: 'EXPENSE', category: 'Wages / Salary Paid', person: null }
    ],
    expectedIncome: 0,
    expectedExpense: 600,
    expectedNetCashFlow: -600
  },
  {
    id: 'EXP-06',
    group: 'Simple Expense (Medical)',
    utterance: 'Doctor ko dikhane aur dawai mein 450 rupaye lage',
    expectedDrafts: [
      { amount: 450, type: 'EXPENSE', category: 'Medical / Health', person: null }
    ],
    expectedIncome: 0,
    expectedExpense: 450,
    expectedNetCashFlow: -450
  },

  // =========================================================================
  // 2. SIMPLE INCOME (Hinglish, Hindi, English)
  // =========================================================================
  {
    id: 'INC-01',
    group: 'Simple Income',
    utterance: 'Ramesh se 2,000 rupaye mile.',
    expectedDrafts: [
      { amount: 2000, type: 'INCOME', category: 'Payment Received', person: 'Ramesh' }
    ],
    expectedIncome: 2000,
    expectedExpense: 0,
    expectedNetCashFlow: 2000
  },
  {
    id: 'INC-02',
    group: 'Simple Income',
    utterance: 'आज की कुल बिक्री 12,500 रुपये रही',
    expectedDrafts: [
      { amount: 12500, type: 'INCOME', category: 'Sales / Counter Sale', person: null }
    ],
    expectedIncome: 12500,
    expectedExpense: 0,
    expectedNetCashFlow: 12500
  },
  {
    id: 'INC-03',
    group: 'Simple Income',
    utterance: 'Received 25000 salary in bank account',
    expectedDrafts: [
      { amount: 25000, type: 'INCOME', category: 'Salary Received', person: null, paymentMethod: 'Bank' }
    ],
    expectedIncome: 25000,
    expectedExpense: 0,
    expectedNetCashFlow: 25000
  },
  {
    id: 'INC-04',
    group: 'Simple Income',
    utterance: 'Mohan Sharma ne 1800 GPay bheje',
    expectedDrafts: [
      { amount: 1800, type: 'INCOME', category: 'Payment Received', person: 'Mohan Sharma', paymentMethod: 'UPI' }
    ],
    expectedIncome: 1800,
    expectedExpense: 0,
    expectedNetCashFlow: 1800
  },
  {
    id: 'INC-05',
    group: 'Simple Income',
    utterance: 'Received 4500 freelance payment from Rahul',
    expectedDrafts: [
      { amount: 4500, type: 'INCOME', category: 'Freelance / Service', person: 'Rahul' }
    ],
    expectedIncome: 4500,
    expectedExpense: 0,
    expectedNetCashFlow: 4500
  },

  // =========================================================================
  // 3. COMPOUND EXPENSES (Commas, Conjunctions, Coordinated Nouns)
  // =========================================================================
  {
    id: 'CMP-01',
    group: 'Compound Expenses',
    utterance: 'Subah 120 auto ka bhada diya, 80 ki chai pi aur 350 ki sabzi li.',
    expectedDrafts: [
      { amount: 120, type: 'EXPENSE', category: 'Transport / Travel', person: null },
      { amount: 80, type: 'EXPENSE', category: 'Food & Chai', person: null },
      { amount: 350, type: 'EXPENSE', category: 'Groceries & Household', person: null }
    ],
    expectedIncome: 0,
    expectedExpense: 550,
    expectedNetCashFlow: -550
  },
  {
    id: 'CMP-02',
    group: 'Compound Expenses (English SVO Ellipsis)',
    utterance: 'Spent 200 on chai, 500 on petrol and 300 on groceries',
    expectedDrafts: [
      { amount: 200, type: 'EXPENSE', category: 'Food & Chai', person: null },
      { amount: 500, type: 'EXPENSE', category: 'Fuel / Petrol', person: null },
      { amount: 300, type: 'EXPENSE', category: 'Groceries & Household', person: null }
    ],
    expectedIncome: 0,
    expectedExpense: 1000,
    expectedNetCashFlow: -1000
  },
  {
    id: 'CMP-03',
    group: 'Compound Expenses (Hindi Devanagari)',
    utterance: 'आज 300 का पेट्रोल डलवाया, 150 का नाश्ता किया और 900 का सामान खरीदा।',
    expectedDrafts: [
      { amount: 300, type: 'EXPENSE', category: 'Fuel / Petrol', person: null },
      { amount: 150, type: 'EXPENSE', category: 'Food & Chai', person: null },
      { amount: 900, type: 'EXPENSE', category: 'Purchase / Stock (Maal)', person: null }
    ],
    expectedIncome: 0,
    expectedExpense: 1350,
    expectedNetCashFlow: -1350
  },
  {
    id: 'CMP-04',
    group: 'Coordinated Noun Single Expense',
    utterance: 'Chai aur samosa mein 110 rupaye kharch hue',
    expectedDrafts: [
      { amount: 110, type: 'EXPENSE', category: 'Food & Chai', person: null }
    ],
    expectedIncome: 0,
    expectedExpense: 110,
    expectedNetCashFlow: -110
  },

  // =========================================================================
  // 4. MIXED INCOME & EXPENSE (Including User's Exact Prompt Utterance)
  // =========================================================================
  {
    id: 'MIX-01',
    group: 'Mixed Income & Expense',
    utterance: 'Aaj 240 ka samaan liya, 500 ka petrol bharwaya, 600 chai aur nashta kiya aur 1000 ka payment mila.',
    expectedDrafts: [
      { amount: 240, type: 'EXPENSE', category: 'Purchase / Stock (Maal)', person: null },
      { amount: 500, type: 'EXPENSE', category: 'Fuel / Petrol', person: null },
      { amount: 600, type: 'EXPENSE', category: 'Food & Chai', person: null },
      { amount: 1000, type: 'INCOME', category: 'Payment Received', person: null }
    ],
    expectedIncome: 1000,
    expectedExpense: 1340,
    expectedNetCashFlow: -340
  },
  {
    id: 'MIX-02',
    group: 'Mixed Income & Expense',
    utterance: 'Aaj 8000 ki sales hui, 2000 ka naya maal kharida aur 500 majdoori di.',
    expectedDrafts: [
      { amount: 8000, type: 'INCOME', category: 'Sales / Counter Sale', person: null },
      { amount: 2000, type: 'EXPENSE', category: 'Purchase / Stock (Maal)', person: null },
      { amount: 500, type: 'EXPENSE', category: 'Wages / Salary Paid', person: null }
    ],
    expectedIncome: 8000,
    expectedExpense: 2500,
    expectedNetCashFlow: 5500
  },
  {
    id: 'MIX-03',
    group: 'Mixed Income & Expense (English)',
    utterance: 'Received 3000 from Amit via UPI and paid 750 for wifi bill',
    expectedDrafts: [
      { amount: 3000, type: 'INCOME', category: 'Payment Received', person: 'Amit', paymentMethod: 'UPI' },
      { amount: 750, type: 'EXPENSE', category: 'Bills & Electricity', person: null }
    ],
    expectedIncome: 3000,
    expectedExpense: 750,
    expectedNetCashFlow: 2250
  },

  // =========================================================================
  // 5. LENDING (LENA HAI) & BORROWING (DENA HAI)
  // =========================================================================
  {
    id: 'CRD-01',
    group: 'Lending',
    utterance: 'Suresh ko 5,000 udhaar diye.',
    expectedDrafts: [
      { amount: 5000, type: 'LENA', category: 'Udhaar Diya (Lent)', person: 'Suresh', paymentMethod: 'Credit' }
    ],
    expectedIncome: 0,
    expectedExpense: 0,
    expectedNetCashFlow: 0
  },
  {
    id: 'CRD-02',
    group: 'Credit Sale',
    utterance: 'Ramesh Kirana ko 3500 ka maal udhaar becha',
    expectedDrafts: [
      { amount: 3500, type: 'LENA', category: 'Credit Sale (Maal Udhaar)', person: 'Ramesh Kirana' }
    ],
    expectedIncome: 0,
    expectedExpense: 0,
    expectedNetCashFlow: 0
  },
  {
    id: 'CRD-03',
    group: 'Borrowing',
    utterance: 'Mohan ko 3,000 dene hain.',
    expectedDrafts: [
      { amount: 3000, type: 'DENA', category: 'Udhaar Liya (Borrowed)', person: 'Mohan', paymentMethod: 'Credit' }
    ],
    expectedIncome: 0,
    expectedExpense: 0,
    expectedNetCashFlow: 0
  },
  {
    id: 'CRD-04',
    group: 'Supplier Credit Borrowing',
    utterance: 'Gupta Traders se 12000 ka maal udhaar liya',
    expectedDrafts: [
      { amount: 12000, type: 'DENA', category: 'Supplier Due (Maal Credit)', person: 'Gupta Traders' }
    ],
    expectedIncome: 0,
    expectedExpense: 0,
    expectedNetCashFlow: 0
  },
  {
    id: 'CRD-05',
    group: 'Borrowing (English)',
    utterance: 'Borrowed 4000 from Vikas today',
    expectedDrafts: [
      { amount: 4000, type: 'DENA', category: 'Udhaar Liya (Borrowed)', person: 'Vikas' }
    ],
    expectedIncome: 0,
    expectedExpense: 0,
    expectedNetCashFlow: 0
  },

  // =========================================================================
  // 6. REPAYMENTS & PARTIAL REPAYMENTS (REPAYMENT_IN / REPAYMENT_OUT)
  // =========================================================================
  {
    id: 'REP-01',
    group: 'Repayment Received',
    utterance: 'Ramesh ne udhaar ke 1500 rupaye wapas diye',
    expectedDrafts: [
      { amount: 1500, type: 'REPAYMENT_IN', category: 'Udhaar Wapas Mila (Recovery)', person: 'Ramesh' }
    ],
    expectedIncome: 0,
    expectedExpense: 0,
    expectedNetCashFlow: 0
  },
  {
    id: 'REP-02',
    group: 'Partial Repayment Received',
    utterance: 'Mohan se 2000 mein se 1200 rupaye mil gaye',
    expectedDrafts: [
      { amount: 1200, type: 'REPAYMENT_IN', category: 'Udhaar Wapas Mila (Recovery)', person: 'Mohan' }
    ],
    expectedIncome: 0,
    expectedExpense: 0,
    expectedNetCashFlow: 0
  },
  {
    id: 'REP-03',
    group: 'Repayment Made',
    utterance: 'Suresh ka 2000 udhaar chuka diya UPI se',
    expectedDrafts: [
      { amount: 2000, type: 'REPAYMENT_OUT', category: 'Udhaar Chukaya (Debt Repaid)', person: 'Suresh', paymentMethod: 'UPI' }
    ],
    expectedIncome: 0,
    expectedExpense: 0,
    expectedNetCashFlow: 0
  },
  {
    id: 'REP-04',
    group: 'Partial Repayment Made',
    utterance: 'Gupta Traders ko 5000 mein se 3000 lauta diye',
    expectedDrafts: [
      { amount: 3000, type: 'REPAYMENT_OUT', category: 'Udhaar Chukaya (Debt Repaid)', person: 'Gupta Traders' }
    ],
    expectedIncome: 0,
    expectedExpense: 0,
    expectedNetCashFlow: 0
  },
  {
    id: 'REP-05',
    group: 'Repayment Made (English)',
    utterance: 'Paid back 1000 to Amit in cash',
    expectedDrafts: [
      { amount: 1000, type: 'REPAYMENT_OUT', category: 'Udhaar Chukaya (Debt Repaid)', person: 'Amit', paymentMethod: 'Cash' }
    ],
    expectedIncome: 0,
    expectedExpense: 0,
    expectedNetCashFlow: 0
  },

  // =========================================================================
  // 7. INTERNAL TRANSFERS (Excluded from Income & Expense)
  // =========================================================================
  {
    id: 'TRF-01',
    group: 'Transfer',
    utterance: 'ATM se 5000 rupaye nikale',
    expectedDrafts: [
      { amount: 5000, type: 'TRANSFER', category: 'ATM Cash Withdrawal', person: null }
    ],
    expectedIncome: 0,
    expectedExpense: 0,
    expectedNetCashFlow: 0
  },
  {
    id: 'TRF-02',
    group: 'Transfer',
    utterance: 'Bank mein 10000 cash jama kiye',
    expectedDrafts: [
      { amount: 10000, type: 'TRANSFER', category: 'Cash Deposited to Bank', person: null }
    ],
    expectedIncome: 0,
    expectedExpense: 0,
    expectedNetCashFlow: 0
  },

  // =========================================================================
  // 8. MULTIPLE PEOPLE IN ONE UTTERANCE
  // =========================================================================
  {
    id: 'PPL-01',
    group: 'Multiple People',
    utterance: 'Ramesh ko 500 udhaar diye aur Suresh se 1200 rupaye mile',
    expectedDrafts: [
      { amount: 500, type: 'LENA', category: 'Udhaar Diya (Lent)', person: 'Ramesh' },
      { amount: 1200, type: 'INCOME', category: 'Payment Received', person: 'Suresh' }
    ],
    expectedIncome: 1200,
    expectedExpense: 0,
    expectedNetCashFlow: 1200
  },
  {
    id: 'PPL-02',
    group: 'Multiple People (Backward SOV Ellipsis)',
    utterance: 'Ramesh se 1000 aur Mohan se 2000 mile',
    expectedDrafts: [
      { amount: 1000, type: 'INCOME', category: 'Payment Received', person: 'Ramesh' },
      { amount: 2000, type: 'INCOME', category: 'Payment Received', person: 'Mohan' }
    ],
    expectedIncome: 3000,
    expectedExpense: 0,
    expectedNetCashFlow: 3000
  },
  {
    id: 'PPL-03',
    group: 'Multiple People (Distributive)',
    utterance: 'Ramesh aur Suresh ko 500-500 udhaar diye',
    expectedDrafts: [
      { amount: 500, type: 'LENA', category: 'Udhaar Diya (Lent)', person: 'Ramesh' },
      { amount: 500, type: 'LENA', category: 'Udhaar Diya (Lent)', person: 'Suresh' }
    ],
    expectedIncome: 0,
    expectedExpense: 0,
    expectedNetCashFlow: 0
  },

  // =========================================================================
  // 9. INDIAN MONETARY & NUMBER EXPRESSIONS
  // =========================================================================
  {
    id: 'NUM-01',
    group: 'Indian Numbers',
    utterance: '5 sau rupaye petrol bharwaya',
    expectedDrafts: [
      { amount: 500, type: 'EXPENSE', category: 'Fuel / Petrol', person: null }
    ],
    expectedIncome: 0,
    expectedExpense: 500,
    expectedNetCashFlow: -500
  },
  {
    id: 'NUM-02',
    group: 'Indian Numbers',
    utterance: 'Spent 5 hundred on lunch today',
    expectedDrafts: [
      { amount: 500, type: 'EXPENSE', category: 'Food & Chai', person: null }
    ],
    expectedIncome: 0,
    expectedExpense: 500,
    expectedNetCashFlow: -500
  },
  {
    id: 'NUM-03',
    group: 'Indian Numbers',
    utterance: '1 hazaar ka ration kharida',
    expectedDrafts: [
      { amount: 1000, type: 'EXPENSE', category: 'Groceries & Household', person: null }
    ],
    expectedIncome: 0,
    expectedExpense: 1000,
    expectedNetCashFlow: -1000
  },
  {
    id: 'NUM-04',
    group: 'Indian Numbers (Devanagari Dedh & Dhai)',
    utterance: 'डेढ़ हजार का सामान लिया और ढाई हजार रमेश से मिले',
    expectedDrafts: [
      { amount: 1500, type: 'EXPENSE', category: 'Purchase / Stock (Maal)', person: null },
      { amount: 2500, type: 'INCOME', category: 'Payment Received', person: 'रमेश' }
    ],
    expectedIncome: 2500,
    expectedExpense: 1500,
    expectedNetCashFlow: 1000
  },
  {
    id: 'NUM-05',
    group: 'Indian Numbers (2.5k & Sawa/Saadhe/Paune)',
    utterance: '2.5k bijli bill bhara, sawa hazaar auto bhada laga aur saadhe teen hazaar sales hui',
    expectedDrafts: [
      { amount: 2500, type: 'EXPENSE', category: 'Bills & Electricity', person: null },
      { amount: 1250, type: 'EXPENSE', category: 'Transport / Travel', person: null },
      { amount: 3500, type: 'INCOME', category: 'Sales / Counter Sale', person: null }
    ],
    expectedIncome: 3500,
    expectedExpense: 3750,
    expectedNetCashFlow: -250
  },
  {
    id: 'NUM-06',
    group: 'Indian Numbers (Paune & Compound Words)',
    utterance: 'Paune do hazaar ka maal liya aur do hazaar paanch sau ki bikri hui',
    expectedDrafts: [
      { amount: 1750, type: 'EXPENSE', category: 'Purchase / Stock (Maal)', person: null },
      { amount: 2500, type: 'INCOME', category: 'Sales / Counter Sale', person: null }
    ],
    expectedIncome: 2500,
    expectedExpense: 1750,
    expectedNetCashFlow: 750
  },
  {
    id: 'NUM-07',
    group: 'Indian Numbers (Digit + Hazaar + Digit)',
    utterance: 'Aaj 2 hazaar 400 rupaye Ramesh se mile',
    expectedDrafts: [
      { amount: 2400, type: 'INCOME', category: 'Payment Received', person: 'Ramesh' }
    ],
    expectedIncome: 2400,
    expectedExpense: 0,
    expectedNetCashFlow: 2400
  },
  {
    id: 'NUM-08',
    group: 'Indian Numbers (Lakh & Devanagari Digits)',
    utterance: '१.५ लाख का होलसेल माल खरीदा',
    expectedDrafts: [
      { amount: 150000, type: 'EXPENSE', category: 'Purchase / Stock (Maal)', person: null }
    ],
    expectedIncome: 0,
    expectedExpense: 150000,
    expectedNetCashFlow: -150000
  },

  // =========================================================================
  // 10. CONVERSATIONAL & NUMBER CORRECTIONS
  // =========================================================================
  {
    id: 'COR-01',
    group: 'Self-Correction',
    utterance: 'Aaj 500 nahi, 700 rupaye petrol mein kharch hue',
    expectedDrafts: [
      { amount: 700, type: 'EXPENSE', category: 'Fuel / Petrol', person: null }
    ],
    expectedIncome: 0,
    expectedExpense: 700,
    expectedNetCashFlow: -700
  },
  {
    id: 'COR-02',
    group: 'Self-Correction',
    utterance: 'Samaan 400 sorry 450 ka liya aur Ramesh se 1000 mile',
    expectedDrafts: [
      { amount: 450, type: 'EXPENSE', category: 'Purchase / Stock (Maal)', person: null },
      { amount: 1000, type: 'INCOME', category: 'Payment Received', person: 'Ramesh' }
    ],
    expectedIncome: 1000,
    expectedExpense: 450,
    expectedNetCashFlow: 550
  },
  {
    id: 'COR-03',
    group: 'Self-Correction (English instead of)',
    utterance: 'Paid 750 instead of 600 for internet recharge',
    expectedDrafts: [
      { amount: 750, type: 'EXPENSE', category: 'Bills & Electricity', person: null }
    ],
    expectedIncome: 0,
    expectedExpense: 750,
    expectedNetCashFlow: -750
  },
  {
    id: 'COR-04',
    group: 'Self-Correction (Hindi)',
    utterance: 'गलती से 200 बोला 350 रुपये चाय नाश्ते में लगे',
    expectedDrafts: [
      { amount: 350, type: 'EXPENSE', category: 'Food & Chai', person: null }
    ],
    expectedIncome: 0,
    expectedExpense: 350,
    expectedNetCashFlow: -350
  },

  // =========================================================================
  // 11. NON-FINANCIAL NUMBERS (Must NOT be extracted as money!)
  // =========================================================================
  {
    id: 'NFN-01',
    group: 'Non-Financial Numbers (Weight)',
    utterance: '2 kilo chini 90 rupaye mein li',
    expectedDrafts: [
      { amount: 90, type: 'EXPENSE', category: 'Groceries & Household', person: null }
    ],
    expectedIncome: 0,
    expectedExpense: 90,
    expectedNetCashFlow: -90
  },
  {
    id: 'NFN-02',
    group: 'Non-Financial Numbers (Volume)',
    utterance: '5 litre petrol 500 ka bharwaya',
    expectedDrafts: [
      { amount: 500, type: 'EXPENSE', category: 'Fuel / Petrol', person: null }
    ],
    expectedIncome: 0,
    expectedExpense: 500,
    expectedNetCashFlow: -500
  },
  {
    id: 'NFN-03',
    group: 'Non-Financial Numbers (Clock Time)',
    utterance: 'Subah 9 baje 250 auto mein lage',
    expectedDrafts: [
      { amount: 250, type: 'EXPENSE', category: 'Transport / Travel', person: null }
    ],
    expectedIncome: 0,
    expectedExpense: 250,
    expectedNetCashFlow: -250
  },
  {
    id: 'NFN-04',
    group: 'Non-Financial Numbers (Shop Identifier)',
    utterance: 'Shop no 4 se 1200 ka maal liya',
    expectedDrafts: [
      { amount: 1200, type: 'EXPENSE', category: 'Purchase / Stock (Maal)', person: null }
    ],
    expectedIncome: 0,
    expectedExpense: 1200,
    expectedNetCashFlow: -1200
  },
  {
    id: 'NFN-05',
    group: 'Non-Financial Numbers (Calendar Date)',
    utterance: '15 tarikh ko 800 bijli ka bill bhar diya',
    expectedDrafts: [
      { amount: 800, type: 'EXPENSE', category: 'Bills & Electricity', person: null, dateISO: '2026-11-15' }
    ],
    expectedIncome: 0,
    expectedExpense: 800,
    expectedNetCashFlow: -800
  },
  {
    id: 'NFN-06',
    group: 'Non-Financial Numbers (Item Count + Duration)',
    utterance: '4 samosa 80 rupaye mein liye aur 2 mahine ka kiraya 12000 diya',
    expectedDrafts: [
      { amount: 80, type: 'EXPENSE', category: 'Food & Chai', person: null },
      { amount: 12000, type: 'EXPENSE', category: 'Shop / Home Rent', person: null }
    ],
    expectedIncome: 0,
    expectedExpense: 12080,
    expectedNetCashFlow: -12080
  },

  // =========================================================================
  // 12. RELATIVE DATES & INHERITED DATES
  // =========================================================================
  {
    id: 'DAT-01',
    group: 'Dates (Yesterday Inherited)',
    utterance: 'Kal 1200 ka petrol bharwaya aur 400 khana khaya',
    expectedDrafts: [
      { amount: 1200, type: 'EXPENSE', category: 'Fuel / Petrol', person: null, dateISO: '2026-11-29' },
      { amount: 400, type: 'EXPENSE', category: 'Food & Chai', person: null, dateISO: '2026-11-29' }
    ],
    expectedIncome: 0,
    expectedExpense: 1600,
    expectedNetCashFlow: -1600
  },
  {
    id: 'DAT-02',
    group: 'Dates (Parso & Explicit Month)',
    utterance: 'Parso 900 auto mein lage aur 12 November ko Ramesh se 3000 mile',
    expectedDrafts: [
      { amount: 900, type: 'EXPENSE', category: 'Transport / Travel', person: null, dateISO: '2026-11-28' },
      { amount: 3000, type: 'INCOME', category: 'Payment Received', person: 'Ramesh', dateISO: '2026-11-12' }
    ],
    expectedIncome: 3000,
    expectedExpense: 900,
    expectedNetCashFlow: 2100
  },

  // =========================================================================
  // 13. AMBIGUOUS SENTENCES & CRITIC VALIDATION TRIGGERS
  // =========================================================================
  {
    id: 'AMB-01',
    group: 'Ambiguous (Bare Party + Amount)',
    utterance: 'Ramesh 500',
    expectedDrafts: [
      { amount: 500, type: 'EXPENSE', category: 'General Expense', person: 'Ramesh' }
    ],
    expectedIncome: 0,
    expectedExpense: 500,
    expectedNetCashFlow: -500,
    expectValidationFlag: true
  },
  {
    id: 'AMB-02',
    group: 'Ambiguous (Udhaar Without Party)',
    utterance: '500 rupaye udhaar diye',
    expectedDrafts: [
      { amount: 500, type: 'LENA', category: 'Udhaar Diya (Lent)', person: null }
    ],
    expectedIncome: 0,
    expectedExpense: 0,
    expectedNetCashFlow: 0,
    expectValidationFlag: true
  },
  {
    id: 'AMB-03',
    group: 'Ambiguous (Unit Rate Without Explicit Total)',
    utterance: '10 piece 50 rupaye ke hisaab se samaan liya',
    expectedDrafts: [
      { amount: 50, type: 'EXPENSE', category: 'Purchase / Stock (Maal)', person: null }
    ],
    expectedIncome: 0,
    expectedExpense: 50,
    expectedNetCashFlow: -50,
    expectValidationFlag: true
  },
  {
    id: 'AMB-04',
    group: 'Ambiguous (Missing Amount)',
    utterance: 'Aaj petrol bharwaya',
    expectedDrafts: [
      { amount: null, type: 'EXPENSE', category: 'Fuel / Petrol', person: null }
    ],
    expectedIncome: 0,
    expectedExpense: 0,
    expectedNetCashFlow: 0,
    expectValidationFlag: true
  },
  {
    id: 'AMB-05',
    group: 'Ambiguous (Named Person Given Money Without Reason)',
    utterance: 'Ramesh ko 500 diye',
    expectedDrafts: [
      { amount: 500, type: 'LENA', category: 'Udhaar Diya (Lent)', person: 'Ramesh' }
    ],
    expectedIncome: 0,
    expectedExpense: 0,
    expectedNetCashFlow: 0,
    expectValidationFlag: true
  },

  // =========================================================================
  // 14. ASR ERRORS & MESSY LONG MULTI-EVENT MONOLOGUES
  // =========================================================================
  {
    id: 'ASR-01',
    group: 'ASR Homophone ("mall" -> "maal")',
    utterance: 'Aaj 1500 ka mall kharida',
    expectedDrafts: [
      { amount: 1500, type: 'EXPENSE', category: 'Purchase / Stock (Maal)', person: null }
    ],
    expectedIncome: 0,
    expectedExpense: 1500,
    expectedNetCashFlow: -1500,
    expectValidationFlag: true
  },
  {
    id: 'ASR-02',
    group: 'ASR Unpunctuated Run-On (Zero Commas / Conjunctions)',
    utterance: 'aaj 240 ka samaan liya 500 ka petrol bharwaya 600 ki chai pi 1000 ka payment mila',
    expectedDrafts: [
      { amount: 240, type: 'EXPENSE', category: 'Purchase / Stock (Maal)', person: null },
      { amount: 500, type: 'EXPENSE', category: 'Fuel / Petrol', person: null },
      { amount: 600, type: 'EXPENSE', category: 'Food & Chai', person: null },
      { amount: 1000, type: 'INCOME', category: 'Payment Received', person: null }
    ],
    expectedIncome: 1000,
    expectedExpense: 1340,
    expectedNetCashFlow: -340
  },
  {
    id: 'LNG-01',
    group: 'Long Messy Utterance with Trailing Summary Total (Must NOT Double Count)',
    utterance: 'Aaj subah 240 ka samaan liya, 500 ka petrol bharwaya, total 740 kharch hue',
    expectedDrafts: [
      { amount: 240, type: 'EXPENSE', category: 'Purchase / Stock (Maal)', person: null },
      { amount: 500, type: 'EXPENSE', category: 'Fuel / Petrol', person: null }
    ],
    expectedIncome: 0,
    expectedExpense: 740,
    expectedNetCashFlow: -740
  },
  {
    id: 'LNG-02',
    group: 'Long Split Bill (Cash Paid + Udhaar Remaining)',
    utterance: 'Gupta Traders se 2000 ka maal kharida, 1200 cash diye aur 800 udhaar rakha',
    expectedDrafts: [
      { amount: 1200, type: 'EXPENSE', category: 'Purchase / Stock (Maal)', person: 'Gupta Traders', paymentMethod: 'Cash' },
      { amount: 800, type: 'DENA', category: 'Supplier Due (Maal Credit)', person: 'Gupta Traders', paymentMethod: 'Credit' }
    ],
    expectedIncome: 0,
    expectedExpense: 1200,
    expectedNetCashFlow: -1200
  },
  {
    id: 'LNG-03',
    group: 'Long 5-Event Shopkeeper Full-Day Monologue',
    utterance:
      'Aaj subah 9 baje 150 auto mein lage, dukaan par 12000 ki sales hui, 3500 ka naya maal kharida, Ramesh ko 1000 udhaar diye aur Mohan ne purane 800 wapas diye.',
    expectedDrafts: [
      { amount: 150, type: 'EXPENSE', category: 'Transport / Travel', person: null },
      { amount: 12000, type: 'INCOME', category: 'Sales / Counter Sale', person: null },
      { amount: 3500, type: 'EXPENSE', category: 'Purchase / Stock (Maal)', person: null },
      { amount: 1000, type: 'LENA', category: 'Udhaar Diya (Lent)', person: 'Ramesh' },
      { amount: 800, type: 'REPAYMENT_IN', category: 'Udhaar Wapas Mila (Recovery)', person: 'Mohan' }
    ],
    expectedIncome: 12000,
    expectedExpense: 3650,
    expectedNetCashFlow: 8350
  },
  {
    id: 'ADV-01',
    group: 'Adversarial Payment Instruments ("jeb se", "card se", "QR se")',
    utterance: 'Aaj jeb se 300 auto ka bhada diya, card se 1200 ki dawai li aur QR se 2500 Amit ne bheje',
    expectedDrafts: [
      { amount: 300, type: 'EXPENSE', category: 'Transport / Travel', person: null, paymentMethod: 'Cash' },
      { amount: 1200, type: 'EXPENSE', category: 'Medical / Health', person: null, paymentMethod: 'Bank' },
      { amount: 2500, type: 'INCOME', category: 'Payment Received', person: 'Amit', paymentMethod: 'UPI' }
    ],
    expectedIncome: 2500,
    expectedExpense: 1500,
    expectedNetCashFlow: 1000
  },
  {
    id: 'ADV-02',
    group: 'Adversarial Multi-Quantity Mixed Script',
    utterance: '3 packet doodh 180 rupaye, 2 kilo aata 90 rupaye aur 1 दर्जन केले 60 रुपये में लिए',
    expectedDrafts: [
      { amount: 180, type: 'EXPENSE', category: 'Groceries & Household', person: null },
      { amount: 90, type: 'EXPENSE', category: 'Groceries & Household', person: null },
      { amount: 60, type: 'EXPENSE', category: 'Groceries & Household', person: null }
    ],
    expectedIncome: 0,
    expectedExpense: 330,
    expectedNetCashFlow: -330
  },
  {
    id: 'ADV-03',
    group: 'Adversarial Date Reset & Narrative Coreference ("Kal Ramesh ... aaj ...")',
    utterance: 'Kal Ramesh ko 1000 udhaar diye the, aaj 400 wapas mil gaye',
    expectedDrafts: [
      { amount: 1000, type: 'LENA', category: 'Udhaar Diya (Lent)', person: 'Ramesh', dateISO: '2026-11-29' },
      { amount: 400, type: 'REPAYMENT_IN', category: 'Udhaar Wapas Mila (Recovery)', person: 'Ramesh', dateISO: '2026-11-30' }
    ],
    expectedIncome: 0,
    expectedExpense: 0,
    expectedNetCashFlow: 0
  },
  {
    id: 'ADV-04',
    group: 'Adversarial Clock HH:MM + Shop Number + Evening Time',
    utterance: 'Subah 10:30 baje shop no 12 par 5000 ki bikri hui aur shaam 7 baje 1500 bijli bill bhara',
    expectedDrafts: [
      { amount: 5000, type: 'INCOME', category: 'Sales / Counter Sale', person: null },
      { amount: 1500, type: 'EXPENSE', category: 'Bills & Electricity', person: null }
    ],
    expectedIncome: 5000,
    expectedExpense: 1500,
    expectedNetCashFlow: 3500
  },
  {
    id: 'ADV-05',
    group: 'Adversarial Conflicting Verbs ASR Noise',
    utterance: 'Ramesh se 500 petrol kharch mile',
    expectedDrafts: [
      { amount: 500, type: 'INCOME', category: 'Payment Received', person: 'Ramesh' }
    ],
    expectedIncome: 500,
    expectedExpense: 0,
    expectedNetCashFlow: 500,
    expectValidationFlag: true
  },
  {
    id: 'NAR-01',
    group: 'Narrative Balance Assertion ("I took ₹4,000 from Mantu, returned ₹3,000, and now ₹1,000 remains")',
    utterance: 'I took ₹4,000 from Mantu, returned ₹3,000, and now ₹1,000 remains.',
    expectedDrafts: [
      { amount: 4000, type: 'DENA', category: 'Udhaar Liya (Borrowed)', person: 'Mantu' },
      { amount: 3000, type: 'REPAYMENT_OUT', category: 'Udhaar Chukaya (Debt Repaid)', person: 'Mantu' }
    ],
    expectedIncome: 0,
    expectedExpense: 0,
    expectedNetCashFlow: 0
  },
  {
    id: 'NAR-02',
    group: 'Narrative Sequential Borrowing & Partial Repayment ("Pehle 2,000 liye the, ab 1,000 aur de diye")',
    utterance: 'Pehle 2,000 liye the, ab 1,000 aur de diye.',
    expectedDrafts: [
      { amount: 2000, type: 'DENA', category: 'Udhaar Liya (Borrowed)', person: null },
      { amount: 1000, type: 'REPAYMENT_OUT', category: 'Udhaar Chukaya (Debt Repaid)', person: null }
    ],
    expectedIncome: 0,
    expectedExpense: 0,
    expectedNetCashFlow: 0,
    expectValidationFlag: true
  }
];

export interface BenchmarkMetrics {
  totalCases: number;
  totalExpectedTransactions: number;
  totalExtractedTransactions: number;
  exactCountMatchCases: number;
  transactionCountAccuracyPct: number;
  amountMatches: number;
  amountAccuracyPct: number;
  typeMatches: number;
  typeAccuracyPct: number;
  categoryMatches: number;
  categoryAccuracyPct: number;
  partyMatches: number;
  partyAccuracyPct: number;
  missingTransactions: number;
  missingTransactionRatePct: number;
  spuriousExtractions: number;
  incorrectExtractions: number;
  validationExpectationMatches: number;
  validationFailureRatePct: number;
  financialCalcMatches: number;
  financialCalcAccuracyPct: number;
  failures: Array<{ id: string; utterance: string; reason: string }>;
}

export function evaluateBenchmarkSuite(cases: BenchmarkCase[] = BENCHMARK_CASES): BenchmarkMetrics {
  let totalExpectedTransactions = 0;
  let totalExtractedTransactions = 0;
  let exactCountMatchCases = 0;
  let amountMatches = 0;
  let typeMatches = 0;
  let categoryMatches = 0;
  let partyMatches = 0;
  let missingTransactions = 0;
  let spuriousExtractions = 0;
  let incorrectExtractions = 0;
  let validationExpectationMatches = 0;
  let financialCalcMatches = 0;
  const failures: Array<{ id: string; utterance: string; reason: string }> = [];

  for (const tc of cases) {
    const res = runTransactionPipeline({
      originalTranscript: tc.utterance,
      editedTranscript: tc.utterance,
      locale: 'hi-IN',
      now: BENCHMARK_FIXED_NOW
    });

    const expLen = tc.expectedDrafts.length;
    const actLen = res.drafts.length;

    totalExpectedTransactions += expLen;
    totalExtractedTransactions += actLen;

    if (actLen === expLen) {
      exactCountMatchCases += 1;
    } else if (actLen < expLen) {
      missingTransactions += expLen - actLen;
      failures.push({
        id: tc.id,
        utterance: tc.utterance,
        reason: `Expected ${expLen} transactions, got ${actLen}`
      });
    } else {
      spuriousExtractions += actLen - expLen;
      failures.push({
        id: tc.id,
        utterance: tc.utterance,
        reason: `Expected ${expLen} transactions, got ${actLen} (spurious extra)`
      });
    }

    const pairCount = Math.min(expLen, actLen);
    for (let i = 0; i < pairCount; i++) {
      const exp = tc.expectedDrafts[i];
      const act = res.drafts[i];

      const amtOk = exp.amount === act.amount;
      const typeOk = exp.type === act.type;
      const catOk = exp.category === act.category;
      const expParty = (exp.person || '').toLowerCase();
      const actParty = (act.person || '').toLowerCase();
      const partyOk = expParty === actParty;

      const dateOk = !exp.dateISO || exp.dateISO === act.dateISO;
      const methodOk = !exp.paymentMethod || exp.paymentMethod === act.paymentMethod;

      if (amtOk) amountMatches += 1;
      if (typeOk) typeMatches += 1;
      if (catOk) categoryMatches += 1;
      if (partyOk) partyMatches += 1;

      if (!amtOk || !typeOk || !catOk || !partyOk || !dateOk || !methodOk) {
        incorrectExtractions += 1;
        failures.push({
          id: `${tc.id}#${i + 1}`,
          utterance: tc.utterance,
          reason: `Mismatch on item #${i + 1}: expected ${JSON.stringify(exp)}, got ${JSON.stringify({
            amount: act.amount,
            type: act.type,
            category: act.category,
            person: act.person,
            dateISO: act.dateISO,
            paymentMethod: act.paymentMethod
          })}`
        });
      }
    }

    // Check validation/uncertainty flag expectation
    const triggeredAnyValidationOrReview = res.hasErrors || res.hasWarnings;
    const expectedFlag = Boolean(tc.expectValidationFlag);
    // Note: If expectedFlag is true, pipeline MUST flag an error/warning/review!
    // If expectedFlag is false, pipeline should have zero blocking errors and zero unaccounted amounts.
    const validationOk = expectedFlag
      ? triggeredAnyValidationOrReview
      : !res.hasErrors && res.validation.unaccountedAmounts.length === 0;

    if (validationOk) {
      validationExpectationMatches += 1;
    } else {
      failures.push({
        id: `${tc.id}[VAL]`,
        utterance: tc.utterance,
        reason: `Validation expectation mismatch: expected flag=${expectedFlag}, got hasErrors=${res.hasErrors}, hasWarnings=${res.hasWarnings}`
      });
    }

    // Check Financial Calculation Layer accuracy
    const calcOk =
      Math.abs(res.financialSummary.totalIncome - tc.expectedIncome) < 0.01 &&
      Math.abs(res.financialSummary.totalExpense - tc.expectedExpense) < 0.01 &&
      Math.abs(res.financialSummary.netCashFlow - tc.expectedNetCashFlow) < 0.01;

    if (calcOk) {
      financialCalcMatches += 1;
    } else {
      failures.push({
        id: `${tc.id}[CALC]`,
        utterance: tc.utterance,
        reason: `Financial summary mismatch: expected {in:${tc.expectedIncome}, out:${tc.expectedExpense}, net:${tc.expectedNetCashFlow}}, got {in:${res.financialSummary.totalIncome}, out:${res.financialSummary.totalExpense}, net:${res.financialSummary.netCashFlow}}`
      });
    }
  }

  const pct = (num: number, den: number) =>
    den === 0 ? 0 : Math.round((num / den) * 10000) / 100;

  return {
    totalCases: cases.length,
    totalExpectedTransactions,
    totalExtractedTransactions,
    exactCountMatchCases,
    transactionCountAccuracyPct: pct(exactCountMatchCases, cases.length),
    amountMatches,
    amountAccuracyPct: pct(amountMatches, totalExpectedTransactions),
    typeMatches,
    typeAccuracyPct: pct(typeMatches, totalExpectedTransactions),
    categoryMatches,
    categoryAccuracyPct: pct(categoryMatches, totalExpectedTransactions),
    partyMatches,
    partyAccuracyPct: pct(partyMatches, totalExpectedTransactions),
    missingTransactions,
    missingTransactionRatePct: pct(missingTransactions, totalExpectedTransactions),
    spuriousExtractions,
    incorrectExtractions,
    validationExpectationMatches,
    validationFailureRatePct: pct(
      cases.length - validationExpectationMatches,
      cases.length
    ),
    financialCalcMatches,
    financialCalcAccuracyPct: pct(financialCalcMatches, cases.length),
    failures
  };
}
