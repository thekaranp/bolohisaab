import React, { useState } from 'react';
import {
  AlertTriangle,
  Check,
  Info,
  Mic,
  Sparkles,
  X
} from 'lucide-react';
import {
  ParsedTransactionDraft,
  SavedTransaction,
  SpeechLocale,
  TransactionType
} from '../types/ledger';
import { runTransactionPipeline } from '../services/transactionParser';
import { calculateFinancialSummary, getBatchHeadlineMetric } from '../services/pipeline/financialCalculator';

export type WidgetSimulatorState =
  | 'IDLE'
  | 'ACTIVATED'
  | 'LISTENING'
  | 'TRANSCRIBING'
  | 'PROCESSING'
  | 'CONFIRMATION'
  | 'SAVED'
  | 'ERROR';

interface BahiPillSimulatorProps {
  locale: SpeechLocale;
  existingTransactions: SavedTransaction[];
  onStartRealMic: () => void;
  onSaveDraftsToLedger: (drafts: ParsedTransactionDraft[], transcript: string) => Promise<void>;
  onCloseSimulator: () => void;
}

const WIDGET_STATES: Array<{ id: WidgetSimulatorState; label: string }> = [
  { id: 'IDLE', label: '1. Idle' },
  { id: 'ACTIVATED', label: '2. Activated' },
  { id: 'LISTENING', label: '3. Listening' },
  { id: 'TRANSCRIBING', label: '4. Transcribing' },
  { id: 'PROCESSING', label: '5. Processing' },
  { id: 'CONFIRMATION', label: '6. Confirm' },
  { id: 'SAVED', label: '7. Saved' },
  { id: 'ERROR', label: '8. Error' }
];

function formatINR(amount: number | null | undefined): string {
  if (amount === null || amount === undefined || isNaN(amount)) return '₹—';
  return '₹' + Math.abs(Number(amount)).toLocaleString('en-IN');
}

function getSign(type: TransactionType): string {
  if (type === 'INCOME' || type === 'REPAYMENT_IN') return '+';
  if (type === 'EXPENSE' || type === 'REPAYMENT_OUT') return '−';
  if (type === 'LENA') return '↗ ';
  if (type === 'DENA') return '↙ ';
  return '⇄ ';
}

