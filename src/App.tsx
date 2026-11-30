import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  Check,
  CheckCircle2,
  Edit3,
  HelpCircle,
  KeyRound,
  Layers,
  Mic,
  Plus,
  RotateCcw,
  Scissors,
  Search,
  Settings,
  Sparkles,
  Trash2,
  Users,
  Volume2,
  X
} from 'lucide-react';
import {
  AppErrorState,
  CATEGORIES_BY_TYPE,
  ParsedTransactionDraft,
  PaymentMethod,
  SavedTransaction,
  SpeechLocale,
  TranscriptRecord,
  TransactionType,
  ValidationReport
} from './types/ledger';
import { RealVoiceCaptureEngine } from './services/voiceCapture';
import { runTransactionPipeline } from './services/transactionParser';
import { buildTranscriptRecord } from './services/pipeline/transcriptionStage';
import { normalizeUtterance } from './services/pipeline/normalizer';
import { segmentUtterance } from './services/pipeline/segmenter';
import { validateExtractedTransactions } from './services/pipeline/validator';
import {
  calculateCategoryBreakdown,
  calculateFinancialSummary,
  calculateLedgerOverview,
  DateFilterPreset,
  filterTransactionsByDatePreset,
  getBatchHeadlineMetric
} from './services/pipeline/financialCalculator';
import { answerBolohisabQuery } from './services/askBolohisabEngine';
import {
  getStoredGeminiApiKey,
  parseWithGeminiMultimodal,
  setStoredGeminiApiKey
} from './services/geminiParser';
import {
  clearAllTransactions,
  deleteSingleTransaction,
  getAllSavedTransactions,
  saveTransactionsBatch,
  updateSingleTransaction
} from './services/ledgerStorage';
import { BahiPillSimulator } from './components/BahiPillSimulator';

type FlowStep =
  | 'ENTRY'
  | 'HOME'
  | 'LISTENING'
  | 'TRANSCRIPTION'
  | 'INTERPRETATION'
  | 'SAVED'
  | 'LEDGER'
  | 'TX_DETAIL'
  | 'PEOPLE'
  | 'PERSON_DETAIL'
  | 'INSIGHTS'
  | 'ASK'
  | 'WIDGET_SIMULATOR';

type DisplayLanguage = 'hinglish' | 'hi' | 'en';

const ALL_TRANSACTION_TYPES: Array<{ id: TransactionType; pillLabel: string }> = [
  { id: 'EXPENSE', pillLabel: 'Gaya (Out)' },
  { id: 'INCOME', pillLabel: 'Aaya (In)' },
  { id: 'LENA', pillLabel: 'Lena (Lent)' },
  { id: 'DENA', pillLabel: 'Dena (Owe)' },
  { id: 'REPAYMENT_IN', pillLabel: 'Wapas Mila' },
  { id: 'REPAYMENT_OUT', pillLabel: 'Chukaya' },
  { id: 'TRANSFER', pillLabel: 'Transfer' }
];

const DATE_PRESETS: Array<{ id: DateFilterPreset; label: string }> = [
  { id: 'ALL', label: 'All Time' },
  { id: 'TODAY', label: 'Today (Aaj)' },
  { id: 'YESTERDAY', label: 'Yesterday (Kal)' },
  { id: 'THIS_WEEK', label: 'This Week' },
  { id: 'THIS_MONTH', label: 'This Month' },
  { id: 'LAST_MONTH', label: 'Last Month' }
];

const SAMPLE_ASK_QUESTIONS = [
  'Aaj kitna kharch kiya?',
  'Mantu ko kitne paise dene hain?',
  'Ramesh se kitna lena baaki hai?',
  'Is month kitna kharch hua?',
  'Petrol par kitna kharch hua?',
  'Maine last month kitna udhaar liya?',
  'Mera total outstanding kitna hai?'
];

