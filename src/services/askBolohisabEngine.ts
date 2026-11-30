import { SavedTransaction } from '../types/ledger';
import {
  calculateFinancialSummary,
  calculateLedgerOverview,
  calculatePersonRelationships,
  DateFilterPreset,
  filterTransactionsByDatePreset,
  findPersonRelationship
} from './pipeline/financialCalculator';

export type QueryIntent =
  | 'PERSON_BALANCE'
  | 'TOTAL_OUTSTANDING'
  | 'CATEGORY_SPEND'
  | 'EXPENSE_SUMMARY'
  | 'INCOME_SUMMARY'
  | 'BORROWED_SUMMARY'
  | 'LENT_SUMMARY'
  | 'REPAYMENT_SUMMARY'
  | 'NET_CASHFLOW';

export interface AskBolohisabAnswer {
  query: string;
  intent: QueryIntent;
  intentBadge: string;
  dateFilterLabel: string;
  headlineValue: string;
  headlineLabel: string;
  tone: 'positive' | 'negative' | 'amber' | 'indigo' | 'neutral';
  explanation: string;
  metrics: Array<{ label: string; value: string }>;
  supportingTransactions: SavedTransaction[];
}

function fmtINR(n: number): string {
  return '₹' + Math.abs(Math.round(n * 100) / 100).toLocaleString('en-IN');
}

const DATE_PRESET_LABELS: Record<DateFilterPreset, string> = {
  ALL: 'All Time',
  TODAY: 'Today (Aaj)',
  YESTERDAY: 'Yesterday (Kal)',
  THIS_WEEK: 'Last 7 Days',
  THIS_MONTH: 'This Month (Is Mahine)',
  LAST_MONTH: 'Last Month (Pichle Mahine)'
};

function detectDatePresetFromQuery(qLower: string): DateFilterPreset {
  if (/(?:^|\s)(?:aaj|आज|today)(?=$|[\s?.,।])/i.test(qLower)) return 'TODAY';
  if (/(?:^|\s)(?:kal|कल|yesterday)(?=$|[\s?.,।])/i.test(qLower)) return 'YESTERDAY';
  if (/(?:is\s+hafte|इस\s+हफ्ते|this\s+week)/i.test(qLower)) return 'THIS_WEEK';
  if (/(?:pichle\s+mahine|pichle\s+month|last\s+month|पिछले\s+महीने)/i.test(qLower)) {
    return 'LAST_MONTH';
  }
  if (/(?:is\s+mahine|is\s+month|this\s+month|इस\s+महीने)/i.test(qLower)) {
    return 'THIS_MONTH';
  }
  return 'ALL';
}

const CATEGORY_QUERY_MAP: Array<{ keywords: RegExp; category: string; label: string }> = [
  { keywords: /\b(?:petrol|diesel|fuel|cng)\b|पेट्रोल|डीजल/i, category: 'Fuel / Petrol', label: 'Fuel / Petrol' },
  { keywords: /\b(?:maal|samaan|stock|inventory)\b|माल|सामान|स्टॉक/i, category: 'Purchase / Stock (Maal)', label: 'Purchase / Stock (Maal)' },
  { keywords: /\b(?:chai|coffee|khana|food|nashta|lunch|dinner|samosa)\b|चाय|खाना|नाश्ता/i, category: 'Food & Chai', label: 'Food & Chai' },
  { keywords: /\b(?:sabzi|doodh|ration|grocery|groceries|atta|chini)\b|सब्जी|दूध|राशन/i, category: 'Groceries & Household', label: 'Groceries & Household' },
  { keywords: /\b(?:auto|cab|taxi|bus|train|metro|travel|bhada|ticket)\b|ऑटो|बस|ट्रेन|भाड़ा/i, category: 'Transport / Travel', label: 'Transport / Travel' },
  { keywords: /\b(?:bijli|electricity|bill|wifi|internet|recharge|water)\b|बिजली|बिल|रिचार्ज|वाईफाई/i, category: 'Bills & Electricity', label: 'Bills & Electricity' },
  { keywords: /\b(?:kiraya|rent)\b|किराया/i, category: 'Shop / Home Rent', label: 'Shop / Home Rent' },
  { keywords: /\b(?:majdoori|labour|wages|driver|maid|helper)\b|मजदूरी|लेबर|ड्राइवर/i, category: 'Wages / Salary Paid', label: 'Wages / Salary Paid' },
  { keywords: /\b(?:dawai|medicine|doctor|medical|hospital)\b|दवाई|डॉक्टर|अस्पताल/i, category: 'Medical / Health', label: 'Medical / Health' }
];

