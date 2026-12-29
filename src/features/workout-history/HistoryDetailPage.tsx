import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';

import { WorkoutSummaryStats } from '../workout-summary/WorkoutSummaryStats';
import { ConfirmDialog, EmptyState, StatusChip } from '../../design-system/components/Controls';
import { PageHeader } from '../../design-system/components/PageHeader';
import { Icon } from '../../design-system/components/Icons';
import { useAppServices } from '../../app/providers/appServicesHooks';
import { formatWallTime, protocolKindLabel } from '../../shared/format';
import type { StoredWorkoutSession } from '../../services/storage/TaktDatabase';
import { getStoredSessionSummary } from '../../services/storage/sessionSummary';

export function HistoryDetailPage() {
  const params = useParams<{ sessionId: string }>();
  const navigate = useNavigate();
  const services = useAppServices();
  const sessionId = params.sessionId ?? '';
  const [record, setRecord] = useState<StoredWorkoutSession | null>(null);
  const [loading, setLoading] = useState(true);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const load = async (): Promise<void> => {
      try {
        const found = await services.storage.getSessionRecord(sessionId);
        if (!cancelled) {
          setRecord(found);
        }
      } catch {
        if (!cancelled) {
          services.notifications.notify('读取训练详情失败', 'error');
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
  }, [services, sessionId]);

  const summary = record ? getStoredSessionSummary(record) : null;

  if (loading) {
    return (
      <div className="page">
        <PageHeader eyebrow="HISTORY" title="训练详情" onBack={() => navigate('/history')} />
        <p className="muted">正在读取训练详情…</p>
      </div>
    );
  }

  if (!record) {
    return (
      <div className="page">
        <PageHeader eyebrow="HISTORY" title="训练详情" onBack={() => navigate('/history')} />
        <EmptyState
          title="找不到这条训练记录"
          description="记录可能已被删除，或本地数据已被清理。"
          action={
            <button
              type="button"
              className="button button--primary"
              onClick={() => navigate('/history')}
            >
              返回历史
            </button>
          }
        />
      </div>
    );
  }

  const name = record.planName ?? summary?.planName ?? '训练记录';
  const isOpen = record.protocol.kind === 'open';
  const statusLabel = record.status === 'complete' ? '训练完成' : isOpen ? '训练结束' : '提前结束';
  const statusTone: 'success' | 'warning' = record.status === 'complete' ? 'success' : 'warning';

  const retrain = async (): Promise<void> => {
    void services.audioEngine.unlock();
    const result = await services.workout.startWorkout({
      planId: record.workoutPlanId,
      planName: name,
      protocol: record.protocol,
    });
    if (result?.ok) {
      navigate('/player');
    }
  };

  return (
    <div className="page summary-page history-detail-page">
      <PageHeader
        eyebrow="HISTORY DETAIL"
        title="训练详情"
        onBack={() => navigate('/history')}
        action={
          <button
            type="button"
            className="icon-button icon-button--small icon-button--danger"
            aria-label="删除训练记录"
            onClick={() => setConfirmDelete(true)}
          >
            <Icon name="trash" size={18} />
          </button>
        }
      />

      <header className="summary-header">
        <div className="summary-header__status">
          <h1 className="summary-title">{name}</h1>
          <StatusChip tone={statusTone}>{statusLabel}</StatusChip>
        </div>
        <p className="muted">
          {formatWallTime(record.endedAtWallMs ?? record.updatedAtWallMs)} ·{' '}
          {protocolKindLabel(record.protocol.kind)}
        </p>
      </header>

      {summary ? (
        <WorkoutSummaryStats summary={summary} />
      ) : (
        <p className="muted">该记录缺少可用的总结数据。</p>
      )}

      <div className="sticky-actions">
        <button
          type="button"
          className="button button--primary button--large"
          onClick={() => void retrain()}
        >
          <Icon name="play" size={18} /> 再次训练
        </button>
        <button
          type="button"
          className="button button--ghost button--large"
          onClick={() => navigate('/history')}
        >
          返回历史
        </button>
      </div>

      <ConfirmDialog
        open={confirmDelete}
        title="删除这条训练记录？"
        description="删除后无法恢复，不影响训练计划。"
        confirmLabel="删除记录"
        danger
        onCancel={() => setConfirmDelete(false)}
        onConfirm={() => {
          setConfirmDelete(false);
          void services.storage
            .deleteSessionRecord(record.sessionId)
            .then(() => {
              services.notifications.notify('训练记录已删除', 'success');
              navigate('/history');
            })
            .catch(() => {
              services.notifications.notify('删除训练记录失败', 'error');
            });
        }}
      />
    </div>
  );
}
