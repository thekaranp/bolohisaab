import {
  FinancialSummary,
  PersonLedgerItem,
  PersonRelationshipSummary,
  SavedTransaction,
  SettlementStatus,
  TransactionType
} from '../../types/ledger';

export interface CalculableItem {
  amount: number | null | undefined;
  type: TransactionType;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * STAGE F: Deterministic Financial Calculation Layer
 *
 * Accounting invariants enforced:
 * 1. Net Cash Flow = Total Ordinary Income - Total Ordinary Expenses.
 * 2. Lending (LENA), Borrowing (DENA), Repayments (REPAYMENT_IN / REPAYMENT_OUT),
 *    and Internal Transfers (TRANSFER) are NEVER mixed into ordinary Income or Expense totals.
 * 3. Net Receivables Change = LENA - REPAYMENT_IN.
 * 4. Net Payables Change = DENA - REPAYMENT_OUT.
 * 5. Gross Transaction Volume is computed strictly as an auxiliary activity count/volume metric,
 *    never presented as Net Cash Flow or Net Balance.
 */
export function calculateFinancialSummary(items: CalculableItem[]): FinancialSummary {
  let totalIncome = 0;
  let totalExpense = 0;
  let receivablesCreated = 0;
  let repaymentsReceived = 0;
  let payablesCreated = 0;
  let repaymentsMade = 0;
  let totalTransfers = 0;
  let grossTransactionVolume = 0;
  let entryCount = 0;

  for (const item of items) {
    const amt =
      typeof item.amount === 'number' && !isNaN(item.amount) && item.amount > 0
        ? item.amount
        : 0;
    if (amt <= 0) continue;

    entryCount += 1;
    grossTransactionVolume += amt;

    switch (item.type) {
      case 'INCOME':
        totalIncome += amt;
        break;
      case 'EXPENSE':
        totalExpense += amt;
        break;
      case 'LENA':
        receivablesCreated += amt;
        break;
      case 'REPAYMENT_IN':
        repaymentsReceived += amt;
        break;
      case 'DENA':
        payablesCreated += amt;
        break;
      case 'REPAYMENT_OUT':
        repaymentsMade += amt;
        break;
      case 'TRANSFER':
        totalTransfers += amt;
        break;
    }
  }

  totalIncome = round2(totalIncome);
  totalExpense = round2(totalExpense);
  receivablesCreated = round2(receivablesCreated);
  repaymentsReceived = round2(repaymentsReceived);
  payablesCreated = round2(payablesCreated);
  repaymentsMade = round2(repaymentsMade);
  totalTransfers = round2(totalTransfers);
  grossTransactionVolume = round2(grossTransactionVolume);

  const netCashFlow = round2(totalIncome - totalExpense);
  const netReceivablesChange = round2(receivablesCreated - repaymentsReceived);
  const netPayablesChange = round2(payablesCreated - repaymentsMade);

  return {
    totalIncome,
    totalExpense,
    netCashFlow,
    receivablesCreated,
    repaymentsReceived,
    netReceivablesChange,
    payablesCreated,
    repaymentsMade,
    netPayablesChange,
    totalTransfers,
    grossTransactionVolume,
    entryCount
  };
}

/**
 * Deterministic Person-wise Relationship & Udhaar Calculation Engine.
 *
 * Sign convention for `netBalance`:
 *   +ve (> 0): Person owes user (Lena Baaki / Receivable)
 *   -ve (< 0): User owes person (Dena Baaki / Payable)
 *     0      : Settled (Hisaab Clear) or Cash-only
 */
export function calculatePersonRelationships(
  transactions: SavedTransaction[]
): PersonRelationshipSummary[] {
  const byPerson = new Map<string, SavedTransaction[]>();

  for (const tx of transactions) {
    if (!tx.person || !tx.person.trim()) continue;
    const key = tx.person.trim().toLowerCase();
    const list = byPerson.get(key) || [];
    list.push(tx);
    byPerson.set(key, list);
  }

  const summaries: PersonRelationshipSummary[] = [];

  for (const [personKey, txList] of byPerson.entries()) {
    // Sort oldest -> newest to compute accurate running balance after each event
    const chronological = [...txList].sort((a, b) => {
      if (a.dateISO !== b.dateISO) return a.dateISO.localeCompare(b.dateISO);
      return a.createdAt - b.createdAt;
    });

    let totalLent = 0;
    let totalRepaymentIn = 0;
    let totalBorrowed = 0;
    let totalRepaymentOut = 0;
    let totalCashIncome = 0;
    let totalCashExpense = 0;
    let runningNet = 0;

    const historyChronological: PersonLedgerItem[] = [];

    for (const tx of chronological) {
      const amt = typeof tx.amount === 'number' && tx.amount > 0 ? tx.amount : 0;
      let effect = 0;

      switch (tx.type) {
        case 'LENA':
          totalLent += amt;
          effect = +amt;
          break;
        case 'REPAYMENT_IN':
          totalRepaymentIn += amt;
          effect = -amt;
          break;
        case 'DENA':
          totalBorrowed += amt;
          effect = -amt;
          break;
        case 'REPAYMENT_OUT':
          totalRepaymentOut += amt;
          effect = +amt;
          break;
        case 'INCOME':
          totalCashIncome += amt;
          effect = 0;
          break;
        case 'EXPENSE':
          totalCashExpense += amt;
          effect = 0;
          break;
        case 'TRANSFER':
          effect = 0;
          break;
      }

      runningNet = round2(runningNet + effect);
      historyChronological.push({
        transaction: tx,
        runningNetBalance: runningNet,
        effectOnBalance: effect
      });
    }

    const netBalance = round2(
      totalLent - totalRepaymentIn - (totalBorrowed - totalRepaymentOut)
    );
    const outstandingReceivable = netBalance > 0 ? netBalance : 0;
    const outstandingPayable = netBalance < 0 ? Math.abs(netBalance) : 0;

    const hasCreditActivity =
      totalLent > 0 || totalBorrowed > 0 || totalRepaymentIn > 0 || totalRepaymentOut > 0;

    let status: SettlementStatus = 'CASH_ONLY';
    if (netBalance > 0) status = 'LENA_BAAKI';
    else if (netBalance < 0) status = 'DENA_BAAKI';
    else if (hasCreditActivity) status = 'SETTLED';

    const latestTx = chronological[chronological.length - 1];

    summaries.push({
      personKey,
      displayName: latestTx.person!.trim(),
      totalLent: round2(totalLent),
      totalRepaymentIn: round2(totalRepaymentIn),
      totalBorrowed: round2(totalBorrowed),
      totalRepaymentOut: round2(totalRepaymentOut),
      totalCashIncome: round2(totalCashIncome),
      totalCashExpense: round2(totalCashExpense),
      netBalance,
      outstandingReceivable,
      outstandingPayable,
      status,
      lastUpdatedAt: latestTx.updatedAt || latestTx.createdAt,
      lastQuote: latestTx.sourceClause || latestTx.spokenTranscript || latestTx.note,
      transactionCount: chronological.length,
      history: [...historyChronological].reverse() // Newest first for UI display
    });
  }

  // Sort: Active balances first (largest absolute balance), then most recently updated
  summaries.sort((a, b) => {
    const absA = Math.abs(a.netBalance);
    const absB = Math.abs(b.netBalance);
    if (absA > 0 && absB === 0) return -1;
    if (absA === 0 && absB > 0) return 1;
    if (absA !== absB) return absB - absA;
    return b.lastUpdatedAt - a.lastUpdatedAt;
  });

  return summaries;
}

/**
 * Look up a specific person's relationship record by name (exact or prefix/token match).
 */
export function findPersonRelationship(
  transactions: SavedTransaction[],
  personQuery: string | null | undefined
): PersonRelationshipSummary | null {
  if (!personQuery || !personQuery.trim()) return null;
  const q = personQuery.trim().toLowerCase();
  const all = calculatePersonRelationships(transactions);

  const exact = all.find((p) => p.personKey === q);
  if (exact) return exact;

  const tokenMatch = all.find(
    (p) =>
      p.personKey.startsWith(q + ' ') ||
      p.personKey.endsWith(' ' + q) ||
      q.startsWith(p.personKey + ' ')
  );
  return tokenMatch || null;
}

export interface HeadlineMetric {
  label: string;
  formattedValue: string;
  tone: 'positive' | 'negative' | 'neutral' | 'amber' | 'indigo';
  subtext: string;
}

function fmtINR(val: number): string {
  return '₹' + Math.abs(val).toLocaleString('en-IN');
}

/**
 * Produces an unambiguous, truthfully labeled primary metric for a saved or reviewed batch.
 * Never labels gross volume as net balance or cash flow.
 */
export function getBatchHeadlineMetric(summary: FinancialSummary): HeadlineMetric {
  const hasOrdinaryCash = summary.totalIncome > 0 || summary.totalExpense > 0;
  const hasBothCashDirections = summary.totalIncome > 0 && summary.totalExpense > 0;
  const hasCreditOrTransfer =
    summary.receivablesCreated > 0 ||
    summary.repaymentsReceived > 0 ||
    summary.payablesCreated > 0 ||
    summary.repaymentsMade > 0 ||
    summary.totalTransfers > 0;

  if (hasBothCashDirections) {
    const sign = summary.netCashFlow > 0 ? '+' : summary.netCashFlow < 0 ? '−' : '';
    return {
      label: 'Net Cash Flow (Income − Expenses)',
      formattedValue: `${sign}${fmtINR(summary.netCashFlow)}`,
      tone: summary.netCashFlow > 0 ? 'positive' : summary.netCashFlow < 0 ? 'negative' : 'neutral',
      subtext: `Income +${fmtINR(summary.totalIncome)} · Expenses −${fmtINR(summary.totalExpense)}`
    };
  }

  if (summary.totalIncome > 0 && !hasCreditOrTransfer) {
    return {
      label: 'Total Income',
      formattedValue: `+${fmtINR(summary.totalIncome)}`,
      tone: 'positive',
      subtext: `${summary.entryCount} income ${summary.entryCount === 1 ? 'entry' : 'entries'}`
    };
  }

  if (summary.totalExpense > 0 && !hasCreditOrTransfer) {
    return {
      label: 'Total Expenses',
      formattedValue: `−${fmtINR(summary.totalExpense)}`,
      tone: 'negative',
      subtext: `${summary.entryCount} expense ${summary.entryCount === 1 ? 'entry' : 'entries'}`
    };
  }

  if (!hasOrdinaryCash) {
    // Check if borrowing + repayment happened in the same batch (e.g. "I took 4000 from Mantu, returned 3000")
    if (
      summary.payablesCreated > 0 &&
      summary.repaymentsMade > 0 &&
      summary.receivablesCreated === 0 &&
      summary.repaymentsReceived === 0
    ) {
      return {
        label: 'Net Payable Remaining (Borrowed − Repaid)',
        formattedValue: fmtINR(summary.netPayablesChange),
        tone: 'indigo',
        subtext: `Borrowed ${fmtINR(summary.payablesCreated)} · Repaid ${fmtINR(summary.repaymentsMade)}`
      };
    }

    // Check if lending + repayment received happened in the same batch
    if (
      summary.receivablesCreated > 0 &&
      summary.repaymentsReceived > 0 &&
      summary.payablesCreated === 0 &&
      summary.repaymentsMade === 0
    ) {
      return {
        label: 'Net Receivable Remaining (Lent − Recovered)',
        formattedValue: fmtINR(summary.netReceivablesChange),
        tone: 'amber',
        subtext: `Lent ${fmtINR(summary.receivablesCreated)} · Recovered ${fmtINR(summary.repaymentsReceived)}`
      };
    }

    if (
      summary.receivablesCreated > 0 &&
      summary.payablesCreated === 0 &&
      summary.repaymentsReceived === 0 &&
      summary.repaymentsMade === 0 &&
      summary.totalTransfers === 0
    ) {
      return {
        label: 'Total Lent (Receivable · Lena Hai)',
        formattedValue: fmtINR(summary.receivablesCreated),
        tone: 'amber',
        subtext: 'Tracked under Receivables (excluded from Expenses)'
      };
    }
    if (
      summary.payablesCreated > 0 &&
      summary.receivablesCreated === 0 &&
      summary.repaymentsReceived === 0 &&
      summary.repaymentsMade === 0 &&
      summary.totalTransfers === 0
    ) {
      return {
        label: 'Total Borrowed (Payable · Dena Hai)',
        formattedValue: fmtINR(summary.payablesCreated),
        tone: 'indigo',
        subtext: 'Tracked under Payables (excluded from Income)'
      };
    }
    if (
      summary.repaymentsReceived > 0 &&
      summary.receivablesCreated === 0 &&
      summary.payablesCreated === 0 &&
      summary.repaymentsMade === 0
    ) {
      return {
        label: 'Repayment Received (Udhaar Recovery)',
        formattedValue: `+${fmtINR(summary.repaymentsReceived)}`,
        tone: 'positive',
        subtext: 'Reduces outstanding Receivables (Lena Baaki)'
      };
    }
    if (
      summary.repaymentsMade > 0 &&
      summary.receivablesCreated === 0 &&
      summary.payablesCreated === 0 &&
      summary.repaymentsReceived === 0
    ) {
      return {
        label: 'Debt Repaid (Udhaar Chukaya)',
        formattedValue: `−${fmtINR(summary.repaymentsMade)}`,
        tone: 'indigo',
        subtext: 'Reduces outstanding Payables (Dena Baaki)'
      };
    }
    if (summary.totalTransfers > 0 && summary.grossTransactionVolume === summary.totalTransfers) {
      return {
        label: 'Internal Cash / Bank Transfer',
        formattedValue: fmtINR(summary.totalTransfers),
        tone: 'neutral',
        subtext: 'Neutral transfer (excluded from Income & Expenses)'
      };
    }
  }

  if (hasOrdinaryCash) {
    const sign = summary.netCashFlow > 0 ? '+' : summary.netCashFlow < 0 ? '−' : '';
    return {
      label: 'Net Cash Flow (Excl. Credit / Udhaar)',
      formattedValue: `${sign}${fmtINR(summary.netCashFlow)}`,
      tone: summary.netCashFlow > 0 ? 'positive' : summary.netCashFlow < 0 ? 'negative' : 'neutral',
      subtext: `Separate credit/transfer activity: ${fmtINR(
        summary.receivablesCreated +
          summary.payablesCreated +
          summary.repaymentsReceived +
          summary.repaymentsMade +
          summary.totalTransfers
      )}`
    };
  }

  return {
    label: 'Gross Transaction Volume',
    formattedValue: fmtINR(summary.grossTransactionVolume),
    tone: 'neutral',
    subtext: `Across ${summary.entryCount} credit/settlement entries`
  };
}

/**
 * Computes Ledger & Today Pulse metrics across persisted SavedTransactions,
 * using person-wise net balances so person receivables and payables never cancel each other across different people!
 */
export function calculateLedgerOverview(transactions: SavedTransaction[], todayISO: string) {
  const todayItems = transactions.filter((t) => t.dateISO === todayISO);
  const todaySummary = calculateFinancialSummary(todayItems);
  const allTimeSummary = calculateFinancialSummary(transactions);
  const relationships = calculatePersonRelationships(transactions);

  // Person-wise outstanding receivables & payables (plus any anonymous credit entries)
  let personLenaTotal = 0;
  let personDenaTotal = 0;
  for (const rel of relationships) {
    personLenaTotal += rel.outstandingReceivable;
    personDenaTotal += rel.outstandingPayable;
  }

  // Anonymous credit entries (where person === null)
  const anonItems = transactions.filter((t) => !t.person || !t.person.trim());
  const anonSummary = calculateFinancialSummary(anonItems);
  const anonLena = Math.max(0, anonSummary.receivablesCreated - anonSummary.repaymentsReceived);
  const anonDena = Math.max(0, anonSummary.payablesCreated - anonSummary.repaymentsMade);

  const outstandingLena = round2(personLenaTotal + anonLena);
  const outstandingDena = round2(personDenaTotal + anonDena);

  return {
    todayIncome: todaySummary.totalIncome,
    todayExpense: todaySummary.totalExpense,
    todayNetCashFlow: todaySummary.netCashFlow,
    outstandingLena,
    outstandingDena,
    allTimeSummary,
    relationships
  };
}

export type DateFilterPreset = 'ALL' | 'TODAY' | 'YESTERDAY' | 'THIS_WEEK' | 'THIS_MONTH' | 'LAST_MONTH';

export function filterTransactionsByDatePreset(
  transactions: SavedTransaction[],
  preset: DateFilterPreset,
  todayISO: string
): SavedTransaction[] {
  if (preset === 'ALL') return transactions;
  if (preset === 'TODAY') return transactions.filter((t) => t.dateISO === todayISO);

  const [y, m, d] = todayISO.split('-').map(Number);
  const todayDate = new Date(y, m - 1, d);

  if (preset === 'YESTERDAY') {
    const yest = new Date(todayDate);
    yest.setDate(yest.getDate() - 1);
    const yISO = `${yest.getFullYear()}-${String(yest.getMonth() + 1).padStart(2, '0')}-${String(
      yest.getDate()
    ).padStart(2, '0')}`;
    return transactions.filter((t) => t.dateISO === yISO);
  }

  if (preset === 'THIS_WEEK') {
    const weekAgo = new Date(todayDate);
    weekAgo.setDate(weekAgo.getDate() - 6);
    const wISO = `${weekAgo.getFullYear()}-${String(weekAgo.getMonth() + 1).padStart(2, '0')}-${String(
      weekAgo.getDate()
    ).padStart(2, '0')}`;
    return transactions.filter((t) => t.dateISO >= wISO && t.dateISO <= todayISO);
  }

  if (preset === 'THIS_MONTH') {
    const monthPrefix = todayISO.slice(0, 7); // YYYY-MM
    return transactions.filter((t) => t.dateISO.startsWith(monthPrefix));
  }

  if (preset === 'LAST_MONTH') {
    const lastMonthDate = new Date(y, m - 2, 1);
    const lmPrefix = `${lastMonthDate.getFullYear()}-${String(
      lastMonthDate.getMonth() + 1
    ).padStart(2, '0')}`;
    return transactions.filter((t) => t.dateISO.startsWith(lmPrefix));
  }

  return transactions;
}

export interface CategoryBreakdownItem {
  category: string;
  type: TransactionType;
  amount: number;
  count: number;
  percentageOfType: number;
}

export function calculateCategoryBreakdown(
  transactions: SavedTransaction[],
  targetType: TransactionType = 'EXPENSE'
): CategoryBreakdownItem[] {
  const filtered = transactions.filter((t) => t.type === targetType && t.amount > 0);
  const totalForType = filtered.reduce((acc, t) => acc + t.amount, 0);
  if (totalForType <= 0) return [];

  const byCat = new Map<string, { amount: number; count: number }>();
  for (const tx of filtered) {
    const cur = byCat.get(tx.category) || { amount: 0, count: 0 };
    cur.amount = round2(cur.amount + tx.amount);
    cur.count += 1;
    byCat.set(tx.category, cur);
  }

  const list: CategoryBreakdownItem[] = [];
  for (const [category, data] of byCat.entries()) {
    list.push({
      category,
      type: targetType,
      amount: data.amount,
      count: data.count,
      percentageOfType: Math.round((data.amount / totalForType) * 100)
    });
  }

  list.sort((a, b) => b.amount - a.amount);
  return list;
}
