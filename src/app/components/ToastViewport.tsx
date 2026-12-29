import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { useAppServices, useStoreSnapshot } from '../providers/appServicesHooks';
import type { AppNotification } from '../services/NotificationCenter';

function ToastItem({
  item,
  onDismiss,
}: {
  readonly item: AppNotification;
  readonly onDismiss: (id: number) => void;
}) {
  useEffect(() => {
    const timer = window.setTimeout(() => onDismiss(item.id), 3500);
    return () => window.clearTimeout(timer);
  }, [item.id, onDismiss]);

  return (
    <div className={`toast toast--${item.kind}`} role="status">
      <span>{item.message}</span>
      <button
        type="button"
        className="toast__close"
        aria-label="关闭提示"
        onClick={() => onDismiss(item.id)}
      >
        ×
      </button>
    </div>
  );
}

export function ToastViewport() {
  const { notifications } = useAppServices();
  const items = useStoreSnapshot(notifications);
  const location = useLocation();
  const topPositioned = location.pathname !== '/';

  if (items.length === 0) {
    return null;
  }
  return (
    <div
      className={`toast-viewport ${topPositioned ? 'toast-viewport--top' : ''}`}
      aria-live="polite"
    >
      {items.map((item) => (
        <ToastItem key={item.id} item={item} onDismiss={(id) => notifications.dismiss(id)} />
      ))}
    </div>
  );
}
