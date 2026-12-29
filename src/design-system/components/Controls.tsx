import { useEffect, type ReactNode } from 'react';
import { parseSecondsInput, msToSecondsInput } from '../../shared/format';
import { Icon } from './Icons';

export function DurationField({
  label,
  hint,
  valueMs,
  onChangeMs,
  allowZero = false,
  stepMs = 5_000,
  disabled = false,
}: {
  readonly label: string;
  readonly hint?: string;
  readonly valueMs: number;
  readonly onChangeMs: (ms: number) => void;
  readonly allowZero?: boolean;
  readonly stepMs?: number;
  readonly disabled?: boolean;
}) {
  const adjust = (deltaMs: number): void => {
    const min = allowZero ? 0 : stepMs;
    onChangeMs(Math.max(min, valueMs + deltaMs));
  };
  return (
    <div className="field">
      <div className="field__label-row">
        <label className="field__label" htmlFor={`field-${label}`}>
          {label}
        </label>
        {hint ? <span className="field__hint">{hint}</span> : null}
      </div>
      <div className="stepper">
        <button
          type="button"
          className="stepper__button"
          aria-label={`减少${label}`}
          disabled={disabled || (!allowZero && valueMs <= 0)}
          onClick={() => adjust(-stepMs)}
        >
          −
        </button>
        <div className="stepper__input-wrap">
          <input
            id={`field-${label}`}
            className="stepper__input"
            type="number"
            inputMode="decimal"
            min={0}
            step={1}
            value={msToSecondsInput(valueMs)}
            disabled={disabled}
            onChange={(event) => {
              const parsed = parseSecondsInput(event.target.value);
              if (parsed !== null) {
                onChangeMs(parsed);
              }
            }}
          />
          <span className="stepper__unit">秒</span>
        </div>
        <button
          type="button"
          className="stepper__button"
          aria-label={`增加${label}`}
          disabled={disabled}
          onClick={() => adjust(stepMs)}
        >
          +
        </button>
      </div>
    </div>
  );
}

export function NumberField({
  label,
  hint,
  value,
  onChange,
  min = 1,
  max = 999,
  suffix,
}: {
  readonly label: string;
  readonly hint?: string;
  readonly value: number;
  readonly onChange: (value: number) => void;
  readonly min?: number;
  readonly max?: number;
  readonly suffix?: string;
}) {
  const adjust = (delta: number): void => {
    onChange(Math.min(max, Math.max(min, value + delta)));
  };
  return (
    <div className="field">
      <div className="field__label-row">
        <label className="field__label" htmlFor={`num-${label}`}>
          {label}
        </label>
        {hint ? <span className="field__hint">{hint}</span> : null}
      </div>
      <div className="stepper">
        <button
          type="button"
          className="stepper__button"
          aria-label={`减少${label}`}
          disabled={value <= min}
          onClick={() => adjust(-1)}
        >
          −
        </button>
        <div className="stepper__input-wrap">
          <input
            id={`num-${label}`}
            className="stepper__input"
            type="number"
            inputMode="numeric"
            min={min}
            max={max}
            step={1}
            value={value}
            onChange={(event) => {
              const parsed = Number(event.target.value);
              if (Number.isFinite(parsed)) {
                onChange(Math.min(max, Math.max(min, Math.round(parsed))));
              }
            }}
          />
          {suffix ? <span className="stepper__unit">{suffix}</span> : null}
        </div>
        <button
          type="button"
          className="stepper__button"
          aria-label={`增加${label}`}
          disabled={value >= max}
          onClick={() => adjust(1)}
        >
          +
        </button>
      </div>
    </div>
  );
}

export function Toggle({
  label,
  description,
  checked,
  onChange,
  disabled = false,
}: {
  readonly label: string;
  readonly description?: string;
  readonly checked: boolean;
  readonly onChange: (checked: boolean) => void;
  readonly disabled?: boolean;
}) {
  return (
    <label className={`toggle ${disabled ? 'is-disabled' : ''}`}>
      <span className="toggle__text">
        <span className="toggle__label">{label}</span>
        {description ? <span className="toggle__description">{description}</span> : null}
      </span>
      <input
        type="checkbox"
        role="switch"
        aria-checked={checked}
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span className="toggle__track" aria-hidden="true">
        <span className="toggle__thumb" />
      </span>
    </label>
  );
}

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel,
  cancelLabel = '取消',
  danger = false,
  onConfirm,
  onCancel,
}: {
  readonly open: boolean;
  readonly title: string;
  readonly description: string;
  readonly confirmLabel: string;
  readonly cancelLabel?: string;
  readonly danger?: boolean;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
}) {
  useEffect(() => {
    if (!open) {
      return;
    }
    const handleKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        onCancel();
      }
    };
    document.addEventListener('keydown', handleKey);
    return () => document.removeEventListener('keydown', handleKey);
  }, [open, onCancel]);

  if (!open) {
    return null;
  }
  return (
    <div className="modal-backdrop" role="presentation" onClick={onCancel}>
      <div
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="confirm-title"
        onClick={(event) => event.stopPropagation()}
      >
        <h2 id="confirm-title" className="modal__title">
          {title}
        </h2>
        <p className="modal__description">{description}</p>
        <div className="modal__actions">
          <button type="button" className="button button--ghost" onClick={onCancel}>
            {cancelLabel}
          </button>
          <button
            type="button"
            className={`button ${danger ? 'button--danger' : 'button--primary'}`}
            onClick={onConfirm}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

export function SegmentedOption<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  readonly label?: string;
  readonly options: ReadonlyArray<{
    readonly value: T;
    readonly label: string;
    readonly description?: string;
  }>;
  readonly value: T;
  readonly onChange: (value: T) => void;
}) {
  return (
    <div className="segmented-field">
      {label ? <span className="field__label">{label}</span> : null}
      <div className="segmented" role="radiogroup" aria-label={label}>
        {options.map((option) => (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={value === option.value}
            className={`segmented__item ${value === option.value ? 'is-active' : ''}`}
            onClick={() => onChange(option.value)}
          >
            <span className="segmented__label">{option.label}</span>
            {option.description ? (
              <span className="segmented__description">{option.description}</span>
            ) : null}
          </button>
        ))}
      </div>
    </div>
  );
}

export function StatusChip({
  children,
  tone = 'neutral',
}: {
  readonly children: ReactNode;
  readonly tone?: 'neutral' | 'success' | 'warning' | 'danger' | 'accent' | 'info';
}) {
  return <span className={`chip chip--${tone}`}>{children}</span>;
}

export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  readonly icon?: ReactNode;
  readonly title: string;
  readonly description?: string;
  readonly action?: ReactNode;
}) {
  return (
    <div className="empty-state">
      {icon ? <div className="empty-state__icon">{icon}</div> : null}
      <h3 className="empty-state__title">{title}</h3>
      {description ? <p className="empty-state__description">{description}</p> : null}
      {action ? <div className="empty-state__action">{action}</div> : null}
    </div>
  );
}

export function BackIcon(): ReactNode {
  return <Icon name="back" size={20} />;
}
