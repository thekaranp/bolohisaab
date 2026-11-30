import { DetectedNumberSpan, NormalizedUtterance } from './normalizer';

export interface TransactionSegment {
  index: number;
  start: number;
  end: number;
  rawSlice: string;
  digitNormalizedSlice: string;
  monetarySpans: DetectedNumberSpan[];
  allSpans: DetectedNumberSpan[];
  inheritedDateClause?: string;
  inheritedVerbHint?: string;
  inheritedContextClause?: string;
  distributivePartyOverride?: string;
}

const CLAUSE_FINITE_VERBS_REGEX =
  /(?:^|\s)(?:liya|liye|ली|लिया|लिए|diya|diye|दी|दिया|दिए|kharida|kharide|kharidi|खरीदा|खरीदे|खरीदी|bharwaya|bharaya|dalwaya|भरवाया|डलवाया|mila|mile|mili|mil\s+gaye|mil\s+gaya|मिला|मिले|मिली|मिल\s+गए|मिल\s+गया|aaya|aaye|aayi|आया|आए|आयी|hua|hue|hui|हुआ|हुए|हुई|kiya|kiye|किया|किए|pi|piya|पी|पिया|khaya|khaye|खाया|खाए|laga|lage|लगा|लगे|chukaya|chuka diya|chukaye|चुकाया|चुका दिया|चुकाए|lautaya|lauta diye|लौटाया|लौटा दिए|nikale|nikala|निकाले|निकाला|jama kiye|jama kiya|जमा किए|जमा किया|spent|paid|received|got|took|lent|borrowed|gave|bought|earned|repaid|returned|withdrew|deposited|transferred|clear\s+kar\s+diya|chukta\s+kar\s+diya)(?=$|[\s,.;:?!।])/i;

const SOV_CLOSING_VERB_GLOBAL =
  /(?:chuka\s+diya|chuka\s+diye|lauta\s+diya|lauta\s+diye|wapas\s+diye|wapas\s+kiya|wapas\s+kiye|wapas\s+mile|wapas\s+mila|jama\s+kiye|jama\s+kiya|kharch\s+hue|kharch\s+hua|खर्च\s+हुए|खर्च\s+हुआ|चुका\s+दिया|चुका\s+दिए|वापस\s+दिए|वापस\s+किए|वापस\s+मिले|जमा\s+किए|liya|liye|लिया|लिए|diya|diye|दिया|दिए|kharida|kharide|kharidi|खरीदा|खरीदे|खरीदी|bharwaya|bharaya|dalwaya|भरवाया|डलवाया|mila|mile|mili|मिला|मिले|मिली|aaya|aaye|आया|आए|hua|hue|हुआ|हुए|kiya|kiye|किया|किए|piya|pi|पी|पिया|khaya|खाया|lage|laga|लगे|लगा|nikale|nikala|निकाले|निकाला)(?:\s+(?:tha|thi|the|hai|hain|था|थी|थे|है|हैं|गया|गए))?(?=\s|$)/gi;

const SVO_STARTER_VERB_REGEX =
  /(?:^|\s)(spent|paid\s+back|paid|received|got|took|lent|borrowed|gave|bought|earned|repaid|returned|withdrew|deposited|transferred)(?=\s|$)/i;

const EXPLICIT_DATE_WORDS_REGEX =
  /(?:^|\s)(?:aaj|आज|today|kal|कल|yesterday|parso|parson|परसों|\d{1,2}\s*(?:tarikh|tareekh|तारीख|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec|जनवरी|फरवरी|मार्च|अप्रैल|मई|जून|जुलाई|अगस्त|सितंबर|अक्टूबर|नवंबर|दिसंबर))(?=$|[\s,.;:?!।])/i;

const STANDALONE_INCOMPLETE_EVENT_REGEX =
  /(?:^|\s)(?:udhaar|udhar|उधार|payment|पेमेंट|salary|सैलरी|kiraya|किराया|rent|bill|बिल|petrol|पेट्रोल|maal|माल)(?=$|\s)/i;

function isOffsetInsideProtectedRegion(
  offset: number,
  protectedRanges: Array<{ start: number; end: number }>
): boolean {
  for (const r of protectedRanges) {
    if (offset >= r.start && offset < r.end) return true;
  }
  return false;
}

/**
 * Splits a single multi-monetary run-on chunk (where ASR omitted commas/conjunctions)
 * into individual financial event slices.
 */
