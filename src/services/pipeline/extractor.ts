import {
  CATEGORIES_BY_TYPE,
  ConfirmableField,
  ExtractionConfidence,
  ParsedTransactionDraft,
  PaymentMethod,
  SavedTransaction,
  TransactionType
} from '../../types/ledger';
import {
  calculatePersonRelationships,
  findPersonRelationship
} from './financialCalculator';
import { TransactionSegment } from './segmenter';

function hasPhrase(text: string, phrases: string[]): boolean {
  for (const p of phrases) {
    const escaped = p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(`(?:^|[\\s,.;:?!।()-])${escaped}(?=$|[\\s,.;:?!।()-])`, 'i');
    if (regex.test(text)) return true;
  }
  return false;
}

const STOPWORDS_FOR_PERSON = new Set([
  'aaj', 'kal', 'parso', 'parson', 'maine', 'humne', 'mujhe', 'मुझसे', 'मुझे', 'मैंने', 'हमने',
  'mera', 'meri', 'mere', 'apne', 'apna', 'usko', 'usse', 'unse', 'unko', 'inhone', 'usne',
  'petrol', 'diesel', 'cng', 'maal', 'mall', 'samaan', 'stock', 'dukaan', 'shop', 'market', 'mandi',
  'bank', 'atm', 'upi', 'cash', 'paytm', 'gpay', 'phonepe', 'rupaye', 'rupya', 'rupees',
  'transfer', 'account', 'card', 'cheque', 'check', 'neft', 'imps', 'rtgs', 'online', 'qr', 'scanner', 'wallet', 'jeb', 'galla', 'galle',
  'paise', 'paisa', 'payment', 'salary', 'rent', 'kiraya', 'bill', 'bijli', 'water', 'wifi',
  'chai', 'coffee', 'khana', 'food', 'lunch', 'dinner', 'nashta', 'samosa', 'snacks', 'sabzi',
  'doodh', 'ration', 'auto', 'cab', 'taxi', 'bus', 'train', 'metro', 'rickshaw', 'ticket',
  'today', 'yesterday', 'spent', 'paid', 'received', 'got', 'gave', 'lent', 'borrowed',
  'udhaar', 'udhar', 'kharch', 'kharida', 'liya', 'liye', 'diya', 'diye', 'wapas', 'chukaya',
  'subah', 'shaam', 'dopahar', 'raat', 'total', 'kul', 'abhi', 'baaki', 'baki', 'purana', 'purane',
  'tarikh', 'tareekh', 'date', 'hisaab', 'hisab', 'galti', 'mistake', 'makan', 'malik', 'ghar',
  'jan', 'january', 'feb', 'february', 'mar', 'march', 'apr', 'april', 'may', 'jun', 'june',
  'jul', 'july', 'aug', 'august', 'sep', 'sept', 'september', 'oct', 'october', 'nov', 'november', 'dec', 'december',
  'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday',
  'आज', 'कल', 'परसों', 'पेट्रोल', 'डीजल', 'माल', 'सामान', 'उधार', 'खर्च', 'पेमेंट',
  'पैसे', 'रुपये', 'किराया', 'बिल', 'बिजली', 'चाय', 'नाश्ता', 'खाना', 'सब्जी', 'दूध',
  'राशन', 'ऑटो', 'बस', 'ट्रेन', 'रिक्शा', 'बैंक', 'एटीएम', 'कैश', 'यूपीआई', 'वापस', 'बाकी',
  'खाते', 'कार्ड', 'चेक', 'ट्रांसफर', 'ऑनलाइन', 'जेब', 'गल्ले',
  'तारीख', 'हिसाब', 'गलती', 'मकान', 'मालिक', 'दुकान', 'घर',
  'जनवरी', 'फरवरी', 'मार्च', 'अप्रैल', 'मई', 'जून', 'जुलाई', 'अगस्त', 'सितंबर', 'अक्टूबर', 'नवंबर', 'दिसंबर'
]);

const GENERIC_VENDOR_ROLES = new Set([
  'driver', 'ड्राइवर',
  'maid', 'bai', 'बाई', 'कामवाली',
  'helper', 'हेल्पर', 'labour', 'majdoor', 'मजदूर', 'staff', 'स्टाफ',
  'doodhwala', 'doodhwale', 'दूधवाला', 'दूधवाले', 'milkman',
  'sabziwala', 'sabziwale', 'सब्जीवाला', 'सब्जीवाले',
  'autowala', 'autowale', 'ऑटोवाला', 'ऑटोवाले', 'cabwala', 'rickshawala',
  'plumber', 'प्लंबर', 'electrician', 'इलेक्ट्रीशियन', 'mistri', 'मिस्त्री', 'mechanic',
  'doctor', 'डॉक्टर', 'chemist', 'medical',
  'landlord', 'makan malik', 'मकान मालिक', 'owner',
  'watchman', 'guard', 'गार्ड', 'sweeper', 'kabadivala'
]);

function capitalizeParty(raw: string): string {
  return raw
    .trim()
    .split(/\s+/)
    .map((w) => {
      if (/[\u0900-\u097F]/.test(w)) return w;
      return w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();
    })
    .join(' ');
}

