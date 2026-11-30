import { SpeechLocale, TranscriptRecord } from '../../types/ledger';

/**
 * STAGE A: Raw Speech & Transcription Preservation
 * - Never mutates originalTranscript.
 * - Tracks whether the user manually edited the transcript before extraction.
 * - Flags common ASR homophone or truncation suspicions without silently altering raw text.
 */
export function buildTranscriptRecord(options: {
  originalTranscript: string;
  editedTranscript?: string;
  locale?: SpeechLocale;
}): TranscriptRecord {
  const original = options.originalTranscript ?? '';
  const working = (
    options.editedTranscript !== undefined ? options.editedTranscript : original
  )
    .replace(/\s+/g, ' ')
    .trim();

  const normalizedOrigForCompare = original.replace(/\s+/g, ' ').trim();
  const wasUserCorrected =
    options.editedTranscript !== undefined &&
    normalizedOrigForCompare.length > 0 &&
    normalizedOrigForCompare !== working;

  const asrSuspicions: string[] = [];
  const lower = working.toLowerCase();

  // Detect common Indian financial ASR homophones in Web Speech API
  if (/(?:^|\s)mall(?=$|\s)/i.test(lower) && /(?:kharida|liya|becha|stock)/i.test(lower)) {
    asrSuspicions.push(
      'ASR transcribed "mall" alongside stock/purchase words — likely meant "maal" (stock/goods).'
    );
  }
  if (/(?:^|\s)other(?=$|\s)/i.test(lower) && /(?:diye|diya|liya|liye)/i.test(lower)) {
    asrSuspicions.push(
      'ASR transcribed "other" near a transfer verb — check if you meant "udhaar" (credit/loan).'
    );
  }
  if (/(?:^|\s)loan(?=$|\s)/i.test(lower) && /(?:ka|ki)\s+bill/i.test(lower)) {
    asrSuspicions.push(
      'Possible ASR homophone around "loan" — verify transcript wording.'
    );
  }
  // Trailing dangling postposition suggesting cut-off microphone stop
  if (/(?:^|\s)(?:ka|ke|ki|ko|se|mein|aur|और|का|के|को|से|में)$/i.test(working)) {
    asrSuspicions.push(
      'Sentence ends abruptly with a connector/postposition — recording may have cut off early.'
    );
  }

  return {
    originalTranscript: original,
    workingTranscript: working,
    wasUserCorrected,
    locale: options.locale || 'hi-IN',
    asrSuspicions
  };
}
