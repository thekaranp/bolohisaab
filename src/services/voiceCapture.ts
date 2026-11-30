import { AppErrorState, SpeechLocale } from '../types/ledger';

export interface VoiceCaptureCallbacks {
  onStatusChange: (status: 'IDLE' | 'REQUESTING_MIC' | 'LISTENING' | 'STOPPING' | 'ERROR') => void;
  onTranscriptUpdate: (interimText: string, finalText: string) => void;
  onAudioLevel: (bars: number[]) => void;
  onAudioBlobReady: (blob: Blob | null, mimeType: string) => void;
  onError: (error: AppErrorState) => void;
}

// Type definitions for Web Speech API
interface SpeechRecognitionEvent extends Event {
  resultIndex: number;
  results: SpeechRecognitionResultList;
}

interface SpeechRecognitionErrorEvent extends Event {
  error: string;
  message?: string;
}

export class RealVoiceCaptureEngine {
  private mediaStream: MediaStream | null = null;
  private audioContext: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private mediaRecorder: MediaRecorder | null = null;
  private recordedChunks: Blob[] = [];
  private recognition: any = null;
  private rafId: number | null = null;
  private isListening = false;
  private accumulatedFinal = '';
  private currentInterim = '';

  public static isWebSpeechSupported(): boolean {
    if (typeof window === 'undefined') return false;
    return Boolean((window as any).SpeechRecognition || (window as any).webkitSpeechRecognition);
  }

  public static isMediaDevicesSupported(): boolean {
    if (typeof navigator === 'undefined') return false;
    return Boolean(navigator.mediaDevices && navigator.mediaDevices.getUserMedia);
  }