export function extractPartyFromSegment(seg: TransactionSegment): {
  person: string | null;
  vendorRoleDetected: string | null;
} {
  if (seg.distributivePartyOverride) {
    return {
      person: capitalizeParty(seg.distributivePartyOverride),
      vendorRoleDetected: null
    };
  }

  const sourceForParty = seg.inheritedContextClause
    ? `${seg.digitNormalizedSlice} ${seg.inheritedContextClause}`
    : seg.digitNormalizedSlice;
  const cleaned = sourceForParty.replace(/[.,?!;:()]/g, ' ').replace(/\s+/g, ' ').trim();
  const lower = cleaned.toLowerCase();

  // Check if a generic vendor role is present
  let vendorRoleDetected: string | null = null;
  for (const role of GENERIC_VENDOR_ROLES) {
    if (hasPhrase(lower, [role])) {
      vendorRoleDetected = role;
      break;
    }
  }

  // Pattern 1: Hinglish & Devanagari "<Name / Multi-word Business> se / ko / ne"
  const postpositionRegex =
    /(?:^|\s)([A-Za-z\u0900-\u097F]{2,22}(?:\s+(?:sharma|verma|gupta|patel|singh|kumar|yadav|khan|lal|devi|rao|nair|iyer|joshi|agarwal|aggarwal|bhai|ji|sir|didi|bhaiya|traders|store|stores|kirana|enterprises|electronics|motors|garments|agency|mart|sons|wholesale|pharma|शर्मा|वर्मा|गुप्ता|पटेल|सिंह|कुमार|यादव|लाल|देवी|भाई|भैया|जी|ट्रेडर्स|स्टोर|किराना|एंटरप्राइजेज|होलसेल))?)\s+(?:se|ko|ne|से|को|ने)(?=$|\s)/gi;

  let m: RegExpExecArray | null;
  while ((m = postpositionRegex.exec(cleaned)) !== null) {
    const candidate = m[1].trim();
    const words = candidate.split(/\s+/);
    const firstLower = words[0].toLowerCase();
    const fullLower = candidate.toLowerCase();

    if (
      STOPWORDS_FOR_PERSON.has(firstLower) ||
      STOPWORDS_FOR_PERSON.has(fullLower) ||
      GENERIC_VENDOR_ROLES.has(firstLower) ||
      GENERIC_VENDOR_ROLES.has(fullLower) ||
      !isNaN(Number(firstLower))
    ) {
      continue;
    }

    // If 2 words and first word is a stopword (e.g. "aaj Ramesh"), strip first word
    if (words.length === 2 && STOPWORDS_FOR_PERSON.has(firstLower)) {
      const second = words[1];
      if (!STOPWORDS_FOR_PERSON.has(second.toLowerCase()) && !GENERIC_VENDOR_ROLES.has(second.toLowerCase())) {
        return { person: capitalizeParty(second), vendorRoleDetected };
      }
      continue;
    }

    return { person: capitalizeParty(candidate), vendorRoleDetected };
  }

  // Pattern 2: Possessive credit/settlement "<Name> ka/ke [amount] udhaar / hisaab / baaki / wapas"
  const possessiveRegex =
    /(?:^|\s)([A-Za-z\u0900-\u097F]{2,20}(?:\s+(?:bhai|ji|traders|store|शर्मा|गुप्ता|भाई|जी|ट्रेडर्स))?)\s+(?:ka|ke|का|के)\s+(?:\d[\d,]*\s+)?(?:udhaar|udhar|hisaab|baaki|baki|wapas|उधार|हिसाब|बाकी|वापस)/i;
  const possMatch = cleaned.match(possessiveRegex);
  if (possMatch) {
    const cand = possMatch[1].trim();
    const candLower = cand.toLowerCase();
    if (!STOPWORDS_FOR_PERSON.has(candLower) && !GENERIC_VENDOR_ROLES.has(candLower)) {
      return { person: capitalizeParty(cand), vendorRoleDetected };
    }
  }

  // Pattern 3: English prepositions "from / to / by <Name>"
  const engPrepRegex =
    /(?:^|\s)(?:from|to|by)\s+([A-Za-z\u0900-\u097F]{2,20}(?:\s+(?:Traders|Store|Enterprises|Mart|Wholesale|Sharma|Verma|Gupta|Kumar|Singh|Bhai|Ji))?)(?=$|\s)/gi;
  while ((m = engPrepRegex.exec(cleaned)) !== null) {
    const cand = m[1].trim();
    const firstLower = cand.split(/\s+/)[0].toLowerCase();
    if (
      !STOPWORDS_FOR_PERSON.has(firstLower) &&
      !GENERIC_VENDOR_ROLES.has(firstLower) &&
      !['eat', 'buy', 'pay', 'get', 'office', 'home', 'work', 'school', 'college', 'hospital'].includes(firstLower)
    ) {
      return { person: capitalizeParty(cand), vendorRoleDetected };
    }
  }

  // Pattern 4: English SVO "paid / lent / repaid / owes <CapitalizedName>"
  const engVerbObjRegex =
    /\b(?:paid(?:\s+back)?|lent|gave|repaid)\s+([A-Z][a-z]{2,18}(?:\s+[A-Z][a-z]{2,18})?)\b/;
  const evoMatch = cleaned.match(engVerbObjRegex);
  if (evoMatch) {
    const cand = evoMatch[1].trim();
    const firstLower = cand.split(/\s+/)[0].toLowerCase();
    if (!STOPWORDS_FOR_PERSON.has(firstLower) && !GENERIC_VENDOR_ROLES.has(firstLower)) {
      return { person: capitalizeParty(cand), vendorRoleDetected };
    }
  }

  // Pattern 5: "<CapitalizedName> owes me / paid me / gave me"
  const engSubjRegex =
    /(?:^|\s)([A-Z][a-z]{2,18}(?:\s+[A-Z][a-z]{2,18})?)\s+(?:owes|owed|paid|gave|sent|returned|repaid)\b/;
  const esMatch = cleaned.match(engSubjRegex);
  if (esMatch) {
    const cand = esMatch[1].trim();
    const firstLower = cand.split(/\s+/)[0].toLowerCase();
    if (!STOPWORDS_FOR_PERSON.has(firstLower) && !GENERIC_VENDOR_ROLES.has(firstLower)) {
      return { person: capitalizeParty(cand), vendorRoleDetected };
    }
  }

  // Pattern 6: Bare "<Name> <Amount>" (ambiguous party + amount with no postposition)
  const barePartyMatch = cleaned.match(/^([A-Za-z\u0900-\u097F]{3,18})\s+\d[\d,]*$/);
  if (barePartyMatch) {
    const cand = barePartyMatch[1].trim();
    const candLower = cand.toLowerCase();
    if (!STOPWORDS_FOR_PERSON.has(candLower) && !GENERIC_VENDOR_ROLES.has(candLower)) {
      return { person: capitalizeParty(cand), vendorRoleDetected };
    }
  }

  return { person: null, vendorRoleDetected };
}

const MONTH_INDEX: Record<string, number> = {
  jan: 0, january: 0, जनवरी: 0,
  feb: 1, february: 1, फरवरी: 1,
  mar: 2, march: 2, मार्च: 2,
  apr: 3, april: 3, अप्रैल: 3,
  may: 4, मई: 4,
  jun: 5, june: 5, जून: 5,
  jul: 6, july: 6, जुलाई: 6,
  aug: 7, august: 7, अगस्त: 7,
  sep: 8, sept: 8, september: 8, सितंबर: 8,
  oct: 9, october: 9, अक्टूबर: 9,
  nov: 10, november: 10, नवंबर: 10,
  dec: 11, december: 11, दिसंबर: 11
};

