import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';

import { generateTimeline } from '../../core/timer/timeline/generateTimeline';
import { ConfirmDialog, StatusChip } from '../../design-system/components/Controls';
import { Icon } from '../../design-system/components/Icons';
import { useAppServices, useStoreSnapshot } from '../../app/providers/appServicesHooks';
import {
  formatCountdownMs,
  formatDurationLabel,
  formatElapsedMs,
  maxRound,
  phaseLabel,
  segmentTitle,
} from '../../shared/format';

const RING_RADIUS = 104;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

export function WorkoutPlayerPage() {
  const services = useAppServices();
  const state = useStoreSnapshot(services.workout);
  const settingsState = useStoreSnapshot(services.settings);
  const navigate = useNavigate();
  const [confirmEndOpen, setConfirmEndOpen] = useState(false);
  const [controlError, setControlError] = useState<string | null>(null);
  const [audioCheckTick, setAudioCheckTick] = useState(0);

  useEffect(() => {
    if (state.status === 'summary') {
      navigate('/summary', { replace: true });
    }
  }, [state.status, navigate]);

  const context = state.status === 'active' ? state.context : null;
  const timeline = useMemo(() => (context ? generateTimeline(context.protocol) : []), [context]);

  if (state.status !== 'active' || !context) {
    return (
      <div className="page player-page player-page--empty">
        <p className="eyebrow">WORKOUT PLAYER</p>
        <h1 className="page-title">没有正在进行的训练</h1>
        <p className="muted">返回首页选择训练模式开始一次训练。</p>
        <button type="button" className="button button--primary" onClick={() => navigate('/')}>
          返回首页
        </button>
      </div>
    );
  }

  const { session, muted } = state;
  const currentSegment = timeline[session.segmentIndex];
  const nextSegment = timeline[session.segmentIndex + 1];
  const totalPlannedMs = context.protocol.kind === 'open' ? null : (timeline.at(-1)?.endMs ?? 0);
  const currentElapsedMs = Math.max(
    0,
    session.currentSegmentDurationMs - session.currentRemainingMs,
  );
  const isOpenTimer = context.protocol.kind === 'open';

  const displayTime = isOpenTimer
    ? formatElapsedMs(currentElapsedMs, settingsState.ui.showTenths)
    : formatCountdownMs(session.currentRemainingMs, settingsState.ui.showTenths);
  const timerSizeClass =
    displayTime.length <= 4
      ? 'timer-value--xl'
      : displayTime.length === 5
        ? 'timer-value--md'
        : 'timer-value--sm';

  const ringProgress = isOpenTimer
    ? (currentElapsedMs % 60_000) / 60_000
    : session.currentSegmentDurationMs > 0
      ? Math.min(1, currentElapsedMs / session.currentSegmentDurationMs)
      : 0;
  const dashOffset = RING_CIRCUMFERENCE * (1 - Math.min(1, Math.max(0, ringProgress)));

  const completedActualMs = session.completedSegments.reduce(
    (total, record) => total + record.actualDurationMs,
    0,
  );
  const elapsedOverallMs = isOpenTimer
    ? completedActualMs + currentElapsedMs
    : Math.min(totalPlannedMs ?? 0, completedActualMs + currentElapsedMs);
  const overallProgress =
    !isOpenTimer && totalPlannedMs && totalPlannedMs > 0
      ? Math.min(1, elapsedOverallMs / totalPlannedMs)
      : null;

  const totalRounds = maxRound(timeline);
  const currentRound = currentSegment?.round ?? null;
  const phase = currentSegment?.phase ?? 'work';
  const isPaused = session.status === 'paused';
  const audioStatus = services.audioEngine.getStatus();
  void audioCheckTick;

  const dispatch = (command: Parameters<typeof services.workout.dispatch>[0]): void => {
    setControlError(null);
    const result = services.workout.dispatch(command);
    if (result && !result.ok) {
      setControlError('当前状态下无法执行该操作');
    }
  };

  const unlockAudio = async (): Promise<void> => {
    await services.audioEngine.unlock();
    setAudioCheckTick((value) => value + 1);
  };

  const phaseTitle = phaseLabel(phase);
  const statusLabel = isPaused ? '已暂停' : session.status === 'running' ? phaseTitle : '完成';
  const roundText =
    currentRound !== null
      ? `第 ${currentRound} / ${totalRounds ?? currentRound} 轮`
      : session.amrapProgress
        ? `已完成 ${session.amrapProgress.completedRounds} 轮`
        : `阶段 ${session.segmentIndex + 1} / ${timeline.length}`;

  return (
    <div
      className={`page player-page player-page--${phase} ${
        isPaused ? 'player-page--paused' : ''
      } ${settingsState.ui.largeCountdown ? 'player-page--large' : ''}`}
    >
      <header className="player-header">
        <button
          type="button"
          className="icon-button"
          aria-label="返回首页"
          onClick={() => navigate('/')}
        >
          <Icon name="back" />
        </button>
        <div className="player-header__title">
          <p className="eyebrow">{isOpenTimer ? 'OPEN TIMER' : context.planName}</p>
          <h1 className="player-header__name">{context.planName}</h1>
        </div>
        <div className="player-header__status">
          {isPaused ? (
            <StatusChip tone="warning">已暂停</StatusChip>
          ) : (
            <StatusChip tone={phase === 'work' ? 'accent' : phase === 'rest' ? 'info' : 'warning'}>
              {phaseTitle}
            </StatusChip>
          )}
        </div>
      </header>

      <main className="player-main">
        <div className="player-timer-column">
          <div className="player-phase-row">
            <span className="player-phase-label">{statusLabel}</span>
            <span className="player-round-label">{roundText}</span>
          </div>

          <div className="timer-stage" aria-live="off">
            <svg className="timer-ring" viewBox="0 0 240 240" aria-hidden="true">
              <circle cx="120" cy="120" r={RING_RADIUS} className="timer-ring__track" />
              <circle
                cx="120"
                cy="120"
                r={RING_RADIUS}
                className="timer-ring__progress"
                strokeDasharray={RING_CIRCUMFERENCE}
                strokeDashoffset={dashOffset}
                transform="rotate(-90 120 120)"
              />
            </svg>
            <div className="timer-stage__center">
              <div className={`timer-value ${timerSizeClass}`} data-testid="player-timer">
                {displayTime}
              </div>
              <div className="timer-caption">
                {isOpenTimer ? '已用时间' : isPaused ? '计时已冻结' : '剩余时间'}
              </div>
            </div>
          </div>

          <div className="player-current-info">
            <span className="player-current-info__eyebrow">当前</span>
            <strong className="player-current-info__title">
              {currentSegment ? segmentTitle(currentSegment) : '—'}
            </strong>
          </div>

          <div className="overall-progress">
            <div className="overall-progress__meta">
              <span>整体进度</span>
              <span>
                {isOpenTimer
                  ? formatElapsedMs(elapsedOverallMs, false)
                  : `${formatDurationLabel(elapsedOverallMs)} / ${formatDurationLabel(
                      totalPlannedMs ?? 0,
                    )}`}
              </span>
            </div>
            {overallProgress !== null ? (
              <div className="overall-progress__track" aria-hidden="true">
                <div
                  className="overall-progress__fill"
                  style={{ width: `${Math.round(overallProgress * 100)}%` }}
                />
              </div>
            ) : (
              <div className="overall-progress__open">
                <span>不限时训练 · 由你决定何时结束</span>
              </div>
            )}
          </div>
        </div>

        <aside className="player-next-column">
          <div className="next-card">
            <p className="eyebrow">NEXT</p>
            <h2 className="next-card__title">
              {nextSegment ? segmentTitle(nextSegment) : '最后阶段'}
            </h2>
            <p className="next-card__meta">
              {nextSegment
                ? `${phaseLabel(nextSegment.phase)} · ${formatDurationLabel(
                    nextSegment.endMs - nextSegment.startMs,
                  )}`
                : '完成后将进入训练总结'}
            </p>
          </div>

          <div className="player-quick-toggles">
            <button
              type="button"
              className={`toggle-button ${settingsState.audio.soundEnabled ? 'is-on' : ''}`}
              aria-pressed={settingsState.audio.soundEnabled}
              onClick={() => {
                void services.settings.updateAudioSettings({
                  soundEnabled: !settingsState.audio.soundEnabled,
                });
              }}
            >
              <Icon name={settingsState.audio.soundEnabled ? 'sound' : 'mute'} size={20} />
              <span>音效{settingsState.audio.soundEnabled ? '开' : '关'}</span>
            </button>
            <button
              type="button"
              className={`toggle-button ${settingsState.audio.voiceEnabled ? 'is-on' : ''}`}
              aria-pressed={settingsState.audio.voiceEnabled}
              onClick={() => {
                void services.settings.updateAudioSettings({
                  voiceEnabled: !settingsState.audio.voiceEnabled,
                });
              }}
            >
              <Icon name="voice" size={20} />
              <span>语音{settingsState.audio.voiceEnabled ? '开' : '关'}</span>
            </button>
            <button
              type="button"
              className={`toggle-button ${muted ? 'is-danger-on' : ''}`}
              aria-pressed={muted}
              onClick={() => services.workout.setMuted(!muted)}
            >
              <Icon name={muted ? 'mute' : 'sound'} size={20} />
              <span>{muted ? '取消静音' : '快速静音'}</span>
            </button>
          </div>

          <div className="audio-capability-row">
            {audioStatus.audioUnlocked ? (
              <StatusChip tone="success">音频已解锁</StatusChip>
            ) : (
              <button
                type="button"
                className="button button--small button--ghost"
                onClick={() => void unlockAudio()}
              >
                {audioStatus.contextState === 'unavailable' ? '音频不可用' : '点按解锁音频'}
              </button>
            )}
            {!audioStatus.speechAvailable ? (
              <StatusChip tone="neutral">语音不可用</StatusChip>
            ) : null}
            {services.capabilities.wakeLock.apiSupported ? (
              <StatusChip tone="neutral">屏幕常亮支持</StatusChip>
            ) : null}
          </div>
        </aside>
      </main>

      {controlError ? <p className="form-error player-error">{controlError}</p> : null}

      <footer className="player-controls">
        <div className="player-controls__secondary">
          <button
            type="button"
            className="control-button"
            disabled={isPaused || session.segmentIndex === 0}
            onClick={() => dispatch({ type: 'PREVIOUS' })}
          >
            <Icon name="previous" size={20} />
            <span>上一阶段</span>
          </button>
          <button
            type="button"
            className="control-button"
            disabled={isPaused}
            onClick={() => dispatch({ type: 'SKIP' })}
          >
            <Icon name="skip" size={20} />
            <span>跳过</span>
          </button>
        </div>

        <div className="player-controls__primary">
          <button
            type="button"
            className={`primary-control ${isPaused ? 'is-paused' : ''}`}
            aria-label={isPaused ? '继续训练' : '暂停训练'}
            onClick={() => dispatch({ type: isPaused ? 'RESUME' : 'PAUSE' })}
          >
            <Icon name={isPaused ? 'play' : 'pause'} size={34} />
            <span>{isPaused ? '继续' : '暂停'}</span>
          </button>
        </div>

        <div className="player-controls__adjust">
          <button
            type="button"
            className="control-button"
            aria-label="减少 15 秒"
            onClick={() => dispatch({ type: 'ADJUST_TIME', deltaMs: -15_000 })}
          >
            <span>−15s</span>
          </button>
          <button
            type="button"
            className="control-button"
            aria-label="增加 15 秒"
            onClick={() => dispatch({ type: 'ADJUST_TIME', deltaMs: 15_000 })}
          >
            <span>+15s</span>
          </button>
        </div>

        <button
          type="button"
          className="button button--danger-ghost end-button"
          onClick={() => setConfirmEndOpen(true)}
        >
          <Icon name="flag" size={18} /> 结束训练
        </button>
      </footer>

      <ConfirmDialog
        open={confirmEndOpen}
        title="结束当前训练？"
        description={
          isOpenTimer
            ? '将结束本次 Open Timer 并立即查看训练总结。'
            : '将立即停止计时并进入训练总结，已完成的阶段与时间会保留。'
        }
        confirmLabel="结束训练"
        cancelLabel="继续训练"
        danger
        onCancel={() => setConfirmEndOpen(false)}
        onConfirm={() => {
          setConfirmEndOpen(false);
          dispatch({ type: 'CANCEL' });
        }}
      />
    </div>
  );
}