function getTodayISO(): string {
  const now = new Date();
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

function formatINR(amount: number | null | undefined): string {
  if (amount === null || amount === undefined || isNaN(amount)) return '₹—';
  return '₹' + Math.abs(Number(amount)).toLocaleString('en-IN');
}

function formatSignedNetINR(amount: number): string {
  if (amount > 0) return '+' + formatINR(amount);
  if (amount < 0) return '−' + formatINR(amount);
  return '₹0';
}

function getTypeMeta(type: TransactionType) {
  switch (type) {
    case 'INCOME':
      return {
        label: 'Aaya · Income',
        shortLabel: 'Aaya (In)',
        sign: '+',
        bg: 'bg-[#E7F5EE]',
        text: 'text-[#157A4E]',
        border: 'border-[#B8E2CD]'
      };
    case 'LENA':
      return {
        label: 'Lena Hai · Lent / Receivable',
        shortLabel: 'Lena Hai',
        sign: '↗ ',
        bg: 'bg-[#FEF4E6]',
        text: 'text-[#B4690E]',
        border: 'border-[#F5D6A7]'
      };
    case 'DENA':
      return {
        label: 'Dena Hai · Borrowed / Payable',
        shortLabel: 'Dena Hai',
        sign: '↙ ',
        bg: 'bg-[#EEF0FF]',
        text: 'text-[#4F46E5]',
        border: 'border-[#C7CEFF]'
      };
    case 'REPAYMENT_IN':
      return {
        label: 'Wapas Mila · Repayment Received',
        shortLabel: 'Wapas Mila',
        sign: '⟲ +',
        bg: 'bg-[#E7F5EE]',
        text: 'text-[#157A4E]',
        border: 'border-[#B8E2CD]'
      };
    case 'REPAYMENT_OUT':
      return {
        label: 'Udhaar Chukaya · Repayment Made',
        shortLabel: 'Chukaya',
        sign: '⟲ −',
        bg: 'bg-[#EEF0FF]',
        text: 'text-[#4F46E5]',
        border: 'border-[#C7CEFF]'
      };
    case 'TRANSFER':
      return {
        label: 'Transfer · Cash / Bank Move',
        shortLabel: 'Transfer',
        sign: '⇄ ',
        bg: 'bg-[#EDE8DF]',
        text: 'text-[#4A463F]',
        border: 'border-[#D5CFC2]'
      };
    case 'EXPENSE':
    default:
      return {
        label: 'Gaya · Expense',
        shortLabel: 'Gaya (Out)',
        sign: '−',
        bg: 'bg-[#FCECEB]',
        text: 'text-[#B83227]',
        border: 'border-[#F5C2BF]'
      };
  }
}

function getConfidenceBadge(confidence: 'HIGH' | 'MEDIUM' | 'LOW') {
  if (confidence === 'HIGH') {
    return {
      label: 'High Confidence',
      cls: 'bg-[#E7F5EE] text-[#157A4E] border-[#B8E2CD]'
    };
  }
  if (confidence === 'MEDIUM') {
    return {
      label: 'Review Suggested',
      cls: 'bg-[#FEF4E6] text-[#B4690E] border-[#F5D6A7]'
    };
  }
  return {
    label: 'Confirm Details',
    cls: 'bg-[#FCECEB] text-[#B83227] border-[#F5C2BF]'
  };
}

export function App() {
  // Navigation & Core State
  const [step, setStep] = useState<FlowStep>('ENTRY');
  const [displayLang, setDisplayLang] = useState<DisplayLanguage>('hinglish');
  const [locale, setLocale] = useState<SpeechLocale>('hi-IN');
  const [transactions, setTransactions] = useState<SavedTransaction[]>([]);
  const [isLoadingDB, setIsLoadingDB] = useState<boolean>(true);

  function handleSelectDisplayLang(lang: DisplayLanguage) {
    setDisplayLang(lang);
    setLocale(lang === 'en' ? 'en-IN' : 'hi-IN');
  }

  // Ledger & Insights Filters
  const [ledgerFilter, setLedgerFilter] = useState<'ALL' | TransactionType>('ALL');
  const [ledgerDatePreset, setLedgerDatePreset] = useState<DateFilterPreset>('ALL');
  const [ledgerCategoryFilter, setLedgerCategoryFilter] = useState<string>('ALL');
  const [insightsDatePreset, setInsightsDatePreset] = useState<DateFilterPreset>('THIS_MONTH');

  // People / Udhaar Relationship State
  const [selectedPersonKey, setSelectedPersonKey] = useState<string | null>(null);

  // Ask Bolohisab Q&A State
  const [askQueryInput, setAskQueryInput] = useState<string>('Aaj kitna kharch kiya?');
  const [isVoiceQueryMode, setIsVoiceQueryMode] = useState<boolean>(false);

  // Stage A: Voice Recording & Immutable Original ASR vs Editable Working Transcript
  const voiceEngineRef = useRef<RealVoiceCaptureEngine | null>(null);
  const [micStatus, setMicStatus] = useState<
    'IDLE' | 'REQUESTING_MIC' | 'LISTENING' | 'STOPPING' | 'ERROR'
  >('IDLE');
  const [rawAsrTranscript, setRawAsrTranscript] = useState<string>('');
  const [editableTranscript, setEditableTranscript] = useState<string>('');
  const [waveBars, setWaveBars] = useState<number[]>(Array(16).fill(18));
  const [elapsedSeconds, setElapsedSeconds] = useState<number>(0);
  const [lastAudioBlob, setLastAudioBlob] = useState<Blob | null>(null);
  const [lastAudioMime, setLastAudioMime] = useState<string>('audio/webm');
  const [audioObjectUrl, setAudioObjectUrl] = useState<string | null>(null);

  // Parsed Drafts, Validation Critic & Confirmation State
  const [drafts, setDrafts] = useState<ParsedTransactionDraft[]>([]);
  const [transcriptRecord, setTranscriptRecord] = useState<TranscriptRecord | null>(null);
  const [validationReport, setValidationReport] = useState<ValidationReport | null>(null);
  const [parseEngineUsed, setParseEngineUsed] = useState<'DETERMINISTIC_NLU' | 'GEMINI_AI'>(
    'DETERMINISTIC_NLU'
  );
  const [isInterpreting, setIsInterpreting] = useState<boolean>(false);
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [lastSavedBatch, setLastSavedBatch] = useState<SavedTransaction[]>([]);

  // Transaction Details (View / Edit / Delete existing ledger item)
  const [selectedTx, setSelectedTx] = useState<SavedTransaction | null>(null);

  // Explicit Error Banner State
  const [appError, setAppError] = useState<AppErrorState | null>(null);

  // Engine Settings Drawer (for optional Gemini Multimodal API key)
  const [showSettings, setShowSettings] = useState<boolean>(false);
  const [geminiKeyInput, setGeminiKeyInput] = useState<string>(() => getStoredGeminiApiKey());
  const webSpeechAvailable = useMemo(() => RealVoiceCaptureEngine.isWebSpeechSupported(), []);

  // Safe Demo Ledger Reset Confirmation & Success Notice State
  const [showResetConfirm, setShowResetConfirm] = useState<boolean>(false);
  const [isResettingLedger, setIsResettingLedger] = useState<boolean>(false);
  const [resetSuccessMessage, setResetSuccessMessage] = useState<string | null>(null);

  useEffect(() => {
    voiceEngineRef.current = new RealVoiceCaptureEngine();
    loadTransactionsFromStorage();
    return () => {
      voiceEngineRef.current?.cleanup();
    };
  }, []);

  useEffect(() => {
    if (micStatus !== 'LISTENING') return;
    setElapsedSeconds(0);
    const interval = setInterval(() => {
      setElapsedSeconds((prev) => prev + 1);
    }, 1000);
    return () => clearInterval(interval);
  }, [micStatus]);

  useEffect(() => {
    if (!lastAudioBlob) {
      setAudioObjectUrl(null);
      return;
    }
    const url = URL.createObjectURL(lastAudioBlob);
    setAudioObjectUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [lastAudioBlob]);

  async function loadTransactionsFromStorage() {
    setIsLoadingDB(true);
    try {
      const list = await getAllSavedTransactions();
      setTransactions(list);
    } catch (err: any) {
      setAppError({
        code: 'STORAGE_LOAD_FAILED',
        title: 'Could Not Load Saved Khata',
        message: err?.message || 'Failed to read transactions from local browser storage.',
        recoverableAction: 'Ensure browser storage / IndexedDB is enabled.'
      });
    } finally {
      setIsLoadingDB(false);
    }
  }

  // Re-run Stage E Validation Critic whenever drafts are edited on the Review screen
  function refreshValidationForDrafts(nextDrafts: ParsedTransactionDraft[]) {
    const tRec =
      transcriptRecord ||
      buildTranscriptRecord({
        originalTranscript: rawAsrTranscript,
        editedTranscript: editableTranscript,
        locale
      });
    const norm = normalizeUtterance(tRec.workingTranscript);
    const segs = segmentUtterance(norm);
    const { validatedDrafts, report } = validateExtractedTransactions({
      transcriptRecord: tRec,
      normalized: norm,
      segments: segs,
      drafts: nextDrafts,
      existingTransactions: transactions
    });
    setDrafts(validatedDrafts);
    setValidationReport(report);
  }

  // Start Real Microphone Recording (for transaction capture OR voice query in Ask Bolohisab)
  async function handleStartListening(forQuery = false) {
    setAppError(null);
    setIsVoiceQueryMode(forQuery);
    setRawAsrTranscript('');
    setEditableTranscript('');
    setLastAudioBlob(null);
    setStep('LISTENING');

    if (!voiceEngineRef.current) {
      voiceEngineRef.current = new RealVoiceCaptureEngine();
    }

    await voiceEngineRef.current.startCapture(locale, {
      onStatusChange: (st) => {
        setMicStatus(st);
      },
      onTranscriptUpdate: (interim, finalTxt) => {
        const combined = [finalTxt, interim]
          .filter(Boolean)
          .join(' ')
          .replace(/\s+/g, ' ')
          .trim();
        setRawAsrTranscript(combined);
        setEditableTranscript(combined);
      },
      onAudioLevel: (bars) => {
        setWaveBars(bars);
      },
      onAudioBlobReady: (blob, mimeType) => {
        setLastAudioBlob(blob);
        setLastAudioMime(mimeType);
      },
      onError: (err) => {
        setAppError(err);
      }
    });
  }

  function handleStopListening() {
    const capturedText =
      voiceEngineRef.current?.stopCapture({
        onStatusChange: setMicStatus
      }) || '';

    const preservedRaw = (capturedText || rawAsrTranscript).trim();
    setRawAsrTranscript(preservedRaw);
    setEditableTranscript(preservedRaw);

    if (isVoiceQueryMode) {
      setIsVoiceQueryMode(false);
      if (preservedRaw) {
        setAskQueryInput(preservedRaw);
      }
      setStep('ASK');
      return;
    }

    if (!preservedRaw && !getStoredGeminiApiKey()) {
      setAppError({
        code: 'STT_NO_SPEECH',
        title: 'No Speech Was Transcribed',
        message: webSpeechAvailable
          ? 'We did not receive any words from the microphone. Please speak again clearly, or type/correct your sentence below.'
          : 'This browser does not support native Web Speech recognition. Add a Gemini API Key in Settings for audio transcription, or type your sentence below.',
        recoverableAction: 'Tap "Speak Again" or enter what happened in the text box below.'
      });
    }

    setStep('TRANSCRIPTION');
  }

  function handleCancelListening() {
    voiceEngineRef.current?.stopCapture({ onStatusChange: setMicStatus });
    setAppError(null);
    if (isVoiceQueryMode) {
      setIsVoiceQueryMode(false);
      setStep('ASK');
    } else {
      setStep('HOME');
    }
  }

  // Run Full 6-Stage Extraction & Validation Pipeline
  async function handleInterpretTranscript(overrideText?: string) {
    setAppError(null);
    const textToParse = (overrideText !== undefined ? overrideText : editableTranscript).trim();
    const storedKey = getStoredGeminiApiKey();

    if (!textToParse && !(storedKey && lastAudioBlob)) {
      setAppError({
        code: 'PARSE_FAILED',
        title: 'Empty Transcript',
        message:
          'There is no spoken sentence to interpret. Please record your voice or enter the transaction sentence.',
        recoverableAction:
          'Record voice or enter a sentence like "Aaj 500 rupaye petrol mein kharch hue".'
      });
      return;
    }

    setIsInterpreting(true);
    try {
      if (storedKey && (lastAudioBlob || textToParse)) {
        try {
          const geminiRes = await parseWithGeminiMultimodal({
            apiKey: storedKey,
            originalTranscript: rawAsrTranscript || textToParse,
            transcriptText: textToParse,
            audioBlob: lastAudioBlob,
            audioMimeType: lastAudioMime,
            locale,
            todayISO: getTodayISO()
          });
          if (geminiRes.rawTranscript && !textToParse) {
            setRawAsrTranscript(geminiRes.rawTranscript);
            setEditableTranscript(geminiRes.rawTranscript);
          }
          setTranscriptRecord(geminiRes.transcriptRecord);
          setDrafts(geminiRes.drafts);
          setValidationReport(geminiRes.validation);
          setParseEngineUsed('GEMINI_AI');

          if (geminiRes.hasErrors && geminiRes.errorMessage) {
            setAppError({
              code: 'PARSE_FAILED',
              title: 'Please Review Highlighted Fields',
              message: geminiRes.errorMessage,
              recoverableAction: 'Fill in the missing amount (₹) below before confirming.'
            });
          }
          setStep('INTERPRETATION');
          setIsInterpreting(false);
          return;
        } catch {
          // Fall back cleanly to Deterministic 6-Stage Pipeline
        }
      }

      const pipelineRes = runTransactionPipeline({
        originalTranscript: rawAsrTranscript,
        editedTranscript: textToParse,
        locale,
        existingTransactions: transactions
      });

      setTranscriptRecord(pipelineRes.transcriptRecord);
      setDrafts(pipelineRes.drafts);
      setValidationReport(pipelineRes.validation);
      setParseEngineUsed('DETERMINISTIC_NLU');

      if (pipelineRes.drafts.length === 0) {
        setAppError({
          code: 'PARSE_FAILED',
          title: 'Could Not Understand Transaction',
          message: 'Bolohisab could not extract a transaction from that sentence.',
          recoverableAction:
            'Try saying the amount and what happened, e.g., "Aaj 500 petrol mein kharch hue".'
        });
        setIsInterpreting(false);
        return;
      }

      if (pipelineRes.hasErrors && pipelineRes.errorMessage) {
        setAppError({
          code: 'PARSE_FAILED',
          title: 'Amount Needs Clarification',
          message: pipelineRes.errorMessage,
          recoverableAction:
            'Enter the exact ₹ amount in the highlighted card below before saving.'
        });
      }

      setStep('INTERPRETATION');
    } finally {
      setIsInterpreting(false);
    }
  }

  function updateDraftField<K extends keyof ParsedTransactionDraft>(
    draftId: string,
    field: K,
    value: ParsedTransactionDraft[K]
  ) {
    const nextDrafts = drafts.map((d) => {
      if (d.id !== draftId) return d;
      const updated: ParsedTransactionDraft = {
        ...d,
        [field]: value,
        fieldsRequiringConfirmation: d.fieldsRequiringConfirmation.filter((f) => f !== field),
        validationWarnings:
          field === 'type' || field === 'amount' || field === 'person'
            ? []
            : d.validationWarnings
      };

      if (field === 'type') {
        const newType = value as TransactionType;
        const validCats = CATEGORIES_BY_TYPE[newType];
        if (!validCats.includes(updated.category)) {
          updated.category = validCats[0];
        }
      }

      const validAmt =
        typeof updated.amount === 'number' && !isNaN(updated.amount) && updated.amount > 0;
      updated.validationError = validAmt ? null : 'Amount must be greater than ₹0 before saving.';
      updated.confidence = !validAmt
        ? 'LOW'
        : updated.fieldsRequiringConfirmation.length > 0
        ? 'MEDIUM'
        : 'HIGH';
      return updated;
    });

    refreshValidationForDrafts(nextDrafts);
  }

  function handleAddDraftSplit(prefillAmount: number | null = null) {
    const newDraft: ParsedTransactionDraft = {
      id: `draft-manual-${Date.now()}`,
      amount: prefillAmount,
      currency: 'INR',
      type: 'EXPENSE',
      category: CATEGORIES_BY_TYPE.EXPENSE[0],
      person: null,
      dateISO: getTodayISO(),
      paymentMethod: 'Cash',
      note: '',
      sourceClause: editableTranscript,
      confidence: prefillAmount ? 'MEDIUM' : 'LOW',
      confidenceReasons: ['Manually added split entry — confirm type and category.'],
      fieldsRequiringConfirmation: prefillAmount
        ? ['type', 'category']
        : ['amount', 'type', 'category'],
      validationWarnings: prefillAmount
        ? ['Confirm transaction type and category for this recovered amount.']
        : [],
      validationError: prefillAmount ? null : 'Enter amount in ₹'
    };
    refreshValidationForDrafts([...drafts, newDraft]);
  }

  // Split an existing draft card into two cards (Section 6: Splitting incorrectly merged events)
  function handleSplitExistingDraft(draft: ParsedTransactionDraft) {
    const half1 = draft.amount && draft.amount > 1 ? Math.floor(draft.amount / 2) : null;
    const half2 = draft.amount && half1 ? draft.amount - half1 : null;

    const firstHalf: ParsedTransactionDraft = {
      ...draft,
      amount: half1,
      fieldsRequiringConfirmation: ['amount'],
      confidence: 'MEDIUM',
      validationWarnings: ['Split entry #1 — adjust exact ₹ amount.']
    };
    const secondHalf: ParsedTransactionDraft = {
      ...draft,
      id: `${draft.id}-split-${Date.now()}`,
      amount: half2,
      fieldsRequiringConfirmation: ['amount', 'type', 'category'],
      confidence: 'MEDIUM',
      validationWarnings: ['Split entry #2 — adjust exact ₹ amount and category.']
    };

    const nextDrafts: ParsedTransactionDraft[] = [];
    for (const d of drafts) {
      if (d.id === draft.id) {
        nextDrafts.push(firstHalf, secondHalf);
      } else {
        nextDrafts.push(d);
      }
    }
    refreshValidationForDrafts(nextDrafts);
  }

  function handleRemoveDraft(draftId: string) {
    refreshValidationForDrafts(drafts.filter((d) => d.id !== draftId));
  }

  // Persist confirmed drafts to IndexedDB
  async function persistConfirmedDrafts(
    draftsToSave: ParsedTransactionDraft[],
    spokenText: string
  ): Promise<SavedTransaction[]> {
    const nowMs = Date.now();
    const wasEdited =
      rawAsrTranscript.trim().length > 0 &&
      rawAsrTranscript.trim() !== spokenText.trim();

    const entriesToSave: SavedTransaction[] = draftsToSave.map((d, idx) => ({
      id: `tx-${nowMs}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
      amount: Number(d.amount),
      currency: 'INR',
      type: d.type,
      category: d.category,
      person: d.person && d.person.trim() ? d.person.trim() : null,
      dateISO: d.dateISO || getTodayISO(),
      createdAt: nowMs + idx,
      updatedAt: nowMs + idx,
      paymentMethod: d.paymentMethod,
      note: d.note.trim() || d.sourceClause || spokenText.trim(),
      spokenTranscript: spokenText.trim() || d.note.trim(),
      originalTranscript: rawAsrTranscript.trim() || spokenText.trim(),
      wasTranscriptCorrected: wasEdited,
      sourceClause: d.sourceClause,
      locale
    }));

    await saveTransactionsBatch(entriesToSave);
    const refreshed = await getAllSavedTransactions();
    setTransactions(refreshed);
    setLastSavedBatch(entriesToSave);
    return entriesToSave;
  }

  async function handleConfirmAndSave() {
    setAppError(null);

    if (drafts.length === 0) {
      setAppError({
        code: 'PARSE_FAILED',
        title: 'No Transactions to Save',
        message: 'Please record or add at least one transaction before confirming.'
      });
      return;
    }

    const invalidDraft = drafts.find(
      (d) => d.amount === null || isNaN(Number(d.amount)) || Number(d.amount) <= 0
    );
    if (invalidDraft) {
      setAppError({
        code: 'PARSE_FAILED',
        title: 'Missing or Invalid Amount (₹)',
        message:
          'Every transaction must have a valid ₹ amount greater than 0 before it can be saved to your Khata.',
        recoverableAction: 'Enter the ₹ amount in the highlighted field below.'
      });
      return;
    }

    setIsSaving(true);
    try {
      await persistConfirmedDrafts(drafts, editableTranscript);
      setStep('SAVED');
    } catch (err: any) {
      setAppError({
        code: 'STORAGE_SAVE_FAILED',
        title: 'Could Not Save Transaction',
        message: err?.message || 'An error occurred while writing to your local ledger database.',
        recoverableAction: 'Please check your amount fields and tap Confirm & Save again.'
      });
    } finally {
      setIsSaving(false);
    }
  }

  async function handleUndoSavedBatch() {
    if (!lastSavedBatch.length) return;
    try {
      for (const item of lastSavedBatch) {
        await deleteSingleTransaction(item.id);
      }
      const refreshed = await getAllSavedTransactions();
      setTransactions(refreshed);
      setLastSavedBatch([]);
      setStep('INTERPRETATION');
    } catch (err: any) {
      setAppError({
        code: 'STORAGE_DELETE_FAILED',
        title: 'Undo Failed',
        message: err?.message || 'Could not undo the saved transaction.'
      });
    }
  }

  async function handleUpdateExistingTransaction(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedTx) return;
    setAppError(null);

    if (!selectedTx.amount || isNaN(selectedTx.amount) || selectedTx.amount <= 0) {
      setAppError({
        code: 'STORAGE_SAVE_FAILED',
        title: 'Invalid Amount',
        message: 'Amount must be greater than ₹0.'
      });
      return;
    }

    try {
      await updateSingleTransaction(selectedTx);
      const refreshed = await getAllSavedTransactions();
      setTransactions(refreshed);
      setStep('LEDGER');
    } catch (err: any) {
      setAppError({
        code: 'STORAGE_SAVE_FAILED',
        title: 'Failed to Update Transaction',
        message: err?.message || 'Could not update transaction in IndexedDB.'
      });
    }
  }

  async function handleDeleteExistingTransaction(id: string) {
    setAppError(null);
    try {
      await deleteSingleTransaction(id);
      const refreshed = await getAllSavedTransactions();
      setTransactions(refreshed);
      setSelectedTx(null);
      setStep('LEDGER');
    } catch (err: any) {
      setAppError({
        code: 'STORAGE_DELETE_FAILED',
        title: 'Failed to Delete Transaction',
        message: err?.message || 'Could not remove transaction from IndexedDB.'
      });
    }
  }

  async function handleConfirmResetLedger() {
    setAppError(null);
    setResetSuccessMessage(null);
    setIsResettingLedger(true);
    try {
      await clearAllTransactions();
      const remaining = await getAllSavedTransactions();
      if (remaining.length !== 0) {
        throw new Error('Could not verify complete removal of saved ledger records.');
      }

      // Reset all ledger-dependent & derived state while preserving user preferences & optional Gemini key
      setTransactions([]);
      setLastSavedBatch([]);
      setSelectedTx(null);
      setSelectedPersonKey(null);
      setDrafts([]);
      setTranscriptRecord(null);
      setValidationReport(null);
      setRawAsrTranscript('');
      setEditableTranscript('');
      setLastAudioBlob(null);
      setLedgerFilter('ALL');
      setLedgerDatePreset('ALL');
      setLedgerCategoryFilter('ALL');
      setInsightsDatePreset('THIS_MONTH');
      setAskQueryInput('Aaj kitna kharch kiya?');

      setShowResetConfirm(false);
      setShowSettings(false);
      setStep('HOME');
      setResetSuccessMessage("Ledger reset successfully. You're ready to start fresh.");
    } catch (err: any) {
      setShowResetConfirm(false);
      setAppError({
        code: 'STORAGE_DELETE_FAILED',
        title: 'Failed to Reset Ledger',
        message: err?.message || 'An error occurred while clearing your local ledger storage.',
        recoverableAction: 'Please try again or check browser storage permissions.'
      });
    } finally {
      setIsResettingLedger(false);
    }
  }

  // Prepare a pre-filled Settlement / Repayment draft for a person and take user to INTERPRETATION review
  function handlePreparePersonSettlement(personName: string, netBalance: number) {
    if (netBalance === 0) return;
    const isReceivable = netBalance > 0;
    const amt = Math.abs(netBalance);
    const utterance = isReceivable
      ? `${personName} ne udhaar ke ₹${amt} wapas diye (Hisaab clear)`
      : `Maine ${personName} ka ₹${amt} udhaar chuka diya (Hisaab clear)`;

    setRawAsrTranscript('');
    setEditableTranscript(utterance);
    const res = runTransactionPipeline({
      originalTranscript: utterance,
      editedTranscript: utterance,
      locale,
      existingTransactions: transactions
    });
    setTranscriptRecord(res.transcriptRecord);
    setDrafts(res.drafts);
    setValidationReport(res.validation);
    setStep('INTERPRETATION');
  }

  // Stage F: Deterministic Financial Summaries
  const todayISO = getTodayISO();
  const ledgerOverview = useMemo(
    () => calculateLedgerOverview(transactions, todayISO),
    [transactions, todayISO]
  );

  const draftBatchSummary = useMemo(() => calculateFinancialSummary(drafts), [drafts]);

  const savedBatchSummary = useMemo(
    () => calculateFinancialSummary(lastSavedBatch),
    [lastSavedBatch]
  );
  const savedHeadline = useMemo(
    () => getBatchHeadlineMetric(savedBatchSummary),
    [savedBatchSummary]
  );

  // Filtered Ledger Transactions & Summary
  const filteredTransactions = useMemo(() => {
    const byDate = filterTransactionsByDatePreset(transactions, ledgerDatePreset, todayISO);
    return byDate.filter((t) => {
      if (ledgerFilter !== 'ALL' && t.type !== ledgerFilter) return false;
      if (ledgerCategoryFilter !== 'ALL' && t.category !== ledgerCategoryFilter) return false;
      return true;
    });
  }, [transactions, ledgerDatePreset, ledgerFilter, ledgerCategoryFilter, todayISO]);

  const filteredLedgerSummary = useMemo(
    () => calculateFinancialSummary(filteredTransactions),
    [filteredTransactions]
  );

  const distinctLedgerCategories = useMemo(() => {
    const set = new Set<string>();
    transactions.forEach((t) => set.add(t.category));
    return Array.from(set);
  }, [transactions]);

  // Insights Screen Calculations
  const insightsTransactions = useMemo(
    () => filterTransactionsByDatePreset(transactions, insightsDatePreset, todayISO),
    [transactions, insightsDatePreset, todayISO]
  );
  const insightsSummary = useMemo(
    () => calculateFinancialSummary(insightsTransactions),
    [insightsTransactions]
  );
  const expenseCategoryBreakdown = useMemo(
    () => calculateCategoryBreakdown(insightsTransactions, 'EXPENSE'),
    [insightsTransactions]
  );
  const incomeCategoryBreakdown = useMemo(
    () => calculateCategoryBreakdown(insightsTransactions, 'INCOME'),
    [insightsTransactions]
  );

  // Selected Person Relationship Detail
  const selectedPersonRel = useMemo(() => {
    if (!selectedPersonKey) return null;
    return (
      ledgerOverview.relationships.find((r) => r.personKey === selectedPersonKey) || null
    );
  }, [ledgerOverview.relationships, selectedPersonKey]);

  // Grounded Ask Bolohisab Answer
  const askAnswer = useMemo(
    () => answerBolohisabQuery(askQueryInput, transactions, todayISO),
    [askQueryInput, transactions, todayISO]
  );

  const canConfirmDrafts = useMemo(() => {
    return (
      drafts.length > 0 &&
      drafts.every((d) => typeof d.amount === 'number' && !isNaN(d.amount) && d.amount > 0)
    );
  }, [drafts]);

  const wasTranscriptEdited =
    rawAsrTranscript.trim().length > 0 &&
    rawAsrTranscript.replace(/\s+/g, ' ').trim() !==
      editableTranscript.replace(/\s+/g, ' ').trim();

  const globalCriticAlerts = useMemo(() => {
    if (!validationReport) return [];
    return validationReport.issues.filter(
      (iss) =>
        iss.code === 'UNACCOUNTED_AMOUNT' ||
        iss.code === 'POTENTIAL_MERGED_AMOUNTS' ||
        iss.code === 'DUPLICATE_TRANSACTION' ||
        iss.code === 'COUNT_MISMATCH' ||
        iss.code === 'ASR_SUSPICION' ||
        iss.code === 'RECONCILIATION_DISCREPANCY'
    );
  }, [validationReport]);

  return (
    <div className="min-h-dvh w-full bg-[#EAE4D7] flex flex-col items-center justify-start sm:justify-center sm:p-4">
      <div className="w-full max-w-[430px] min-h-dvh sm:min-h-[800px] sm:max-h-[880px] bg-[#F6F3EC] sm:rounded-[44px] sm:shadow-2xl sm:border-[10px] sm:border-[#171614] flex flex-col overflow-hidden relative">

        {/* PHONE STATUS BAR (Matches uploaded reference screenshot) */}
        <div className="h-8 px-6 pt-2 bg-[#F6F3EC] flex items-center justify-between text-[11px] font-semibold text-[#171614] select-none shrink-0">
          <span className="font-mono-num">19:04</span>
          <div className="w-20 h-4 bg-[#171614] rounded-full mx-auto" />
          <div className="flex items-center gap-1.5 font-mono-num">
            <span>5G</span>
            <span>94%</span>
          </div>
        </div>

        {/* TOP BAR (Hidden on ENTRY screen which has its own clean header matching the screenshot) */}
        {step !== 'ENTRY' && (
          <header className="px-3.5 py-2.5 bg-[#F6F3EC] border-b border-[#E2DCD0] flex items-center justify-between shrink-0 gap-2">
            <div className="flex items-center gap-2">
              {step !== 'HOME' && step !== 'LISTENING' ? (
                <button
                  type="button"
                  onClick={() => {
                    setAppError(null);
                    if (step === 'TX_DETAIL') setStep('LEDGER');
                    else if (step === 'PERSON_DETAIL') setStep('PEOPLE');
                    else if (step === 'INTERPRETATION') setStep('TRANSCRIPTION');
                    else setStep('HOME');
                  }}
                  aria-label="Go Back"
                  className="w-8 h-8 rounded-full bg-[#EDE8DF] hover:bg-[#E2DCD0] flex items-center justify-center text-[#171614] transition"
                >
                  <ArrowLeft className="w-4 h-4" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setStep('ENTRY')}
                  title="Open Welcome Screen"
                  className="w-8 h-8 rounded-xl bg-[#D84315] text-white flex items-center justify-center font-bold text-sm shadow-sm cursor-pointer"
                >
                  ₹
                </button>
              )}
              <div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setStep('ENTRY')}
                    className="font-bold text-sm tracking-tight text-[#171614] hover:text-[#D84315] cursor-pointer"
                  >
                    Bolohisab
                  </button>
                </div>
              </div>
            </div>

            <div className="flex items-center gap-1">
              {/* Ask Bolohisab Trigger */}
              <button
                type="button"
                data-testid="header-ask-btn"
                onClick={() => {
                  setAppError(null);
                  setStep('ASK');
                }}
                className={`px-2 py-1 rounded-lg text-[11px] font-bold flex items-center gap-1 border transition ${
                  step === 'ASK'
                    ? 'bg-[#171614] text-white border-[#171614]'
                    : 'bg-white text-[#171614] border-[#D5CFC2] hover:bg-[#EDE8DF]'
                }`}
                title="Ask Bolohisab"
              >
                <HelpCircle className="w-3.5 h-3.5 text-[#D84315]" />
                <span>Ask</span>
              </button>

              {/* Bahi Pill Simulator Trigger */}
              <button
                type="button"
                data-testid="header-widget-sim-btn"
                onClick={() => {
                  setAppError(null);
                  setStep('WIDGET_SIMULATOR');
                }}
                className={`px-2 py-1 rounded-lg text-[11px] font-bold flex items-center gap-1 border transition ${
                  step === 'WIDGET_SIMULATOR'
                    ? 'bg-[#D84315] text-white border-[#D84315]'
                    : 'bg-white text-[#171614] border-[#D5CFC2] hover:bg-[#EDE8DF]'
                }`}
                title="Bahi Pill Overlay Simulator"
              >
                <Layers className="w-3.5 h-3.5 text-[#D84315]" />
                <span>Pill</span>
              </button>

              {/* Speech Locale Toggle */}
              <div
                role="group"
                aria-label="Speech Recognition Language"
                className="flex items-center bg-[#EDE8DF] p-0.5 rounded-lg border border-[#D5CFC2] text-[10px] font-bold"
              >
                <button
                  type="button"
                  onClick={() => handleSelectDisplayLang('hinglish')}
                  className={`px-1.5 py-0.5 rounded transition ${
                    displayLang === 'hinglish' ? 'bg-white text-[#171614] shadow-xs' : 'text-[#5C574F]'
                  }`}
                >
                  Hinglish
                </button>
                <button
                  type="button"
                  onClick={() => handleSelectDisplayLang('hi')}
                  className={`px-1.5 py-0.5 rounded transition ${
                    displayLang === 'hi' ? 'bg-white text-[#171614] shadow-xs' : 'text-[#5C574F]'
                  }`}
                >
                  हिंदी
                </button>
                <button
                  type="button"
                  onClick={() => handleSelectDisplayLang('en')}
                  className={`px-1.5 py-0.5 rounded transition ${
                    displayLang === 'en' ? 'bg-white text-[#171614] shadow-xs' : 'text-[#5C574F]'
                  }`}
                >
                  EN
                </button>
              </div>

              <button
                type="button"
                onClick={() => setShowSettings((s) => !s)}
                aria-label="Speech Engine Settings"
                className={`w-7 h-7 rounded-lg border flex items-center justify-center transition ${
                  getStoredGeminiApiKey()
                    ? 'bg-[#E7F5EE] border-[#B8E2CD] text-[#157A4E]'
                    : 'bg-white border-[#D5CFC2] text-[#5C574F]'
                }`}
              >
                <Settings className="w-3.5 h-3.5" />
              </button>
            </div>
          </header>
        )}

        {/* OPTIONAL ENGINE SETTINGS DRAWER */}
        {showSettings && (
          <div className="bg-[#171614] text-[#F6F3EC] p-4 border-b border-[#2E2B26] space-y-2.5 text-xs shrink-0">
            <div className="flex items-center justify-between">
              <span className="font-bold text-[#E6A15C] uppercase tracking-wider flex items-center gap-1.5">
                <KeyRound className="w-3.5 h-3.5" />
                Speech & NLU Pipeline Settings
              </span>
              <button
                type="button"
                onClick={() => setShowSettings(false)}
                className="text-[#A8A298] hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="text-[11px] text-[#C4BDB2] leading-relaxed">
              <div>
                <strong>1. Native Browser STT:</strong>{' '}
                {webSpeechAvailable ? (
                  <span className="text-[#2ECC71] font-semibold">● Active ({locale})</span>
                ) : (
                  <span className="text-[#F59E0B] font-semibold">▲ Not built into this browser</span>
                )}
              </div>
              <div className="mt-0.5">
                <strong>2. 6-Stage Hinglish/Hindi Pipeline + Critic:</strong>{' '}
                <span className="text-[#2ECC71] font-semibold">● Active (Offline-ready)</span>
              </div>
              <div className="mt-0.5" data-testid="gemini-key-status">
                <strong>3. Optional Gemini Multimodal AI:</strong>{' '}
                {getStoredGeminiApiKey() ? (
                  <span className="text-[#2ECC71] font-semibold">● Key Configured</span>
                ) : (
                  <span className="text-[#F59E0B] font-semibold">
                    ○ Key Not Configured (Using Local 6-Stage NLU)
                  </span>
                )}
              </div>
            </div>
            <div className="pt-1">
              <label className="block text-[11px] text-[#A8A298] mb-1">
                Optional Gemini API Key (verified by deterministic Stage E Critic):
              </label>
              <div className="flex gap-1.5">
                <input
                  type="password"
                  value={geminiKeyInput}
                  onChange={(e) => setGeminiKeyInput(e.target.value)}
                  placeholder="AIzaSy... (Leave blank for local NLU)"
                  className="flex-1 px-2.5 py-1.5 rounded-lg bg-[#26231F] border border-[#3A352F] text-white text-xs focus:outline-none focus:border-[#D84315]"
                />
                <button
                  type="button"
                  onClick={() => {
                    setStoredGeminiApiKey(geminiKeyInput);
                    setShowSettings(false);
                  }}
                  className="px-3 py-1.5 rounded-lg bg-[#D84315] text-white font-bold text-xs"
                >
                  Save
                </button>
              </div>
            </div>

            {/* Discreet Demo Ledger Reset Action inside Settings */}
            <div className="pt-2.5 mt-2 border-t border-[#2E2B26] flex items-center justify-between gap-2">
              <div className="text-[11px] text-[#A8A298]">
                Local device Khata ({transactions.length}{' '}
                {transactions.length === 1 ? 'entry' : 'entries'})
              </div>
              <button
                type="button"
                data-testid="settings-reset-ledger-btn"
                onClick={() => setShowResetConfirm(true)}
                className="px-2.5 py-1.5 rounded-lg bg-[#26231F] hover:bg-[#3A201E] border border-[#4A2E2B] text-[#F59E98] font-bold text-[11px] flex items-center gap-1.5 transition cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Reset Ledger</span>
              </button>
            </div>
          </div>
        )}

        {/* RESET LEDGER CONFIRMATION MODAL */}
        {showResetConfirm && (
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="reset-ledger-dialog-title"
            data-testid="reset-ledger-dialog"
            className="absolute inset-0 z-50 bg-black/60 backdrop-blur-[1px] flex items-center justify-center p-5"
          >
            <div className="w-full max-w-[360px] rounded-2xl bg-[#F6F3EC] border-2 border-[#171614] p-4 shadow-xl space-y-3 text-[#171614]">
              <div className="flex items-center gap-2 text-[#B83227]">
                <AlertTriangle className="w-5 h-5 shrink-0" />
                <h2 id="reset-ledger-dialog-title" className="font-bold text-sm">
                  Reset your ledger?
                </h2>
              </div>
              <div className="text-xs text-[#4A463F] space-y-2 leading-relaxed">
                <p>
                  This will permanently delete all saved transactions and related financial ledger
                  balances stored locally on this device.
                </p>
                <p className="font-semibold text-[#B83227]">This action cannot be undone.</p>
              </div>
              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  data-testid="cancel-reset-ledger-btn"
                  disabled={isResettingLedger}
                  onClick={() => setShowResetConfirm(false)}
                  className="px-3.5 py-2 rounded-xl bg-white hover:bg-[#EDE8DF] border border-[#D5CFC2] text-[#171614] font-bold text-xs transition cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  data-testid="confirm-reset-ledger-btn"
                  disabled={isResettingLedger}
                  onClick={handleConfirmResetLedger}
                  className="px-3.5 py-2 rounded-xl bg-[#B83227] hover:bg-[#99251B] text-white font-bold text-xs transition cursor-pointer"
                >
                  {isResettingLedger ? 'Resetting...' : 'Reset Ledger'}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* RESET SUCCESS BANNER */}
        {resetSuccessMessage && (
          <div
            role="status"
            data-testid="reset-success-banner"
            className="mx-3.5 mt-3 p-3 rounded-2xl bg-[#E7F5EE] border-2 border-[#157A4E] text-[#171614] flex items-center justify-between gap-2 shrink-0 shadow-sm"
          >
            <div className="flex items-center gap-2 text-xs font-bold text-[#157A4E]">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{resetSuccessMessage}</span>
            </div>
            <button
              type="button"
              onClick={() => setResetSuccessMessage(null)}
              aria-label="Dismiss reset notice"
              className="text-[#157A4E] hover:opacity-75"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* EXPLICIT ERROR STATE BANNER */}
        {appError && (
          <div
            role="alert"
            data-testid="error-banner"
            className="mx-3.5 mt-3 p-3 rounded-2xl bg-[#FCECEB] border-2 border-[#B83227] text-[#171614] space-y-1 shrink-0 shadow-sm"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-bold text-[#B83227]">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{appError.title}</span>
              </div>
              <button
                type="button"
                onClick={() => setAppError(null)}
                aria-label="Dismiss error"
                className="text-[#B83227] hover:opacity-75"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-[#4A463F] leading-relaxed">{appError.message}</p>
            {appError.recoverableAction && (
              <p className="text-[11px] font-semibold text-[#B83227] pt-0.5">
                → {appError.recoverableAction}
              </p>
            )}
          </div>
        )}

        {/* MAIN STEP VIEWPORT */}
        <main className="flex-1 flex flex-col overflow-y-auto bh-scroll">

          {/* ===============================================================
              SCREEN 0: ENTRY / WELCOME HOME SCREEN (From Uploaded Design)
             =============================================================== */}
          {step === 'ENTRY' && (
            <div
              data-testid="entry-welcome-screen"
              className="flex-1 flex flex-col justify-between p-5 bg-[#F6F3EC]"
            >
              {/* Top Brand & Hinglish / हिंदी / EN Toggle */}
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-xl bg-[#D84315] text-white flex items-center justify-center font-bold text-base shadow-xs">
                    ₹
                  </div>
                  <span className="font-bold text-lg tracking-tight text-[#171614]">
                    Bolohisab
                  </span>
                </div>
                <div className="flex gap-1 bg-[#EDE8DF] p-1 rounded-xl text-xs font-semibold">
                  <button
                    type="button"
                    onClick={() => handleSelectDisplayLang('hinglish')}
                    className={`px-2.5 py-1 rounded-lg transition cursor-pointer ${
                      displayLang === 'hinglish'
                        ? 'bg-white text-[#171614] shadow-xs font-bold'
                        : 'text-[#5C574F]'
                    }`}
                  >
                    Hinglish
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSelectDisplayLang('hi')}
                    className={`px-2.5 py-1 rounded-lg transition cursor-pointer ${
                      displayLang === 'hi'
                        ? 'bg-white text-[#171614] shadow-xs font-bold'
                        : 'text-[#5C574F]'
                    }`}
                  >
                    हिंदी
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSelectDisplayLang('en')}
                    className={`px-2.5 py-1 rounded-lg transition cursor-pointer ${
                      displayLang === 'en'
                        ? 'bg-white text-[#171614] shadow-xs font-bold'
                        : 'text-[#5C574F]'
                    }`}
                  >
                    EN
                  </button>
                </div>
              </div>

              {/* Center Editorial Hero & Live Try Cards */}
              <div className="my-auto py-4">
                <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#FBE9E3] text-[#D84315] text-xs font-bold mb-3.5">
                  <span>● Voice-First Munim</span>
                </div>

                <h1 className="font-serif-ed text-[36px] leading-[1.12] text-[#171614] mb-3.5">
                  {displayLang === 'hi'
                    ? 'पैसे का हिसाब बोलें। बोलोहिसाब खुद लिख लेगा।'
                    : displayLang === 'en'
                    ? 'Speak what happened with your money. We record it.'
                    : 'Bolo kya kharch hua ya kis-se paise mile. Hisaab tayyar.'}
                </h1>

                <p className="text-[13px] text-[#5C574F] leading-relaxed mb-6">
                  No forms. No category dropdowns. No accounting jargon. Just speak naturally in
                  Hindi, Hinglish, or English.
                </p>

                {/* Live Interactive Voice Pill Examples */}
                <div className="space-y-2.5 mb-4">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-[#8C857B]">
                    TAP AN EXAMPLE TO TRY IMMEDIATELY:
                  </div>

                  <button
                    type="button"
                    data-testid="entry-example-1"
                    onClick={() => {
                      const sample = 'Aaj 500 rupaye petrol mein kharch hue.';
                      setRawAsrTranscript(sample);
                      setEditableTranscript(sample);
                      handleInterpretTranscript(sample);
                    }}
                    className="w-full text-left p-3.5 rounded-2xl bg-white border border-[#E2DCD0] hover:border-[#D84315] transition flex items-center justify-between group shadow-2xs cursor-pointer"
                  >
                    <div>
                      <div className="text-[13px] font-bold text-[#171614] italic">
                        "Aaj 500 rupaye petrol mein kharch hue"
                      </div>
                      <div className="text-xs text-[#B83227] font-semibold mt-0.5">
                        → −₹500 · Fuel / Petrol
                      </div>
                    </div>
                    <span className="text-xs text-[#D84315] font-bold group-hover:translate-x-0.5 transition">
                      Try →
                    </span>
                  </button>

                  <button
                    type="button"
                    data-testid="entry-example-2"
                    onClick={() => {
                      const sample = 'Ramesh se 2,000 rupaye mile.';
                      setRawAsrTranscript(sample);
                      setEditableTranscript(sample);
                      handleInterpretTranscript(sample);
                    }}
                    className="w-full text-left p-3.5 rounded-2xl bg-white border border-[#E2DCD0] hover:border-[#D84315] transition flex items-center justify-between group shadow-2xs cursor-pointer"
                  >
                    <div>
                      <div className="text-[13px] font-bold text-[#171614] italic">
                        "Ramesh se 2,000 rupaye mile"
                      </div>
                      <div className="text-xs text-[#157A4E] font-semibold mt-0.5">
                        → +₹2,000 · Payment from Ramesh
                      </div>
                    </div>
                    <span className="text-xs text-[#D84315] font-bold group-hover:translate-x-0.5 transition">
                      Try →
                    </span>
                  </button>

                  <button
                    type="button"
                    data-testid="entry-example-3"
                    onClick={() => {
                      const sample = 'Suresh ko 5,000 udhaar diye.';
                      setRawAsrTranscript(sample);
                      setEditableTranscript(sample);
                      handleInterpretTranscript(sample);
                    }}
                    className="w-full text-left p-3.5 rounded-2xl bg-white border border-[#E2DCD0] hover:border-[#D84315] transition flex items-center justify-between group shadow-2xs cursor-pointer"
                  >
                    <div>
                      <div className="text-[13px] font-bold text-[#171614] italic">
                        "Suresh ko 5,000 udhaar diye"
                      </div>
                      <div className="text-xs text-[#B4690E] font-semibold mt-0.5">
                        → ↗ ₹5,000 · Lena Hai (Suresh)
                      </div>
                    </div>
                    <span className="text-xs text-[#D84315] font-bold group-hover:translate-x-0.5 transition">
                      Try →
                    </span>
                  </button>
                </div>
              </div>

              {/* Primary CTA Button */}
              <div className="space-y-2.5 pt-2">
                <button
                  type="button"
                  data-testid="open-home-cta-btn"
                  onClick={() => setStep('HOME')}
                  className="w-full py-4 rounded-2xl bg-[#D84315] hover:bg-[#BF360C] text-white font-bold text-sm shadow-md transition flex items-center justify-center gap-2 cursor-pointer"
                >
                  <span>Bolo aur Shuru Karo (Open Home)</span>
                  <span>→</span>
                </button>
                <div className="text-center text-[11px] text-[#8C857B]">
                  Works offline · Private on your phone · Zero accounting forms
                </div>
              </div>
            </div>
          )}

          {/* ===============================================================
              SCREEN 1: HOME
             =============================================================== */}
          {step === 'HOME' && (
            <div className="flex-1 flex flex-col justify-between p-4 gap-3.5">
              {/* Today's Financial Pulse Strip */}
              <section className="bg-white rounded-2xl p-3.5 border border-[#E2DCD0] shadow-sm space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-[#5C574F]">
                    Aaj Ka Hisaab · Today ({todayISO})
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      data-testid="home-full-summary-btn"
                      onClick={() => setStep('INSIGHTS')}
                      className="text-[11px] font-bold text-[#D84315] hover:underline"
                    >
                      Full Summary →
                    </button>
                  </div>
                </div>
                <div className="grid grid-cols-3 gap-2 divide-x divide-[#EDE8DF]">
                  <div className="pr-1">
                    <div className="text-[10px] text-[#5C574F] font-medium">Aaya (Income)</div>
                    <div
                      data-testid="pulse-income"
                      className="font-mono-num font-bold text-sm text-[#157A4E]"
                    >
                      +{formatINR(ledgerOverview.todayIncome)}
                    </div>
                  </div>
                  <div className="px-2">
                    <div className="text-[10px] text-[#5C574F] font-medium">Gaya (Expense)</div>
                    <div
                      data-testid="pulse-expense"
                      className="font-mono-num font-bold text-sm text-[#B83227]"
                    >
                      −{formatINR(ledgerOverview.todayExpense)}
                    </div>
                  </div>
                  <div
                    className="pl-2 cursor-pointer"
                    onClick={() => setStep('PEOPLE')}
                  >
                    <div className="text-[10px] text-[#5C574F] font-medium">Lena Baaki</div>
                    <div
                      data-testid="pulse-lena"
                      className="font-mono-num font-bold text-sm text-[#B4690E]"
                    >
                      {formatINR(ledgerOverview.outstandingLena)}
                    </div>
                  </div>
                </div>
                <div className="pt-1.5 border-t border-[#F2EFE9] flex items-center justify-between text-[11px]">
                  <span className="text-[#5C574F] font-medium">
                    Net Cash Flow:{' '}
                    <strong
                      data-testid="pulse-net-cashflow"
                      className={`font-mono-num ${
                        ledgerOverview.todayNetCashFlow >= 0 ? 'text-[#157A4E]' : 'text-[#B83227]'
                      }`}
                    >
                      {formatSignedNetINR(ledgerOverview.todayNetCashFlow)}
                    </strong>
                  </span>
                  <button
                    type="button"
                    onClick={() => setStep('PEOPLE')}
                    className="text-[#4F46E5] font-mono-num font-bold hover:underline"
                  >
                    Dena Baaki: {formatINR(ledgerOverview.outstandingDena)}
                  </button>
                </div>
              </section>

              {/* Recent Recorded Entries */}
              <section className="space-y-2 my-auto">
                <div className="flex items-center justify-between px-1">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-[#5C574F]">
                    Recent Recorded Entries
                  </span>
                  <button
                    type="button"
                    onClick={() => setStep('LEDGER')}
                    className="text-xs font-bold text-[#171614] hover:text-[#D84315]"
                  >
                    Open Khata ({transactions.length}) →
                  </button>
                </div>

                {isLoadingDB ? (
                  <div className="bg-white rounded-2xl p-5 border border-[#E2DCD0] text-center text-xs text-[#8C857B]">
                    Loading your local Khata...
                  </div>
                ) : transactions.length === 0 ? (
                  <div
                    data-testid="empty-ledger-home"
                    className="bg-white rounded-2xl p-4 border border-dashed border-[#D5CFC2] text-center space-y-1.5"
                  >
                    <div className="text-xs font-bold text-[#171614]">
                      Your Khata is ready for your first voice entry
                    </div>
                    <p className="text-[11px] text-[#5C574F] leading-relaxed">
                      Tap the orange <strong>Bolo</strong> microphone below and speak single or multi-item narratives naturally—e.g.{' '}
                      <span className="italic font-semibold text-[#171614]">
                        "I took ₹4,000 from Mantu, returned ₹3,000, and now ₹1,000 remains."
                      </span>
                    </p>
                  </div>
                ) : (
                  <div className="space-y-2">
                    {transactions.slice(0, 3).map((tx) => {
                      const meta = getTypeMeta(tx.type);
                      return (
                        <button
                          key={tx.id}
                          type="button"
                          onClick={() => {
                            setSelectedTx({ ...tx });
                            setStep('TX_DETAIL');
                          }}
                          className="w-full text-left bg-white rounded-2xl p-3 border border-[#E2DCD0] hover:border-[#171614] transition flex items-center justify-between gap-2 shadow-xs"
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="text-xs font-bold text-[#171614] truncate">
                                {tx.category}
                                {tx.person ? ` · ${tx.person}` : ''}
                              </span>
                              <span
                                className={`text-[10px] px-1.5 py-0.5 rounded font-semibold ${meta.bg} ${meta.text}`}
                              >
                                {tx.paymentMethod}
                              </span>
                            </div>
                            <div className="text-[11px] text-[#5C574F] italic truncate mt-0.5">
                              "{tx.sourceClause || tx.spokenTranscript}"
                            </div>
                          </div>
                          <div className={`font-mono-num font-bold text-sm shrink-0 ${meta.text}`}>
                            {meta.sign}
                            {formatINR(tx.amount)}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </section>

              {/* DOMINANT VOICE CAPTURE DECK */}
              <section className="bg-[#171614] text-[#F6F3EC] rounded-[28px] p-4 shadow-xl border border-[#2E2B26] space-y-3.5">
                <div className="text-center space-y-0.5">
                  <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#26231F] text-[#E6A15C] text-[10px] font-bold uppercase tracking-wider">
                    <span>● Real Microphone Capture ({locale})</span>
                  </div>
                  <h2 className="text-base font-bold text-white">
                    Bolo kya kharch hua ya kis-se paise mile
                  </h2>
                  <p className="text-[11px] text-[#A8A298]">
                    Speak naturally in Hindi, Hinglish, or English
                  </p>
                </div>

                <div className="flex items-center justify-center gap-5 py-1">
                  <button
                    type="button"
                    onClick={() => setStep('ASK')}
                    className="w-11 h-11 rounded-full bg-[#26231F] hover:bg-[#332F2A] text-[#E6A15C] flex flex-col items-center justify-center text-[10px] font-bold border border-[#3A352F]"
                    title="Ask Bolohisab"
                  >
                    <span>?</span>
                    <span className="text-[8px]">Ask</span>
                  </button>

                  <button
                    type="button"
                    data-testid="start-mic-btn"
                    onClick={() => handleStartListening(false)}
                    className="w-20 h-20 rounded-full bg-[#D84315] hover:bg-[#E64A19] active:scale-95 transition text-white flex flex-col items-center justify-center shadow-2xl ring-8 ring-[#D84315]/20 cursor-pointer"
                  >
                    <Mic className="w-7 h-7 mb-0.5" />
                    <span className="text-[10px] font-bold uppercase tracking-wider">Bolo</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setStep('WIDGET_SIMULATOR')}
                    className="w-11 h-11 rounded-full bg-[#26231F] hover:bg-[#332F2A] text-[#C4BDB2] hover:text-white flex flex-col items-center justify-center text-[10px] font-bold border border-[#3A352F]"
                    title="Bahi Pill Simulator"
                  >
                    <Layers className="w-3.5 h-3.5" />
                    <span className="text-[8px] mt-0.5">Pill</span>
                  </button>
                </div>

                <div className="flex items-center justify-between pt-2 border-t border-[#2E2B26] text-[11px] text-[#A8A298]">
                  <button
                    type="button"
                    data-testid="manual-transcript-fallback-btn"
                    onClick={() => {
                      setAppError(null);
                      setRawAsrTranscript('');
                      setEditableTranscript('');
                      setStep('TRANSCRIPTION');
                    }}
                    className="hover:text-white underline font-medium"
                  >
                    Or type/paste transcript →
                  </button>
                  <span>Explicit confirmation required</span>
                </div>
              </section>
            </div>
          )}

          {/* ===============================================================
              SCREEN 2: LISTENING
             =============================================================== */}
          {step === 'LISTENING' && (
            <div className="flex-1 flex flex-col justify-between bg-[#171614] text-[#F6F3EC] p-5">
              <div className="flex items-center justify-between">
                <button
                  type="button"
                  onClick={handleCancelListening}
                  className="px-3 py-1.5 rounded-full bg-[#26231F] text-xs font-semibold text-[#C4BDB2] hover:text-white"
                >
                  ✕ Cancel
                </button>
                <div className="flex items-center gap-2">
                  <span className="w-2.5 h-2.5 rounded-full bg-[#D84315] animate-ping" />
                  <span className="font-mono-num text-xs font-bold text-[#FBE9E3]">
                    {micStatus === 'REQUESTING_MIC'
                      ? 'REQUESTING MIC...'
                      : `LISTENING · 0:${String(elapsedSeconds).padStart(2, '0')}`}
                  </span>
                </div>
                <span className="text-[11px] font-bold px-2 py-0.5 rounded bg-[#26231F] text-[#E6A15C]">
                  {locale}
                </span>
              </div>

              <div className="my-auto text-center space-y-4 px-2">
                <div className="text-xs uppercase tracking-widest text-[#8C857B] font-bold">
                  {micStatus === 'REQUESTING_MIC'
                    ? 'Please allow microphone access in your browser...'
                    : isVoiceQueryMode
                    ? 'Ask Bolohisab — Speak your question'
                    : 'Bolohisab sun raha hai — Speak now'}
                </div>

                <div
                  data-testid="live-transcript-display"
                  className="min-h-[84px] flex items-center justify-center p-3 rounded-2xl bg-[#221F1B] border border-[#332F2A]"
                >
                  {rawAsrTranscript ? (
                    <p className="text-lg font-bold text-white leading-snug">
                      "{rawAsrTranscript}"
                    </p>
                  ) : (
                    <p className="text-xs text-[#8C857B] italic">
                      {isVoiceQueryMode
                        ? 'Try asking: "Mantu ko kitne paise dene hain?" or "Aaj kitna kharch kiya?"'
                        : 'Try saying: "I took ₹4,000 from Mantu, returned ₹3,000, and now ₹1,000 remains."'}
                    </p>
                  )}
                </div>

                <div className="h-20 flex items-center justify-center gap-1.5 py-2">
                  {waveBars.map((heightPct, idx) => (
                    <div
                      key={idx}
                      className="w-1.5 rounded-full bg-[#D84315] transition-all duration-75"
                      style={{ height: `${heightPct}%` }}
                    />
                  ))}
                </div>
              </div>

              <div className="space-y-3">
                <div className="flex items-center justify-center">
                  <div className="relative w-20 h-20 flex items-center justify-center">
                    {micStatus === 'LISTENING' && (
                      <>
                        <div className="mic-ripple" />
                        <div className="mic-ripple mic-ripple-delay" />
                      </>
                    )}
                    <button
                      type="button"
                      data-testid="stop-mic-btn"
                      onClick={handleStopListening}
                      className="relative z-10 w-20 h-20 rounded-full bg-[#D84315] hover:bg-[#E64A19] text-white flex flex-col items-center justify-center shadow-2xl cursor-pointer"
                    >
                      <Check className="w-7 h-7" />
                      <span className="text-[10px] font-bold uppercase mt-0.5">Done</span>
                    </button>
                  </div>
                </div>
                <p className="text-center text-[11px] text-[#A8A298]">
                  Tap <strong>Done (✓)</strong> when you finish speaking
                </p>
              </div>
            </div>
          )}

          {/* ===============================================================
              SCREEN 3: TRANSCRIPTION REVIEW
             =============================================================== */}
          {step === 'TRANSCRIPTION' && (
            <div className="flex-1 flex flex-col justify-between p-4 gap-4">
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold uppercase tracking-wider text-[#5C574F]">
                    Step 1 of 2 · What Bolohisab Heard
                  </span>
                  <button
                    type="button"
                    onClick={() => handleStartListening(false)}
                    className="inline-flex items-center gap-1 text-xs font-bold text-[#D84315] hover:underline"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    Speak Again
                  </button>
                </div>

                {audioObjectUrl && (
                  <div className="bg-white rounded-xl p-2.5 border border-[#E2DCD0] flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-[#171614]">
                      <Volume2 className="w-4 h-4 text-[#D84315]" />
                      <span>Recorded Voice Clip</span>
                    </div>
                    <audio controls src={audioObjectUrl} className="h-8 max-w-[210px]" />
                  </div>
                )}

                {wasTranscriptEdited && (
                  <div
                    data-testid="raw-asr-preserved-banner"
                    className="px-3 py-2 rounded-xl bg-[#EDE8DF] border border-[#D5CFC2] text-[11px] space-y-1"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-bold uppercase tracking-wider text-[#5C574F]">
                        Original ASR Transcript (Preserved)
                      </span>
                      <button
                        type="button"
                        onClick={() => setEditableTranscript(rawAsrTranscript)}
                        className="font-bold text-[#D84315] hover:underline"
                      >
                        Restore Original
                      </button>
                    </div>
                    <p className="italic text-[#4A463F]">"{rawAsrTranscript}"</p>
                  </div>
                )}

                <div className="bg-white rounded-2xl p-4 border-2 border-[#171614] shadow-sm space-y-2">
                  <div className="flex items-center justify-between">
                    <label
                      htmlFor="transcript-textarea"
                      className="block text-[11px] font-bold uppercase tracking-wider text-[#8C857B]"
                    >
                      {wasTranscriptEdited
                        ? 'Corrected Transcript (Used for Extraction):'
                        : 'Spoken Transcript (Edit if ASR misheard any word):'}
                    </label>
                    {wasTranscriptEdited && (
                      <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-[#FEF4E6] text-[#B4690E]">
                        Edited
                      </span>
                    )}
                  </div>
                  <textarea
                    id="transcript-textarea"
                    data-testid="transcript-textarea"
                    rows={4}
                    value={editableTranscript}
                    onChange={(e) => setEditableTranscript(e.target.value)}
                    placeholder="e.g. I took ₹4,000 from Mantu, returned ₹3,000, and now ₹1,000 remains."
                    className="w-full text-base font-bold text-[#171614] bg-transparent focus:outline-none resize-none leading-snug"
                  />
                </div>

                <div className="bg-[#EDE8DF] rounded-2xl p-3 text-xs text-[#4A463F] leading-relaxed">
                  <strong>Narrative & Reconciliation Ready:</strong> Understands multi-item expenses, borrowing/lending, partial repayments, balance assertions (<em>"now ₹1,000 remains"</em>), and historical settlements (<em>"Hisab clear kar diya"</em>).
                </div>
              </div>

              <div className="space-y-2 pt-2">
                <button
                  type="button"
                  data-testid="interpret-btn"
                  disabled={isInterpreting}
                  onClick={() => handleInterpretTranscript()}
                  className="w-full py-3.5 rounded-2xl bg-[#D84315] hover:bg-[#BF360C] disabled:opacity-50 text-white font-bold text-sm shadow-md transition flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Sparkles className="w-4 h-4" />
                  <span>
                    {isInterpreting ? 'Segmenting & Reconciling...' : 'Interpret Transaction →'}
                  </span>
                </button>
              </div>
            </div>
          )}

          {/* ===============================================================
              SCREEN 4: TRANSACTION INTERPRETATION (Review + Reconciliation + Confirm)
             =============================================================== */}
          {step === 'INTERPRETATION' && (
            <div className="flex-1 flex flex-col justify-between p-4 gap-4">
              <div className="space-y-3">
                <div className="px-3 py-2 rounded-xl bg-[#EDE8DF] space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-xs italic text-[#171614] truncate">
                      "{editableTranscript}"
                    </div>
                    <button
                      type="button"
                      onClick={() => setStep('TRANSCRIPTION')}
                      className="text-[11px] font-bold text-[#D84315] shrink-0 hover:underline"
                    >
                      Edit Speech
                    </button>
                  </div>
                  {wasTranscriptEdited && (
                    <div className="text-[10px] text-[#5C574F] truncate">
                      Raw ASR: "{rawAsrTranscript}"
                    </div>
                  )}
                </div>

                <div className="flex items-center justify-between px-1">
                  <span className="text-xs font-bold uppercase tracking-wider text-[#5C574F]">
                    Bolohisab Understood ({drafts.length} {drafts.length === 1 ? 'Entry' : 'Entries'})
                  </span>
                  <span className="text-[10px] font-mono-num font-semibold px-2 py-0.5 rounded bg-white border border-[#E2DCD0] text-[#5C574F]">
                    {parseEngineUsed === 'GEMINI_AI'
                      ? 'Gemini AI + Critic'
                      : '6-Stage Hinglish NLU'}
                  </span>
                </div>

                {/* RECONCILIATION ASSERTION CARDS (e.g. "now ₹1,000 remains" or "Hisab clear kar diya") */}
                {validationReport &&
                  validationReport.reconciliationAssertions &&
                  validationReport.reconciliationAssertions.length > 0 && (
                    <div
                      data-testid="reconciliation-assertions-list"
                      className="space-y-2"
                    >
                      {validationReport.reconciliationAssertions.map((ra, rIdx) => {
                        const isVerified =
                          ra.status === 'VERIFIED' || ra.status === 'HISTORICAL_SETTLEMENT';
                        return (
                          <div
                            key={rIdx}
                            data-testid={`reconciliation-card-${rIdx}`}
                            className={`p-3 rounded-2xl border-2 text-xs space-y-1 ${
                              isVerified
                                ? 'bg-[#E7F5EE] border-[#B8E2CD] text-[#171614]'
                                : 'bg-[#FEF4E6] border-[#F5D6A7] text-[#171614]'
                            }`}
                          >
                            <div className="flex items-center justify-between">
                              <span
                                className={`text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded ${
                                  isVerified
                                    ? 'bg-[#157A4E] text-white'
                                    : 'bg-[#B4690E] text-white'
                                }`}
                              >
                                {ra.status === 'VERIFIED'
                                  ? 'Balance Assertion Verified ✓'
                                  : ra.status === 'HISTORICAL_SETTLEMENT'
                                  ? 'Historical Khata Settlement ✓'
                                  : 'Reconciliation Discrepancy ⚠'}
                              </span>
                              {ra.assertedBalance !== null && (
                                <span className="font-mono-num font-bold text-xs">
                                  Remaining: {formatINR(ra.assertedBalance)}
                                </span>
                              )}
                            </div>
                            <p className="text-xs leading-relaxed font-medium">{ra.message}</p>
                          </div>
                        );
                      })}
                    </div>
                  )}

                {/* STAGE E: VALIDATION CRITIC WARNING BANNER */}
                {globalCriticAlerts.length > 0 && (
                  <div
                    data-testid="validation-critic-banner"
                    className="p-3 rounded-2xl bg-[#FEF4E6] border-2 border-[#F5D6A7] text-[#171614] space-y-2"
                  >
                    <div className="flex items-center gap-1.5 text-xs font-bold text-[#B4690E]">
                      <AlertTriangle className="w-4 h-4 shrink-0" />
                      <span>Please Review Extraction Alert</span>
                    </div>
                    <ul className="space-y-1 text-xs text-[#4A463F] list-disc pl-4">
                      {globalCriticAlerts.map((iss, idx) => (
                        <li key={idx}>{iss.message}</li>
                      ))}
                    </ul>
                    {validationReport && validationReport.unaccountedAmounts.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {validationReport.unaccountedAmounts.map((amt, i) => (
                          <button
                            key={`${amt}-${i}`}
                            type="button"
                            onClick={() => handleAddDraftSplit(amt)}
                            className="px-2.5 py-1 rounded-lg bg-[#B4690E] text-white text-[11px] font-bold hover:opacity-90"
                          >
                            + Add Missing ₹{amt.toLocaleString('en-IN')} Entry
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {/* Editable Cards for Every Extracted Transaction */}
                <div className="space-y-3" data-testid="interpreted-drafts-list">
                  {drafts.map((draft, index) => {
                    const meta = getTypeMeta(draft.type);
                    const confBadge = getConfidenceBadge(draft.confidence);
                    const availableCategories = CATEGORIES_BY_TYPE[draft.type];
                    const needsTypeConfirm = draft.fieldsRequiringConfirmation.includes('type');
                    const needsAmtConfirm = draft.fieldsRequiringConfirmation.includes('amount');
                    const needsPersonConfirm = draft.fieldsRequiringConfirmation.includes('person');
                    const needsDateConfirm = draft.fieldsRequiringConfirmation.includes('dateISO');

                    return (
                      <div
                        key={draft.id}
                        data-testid={`draft-card-${index}`}
                        className={`bg-white rounded-2xl p-3.5 border-2 ${
                          draft.validationError
                            ? 'border-[#B83227]'
                            : draft.confidence !== 'HIGH'
                            ? 'border-[#F5D6A7]'
                            : meta.border
                        } shadow-sm space-y-2.5`}
                      >
                        <div className="flex items-center justify-between gap-1.5 flex-wrap">
                          <span
                            className={`text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-md ${meta.bg} ${meta.text}`}
                          >
                            Entry #{index + 1} · {meta.shortLabel}
                          </span>
                          <div className="flex items-center gap-1.5">
                            <span
                              data-testid={`draft-${index}-confidence`}
                              className={`text-[10px] font-bold px-2 py-0.5 rounded-md border ${confBadge.cls}`}
                            >
                              {confBadge.label}
                            </span>
                            <button
                              type="button"
                              onClick={() => handleSplitExistingDraft(draft)}
                              title="Split this entry into two"
                              className="text-[10px] px-1.5 py-0.5 rounded bg-[#EDE8DF] hover:bg-[#E2DCD0] text-[#171614] font-semibold inline-flex items-center gap-0.5"
                            >
                              <Scissors className="w-2.5 h-2.5" /> Split
                            </button>
                            {drafts.length > 1 && (
                              <button
                                type="button"
                                onClick={() => handleRemoveDraft(draft.id)}
                                className="text-xs text-[#B83227] hover:underline font-semibold flex items-center gap-0.5"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </div>

                        {draft.sourceClause && (
                          <div className="text-[11px] text-[#5C574F] bg-[#F6F3EC] px-2.5 py-1 rounded-lg italic truncate">
                            Phrase: "{draft.sourceClause}"
                          </div>
                        )}

                        {draft.validationError && (
                          <div className="p-2 rounded-xl bg-[#FCECEB] text-[#B83227] text-xs font-semibold">
                            ⚠ {draft.validationError}
                          </div>
                        )}
                        {!draft.validationError && draft.validationWarnings.length > 0 && (
                          <div
                            data-testid={`draft-${index}-warnings`}
                            className="p-2 rounded-xl bg-[#FEF4E6] border border-[#F5D6A7] text-[#8A4F08] text-[11px] font-medium space-y-0.5"
                          >
                            {draft.validationWarnings.map((w, wIdx) => (
                              <div key={wIdx}>• {w}</div>
                            ))}
                          </div>
                        )}

                        {/* 1. Transaction Direction / Type Selector */}
                        <div>
                          <label className="block text-[10px] font-bold uppercase text-[#5C574F] mb-1">
                            Direction / Type{' '}
                            {needsTypeConfirm && <span className="text-[#B4690E]">● Confirm</span>}
                          </label>
                          <div className="grid grid-cols-4 gap-1">
                            {ALL_TRANSACTION_TYPES.slice(0, 4).map((t) => {
                              const active = draft.type === t.id;
                              return (
                                <button
                                  key={t.id}
                                  type="button"
                                  data-testid={`draft-${index}-type-${t.id}`}
                                  onClick={() => updateDraftField(draft.id, 'type', t.id)}
                                  className={`py-1.5 rounded-lg text-[11px] font-bold border transition ${
                                    active
                                      ? 'bg-[#171614] text-white border-[#171614]'
                                      : needsTypeConfirm
                                      ? 'bg-[#FEF4E6] text-[#171614] border-[#F5D6A7]'
                                      : 'bg-[#F6F3EC] text-[#5C574F] border-[#E2DCD0]'
                                  }`}
                                >
                                  {t.pillLabel}
                                </button>
                              );
                            })}
                          </div>
                          <div className="grid grid-cols-3 gap-1 mt-1">
                            {ALL_TRANSACTION_TYPES.slice(4).map((t) => {
                              const active = draft.type === t.id;
                              return (
                                <button
                                  key={t.id}
                                  type="button"
                                  data-testid={`draft-${index}-type-${t.id}`}
                                  onClick={() => updateDraftField(draft.id, 'type', t.id)}
                                  className={`py-1 rounded-lg text-[10px] font-bold border transition ${
                                    active
                                      ? 'bg-[#171614] text-white border-[#171614]'
                                      : 'bg-[#F6F3EC] text-[#5C574F] border-[#E2DCD0]'
                                  }`}
                                >
                                  {t.pillLabel}
                                </button>
                              );
                            })}
                          </div>
                        </div>

                        {/* 2. Amount (₹) & Category Row */}
                        <div className="grid grid-cols-2 gap-2.5">
                          <div>
                            <label className="block text-[10px] font-bold uppercase text-[#5C574F] mb-1">
                              Amount (₹) *{' '}
                              {needsAmtConfirm && <span className="text-[#B83227]">● Check</span>}
                            </label>
                            <input
                              type="number"
                              min="1"
                              step="any"
                              data-testid={`draft-${index}-amount-input`}
                              value={draft.amount === null ? '' : draft.amount}
                              onChange={(e) => {
                                const val =
                                  e.target.value === '' ? null : parseFloat(e.target.value);
                                updateDraftField(draft.id, 'amount', val);
                              }}
                              placeholder="Enter ₹"
                              className={`w-full px-3 py-2 rounded-xl bg-[#F6F3EC] border font-mono-num font-bold text-base text-[#171614] focus:outline-none focus:border-[#D84315] ${
                                needsAmtConfirm
                                  ? 'border-2 border-[#D84315] bg-[#FEF4E6]'
                                  : 'border-[#D5CFC2]'
                              }`}
                            />
                          </div>

                          <div>
                            <label className="block text-[10px] font-bold uppercase text-[#5C574F] mb-1">
                              Category
                            </label>
                            <select
                              data-testid={`draft-${index}-category-select`}
                              value={draft.category}
                              onChange={(e) =>
                                updateDraftField(draft.id, 'category', e.target.value)
                              }
                              className="w-full px-2.5 py-2.5 rounded-xl bg-[#F6F3EC] border border-[#D5CFC2] text-xs font-bold text-[#171614] focus:outline-none focus:border-[#D84315]"
                            >
                              {availableCategories.map((cat) => (
                                <option key={cat} value={cat}>
                                  {cat}
                                </option>
                              ))}
                            </select>
                          </div>
                        </div>

                        {/* 3. Person Name, Date & Payment Method Row */}
                        <div className="grid grid-cols-3 gap-2">
                          <div>
                            <label className="block text-[10px] font-bold uppercase text-[#5C574F] mb-1">
                              Party{' '}
                              {needsPersonConfirm && <span className="text-[#B4690E]">● Add</span>}
                            </label>
                            <input
                              type="text"
                              data-testid={`draft-${index}-person-input`}
                              value={draft.person || ''}
                              onChange={(e) =>
                                updateDraftField(draft.id, 'person', e.target.value || null)
                              }
                              placeholder={needsPersonConfirm ? 'Who?' : 'Optional'}
                              className={`w-full px-2.5 py-1.5 rounded-xl bg-[#F6F3EC] border text-xs font-semibold text-[#171614] ${
                                needsPersonConfirm
                                  ? 'border-2 border-[#B4690E] bg-[#FEF4E6]'
                                  : 'border-[#D5CFC2]'
                              }`}
                            />
                          </div>

                          <div>
                            <label className="block text-[10px] font-bold uppercase text-[#5C574F] mb-1">
                              Date {needsDateConfirm && <span className="text-[#B4690E]">●</span>}
                            </label>
                            <input
                              type="date"
                              data-testid={`draft-${index}-date-input`}
                              value={draft.dateISO}
                              onChange={(e) =>
                                updateDraftField(draft.id, 'dateISO', e.target.value)
                              }
                              className={`w-full px-2 py-1.5 rounded-xl bg-[#F6F3EC] border text-xs font-mono-num text-[#171614] ${
                                needsDateConfirm
                                  ? 'border-2 border-[#B4690E] bg-[#FEF4E6]'
                                  : 'border-[#D5CFC2]'
                              }`}
                            />
                          </div>

                          <div>
                            <label className="block text-[10px] font-bold uppercase text-[#5C574F] mb-1">
                              Mode
                            </label>
                            <select
                              data-testid={`draft-${index}-method-select`}
                              value={draft.paymentMethod}
                              onChange={(e) =>
                                updateDraftField(
                                  draft.id,
                                  'paymentMethod',
                                  e.target.value as PaymentMethod
                                )
                              }
                              className="w-full px-2 py-1.5 rounded-xl bg-[#F6F3EC] border border-[#D5CFC2] text-xs font-semibold text-[#171614]"
                            >
                              {(['Cash', 'UPI', 'Bank', 'Credit'] as PaymentMethod[]).map((m) => (
                                <option key={m} value={m}>
                                  {m}
                                </option>
                              ))}
                            </select>
                          </div>
                        </div>

                        {/* 4. Note Field */}
                        <div>
                          <label className="block text-[10px] font-bold uppercase text-[#5C574F] mb-1">
                            Note / Description
                          </label>
                          <input
                            type="text"
                            data-testid={`draft-${index}-note-input`}
                            value={draft.note}
                            onChange={(e) => updateDraftField(draft.id, 'note', e.target.value)}
                            className="w-full px-2.5 py-1.5 rounded-xl bg-[#F6F3EC] border border-[#D5CFC2] text-xs text-[#171614]"
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>

                <button
                  type="button"
                  onClick={() => handleAddDraftSplit(null)}
                  className="w-full py-2 rounded-xl border border-dashed border-[#8C857B] text-xs font-bold text-[#5C574F] hover:text-[#171614] hover:border-[#171614] flex items-center justify-center gap-1 transition"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add Another Split Entry</span>
                </button>
              </div>

              {/* STAGE F: PRE-SAVE ACCOUNTING BREAKDOWN & EXPLICIT CONFIRMATION */}
              <div className="space-y-2.5 pt-2.5 border-t border-[#E2DCD0]">
                {draftBatchSummary.entryCount > 0 && (
                  <div
                    data-testid="review-accounting-summary"
                    className="bg-white rounded-2xl p-3 border border-[#E2DCD0] text-xs space-y-1.5"
                  >
                    <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-[#5C574F]">
                      <span>Accounting Preview ({draftBatchSummary.entryCount} items)</span>
                      {(draftBatchSummary.totalIncome > 0 ||
                        draftBatchSummary.totalExpense > 0) && (
                        <span
                          data-testid="review-net-cashflow"
                          className={`font-mono-num ${
                            draftBatchSummary.netCashFlow >= 0
                              ? 'text-[#157A4E]'
                              : 'text-[#B83227]'
                          }`}
                        >
                          Net Cash Flow: {formatSignedNetINR(draftBatchSummary.netCashFlow)}
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-[#4A463F]">
                      {draftBatchSummary.totalIncome > 0 && (
                        <span>
                          Income:{' '}
                          <strong className="font-mono-num text-[#157A4E]">
                            +{formatINR(draftBatchSummary.totalIncome)}
                          </strong>
                        </span>
                      )}
                      {draftBatchSummary.totalExpense > 0 && (
                        <span>
                          Expenses:{' '}
                          <strong className="font-mono-num text-[#B83227]">
                            −{formatINR(draftBatchSummary.totalExpense)}
                          </strong>
                        </span>
                      )}
                      {draftBatchSummary.receivablesCreated > 0 && (
                        <span>
                          Lent (Lena):{' '}
                          <strong className="font-mono-num text-[#B4690E]">
                            {formatINR(draftBatchSummary.receivablesCreated)}
                          </strong>
                        </span>
                      )}
                      {draftBatchSummary.repaymentsReceived > 0 && (
                        <span>
                          Recovered:{' '}
                          <strong className="font-mono-num text-[#157A4E]">
                            +{formatINR(draftBatchSummary.repaymentsReceived)}
                          </strong>
                        </span>
                      )}
                      {draftBatchSummary.payablesCreated > 0 && (
                        <span>
                          Borrowed (Dena):{' '}
                          <strong className="font-mono-num text-[#4F46E5]">
                            {formatINR(draftBatchSummary.payablesCreated)}
                          </strong>
                        </span>
                      )}
                      {draftBatchSummary.repaymentsMade > 0 && (
                        <span>
                          Debt Repaid:{' '}
                          <strong className="font-mono-num text-[#4F46E5]">
                            −{formatINR(draftBatchSummary.repaymentsMade)}
                          </strong>
                        </span>
                      )}
                      {draftBatchSummary.netPayablesChange > 0 &&
                        draftBatchSummary.repaymentsMade > 0 && (
                          <span>
                            Remaining Payable:{' '}
                            <strong
                              data-testid="review-remaining-payable"
                              className="font-mono-num text-[#4F46E5]"
                            >
                              {formatINR(draftBatchSummary.netPayablesChange)}
                            </strong>
                          </span>
                        )}
                      {draftBatchSummary.netReceivablesChange > 0 &&
                        draftBatchSummary.repaymentsReceived > 0 && (
                          <span>
                            Remaining Receivable:{' '}
                            <strong
                              data-testid="review-remaining-receivable"
                              className="font-mono-num text-[#B4690E]"
                            >
                              {formatINR(draftBatchSummary.netReceivablesChange)}
                            </strong>
                          </span>
                        )}
                      {draftBatchSummary.totalTransfers > 0 && (
                        <span>
                          Transfers:{' '}
                          <strong className="font-mono-num text-[#171614]">
                            {formatINR(draftBatchSummary.totalTransfers)}
                          </strong>
                        </span>
                      )}
                    </div>
                  </div>
                )}

                <button
                  type="button"
                  data-testid="confirm-save-btn"
                  disabled={isSaving || !canConfirmDrafts}
                  onClick={handleConfirmAndSave}
                  className="w-full py-3.5 rounded-2xl bg-[#157A4E] hover:bg-[#11633F] disabled:opacity-50 text-white font-bold text-sm shadow-lg transition flex items-center justify-center gap-2 cursor-pointer"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>
                    {isSaving
                      ? 'Saving to Khata...'
                      : `Confirm & Save ${drafts.length} ${drafts.length === 1 ? 'Entry' : 'Entries'}`}
                  </span>
                </button>
              </div>
            </div>
          )}

          {/* ===============================================================
              SCREEN 5: SAVED RECEIPT STATE
             =============================================================== */}
          {step === 'SAVED' && (
            <div className="flex-1 flex flex-col justify-between p-5 text-center">
              <div className="my-auto space-y-4">
                <div className="w-14 h-14 rounded-full bg-[#157A4E] text-white flex items-center justify-center mx-auto shadow-lg ring-8 ring-[#E7F5EE]">
                  <Check className="w-7 h-7" />
                </div>

                <div>
                  <div
                    data-testid="saved-headline-label"
                    className="text-[11px] font-bold uppercase tracking-widest text-[#5C574F]"
                  >
                    {savedHeadline.label}
                  </div>
                  <h2
                    data-testid="saved-total-amount"
                    className={`font-mono-num text-3xl font-bold mt-1 ${
                      savedHeadline.tone === 'positive'
                        ? 'text-[#157A4E]'
                        : savedHeadline.tone === 'negative'
                        ? 'text-[#B83227]'
                        : savedHeadline.tone === 'amber'
                        ? 'text-[#B4690E]'
                        : savedHeadline.tone === 'indigo'
                        ? 'text-[#4F46E5]'
                        : 'text-[#171614]'
                    }`}
                  >
                    {savedHeadline.formattedValue}
                  </h2>
                  <div className="text-xs font-semibold text-[#5C574F] mt-0.5">
                    {savedHeadline.subtext}
                  </div>
                  <p className="text-[11px] text-[#8C857B] italic mt-1 line-clamp-2">
                    "{lastSavedBatch[0]?.spokenTranscript}"
                  </p>
                </div>

                <div
                  data-testid="saved-accounting-grid"
                  className="bg-white rounded-2xl p-3.5 border border-[#E2DCD0] text-left space-y-1.5 shadow-xs text-xs"
                >
                  {savedBatchSummary.totalIncome > 0 && (
                    <div className="flex justify-between">
                      <span className="text-[#5C574F]">Total Income</span>
                      <span
                        data-testid="saved-total-income"
                        className="font-mono-num font-bold text-[#157A4E]"
                      >
                        +{formatINR(savedBatchSummary.totalIncome)}
                      </span>
                    </div>
                  )}
                  {savedBatchSummary.totalExpense > 0 && (
                    <div className="flex justify-between">
                      <span className="text-[#5C574F]">Total Expenses</span>
                      <span
                        data-testid="saved-total-expense"
                        className="font-mono-num font-bold text-[#B83227]"
                      >
                        −{formatINR(savedBatchSummary.totalExpense)}
                      </span>
                    </div>
                  )}
                  {savedBatchSummary.totalIncome > 0 && savedBatchSummary.totalExpense > 0 && (
                    <div className="flex justify-between pt-1 border-t border-[#F2EFE9]">
                      <span className="font-bold text-[#171614]">
                        Net Cash Flow (Income − Expenses)
                      </span>
                      <span
                        data-testid="saved-net-cashflow"
                        className={`font-mono-num font-bold ${
                          savedBatchSummary.netCashFlow >= 0 ? 'text-[#157A4E]' : 'text-[#B83227]'
                        }`}
                      >
                        {formatSignedNetINR(savedBatchSummary.netCashFlow)}
                      </span>
                    </div>
                  )}
                  {savedBatchSummary.receivablesCreated > 0 && (
                    <div className="flex justify-between">
                      <span className="text-[#5C574F]">Money Lent (Receivable · Lena Hai)</span>
                      <span className="font-mono-num font-bold text-[#B4690E]">
                        ↗ {formatINR(savedBatchSummary.receivablesCreated)}
                      </span>
                    </div>
                  )}
                  {savedBatchSummary.repaymentsReceived > 0 && (
                    <div className="flex justify-between">
                      <span className="text-[#5C574F]">Repayment Received (Recovery)</span>
                      <span className="font-mono-num font-bold text-[#157A4E]">
                        ⟲ +{formatINR(savedBatchSummary.repaymentsReceived)}
                      </span>
                    </div>
                  )}
                  {savedBatchSummary.payablesCreated > 0 && (
                    <div className="flex justify-between">
                      <span className="text-[#5C574F]">Money Borrowed (Payable · Dena Hai)</span>
                      <span className="font-mono-num font-bold text-[#4F46E5]">
                        ↙ {formatINR(savedBatchSummary.payablesCreated)}
                      </span>
                    </div>
                  )}
                  {savedBatchSummary.repaymentsMade > 0 && (
                    <div className="flex justify-between">
                      <span className="text-[#5C574F]">Debt Repaid (Udhaar Chukaya)</span>
                      <span className="font-mono-num font-bold text-[#4F46E5]">
                        ⟲ −{formatINR(savedBatchSummary.repaymentsMade)}
                      </span>
                    </div>
                  )}
                  {savedBatchSummary.payablesCreated > 0 &&
                    savedBatchSummary.repaymentsMade > 0 && (
                      <div className="flex justify-between pt-1 border-t border-[#F2EFE9]">
                        <span className="font-bold text-[#171614]">Remaining Payable (Dena Baaki)</span>
                        <span
                          data-testid="saved-remaining-payable"
                          className="font-mono-num font-bold text-[#4F46E5]"
                        >
                          {formatINR(savedBatchSummary.netPayablesChange)}
                        </span>
                      </div>
                    )}
                  {savedBatchSummary.totalTransfers > 0 && (
                    <div className="flex justify-between">
                      <span className="text-[#5C574F]">Internal Cash / Bank Transfer</span>
                      <span className="font-mono-num font-bold text-[#4A463F]">
                        ⇄ {formatINR(savedBatchSummary.totalTransfers)}
                      </span>
                    </div>
                  )}
                  {lastSavedBatch.length > 1 && (
                    <div className="flex justify-between pt-1 border-t border-[#F2EFE9] text-[11px] text-[#8C857B]">
                      <span>Gross Transaction Volume ({lastSavedBatch.length} entries)</span>
                      <span className="font-mono-num">
                        {formatINR(savedBatchSummary.grossTransactionVolume)}
                      </span>
                    </div>
                  )}
                </div>

                <div className="bg-white rounded-2xl p-3.5 border border-[#E2DCD0] text-left space-y-2 shadow-xs max-h-[160px] overflow-y-auto bh-scroll">
                  {lastSavedBatch.map((item) => {
                    const meta = getTypeMeta(item.type);
                    return (
                      <div key={item.id} className="flex items-center justify-between text-xs">
                        <div className="truncate pr-2">
                          <span className="font-bold text-[#171614]">{item.category}</span>
                          {item.person && (
                            <span className="text-[#D84315] font-semibold"> · {item.person}</span>
                          )}
                        </div>
                        <span className={`font-mono-num font-bold shrink-0 ${meta.text}`}>
                          {meta.sign}
                          {formatINR(item.amount)}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-2 pt-2">
                <button
                  type="button"
                  data-testid="go-to-ledger-btn"
                  onClick={() => setStep('LEDGER')}
                  className="w-full py-3.5 rounded-2xl bg-[#171614] text-white font-bold text-sm shadow-md cursor-pointer"
                >
                  View in Khata Ledger →
                </button>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => handleStartListening(false)}
                    className="py-2.5 rounded-xl bg-[#D84315] text-white text-xs font-bold"
                  >
                    🎙️ Speak Another
                  </button>
                  <button
                    type="button"
                    onClick={handleUndoSavedBatch}
                    className="py-2.5 rounded-xl bg-[#EDE8DF] text-[#B83227] text-xs font-bold"
                  >
                    ↶ Undo Save
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* ===============================================================
              SCREEN 6: CHRONOLOGICAL LEDGER (KHATA) WITH DATE & CATEGORY FILTERS
             =============================================================== */}
          {step === 'LEDGER' && (
            <div className="flex-1 flex flex-col">
              {/* Type Filter Pills */}
              <div className="px-3.5 py-2 flex items-center gap-1.5 border-b border-[#E2DCD0] overflow-x-auto shrink-0">
                {(
                  [
                    { id: 'ALL', label: `All (${transactions.length})` },
                    { id: 'INCOME', label: 'Aaya (In)' },
                    { id: 'EXPENSE', label: 'Gaya (Out)' },
                    { id: 'LENA', label: 'Lena Hai' },
                    { id: 'DENA', label: 'Dena Hai' },
                    { id: 'REPAYMENT_IN', label: 'Wapas Mila' },
                    { id: 'REPAYMENT_OUT', label: 'Chukaya' },
                    { id: 'TRANSFER', label: 'Transfer' }
                  ] as const
                ).map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setLedgerFilter(f.id)}
                    className={`px-2.5 py-1 rounded-full text-[11px] font-bold whitespace-nowrap transition ${
                      ledgerFilter === f.id
                        ? 'bg-[#171614] text-white'
                        : 'bg-white text-[#5C574F] border border-[#E2DCD0]'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>

              {/* Date Preset & Category Filter Row */}
              <div className="px-3.5 py-2 bg-[#EDE8DF]/60 border-b border-[#E2DCD0] grid grid-cols-2 gap-2 shrink-0">
                <select
                  data-testid="ledger-date-filter"
                  value={ledgerDatePreset}
                  onChange={(e) => setLedgerDatePreset(e.target.value as DateFilterPreset)}
                  className="px-2.5 py-1.5 rounded-xl bg-white border border-[#D5CFC2] text-xs font-bold text-[#171614]"
                >
                  {DATE_PRESETS.map((dp) => (
                    <option key={dp.id} value={dp.id}>
                      Date: {dp.label}
                    </option>
                  ))}
                </select>

                <select
                  data-testid="ledger-category-filter"
                  value={ledgerCategoryFilter}
                  onChange={(e) => setLedgerCategoryFilter(e.target.value)}
                  className="px-2.5 py-1.5 rounded-xl bg-white border border-[#D5CFC2] text-xs font-bold text-[#171614]"
                >
                  <option value="ALL">All Categories</option>
                  {distinctLedgerCategories.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
              </div>

              {/* Filtered Deterministic Summary Bar */}
              {filteredTransactions.length > 0 && (
                <div
                  data-testid="ledger-filtered-summary"
                  className="px-3.5 py-2 bg-white border-b border-[#E2DCD0] flex items-center justify-between text-[11px] shrink-0"
                >
                  <span className="text-[#5C574F] font-semibold">
                    Showing {filteredTransactions.length}{' '}
                    {filteredTransactions.length === 1 ? 'record' : 'records'}
                  </span>
                  <div className="flex items-center gap-2.5 font-mono-num font-bold">
                    {filteredLedgerSummary.totalIncome > 0 && (
                      <span className="text-[#157A4E]">
                        In +{formatINR(filteredLedgerSummary.totalIncome)}
                      </span>
                    )}
                    {filteredLedgerSummary.totalExpense > 0 && (
                      <span className="text-[#B83227]">
                        Out −{formatINR(filteredLedgerSummary.totalExpense)}
                      </span>
                    )}
                    {(filteredLedgerSummary.totalIncome > 0 ||
                      filteredLedgerSummary.totalExpense > 0) && (
                      <span className="text-[#171614]">
                        Net {formatSignedNetINR(filteredLedgerSummary.netCashFlow)}
                      </span>
                    )}
                  </div>
                </div>
              )}

              <div className="flex-1 p-3.5 space-y-2.5" data-testid="ledger-list">
                {filteredTransactions.length === 0 ? (
                  <div className="bg-white rounded-2xl p-6 border border-dashed border-[#D5CFC2] text-center space-y-2 my-6">
                    <div className="text-sm font-bold text-[#171614]">
                      No Matching Transactions
                    </div>
                    <p className="text-xs text-[#5C574F]">
                      {transactions.length === 0
                        ? 'Record a transaction by voice and confirm it to see it persisted here.'
                        : 'Try clearing the active Date or Category filter.'}
                    </p>
                    {transactions.length > 0 ? (
                      <button
                        type="button"
                        onClick={() => {
                          setLedgerFilter('ALL');
                          setLedgerDatePreset('ALL');
                          setLedgerCategoryFilter('ALL');
                        }}
                        className="mt-2 inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#171614] text-white text-xs font-bold"
                      >
                        Reset Filters
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => handleStartListening(false)}
                        className="mt-2 inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#D84315] text-white text-xs font-bold"
                      >
                        <Mic className="w-3.5 h-3.5" />
                        <span>Record First Transaction</span>
                      </button>
                    )}
                  </div>
                ) : (
                  filteredTransactions.map((tx) => {
                    const meta = getTypeMeta(tx.type);
                    return (
                      <div
                        key={tx.id}
                        data-testid="ledger-row"
                        onClick={() => {
                          setSelectedTx({ ...tx });
                          setStep('TX_DETAIL');
                        }}
                        className="bg-white rounded-2xl p-3.5 border border-[#E2DCD0] hover:border-[#171614] transition cursor-pointer flex items-center justify-between gap-3 shadow-xs"
                      >
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span
                              className={`text-[10px] font-bold px-2 py-0.5 rounded ${meta.bg} ${meta.text}`}
                            >
                              {meta.shortLabel}
                            </span>
                            <span className="text-[10px] font-mono-num text-[#8C857B]">
                              {tx.dateISO}
                            </span>
                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-[#F6F3EC] text-[#5C574F] font-semibold">
                              {tx.paymentMethod}
                            </span>
                          </div>
                          <div className="text-xs font-bold text-[#171614] pt-0.5">
                            {tx.category}
                            {tx.person && (
                              <button
                                type="button"
                                onClick={(ev) => {
                                  ev.stopPropagation();
                                  setSelectedPersonKey(tx.person!.trim().toLowerCase());
                                  setStep('PERSON_DETAIL');
                                }}
                                className="ml-1 text-[#D84315] hover:underline font-bold"
                              >
                                · {tx.person} →
                              </button>
                            )}
                          </div>
                          <div className="text-[11px] text-[#5C574F] italic truncate">
                            "{tx.sourceClause || tx.spokenTranscript}"
                          </div>
                        </div>

                        <div className="text-right shrink-0">
                          <div className={`font-mono-num font-bold text-base ${meta.text}`}>
                            {meta.sign}
                            {formatINR(tx.amount)}
                          </div>
                          <div className="text-[10px] text-[#8C857B] inline-flex items-center gap-0.5">
                            <Edit3 className="w-2.5 h-2.5" /> Edit
                          </div>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          )}

          {/* ===============================================================
              SCREEN 7: TRANSACTION DETAILS (Edit & Delete Persisted Record)
             =============================================================== */}
          {step === 'TX_DETAIL' && selectedTx && (
            <form
              onSubmit={handleUpdateExistingTransaction}
              className="flex-1 flex flex-col justify-between p-4 gap-4"
            >
              <div className="space-y-3">
                <div className="bg-white rounded-2xl p-4 border border-[#E2DCD0] space-y-3">
                  <div className="text-center pb-2 border-b border-[#EDE8DF] space-y-0.5">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-[#8C857B]">
                      Spoken Evidence
                    </div>
                    <div className="text-xs italic text-[#171614]">
                      🎙️ "{selectedTx.sourceClause || selectedTx.spokenTranscript}"
                    </div>
                    {selectedTx.wasTranscriptCorrected && selectedTx.originalTranscript && (
                      <div className="text-[10px] text-[#8C857B]">
                        Raw ASR: "{selectedTx.originalTranscript}"
                      </div>
                    )}
                  </div>

                  {/* Type Switcher */}
                  <div>
                    <label className="block text-[10px] font-bold uppercase text-[#5C574F] mb-1">
                      Transaction Type
                    </label>
                    <div className="grid grid-cols-4 gap-1">
                      {ALL_TRANSACTION_TYPES.slice(0, 4).map((t) => (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() =>
                            setSelectedTx((prev) =>
                              prev
                                ? {
                                    ...prev,
                                    type: t.id,
                                    category: CATEGORIES_BY_TYPE[t.id].includes(prev.category)
                                      ? prev.category
                                      : CATEGORIES_BY_TYPE[t.id][0]
                                  }
                                : null
                            )
                          }
                          className={`py-1.5 rounded-lg text-[11px] font-bold border ${
                            selectedTx.type === t.id
                              ? 'bg-[#171614] text-white border-[#171614]'
                              : 'bg-[#F6F3EC] text-[#5C574F] border-[#E2DCD0]'
                          }`}
                        >
                          {t.pillLabel}
                        </button>
                      ))}
                    </div>
                    <div className="grid grid-cols-3 gap-1 mt-1">
                      {ALL_TRANSACTION_TYPES.slice(4).map((t) => (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() =>
                            setSelectedTx((prev) =>
                              prev
                                ? {
                                    ...prev,
                                    type: t.id,
                                    category: CATEGORIES_BY_TYPE[t.id].includes(prev.category)
                                      ? prev.category
                                      : CATEGORIES_BY_TYPE[t.id][0]
                                  }
                                : null
                            )
                          }
                          className={`py-1 rounded-lg text-[10px] font-bold border ${
                            selectedTx.type === t.id
                              ? 'bg-[#171614] text-white border-[#171614]'
                              : 'bg-[#F6F3EC] text-[#5C574F] border-[#E2DCD0]'
                          }`}
                        >
                          {t.pillLabel}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Amount & Category */}
                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-[10px] font-bold uppercase text-[#5C574F] mb-1">
                        Amount (₹)
                      </label>
                      <input
                        type="number"
                        min="1"
                        step="any"
                        data-testid="detail-amount-input"
                        value={selectedTx.amount}
                        onChange={(e) =>
                          setSelectedTx((prev) =>
                            prev ? { ...prev, amount: parseFloat(e.target.value) || 0 } : null
                          )
                        }
                        className="w-full px-3 py-2 rounded-xl bg-[#F6F3EC] border border-[#D5CFC2] font-mono-num font-bold text-base"
                      />
                    </div>

                    <div>
                      <label className="block text-[10px] font-bold uppercase text-[#5C574F] mb-1">
                        Category
                      </label>
                      <select
                        data-testid="detail-category-select"
                        value={selectedTx.category}
                        onChange={(e) =>
                          setSelectedTx((prev) =>
                            prev ? { ...prev, category: e.target.value } : null
                          )
                        }
                        className="w-full px-2.5 py-2.5 rounded-xl bg-[#F6F3EC] border border-[#D5CFC2] text-xs font-bold"
                      >
                        {CATEGORIES_BY_TYPE[selectedTx.type].map((cat) => (
                          <option key={cat} value={cat}>
                            {cat}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  {/* Person, Date & Payment Mode */}
                  <div className="grid grid-cols-3 gap-2">
                    <div>
                      <label className="block text-[10px] font-bold uppercase text-[#5C574F] mb-1">
                        Person
                      </label>
                      <input
                        type="text"
                        data-testid="detail-person-input"
                        value={selectedTx.person || ''}
                        onChange={(e) =>
                          setSelectedTx((prev) =>
                            prev ? { ...prev, person: e.target.value || null } : null
                          )
                        }
                        placeholder="None"
                        className="w-full px-2.5 py-1.5 rounded-xl bg-[#F6F3EC] border border-[#D5CFC2] text-xs font-semibold"
                      />
                    </div>

                    <div>
                      <label className="block text-[10px] font-bold uppercase text-[#5C574F] mb-1">
                        Date
                      </label>
                      <input
                        type="date"
                        value={selectedTx.dateISO}
                        onChange={(e) =>
                          setSelectedTx((prev) =>
                            prev ? { ...prev, dateISO: e.target.value } : null
                          )
                        }
                        className="w-full px-2 py-1.5 rounded-xl bg-[#F6F3EC] border border-[#D5CFC2] text-xs font-mono-num"
                      />
                    </div>

                    <div>
                      <label className="block text-[10px] font-bold uppercase text-[#5C574F] mb-1">
                        Mode
                      </label>
                      <select
                        value={selectedTx.paymentMethod}
                        onChange={(e) =>
                          setSelectedTx((prev) =>
                            prev
                              ? { ...prev, paymentMethod: e.target.value as PaymentMethod }
                              : null
                          )
                        }
                        className="w-full px-2 py-1.5 rounded-xl bg-[#F6F3EC] border border-[#D5CFC2] text-xs font-semibold"
                      >
                        {(['Cash', 'UPI', 'Bank', 'Credit'] as PaymentMethod[]).map((m) => (
                          <option key={m} value={m}>
                            {m}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div>
                    <label className="block text-[10px] font-bold uppercase text-[#5C574F] mb-1">
                      Note
                    </label>
                    <input
                      type="text"
                      value={selectedTx.note}
                      onChange={(e) =>
                        setSelectedTx((prev) => (prev ? { ...prev, note: e.target.value } : null))
                      }
                      className="w-full px-2.5 py-1.5 rounded-xl bg-[#F6F3EC] border border-[#D5CFC2] text-xs"
                    />
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5 pt-2">
                <button
                  type="button"
                  data-testid="delete-tx-btn"
                  onClick={() => handleDeleteExistingTransaction(selectedTx.id)}
                  className="py-3 rounded-2xl bg-[#FCECEB] hover:bg-[#F8D7D5] text-[#B83227] font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                  <span>Delete Entry</span>
                </button>
                <button
                  type="submit"
                  data-testid="save-detail-btn"
                  className="py-3 rounded-2xl bg-[#171614] hover:bg-[#2E2B26] text-white font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Check className="w-4 h-4" />
                  <span>Save Changes</span>
                </button>
              </div>
            </form>
          )}

          {/* ===============================================================
              SCREEN 8: PEOPLE & UDHAAR (RELATIONSHIP LEDGER)
             =============================================================== */}
          {step === 'PEOPLE' && (
            <div className="flex-1 flex flex-col p-4 space-y-3.5" data-testid="people-screen">
              <div className="grid grid-cols-2 gap-2.5">
                <div className="bg-[#FEF4E6] border border-[#F5D6A7] rounded-2xl p-3">
                  <div className="text-[10px] font-bold uppercase text-[#B4690E]">
                    Lena Baaki (They Owe You)
                  </div>
                  <div
                    data-testid="people-total-lena"
                    className="font-mono-num text-xl font-bold text-[#171614] mt-0.5"
                  >
                    {formatINR(ledgerOverview.outstandingLena)}
                  </div>
                  <div className="text-[10px] text-[#5C574F] mt-0.5">
                    Receivables across Khata
                  </div>
                </div>
                <div className="bg-[#EEF0FF] border border-[#C7CEFF] rounded-2xl p-3">
                  <div className="text-[10px] font-bold uppercase text-[#4F46E5]">
                    Dena Baaki (You Owe)
                  </div>
                  <div
                    data-testid="people-total-dena"
                    className="font-mono-num text-xl font-bold text-[#171614] mt-0.5"
                  >
                    {formatINR(ledgerOverview.outstandingDena)}
                  </div>
                  <div className="text-[10px] text-[#5C574F] mt-0.5">
                    Payables across Khata
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-between px-1">
                <span className="text-xs font-bold uppercase tracking-wider text-[#5C574F]">
                  People & Counterparties ({ledgerOverview.relationships.length})
                </span>
                <button
                  type="button"
                  onClick={() => handleStartListening(false)}
                  className="text-xs font-bold text-[#D84315] hover:underline"
                >
                  + Record Udhaar / Repayment
                </button>
              </div>

              {ledgerOverview.relationships.length === 0 ? (
                <div className="bg-white rounded-2xl p-6 border border-dashed border-[#D5CFC2] text-center space-y-2 my-4">
                  <Users className="w-7 h-7 text-[#8C857B] mx-auto" />
                  <div className="text-sm font-bold text-[#171614]">
                    No People or Udhaar Records Yet
                  </div>
                  <p className="text-xs text-[#5C574F] leading-relaxed">
                    When you speak transactions with a person's name (e.g.,{' '}
                    <em>"I took ₹4,000 from Mantu, returned ₹3,000, and now ₹1,000 remains"</em>),
                    their running balance and settlement ledger appear here automatically.
                  </p>
                </div>
              ) : (
                <div className="space-y-2.5" data-testid="people-list">
                  {ledgerOverview.relationships.map((rel) => {
                    const isLena = rel.status === 'LENA_BAAKI';
                    const isDena = rel.status === 'DENA_BAAKI';
                    const isSettled = rel.status === 'SETTLED';

                    return (
                      <div
                        key={rel.personKey}
                        data-testid={`person-card-${rel.personKey}`}
                        onClick={() => {
                          setSelectedPersonKey(rel.personKey);
                          setStep('PERSON_DETAIL');
                        }}
                        className="bg-white rounded-2xl p-3.5 border border-[#E2DCD0] hover:border-[#171614] transition cursor-pointer shadow-xs space-y-2.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <div
                              className={`w-10 h-10 rounded-full font-bold text-sm flex items-center justify-center shrink-0 ${
                                isLena
                                  ? 'bg-[#FEF4E6] text-[#B4690E]'
                                  : isDena
                                  ? 'bg-[#EEF0FF] text-[#4F46E5]'
                                  : 'bg-[#E7F5EE] text-[#157A4E]'
                              }`}
                            >
                              {rel.displayName.charAt(0).toUpperCase()}
                            </div>
                            <div className="min-w-0">
                              <div className="text-sm font-bold text-[#171614] truncate">
                                {rel.displayName}
                              </div>
                              <div className="text-[11px] text-[#5C574F] italic truncate">
                                "{rel.lastQuote}"
                              </div>
                            </div>
                          </div>

                          <div className="text-right shrink-0">
                            <div
                              data-testid={`person-balance-${rel.personKey}`}
                              className={`font-mono-num font-bold text-base ${
                                isLena
                                  ? 'text-[#B4690E]'
                                  : isDena
                                  ? 'text-[#4F46E5]'
                                  : 'text-[#157A4E]'
                              }`}
                            >
                              {isLena
                                ? formatINR(rel.outstandingReceivable)
                                : isDena
                                ? formatINR(rel.outstandingPayable)
                                : '₹0'}
                            </div>
                            <span
                              className={`inline-block text-[10px] font-bold px-2 py-0.5 rounded ${
                                isLena
                                  ? 'bg-[#FEF4E6] text-[#B4690E]'
                                  : isDena
                                  ? 'bg-[#EEF0FF] text-[#4F46E5]'
                                  : 'bg-[#E7F5EE] text-[#157A4E]'
                              }`}
                            >
                              {isLena
                                ? 'Lena Baaki'
                                : isDena
                                ? 'Dena Baaki'
                                : isSettled
                                ? 'Hisaab Clear ✓'
                                : 'Cash Only'}
                            </span>
                          </div>
                        </div>

                        <div className="pt-2 border-t border-[#F2EFE9] flex items-center justify-between text-[11px] text-[#5C574F]">
                          <div className="flex flex-wrap gap-2">
                            {rel.totalLent > 0 && (
                              <span>Lent: {formatINR(rel.totalLent)}</span>
                            )}
                            {rel.totalRepaymentIn > 0 && (
                              <span>Recovered: {formatINR(rel.totalRepaymentIn)}</span>
                            )}
                            {rel.totalBorrowed > 0 && (
                              <span>Borrowed: {formatINR(rel.totalBorrowed)}</span>
                            )}
                            {rel.totalRepaymentOut > 0 && (
                              <span>Repaid: {formatINR(rel.totalRepaymentOut)}</span>
                            )}
                          </div>
                          <span className="font-bold text-[#171614]">
                            History ({rel.transactionCount}) →
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* ===============================================================
              SCREEN 9: INDIVIDUAL PERSON RELATIONSHIP LEDGER
             =============================================================== */}
          {step === 'PERSON_DETAIL' && selectedPersonRel && (
            <div className="flex-1 flex flex-col p-4 space-y-3.5" data-testid="person-detail-screen">
              <div className="bg-white rounded-2xl p-4 border border-[#E2DCD0] shadow-xs space-y-3">
                <div className="flex items-center justify-between">
                  <div>
                    <h2 className="text-base font-bold text-[#171614]">
                      {selectedPersonRel.displayName} · Relationship Khata
                    </h2>
                    <span className="text-[11px] text-[#5C574F]">
                      {selectedPersonRel.transactionCount} linked{' '}
                      {selectedPersonRel.transactionCount === 1 ? 'entry' : 'entries'}
                    </span>
                  </div>
                  <div className="text-right">
                    <div
                      data-testid="person-detail-net-balance"
                      className={`font-mono-num text-xl font-bold ${
                        selectedPersonRel.netBalance > 0
                          ? 'text-[#B4690E]'
                          : selectedPersonRel.netBalance < 0
                          ? 'text-[#4F46E5]'
                          : 'text-[#157A4E]'
                      }`}
                    >
                      {selectedPersonRel.netBalance > 0
                        ? formatINR(selectedPersonRel.outstandingReceivable)
                        : selectedPersonRel.netBalance < 0
                        ? formatINR(selectedPersonRel.outstandingPayable)
                        : '₹0 (Settled ✓)'}
                    </div>
                    <div className="text-[10px] font-bold uppercase text-[#5C574F]">
                      {selectedPersonRel.netBalance > 0
                        ? 'Lena Baaki (Owes You)'
                        : selectedPersonRel.netBalance < 0
                        ? 'Dena Baaki (You Owe)'
                        : 'Hisaab Clear'}
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2 pt-2 border-t border-[#EDE8DF] text-xs">
                  <div className="bg-[#F6F3EC] p-2 rounded-xl">
                    <div className="text-[10px] text-[#5C574F]">Lent / Recovered</div>
                    <div className="font-mono-num font-bold text-[#171614]">
                      {formatINR(selectedPersonRel.totalLent)} /{' '}
                      <span className="text-[#157A4E]">
                        {formatINR(selectedPersonRel.totalRepaymentIn)}
                      </span>
                    </div>
                  </div>
                  <div className="bg-[#F6F3EC] p-2 rounded-xl">
                    <div className="text-[10px] text-[#5C574F]">Borrowed / Repaid</div>
                    <div className="font-mono-num font-bold text-[#171614]">
                      {formatINR(selectedPersonRel.totalBorrowed)} /{' '}
                      <span className="text-[#4F46E5]">
                        {formatINR(selectedPersonRel.totalRepaymentOut)}
                      </span>
                    </div>
                  </div>
                </div>

                {selectedPersonRel.netBalance !== 0 && (
                  <div className="flex gap-2 pt-1">
                    <button
                      type="button"
                      data-testid="settle-person-balance-btn"
                      onClick={() =>
                        handlePreparePersonSettlement(
                          selectedPersonRel.displayName,
                          selectedPersonRel.netBalance
                        )
                      }
                      className="flex-1 py-2.5 rounded-xl bg-[#157A4E] text-white text-xs font-bold shadow-xs cursor-pointer"
                    >
                      ✓ Prepare Full Settlement ({formatINR(Math.abs(selectedPersonRel.netBalance))})
                    </button>
                    <button
                      type="button"
                      onClick={() => handleStartListening(false)}
                      className="px-3 py-2.5 rounded-xl bg-[#D84315] text-white text-xs font-bold"
                    >
                      🎙️ Speak
                    </button>
                  </div>
                )}
              </div>

              <div className="text-xs font-bold uppercase tracking-wider text-[#5C574F] px-1">
                Transaction & Running Balance History
              </div>

              <div className="space-y-2">
                {selectedPersonRel.history.map((item) => {
                  const tx = item.transaction;
                  const meta = getTypeMeta(tx.type);
                  return (
                    <div
                      key={tx.id}
                      onClick={() => {
                        setSelectedTx({ ...tx });
                        setStep('TX_DETAIL');
                      }}
                      className="bg-white rounded-2xl p-3 border border-[#E2DCD0] hover:border-[#171614] cursor-pointer flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span
                            className={`text-[10px] font-bold px-2 py-0.5 rounded ${meta.bg} ${meta.text}`}
                          >
                            {meta.shortLabel}
                          </span>
                          <span className="text-[10px] font-mono-num text-[#8C857B]">
                            {tx.dateISO}
                          </span>
                        </div>
                        <div className="text-xs font-bold text-[#171614] mt-0.5">
                          {tx.category}
                        </div>
                        <div className="text-[11px] text-[#5C574F] italic truncate">
                          "{tx.sourceClause || tx.spokenTranscript}"
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <div className={`font-mono-num font-bold text-sm ${meta.text}`}>
                          {meta.sign}
                          {formatINR(tx.amount)}
                        </div>
                        <div className="text-[10px] font-mono-num text-[#8C857B]">
                          Bal:{' '}
                          {item.runningNetBalance > 0
                            ? `Lena ${formatINR(item.runningNetBalance)}`
                            : item.runningNetBalance < 0
                            ? `Dena ${formatINR(Math.abs(item.runningNetBalance))}`
                            : '₹0'}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* ===============================================================
              SCREEN 10: FINANCIAL SUMMARY / INSIGHTS (HISAAB)
             =============================================================== */}
          {step === 'INSIGHTS' && (
            <div className="flex-1 flex flex-col p-4 space-y-3.5" data-testid="insights-screen">
              {/* Date Range Selector */}
              <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                {DATE_PRESETS.map((dp) => (
                  <button
                    key={dp.id}
                    type="button"
                    onClick={() => setInsightsDatePreset(dp.id)}
                    className={`px-3 py-1 rounded-full text-xs font-bold whitespace-nowrap transition ${
                      insightsDatePreset === dp.id
                        ? 'bg-[#171614] text-white'
                        : 'bg-white text-[#5C574F] border border-[#E2DCD0]'
                    }`}
                  >
                    {dp.label}
                  </button>
                ))}
              </div>

              {/* Plain-Language Financial Narrative Card */}
              <div className="bg-[#171614] text-[#F6F3EC] rounded-2xl p-4 shadow-md space-y-2.5">
                <div className="text-[10px] font-bold uppercase tracking-wider text-[#E6A15C]">
                  Deterministic Financial Summary ·{' '}
                  {DATE_PRESETS.find((d) => d.id === insightsDatePreset)?.label}
                </div>
                <p className="text-sm font-semibold leading-relaxed">
                  Ordinary Income:{' '}
                  <span className="text-[#2ECC71] font-mono-num font-bold">
                    +{formatINR(insightsSummary.totalIncome)}
                  </span>{' '}
                  · Ordinary Expenses:{' '}
                  <span className="text-[#FF7043] font-mono-num font-bold">
                    −{formatINR(insightsSummary.totalExpense)}
                  </span>
                </p>
                <div className="pt-2 border-t border-[#2E2B26] flex items-center justify-between text-xs">
                  <span className="text-[#A8A298]">Net Cash Flow (Income − Expenses)</span>
                  <span
                    data-testid="insights-net-cashflow"
                    className={`font-mono-num font-bold text-base ${
                      insightsSummary.netCashFlow >= 0 ? 'text-[#2ECC71]' : 'text-[#FF7043]'
                    }`}
                  >
                    {formatSignedNetINR(insightsSummary.netCashFlow)}
                  </span>
                </div>
              </div>

              {/* Separate Credit, Repayment & Transfer Ledger Metrics */}
              <div className="bg-white rounded-2xl p-3.5 border border-[#E2DCD0] space-y-2 text-xs">
                <div className="text-[10px] font-bold uppercase tracking-wider text-[#5C574F]">
                  Credit, Repayments & Transfers (Excluded from Income/Expense)
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div className="p-2.5 rounded-xl bg-[#FEF4E6]">
                    <div className="text-[10px] text-[#B4690E] font-bold">Money Lent (Lena)</div>
                    <div className="font-mono-num font-bold text-sm text-[#171614]">
                      {formatINR(insightsSummary.receivablesCreated)}
                    </div>
                    <div className="text-[10px] text-[#5C574F]">
                      Recovered: +{formatINR(insightsSummary.repaymentsReceived)}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-xl bg-[#EEF0FF]">
                    <div className="text-[10px] text-[#4F46E5] font-bold">
                      Money Borrowed (Dena)
                    </div>
                    <div className="font-mono-num font-bold text-sm text-[#171614]">
                      {formatINR(insightsSummary.payablesCreated)}
                    </div>
                    <div className="text-[10px] text-[#5C574F]">
                      Repaid: −{formatINR(insightsSummary.repaymentsMade)}
                    </div>
                  </div>
                </div>
                {insightsSummary.totalTransfers > 0 && (
                  <div className="flex justify-between pt-1 text-[11px] text-[#5C574F]">
                    <span>Internal Cash / Bank Transfers</span>
                    <span className="font-mono-num font-bold">
                      {formatINR(insightsSummary.totalTransfers)}
                    </span>
                  </div>
                )}
              </div>

              {/* Expense Category Breakdown Bars */}
              <div className="bg-white rounded-2xl p-3.5 border border-[#E2DCD0] space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-[#171614]">
                    Expense Breakdown ({formatINR(insightsSummary.totalExpense)})
                  </span>
                </div>
                {expenseCategoryBreakdown.length === 0 ? (
                  <div className="text-xs text-[#8C857B] py-2">
                    No expenses recorded in this period.
                  </div>
                ) : (
                  expenseCategoryBreakdown.map((item) => (
                    <div key={item.category} className="space-y-1">
                      <div className="flex justify-between text-xs">
                        <span className="font-semibold text-[#171614]">
                          {item.category} ({item.count})
                        </span>
                        <span className="font-mono-num font-bold text-[#5C574F]">
                          {formatINR(item.amount)} ({item.percentageOfType}%)
                        </span>
                      </div>
                      <div className="w-full h-2 rounded-full bg-[#EDE8DF] overflow-hidden">
                        <div
                          className="h-full rounded-full bg-[#D84315]"
                          style={{ width: `${Math.max(4, item.percentageOfType)}%` }}
                        />
                      </div>
                    </div>
                  ))
                )}
              </div>

              {/* Income Category Breakdown */}
              {incomeCategoryBreakdown.length > 0 && (
                <div className="bg-white rounded-2xl p-3.5 border border-[#E2DCD0] space-y-2.5">
                  <span className="text-xs font-bold text-[#171614] block">
                    Income Breakdown ({formatINR(insightsSummary.totalIncome)})
                  </span>
                  {incomeCategoryBreakdown.map((item) => (
                    <div key={item.category} className="space-y-1">
                      <div className="flex justify-between text-xs">
                        <span className="font-semibold text-[#171614]">
                          {item.category} ({item.count})
                        </span>
                        <span className="font-mono-num font-bold text-[#157A4E]">
                          +{formatINR(item.amount)} ({item.percentageOfType}%)
                        </span>
                      </div>
                      <div className="w-full h-2 rounded-full bg-[#EDE8DF] overflow-hidden">
                        <div
                          className="h-full rounded-full bg-[#157A4E]"
                          style={{ width: `${Math.max(4, item.percentageOfType)}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* ===============================================================
              SCREEN 11: ASK BOLOHISAB (GROUNDED DETERMINISTIC Q&A)
             =============================================================== */}
          {step === 'ASK' && (
            <div className="flex-1 flex flex-col justify-between p-4 space-y-3.5" data-testid="ask-screen">
              <div className="space-y-3">
                {/* Search / Voice Input Box */}
                <div className="bg-white rounded-2xl p-3 border-2 border-[#171614] shadow-xs space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-[#5C574F]">
                      Ask About Your Saved Khata
                    </span>
                    <button
                      type="button"
                      onClick={() => handleStartListening(true)}
                      className="text-[11px] font-bold text-[#D84315] flex items-center gap-1 hover:underline"
                    >
                      <Mic className="w-3.5 h-3.5" /> Speak Question
                    </button>
                  </div>
                  <div className="flex items-center gap-2">
                    <Search className="w-4 h-4 text-[#8C857B] shrink-0" />
                    <input
                      type="text"
                      data-testid="ask-query-input"
                      value={askQueryInput}
                      onChange={(e) => setAskQueryInput(e.target.value)}
                      placeholder="e.g. Mantu ko kitne paise dene hain?"
                      className="w-full text-sm font-bold text-[#171614] bg-transparent focus:outline-none"
                    />
                  </div>
                </div>

                {/* Quick Sample Question Chips */}
                <div className="flex gap-1.5 overflow-x-auto pb-1">
                  {SAMPLE_ASK_QUESTIONS.map((q, idx) => (
                    <button
                      key={idx}
                      type="button"
                      data-testid={`ask-chip-${idx}`}
                      onClick={() => setAskQueryInput(q)}
                      className={`px-2.5 py-1 rounded-full text-[11px] font-semibold whitespace-nowrap border transition ${
                        askQueryInput === q
                          ? 'bg-[#171614] text-white border-[#171614]'
                          : 'bg-white text-[#171614] border-[#E2DCD0] hover:border-[#D84315]'
                      }`}
                    >
                      "{q}"
                    </button>
                  ))}
                </div>

                {/* Deterministic Grounded Answer Card */}
                <div
                  data-testid="ask-answer-card"
                  className="bg-white rounded-2xl p-4 border-2 border-[#D84315] shadow-md space-y-3"
                >
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded bg-[#FBE9E3] text-[#D84315]">
                      {askAnswer.intentBadge}
                    </span>
                    <span className="text-[10px] font-mono-num text-[#8C857B]">
                      {askAnswer.dateFilterLabel} · Grounded in Khata
                    </span>
                  </div>

                  <div>
                    <div
                      data-testid="ask-answer-headline"
                      className={`font-mono-num text-2xl font-bold ${
                        askAnswer.tone === 'positive'
                          ? 'text-[#157A4E]'
                          : askAnswer.tone === 'negative'
                          ? 'text-[#B83227]'
                          : askAnswer.tone === 'amber'
                          ? 'text-[#B4690E]'
                          : askAnswer.tone === 'indigo'
                          ? 'text-[#4F46E5]'
                          : 'text-[#171614]'
                      }`}
                    >
                      {askAnswer.headlineValue}
                    </div>
                    <div className="text-xs font-bold text-[#5C574F]">
                      {askAnswer.headlineLabel}
                    </div>
                  </div>

                  <p
                    data-testid="ask-answer-explanation"
                    className="text-xs text-[#171614] leading-relaxed bg-[#F6F3EC] p-2.5 rounded-xl"
                  >
                    {askAnswer.explanation}
                  </p>

                  {askAnswer.metrics.length > 0 && (
                    <div className="grid grid-cols-3 gap-1.5 pt-1">
                      {askAnswer.metrics.map((m, idx) => (
                        <div key={idx} className="bg-[#F6F3EC] p-2 rounded-xl">
                          <div className="text-[10px] text-[#5C574F] truncate">{m.label}</div>
                          <div className="font-mono-num font-bold text-xs text-[#171614]">
                            {m.value}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Supporting Ledger Records */}
                  {askAnswer.supportingTransactions.length > 0 && (
                    <div className="pt-2 border-t border-[#EDE8DF] space-y-1.5">
                      <div className="text-[10px] font-bold uppercase tracking-wider text-[#8C857B]">
                        Supporting Khata Entries ({askAnswer.supportingTransactions.length})
                      </div>
                      <div className="space-y-1 max-h-[150px] overflow-y-auto bh-scroll">
                        {askAnswer.supportingTransactions.map((tx) => {
                          const meta = getTypeMeta(tx.type);
                          return (
                            <button
                              key={tx.id}
                              type="button"
                              onClick={() => {
                                setSelectedTx({ ...tx });
                                setStep('TX_DETAIL');
                              }}
                              className="w-full text-left p-2 rounded-xl bg-[#F6F3EC] hover:bg-[#EDE8DF] flex items-center justify-between text-xs"
                            >
                              <div className="truncate pr-2">
                                <span className="font-bold text-[#171614]">
                                  {tx.category}
                                  {tx.person ? ` · ${tx.person}` : ''}
                                </span>
                                <span className="text-[10px] text-[#8C857B] ml-1.5">
                                  ({tx.dateISO})
                                </span>
                              </div>
                              <span className={`font-mono-num font-bold shrink-0 ${meta.text}`}>
                                {meta.sign}
                                {formatINR(tx.amount)}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              </div>

              <button
                type="button"
                onClick={() => handleStartListening(true)}
                className="w-full py-3 rounded-2xl bg-[#D84315] text-white font-bold text-xs flex items-center justify-center gap-2 shadow-md cursor-pointer"
              >
                <Mic className="w-4 h-4" />
                <span>Speak Any Question to Bolohisab</span>
              </button>
            </div>
          )}

          {/* ===============================================================
              SCREEN 12: BAHI PILL / FLOATING WIDGET SIMULATOR
             =============================================================== */}
          {step === 'WIDGET_SIMULATOR' && (
            <BahiPillSimulator
              locale={locale}
              existingTransactions={transactions}
              onStartRealMic={() => handleStartListening(false)}
              onSaveDraftsToLedger={async (validDrafts, transcript) => {
                await persistConfirmedDrafts(validDrafts, transcript);
              }}
              onCloseSimulator={() => setStep('HOME')}
            />
          )}
        </main>

        {/* 4-TAB BOTTOM NAVIGATION BAR */}
        {step !== 'LISTENING' && step !== 'ENTRY' && (
          <nav className="h-14 bg-white border-t border-[#E2DCD0] px-2 flex items-center justify-around shrink-0">
            <button
              type="button"
              data-testid="nav-home-btn"
              onClick={() => {
                setAppError(null);
                setStep('HOME');
              }}
              className={`flex flex-col items-center justify-center py-1 px-3 rounded-xl text-[11px] font-bold transition cursor-pointer ${
                step === 'HOME' || step === 'TRANSCRIPTION' || step === 'INTERPRETATION'
                  ? 'text-[#D84315]'
                  : 'text-[#5C574F] hover:text-[#171614]'
              }`}
            >
              <Mic className="w-4 h-4 mb-0.5" />
              <span>Bolo</span>
            </button>

            <button
              type="button"
              data-testid="nav-ledger-btn"
              onClick={() => {
                setAppError(null);
                setStep('LEDGER');
              }}
              className={`flex flex-col items-center justify-center py-1 px-3 rounded-xl text-[11px] font-bold transition cursor-pointer ${
                step === 'LEDGER' || step === 'TX_DETAIL'
                  ? 'text-[#D84315]'
                  : 'text-[#5C574F] hover:text-[#171614]'
              }`}
            >
              <span className="text-xs leading-none mb-0.5 font-mono-num">
                ≡ ({transactions.length})
              </span>
              <span>Khata</span>
            </button>

            <button
              type="button"
              data-testid="nav-people-btn"
              onClick={() => {
                setAppError(null);
                setStep('PEOPLE');
              }}
              className={`flex flex-col items-center justify-center py-1 px-3 rounded-xl text-[11px] font-bold transition cursor-pointer ${
                step === 'PEOPLE' || step === 'PERSON_DETAIL'
                  ? 'text-[#D84315]'
                  : 'text-[#5C574F] hover:text-[#171614]'
              }`}
            >
              <Users className="w-4 h-4 mb-0.5" />
              <span>Udhaar</span>
            </button>

            <button
              type="button"
              data-testid="nav-insights-btn"
              onClick={() => {
                setAppError(null);
                setStep('INSIGHTS');
              }}
              className={`flex flex-col items-center justify-center py-1 px-3 rounded-xl text-[11px] font-bold transition cursor-pointer ${
                step === 'INSIGHTS'
                  ? 'text-[#D84315]'
                  : 'text-[#5C574F] hover:text-[#171614]'
              }`}
            >
              <span className="text-xs leading-none mb-0.5">▤</span>
              <span>Hisaab</span>
            </button>
          </nav>
        )}
      </div>
    </div>
  );
}