function toISODate(d: Date): string {
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

export function extractDateFromSegment(
  seg: TransactionSegment,
  now: Date
): { dateISO: string; isDateUncertain: boolean; dateWarning?: string } {
  const combined = `${seg.digitNormalizedSlice} ${seg.inheritedDateClause || ''}`.toLowerCase();
  const target = new Date(now);

  // 1. "<N> din pehle" / "<N> days ago"
  const daysAgoMatch = combined.match(/(\d{1,2})\s*(?:din\s+pehle|दिन\s+पहले|days?\s+ago)/i);
  if (daysAgoMatch) {
    const days = parseInt(daysAgoMatch[1], 10);
    target.setDate(target.getDate() - days);
    return { dateISO: toISODate(target), isDateUncertain: false };
  }

  // 2. Explicit "<Day> <Month>" or "<Month> <Day>"
  const dayMonthMatch = combined.match(
    /\b(\d{1,2})\s+(jan|january|जनवरी|feb|february|फरवरी|mar|march|मार्च|apr|april|अप्रैल|may|मई|jun|june|जून|jul|july|जुलाई|aug|august|अगस्त|sep|sept|september|सितंबर|oct|october|अक्टूबर|nov|november|नवंबर|dec|december|दिसंबर)\b/i
  );
  if (dayMonthMatch) {
    const day = parseInt(dayMonthMatch[1], 10);
    const monthIdx = MONTH_INDEX[dayMonthMatch[2].toLowerCase()];
    if (day >= 1 && day <= 31 && monthIdx !== undefined) {
      const explicitDate = new Date(now.getFullYear(), monthIdx, day);
      return { dateISO: toISODate(explicitDate), isDateUncertain: false };
    }
  }

  // 3. "<Day> tarikh / तारीख"
  const tarikhMatch = combined.match(/\b(\d{1,2})\s*(?:tarikh|tareekh|तारीख)\b/i);
  if (tarikhMatch) {
    const day = parseInt(tarikhMatch[1], 10);
    if (day >= 1 && day <= 31) {
      const explicitDate = new Date(now.getFullYear(), now.getMonth(), day);
      const uncertain = day > now.getDate();
      return {
        dateISO: toISODate(explicitDate),
        isDateUncertain: uncertain,
        dateWarning: uncertain
          ? `"${day} tarikh" is after today's date in this month — confirm exact month/date.`
          : undefined
      };
    }
  }

  // 4. Relative "parso" / "kal" / "aaj"
  if (hasPhrase(combined, ['parso', 'parson', 'परसों', 'day before yesterday'])) {
    target.setDate(target.getDate() - 2);
    return { dateISO: toISODate(target), isDateUncertain: false };
  }
  if (hasPhrase(combined, ['kal', 'कल', 'yesterday'])) {
    // Check if future ("kal dunga" / "kal dena hai")
    if (hasPhrase(combined, ['dunga', 'denge', 'दूंगा', 'देंगे', 'tomorrow'])) {
      return {
        dateISO: toISODate(now),
        isDateUncertain: true,
        dateWarning: '"Kal" used with future expression — defaulted date to Today; please verify.'
      };
    }
    target.setDate(target.getDate() - 1);
    return { dateISO: toISODate(target), isDateUncertain: false };
  }

  // 5. Vague relative dates ("pichle hafte", "kuch din pehle", "monday ko")
  if (
    hasPhrase(combined, [
      'pichle hafte', 'पिछले हफ्ते', 'last week',
      'kuch din pehle', 'कुछ दिन पहले', 'us din', 'उस दिन',
      'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday',
      'सोमवार', 'मंगलवार', 'बुधवार', 'गुरुवार', 'शुक्रवार', 'शनिवार', 'रविवार'
    ])
  ) {
    return {
      dateISO: toISODate(now),
      isDateUncertain: true,
      dateWarning: 'Relative day mentioned — defaulted to Today; please confirm the exact date.'
    };
  }

  return { dateISO: toISODate(now), isDateUncertain: false };
}

export function extractPaymentMethodFromSegment(
  seg: TransactionSegment,
  type: TransactionType
): PaymentMethod {
  const lower = seg.digitNormalizedSlice.toLowerCase();
  if (
    hasPhrase(lower, [
      'upi', 'gpay', 'google pay', 'phonepe', 'phone pe', 'paytm', 'bhim', 'qr', 'online',
      'यूपीआई', 'जीपे', 'फोनपे', 'पेटीएम', 'ऑनलाइन'
    ])
  ) {
    return 'UPI';
  }
  if (
    hasPhrase(lower, [
      'bank', 'neft', 'imps', 'rtgs', 'account', 'cheque', 'check', 'netbanking', 'card', 'debit card', 'atm',
      'बैंक', 'चेक', 'अकाउंट', 'खाते में'
    ])
  ) {
    return 'Bank';
  }
  if (hasPhrase(lower, ['cash', 'nagad', 'nakad', 'कैश', 'नकद', 'नगद'])) {
    return 'Cash';
  }
  if (type === 'LENA' || type === 'DENA') {
    return 'Credit';
  }
  return 'Cash';
}

interface ClassificationOutcome {
  type: TransactionType;
  category: string;
  hasStrongDirectionSignal: boolean;
  hasSpecificCategorySignal: boolean;
  isDirectionAmbiguous: boolean;
  hasConflictingVerbs: boolean;
  ambiguityMessage?: string;
}

function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function classifySegmentDirectionAndCategory(
  seg: TransactionSegment,
  person: string | null,
  vendorRoleDetected: string | null,
  priorNarrativeCreditType: 'LENA' | 'DENA' | null = null
): ClassificationOutcome {
  const ownLower = seg.digitNormalizedSlice.toLowerCase();
  const withVerbLower = seg.inheritedVerbHint
    ? `${ownLower} ${seg.inheritedVerbHint.toLowerCase()}`
    : ownLower;
  const effectiveLower = seg.inheritedContextClause
    ? `${withVerbLower} ${seg.inheritedContextClause.toLowerCase()}`
    : withVerbLower;

  const fullSearchableText = `${seg.digitNormalizedSlice} ${seg.inheritedContextClause || ''}`;
  const personLastWord = person ? escapeRegex(person.split(/\s+/).pop()!) : null;
  const personFullEscaped = person ? escapeRegex(person) : null;
  const hasPersonPostposition = (postpositions: string) => {
    if (!personFullEscaped || !personLastWord) return false;
    return (
      new RegExp(`(?:${personFullEscaped}|${personLastWord})\\s+(?:${postpositions})(?=$|[\\s,.;:?!])`, 'i').test(
        fullSearchableText
      ) ||
      new RegExp(`(?:^|\\s)(?:${postpositions})\\s+(?:${personFullEscaped}|${personLastWord})(?=$|[\\s,.;:?!])`, 'i').test(
        fullSearchableText
      )
    );
  };

  const hasPriorBalanceRef = seg.allSpans.some((s) => s.role === 'PRIOR_BALANCE_REFERENCE');

  // Check for conflicting inflow + outflow verbs inside the SAME unsplit clause
  const hasExplicitInflowVerb = hasPhrase(ownLower, [
    'mile', 'mila', 'mili', 'मिले', 'मिला', 'received', 'got', 'earned'
  ]);
  const hasExplicitOutflowVerb = hasPhrase(ownLower, [
    'kharch', 'kharida', 'bharwaya', 'खर्च', 'खरीदा', 'भरवाया', 'spent', 'bought'
  ]);
  const hasConflictingVerbs = hasExplicitInflowVerb && hasExplicitOutflowVerb;

  // ---------------------------------------------------------------------------
  // 1. INTERNAL TRANSFERS (ATM withdrawal / Bank deposit / Self transfer)
  // ---------------------------------------------------------------------------
  if (
    (hasPhrase(effectiveLower, ['atm', 'एटीएम']) &&
      hasPhrase(effectiveLower, ['nikale', 'nikala', 'निकाले', 'निकाला', 'withdrew', 'withdraw', 'cash'])) ||
    hasPhrase(effectiveLower, ['withdrew from atm', 'withdrew from bank', 'bank se cash nikala', 'बैंक से कैश निकाला'])
  ) {
    return {
      type: 'TRANSFER',
      category: 'ATM Cash Withdrawal',
      hasStrongDirectionSignal: true,
      hasSpecificCategorySignal: true,
      isDirectionAmbiguous: false,
      hasConflictingVerbs
    };
  }

  if (
    (hasPhrase(effectiveLower, ['bank', 'बैंक', 'account', 'खाते']) &&
      hasPhrase(effectiveLower, ['jama kiye', 'jama kiya', 'jama karwaye', 'जमा किए', 'जमा किया', 'deposited', 'deposit']) &&
      !person) ||
    hasPhrase(effectiveLower, ['self transfer', 'apne account mein'])
  ) {
    const isSelf = hasPhrase(effectiveLower, ['self transfer']);
    return {
      type: 'TRANSFER',
      category: isSelf ? 'Self Account Transfer' : 'Cash Deposited to Bank',
      hasStrongDirectionSignal: true,
      hasSpecificCategorySignal: true,
      isDirectionAmbiguous: false,
      hasConflictingVerbs
    };
  }

  // ---------------------------------------------------------------------------
  // 2. REPAYMENT RECEIVED (REPAYMENT_IN) vs REPAYMENT MADE (REPAYMENT_OUT)
  // ---------------------------------------------------------------------------
  const hasRepaymentWords = hasPhrase(effectiveLower, [
    'wapas', 'waapas', 'vapas', 'वापस', 'वापिस',
    'lautaya', 'lauta diye', 'lauta diya', 'lautaye', 'लौटाया', 'लौटा दिए', 'लौटाए',
    'chukaya', 'chuka diya', 'chuka diye', 'chukaye', 'chukta', 'चुकाया', 'चुका दिया', 'चुका दिए', 'चुकता',
    'hisaab clear', 'hisab clear', 'हिसाब क्लियर',
    'paid back', 'repaid', 'returned', 'purana hisaab', 'पुराना हिसाब', 'बकाया'
  ]);

  const hasPronounInflow = hasPhrase(ownLower, [
    'usne', 'unhone', 'उसने', 'उन्होंने', 'mujhe wapas', 'मेरे पैसे वापस', 'returned to me', 'paid me back'
  ]);
  const hasPronounOutflow = hasPhrase(ownLower, [
    'maine', 'humne', 'मैंने', 'हमने', 'uska udhaar', 'उसका उधार', 'usko wapas', 'उसको वापस'
  ]);

  const partyGaveToUser =
    hasPronounInflow ||
    hasPhrase(ownLower, [
      'mile', 'mila', 'mili', 'mil gaye', 'mil gaya', 'mil gayi',
      'मिले', 'मिला', 'मिली', 'मिल गए', 'मिल गया', 'मिल गई',
      'aaye', 'aaya', 'aayi', 'आए', 'आया', 'received', 'got'
    ]) ||
    (hasPersonPostposition('se|ne|से|ने') &&
      !hasPhrase(ownLower, ['udhaar liya', 'udhaar liye', 'उधार लिया', 'उधार लिए', 'borrowed', 'udhaar rakha', 'बाकी रखा'])) ||
    /\b(?:returned\s+by|repaid\s+by)\b/i.test(ownLower) ||
    /\b(?:paid\s+me\s+back|gave\s+back\s+to\s+me|returned\s+my)\b/i.test(ownLower);

  const userGaveToParty =
    hasPronounOutflow ||
    hasPhrase(ownLower, ['chukaya', 'chuka diya', 'chuka diye', 'चुकाया', 'चुका दिया', 'चुका दिए']) ||
    (hasPersonPostposition('ko|ka|ke|को|का|के') &&
      hasPhrase(ownLower, ['wapas', 'वापस', 'lauta', 'लौटा', 'लौटाए', 'लौटा दिए', 'lauta diye', 'diye', 'दिए', 'chuka', 'चुका'])) ||
    /\b(?:paid\s+back|repaid|returned\s+.*\s+to)\b/i.test(ownLower) ||
    // Elliptical "returned ₹3,000" or "3000 wapas kiye" right after a DENA (Borrowing) clause
    (hasRepaymentWords &&
      !partyGaveToUser &&
      (priorNarrativeCreditType === 'DENA' ||
        hasPhrase(ownLower, ['returned', 'wapas kiye', 'wapas de diye', 'lauta diye', 'वापस किए', 'वापस दे दिए', 'लौटा दिए'])));

  if ((hasRepaymentWords || hasPriorBalanceRef) && partyGaveToUser && !hasPronounOutflow) {
    return {
      type: 'REPAYMENT_IN',
      category: 'Udhaar Wapas Mila (Recovery)',
      hasStrongDirectionSignal: true,
      hasSpecificCategorySignal: true,
      isDirectionAmbiguous: false,
      hasConflictingVerbs
    };
  }

  if ((hasRepaymentWords || hasPriorBalanceRef) && userGaveToParty) {
    return {
      type: 'REPAYMENT_OUT',
      category: 'Udhaar Chukaya (Debt Repaid)',
      hasStrongDirectionSignal: true,
      hasSpecificCategorySignal: true,
      isDirectionAmbiguous: false,
      hasConflictingVerbs
    };
  }

  // Sequential narrative repayment: "Pehle 2,000 liye the [DENA], ab 1,000 aur de diye"
  if (
    priorNarrativeCreditType === 'DENA' &&
    hasPhrase(ownLower, ['ab', 'abhi', 'aaj', 'अब', 'अभी', 'आज']) &&
    hasPhrase(ownLower, ['de diye', 'diya', 'diye', 'दे दिए', 'दिए']) &&
    !hasPhrase(ownLower, ['udhaar diye', 'उधार दिए'])
  ) {
    return {
      type: 'REPAYMENT_OUT',
      category: 'Udhaar Chukaya (Debt Repaid)',
      hasStrongDirectionSignal: true,
      hasSpecificCategorySignal: true,
      isDirectionAmbiguous: false,
      hasConflictingVerbs
    };
  }

  // Also check "<Person> se udhaar ke paise mile" (without explicit 'wapas')
  if (
    partyGaveToUser &&
    hasPhrase(effectiveLower, [
      'udhaar ke', 'udhar ke', 'उधार के', 'purane', 'पुराने', 'baaki ke', 'बाकी के', 'dues'
    ])
  ) {
    return {
      type: 'REPAYMENT_IN',
      category: 'Udhaar Wapas Mila (Recovery)',
      hasStrongDirectionSignal: true,
      hasSpecificCategorySignal: true,
      isDirectionAmbiguous: false,
      hasConflictingVerbs
    };
  }

  // ---------------------------------------------------------------------------
  // 3. MONEY BORROWED / PAYABLE (DENA HAI)
  // ---------------------------------------------------------------------------
  const isSupplierContext = hasPhrase(effectiveLower, [
    'maal', 'stock', 'samaan', 'माल', 'सामान', 'स्टॉक', 'traders', 'wholesale', 'supplier', 'ट्रेडर्स', 'होलसेल'
  ]);

  const hasSpecificGoodsNoun = hasPhrase(effectiveLower, [
    'maal', 'mall', 'stock', 'samaan', 'inventory', 'wholesale', 'petrol', 'diesel', 'cng',
    'chai', 'coffee', 'khana', 'food', 'lunch', 'dinner', 'nashta', 'samosa', 'sabzi', 'doodh',
    'ration', 'groceries', 'atta', 'aata', 'chini', 'kele', 'dawai', 'medicine',
    'माल', 'स्टॉक', 'सामान', 'पेट्रोल', 'डीजल', 'चाय', 'खाना', 'नाश्ता', 'सब्जी', 'दूध', 'राशन', 'आटा', 'चीनी', 'केले', 'दवाई'
  ]);

  if (
    hasPhrase(ownLower, [
      'dene hain', 'dena hai', 'dena baaki', 'dene baaki', 'baaki rakha', 'baaki rakhe', 'baaki hai',
      'udhaar rakha', 'udhar rakha', 'udhaar rakhe',
      'udhaar liya', 'udhar liya', 'udhaar liye', 'udhar liye', 'karz liya', 'loan liya',
      'borrowed', 'i owe', 'owe to', 'on credit from', 'credit par liya', 'udhaar kharida',
      'देने हैं', 'देना है', 'देना बाकी', 'बाकी रखा', 'उधार रखा', 'बाकी है', 'उधार लिया', 'उधार लिए', 'कर्ज लिया', 'उधार खरीदा'
    ]) ||
    (person !== null &&
      hasPersonPostposition('se|से|from') &&
      hasPhrase(ownLower, ['udhaar', 'udhar', 'उधार', 'credit', 'borrowed'])) ||
    // "I took ₹4,000 from Mantu" or "Mantu se 4,000 liye" or "Pehle 2,000 liye the" (without buying goods)
    (!hasSpecificGoodsNoun &&
      ((person !== null &&
        hasPersonPostposition('se|से|from') &&
        hasPhrase(ownLower, ['took', 'liya', 'liye', 'लिया', 'लिए'])) ||
        (hasPhrase(ownLower, ['pehle', 'पहले']) &&
          hasPhrase(ownLower, ['liye the', 'liya tha', 'लिए थे', 'लिया था']))))
  ) {
    const isBillPayable = hasPhrase(effectiveLower, ['bill', 'बिल', 'rent', 'kiraya', 'किराया']);
    return {
      type: 'DENA',
      category: isSupplierContext
        ? 'Supplier Due (Maal Credit)'
        : isBillPayable
        ? 'Pending Bill / Payable'
        : 'Udhaar Liya (Borrowed)',
      hasStrongDirectionSignal: true,
      hasSpecificCategorySignal: true,
      isDirectionAmbiguous: false,
      hasConflictingVerbs
    };
  }

  // ---------------------------------------------------------------------------
  // 4. MONEY LENT / RECEIVABLE (LENA HAI)
  // ---------------------------------------------------------------------------
  if (
    hasPhrase(effectiveLower, [
      'udhaar diye', 'udhar diye', 'udhaar diya', 'udhar diya', 'udhaar de diye',
      'lene hain', 'lena hai', 'lena baaki', 'lene baaki',
      'credit diya', 'udhaar becha', 'sold on credit', 'lent', 'owes me', 'owed to me',
      'उधार दिए', 'उधार दिया', 'लेने हैं', 'लेना है', 'लेना बाकी', 'उधार बेचा'
    ])
  ) {
    const isCreditSale = hasPhrase(effectiveLower, [
      'maal', 'samaan', 'stock', 'becha', 'sold', 'माल', 'सामान', 'बेचा'
    ]);
    return {
      type: 'LENA',
      category: isCreditSale ? 'Credit Sale (Maal Udhaar)' : 'Udhaar Diya (Lent)',
      hasStrongDirectionSignal: true,
      hasSpecificCategorySignal: true,
      isDirectionAmbiguous: false,
      hasConflictingVerbs
    };
  }

  // ---------------------------------------------------------------------------
  // 5. ORDINARY INCOME (PAISA AAYA)
  // ---------------------------------------------------------------------------
  const isFalseInflowPhrase = hasPhrase(effectiveLower, [
    'kharch aaya', 'kharcha aaya', 'खर्च आया', 'खर्चा आया',
    'bill aaya', 'बिल आया'
  ]);

  const hasIncomeSignal =
    !isFalseInflowPhrase &&
    !seg.inheritedContextClause &&
    (hasPhrase(withVerbLower, [
      'mile', 'mila', 'mili', 'mil gaye', 'mil gaya', 'mil gayi',
      'मिले', 'मिला', 'मिली', 'मिल गए', 'मिल गया', 'मिल गई',
      'aaye', 'aaya', 'aayi', 'आए', 'आया', 'आयी',
      'sales', 'sale', 'bikri', 'बिक्री', 'सेल्स', 'galla', 'गल्ला',
      'kamai', 'कमाई', 'income', 'earned', 'received', 'got paid',
      'maal becha', 'samaan becha', 'माल बेचा', 'सामान बेचा', 'sold goods', 'sold items',
      'salary mili', 'salary aayi', 'तनख्वाह मिली', 'सैलरी मिली', 'सैलरी आई'
    ]) ||
      (hasPersonPostposition('se|ne|से|ने') &&
        hasPhrase(withVerbLower, ['diye', 'diya', 'bheje', 'bheja', 'दिए', 'दिया', 'भेजे', 'भेजा', 'paid', 'sent', 'transferred'])) ||
      (person !== null &&
        /\b(?:received\s+.*\s+from|got\s+.*\s+from|paid\s+me|sent\s+me)\b/i.test(withVerbLower)) ||
      (hasPhrase(withVerbLower, ['payment', 'पेमेंट']) &&
        hasPhrase(withVerbLower, ['mila', 'mili', 'aaya', 'received', 'मिला', 'आया', 'add kar', 'जोड़ दो'])));

  if (hasIncomeSignal) {
    let category = 'Payment Received';
    if (hasPhrase(effectiveLower, ['sales', 'sale', 'bikri', 'dhandha', 'galla', 'becha', 'sold', 'बिक्री', 'सेल्स', 'गल्ला', 'बेचा'])) {
      category = 'Sales / Counter Sale';
    } else if (hasPhrase(effectiveLower, ['salary', 'tankhwah', 'pagar', 'सैलरी', 'तनख्वाह', 'पगार'])) {
      category = 'Salary Received';
    } else if (hasPhrase(effectiveLower, ['freelance', 'project', 'consulting', 'design', 'service fee', 'client'])) {
      category = 'Freelance / Service';
    } else if (hasPhrase(effectiveLower, ['commission', 'bonus', 'incentive', 'कमीशन', 'बोनस'])) {
      category = 'Commission / Bonus';
    }

    const isSlightlyAmbiguousAdd =
      hasPhrase(effectiveLower, ['payment add kar']) &&
      !hasPhrase(effectiveLower, ['mila', 'aaya', 'se']);

    return {
      type: 'INCOME',
      category,
      hasStrongDirectionSignal: !isSlightlyAmbiguousAdd,
      hasSpecificCategorySignal: true,
      isDirectionAmbiguous: isSlightlyAmbiguousAdd,
      hasConflictingVerbs,
      ambiguityMessage: isSlightlyAmbiguousAdd
        ? '"Payment add kar" could be payment received or made — defaulted to Income; confirm direction.'
        : undefined
    };
  }

  // ---------------------------------------------------------------------------
  // 6. SPECIFIC EXPENSE CATEGORIES & VENDOR ROLES (PAISA GAYA)
  // ---------------------------------------------------------------------------
  let matchedExpenseCategory: string | null = null;

  if (
    hasPhrase(effectiveLower, [
      'petrol', 'diesel', 'fuel', 'cng', 'bharwaya', 'पेट्रोल', 'डीजल', 'सीएनजी'
    ])
  ) {
    matchedExpenseCategory = 'Fuel / Petrol';
  } else if (
    hasPhrase(effectiveLower, [
      'chai', 'coffee', 'khana', 'food', 'lunch', 'dinner', 'breakfast', 'nashta',
      'samosa', 'samose', 'kachori', 'snacks', 'swiggy', 'zomato', 'hotel', 'dhaba', 'tea',
      'चाय', 'कॉफी', 'खाना', 'नाश्ता', 'समोसा', 'समोसे', 'लंच', 'डिनर'
    ])
  ) {
    matchedExpenseCategory = 'Food & Chai';
  } else if (
    hasPhrase(effectiveLower, [
      'sabzi', 'doodh', 'ration', 'groceries', 'grocery', 'atta', 'aata', 'chini', 'dal', 'chawal', 'tel', 'phal', 'fruits', 'kele',
      'सब्जी', 'दूध', 'राशन', 'आटा', 'चीनी', 'दाल', 'चावल', 'फल', 'केले'
    ]) ||
    (vendorRoleDetected && ['doodhwala', 'doodhwale', 'दूधवाला', 'दूधवाले', 'sabziwala', 'sabziwale', 'सब्जीवाला', 'सब्जीवाले', 'milkman'].includes(vendorRoleDetected))
  ) {
    matchedExpenseCategory = 'Groceries & Household';
  } else if (
    (hasPhrase(effectiveLower, [
      'auto', 'cab', 'ola', 'uber', 'rapido', 'taxi', 'bus', 'train', 'metro', 'rickshaw',
      'ticket', 'bhada', 'fare', 'toll', 'parking', 'travel',
      'ऑटो', 'कैब', 'टैक्सी', 'बस', 'ट्रेन', 'मेट्रो', 'रिक्शा', 'भाड़ा', 'टिकट', 'पार्किंग'
    ]) &&
      !hasPhrase(effectiveLower, ['dukaan', 'ghar', 'room', 'shop', 'दुकान', 'घर', 'कमरा'])) ||
    (vendorRoleDetected && ['autowala', 'autowale', 'ऑटोवाला', 'ऑटोवाले', 'cabwala', 'rickshawala'].includes(vendorRoleDetected))
  ) {
    matchedExpenseCategory = 'Transport / Travel';
  } else if (
    hasPhrase(effectiveLower, [
      'rent', 'kiraya', 'dukaan ka kiraya', 'ghar ka kiraya', 'room rent', 'shop rent',
      'किराया', 'दुकान का किराया', 'घर का किराया'
    ]) ||
    (vendorRoleDetected && ['makan malik', 'मकान मालिक', 'landlord', 'owner'].includes(vendorRoleDetected))
  ) {
    matchedExpenseCategory = 'Shop / Home Rent';
  } else if (
    hasPhrase(effectiveLower, [
      'bill', 'bijli', 'electricity', 'water bill', 'pani ka bill', 'recharge', 'wifi',
      'internet', 'broadband', 'cylinder', 'gas', 'repair', 'maintenance',
      'बिल', 'बिजली', 'पानी का बिल', 'रिचार्ज', 'वाईफाई', 'इंटरनेट', 'सिलेंडर', 'रिपेयर'
    ]) ||
    (vendorRoleDetected && ['plumber', 'प्लंबर', 'electrician', 'इलेक्ट्रीशियन', 'mistri', 'मिस्त्री', 'mechanic'].includes(vendorRoleDetected))
  ) {
    matchedExpenseCategory = 'Bills & Electricity';
  } else if (
    hasPhrase(effectiveLower, [
      'majdoori', 'labour', 'wages', 'salary di', 'salary diya', 'pagar di', 'staff',
      'मजदूरी', 'लेबर', 'सैलरी दी', 'पगार दी'
    ]) ||
    (vendorRoleDetected && ['driver', 'ड्राइवर', 'maid', 'bai', 'बाई', 'कामवाली', 'helper', 'हेल्पर', 'labour', 'majdoor', 'मजदूर', 'watchman', 'guard', 'गार्ड'].includes(vendorRoleDetected))
  ) {
    matchedExpenseCategory = 'Wages / Salary Paid';
  } else if (
    hasPhrase(effectiveLower, [
      'dawai', 'medicine', 'medicines', 'doctor', 'hospital', 'clinic', 'checkup', 'medical',
      'दवाई', 'दवा', 'डॉक्टर', 'अस्पताल', 'मेडिकल'
    ])
  ) {
    matchedExpenseCategory = 'Medical / Health';
  } else if (
    hasPhrase(effectiveLower, [
      'maal', 'stock', 'samaan', 'inventory', 'wholesale',
      'माल', 'स्टॉक', 'सामान', 'होलसेल'
    ]) ||
    (hasPhrase(effectiveLower, ['mall']) && hasPhrase(effectiveLower, ['kharida', 'liya', 'stock']))
  ) {
    matchedExpenseCategory = 'Purchase / Stock (Maal)';
  }

  if (matchedExpenseCategory) {
    return {
      type: 'EXPENSE',
      category: matchedExpenseCategory,
      hasStrongDirectionSignal: true,
      hasSpecificCategorySignal: true,
      isDirectionAmbiguous: false,
      hasConflictingVerbs
    };
  }

  // ---------------------------------------------------------------------------
  // 7. "<NamedPerson> ko <Amount> diye" WITHOUT Udhaar or Expense Item -> Ambiguous Lending vs Payment
  // ---------------------------------------------------------------------------
  if (
    person !== null &&
    !vendorRoleDetected &&
    (hasPersonPostposition('ko|को') ||
      /\b(?:gave|paid|sent)\s+.*\bto\b/i.test(withVerbLower) ||
      /\b(?:paid|gave)\s+[A-Z]/i.test(seg.digitNormalizedSlice)) &&
    hasPhrase(withVerbLower, ['diye', 'diya', 'bheje', 'bheja', 'दिए', 'दिया', 'भेजे', 'भेजा', 'gave', 'paid', 'sent']) &&
    !hasPhrase(effectiveLower, ['kharch', 'kharida', 'खर्च', 'खरीदा', 'spent', 'bought'])
  ) {
    return {
      type: 'LENA',
      category: 'Udhaar Diya (Lent)',
      hasStrongDirectionSignal: false,
      hasSpecificCategorySignal: false,
      isDirectionAmbiguous: true,
      hasConflictingVerbs,
      ambiguityMessage: `You gave money to ${person} without specifying "udhaar" or an expense item — confirm if this is Udhaar (Lent), Expense, or Debt Repayment.`
    };
  }

  // ---------------------------------------------------------------------------
  // 8. Generic Expense Verbs ("500 kharch hue", "spent 500", "200 lage")
  // ---------------------------------------------------------------------------
  if (
    hasPhrase(effectiveLower, [
      'kharch', 'kharcha', 'kharche', 'kharida', 'kharide', 'liya', 'liye', 'laga', 'lage', 'spent', 'paid', 'bought',
      'खर्च', 'खर्चा', 'खरीदा', 'लिया', 'लगा', 'लगे'
    ])
  ) {
    return {
      type: 'EXPENSE',
      category: 'General Expense',
      hasStrongDirectionSignal: true,
      hasSpecificCategorySignal: false,
      isDirectionAmbiguous: false,
      hasConflictingVerbs
    };
  }

  // ---------------------------------------------------------------------------
  // 9. Completely Bare / Underspecified Utterance (e.g. "Ramesh 500" or "500 rupaye")
  // ---------------------------------------------------------------------------
  return {
    type: 'EXPENSE',
    category: 'General Expense',
    hasStrongDirectionSignal: false,
    hasSpecificCategorySignal: false,
    isDirectionAmbiguous: true,
    hasConflictingVerbs,
    ambiguityMessage:
      'Direction and category are unclear from the phrase — please confirm whether money was spent, received, or lent.'
  };
}

/**
 * STAGE D: Structured Transaction Extraction
 * Extracts each TransactionSegment independently into a structured ParsedTransactionDraft,
 * resolving narrative coreferences (pronouns / omitted subjects across clauses) and
 * reconciling full settlements or standalone balance assertions against existingTransactions.
 */
export function extractTransactionsFromSegments(
  segments: TransactionSegment[],
  now = new Date(),
  existingTransactions: SavedTransaction[] = []
): ParsedTransactionDraft[] {
  const drafts: ParsedTransactionDraft[] = [];
  const allRelationships = calculatePersonRelationships(existingTransactions);

  let activeNarrativePerson: string | null = null;
  let activeNarrativeCreditType: 'LENA' | 'DENA' | null = null;

  segments.forEach((seg, idx) => {
    const primarySpan = seg.monetarySpans[0] || null;
    let rawAmount = primarySpan ? primarySpan.value : null;

    let { person, vendorRoleDetected } = extractPartyFromSegment(seg);
    const segLower = seg.digitNormalizedSlice.toLowerCase();

    // Narrative Coreference Resolution: inherit person from previous clause if pronoun or elliptical repayment/credit
    const hasCorefPronoun = hasPhrase(segLower, [
      'usne', 'usko', 'use', 'uska', 'uske', 'usse', 'unko', 'unse', 'unhone',
      'उसने', 'उसको', 'उसे', 'उसका', 'उनको', 'उनसे',
      'he', 'she', 'him', 'her', 'his', 'they', 'them'
    ]);
    const isEllipticalFollowUp =
      idx > 0 &&
      !person &&
      !vendorRoleDetected &&
      hasPhrase(segLower, [
        'returned', 'repaid', 'paid back', 'wapas', 'वापस', 'lauta', 'लौटा', 'chuka', 'चुका',
        'mil gaye', 'मिल गए', 'de diye', 'दे दिए', 'baaki', 'बाकी', 'remains'
      ]);

    if (!person && activeNarrativePerson && (hasCorefPronoun || isEllipticalFollowUp)) {
      person = activeNarrativePerson;
    }

    if (person) {
      activeNarrativePerson = person;
    }

    const classification = classifySegmentDirectionAndCategory(
      seg,
      person,
      vendorRoleDetected,
      activeNarrativeCreditType
    );

    if (classification.type === 'LENA' || classification.type === 'DENA') {
      activeNarrativeCreditType = classification.type;
    }

    let finalType = classification.type;
    let finalCategory = classification.category;
    const fieldsRequiringConfirmation: ConfirmableField[] = [];
    const validationWarnings: string[] = [];
    const confidenceReasons: string[] = [];

    // -------------------------------------------------------------------------
    // Historical Context Resolution 1: Full Settlement without an explicit number
    // e.g. "Hisab clear kar diya", "Usne mujhe paise wapas kar diye", "Maine uska udhaar chuka diya"
    // -------------------------------------------------------------------------
    const isFullSettlementStatement =
      rawAmount === null &&
      hasPhrase(segLower, [
        'hisaab clear', 'hisab clear', 'hisaab chukta', 'hisab chukta', 'हिसाब क्लियर', 'हिसाब चुकता',
        'paise wapas kar diye', 'पैसे वापस कर दिए', 'udhaar chuka diya', 'उधार चुका दिया',
        'settled', 'cleared dues', 'wapas kar diye', 'chuka diya'
      ]);

    if (isFullSettlementStatement) {
      let matchedRel = findPersonRelationship(existingTransactions, person);

      // If no person was named (e.g. "Usne mujhe paise wapas kar diye"), check if a single active credit person matches
      if (!matchedRel && !person) {
        const wantsInflow =
          classification.type === 'REPAYMENT_IN' ||
          hasPhrase(segLower, ['usne', 'mujhe', 'उसने', 'मुझे']);
        const wantsOutflow =
          classification.type === 'REPAYMENT_OUT' ||
          hasPhrase(segLower, ['maine', 'uska', 'मैंने', 'उसका']);

        const activeCredits = allRelationships.filter((r) => {
          if (wantsInflow) return r.netBalance > 0;
          if (wantsOutflow) return r.netBalance < 0;
          return r.netBalance !== 0;
        });

        if (activeCredits.length === 1) {
          matchedRel = activeCredits[0];
          person = matchedRel.displayName;
          fieldsRequiringConfirmation.push('person');
        }
      }

      if (matchedRel && matchedRel.netBalance !== 0) {
        if (matchedRel.netBalance > 0) {
          finalType = 'REPAYMENT_IN';
          finalCategory = 'Customer Dues Settled';
          rawAmount = matchedRel.outstandingReceivable;
        } else {
          finalType = 'REPAYMENT_OUT';
          finalCategory = 'Supplier Dues Settled';
          rawAmount = matchedRel.outstandingPayable;
        }
        person = matchedRel.displayName;
        fieldsRequiringConfirmation.push('amount');
        validationWarnings.push(
          `Reconciled with Khata: Filled ₹${rawAmount.toLocaleString('en-IN')} from ${
            matchedRel.displayName
          }'s outstanding ledger balance to settle hisaab. Please confirm.`
        );
        confidenceReasons.push('Amount inferred from existing outstanding balance in Khata.');
      } else {
        // Cannot reconcile settlement with ledger — flag discrepancy!
        if (
          finalType !== 'REPAYMENT_IN' &&
          finalType !== 'REPAYMENT_OUT'
        ) {
          finalType = hasPhrase(segLower, ['maine', 'uska', 'मैंने', 'उसका'])
            ? 'REPAYMENT_OUT'
            : 'REPAYMENT_IN';
          finalCategory = CATEGORIES_BY_TYPE[finalType][0];
        }
        fieldsRequiringConfirmation.push('amount', 'person');
        validationWarnings.push(
          `Reconciliation discrepancy: "${seg.rawSlice.trim()}" states a settlement, but no matching outstanding balance was found in your ledger. Please enter the person and ₹ amount.`
        );
      }
    }

    // -------------------------------------------------------------------------
    // Historical Context Resolution 2: Standalone Balance Assertion ("Ab sirf 500 baaki hai")
    // -------------------------------------------------------------------------
    const isStandaloneBalanceAssertion =
      segments.length === 1 &&
      rawAmount !== null &&
      /(?:^|\s)(?:ab|now|abhi|अब|अभी)?\s*(?:sirf|bas|keval|only|सिर्फ|बस|केवल)\s+.*(?:baaki|baki|bacha|bache|remains?|left|बाकी|बचा|बचे)/i.test(
        segLower
      );

    if (isStandaloneBalanceAssertion && rawAmount !== null) {
      let matchedRel = findPersonRelationship(existingTransactions, person);
      if (!matchedRel && !person) {
        const activeCredits = allRelationships.filter((r) => r.netBalance !== 0);
        if (activeCredits.length === 1) {
          matchedRel = activeCredits[0];
          person = matchedRel.displayName;
        }
      }

      if (matchedRel && Math.abs(matchedRel.netBalance) > rawAmount) {
        const priorBal = Math.abs(matchedRel.netBalance);
        const impliedRepayment = Math.round((priorBal - rawAmount) * 100) / 100;
        finalType = matchedRel.netBalance > 0 ? 'REPAYMENT_IN' : 'REPAYMENT_OUT';
        finalCategory =
          finalType === 'REPAYMENT_IN'
            ? 'Udhaar Wapas Mila (Recovery)'
            : 'Udhaar Chukaya (Debt Repaid)';
        person = matchedRel.displayName;
        validationWarnings.push(
          `Reconciled with Khata: ${matchedRel.displayName}'s prior balance was ₹${priorBal.toLocaleString(
            'en-IN'
          )}; "ab sirf ₹${rawAmount.toLocaleString('en-IN')} baaki" implies a ₹${impliedRepayment.toLocaleString(
            'en-IN'
          )} repayment.`
        );
        rawAmount = impliedRepayment;
        fieldsRequiringConfirmation.push('amount', 'type');
      } else {
        fieldsRequiringConfirmation.push('amount', 'type', 'person');
        validationWarnings.push(
          `Reconciliation discrepancy: "${seg.rawSlice.trim()}" asserts ₹${rawAmount.toLocaleString(
            'en-IN'
          )} remains, but no larger prior balance was found in your ledger. Confirm party and direction.`
        );
      }
    }

    const hasValidAmount = rawAmount !== null && rawAmount > 0;
    const { dateISO, isDateUncertain, dateWarning } = extractDateFromSegment(seg, now);
    const paymentMethod = extractPaymentMethodFromSegment(seg, finalType);

    if (!hasValidAmount) {
      if (!fieldsRequiringConfirmation.includes('amount')) {
        fieldsRequiringConfirmation.push('amount');
      }
      confidenceReasons.push('No valid monetary amount heard in this segment.');
    } else if (primarySpan?.role === 'AMBIGUOUS_RATE' && primarySpan.rateCalculation) {
      if (!fieldsRequiringConfirmation.includes('amount')) {
        fieldsRequiringConfirmation.push('amount');
      }
      const rc = primarySpan.rateCalculation;
      validationWarnings.push(
        `Unit rate detected (${rc.quantity} × ₹${rc.unitRate}) — confirm if total should be ₹${rc.impliedTotal} instead of ₹${rc.unitRate}.`
      );
      confidenceReasons.push('Unit rate vs total amount requires confirmation.');
    }

    if (classification.isDirectionAmbiguous && !isFullSettlementStatement) {
      if (!fieldsRequiringConfirmation.includes('type')) {
        fieldsRequiringConfirmation.push('type');
      }
      if (!classification.hasSpecificCategorySignal && !fieldsRequiringConfirmation.includes('category')) {
        fieldsRequiringConfirmation.push('category');
      }
      if (classification.ambiguityMessage) {
        validationWarnings.push(classification.ambiguityMessage);
      }
      confidenceReasons.push('Transaction direction inferred from ambiguous phrasing.');
    } else if (!classification.hasSpecificCategorySignal && finalType === 'EXPENSE') {
      if (!fieldsRequiringConfirmation.includes('category')) {
        fieldsRequiringConfirmation.push('category');
      }
      confidenceReasons.push('Generic expense verb without a specific category noun.');
    }

    if (classification.hasConflictingVerbs) {
      if (!fieldsRequiringConfirmation.includes('type')) {
        fieldsRequiringConfirmation.push('type');
      }
      validationWarnings.push(
        'Both inflow and outflow words appeared in this clause — please verify transaction type.'
      );
      confidenceReasons.push('Conflicting inflow/outflow verbs in clause.');
    }

    // Credit / Repayment entries without a named party
    if (
      ['LENA', 'DENA', 'REPAYMENT_IN', 'REPAYMENT_OUT'].includes(finalType) &&
      !person
    ) {
      if (!fieldsRequiringConfirmation.includes('person')) {
        fieldsRequiringConfirmation.push('person');
      }
      if (validationWarnings.length === 0) {
        validationWarnings.push(
          'Credit / Udhaar or Repayment recorded without a person/party name — please enter who this is with.'
        );
      }
      confidenceReasons.push('Missing party name for credit/settlement entry.');
    }

    if (isDateUncertain) {
      if (!fieldsRequiringConfirmation.includes('dateISO')) {
        fieldsRequiringConfirmation.push('dateISO');
      }
      if (dateWarning) validationWarnings.push(dateWarning);
      confidenceReasons.push('Relative date requires verification.');
    }

    let confidence: ExtractionConfidence = 'HIGH';
    if (
      !hasValidAmount ||
      classification.hasConflictingVerbs ||
      primarySpan?.role === 'AMBIGUOUS_RATE' ||
      isStandaloneBalanceAssertion ||
      (classification.isDirectionAmbiguous && !classification.hasStrongDirectionSignal && !person)
    ) {
      confidence = 'LOW';
    } else if (fieldsRequiringConfirmation.length > 0 || validationWarnings.length > 0) {
      confidence = 'MEDIUM';
    } else {
      confidenceReasons.push('Explicit amount, clear direction, and unambiguous category.');
    }

    const allowedCategories = CATEGORIES_BY_TYPE[finalType];
    const safeCategory = allowedCategories.includes(finalCategory)
      ? finalCategory
      : allowedCategories[0];

    const cleanSlice = seg.rawSlice.trim();

    drafts.push({
      id: `draft-${Date.now()}-${idx}`,
      amount: hasValidAmount ? rawAmount : null,
      currency: 'INR',
      type: finalType,
      category: safeCategory,
      person,
      dateISO,
      paymentMethod,
      note: cleanSlice,
      sourceClause: cleanSlice,
      confidence,
      confidenceReasons,
      fieldsRequiringConfirmation,
      validationWarnings,
      validationError: hasValidAmount
        ? null
        : 'Amount could not be determined automatically. Please enter the ₹ amount before confirming.'
    });
  });

  return drafts;
}