function splitRunOnMultiMonetarySlice(
  baseStart: number,
  baseEnd: number,
  fullOrig: string,
  fullDigitNorm: string,
  allSpans: DetectedNumberSpan[]
): Array<{ start: number; end: number; distributiveParty?: string }> {
  const sliceSpans = allSpans.filter((s) => s.start >= baseStart && s.end <= baseEnd);
  const monSpans = sliceSpans.filter(
    (s) => s.role === 'MONETARY' || s.role === 'AMBIGUOUS_RATE'
  );

  if (monSpans.length <= 1) {
    return [{ start: baseStart, end: baseEnd }];
  }

  // Special Case: Distributive "Ramesh aur Suresh ko 500-500 diye" / "Ramesh aur Suresh ko 500 500 udhaar diye"
  const sliceText = fullDigitNorm.slice(baseStart, baseEnd);
  if (monSpans.length === 2 && monSpans[0].value === monSpans[1].value) {
    const betweenAmounts = fullDigitNorm.slice(monSpans[0].end, monSpans[1].start).trim();
    if (betweenAmounts === '-' || betweenAmounts === '') {
      const partyPairMatch = sliceText.match(
        /(?:^|\s)([A-Za-z\u0900-\u097F]+)\s+(?:aur|and|और)\s+([A-Za-z\u0900-\u097F]+)\s+(?:dono\s+|दोनों\s+)?(?:ko|se|ne|को|से|ने)\b/i
      );
      if (partyPairMatch) {
        return [
          { start: baseStart, end: baseEnd, distributiveParty: partyPairMatch[1] },
          { start: baseStart, end: baseEnd, distributiveParty: partyPairMatch[2] }
        ];
      }
    }
  }

  const results: Array<{ start: number; end: number }> = [];
  let currentSegStart = baseStart;

  for (let k = 0; k < monSpans.length - 1; k++) {
    const curSpan = monSpans[k];
    const nextSpan = monSpans[k + 1];
    const between = fullDigitNorm.slice(curSpan.end, nextSpan.start);

    let splitAt: number | null = null;

    // 1. Check for English SVO starter verb in `between` ("spent 200 on auto paid 500 for petrol")
    const svoMatch = SVO_STARTER_VERB_REGEX.exec(between);
    if (svoMatch && svoMatch.index !== undefined) {
      const verbOffsetInBetween =
        svoMatch.index + (svoMatch[0].startsWith(' ') ? 1 : 0);
      if (verbOffsetInBetween > 0) {
        splitAt = curSpan.end + verbOffsetInBetween;
      }
    }

    // 2. Check for Hindi/Hinglish SOV closing verb in `between` ("240 ka samaan liya 500 ka petrol bharwaya")
    if (splitAt === null) {
      SOV_CLOSING_VERB_GLOBAL.lastIndex = 0;
      let vMatch: RegExpExecArray | null;
      let firstVerbEnd: number | null = null;
      while ((vMatch = SOV_CLOSING_VERB_GLOBAL.exec(between)) !== null) {
        firstVerbEnd = vMatch.index + vMatch[0].length;
        break;
      }
      if (firstVerbEnd !== null) {
        splitAt = curSpan.end + firstVerbEnd;
      }
    }

    // 3. Check for new "<Party> ko/se/ne" starting before `nextSpan` ("Ramesh ko 500 Suresh ko 700 diye")
    if (splitAt === null) {
      const partyStarterMatch = between.match(
        /\s+([A-Za-z\u0900-\u097F]{2,20})\s+(?:ko|se|ne|को|से|ने)\s*$/i
      );
      if (partyStarterMatch && partyStarterMatch.index !== undefined) {
        splitAt = curSpan.end + partyStarterMatch.index + 1;
      }
    }

    // 4. Fallback: Split right after trailing currency/postposition attached to `curSpan` ("chai 60 rupaye auto 120 rupaye")
    if (splitAt === null) {
      const trailingUnitMatch = between.match(
        /^(?:\s*(?:rupaye|rupya|rupees|rupee|rs\.?|inr|रुपये|रुपया|रुपए|का|के|की|में|ka|ke|ki|mein|on\s+\w+|for\s+\w+))?/i
      );
      const advance = trailingUnitMatch ? trailingUnitMatch[0].length : 0;
      splitAt = Math.min(nextSpan.start, curSpan.end + advance);
    }

    if (splitAt > currentSegStart && splitAt <= nextSpan.start) {
      results.push({ start: currentSegStart, end: splitAt });
      currentSegStart = splitAt;
    }
  }

  results.push({ start: currentSegStart, end: baseEnd });
  return results;
}

