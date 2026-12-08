'use client';

import { AlertTriangle } from 'lucide-react';
import { useId, type CSSProperties } from 'react';
import { TokenIcon } from '@/components/Mascots';
import { formatUsd } from '@/lib/format';

export const UI_MIN_BET_USD = 1;
export const UI_MAX_BET_USD = 8;
export const UI_DEFAULT_BET_USD = '2';

interface UsdcAmountInputProps {
  id: string;
  label?: string;
  value: string;
  onChange: (next: string) => void;
  onBlur?: () => void;
  minUsd: number;
  maxUsd: number;
  balance: number | null;
  walletConnected: boolean;
  invalid?: boolean;
  errorId?: string;
  errorMessage?: string;
  disabled?: boolean;
  accentColor?: string;
  insufficientBalance?: boolean;
}

export function UsdcAmountInput({
  id,
  label = 'Amount',
  value,
  onChange,
  onBlur,
  minUsd,
  maxUsd,
  balance,
  walletConnected,
  invalid = false,
  errorId,
  errorMessage,
  disabled = false,
  accentColor = 'var(--solar)',
  insufficientBalance = false,
}: UsdcAmountInputProps) {
  const sliderId = useId();
  const internalErrorId = useId();
  const resolvedErrorId = errorId ?? internalErrorId;

  const parsed = Number(value);
  const clampedSliderValue = Number.isFinite(parsed)
    ? Math.min(maxUsd, Math.max(minUsd, parsed))
    : minUsd;

  const progressPct =
    maxUsd > minUsd
      ? Math.max(0, Math.min(100, ((clampedSliderValue - minUsd) / (maxUsd - minUsd)) * 100))
      : 0;

  const maxFillValue =
    walletConnected && balance !== null && balance >= minUsd
      ? Math.min(maxUsd, Math.floor(balance * 100) / 100)
      : maxUsd;

  const handleMaxClick = () => {
    const clean = Number.isInteger(maxFillValue)
      ? String(maxFillValue)
      : maxFillValue.toFixed(2).replace(/\.?0+$/, '');
    onChange(clean);
  };

  return (
    <div className="space-y-2">
      {/* Header Row: Label + Available Balance */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label htmlFor={id} className="font-display text-sm font-extrabold tracking-tight">
          {label}
        </label>

        <div className="flex items-center gap-2 text-[11px] font-semibold text-[var(--ink-muted)] tabular-nums">
          {walletConnected && balance !== null ? (
            <span>Avail {formatUsd(balance)}</span>
          ) : (
            <span>
              ${minUsd} – ${maxUsd} USDC
            </span>
          )}
        </div>
      </div>

      {/* Unified Hyperliquid / Solana-style Amount Box */}
      <div className="nb-amount-box" data-invalid={invalid ? 'true' : 'false'}>
        <span
          className="font-mono text-xl font-extrabold text-[var(--ink-muted)] select-none"
          aria-hidden="true"
        >
          $
        </span>

        <input
          id={id}
          name="amountUsd"
          type="text"
          inputMode="decimal"
          autoComplete="off"
          spellCheck={false}
          required
          disabled={disabled}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onBlur={onBlur}
          aria-invalid={invalid ? 'true' : 'false'}
          aria-describedby={invalid ? resolvedErrorId : undefined}
          placeholder={UI_DEFAULT_BET_USD}
          className="nb-amount-input font-mono tabular-nums"
        />

        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            disabled={disabled}
            onClick={handleMaxClick}
            className="cursor-pointer rounded-lg border-[1.5px] border-[var(--border-medium)] bg-[var(--surface-muted)] px-2 py-1 font-mono text-[11px] font-extrabold uppercase tracking-wide text-[var(--ink)] transition-colors hover:border-[var(--border)] hover:bg-[var(--solar)] disabled:opacity-50"
          >
            Max
          </button>

          <div className="inline-flex items-center gap-1.5 rounded-full border-2 border-[var(--border)] bg-[var(--bg-canvas)] px-2.5 py-1">
            <TokenIcon symbol="USDC" className="h-4 w-4 shrink-0" />
            <span className="font-mono text-xs font-extrabold text-[var(--ink)]">USDC</span>
          </div>
        </div>
      </div>

      {/* Range Slider */}
      <div className="pt-0.5">
        <label htmlFor={sliderId} className="visually-hidden">
          Adjust USDC amount between ${minUsd} and ${maxUsd}
        </label>
        <input
          id={sliderId}
          type="range"
          min={minUsd}
          max={maxUsd}
          step={1}
          disabled={disabled}
          value={clampedSliderValue}
          aria-valuetext={formatUsd(clampedSliderValue)}
          onChange={(e) => onChange(e.target.value)}
          style={
            {
              '--slider-progress': `${progressPct}%`,
              '--slider-fill-color': accentColor,
            } as CSSProperties
          }
          className="nb-range"
        />
        <div className="mt-0.5 flex items-center justify-between font-mono text-[11px] font-bold text-[var(--ink-muted)] tabular-nums">
          <span>${minUsd}</span>
          <span>${maxUsd}</span>
        </div>
      </div>

      {invalid && (
        <p
          id={resolvedErrorId}
          className="flex items-center gap-1.5 text-xs font-bold text-[var(--tone-danger)]"
        >
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          {errorMessage ?? `Enter $${minUsd} to $${maxUsd}.`}
        </p>
      )}

      {insufficientBalance && (
        <div className="rounded-xl border-2 border-[var(--border)] bg-[var(--solar-soft)] px-3 py-2 text-xs font-bold">
          Balance below {formatUsd(Number.isFinite(parsed) ? parsed : minUsd)}.
        </div>
      )}
    </div>
  );
}