  public async startCapture(locale: SpeechLocale, callbacks: VoiceCaptureCallbacks): Promise<void> {
    this.cleanup();
    this.accumulatedFinal = '';
    this.currentInterim = '';
    this.recordedChunks = [];

    if (!RealVoiceCaptureEngine.isMediaDevicesSupported()) {
      callbacks.onStatusChange('ERROR');
      callbacks.onError({
        code: 'MIC_NOT_FOUND',
        title: 'Microphone API Unavailable',
        message: 'Your browser cannot access the microphone. Ensure you are on HTTPS or localhost.',
        recoverableAction: 'Use HTTPS / localhost or type/edit your transcript below.'
      });
      return;
    }

    callbacks.onStatusChange('REQUESTING_MIC');

    // 1. Request actual hardware microphone stream
    try {
      this.mediaStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true
        }
      });
    } catch (err: any) {
      callbacks.onStatusChange('ERROR');
      const name = err?.name || '';
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        callbacks.onError({
          code: 'MIC_PERMISSION_DENIED',
          title: 'Microphone Permission Denied',
          message: 'Bolohisab needs microphone permission to hear your voice transaction. Please allow microphone access in your browser address bar settings.',
          recoverableAction: 'Allow microphone permission and tap Speak again.'
        });
      } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
        callbacks.onError({
          code: 'MIC_NOT_FOUND',
          title: 'No Microphone Detected',
          message: 'No physical microphone was found on this device. Please connect a microphone or headset.',
          recoverableAction: 'Connect a microphone and try again.'
        });
      } else {
        callbacks.onError({
          code: 'MIC_BUSY_OR_FAILED',
          title: 'Could Not Start Microphone',
          message: err?.message || 'Another application may be using the microphone.',
          recoverableAction: 'Close other recording apps and retry.'
        });
      }
      return;
    }

    this.isListening = true;
    callbacks.onStatusChange('LISTENING');

    // 2. Start real-time Web Audio frequency / waveform analyzer
    try {
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      this.audioContext = new AudioCtx();
      const source = this.audioContext.createMediaStreamSource(this.mediaStream);
      this.analyser = this.audioContext.createAnalyser();
      this.analyser.fftSize = 64;
      this.analyser.smoothingTimeConstant = 0.75;
      source.connect(this.analyser);
      this.startWaveformLoop(callbacks.onAudioLevel);
    } catch {
      // Non-fatal if AudioContext visualization fails
    }

    // 3. Start MediaRecorder to capture actual audio buffer (used for playback or Gemini multimodal STT)
    try {
      const preferredMime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : MediaRecorder.isTypeSupported('audio/mp4')
        ? 'audio/mp4'
        : '';
      this.mediaRecorder = preferredMime
        ? new MediaRecorder(this.mediaStream, { mimeType: preferredMime })
        : new MediaRecorder(this.mediaStream);

      this.mediaRecorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          this.recordedChunks.push(ev.data);
        }
      };

      this.mediaRecorder.onstop = () => {
        const mimeType = this.mediaRecorder?.mimeType || 'audio/webm';
        const blob = this.recordedChunks.length > 0 ? new Blob(this.recordedChunks, { type: mimeType }) : null;
        callbacks.onAudioBlobReady(blob, mimeType);
      };

      this.mediaRecorder.start(250);
    } catch {
      // Continue with Web Speech API even if MediaRecorder isn't available
    }

    // 4. Start Web Speech API real-time SpeechRecognition
    const SpeechRec = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SpeechRec) {
      // Browser supports getUserMedia/MediaRecorder (e.g. Firefox) but not Web Speech API
      callbacks.onError({
        code: 'STT_UNSUPPORTED',
        title: 'Browser Speech-to-Text Not Built-In',
        message: 'Your microphone is recording audio, but this browser does not include native Web Speech recognition. Configure a Gemini API key in Engine Settings for direct Audio-to-Transaction transcription, or use Chrome / Edge / Android Chrome.',
        recoverableAction: 'Open Engine Settings to add a Gemini key, or edit the transcript manually after stopping.'
      });
      return;
    }

    try {
      this.recognition = new SpeechRec();
      this.recognition.lang = locale; // 'hi-IN' or 'en-IN'
      this.recognition.continuous = true;
      this.recognition.interimResults = true;
      this.recognition.maxAlternatives = 1;

      this.recognition.onresult = (event: SpeechRecognitionEvent) => {
        let interim = '';
        let finalChunk = '';

        for (let i = event.resultIndex; i < event.results.length; i++) {
          const res = event.results[i];
          const transcript = res[0]?.transcript || '';
          if (res.isFinal) {
            finalChunk += transcript + ' ';
          } else {
            interim += transcript;
          }
        }

        if (finalChunk) {
          this.accumulatedFinal = (this.accumulatedFinal + ' ' + finalChunk).replace(/\s+/g, ' ').trim();
        }
        this.currentInterim = interim.trim();
        callbacks.onTranscriptUpdate(this.currentInterim, this.accumulatedFinal);
      };

      this.recognition.onerror = (event: SpeechRecognitionErrorEvent) => {
        if (!this.isListening) return;
        if (event.error === 'no-speech') {
          callbacks.onError({
            code: 'STT_NO_SPEECH',
            title: 'Koi Awaaz Sunai Nahi Di (No Speech Detected)',
            message: 'We could not hear any speech from your microphone. Please speak clearly close to the mic.',
            recoverableAction: 'Tap Speak Again or type your sentence directly.'
          });
        } else if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
          callbacks.onError({
            code: 'MIC_PERMISSION_DENIED',
            title: 'Speech Recognition Blocked',
            message: 'Speech recognition permission was denied by the browser.',
            recoverableAction: 'Enable microphone & speech permissions in browser settings.'
          });
        } else if (event.error !== 'aborted') {
          callbacks.onError({
            code: 'STT_NETWORK_OR_ENGINE_ERROR',
            title: `Speech Engine Error (${event.error})`,
            message: 'The browser speech engine encountered a connection or service interruption.',
            recoverableAction: 'You can still edit your transcript or use Gemini Audio mode.'
          });
        }
      };

      this.recognition.onend = () => {
        // If user is still holding/listening and recognition auto-stopped after a pause, restart seamlessly
        if (this.isListening) {
          try {
            this.recognition?.start();
          } catch {
            // Ignore restart race condition
          }
        }
      };

      this.recognition.start();
    } catch (err: any) {
      callbacks.onError({
        code: 'STT_NETWORK_OR_ENGINE_ERROR',
        title: 'Failed to Start Speech Recognition',
        message: err?.message || 'Unable to initialize speech recognition engine.',
        recoverableAction: 'Try Chrome / Android browser or configure Gemini Audio STT.'
      });
    }
  }

  public stopCapture(callbacks?: Pick<VoiceCaptureCallbacks, 'onStatusChange'>): string {
    this.isListening = false;
    callbacks?.onStatusChange('STOPPING');

    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }

    if (this.recognition) {
      try {
        this.recognition.onend = null;
        this.recognition.stop();
      } catch {
        // Ignore
      }
      this.recognition = null;
    }

    if (this.mediaRecorder && this.mediaRecorder.state !== 'inactive') {
      try {
        this.mediaRecorder.stop();
      } catch {
        // Ignore
      }
    }

    if (this.mediaStream) {
      this.mediaStream.getTracks().forEach((t) => t.stop());
      this.mediaStream = null;
    }

    if (this.audioContext && this.audioContext.state !== 'closed') {
      this.audioContext.close().catch(() => {});
      this.audioContext = null;
    }

    const fullTranscript = [this.accumulatedFinal, this.currentInterim]
      .filter(Boolean)
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();

    callbacks?.onStatusChange('IDLE');
    return fullTranscript;
  }

  public cleanup(): void {
    this.stopCapture();
  }

  private startWaveformLoop(onAudioLevel: (bars: number[]) => void): void {
    if (!this.analyser) return;
    const bufferLength = this.analyser.frequencyBinCount;
    const dataArray = new Uint8Array(bufferLength);

    const tick = () => {
      if (!this.isListening || !this.analyser) return;
      this.analyser.getByteFrequencyData(dataArray);

      const numBars = 16;
      const bars: number[] = [];
      for (let i = 0; i < numBars; i++) {
        const idx = Math.min(bufferLength - 1, Math.floor((i / numBars) * (bufferLength * 0.75)));
        const val = dataArray[idx] || 0;
        // Map 0..255 to 14..100 percentage height
        const normalized = Math.max(14, Math.min(100, Math.round((val / 255) * 95 + 14)));
        bars.push(normalized);
      }

      onAudioLevel(bars);
      this.rafId = requestAnimationFrame(tick);
    };

    this.rafId = requestAnimationFrame(tick);
  }
}
