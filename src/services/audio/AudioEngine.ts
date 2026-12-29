import type { WorkoutEvent } from '../../core/events/WorkoutEvent';
import type { Clock } from '../../core/timer/clock/Clock';
import type { WorkoutRuntime } from '../../core/timer/engine/WorkoutRuntime';
import type { PageLifecycle } from '../../platform/visibility/PageLifecycle';
import type { AudioContextController, AudioContextState } from './AudioContextController';
import { AudioError } from './AudioError';
import {
  mapWorkoutEventToAudioCue,
  type AudioCue,
  type AudioCueKind,
  type AudioPriority,
} from './AudioEventMapper';
import type { AudioRenderer, TonePlayback } from './AudioRenderer';
import {
  DEFAULT_AUDIO_SETTINGS,
  mergeAudioSettings,
  normalizeAudioSettings,
  type AudioSettings,
} from './AudioSettings';
import { SpeechEngine, type SpeechSynthesisAdapter } from './SpeechEngine';
import { getAudioTheme } from './AudioTheme';
import { resolveVoicePhrase, type VoicePhraseKey } from './VoicePhrases';

export const DEFAULT_MAX_TONE_QUEUE_SIZE = 16;
export const DEFAULT_TONE_TTL_MS = 1_500;
export const DEFAULT_SPEECH_TTL_MS = 3_000;
export const COUNTDOWN_SPEECH_TTL_MS = 900;
export const ACTION_NAME_SPEECH_TTL_MS = 2_000;

export interface AudioEngineOptions {
  readonly renderer: AudioRenderer;
  readonly speechAdapter: SpeechSynthesisAdapter;
  readonly audioContext: AudioContextController;
  readonly clock: Clock;
  readonly lifecycle?: PageLifecycle;
  readonly settings?: unknown;
  readonly onError?: (error: AudioError) => void;
  readonly maxToneQueueSize?: number;
  readonly maxSpeechQueueSize?: number;
  readonly toneTtlMs?: number;
  readonly speechTtlMs?: number;
  readonly countdownSpeechTtlMs?: number;
  readonly actionNameSpeechTtlMs?: number;
}

export interface AudioEngineStatus {
  readonly contextState: AudioContextState;
  readonly audioUnlocked: boolean;
  readonly tonesPlayable: boolean;
  readonly speechAvailable: boolean;
  readonly muted: boolean;
  readonly soundEnabled: boolean;
  readonly voiceEnabled: boolean;
  readonly activeTone: boolean;
  readonly queuedTones: number;
  readonly speechSpeaking: boolean;
  readonly queuedSpeech: number;
}

interface ToneQueueItem {
  readonly id: string;
  readonly kind: AudioCueKind;
  readonly priority: AudioPriority;
  readonly expiresAtMonotonicMs: number | null;
}

interface ToneQueueEntry {
  readonly item: ToneQueueItem;
  readonly sequence: number;
}

interface ActiveTone {
  readonly item: ToneQueueItem;
  readonly playback: TonePlayback;
}

export class AudioEngine {
  private readonly renderer: AudioRenderer;
  private readonly audioContext: AudioContextController;
  private readonly clock: Clock;
  private readonly speechEngine: SpeechEngine;
  private readonly onError: ((error: AudioError) => void) | undefined;
  private readonly maxToneQueueSize: number;
  private readonly toneTtlMs: number;
  private readonly speechTtlMs: number;
  private readonly countdownSpeechTtlMs: number;
  private readonly actionNameSpeechTtlMs: number;
  private readonly contextUnsubscribe: () => void;
  private readonly lifecycleUnsubscribe: (() => void) | null;

  private settings: AudioSettings;
  private muted = false;
  private activeTone: ActiveTone | null = null;
  private toneQueue: ToneQueueEntry[] = [];
  private toneSequence = 1;
  private processedEventIds = new Set<string>();
  private currentSessionId: string | null = null;
  private previewCounter = 0;

