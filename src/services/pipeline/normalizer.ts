export type NumberSpanRole =
  | 'MONETARY'
  | 'REJECTED_CORRECTION'
  | 'PRIOR_BALANCE_REFERENCE'
  | 'SUMMARY_TOTAL'
  | 'BALANCE_ASSERTION'
  | 'UNIT_RATE'
  | 'AMBIGUOUS_RATE'
  | 'NON_MONETARY_DATE'
  | 'NON_MONETARY_TIME'
  | 'NON_MONETARY_QUANTITY'
  | 'NON_MONETARY_IDENTIFIER';

export interface DetectedNumberSpan {
  index: number;
  start: number;
  end: number;
  rawText: string;
  value: number;
  role: NumberSpanRole;
  roleReason?: string;
  hasExplicitCurrency: boolean;
  rateCalculation?: {
    quantity: number;
    unitRate: number;
    impliedTotal: number;
  };
}

export interface NormalizedUtterance {
  originalWorkingText: string;
  digitNormalizedText: string;
  canonicalText: string;
  numberSpans: DetectedNumberSpan[];
  monetarySpans: DetectedNumberSpan[];
  balanceAssertionSpans: DetectedNumberSpan[];
  rejectedCorrectionSpans: DetectedNumberSpan[];
}

// Convert Devanagari digits (०-९) to ASCII digits (0-9) preserving exact string length
export function normalizeDevanagariDigits(input: string): string {
  const devanagariZero = 0x0966;
  return input.replace(/[\u0966-\u096F]/g, (ch) =>
    String(ch.charCodeAt(0) - devanagariZero)
  );
}

// Complete Hindi, Hinglish, Devanagari, and English number words (1-99)
export const NUMBER_WORDS: Record<string, number> = {
  ek: 1, एक: 1, one: 1, a: 1,
  do: 2, दो: 2, two: 2,
  teen: 3, तीन: 3, three: 3,
  chaar: 4, char: 4, चार: 4, four: 4,
  paanch: 5, panch: 5, पांच: 5, पाँच: 5, five: 5,
  chhah: 6, chhe: 6, che: 6, छह: 6, छः: 6, six: 6,
  saat: 7, सात: 7, seven: 7,
  aath: 8, आठ: 8, eight: 8,
  nau: 9, नौ: 9, nine: 9,
  das: 10, दस: 10, ten: 10,
  gyarah: 11, ग्यारह: 11, eleven: 11,
  barah: 12, बारह: 12, twelve: 12,
  terah: 13, तेरह: 13, thirteen: 13,
  chaudah: 14, चौदह: 14, fourteen: 14,
  pandrah: 15, पंद्रह: 15, fifteen: 15,
  solah: 16, सोलह: 16, sixteen: 16,
  satrah: 17, सत्रह: 17, seventeen: 17,
  atharah: 18, अठारह: 18, eighteen: 18,
  unnis: 19, उन्नीस: 19, nineteen: 19,
  bees: 20, बीस: 20, twenty: 20,
  ikkis: 21, इक्कीस: 21,
  baais: 22, बाईस: 22,
  teis: 23, तेईस: 23,
  chaubis: 24, चौबीस: 24,
  pachees: 25, pachis: 25, पच्चीस: 25,
  chhabbis: 26, छब्बीस: 26,
  satais: 27, सत्ताईस: 27,
  athais: 28, अट्ठाईस: 28,
  untis: 29, उनतीस: 29,
  tees: 30, तीस: 30, thirty: 30,
  ikattis: 31, इकतीस: 31,
  battis: 32, बत्तीस: 32,
  taintis: 33, तैंतीस: 33,
  chauntis: 34, चौंतीस: 34,
  paintis: 35, पैंतीस: 35,
  chhattis: 36, छत्तीस: 36,
  saintis: 37, सैंतीस: 37,
  adtis: 38, अड़तीस: 38,
  untalis: 39, उनतालीस: 39,
  chalees: 40, chalis: 40, चालीस: 40, forty: 40,
  pachpan: 55, पचपन: 55,
  pachaas: 50, pachas: 50, पचास: 50, fifty: 50,
  पैंतालीस: 45, paintalis: 45,
  saath: 60, साठ: 60, sixty: 60,
  पैसठ: 65, painsath: 65,
  sattar: 70, सत्तर: 70, seventy: 70,
  pachattar: 75, पचहत्तर: 75,
  assi: 80, अस्सी: 80, eighty: 80,
  pachasi: 85, पचासी: 85,
  nabbe: 90, नब्बे: 90, ninety: 90,
  pichanve: 95, पिचानवे: 95
};

