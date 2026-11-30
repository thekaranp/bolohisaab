import { describe, expect, it } from 'vitest';
import {
  extractAmountFromClause,
  parseSpokenTransactions
} from '../services/transactionParser';

describe('Bolohisab Hinglish / Hindi / English Transaction Parser', () => {
  const fixedNow = new Date('2026-11-30T14:00:00Z');

  it('extracts numeric and Hindi spoken word amounts accurately', () => {
    expect(extractAmountFromClause('Aaj 500 rupaye petrol mein kharch hue')).toBe(500);
    expect(extractAmountFromClause('Ramesh se 2,000 rupaye mile')).toBe(2000);
    expect(extractAmountFromClause('Do hazaar ka maal liya')).toBe(2000);
    expect(extractAmountFromClause('दो हज़ार का माल खरीदा')).toBe(2000);
    expect(extractAmountFromClause('पांच सौ रुपये पेट्रोल में खर्च हुए')).toBe(500);
    expect(extractAmountFromClause('Dedh hazaar ka samaan liya')).toBe(1500);
    expect(extractAmountFromClause('Aaj ki sales 15 hazaar rahi')).toBe(15000);
    expect(extractAmountFromClause('Actually 500 nahi, 700 tha')).toBe(700);
  });

  it('parses a compound multi-transaction utterance into multiple atomic entries', () => {
    const res = parseSpokenTransactions(
      'Aaj 2,000 ka maal kharida aur 500 Ramesh ko udhaar diye',
      fixedNow
    );

    expect(res.hasErrors).toBe(false);
    expect(res.drafts).toHaveLength(2);

    expect(res.drafts[0].amount).toBe(2000);
    expect(res.drafts[0].type).toBe('EXPENSE');
    expect(res.drafts[0].category).toBe('Purchase / Stock (Maal)');

    expect(res.drafts[1].amount).toBe(500);
    expect(res.drafts[1].type).toBe('LENA');
    expect(res.drafts[1].person).toBe('Ramesh');
  });

  it('parses Devanagari multi-transaction speech from hi-IN Web Speech API', () => {
    const res = parseSpokenTransactions(
      'आज 2000 का माल खरीदा और 500 रमेश को उधार दिए',
      fixedNow
    );

    expect(res.hasErrors).toBe(false);
    expect(res.drafts).toHaveLength(2);
    expect(res.drafts[0].amount).toBe(2000);
    expect(res.drafts[0].type).toBe('EXPENSE');
    expect(res.drafts[1].amount).toBe(500);
    expect(res.drafts[1].type).toBe('LENA');
    expect(res.drafts[1].person).toBe('रमेश');
  });

  it('classifies income, expense, lena hai, and dena hai correctly', () => {
    const incomeRes = parseSpokenTransactions('Ramesh se 2,000 rupaye UPI se mile', fixedNow);
    expect(incomeRes.drafts[0].type).toBe('INCOME');
    expect(incomeRes.drafts[0].amount).toBe(2000);
    expect(incomeRes.drafts[0].person).toBe('Ramesh');
    expect(incomeRes.drafts[0].paymentMethod).toBe('UPI');

    const denaRes = parseSpokenTransactions('Mohan ko 3,000 dene hain', fixedNow);
    expect(denaRes.drafts[0].type).toBe('DENA');
    expect(denaRes.drafts[0].amount).toBe(3000);
    expect(denaRes.drafts[0].person).toBe('Mohan');

    const kalExpense = parseSpokenTransactions('Kal 1,200 ka petrol bharaya', fixedNow);
    expect(kalExpense.drafts[0].type).toBe('EXPENSE');
    expect(kalExpense.drafts[0].category).toBe('Fuel / Petrol');
    expect(kalExpense.drafts[0].dateISO).toBe('2026-11-29');
  });

  it('flags an explicit parsing/validation error when no amount is present', () => {
    const invalidRes = parseSpokenTransactions('Aaj petrol bharaya', fixedNow);
    expect(invalidRes.hasErrors).toBe(true);
    expect(invalidRes.drafts[0].amount).toBeNull();
    expect(invalidRes.drafts[0].validationError).toBeTruthy();
  });
});