  constructor(options: AudioEngineOptions) {
    this.renderer = options.renderer;
    this.audioContext = options.audioContext;
    this.clock = options.clock;
    this.onError = options.onError;
    this.settings = normalizeAudioSettings(options.settings ?? DEFAULT_AUDIO_SETTINGS);
    this.maxToneQueueSize = this.validatePositiveInt(
      options.maxToneQueueSize ?? DEFAULT_MAX_TONE_QUEUE_SIZE,
      'maxToneQueueSize',
    );
    this.toneTtlMs = this.validateNonNegativeNumber(
      options.toneTtlMs ?? DEFAULT_TONE_TTL_MS,
      'toneTtlMs',
    );
    this.speechTtlMs = this.validateNonNegativeNumber(
      options.speechTtlMs ?? DEFAULT_SPEECH_TTL_MS,
      'speechTtlMs',
    );
    this.countdownSpeechTtlMs = this.validateNonNegativeNumber(
      options.countdownSpeechTtlMs ?? COUNTDOWN_SPEECH_TTL_MS,
      'countdownSpeechTtlMs',
    );
    this.actionNameSpeechTtlMs = this.validateNonNegativeNumber(
      options.actionNameSpeechTtlMs ?? ACTION_NAME_SPEECH_TTL_MS,
      'actionNameSpeechTtlMs',
    );

    this.speechEngine = new SpeechEngine({
      adapter: options.speechAdapter,
      clock: options.clock,
      ...(options.maxSpeechQueueSize !== undefined
        ? { maxQueueSize: options.maxSpeechQueueSize }
        : {}),
      onError: (error) => this.report(error),
    });
    this.contextUnsubscribe = this.audioContext.subscribe((state) => {
      this.handleContextStateChange(state);
    });
    this.lifecycleUnsubscribe =
      options.lifecycle?.subscribe((event) => {
        if (event === 'visible') {
          void this.handlePageVisible();
        }
      }) ?? null;
  }

  /** 可直接作为 Runtime 事件监听器（保留 this 绑定）。 */
  handleEvent = (event: WorkoutEvent): void => {
    try {
      if (this.currentSessionId !== null && this.currentSessionId !== event.sessionId) {
        this.resetSessionInternal();
      }
      this.currentSessionId = event.sessionId;
      if (this.processedEventIds.has(event.id)) {
        return;
      }
      this.processedEventIds.add(event.id);
      if (this.muted) {
        return;
      }
      const cue = mapWorkoutEventToAudioCue(event);
      if (this.settings.soundEnabled) {
        this.enqueueTone(cue.kind, cue.eventId, cue.priority, this.toneTtlMs);
      }
      if (this.settings.voiceEnabled) {
        this.enqueueCueSpeech(cue);
      }
    } catch (error) {
      this.report(
        new AudioError(
          'AUDIO_PLAYBACK_FAILED',
          error instanceof Error ? error.message : String(error),
          error,
        ),
      );
    }
  };

  attach(runtime: Pick<WorkoutRuntime, 'addEventListener'>): () => void {
    return runtime.addEventListener(this.handleEvent);
  }

  getSettings(): AudioSettings {
    return this.settings;
  }

  updateSettings(patch: Partial<AudioSettings> | Record<string, unknown>): void {
    try {
      this.settings = mergeAudioSettings(this.settings, patch);
      if (!this.settings.soundEnabled || this.muted) {
        this.stopAndClearTones();
      }
      if (!this.settings.voiceEnabled) {
        this.speechEngine.cancelAll();
      }
    } catch (error) {
      this.report(
        new AudioError(
          'AUDIO_PLAYBACK_FAILED',
          error instanceof Error ? error.message : String(error),
          error,
        ),
      );
    }
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (muted) {
      this.stopAndClearTones();
      this.speechEngine.cancelAll();
    }
  }

  isMuted(): boolean {
    return this.muted;
  }

  cancelAll(): void {
    this.stopAndClearTones();
    this.speechEngine.cancelAll();
  }

  resetSession(): void {
    this.resetSessionInternal();
  }

  async unlock(): Promise<boolean> {
    this.speechEngine.prime();
    if (!this.audioContext.isSupported()) {
      this.report(new AudioError('AUDIO_CONTEXT_UNSUPPORTED', '当前环境不支持 AudioContext'));
      this.syncContextState();
      return false;
    }
    try {
      await this.audioContext.unlock();
      const state = this.audioContext.getState();
      this.syncContextState(state);
      if (state !== 'running') {
        this.report(new AudioError('AUDIO_UNLOCK_FAILED', `AudioContext 状态为 ${state}`));
        return false;
      }
      return true;
    } catch (error) {
      this.report(
        new AudioError(
          'AUDIO_UNLOCK_FAILED',
          error instanceof Error ? error.message : String(error),
          error,
        ),
      );
      this.syncContextState();
      return false;
    }
  }

  /** 页面重新可见时检查 AudioContext；仅尝试恢复已存在但 suspended/interrupted 的上下文。 */
  async handlePageVisible(): Promise<void> {
    this.syncContextState();
    const state = this.audioContext.getState();
    if (state !== 'suspended' && state !== 'interrupted') {
      return;
    }
    try {
      await this.audioContext.resume();
      this.syncContextState();
    } catch (error) {
      this.report(
        new AudioError(
          'AUDIO_RESUME_FAILED',
          error instanceof Error ? error.message : String(error),
          error,
        ),
      );
      this.syncContextState();
    }
  }

