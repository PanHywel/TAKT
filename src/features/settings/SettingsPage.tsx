import { useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';

import { PageHeader } from '../../design-system/components/PageHeader';
import {
  DurationField,
  NumberField,
  SegmentedOption,
  StatusChip,
  Toggle,
} from '../../design-system/components/Controls';
import { Icon } from '../../design-system/components/Icons';
import { useAppServices, useStoreSnapshot } from '../../app/providers/appServicesHooks';
import { downloadJsonFile, readTextFile } from '../../platform/files/BrowserFileTransfer';
import type { SoundTheme, VoiceLanguage } from '../../services/audio/AudioSettings';
import type { AudioCueKind } from '../../services/audio/AudioEventMapper';
import { parseBackupPayload, type TaktBackup } from '../../services/settings/BackupService';

const PREVIEW_CUES: ReadonlyArray<{ readonly kind: AudioCueKind; readonly label: string }> = [
  { kind: 'ready-ending', label: '热身结束' },
  { kind: 'work-start', label: '运动开始' },
  { kind: 'rest-start', label: '休息开始' },
  { kind: 'countdown', label: '倒数' },
  { kind: 'segment-completed', label: '阶段完成' },
  { kind: 'workout-completed', label: '训练完成' },
];

function RangeField({
  label,
  value,
  min,
  max,
  step,
  displayValue,
  onChange,
}: {
  readonly label: string;
  readonly value: number;
  readonly min: number;
  readonly max: number;
  readonly step: number;
  readonly displayValue: string;
  readonly onChange: (value: number) => void;
}) {
  return (
    <label className="range-field">
      <span className="range-field__header">
        <span className="field__label">{label}</span>
        <span className="range-field__value">{displayValue}</span>
      </span>
      <input
        className="range-input"
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(event) => onChange(Number(event.target.value))}
      />
    </label>
  );
}

const THEME_OPTIONS: ReadonlyArray<{
  readonly value: SoundTheme;
  readonly label: string;
  readonly description: string;
}> = [
  { value: 'tactical', label: 'TACTICAL', description: '专业电子设备' },
  { value: 'classic', label: 'CLASSIC', description: '传统计时器' },
  { value: 'subtle', label: 'SUBTLE', description: '轻柔低刺激' },
];

const LANGUAGE_OPTIONS: ReadonlyArray<{ readonly value: VoiceLanguage; readonly label: string }> = [
  { value: 'zh-CN', label: '中文' },
  { value: 'en-US', label: 'English' },
];