const NON_PERSON_QUERY_WORDS = new Set([
  'aaj', 'kal', 'parso', 'mera', 'meri', 'mere', 'maine', 'humne', 'total', 'kul',
  'kitna', 'kitne', 'kitni', 'kya', 'kaun', 'kis', 'kisko', 'kisse', 'kab', 'kahan',
  'paise', 'paisa', 'rupaye', 'rupya', 'kharch', 'kharcha', 'sales', 'sale', 'bikri',
  'income', 'kamai', 'udhaar', 'udhar', 'lena', 'lene', 'dena', 'dene', 'baaki', 'baki',
  'outstanding', 'month', 'mahine', 'mahina', 'last', 'this', 'is', 'pichle', 'hafte',
  'petrol', 'diesel', 'maal', 'samaan', 'chai', 'khana', 'kiraya', 'rent', 'bijli', 'bill',
  'auto', 'sabzi', 'doodh', 'dawai', 'hisaab', 'hisab', 'balance', 'clear', 'wapas',
  'आज', 'कल', 'मेरा', 'मेरी', 'मैंने', 'कुल', 'कितना', 'कितने', 'कितनी', 'पैसे', 'रुपये',
  'खर्च', 'बिक्री', 'उधार', 'लेना', 'लेने', 'देना', 'देने', 'बाकी', 'महीने', 'पेट्रोल', 'माल', 'हिसाब'
]);

function extractPersonFromQuestion(
  question: string,
  transactions: SavedTransaction[]
): string | null {
  const cleaned = question.replace(/[?.,!।]/g, ' ').replace(/\s+/g, ' ').trim();
  const qLower = cleaned.toLowerCase();

  // 1. Check against known people in the ledger first
  const relationships = calculatePersonRelationships(transactions);
  for (const rel of relationships) {
    if (qLower.includes(rel.personKey)) {
      return rel.displayName;
    }
    const firstWord = rel.personKey.split(/\s+/)[0];
    if (firstWord.length >= 3 && new RegExp(`(?:^|\\s)${firstWord}(?=$|\\s)`, 'i').test(qLower)) {
      return rel.displayName;
    }
  }

  // 2. Extract "<Name> ko / se / ka / ke / par" from the question even if person has 0 ledger records
  const match = cleaned.match(
    /(?:^|\s)([A-Za-z\u0900-\u097F]{2,20}(?:\s+(?:traders|store|kirana|sharma|verma|gupta|bhai|ji))?)\s+(?:ko|se|ka|ke|par|को|से|का|के|पर)(?=\s|$)/i
  );
  if (match) {
    const candidate = match[1].trim();
    const firstLower = candidate.split(/\s+/)[0].toLowerCase();
    if (!NON_PERSON_QUERY_WORDS.has(firstLower) && !NON_PERSON_QUERY_WORDS.has(candidate.toLowerCase())) {
      return candidate.charAt(0).toUpperCase() + candidate.slice(1);
    }
  }

  // 3. English "owe <Name>" / "does <Name> owe" / "from <Name>" / "to <Name>"
  const engMatch = cleaned.match(
    /\b(?:owe|from|to|with|for)\s+([A-Z][a-z]{2,18}(?:\s+[A-Z][a-z]{2,18})?)\b/
  );
  if (engMatch) {
    const cand = engMatch[1].trim();
    if (!NON_PERSON_QUERY_WORDS.has(cand.toLowerCase())) {
      return cand;
    }
  }

  return null;
}

/**
 * Deterministic Grounded Financial Q&A Engine ("Ask Bolohisab").
 * All figures and transaction lists are computed directly from the user's saved IndexedDB transactions.
 */