  previewSound(cueKind: AudioCueKind = 'work-start'): void {
    if (this.muted) {
      return;
    }
    this.previewCounter += 1;
    this.enqueueTone(cueKind, `preview:${cueKind}:${this.previewCounter}`, 0, this.toneTtlMs);
  }

  previewVoice(): void {
    if (this.muted) {
      return;
    }
    this.previewCounter += 1;
    this.speechEngine.enqueue({
      id: `preview:voice:${this.previewCounter}`,
      priority: 0,
      text: resolveVoicePhrase('ready', this.settings.voiceLanguage),
      language: this.settings.voiceLanguage,
      volume: this.settings.voiceVolume,
      rate: this.settings.voiceRate,
      ttlMs: this.speechTtlMs,
    });
  }

  announceLastRound(): void {
    if (this.muted || !this.settings.voiceEnabled) {
      return;
    }
    this.previewCounter += 1;
    this.speechEngine.enqueue({
      id: `manual:last-round:${this.previewCounter}`,
      priority: 1,
      text: resolveVoicePhrase('last-round', this.settings.voiceLanguage),
      language: this.settings.voiceLanguage,
      volume: this.settings.voiceVolume,
      rate: this.settings.voiceRate,
      ttlMs: this.speechTtlMs,
    });
  }

  getStatus(): AudioEngineStatus {
    const contextState = this.audioContext.getState();
    const audioUnlocked = contextState === 'running';
    return {
      contextState,
      audioUnlocked,
      tonesPlayable: audioUnlocked && this.renderer.isAvailable(),
      speechAvailable: this.speechEngine.isAvailable(),
      muted: this.muted,
      soundEnabled: this.settings.soundEnabled,
      voiceEnabled: this.settings.voiceEnabled,
      activeTone: this.activeTone !== null,
      queuedTones: this.toneQueue.length,
      speechSpeaking: this.speechEngine.isSpeaking(),
      queuedSpeech: this.speechEngine.getQueueSize(),
    };
  }

  dispose(): void {
    this.cancelAll();
    this.contextUnsubscribe();
    this.lifecycleUnsubscribe?.();
    this.speechEngine.dispose();
  }

  private resetSessionInternal(): void {
    this.stopAndClearTones();
    this.speechEngine.cancelAll();
    this.processedEventIds.clear();
    this.currentSessionId = null;
  }

  private handleContextStateChange(state: AudioContextState): void {
    if (state !== 'running') {
      this.stopAndClearTones();
    }
    if (state === 'interrupted') {
      this.report(new AudioError('AUDIO_INTERRUPTED', 'AudioContext 被系统中断'));
    }
  }

  private syncContextState(state: AudioContextState = this.audioContext.getState()): void {
    if (state !== 'running') {
      this.stopAndClearTones();
    }
  }

  private canPlayTones(): boolean {
    return this.audioContext.getState() === 'running' && this.renderer.isAvailable();
  }

  private enqueueTone(
    kind: AudioCueKind,
    id: string,
    priority: AudioPriority,
    ttlMs: number,
  ): void {
    if (this.muted || !this.canPlayTones()) {
      return;
    }
    if (this.activeTone?.item.id === id || this.toneQueue.some((entry) => entry.item.id === id)) {
      return;
    }
    const now = this.currentMonotonicMs();
    const expiresAtMonotonicMs = Number.isFinite(ttlMs) ? now + Math.max(0, ttlMs) : null;
    if (expiresAtMonotonicMs !== null && expiresAtMonotonicMs <= now) {
      return;
    }
    if (this.activeTone && priority < this.activeTone.item.priority) {
      this.stopActiveTone();
    }
    this.toneQueue = this.toneQueue.filter((entry) => entry.item.priority <= priority);
    this.toneQueue.push({
      item: { id, kind, priority, expiresAtMonotonicMs },
      sequence: this.toneSequence,
    });
    this.toneSequence += 1;
    this.toneQueue.sort((a, b) => a.item.priority - b.item.priority || a.sequence - b.sequence);
    while (this.toneQueue.length > this.maxToneQueueSize) {
      this.toneQueue.pop();
    }
    this.processToneQueue();
  }