export const MULTIPLIERS: Record<string, number> = {
  sau: 100, so: 100, सौ: 100, hundred: 100,
  hazaar: 1000, hazar: 1000, hajaar: 1000, हज़ार: 1000, हजार: 1000, thousand: 1000, k: 1000,
  lakh: 100000, lac: 100000, लाख: 100000, lakhs: 100000,
  crore: 10000000, करोड़: 10000000
};

function resolveBaseWordOrDigit(tok: string | undefined): number | null {
  if (!tok) return null;
  const clean = tok.toLowerCase().replace(/,/g, '');
  if (/^\d+(?:\.\d+)?$/.test(clean)) return parseFloat(clean);
  if (NUMBER_WORDS[clean] !== undefined && clean !== 'a') return NUMBER_WORDS[clean];
  return null;
}

interface RawToken {
  text: string;
  lower: string;
  start: number;
  end: number;
}

function tokenizeWithOffsets(text: string): RawToken[] {
  const tokens: RawToken[] = [];
  // Split into whitespace-free chunks, keeping punctuation separate except internal commas/dots/colons in digits
  const regex = /\d{1,2}:\d{2}|\d(?:[\d,]*\d)?(?:\.\d+)?(?:k|K)?|[A-Za-z\u0900-\u097F]+|₹|[^\sA-Za-z0-9\u0900-\u097F]/g;
  let m: RegExpExecArray | null;
  while ((m = regex.exec(text)) !== null) {
    tokens.push({
      text: m[0],
      lower: m[0].toLowerCase(),
      start: m.index,
      end: m.index + m[0].length
    });
  }
  return tokens;
}

const CURRENCY_TOKENS = new Set([
  '₹', 'rs', 'inr', 'rupaye', 'rupya', 'rupee', 'rupees', 'रुपये', 'रुपया', 'रुपए', 'रु'
]);

const QUANTITY_UNITS = new Set([
  'kilo', 'kg', 'kgs', 'किलो', 'किग्रा',
  'gram', 'gm', 'gms', 'ग्राम',
  'litre', 'liter', 'litres', 'liters', 'ltr', 'लीटर',
  'ml',
  'packet', 'packets', 'pkt', 'पैकेट',
  'bori', 'बोरी', 'katta', 'कट्टा',
  'piece', 'pieces', 'pc', 'pcs', 'पीस', 'नग',
  'plate', 'plates', 'प्लेट',
  'cup', 'cups', 'कप',
  'glass', 'गिलास',
  'bottle', 'bottles', 'बोतल',
  'box', 'boxes', 'डिब्बा', 'पेटी',
  'dozen', 'darjan', 'दर्जन',
  'meter', 'metre', 'मीटर',
  'pair', 'जोड़ी'
]);

const COUNTABLE_SHOP_NOUNS = new Set([
  'chai', 'चाय', 'samosa', 'samose', 'समोसा', 'समोसे', 'kachori', 'कचौड़ी',
  'roti', 'रोटी', 'bread', 'ब्रेड', 'biscuit', 'बिस्कुट', 'anda', 'ande', 'अंडे'
]);

const MONTH_WORDS = new Set([
  'jan', 'january', 'जनवरी',
  'feb', 'february', 'फरवरी',
  'mar', 'march', 'मार्च',
  'apr', 'april', 'अप्रैल',
  'may', 'मई',
  'jun', 'june', 'जून',
  'jul', 'july', 'जुलाई',
  'aug', 'august', 'अगस्त',
  'sep', 'sept', 'september', 'सितंबर',
  'oct', 'october', 'अक्टूबर',
  'nov', 'november', 'नवंबर',
  'dec', 'december', 'दिसंबर'
]);

const DATE_UNIT_WORDS = new Set([
  'tarikh', 'tareekh', 'तारीख', 'date',
  'din', 'दिन', 'day', 'days',
  'hafte', 'hafta', 'हफ्ते', 'हफ्ता', 'week', 'weeks',
  'mahine', 'mahina', 'महीने', 'महीना', 'month', 'months',
  'saal', 'साल', 'year', 'years'
]);

