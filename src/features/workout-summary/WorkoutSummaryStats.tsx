import type { WorkoutSummary } from '../../core/domain/session/WorkoutSummary';
import { formatDurationLabel } from '../../shared/format';

export function WorkoutSummaryStats({ summary }: { readonly summary: WorkoutSummary }) {
  const isOpenTimer = summary.protocolKind === 'open';
  const roundValue =
    summary.completedRounds !== null
      ? `${summary.completedRounds}${
          summary.plannedRounds !== null ? ` / ${summary.plannedRounds}` : ''
        } 轮`
      : `${summary.completedStages} 个阶段`;

  return (
    <>
      <section className="summary-hero" aria-label="有效训练时长">
        <span className="summary-hero__label">有效训练时间</span>
        <strong className="summary-hero__value">
          {formatDurationLabel(summary.effectiveTrainingMs)}
        </strong>
        <span className="summary-hero__meta">
          墙钟经过 {formatDurationLabel(summary.wallElapsedMs)} · 含暂停/后台/回退时间
        </span>
      </section>

      <section className="summary-grid" aria-label="训练统计">
        <div className="stat-card">
          <span className="stat-card__label">计划时长</span>
          <strong className="stat-card__value">
            {summary.plannedDurationMs === null
              ? '不限时'
              : formatDurationLabel(summary.plannedDurationMs)}
          </strong>
        </div>
        <div className="stat-card">
          <span className="stat-card__label">实际运动</span>
          <strong className="stat-card__value">
            {formatDurationLabel(summary.workDurationMs)}
          </strong>
        </div>
        <div className="stat-card">
          <span className="stat-card__label">实际休息（含放松）</span>
          <strong className="stat-card__value">
            {formatDurationLabel(summary.restDurationMs)}
          </strong>
        </div>
        <div className="stat-card">
          <span className="stat-card__label">热身时间</span>
          <strong className="stat-card__value">
            {formatDurationLabel(summary.readyDurationMs)}
          </strong>
        </div>
        <div className="stat-card">
          <span className="stat-card__label">完成轮数</span>
          <strong className="stat-card__value">{roundValue}</strong>
        </div>
        <div className="stat-card">
          <span className="stat-card__label">完成阶段</span>
          <strong className="stat-card__value">{summary.completedStages}</strong>
        </div>
      </section>

      {summary.skippedStages > 0 || summary.adjustedStages > 0 ? (
        <p className="summary-note muted">
          {summary.skippedStages > 0 ? `跳过 ${summary.skippedStages} 个阶段；` : ''}
          {summary.adjustedStages > 0 ? `手动调整结束 ${summary.adjustedStages} 个阶段；` : ''}
          跳过阶段前的已用时间计入有效训练时间，但不计入完成轮数。
        </p>
      ) : null}

      <p className="summary-note muted">
        统计口径：有效训练时间 = 当前执行路径上实际经历的阶段时长（不含暂停与后台挂起）；计划时长 =
        时间轴总长度；墙钟经过时间包含暂停、后台与 PREVIOUS 回退前的耗时。
        {isOpenTimer ? ' Open Timer 无固定计划总时长。' : ''}
      </p>
    </>
  );
}