  private processToneQueue(): void {
    if (this.activeTone || this.muted || !this.canPlayTones()) {
      return;
    }
    for (;;) {
      const now = this.currentMonotonicMs();
      this.toneQueue = this.toneQueue.filter(
        (entry) =>
          entry.item.expiresAtMonotonicMs === null || entry.item.expiresAtMonotonicMs > now,
      );
      const next = this.toneQueue.shift();
      if (!next) {
        return;
      }
      const theme = getAudioTheme(this.settings.soundTheme);
      const pattern = theme.patterns[next.item.kind];
      let playback: TonePlayback;
      try {
        playback = this.renderer.playTone(pattern, {
          id: next.item.id,
          volume: this.settings.soundVolume,
        });
      } catch (error) {
        this.report(
          new AudioError(
            'AUDIO_PLAYBACK_FAILED',
            error instanceof Error ? error.message : String(error),
            error,
          ),
        );
        continue;
      }
      const active: ActiveTone = { item: next.item, playback };
      this.activeTone = active;
      playback.finished.then(
        () => {
          if (this.activeTone === active) {
            this.activeTone = null;
            this.processToneQueue();
          }
        },
        (error: unknown) => {
          if (this.activeTone === active) {
            this.activeTone = null;
            this.report(
              new AudioError(
                'AUDIO_PLAYBACK_FAILED',
                error instanceof Error ? error.message : String(error),
                error,
              ),
            );
            this.processToneQueue();
          }
        },
      );
      return;
    }
  }

  private stopActiveTone(): void {
    const active = this.activeTone;
    if (!active) {
      return;
    }
    this.activeTone = null;
    try {
      active.playback.stop();
    } catch (error) {
      this.report(
        new AudioError(
          'AUDIO_PLAYBACK_FAILED',
          error instanceof Error ? error.message : String(error),
          error,
        ),
      );
    }
  }

  private stopAndClearTones(): void {
    this.stopActiveTone();
    this.toneQueue = [];
    try {
      this.renderer.stopAll();
    } catch (error) {
      this.report(
        new AudioError(
          'AUDIO_PLAYBACK_FAILED',
          error instanceof Error ? error.message : String(error),
          error,
        ),
      );
    }
  }

  private enqueueCueSpeech(cue: AudioCue): void {
    const language = this.settings.voiceLanguage;
    const common = {
      language,
      volume: this.settings.voiceVolume,
      rate: this.settings.voiceRate,
    };
    const enqueuePhrase = (
      phrase: VoicePhraseKey,
      priority: AudioPriority,
      ttlMs: number,
      suffix = 'speech',
    ): void => {
      this.speechEngine.enqueue({
        id: `${cue.eventId}:${suffix}`,
        priority,
        text: resolveVoicePhrase(phrase, language),
        ...common,
        ttlMs,
      });
    };

    switch (cue.kind) {
      case 'ready-ending':
        enqueuePhrase('ready', 1, this.speechTtlMs);
        break;
      case 'work-start': {
        enqueuePhrase('work', 0, this.speechTtlMs);
        const exerciseName = cue.displayName?.trim();
        if (this.settings.announceExerciseNames && exerciseName) {
          this.speechEngine.enqueue({
            id: `${cue.eventId}:exercise`,
            priority: 2,
            text: exerciseName,
            ...common,
            ttlMs: this.actionNameSpeechTtlMs,
          });
        }
        break;
      }
      case 'rest-start':
        enqueuePhrase('rest', 1, this.speechTtlMs);
        break;
      case 'countdown': {
        if (this.settings.announceCountdown && cue.countdownSeconds !== undefined) {
          const phrase = `countdown-${cue.countdownSeconds}` as VoicePhraseKey;
          enqueuePhrase(phrase, 2, this.countdownSpeechTtlMs, 'countdown');
        }
        break;
      }
      case 'segment-completed':
        break;
      case 'workout-completed':
        enqueuePhrase('workout-complete', 0, this.speechTtlMs);
        break;
    }
  }

  private currentMonotonicMs(): number {
    const value = this.clock.monotonicNow();
    return Number.isFinite(value) && value >= 0 ? value : 0;
  }

  private validatePositiveInt(value: number, name: string): number {
    if (!Number.isSafeInteger(value) || value <= 0) {
      throw new RangeError(`${name} 必须是正整数`);
    }
    return value;
  }

  private validateNonNegativeNumber(value: number, name: string): number {
    if (!Number.isFinite(value) || value < 0) {
      throw new RangeError(`${name} 必须是非负有限数字`);
    }
    return value;
  }

  private report(error: AudioError): void {
    try {
      this.onError?.(error);
    } catch {
      // 上层错误回调失败不得影响音频或 Runtime
    }
  }
}