const TIME_UNIT_WORDS = new Set([
  'baje', 'बजे', 'am', 'pm', 'ghante', 'ghanta', 'घंटे', 'घंटा', 'minute', 'min', 'मिनट'
]);

const IDENTIFIER_PREFIX_WORDS = new Set([
  'shop', 'dukaan', 'दुकान', 'gali', 'गली', 'room', 'कमरा', 'flat',
  'sector', 'सेक्टर', 'ward', 'gate', 'गेट', 'bill', 'बिल', 'invoice',
  'order', 'ऑर्डर', 'platform', 'प्लेटफॉर्म', 'bus', 'route'
]);

/**
 * Canonicalizes colloquial Hinglish / ASR variants for downstream classification
 * without inventing any numbers, dates, or parties.
 */
function buildCanonicalText(digitNormalized: string): string {
  return digitNormalized
    .replace(/(?:^|\s)mall(?=\s+(?:kharida|liya|becha|stock))/gi, ' maal')
    .replace(/\budhar\b/gi, 'udhaar')
    .replace(/\bwaapas\b|\bvapas\b/gi, 'wapas')
    .replace(/\bbharwaya\b|\bbharaya\b|\bdalwaya\b/gi, 'bharwaya')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Scans tokens left-to-right to detect all numeric & Indian number-word spans.
 */
function extractRawNumberSpans(tokens: RawToken[], fullText: string): DetectedNumberSpan[] {
  const spans: DetectedNumberSpan[] = [];
  let i = 0;

  while (i < tokens.length) {
    const tok = tokens[i];

    // 1. Clock format HH:MM (e.g. "9:30")
    if (/^\d{1,2}:\d{2}$/.test(tok.text)) {
      spans.push({
        index: spans.length,
        start: tok.start,
        end: tok.end,
        rawText: fullText.slice(tok.start, tok.end),
        value: parseFloat(tok.text.replace(':', '.')),
        role: 'NON_MONETARY_TIME',
        roleReason: 'Clock time HH:MM format',
        hasExplicitCurrency: false
      });
      i += 1;
      continue;
    }

    // 2. Fractional Hindi idioms: dedh, dhai, sawa, paune, saadhe
    if (['dedh', 'डेढ़', 'dhai', 'dhaai', 'ढाई'].includes(tok.lower)) {
      const nextTok = tokens[i + 1];
      const mult = nextTok ? MULTIPLIERS[nextTok.lower] : undefined;
      if (mult) {
        const factor = ['dedh', 'डेढ़'].includes(tok.lower) ? 1.5 : 2.5;
        const endTok = nextTok;
        spans.push({
          index: spans.length,
          start: tok.start,
          end: endTok.end,
          rawText: fullText.slice(tok.start, endTok.end),
          value: factor * mult,
          role: 'MONETARY',
          hasExplicitCurrency: false
        });
        i += 2;
        continue;
      }
    }

    if (['sawa', 'सवा', 'paune', 'पौने'].includes(tok.lower)) {
      const isSawa = ['sawa', 'सवा'].includes(tok.lower);
      const t1 = tokens[i + 1];
      const t2 = tokens[i + 2];

      // Pattern A: "sawa do hazaar" / "paune do hazaar"
      const baseVal = resolveBaseWordOrDigit(t1?.lower);
      const multAfterBase = t2 ? MULTIPLIERS[t2.lower] : undefined;
      if (baseVal !== null && multAfterBase) {
        const computed = (baseVal + (isSawa ? 0.25 : -0.25)) * multAfterBase;
        spans.push({
          index: spans.length,
          start: tok.start,
          end: t2.end,
          rawText: fullText.slice(tok.start, t2.end),
          value: computed,
          role: 'MONETARY',
          hasExplicitCurrency: false
        });
        i += 3;
        continue;
      }

      // Pattern B: "sawa hazaar" / "sawa sau" / "paune hazaar"
      const directMult = t1 ? MULTIPLIERS[t1.lower] : undefined;
      if (directMult) {
        const computed = (isSawa ? 1.25 : 0.75) * directMult;
        spans.push({
          index: spans.length,
          start: tok.start,
          end: t1.end,
          rawText: fullText.slice(tok.start, t1.end),
          value: computed,
          role: 'MONETARY',
          hasExplicitCurrency: false
        });
        i += 2;
        continue;
      }
    }

    if (['saadhe', 'sadhe', 'साढ़े', 'साढे'].includes(tok.lower)) {
      const t1 = tokens[i + 1];
      const t2 = tokens[i + 2];
      const baseVal = resolveBaseWordOrDigit(t1?.lower);
      const mult = t2 ? MULTIPLIERS[t2.lower] : undefined;
      if (baseVal !== null && mult) {
        spans.push({
          index: spans.length,
          start: tok.start,
          end: t2.end,
          rawText: fullText.slice(tok.start, t2.end),
          value: (baseVal + 0.5) * mult,
          role: 'MONETARY',
          hasExplicitCurrency: false
        });
        i += 3;
        continue;
      }
    }

    // 3. Attached k-suffix like "2.5k" or "10k"
    if (/^\d[\d,]*(?:\.\d+)?k$/i.test(tok.text)) {
      const numericPart = parseFloat(tok.text.slice(0, -1).replace(/,/g, ''));
      if (!isNaN(numericPart) && numericPart > 0) {
        spans.push({
          index: spans.length,
          start: tok.start,
          end: tok.end,
          rawText: fullText.slice(tok.start, tok.end),
          value: Math.round(numericPart * 1000 * 100) / 100,
          role: 'MONETARY',
          hasExplicitCurrency: false
        });
        i += 1;
        continue;
      }
    }

    // 4. Digits or Number Words (including compound "2 hazaar 500" / "do hazaar paanch sau" / "a thousand" / "hazaar rupaye")
    const isDigitToken = /^\d[\d,]*(?:\.\d+)?$/.test(tok.text);
    const isWordNumber =
      NUMBER_WORDS[tok.lower] !== undefined &&
      // Only allow English article "a" if immediately followed by hundred/thousand/lakh
      (tok.lower !== 'a' || (tokens[i + 1] && MULTIPLIERS[tokens[i + 1].lower] !== undefined));
    const isStandaloneMultiplier =
      MULTIPLIERS[tok.lower] !== undefined && tok.lower !== 'k' && tok.lower !== 'so';

    if (isDigitToken || isWordNumber || isStandaloneMultiplier) {
      let total = 0;
      let current = 0;
      let lastMultiplier = Infinity;
      let usedAnyMultiplier = false;
      const startOffset = tok.start;
      let endOffset = tok.end;
      let cursor = i;

      while (cursor < tokens.length) {
        const cTok = tokens[cursor];
        const cIsDigit = /^\d[\d,]*(?:\.\d+)?$/.test(cTok.text);
        const cWordVal =
          NUMBER_WORDS[cTok.lower] !== undefined &&
          (cTok.lower !== 'a' ||
            (tokens[cursor + 1] && MULTIPLIERS[tokens[cursor + 1].lower] !== undefined))
            ? NUMBER_WORDS[cTok.lower]
            : undefined;
        const cMultVal =
          MULTIPLIERS[cTok.lower] !== undefined &&
          // Only allow 'k' or 'so' if preceded by an active current value in this span
          ((cTok.lower !== 'k' && cTok.lower !== 'so') || current > 0)
            ? MULTIPLIERS[cTok.lower]
            : undefined;

        if (cIsDigit || cWordVal !== undefined) {
          const val = cIsDigit ? parseFloat(cTok.text.replace(/,/g, '')) : (cWordVal as number);

          // Prevent merging two separate bare numbers (e.g. "500 600" or "2000 500")
          if (current > 0) {
            // Already holding an un-multiplied value -> cannot append another number unless previous was tens word + unit? Hindi 1-99 is single-word; English "twenty five" (20 + 5):
            const isEnglishTensPlusUnit =
              !cIsDigit &&
              [20, 30, 40, 50, 60, 70, 80, 90].includes(current) &&
              val >= 1 &&
              val <= 9;
            if (isEnglishTensPlusUnit) {
              current += val;
              endOffset = cTok.end;
              cursor += 1;
              continue;
            }
            break;
          }

          // If we already closed a multiplier (total > 0), only continue if val < lastMultiplier
          // AND we actually used a multiplier (e.g., "2 hazaar 500" -> 2000 + 500 = 2500)
          if (total > 0 && (!usedAnyMultiplier || val >= lastMultiplier)) {
            break;
          }

          current = val;
          endOffset = cTok.end;
          cursor += 1;
        } else if (cMultVal !== undefined) {
          // E.g. "hazaar" or "sau"
          if (usedAnyMultiplier && cMultVal >= lastMultiplier && current === 0) {
            break;
          }
          const base = current === 0 ? 1 : current;
          total += base * cMultVal;
          current = 0;
          lastMultiplier = cMultVal;
          usedAnyMultiplier = true;
          endOffset = cTok.end;
          cursor += 1;
        } else {
          break;
        }
      }

      const finalVal = Math.round((total + current) * 100) / 100;
      if (finalVal > 0 && cursor > i) {
        spans.push({
          index: spans.length,
          start: startOffset,
          end: endOffset,
          rawText: fullText.slice(startOffset, endOffset),
          value: finalVal,
          role: 'MONETARY',
          hasExplicitCurrency: false
        });
        i = cursor;
        continue;
      }
    }

    i += 1;
  }

  // Annotate currency markers adjacent to each span
  for (const span of spans) {
    const beforeSlice = fullText.slice(Math.max(0, span.start - 10), span.start).trim().toLowerCase();
    const afterSlice = fullText.slice(span.end, Math.min(fullText.length, span.end + 16)).trim().toLowerCase();

    const beforeHasCurrency = /(?:₹|rs\.?|inr|रु\.?)$/i.test(beforeSlice);
    const afterFirstWord = afterSlice.replace(/^[.,]/, '').trim().split(/\s+/)[0] || '';
    const afterHasCurrency =
      CURRENCY_TOKENS.has(afterFirstWord) ||
      /^(?:rupaye|rupya|rupees|rupee|rs|inr|रुपये|रुपया|रुपए|₹)/i.test(afterSlice);

    span.hasExplicitCurrency = beforeHasCurrency || afterHasCurrency || /k$/i.test(span.rawText);
  }

  return spans;
}

/**
 * Classifies each detected number span's semantic role in context:
 * - Conversational corrections ("500 nahi 700", "400 sorry 450", "700 instead of 500")
 * - Non-financial dates, times, quantities, identifiers, prior balance references ("2000 mein se 1200")
 * - Unit rates ("10 piece 50 ke hisaab se")
 * - Summary totals ("240 samaan, 500 petrol, total 740")
 */
function classifyNumberSpanRoles(spans: DetectedNumberSpan[], text: string): void {
  for (let idx = 0; idx < spans.length; idx++) {
    const span = spans[idx];
    if (span.role !== 'MONETARY') continue;

    const before = text.slice(Math.max(0, span.start - 28), span.start).toLowerCase();
    const after = text.slice(span.end, Math.min(text.length, span.end + 28)).toLowerCase();
    const afterTrim = after.trim();
    const beforeTrim = before.trim();

    // 1. 10-digit Indian phone number
    if (/^[6-9]\d{9}$/.test(span.rawText.replace(/,/g, ''))) {
      span.role = 'NON_MONETARY_IDENTIFIER';
      span.roleReason = '10-digit phone number';
      continue;
    }

    // 2. Identifiers: "shop no 4", "dukaan number 12", "sector 18", "gali no 3", "room 204", "bill no 45"
    const idBeforeRegex =
      /(?:shop|dukaan|दुकान|gali|गली|room|कमरा|flat|sector|सेक्टर|ward|gate|गेट|bill|बिल|invoice|order|ऑर्डर|platform|प्लेटफॉर्म)\s*(?:no\.?|number|नं\.?|नंबर|#)?$/i;
    const explicitNoBefore = /(?:shop|dukaan|bill|room|gali|order|invoice|bus|auto|गाड़ी)\s+(?:no\.?|number|नं\.?|नंबर|#)$/i;
    if (
      !span.hasExplicitCurrency &&
      (explicitNoBefore.test(beforeTrim) ||
        (/(?:sector|सेक्टर|room|कमरा|gali|गली|shop|ward|platform)\s*$/i.test(beforeTrim) && span.value < 1000))
    ) {
      span.role = 'NON_MONETARY_IDENTIFIER';
      span.roleReason = 'Reference / location identifier number';
      continue;
    }

    // 3. Clock Time: "subah 9 baje", "6 pm", "2 ghante"
    const firstAfterWord = afterTrim.split(/[\s,.;:?!]+/)[0] || '';
    if (!span.hasExplicitCurrency && TIME_UNIT_WORDS.has(firstAfterWord)) {
      span.role = 'NON_MONETARY_TIME';
      span.roleReason = `Followed by time unit "${firstAfterWord}"`;
      continue;
    }

    // 4. Calendar Dates & Relative Durations: "15 tarikh", "12 November", "2 mahine ka kiraya", "3 din pehle"
    if (!span.hasExplicitCurrency) {
      if (DATE_UNIT_WORDS.has(firstAfterWord) || MONTH_WORDS.has(firstAfterWord)) {
        span.role = 'NON_MONETARY_DATE';
        span.roleReason = `Date/duration expression ("${span.rawText} ${firstAfterWord}")`;
        continue;
      }
      const lastBeforeWord = beforeTrim.split(/[\s,.;:?!]+/).pop() || '';
      if (MONTH_WORDS.has(lastBeforeWord) && span.value >= 1 && span.value <= 31) {
        span.role = 'NON_MONETARY_DATE';
        span.roleReason = `Day of month ("${lastBeforeWord} ${span.rawText}")`;
        continue;
      }
      if (span.value >= 2020 && span.value <= 2035 && /(?:saal|साल|year|in|\b20\d{2})$/i.test(beforeTrim + ' ' + span.rawText)) {
        // Check if preceded by month or date
        if (MONTH_WORDS.has(lastBeforeWord)) {
          span.role = 'NON_MONETARY_DATE';
          span.roleReason = 'Calendar year';
          continue;
        }
      }
    }

    // 5. Physical Quantities: "2 kilo", "5 litre", "4 cup", "10 piece"
    if (!span.hasExplicitCurrency && QUANTITY_UNITS.has(firstAfterWord)) {
      span.role = 'NON_MONETARY_QUANTITY';
      span.roleReason = `Physical quantity ("${span.rawText} ${firstAfterWord}")`;
      continue;
    }

    // Countable item followed immediately by an explicit price: e.g. "4 samosa 80 rupaye" or "2 chai 40 ka"
    if (
      !span.hasExplicitCurrency &&
      span.value >= 1 &&
      span.value <= 20 &&
      COUNTABLE_SHOP_NOUNS.has(firstAfterWord) &&
      idx + 1 < spans.length
    ) {
      const nextSpan = spans[idx + 1];
      const between = text.slice(span.end, nextSpan.start).trim().toLowerCase();
      // If between is JUST the countable item (e.g. "samosa" or "chai"), then `span` is count and `nextSpan` is price!
      if (COUNTABLE_SHOP_NOUNS.has(between)) {
        span.role = 'NON_MONETARY_QUANTITY';
        span.roleReason = `Item count before price ("${span.rawText} ${between} ${nextSpan.rawText}")`;
        continue;
      }
    }

    // 6. Prior Balance Reference: "2000 mein se 1200 mil gaye" / "out of 2000"
    if (
      /^(?:rupaye|rs\.?|रुपये)?\s*(?:mein se|me se|मे से|में से)\b/i.test(afterTrim) ||
      /(?:out of)\s*$/i.test(beforeTrim)
    ) {
      span.role = 'PRIOR_BALANCE_REFERENCE';
      span.roleReason = 'Prior balance reference ("out of / mein se")';
      continue;
    }
  }

  // Pass 2: Conversational Self-Corrections between adjacent monetary candidates
  for (let idx = 0; idx < spans.length - 1; idx++) {
    const s1 = spans[idx];
    const s2 = spans[idx + 1];
    if (s1.role !== 'MONETARY' || s2.role !== 'MONETARY') continue;

    const between = text.slice(s1.end, s2.start).toLowerCase();
    const beforeS1 = text.slice(Math.max(0, s1.start - 25), s1.start).toLowerCase();

    // Forward correction: "500 nahi, 700", "500 ki jagah 700", "400 sorry 450", "गलती से 200 बोला 300 था"
    const isForwardRepair =
      /(?:^(?:\s*(?:rupaye|rs\.?|रुपये|का|ke|ka))?\s*,?\s*(?:nahi|nahin|नहीं|not|ki jagah|की जगह|ke bajay|के बजाय|sorry|सॉरी|अरे नहीं|matlab|मतलब|i mean|actually|balki|बल्कि)\s*,?(?:\s+(?:balki|बल्कि|woh|वह|वो|था))?\s*,?\s*$)/i.test(
        between
      ) ||
      (/(?:galti se|गलती से|sorry|mistake|actually)/i.test(beforeS1 + ' ' + between) &&
        /(?:bola|बोल दिया|बोला|nahi|nahin|नहीं|था)/i.test(between));

    if (isForwardRepair) {
      s1.role = 'REJECTED_CORRECTION';
      s1.roleReason = `Superseded by conversational correction to ₹${s2.value}`;
      continue;
    }

    // Backward correction: "700 not 500" / "700 instead of 500"
    if (/^\s*(?:rupaye|rs\.?|रुपये)?\s*(?:instead of|not|ना कि)\s*$/i.test(between)) {
      s2.role = 'REJECTED_CORRECTION';
      s2.roleReason = `Rejected in favor of ₹${s1.value} ("instead of / not")`;
      continue;
    }
  }

  // Pass 3: Unit Rate detection ("10 piece 50 rupaye ke hisaab se")
  for (let idx = 0; idx < spans.length; idx++) {
    const span = spans[idx];
    if (span.role !== 'MONETARY') continue;
    const afterAfterCurrency = text
      .slice(span.end, Math.min(text.length, span.end + 35))
      .toLowerCase();

    if (
      /^(?:\s*(?:rupaye|rs\.?|रुपये|₹))?\s*(?:ke hisaab se|के हिसाब से|per\s+\w+|प्रति\s+\S+|each\b)/i.test(
        afterAfterCurrency
      )
    ) {
      // Look for an immediately preceding quantity span
      const prevQty = idx > 0 && spans[idx - 1].role === 'NON_MONETARY_QUANTITY' ? spans[idx - 1] : null;
      // Check if an explicit total span follows right after in the same clause
      const nextMon =
        idx + 1 < spans.length &&
        spans[idx + 1].role === 'MONETARY' &&
        prevQty &&
        Math.abs(spans[idx + 1].value - prevQty.value * span.value) < 0.01
          ? spans[idx + 1]
          : null;

      if (nextMon) {
        span.role = 'UNIT_RATE';
        span.roleReason = `Unit rate (${prevQty!.value} × ${span.value} = ${nextMon.value})`;
      } else if (prevQty) {
        span.role = 'AMBIGUOUS_RATE';
        span.rateCalculation = {
          quantity: prevQty.value,
          unitRate: span.value,
          impliedTotal: Math.round(prevQty.value * span.value * 100) / 100
        };
        span.roleReason = `Unit rate ₹${span.value} with quantity ${prevQty.value} — confirm whether total is ₹${
          prevQty.value * span.value
        } or ₹${span.value}`;
      }
    }
  }

  // Pass 4: Summary Total & Intra-Narrative Balance Assertion detection
  // ("240 samaan, 500 petrol, total 740", "2000 ka maal liya: 1200 cash aur 800 udhaar",
  //  or "I took ₹4,000 from Mantu, returned ₹3,000, and now ₹1,000 remains")
  const activeMonetary = spans.filter((s) => s.role === 'MONETARY');
  if (activeMonetary.length >= 2) {
    const lastSpan = activeMonetary[activeMonetary.length - 1];
    const beforeLast = text.slice(Math.max(0, lastSpan.start - 35), lastSpan.start).toLowerCase();
    const afterLast = text.slice(lastSpan.end, Math.min(text.length, lastSpan.end + 40)).toLowerCase();

    // Check if the trailing span is an explicit Remainder / Balance Assertion after >= 2 prior events
    // e.g. "and now ₹1,000 remains", "aur ab 1000 baaki hai", "ab sirf 500 bacha hai"
    const isRemainderAssertionClause =
      activeMonetary.length >= 3 &&
      (/(?:now|ab|abhi|अब|अभी)\s*(?:sirf|bas|keval|only|सिर्फ|बस|केवल)?\s*(?:₹|rs\.?)?\s*$/i.test(beforeLast) &&
        /^(?:\s*(?:rupaye|rs\.?|रुपये|₹))?\s*(?:aur\s+|और\s+)?(?:remains?|is\s+remaining|is\s+left|left|baaki\s+hai|baaki\s+hain|baki\s+hai|bacha\s+hai|bache\s+hain|reh\s+gaya|बाकी\s+है|बाकी\s+हैं|बचा\s+है|बचे\s+हैं|रह\s+गया)/i.test(
          afterLast
        )) ||
      (activeMonetary.length >= 3 &&
        /^(?:\s*(?:rupaye|rs\.?|रुपये|₹))?\s*(?:remains?|is\s+remaining|still\s+remains|bacha\s+hai|reh\s+gaya|बचा\s+है|रह\s+गया)\b/i.test(
          afterLast
        ));

    if (isRemainderAssertionClause) {
      lastSpan.role = 'BALANCE_ASSERTION';
      lastSpan.roleReason = `Reconciliation balance assertion (₹${lastSpan.value} remaining)`;
    }
  }

  const remainingMonetary = spans.filter((s) => s.role === 'MONETARY');
  if (remainingMonetary.length >= 3) {
    // Case A: Trailing "total / kul / sab milakar <Sum>"
    const lastSpan = remainingMonetary[remainingMonetary.length - 1];
    const beforeLast = text.slice(Math.max(0, lastSpan.start - 30), lastSpan.start).toLowerCase();
    const sumOfPreceding = remainingMonetary
      .slice(0, -1)
      .reduce((acc, s) => acc + s.value, 0);

    if (
      /(?:total|kul|कुल|सब मिलाकर|मिलाकर|milakar)\s*(?:mila ke|milakar|खर्च|kharch|hisaab)?\s*(?:₹|rs\.?)?\s*$/i.test(
        beforeLast
      ) &&
      Math.abs(lastSpan.value - sumOfPreceding) < 0.01
    ) {
      lastSpan.role = 'SUMMARY_TOTAL';
      lastSpan.roleReason = `Explicit summary total of preceding ${remainingMonetary.length - 1} items (₹${sumOfPreceding})`;
    } else {
      // Case B: Leading parent total split into cash + credit ("2000 ka maal kharida, 1200 cash diye aur 800 udhaar/baaki")
      const firstSpan = remainingMonetary[0];
      const restSpans = remainingMonetary.slice(1);
      const sumOfRest = restSpans.reduce((acc, s) => acc + s.value, 0);
      const restText = text.slice(restSpans[0].start).toLowerCase();
      if (
        restSpans.length === 2 &&
        Math.abs(firstSpan.value - sumOfRest) < 0.01 &&
        /(?:baaki|baki|बाकी|udhaar|udhar|उधार)/i.test(restText) &&
        /(?:cash|कैश|upi|यूपीआई|abhi|अभी|diye|दिए|paid)/i.test(restText)
      ) {
        firstSpan.role = 'SUMMARY_TOTAL';
        firstSpan.roleReason = `Parent bill amount (₹${firstSpan.value}) split into ₹${restSpans[0].value} + ₹${restSpans[1].value}`;
      }
    }
  }
}

/**
 * STAGE B Entry Point: Language & Monetary Normalization
 */
export function normalizeUtterance(workingTranscript: string): NormalizedUtterance {
  const cleanedWorking = (workingTranscript || '').replace(/\s+/g, ' ').trim();
  const digitNormalizedText = normalizeDevanagariDigits(cleanedWorking);
  const canonicalText = buildCanonicalText(digitNormalizedText);

  const tokens = tokenizeWithOffsets(digitNormalizedText);
  const numberSpans = extractRawNumberSpans(tokens, digitNormalizedText);
  classifyNumberSpanRoles(numberSpans, digitNormalizedText);

  const monetarySpans = numberSpans.filter(
    (s) => s.role === 'MONETARY' || s.role === 'AMBIGUOUS_RATE'
  );
  const balanceAssertionSpans = numberSpans.filter((s) => s.role === 'BALANCE_ASSERTION');
  const rejectedCorrectionSpans = numberSpans.filter((s) => s.role === 'REJECTED_CORRECTION');

  return {
    originalWorkingText: cleanedWorking,
    digitNormalizedText,
    canonicalText,
    numberSpans,
    monetarySpans,
    balanceAssertionSpans,
    rejectedCorrectionSpans
  };
}
