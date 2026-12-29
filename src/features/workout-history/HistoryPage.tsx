import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';

import { PageHeader } from '../../design-system/components/PageHeader';
import { EmptyState, SegmentedOption, StatusChip } from '../../design-system/components/Controls';
import { Icon } from '../../design-system/components/Icons';
import { useAppServices } from '../../app/providers/appServicesHooks';
import { formatDurationLabel, formatWallTime, protocolKindLabel } from '../../shared/format';
import type { StoredWorkoutSession } from '../../services/storage/TaktDatabase';
import { getStoredSessionSummary } from '../../services/storage/sessionSummary';

type HistoryRange = 'all' | 'today' | '7d' | '30d';

function rangeCutoff(range: HistoryRange, now: number): number | null {
  if (range === 'all') {
    return null;
  }
  if (range === 'today') {
    const date = new Date(now);
    date.setHours(0, 0, 0, 0);
    return date.getTime();
  }
  return now - (range === '7d' ? 7 : 30) * 24 * 60 * 60 * 1000;
}

export function HistoryPage() {
  const services = useAppServices();
  const navigate = useNavigate();
  const [records, setRecords] = useState<readonly StoredWorkoutSession[]>([]);
  const [loading, setLoading] = useState(true);
  const [range, setRange] = useState<HistoryRange>('all');

  useEffect(() => {
    let cancelled = false;
    const load = async (): Promise<void> => {
      try {
        const sessions = await services.storage.listSessionRecords();
        if (!cancelled) {
          setRecords(
            [...sessions]
              .filter((item) => item.status === 'complete' || item.status === 'cancelled')
              .sort(
                (a, b) =>
                  (b.endedAtWallMs ?? b.updatedAtWallMs) - (a.endedAtWallMs ?? a.updatedAtWallMs),
              ),
          );
        }
      } catch {
        if (!cancelled) {
          services.notifications.notify('读取训练历史失败', 'error');
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [services]);

  const now = Math.floor(Math.max(0, services.clock.wallNow()));
  const cutoff = rangeCutoff(range, now);
  const filtered = useMemo(
    () =>
      cutoff === null
        ? records
        : records.filter((record) => (record.endedAtWallMs ?? record.updatedAtWallMs) >= cutoff),
    [records, cutoff],
  );

  const totals = useMemo(() => {
    let effectiveMs = 0;
    let workMs = 0;
    for (const record of filtered) {
      const summary = getStoredSessionSummary(record);
      if (summary) {
        effectiveMs += summary.effectiveTrainingMs;
        workMs += summary.workDurationMs;
      }
    }
    return { effectiveMs, workMs };
  }, [filtered]);

  return (
    <div className="page history-page">
      <PageHeader eyebrow="HISTORY" title="训练历史" onBack={() => navigate('/')} />

      <div className="history-summary-strip">
        <div className="stat-card">
          <span className="stat-card__label">训练次数</span>
          <strong className="stat-card__value">{filtered.length}</strong>
        </div>
        <div className="stat-card">
          <span className="stat-card__label">累计有效训练</span>
          <strong className="stat-card__value">{formatDurationLabel(totals.effectiveMs)}</strong>
        </div>
        <div className="stat-card">
          <span className="stat-card__label">累计运动时间</span>
          <strong className="stat-card__value">{formatDurationLabel(totals.workMs)}</strong>
        </div>
      </div>

      <SegmentedOption
        label="日期筛选"
        options={[
          { value: 'all', label: '全部' },
          { value: 'today', label: '今天' },
          { value: '7d', label: '7 天' },
          { value: '30d', label: '30 天' },
        ]}
        value={range}
        onChange={setRange}
      />

      <div className="section-block">
        {loading ? (
          <p className="muted">正在读取历史记录…</p>
        ) : filtered.length === 0 ? (
          <EmptyState
            title="暂无训练记录"
            description={
              records.length === 0
                ? '完成一次训练后，记录会保存在本地历史中。'
                : '当前日期筛选范围内没有训练记录。'
            }
            action={
              <button
                type="button"
                className="button button--primary"
                onClick={() => navigate('/')}
              >
                开始一次训练
              </button>
            }
          />
        ) : (
          <div className="plan-list">
            {filtered.map((record) => {
              const summary = getStoredSessionSummary(record);
              const endedAt = record.endedAtWallMs ?? record.updatedAtWallMs;
              const name = record.planName ?? summary?.planName ?? '训练记录';
              const isOpen = record.protocol.kind === 'open';
              const statusLabel =
                record.status === 'complete' ? '完成' : isOpen ? '已结束' : '提前结束';
              return (
                <article key={record.sessionId} className="history-card">
                  <div className="history-card__main">
                    <h3>{name}</h3>
                    <p className="muted">
                      {formatWallTime(endedAt)} · {protocolKindLabel(record.protocol.kind)} ·{' '}
                      {formatDurationLabel(summary?.effectiveTrainingMs ?? 0)}
                    </p>
                  </div>
                  <StatusChip tone={record.status === 'complete' ? 'success' : 'warning'}>
                    {statusLabel}
                  </StatusChip>
                  <div className="history-card__actions">
                    <button
                      type="button"
                      className="button button--small button--ghost"
                      onClick={() => navigate(`/history/${encodeURIComponent(record.sessionId)}`)}
                    >
                      详情
                    </button>
                    <button
                      type="button"
                      className="button button--small button--primary"
                      onClick={() => {
                        void (async () => {
                          void services.audioEngine.unlock();
                          const result = await services.workout.startWorkout({
                            planId: record.workoutPlanId,
                            planName: name,
                            protocol: record.protocol,
                          });
                          if (result?.ok) {
                            navigate('/player');
                          }
                        })();
                      }}
                    >
                      <Icon name="play" size={14} /> 再次训练
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
