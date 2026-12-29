import type { ReactNode } from 'react';
import { Icon } from './Icons';

export function PageHeader({
  title,
  eyebrow,
  onBack,
  action,
}: {
  readonly title: string;
  readonly eyebrow?: string;
  readonly onBack?: () => void;
  readonly action?: ReactNode;
}) {
  return (
    <header className="page-header">
      <div className="page-header__leading">
        {onBack ? (
          <button type="button" className="icon-button" aria-label="返回" onClick={onBack}>
            <Icon name="back" />
          </button>
        ) : null}
        <div>
          {eyebrow ? <p className="eyebrow">{eyebrow}</p> : null}
          <h1 className="page-title">{title}</h1>
        </div>
      </div>
      {action ? <div className="page-header__action">{action}</div> : null}
    </header>
  );
}