export function SettingsPage() {
  const services = useAppServices();
  const settings = useStoreSnapshot(services.settings);
  const pwaStatus = useStoreSnapshot(services.pwaStatus);
  const navigate = useNavigate();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [pendingImport, setPendingImport] = useState<TaktBackup | null>(null);
  const [importing, setImporting] = useState(false);

  const { audio, ui } = settings;
  const audioStatus = services.audioEngine.getStatus();

  const updateAudio = (
    patch: Parameters<typeof services.settings.updateAudioSettings>[0],
  ): void => {
    void services.settings.updateAudioSettings(patch);
  };

  const previewTone = async (kind: AudioCueKind = 'work-start'): Promise<void> => {
    await services.audioEngine.unlock();
    services.settings.previewSound(kind);
  };

  const previewVoice = async (): Promise<void> => {
    await services.audioEngine.unlock();
    services.settings.previewVoice();
  };

  const exportData = async (): Promise<void> => {
    try {
      const backup = await services.backup.createBackup();
      const timestamp = new Date(backup.exportedAtWallMs).toISOString().slice(0, 10);
      downloadJsonFile(`takt-backup-${timestamp}.json`, backup);
      services.notifications.notify('训练数据已导出为 JSON', 'success');
    } catch (error) {
      services.notifications.notify(
        error instanceof Error ? error.message : '导出训练数据失败',
        'error',
      );
    }
  };

  const importFile = async (file: File): Promise<void> => {
    try {
      const content = await readTextFile(file);
      const parsed = parseBackupPayload(content);
      if (!parsed.ok) {
        services.notifications.notify(`导入失败：${parsed.errors.slice(0, 2).join('；')}`, 'error');
        return;
      }
      setPendingImport(parsed.backup);
    } catch (error) {
      services.notifications.notify(
        error instanceof Error ? error.message : '读取导入文件失败',
        'error',
      );
    }
  };

  const applyPendingImport = async (policy: 'overwrite' | 'skip'): Promise<void> => {
    if (!pendingImport || importing) {
      return;
    }
    setImporting(true);
    const result = await services.backup.importPayload(pendingImport, {
      conflictPolicy: policy,
    });
    setImporting(false);
    setPendingImport(null);
    if (result.ok) {
      services.notifications.notify(
        `导入完成：${result.plans} 个计划，${result.sessions} 条训练记录，跳过 ${result.skipped} 条已有数据`,
        'success',
      );
    } else {
      services.notifications.notify(`导入失败：${result.errors.slice(0, 2).join('；')}`, 'error');
    }
  };

  const capabilityRows: ReadonlyArray<{
    readonly label: string;
    readonly value: (typeof services.capabilities)['wakeLock'];
  }> = [
    { label: '屏幕常亮 Wake Lock', value: services.capabilities.wakeLock },
    { label: 'Media Session', value: services.capabilities.mediaSession },
    { label: 'Service Worker', value: services.capabilities.serviceWorker },
    { label: 'Visibility API', value: services.capabilities.visibility },
    { label: 'AudioContext', value: services.capabilities.audioContext },
    { label: 'SpeechSynthesis', value: services.capabilities.speechSynthesis },
    { label: 'IndexedDB', value: services.capabilities.indexedDb },
  ];

  return (
    <div className="page settings-page">
      <PageHeader eyebrow="SETTINGS" title="设置" onBack={() => navigate('/')} />

      {settings.lastError ? (
        <div className="inline-error" role="alert">
          保存异常：{settings.lastError}
        </div>
      ) : null}

      <section className="settings-section" aria-labelledby="sound-settings-title">
        <div className="section-heading">
          <div>
            <p className="eyebrow">SOUND</p>
            <h2 id="sound-settings-title">声音</h2>
          </div>
        </div>
        <div className="settings-card">
          <Toggle
            label="提示音"
            description="阶段切换、倒数与完成提示"
            checked={audio.soundEnabled}
            onChange={(checked) => updateAudio({ soundEnabled: checked })}
          />
          <SegmentedOption
            label="音效主题"
            options={THEME_OPTIONS}
            value={audio.soundTheme}
            onChange={(theme) => updateAudio({ soundTheme: theme })}
          />
          <RangeField
            label="音效音量"
            value={audio.soundVolume}
            min={0}
            max={1}
            step={0.05}
            displayValue={`${Math.round(audio.soundVolume * 100)}%`}
            onChange={(value) => updateAudio({ soundVolume: value })}
          />
          <div className="settings-cue-grid" aria-label="试听各事件提示音">
            {PREVIEW_CUES.map((cue) => (
              <button
                key={cue.kind}
                type="button"
                className="button button--small button--ghost"
                onClick={() => void previewTone(cue.kind)}
              >
                {cue.label}
              </button>
            ))}
          </div>
          <button type="button" className="button button--ghost" onClick={() => void previewTone()}>
            <Icon name="sound" size={18} /> 试听默认提示音
          </button>

          <hr className="divider" />

          <Toggle
            label="语音播报"
            description="使用设备 SpeechSynthesis 播报阶段与倒数"
            checked={audio.voiceEnabled}
            onChange={(checked) => updateAudio({ voiceEnabled: checked })}
          />
          <SegmentedOption
            label="语音语言"
            options={LANGUAGE_OPTIONS}
            value={audio.voiceLanguage}
            onChange={(language) => updateAudio({ voiceLanguage: language })}
          />
          <RangeField
            label="语音音量"
            value={audio.voiceVolume}
            min={0}
            max={1}
            step={0.05}
            displayValue={`${Math.round(audio.voiceVolume * 100)}%`}
            onChange={(value) => updateAudio({ voiceVolume: value })}
          />
          <RangeField
            label="语速"
            value={audio.voiceRate}
            min={0.5}
            max={2}
            step={0.05}
            displayValue={`${audio.voiceRate.toFixed(2)}×`}
            onChange={(value) => updateAudio({ voiceRate: value })}
          />
          <Toggle
            label="动作名称播报"
            description="运动开始时播报自定义动作/任务名称"
            checked={audio.announceExerciseNames}
            onChange={(checked) => updateAudio({ announceExerciseNames: checked })}
          />
          <Toggle
            label="最后 3 秒倒数播报"
            description="三、二、一 语音提示"
            checked={audio.announceCountdown}
            onChange={(checked) => updateAudio({ announceCountdown: checked })}
          />
          <button
            type="button"
            className="button button--ghost"
            onClick={() => void previewVoice()}
          >
            <Icon name="voice" size={18} /> 试听语音
          </button>
        </div>
      </section>

      <section className="settings-section" aria-labelledby="display-settings-title">
        <div className="section-heading">
          <div>
            <p className="eyebrow">DISPLAY</p>
            <h2 id="display-settings-title">显示与操作</h2>
          </div>
        </div>
        <div className="settings-card">
          <SegmentedOption
            label="动效偏好"
            options={[
              { value: 'system', label: '跟随系统', description: '尊重系统减少动态效果设置' },
              { value: 'reduced', label: '减少动效', description: '关闭界面动画与过渡' },
            ]}
            value={ui.motion}
            onChange={(motion) => services.settings.updateUiSettings({ motion })}
          />
          <Toggle
            label="倒计时显示十分之一秒"
            description="最后 10 秒显示 0.1 秒精度，帮助精准收尾"
            checked={ui.showTenths}
            onChange={(showTenths) => services.settings.updateUiSettings({ showTenths })}
          />
          <Toggle
            label="超大倒计时数字"
            description="增大播放器倒计时字号，适合远距离查看"
            checked={ui.largeCountdown}
            onChange={(largeCountdown) => services.settings.updateUiSettings({ largeCountdown })}
          />
        </div>
      </section>

      <section className="settings-section" aria-labelledby="default-settings-title">
        <div className="section-heading">
          <div>
            <p className="eyebrow">DEFAULTS</p>
            <h2 id="default-settings-title">默认训练设置</h2>
          </div>
        </div>
        <div className="settings-card">
          <p className="muted">
            用于 Quick Setup 的初始值（HIIT / Custom 等模式）与新建自定义计划。
          </p>
          <DurationField
            label="默认热身时间"
            valueMs={ui.defaultPrepareMs}
            allowZero
            stepMs={5_000}
            onChangeMs={(defaultPrepareMs) =>
              services.settings.updateUiSettings({ defaultPrepareMs })
            }
          />
          <DurationField
            label="默认运动时长"
            valueMs={ui.defaultWorkMs}
            stepMs={5_000}
            onChangeMs={(defaultWorkMs) => services.settings.updateUiSettings({ defaultWorkMs })}
          />
          <DurationField
            label="默认休息时长"
            valueMs={ui.defaultRestMs}
            stepMs={5_000}
            onChangeMs={(defaultRestMs) => services.settings.updateUiSettings({ defaultRestMs })}
          />
          <NumberField
            label="默认轮数"
            value={ui.defaultRounds}
            min={1}
            max={99}
            suffix="轮"
            onChange={(defaultRounds) => services.settings.updateUiSettings({ defaultRounds })}
          />
        </div>
      </section>

      <section className="settings-section" aria-labelledby="data-settings-title">
        <div className="section-heading">
          <div>
            <p className="eyebrow">DATA</p>
            <h2 id="data-settings-title">数据管理</h2>
          </div>
        </div>
        <div className="settings-card">
          <p className="muted">
            JSON 导出包含训练计划、训练记录、声音设置与显示偏好。导入时按 ID 覆盖已有计划与记录，
            不会删除未提及的本地数据。
          </p>
          <div className="settings-actions-row">
            <button
              type="button"
              className="button button--ghost"
              onClick={() => void exportData()}
            >
              导出训练数据
            </button>
            <button
              type="button"
              className="button button--ghost"
              onClick={() => fileInputRef.current?.click()}
            >
              导入训练数据
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept="application/json,.json"
              className="visually-hidden"
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = '';
                if (file) {
                  void importFile(file);
                }
              }}
            />
          </div>
        </div>
      </section>

      <section className="settings-section" aria-labelledby="platform-settings-title">
        <div className="section-heading">
          <div>
            <p className="eyebrow">PLATFORM</p>
            <h2 id="platform-settings-title">平台能力与更新</h2>
          </div>
        </div>
        <div className="settings-card">
          <div className="capability-list">
            {capabilityRows.map((row) => (
              <div className="capability-row" key={row.label}>
                <span>{row.label}</span>
                <StatusChip
                  tone={
                    row.value.usableNow ? 'success' : row.value.apiSupported ? 'warning' : 'neutral'
                  }
                >
                  {row.value.usableNow
                    ? '可用'
                    : row.value.apiSupported
                      ? `暂不可用${row.value.note ? `（${row.value.note}）` : ''}`
                      : '不支持'}
                </StatusChip>
              </div>
            ))}
          </div>
          <hr className="divider" />
          <div className="capability-row">
            <span>音频状态</span>
            <StatusChip tone={audioStatus.audioUnlocked ? 'success' : 'warning'}>
              {audioStatus.audioUnlocked
                ? 'AudioContext 已解锁'
                : `AudioContext ${audioStatus.contextState}`}
            </StatusChip>
          </div>
          <div className="capability-row">
            <span>语音引擎</span>
            <StatusChip tone={audioStatus.speechAvailable ? 'success' : 'neutral'}>
              {audioStatus.speechAvailable ? 'SpeechSynthesis 可用' : '不可用'}
            </StatusChip>
          </div>
          <div className="capability-row">
            <span>PWA 状态</span>
            <div className="capability-row__chips">
              <StatusChip tone={pwaStatus.offlineReady ? 'success' : 'neutral'}>
                {pwaStatus.offlineReady ? '离线可用' : '等待缓存完成'}
              </StatusChip>
              {pwaStatus.updateAvailable ? (
                <button
                  type="button"
                  className="button button--small button--primary"
                  disabled={pwaStatus.deferredByActiveWorkout}
                  onClick={() => void services.applyPwaUpdate()}
                >
                  {pwaStatus.deferredByActiveWorkout ? '训练结束后更新' : '应用新版本'}
                </button>
              ) : null}
            </div>
          </div>
          {!audioStatus.audioUnlocked ? (
            <button
              type="button"
              className="button button--ghost"
              onClick={() => {
                void services.audioEngine.unlock();
              }}
            >
              尝试解锁音频
            </button>
          ) : null}
        </div>
      </section>

      <div className="settings-links">
        <a className="text-link" href="/guide.html" target="_blank" rel="noreferrer">
          使用说明
        </a>
        <a className="text-link" href="/privacy.html" target="_blank" rel="noreferrer">
          隐私说明
        </a>
      </div>

      {pendingImport ? (
        <div
          className="modal-backdrop"
          role="presentation"
          onClick={() => {
            if (!importing) {
              setPendingImport(null);
            }
          }}
        >
          <div
            className="modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="import-dialog-title"
            onClick={(event) => event.stopPropagation()}
          >
            <h2 id="import-dialog-title" className="modal__title">
              导入训练数据
            </h2>
            <p className="modal__description">
              备份包含 {pendingImport.workoutPlans.length} 个训练计划、
              {pendingImport.workoutSessions.length} 条训练记录及设置。 如果本地已存在相同 ID
              的数据，请选择处理方式：
            </p>
            <div className="modal__actions modal__actions--stack">
              <button
                type="button"
                className="button button--ghost"
                disabled={importing}
                onClick={() => setPendingImport(null)}
              >
                取消
              </button>
              <button
                type="button"
                className="button button--ghost"
                disabled={importing}
                onClick={() => void applyPendingImport('skip')}
              >
                跳过已存在数据
              </button>
              <button
                type="button"
                className="button button--primary"
                disabled={importing}
                onClick={() => void applyPendingImport('overwrite')}
              >
                覆盖同 ID 数据
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