export const BahiPillSimulator: React.FC<BahiPillSimulatorProps> = ({
  locale,
  existingTransactions,
  onStartRealMic,
  onSaveDraftsToLedger,
  onCloseSimulator
}) => {
  const [widgetConcept, setWidgetConcept] = useState<1 | 2 | 3>(1);
  const [widgetState, setWidgetState] = useState<WidgetSimulatorState>('IDLE');
  const [simTranscript, setSimTranscript] = useState<string>(
    'I took ₹4,000 from Mantu, returned ₹3,000, and now ₹1,000 remains.'
  );
  const [isSavingWidget, setIsSavingWidget] = useState<boolean>(false);

  const parseResult = runTransactionPipeline({
    originalTranscript: simTranscript,
    editedTranscript: simTranscript,
    locale,
    existingTransactions
  });

  const summary = calculateFinancialSummary(parseResult.drafts);
  const headline = getBatchHeadlineMetric(summary);

  async function handleConfirmFromWidget() {
    const valid = parseResult.drafts.filter(
      (d) => typeof d.amount === 'number' && !isNaN(d.amount) && d.amount > 0
    );
    if (valid.length === 0) {
      setWidgetState('ERROR');
      return;
    }
    setIsSavingWidget(true);
    try {
      await onSaveDraftsToLedger(valid, simTranscript);
      setWidgetState('SAVED');
    } finally {
      setIsSavingWidget(false);
    }
  }

  return (
    <div
      data-testid="bahi-pill-simulator"
      className="flex-1 flex flex-col bg-[#E5DDD5] relative overflow-hidden"
    >
      {/* EXPLICIT NON-DECEPTIVE BROWSER SIMULATION DISCLOSURE */}
      <div
        data-testid="simulator-disclosure-banner"
        className="bg-[#FEF4E6] border-b border-[#F5D6A7] px-3.5 py-2 flex items-start gap-2 text-[11px] text-[#5C3A08] z-20 shrink-0"
      >
        <Info className="w-4 h-4 text-[#B4690E] shrink-0 mt-0.5" />
        <div className="leading-snug">
          <strong>In-Browser Interactive Simulator:</strong> Previews the future native Android{' '}
          <code>SYSTEM_ALERT_WINDOW</code> overlay. Web browsers cannot float over outside native apps,
          but confirming an entry here <strong>genuinely saves to your Bolohisab Khata</strong>.
        </div>
      </div>

      {/* Top Concept & 8-State Selector Controls */}
      <div className="bg-[#171614] text-white p-3 space-y-2 z-20 shrink-0">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1">
            {([1, 2, 3] as const).map((c) => (
              <button
                key={c}
                type="button"
                data-testid={`widget-concept-${c}`}
                onClick={() => {
                  setWidgetConcept(c);
                  setWidgetState('IDLE');
                }}
                className={`px-2 py-0.5 rounded text-[10px] font-bold transition ${
                  widgetConcept === c
                    ? 'bg-[#D84315] text-white'
                    : 'bg-[#26231F] text-[#A8A298] hover:text-white'
                }`}
              >
                {c === 1 ? '1. Bahi Pill ★' : c === 2 ? '2. Mudra Coin' : '3. Sutra Bar'}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={onCloseSimulator}
            className="text-[11px] text-[#C4BDB2] hover:text-white font-semibold"
          >
            Exit Preview ✕
          </button>
        </div>

        {/* 8 State Switcher Pills */}
        <div className="flex flex-wrap gap-1">
          {WIDGET_STATES.map((st) => (
            <button
              key={st.id}
              type="button"
              data-testid={`widget-state-${st.id}`}
              onClick={() => setWidgetState(st.id)}
              className={`px-2 py-0.5 rounded text-[10px] font-semibold transition ${
                widgetState === st.id
                  ? 'bg-white text-[#171614] font-bold'
                  : 'bg-[#26231F] text-[#C4BDB2] hover:text-white'
              }`}
            >
              {st.label}
            </button>
          ))}
        </div>
      </div>

      {/* Simulated Underlying Phone Context (Supplier Chat Backdrop) */}
      <div className="flex-1 p-3.5 space-y-2.5 overflow-y-auto">
        <div className="bg-[#075E54] text-white px-3 py-2 rounded-xl flex items-center justify-between text-xs font-bold shadow-xs">
          <div className="flex items-center gap-2">
            <span className="w-6 h-6 rounded-full bg-white/20 flex items-center justify-center">
              M
            </span>
            <span>Mantu Wholesale (Sample Background App)</span>
          </div>
          <span className="text-[10px] bg-white/15 px-1.5 py-0.5 rounded">Simulated Host App</span>
        </div>

        <div className="bg-white rounded-xl p-2.5 text-xs max-w-[82%] shadow-xs text-[#171614]">
          Bhaiya 4,000 diye the, usme se 3,000 mil gaye. Ab 1,000 baaki hai.
          <div className="text-[9px] text-[#8C857B] text-right mt-0.5">8:40 PM</div>
        </div>

        <div className="bg-[#DCF8C6] rounded-xl p-2.5 text-xs max-w-[82%] ml-auto shadow-xs text-[#171614]">
          Haan Mantu bhai, main abhi Bolohisab floating pill daba ke bol deta hoon.
          <div className="text-[9px] text-[#5C574F] text-right mt-0.5">8:41 PM ✓✓</div>
        </div>

        {/* Live Sentence Tester for the Widget */}
        <div className="bg-white/95 backdrop-blur rounded-2xl p-3 border border-[#D5CFC2] space-y-2 mt-4">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-bold uppercase tracking-wider text-[#5C574F]">
              Test Sentence in Floating Widget
            </span>
            <button
              type="button"
              onClick={onStartRealMic}
              className="text-[11px] font-bold text-[#D84315] hover:underline flex items-center gap-1"
            >
              <Mic className="w-3 h-3" /> Use Full Real Mic
            </button>
          </div>
          <input
            type="text"
            data-testid="widget-sim-input"
            value={simTranscript}
            onChange={(e) => setSimTranscript(e.target.value)}
            className="w-full px-2.5 py-1.5 rounded-lg bg-[#F6F3EC] border border-[#D5CFC2] text-xs font-semibold text-[#171614]"
          />
          <div className="flex gap-1.5">
            <button
              type="button"
              onClick={() => setWidgetState('CONFIRMATION')}
              className="flex-1 py-1.5 rounded-lg bg-[#171614] text-white text-[11px] font-bold"
            >
              Parse in Widget Overlay →
            </button>
          </div>
        </div>
      </div>

      {/* =====================================================================
          THE FLOATING WIDGET OVERLAY LAYER (All 8 States & 3 Concepts)
         ===================================================================== */}
      <div className="p-3 z-30 shrink-0">
        {widgetState === 'IDLE' && (
          <div className="flex items-center justify-end min-h-[72px] relative">
            {widgetConcept === 1 && (
              <button
                type="button"
                data-testid="widget-idle-trigger"
                onClick={() => setWidgetState('ACTIVATED')}
                className="ml-auto -mr-3 bg-[#171614] text-white w-12 h-14 rounded-l-2xl shadow-2xl border-y-2 border-l-2 border-[#D84315] flex flex-col items-center justify-center gap-0.5 cursor-pointer"
              >
                <span className="w-5 h-5 rounded-full bg-[#D84315] text-white text-[11px] font-bold flex items-center justify-center">
                  ₹
                </span>
                <span className="text-[8px] font-bold tracking-wider uppercase text-[#E6A15C]">
                  Bolo
                </span>
              </button>
            )}
            {widgetConcept === 2 && (
              <button
                type="button"
                data-testid="widget-idle-trigger"
                onClick={() => setWidgetState('ACTIVATED')}
                className="ml-auto bg-[#171614] text-white w-14 h-14 rounded-full shadow-2xl ring-4 ring-[#D84315]/40 flex flex-col items-center justify-center cursor-pointer"
              >
                <span className="text-base font-bold text-[#E6A15C]">₹</span>
                <span className="text-[8px] uppercase font-bold">Mudra</span>
              </button>
            )}
            {widgetConcept === 3 && (
              <button
                type="button"
                data-testid="widget-idle-trigger"
                onClick={() => setWidgetState('ACTIVATED')}
                className="mx-auto bg-[#171614] text-white px-4 py-2 rounded-full shadow-xl border border-[#D84315] flex items-center gap-2 text-xs font-bold cursor-pointer"
              >
                <span className="w-2 h-2 rounded-full bg-[#D84315]" />
                <span>₹ Bolohisab Sutra · Tap to Speak</span>
              </button>
            )}
          </div>
        )}

        {widgetState === 'ACTIVATED' && (
          <div className="bg-[#171614] text-white rounded-2xl p-3.5 shadow-2xl border border-[#D84315] flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-[#D84315] flex items-center justify-center font-bold">
                <Mic className="w-4 h-4 text-white" />
              </div>
              <div>
                <div className="text-xs font-bold">Bolohisab Pill Activated</div>
                <div className="text-[11px] text-[#A8A298]">Ready to listen over current app...</div>
              </div>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setWidgetState('LISTENING')}
                className="px-3 py-1.5 rounded-xl bg-[#D84315] text-xs font-bold"
              >
                Listen →
              </button>
              <button
                type="button"
                onClick={() => setWidgetState('IDLE')}
                className="p-1 text-[#A8A298] hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        {widgetState === 'LISTENING' && (
          <div className="bg-[#171614] text-white rounded-3xl p-4 shadow-2xl border-2 border-[#D84315] space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-[10px] font-bold uppercase tracking-wider text-[#FBE9E3] flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-[#D84315] animate-ping" />
                Listening ({locale})
              </span>
              <button
                type="button"
                onClick={() => setWidgetState('IDLE')}
                className="text-xs text-[#A8A298]"
              >
                ✕
              </button>
            </div>
            <div className="text-xs text-[#EDE8DF] italic truncate">"{simTranscript}"</div>
            <div className="flex justify-between items-center pt-1">
              <button
                type="button"
                onClick={onStartRealMic}
                className="text-[11px] font-bold text-[#E6A15C] underline"
              >
                Switch to Live Mic
              </button>
              <button
                type="button"
                onClick={() => setWidgetState('TRANSCRIBING')}
                className="px-3 py-1 rounded-lg bg-[#D84315] text-white text-xs font-bold"
              >
                Finish Speaking →
              </button>
            </div>
          </div>
        )}

        {widgetState === 'TRANSCRIBING' && (
          <div className="bg-[#171614] text-white rounded-3xl p-4 shadow-2xl border border-[#3A352F] space-y-2">
            <div className="text-[10px] font-bold uppercase tracking-wider text-[#E6A15C]">
              4. Transcribing Speech (Raw Preserved)
            </div>
            <div className="text-xs font-bold leading-snug">"{simTranscript}"</div>
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setWidgetState('PROCESSING')}
                className="px-3 py-1 rounded-lg bg-[#D84315] text-xs font-bold"
              >
                Run 6-Stage Parser →
              </button>
            </div>
          </div>
        )}

        {widgetState === 'PROCESSING' && (
          <div className="bg-[#171614] text-white rounded-3xl p-4 shadow-2xl border border-[#E6A15C] flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <Sparkles className="w-5 h-5 text-[#E6A15C] animate-pulse" />
              <div>
                <div className="text-xs font-bold">5. Segmenting & Reconciling...</div>
                <div className="text-[11px] text-[#A8A298]">
                  Extracted {parseResult.drafts.length} events ·{' '}
                  {parseResult.validation.reconciliationAssertions.length} assertions
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setWidgetState('CONFIRMATION')}
              className="px-3 py-1 rounded-lg bg-[#D84315] text-xs font-bold text-white"
            >
              Review →
            </button>
          </div>
        )}

        {widgetState === 'CONFIRMATION' && (
          <div
            data-testid="widget-confirmation-card"
            className="bg-[#171614] text-white rounded-3xl p-3.5 shadow-2xl border-2 border-[#157A4E] space-y-2.5"
          >
            <div className="flex items-center justify-between">
              <span className="text-[10px] font-bold uppercase tracking-wider text-[#2ECC71]">
                6. Confirm {parseResult.drafts.length}{' '}
                {parseResult.drafts.length === 1 ? 'Entry' : 'Entries'}
              </span>
              <span className="text-[10px] font-mono-num text-[#E6A15C]">
                {headline.label}: {headline.formattedValue}
              </span>
            </div>

            <div className="space-y-1.5 max-h-[130px] overflow-y-auto">
              {parseResult.drafts.map((d) => (
                <div
                  key={d.id}
                  className="bg-[#26231F] rounded-xl p-2 flex items-center justify-between text-xs"
                >
                  <div className="truncate pr-2">
                    <span className="font-bold text-white">{d.category}</span>
                    {d.person && <span className="text-[#E6A15C]"> · {d.person}</span>}
                    <div className="text-[10px] text-[#A8A298]">{d.type}</div>
                  </div>
                  <span className="font-mono-num font-bold text-[#2ECC71] shrink-0">
                    {getSign(d.type)}
                    {formatINR(d.amount)}
                  </span>
                </div>
              ))}
            </div>

            {parseResult.validation.reconciliationAssertions.map((ra, idx) => (
              <div
                key={idx}
                className="text-[10px] px-2.5 py-1.5 rounded-lg bg-[#112A1F] text-[#2ECC71] border border-[#157A4E]"
              >
                {ra.message}
              </div>
            ))}

            <div className="flex gap-2 pt-1">
              <button
                type="button"
                data-testid="widget-confirm-save-btn"
                disabled={isSavingWidget || parseResult.hasErrors}
                onClick={handleConfirmFromWidget}
                className="flex-1 py-2 rounded-xl bg-[#157A4E] hover:bg-[#11633F] disabled:opacity-50 text-white font-bold text-xs cursor-pointer"
              >
                {isSavingWidget ? 'Saving...' : '✓ Confirm & Save to Khata'}
              </button>
              <button
                type="button"
                onClick={() => setWidgetState('IDLE')}
                className="px-3 py-2 rounded-xl bg-[#26231F] text-xs font-semibold text-[#C4BDB2]"
              >
                Cancel
              </button>
            </div>
          </div>
        )}

        {widgetState === 'SAVED' && (
          <div
            data-testid="widget-saved-pill"
            className="bg-[#157A4E] text-white rounded-full px-4 py-3 shadow-2xl flex items-center justify-between"
          >
            <div className="flex items-center gap-2">
              <span className="w-5 h-5 rounded-full bg-white text-[#157A4E] font-bold text-xs flex items-center justify-center">
                <Check className="w-3.5 h-3.5" />
              </span>
              <span className="text-xs font-bold">
                7. Saved to Bolohisab Khata ({headline.formattedValue})!
              </span>
            </div>
            <button
              type="button"
              onClick={() => setWidgetState('IDLE')}
              className="text-[11px] underline font-semibold"
            >
              Dock Pill
            </button>
          </div>
        )}

        {widgetState === 'ERROR' && (
          <div className="bg-[#171614] text-white rounded-3xl p-3.5 shadow-2xl border-2 border-[#F59E0B] space-y-2">
            <div className="flex items-center gap-1.5 text-xs font-bold text-[#F59E0B]">
              <AlertTriangle className="w-4 h-4" />
              <span>8. Clarification Needed (Amount Missing)</span>
            </div>
            <p className="text-[11px] text-[#C4BDB2]">
              Could not determine an amount from speech. Choose a quick amount or re-speak:
            </p>
            <div className="flex items-center gap-1.5">
              {[500, 1000, 2000].map((amt) => (
                <button
                  key={amt}
                  type="button"
                  onClick={() => {
                    setSimTranscript(`Ramesh ko ${amt} udhaar diye`);
                    setWidgetState('CONFIRMATION');
                  }}
                  className="px-2.5 py-1 rounded-lg bg-[#26231F] hover:bg-[#D84315] text-xs font-mono-num font-bold"
                >
                  ₹{amt}
                </button>
              ))}
              <button
                type="button"
                onClick={() => setWidgetState('LISTENING')}
                className="ml-auto px-2.5 py-1 rounded-lg bg-[#D84315] text-xs font-bold"
              >
                Retry
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