/**
 * STAGE C: Transaction Segmentation
 * Identifies distinct financial event candidates BEFORE classification.
 */
export function segmentUtterance(normalized: NormalizedUtterance): TransactionSegment[] {
  const orig = normalized.originalWorkingText;
  const digitText = normalized.digitNormalizedText;
  if (!digitText) return [];

  // Build protected ranges where delimiters must NEVER split:
  // 1. Inside any detected number span (e.g. "2,000", "2.5k")
  // 2. Across conversational self-repairs (e.g. "500 nahi, 700")
  // 3. Inside distributive party pairs ("Ramesh aur Suresh ko 500-500")
  const protectedRanges: Array<{ start: number; end: number }> = normalized.numberSpans.map(
    (s) => ({ start: s.start, end: s.end })
  );

  for (let i = 0; i < normalized.numberSpans.length - 1; i++) {
    const a = normalized.numberSpans[i];
    const b = normalized.numberSpans[i + 1];
    if (a.role === 'REJECTED_CORRECTION' || b.role === 'REJECTED_CORRECTION') {
      protectedRanges.push({ start: a.start, end: b.end });
    }
    // Protect hyphenated distributive "500-500"
    if (a.value === b.value && digitText.slice(a.end, b.start).trim() === '-') {
      protectedRanges.push({ start: a.start, end: b.end });
    }
  }

  // Protect "X aur Y ko 500-500"
  const distPairRegex =
    /([A-Za-z\u0900-\u097F]+)\s+(?:aur|and|और)\s+([A-Za-z\u0900-\u097F]+)\s+(?:dono\s+|दोनों\s+)?(?:ko|se|ne|को|से|ने)/gi;
  let dpMatch: RegExpExecArray | null;
  while ((dpMatch = distPairRegex.exec(digitText)) !== null) {
    protectedRanges.push({
      start: dpMatch.index,
      end: dpMatch.index + dpMatch[0].length
    });
  }

  // Find explicit delimiter boundaries: commas, semicolons, dandas, periods, newlines, and conjunctions
  const delimiterRegex =
    /(?:;|।|\n|,|\.(?!\d)|(?:(?:^|\s)(?:uske\s+baad|उसके\s+बाद|saath\s+hi|साथ\s+ही|aur|और|and|phir|फिर|plus|tatha|तथा|lekin|लेकिन|par|पर|मगर|also|then)(?=\s|$)))/gi;

  const cutPoints: Array<{ cutStart: number; cutEnd: number }> = [];
  let dMatch: RegExpExecArray | null;
  while ((dMatch = delimiterRegex.exec(digitText)) !== null) {
    const mStart = dMatch.index;
    const mEnd = mStart + dMatch[0].length;

    // Skip period after common abbreviations like "Rs.", "no.", "mr."
    if (dMatch[0] === '.') {
      const prevWord = digitText.slice(Math.max(0, mStart - 4), mStart).toLowerCase();
      if (/(?:rs|no|mr|dr|st|कि)$/i.test(prevWord)) continue;
    }

    if (
      isOffsetInsideProtectedRegion(mStart, protectedRanges) ||
      isOffsetInsideProtectedRegion(mEnd - 1, protectedRanges)
    ) {
      continue;
    }

    cutPoints.push({ cutStart: mStart, cutEnd: mEnd });
  }

  // Slice initial raw chunks
  const rawChunks: Array<{ start: number; end: number }> = [];
  let cursor = 0;
  for (const cp of cutPoints) {
    if (cp.cutStart > cursor) {
      rawChunks.push({ start: cursor, end: cp.cutStart });
    }
    cursor = cp.cutEnd;
  }
  if (cursor < digitText.length) {
    rawChunks.push({ start: cursor, end: digitText.length });
  }

  // Trim whitespace from chunk bounds and drop empty chunks
  const trimmedChunks = rawChunks
    .map((c) => {
      let s = c.start;
      let e = c.end;
      while (s < e && /\s/.test(digitText[s])) s++;
      while (e > s && /\s/.test(digitText[e - 1])) e--;
      return { start: s, end: e };
    })
    .filter((c) => c.end > c.start);

  if (trimmedChunks.length === 0) return [];

  // Helper to inspect spans inside [start, end]
  const getMonetaryInRange = (s: number, e: number) =>
    normalized.monetarySpans.filter((sp) => sp.start >= s && sp.end <= e);
  const getSummaryInRange = (s: number, e: number) =>
    normalized.numberSpans.filter(
      (sp) => sp.start >= s && sp.end <= e && sp.role === 'SUMMARY_TOTAL'
    );
  const getBalanceAssertionInRange = (s: number, e: number) =>
    normalized.numberSpans.filter(
      (sp) => sp.start >= s && sp.end <= e && sp.role === 'BALANCE_ASSERTION'
    );

  // Step 2: Merge coordinated noun phrases (e.g. "600 chai" + "nashta kiya" -> "600 chai aur nashta kiya",
  // or "chai" + "nashta 600" -> "chai aur nashta 600") while keeping genuine missing-amount events separate!
  const mergedChunks: Array<{ start: number; end: number; parentContext?: string }> = [];
  let pendingParentSummaryContext: string | undefined;

  for (let idx = 0; idx < trimmedChunks.length; idx++) {
    const chunk = trimmedChunks[idx];
    const sliceStr = digitText.slice(chunk.start, chunk.end);
    const monCount = getMonetaryInRange(chunk.start, chunk.end).length;
    const summaryCount = getSummaryInRange(chunk.start, chunk.end).length;
    const balanceAssertionCount = getBalanceAssertionInRange(chunk.start, chunk.end).length;

    // Pure balance assertion clause ("and now ₹1,000 remains", "aur ab 1000 baaki hai")
    // -> must NOT be recorded as an additional transaction!
    if (monCount === 0 && balanceAssertionCount > 0 && trimmedChunks.length > 1) {
      continue;
    }

    // Pure summary clause:
    // - If trailing (", total 740 kharch hue"), skip creating a duplicate transaction.
    // - If leading parent bill ("Gupta Traders se 2000 ka maal kharida, 1200 cash diye aur 800 udhaar rakha"),
    //   save its party/item context for the child split clauses!
    if (monCount === 0 && summaryCount > 0 && trimmedChunks.length > 1) {
      if (idx === 0) {
        pendingParentSummaryContext = sliceStr;
      }
      continue;
    }

    if (monCount > 0) {
      mergedChunks.push({ ...chunk, parentContext: pendingParentSummaryContext });
      continue;
    }

    // `monCount === 0`: Decide whether this chunk is:
    // (a) A pure contextual preamble ("Aaj subah market gaya", "Kal shaam ko") -> attach forward to next chunk
    // (b) A coordinated noun phrase ("chai" before "nashta 600", or "nashta kiya" after "600 chai") -> merge
    // (c) A genuine standalone incomplete financial event ("Ramesh ko udhaar diye" with missing amount) -> keep separate!
    const hasFiniteVerb = CLAUSE_FINITE_VERBS_REGEX.test(sliceStr);
    const hasPartyPostposition = /(?:^|\s)[A-Za-z\u0900-\u097F]{2,20}\s+(?:ko|se|ne|को|से|ने)(?=\s|$)/i.test(
      sliceStr
    );
    const hasStandaloneFinancialIntent =
      hasFiniteVerb && (hasPartyPostposition || STANDALONE_INCOMPLETE_EVENT_REGEX.test(sliceStr));

    // Check if previous merged chunk lacked a verb (like "600 chai" followed by "nashta kiya")
    const prevChunk = mergedChunks.length > 0 ? mergedChunks[mergedChunks.length - 1] : null;
    const prevSlice = prevChunk ? digitText.slice(prevChunk.start, prevChunk.end) : '';
    const prevLacksVerb = prevChunk ? !CLAUSE_FINITE_VERBS_REGEX.test(prevSlice) : false;

    if (prevChunk && prevLacksVerb && !hasPartyPostposition) {
      // Completes previous chunk's predicate ("600 chai" + "aur nashta kiya")
      prevChunk.end = chunk.end;
    } else if (hasStandaloneFinancialIntent && trimmedChunks.length > 1) {
      // Check if it's just a conversational intro like "Aaj hisaab likho"
      if (/(?:hisaab|entry|note|likho|add karo|हिसाब|लिखो)/i.test(sliceStr)) {
        // Conversational preamble — merge into next if available
        if (idx + 1 < trimmedChunks.length) {
          trimmedChunks[idx + 1].start = chunk.start;
        }
      } else {
        mergedChunks.push({ ...chunk });
      }
    } else if (idx + 1 < trimmedChunks.length && !hasFiniteVerb) {
      // Coordinated noun/date prefix before next chunk ("Chai" + "aur samosa 120", or "Kal" + "500 petrol")
      trimmedChunks[idx + 1].start = chunk.start;
    } else if (prevChunk) {
      // Trailing modifier ("cash se", "UPI kiya", "dukaan ke liye") -> attach to previous chunk
      prevChunk.end = chunk.end;
    } else {
      mergedChunks.push({ ...chunk });
    }
  }

  // Step 3: Split any remaining run-on multi-monetary chunks (e.g. unpunctuated ASR speech)
  const atomicRanges: Array<{
    start: number;
    end: number;
    distributiveParty?: string;
    parentContext?: string;
  }> = [];
  for (const mc of mergedChunks) {
    const subSlices = splitRunOnMultiMonetarySlice(
      mc.start,
      mc.end,
      orig,
      digitText,
      normalized.numberSpans
    );
    for (const sub of subSlices) {
      let s = sub.start;
      let e = sub.end;
      while (s < e && /[\s,.;:।]/.test(digitText[s])) s++;
      while (e > s && /[\s,.;:।]/.test(digitText[e - 1])) e--;
      if (e > s) {
        atomicRanges.push({
          start: s,
          end: e,
          distributiveParty: sub.distributiveParty,
          parentContext: mc.parentContext
        });
      }
    }
  }

  // Build initial segment objects
  const segments: TransactionSegment[] = atomicRanges.map((r, idx) => {
    const allInSeg = normalized.numberSpans.filter(
      (sp) => sp.start >= r.start && sp.end <= r.end
    );
    let monInSeg = normalized.monetarySpans.filter(
      (sp) => sp.start >= r.start && sp.end <= r.end
    );

    // If distributive 2-party split ("Ramesh aur Suresh ko 500-500"), bind 1st span to 1st party, 2nd span to 2nd party
    if (r.distributiveParty && monInSeg.length === 2) {
      const isSecond =
        idx > 0 &&
        atomicRanges[idx - 1].start === r.start &&
        atomicRanges[idx - 1].end === r.end;
      monInSeg = [monInSeg[isSecond ? 1 : 0]];
    }

    return {
      index: idx,
      start: r.start,
      end: r.end,
      rawSlice: orig.slice(r.start, r.end),
      digitNormalizedSlice: digitText.slice(r.start, r.end),
      monetarySpans: monInSeg,
      allSpans: allInSeg,
      inheritedContextClause: r.parentContext,
      distributivePartyOverride: r.distributiveParty
    };
  });

  // Step 4: Context Inheritance (Forward Date + Forward SVO Verb + Backward SOV Verb)
  let activeDateClause: string | undefined;
  let activeForwardVerb: string | undefined;

  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    const dateMatch = seg.digitNormalizedSlice.match(EXPLICIT_DATE_WORDS_REGEX);
    if (dateMatch) {
      activeDateClause = dateMatch[0].trim();
    } else if (activeDateClause) {
      seg.inheritedDateClause = activeDateClause;
    }

    const svoMatch = seg.digitNormalizedSlice.match(SVO_STARTER_VERB_REGEX);
    if (svoMatch) {
      activeForwardVerb = svoMatch[1].trim();
    } else if (
      activeForwardVerb &&
      !CLAUSE_FINITE_VERBS_REGEX.test(seg.digitNormalizedSlice)
    ) {
      seg.inheritedVerbHint = activeForwardVerb;
    }
  }

  // Backward SOV Verb Inheritance ("Ramesh se 1000 aur Mohan se 2000 mile")
  let activeBackwardVerb: string | undefined;
  for (let i = segments.length - 1; i >= 0; i--) {
    const seg = segments[i];
    const verbMatch = seg.digitNormalizedSlice.match(CLAUSE_FINITE_VERBS_REGEX);
    if (verbMatch) {
      activeBackwardVerb = verbMatch[0].trim();
    } else if (activeBackwardVerb && !seg.inheritedVerbHint) {
      seg.inheritedVerbHint = activeBackwardVerb;
    }
  }

  return segments;
}