export function answerBolohisabQuery(
  rawQuery: string,
  transactions: SavedTransaction[],
  todayISO: string
): AskBolohisabAnswer {
  const query = (rawQuery || '').trim();
  const qLower = query.toLowerCase();
  const datePreset = detectDatePresetFromQuery(qLower);
  const dateFilterLabel = DATE_PRESET_LABELS[datePreset];
  const dateFilteredTxs = filterTransactionsByDatePreset(transactions, datePreset, todayISO);

  // 1. Check if the query is about a specific person ("Mantu ko kitne paise dene hain?", "Ramesh se kitna lena baaki hai?")
  const targetPerson = extractPersonFromQuestion(query, transactions);
  if (
    targetPerson &&
    (/(?:lena|lene|dena|dene|baaki|baki|udhaar|udhar|hisaab|hisab|paise|rupaye|owe|owes|balance|kitna|kitne|लेना|लेने|देना|देने|बाकी|उधार|हिसाब|पैसे|कितना|कितने)/i.test(
      qLower
    ) ||
      qLower.split(/\s+/).length <= 5)
  ) {
    const rel = findPersonRelationship(transactions, targetPerson);
    const asksDena = /(?:dena|dene|देना|देने|i\s+owe|pay\s+to)/i.test(qLower);
    const asksLena = /(?:lena|lene|लेना|लेने|owes\s+me|get\s+from)/i.test(qLower);

    if (!rel) {
      return {
        query,
        intent: 'PERSON_BALANCE',
        intentBadge: `Person Lookup · ${targetPerson}`,
        dateFilterLabel: 'All Time',
        headlineValue: '₹0',
        headlineLabel: `No Recorded Dues with ${targetPerson}`,
        tone: 'neutral',
        explanation: `There are currently no saved transactions with ${targetPerson} in your Khata.`,
        metrics: [
          { label: 'Lena Baaki (Receivable)', value: '₹0' },
          { label: 'Dena Baaki (Payable)', value: '₹0' }
        ],
        supportingTransactions: []
      };
    }

    const personTxs = rel.history.map((h) => h.transaction);

    if (rel.status === 'DENA_BAAKI') {
      return {
        query,
        intent: 'PERSON_BALANCE',
        intentBadge: `Person Hisaab · ${rel.displayName}`,
        dateFilterLabel: 'Current Standing',
        headlineValue: fmtINR(rel.outstandingPayable),
        headlineLabel: `Dena Baaki (You Owe ${rel.displayName})`,
        tone: 'indigo',
        explanation: asksLena
          ? `${rel.displayName} does not owe you money; instead, you have a remaining payable (Dena Baaki) of ${fmtINR(
              rel.outstandingPayable
            )} to ${rel.displayName} (${fmtINR(rel.totalBorrowed)} borrowed − ${fmtINR(
              rel.totalRepaymentOut
            )} repaid).`
          : `You owe ${rel.displayName} ${fmtINR(rel.outstandingPayable)} (${fmtINR(
              rel.totalBorrowed
            )} borrowed − ${fmtINR(rel.totalRepaymentOut)} repaid across ${
              rel.transactionCount
            } entries).`,
        metrics: [
          { label: 'Total Borrowed', value: fmtINR(rel.totalBorrowed) },
          { label: 'Total Repaid', value: fmtINR(rel.totalRepaymentOut) },
          { label: 'Remaining Payable', value: fmtINR(rel.outstandingPayable) }
        ],
        supportingTransactions: personTxs
      };
    }

    if (rel.status === 'LENA_BAAKI') {
      return {
        query,
        intent: 'PERSON_BALANCE',
        intentBadge: `Person Hisaab · ${rel.displayName}`,
        dateFilterLabel: 'Current Standing',
        headlineValue: fmtINR(rel.outstandingReceivable),
        headlineLabel: `Lena Baaki (${rel.displayName} Owes You)`,
        tone: 'amber',
        explanation: asksDena
          ? `You do not owe ${rel.displayName} anything; instead, ${rel.displayName} owes you ${fmtINR(
              rel.outstandingReceivable
            )} (${fmtINR(rel.totalLent)} lent − ${fmtINR(rel.totalRepaymentIn)} recovered).`
          : `${rel.displayName} owes you ${fmtINR(rel.outstandingReceivable)} (${fmtINR(
              rel.totalLent
            )} lent − ${fmtINR(rel.totalRepaymentIn)} recovered across ${
              rel.transactionCount
            } entries).`,
        metrics: [
          { label: 'Total Lent', value: fmtINR(rel.totalLent) },
          { label: 'Recovered', value: fmtINR(rel.totalRepaymentIn) },
          { label: 'Lena Baaki', value: fmtINR(rel.outstandingReceivable) }
        ],
        supportingTransactions: personTxs
      };
    }

    return {
      query,
      intent: 'PERSON_BALANCE',
      intentBadge: `Person Hisaab · ${rel.displayName}`,
      dateFilterLabel: 'Current Standing',
      headlineValue: '₹0 (Settled ✓)',
      headlineLabel: `Hisaab Clear with ${rel.displayName}`,
      tone: 'positive',
      explanation: `All credit/udhaar with ${rel.displayName} is settled (Net balance ₹0 across ${rel.transactionCount} entries).`,
      metrics: [
        { label: 'Total Lent / Borrowed', value: fmtINR(rel.totalLent + rel.totalBorrowed) },
        { label: 'Total Repaid / Recovered', value: fmtINR(rel.totalRepaymentIn + rel.totalRepaymentOut) },
        { label: 'Cash Received', value: fmtINR(rel.totalCashIncome) }
      ],
      supportingTransactions: personTxs
    };
  }

  // 2. Check for Category-Specific Spend Query ("Petrol par kitna kharch hua?", "Kiraya kitna diya?")
  for (const catSpec of CATEGORY_QUERY_MAP) {
    if (catSpec.keywords.test(qLower)) {
      const catTxs = dateFilteredTxs.filter(
        (t) => t.type === 'EXPENSE' && t.category === catSpec.category
      );
      const totalCatSpend = catTxs.reduce((acc, t) => acc + t.amount, 0);

      return {
        query,
        intent: 'CATEGORY_SPEND',
        intentBadge: `Category · ${catSpec.label}`,
        dateFilterLabel,
        headlineValue: fmtINR(totalCatSpend),
        headlineLabel: `Spent on ${catSpec.label} (${dateFilterLabel})`,
        tone: totalCatSpend > 0 ? 'negative' : 'neutral',
        explanation:
          catTxs.length > 0
            ? `You spent ${fmtINR(totalCatSpend)} on ${catSpec.label} across ${catTxs.length} ${
                catTxs.length === 1 ? 'transaction' : 'transactions'
              } (${dateFilterLabel}).`
            : `No expenses recorded under ${catSpec.label} for ${dateFilterLabel}.`,
        metrics: [
          { label: 'Category Total', value: fmtINR(totalCatSpend) },
          { label: 'Entries', value: String(catTxs.length) }
        ],
        supportingTransactions: catTxs
      };
    }
  }

  // 3. Check for Borrowing / Lending / Total Outstanding Queries
  // ("Maine last month kitna udhaar liya?", "Mera total outstanding kitna hai?")
  if (
    /(?:udhaar\s+liya|udhar\s+liya|उधार\s+लिया|borrowed|kitna\s+udhaar\s+liya)/i.test(qLower)
  ) {
    const borrowedTxs = dateFilteredTxs.filter((t) => t.type === 'DENA');
    const summary = calculateFinancialSummary(dateFilteredTxs);

    return {
      query,
      intent: 'BORROWED_SUMMARY',
      intentBadge: 'Borrowing (Dena)',
      dateFilterLabel,
      headlineValue: fmtINR(summary.payablesCreated),
      headlineLabel: `Total Borrowed (${dateFilterLabel})`,
      tone: 'indigo',
      explanation:
        borrowedTxs.length > 0
          ? `You borrowed ${fmtINR(summary.payablesCreated)} across ${borrowedTxs.length} ${
              borrowedTxs.length === 1 ? 'entry' : 'entries'
            } (${dateFilterLabel}), and repaid ${fmtINR(summary.repaymentsMade)} in this period.`
          : `You have no recorded borrowing (Udhaar Liya) for ${dateFilterLabel}.`,
      metrics: [
        { label: 'Borrowed (Dena)', value: fmtINR(summary.payablesCreated) },
        { label: 'Repaid (Chukaya)', value: fmtINR(summary.repaymentsMade) },
        { label: 'Net Payable Change', value: fmtINR(Math.max(0, summary.netPayablesChange)) }
      ],
      supportingTransactions: dateFilteredTxs.filter(
        (t) => t.type === 'DENA' || t.type === 'REPAYMENT_OUT'
      )
    };
  }

  if (
    /(?:udhaar\s+diya|udhar\s+diya|udhaar\s+diye|उधार\s+दिया|उधार\s+दिए|lent|kitna\s+udhaar\s+diya)/i.test(
      qLower
    )
  ) {
    const lentTxs = dateFilteredTxs.filter((t) => t.type === 'LENA');
    const summary = calculateFinancialSummary(dateFilteredTxs);

    return {
      query,
      intent: 'LENT_SUMMARY',
      intentBadge: 'Lending (Lena)',
      dateFilterLabel,
      headlineValue: fmtINR(summary.receivablesCreated),
      headlineLabel: `Total Lent (${dateFilterLabel})`,
      tone: 'amber',
      explanation:
        lentTxs.length > 0
          ? `You lent ${fmtINR(summary.receivablesCreated)} across ${lentTxs.length} ${
              lentTxs.length === 1 ? 'entry' : 'entries'
            } (${dateFilterLabel}), and recovered ${fmtINR(
              summary.repaymentsReceived
            )} in this period.`
          : `You have no recorded lending (Udhaar Diya) for ${dateFilterLabel}.`,
      metrics: [
        { label: 'Lent (Lena)', value: fmtINR(summary.receivablesCreated) },
        { label: 'Recovered (Wapas)', value: fmtINR(summary.repaymentsReceived) },
        { label: 'Net Receivable', value: fmtINR(Math.max(0, summary.netReceivablesChange)) }
      ],
      supportingTransactions: dateFilteredTxs.filter(
        (t) => t.type === 'LENA' || t.type === 'REPAYMENT_IN'
      )
    };
  }

  if (
    /(?:outstanding|baaki|baki|udhaar|udhar|lena|dena|बाकी|उधार|लेना|देना)/i.test(qLower)
  ) {
    const overview = calculateLedgerOverview(transactions, todayISO);
    const creditTxs = transactions.filter((t) =>
      ['LENA', 'DENA', 'REPAYMENT_IN', 'REPAYMENT_OUT'].includes(t.type)
    );

    const asksOnlyDena = /(?:dena|dene|देना|देने|payable)/i.test(qLower) && !/(?:lena|लेना|outstanding)/i.test(qLower);
    const asksOnlyLena = /(?:lena|lene|लेना|लेने|receivable)/i.test(qLower) && !/(?:dena|देना|outstanding)/i.test(qLower);

    if (asksOnlyDena) {
      return {
        query,
        intent: 'TOTAL_OUTSTANDING',
        intentBadge: 'Total Payables (Dena Baaki)',
        dateFilterLabel: 'Current Standing',
        headlineValue: fmtINR(overview.outstandingDena),
        headlineLabel: 'Total Dena Baaki (You Owe Others)',
        tone: 'indigo',
        explanation: `Your total remaining payable (Dena Baaki) across all parties is ${fmtINR(
          overview.outstandingDena
        )}.`,
        metrics: [
          { label: 'Dena Baaki (You Owe)', value: fmtINR(overview.outstandingDena) },
          { label: 'Lena Baaki (Owed to You)', value: fmtINR(overview.outstandingLena) }
        ],
        supportingTransactions: creditTxs
      };
    }

    if (asksOnlyLena) {
      return {
        query,
        intent: 'TOTAL_OUTSTANDING',
        intentBadge: 'Total Receivables (Lena Baaki)',
        dateFilterLabel: 'Current Standing',
        headlineValue: fmtINR(overview.outstandingLena),
        headlineLabel: 'Total Lena Baaki (Owed to You)',
        tone: 'amber',
        explanation: `Your total remaining receivable (Lena Baaki) owed to you across all parties is ${fmtINR(
          overview.outstandingLena
        )}.`,
        metrics: [
          { label: 'Lena Baaki (You Get)', value: fmtINR(overview.outstandingLena) },
          { label: 'Dena Baaki (You Owe)', value: fmtINR(overview.outstandingDena) }
        ],
        supportingTransactions: creditTxs
      };
    }

    return {
      query,
      intent: 'TOTAL_OUTSTANDING',
      intentBadge: 'Total Udhaar Standing',
      dateFilterLabel: 'Current Standing',
      headlineValue: `Lena ${fmtINR(overview.outstandingLena)} · Dena ${fmtINR(
        overview.outstandingDena
      )}`,
      headlineLabel: 'Total Outstanding Receivables & Payables',
      tone: 'amber',
      explanation: `Across your Khata, people owe you ${fmtINR(
        overview.outstandingLena
      )} (Lena Baaki) and you owe others ${fmtINR(overview.outstandingDena)} (Dena Baaki).`,
      metrics: [
        { label: 'Lena Baaki (You Get)', value: fmtINR(overview.outstandingLena) },
        { label: 'Dena Baaki (You Owe)', value: fmtINR(overview.outstandingDena) },
        { label: 'Active Parties', value: String(overview.relationships.length) }
      ],
      supportingTransactions: creditTxs
    };
  }

  // 4. Income / Sales Summary ("Is mahine meri total sales kitni hain?", "Aaj kitna paisa aaya?")
  if (
    /(?:sales|sale|bikri|income|kamai|aaya|aaye|mile|mila|बिक्री|सेल्स|कमाई|आया|मिले)/i.test(
      qLower
    ) &&
    !/(?:kharch|खर्च|spent)/i.test(qLower)
  ) {
    const incomeTxs = dateFilteredTxs.filter((t) => t.type === 'INCOME');
    const summary = calculateFinancialSummary(dateFilteredTxs);

    return {
      query,
      intent: 'INCOME_SUMMARY',
      intentBadge: 'Income / Sales Summary',
      dateFilterLabel,
      headlineValue: `+${fmtINR(summary.totalIncome)}`,
      headlineLabel: `Total Income (${dateFilterLabel})`,
      tone: 'positive',
      explanation:
        incomeTxs.length > 0
          ? `Your total ordinary income for ${dateFilterLabel} is +${fmtINR(
              summary.totalIncome
            )} across ${incomeTxs.length} ${incomeTxs.length === 1 ? 'entry' : 'entries'}.`
          : `No income entries recorded for ${dateFilterLabel}.`,
      metrics: [
        { label: 'Total Income', value: `+${fmtINR(summary.totalIncome)}` },
        { label: 'Total Expenses', value: `−${fmtINR(summary.totalExpense)}` },
        {
          label: 'Net Cash Flow',
          value: `${summary.netCashFlow >= 0 ? '+' : '−'}${fmtINR(summary.netCashFlow)}`
        }
      ],
      supportingTransactions: incomeTxs
    };
  }

  // 5. Expense Summary ("Aaj kitna kharch kiya?", "Is month kitna kharch hua?")
  if (/(?:kharch|kharcha|kharche|spent|spend|expense|lage|laga|खर्च|खर्चा|लगे)/i.test(qLower)) {
    const expenseTxs = dateFilteredTxs.filter((t) => t.type === 'EXPENSE');
    const summary = calculateFinancialSummary(dateFilteredTxs);

    return {
      query,
      intent: 'EXPENSE_SUMMARY',
      intentBadge: 'Expense Summary',
      dateFilterLabel,
      headlineValue: `−${fmtINR(summary.totalExpense)}`,
      headlineLabel: `Total Expenses (${dateFilterLabel})`,
      tone: 'negative',
      explanation:
        expenseTxs.length > 0
          ? `You spent ${fmtINR(summary.totalExpense)} across ${expenseTxs.length} expense ${
              expenseTxs.length === 1 ? 'entry' : 'entries'
            } (${dateFilterLabel}). (Lending and debt repayments are tracked separately.)`
          : `No expenses recorded for ${dateFilterLabel}.`,
      metrics: [
        { label: 'Total Expenses', value: `−${fmtINR(summary.totalExpense)}` },
        { label: 'Expense Entries', value: String(expenseTxs.length) },
        { label: 'Total Income', value: `+${fmtINR(summary.totalIncome)}` }
      ],
      supportingTransactions: expenseTxs
    };
  }

  // 6. General Net Cash Flow / Overall Hisaab Query
  const summary = calculateFinancialSummary(dateFilteredTxs);
  const overview = calculateLedgerOverview(transactions, todayISO);
  const sign = summary.netCashFlow > 0 ? '+' : summary.netCashFlow < 0 ? '−' : '';

  return {
    query,
    intent: 'NET_CASHFLOW',
    intentBadge: 'Complete Hisaab Summary',
    dateFilterLabel,
    headlineValue: `${sign}${fmtINR(summary.netCashFlow)}`,
    headlineLabel: `Net Cash Flow (${dateFilterLabel})`,
    tone: summary.netCashFlow >= 0 ? 'positive' : 'negative',
    explanation: `For ${dateFilterLabel}, your Income is +${fmtINR(
      summary.totalIncome
    )} and Expenses are −${fmtINR(summary.totalExpense)} (Net Cash Flow: ${sign}${fmtINR(
      summary.netCashFlow
    )}). Outstanding Lena Baaki is ${fmtINR(
      overview.outstandingLena
    )} and Dena Baaki is ${fmtINR(overview.outstandingDena)}.`,
    metrics: [
      { label: 'Total Income', value: `+${fmtINR(summary.totalIncome)}` },
      { label: 'Total Expenses', value: `−${fmtINR(summary.totalExpense)}` },
      { label: 'Lena Baaki', value: fmtINR(overview.outstandingLena) },
      { label: 'Dena Baaki', value: fmtINR(overview.outstandingDena) }
    ],
    supportingTransactions: dateFilteredTxs.slice(0, 10)
  };
}
