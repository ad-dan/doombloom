'use client';

import {
  YAP_MAX_SEED_USD,
  YAP_MIN_SEED_USD,
  initYapPool,
  quoteYapTrade,
  type YapAccessMode,
  type YapDurationPreset,
  type YapWithContext,
} from '@doomorbloom/shared';
import { Globe, Loader2, Lock, Plus, X } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react';
import { useAppState } from '@/components/AppContext';
import { UsdcAmountInput } from '@/components/UsdcAmountInput';
import { formatUsd } from '@/lib/format';

interface NewYapModalProps {
  open: boolean;
  onClose: () => void;
  onCreated: (yap: YapWithContext) => void;
}

const DURATION_OPTIONS: Array<{ value: YapDurationPreset; label: string }> = [
  { value: '1d', label: '1 Day' },
  { value: '1w', label: '1 Week' },
  { value: '1m', label: '1 Month' },
];

export function NewYapModal({ open, onClose, onCreated }: NewYapModalProps) {
  const titleId = useId();
  const questionId = useId();
  const seedInputId = useId();
  const whitelistId = useId();
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const pressedOutsideRef = useRef(false);

  const {
    walletAddress,
    depositBalance,
    setWalletDialogOpen,
    ensureSession,
    authorizedFetch,
    reserveBalance,
    refreshBalances,
    pushToast,
    updateToast,
  } = useAppState();

  const [question, setQuestion] = useState('');
  const [questionTouched, setQuestionTouched] = useState(false);
  const [seedInput, setSeedInput] = useState('10');
  const [seedTouched, setSeedTouched] = useState(false);
  const [durationPreset, setDurationPreset] = useState<YapDurationPreset>('1w');
  const [accessMode, setAccessMode] = useState<YapAccessMode>('open');
  const [whitelistRaw, setWhitelistRaw] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  const parsedSeed = useMemo(() => {
    const n = Number(seedInput);
    return Number.isFinite(n) ? n : 0;
  }, [seedInput]);

  const impactPreviewPct = useMemo(() => {
    if (parsedSeed < YAP_MIN_SEED_USD) return null;
    try {
      const pool = initYapPool(parsedSeed);
      const q = quoteYapTrade(pool, 'BUY_YES', 1);
      return Math.max(0.1, (q.priceAfter - q.priceBefore) * 100);
    } catch {
      return null;
    }
  }, [parsedSeed]);

  const parsedWhitelist = useMemo(() => {
    if (accessMode !== 'whitelisted') return [];
    return whitelistRaw
      .split(/[\s,]+/)
      .map((s) => s.trim())
      .filter((s) => s.length >= 32);
  }, [accessMode, whitelistRaw]);

  const questionInvalid = questionTouched && question.trim().length < 5;
  const seedInvalid =
    seedTouched && (parsedSeed < YAP_MIN_SEED_USD || parsedSeed > YAP_MAX_SEED_USD);
  const insufficientBalance =
    walletAddress !== null &&
    depositBalance !== null &&
    parsedSeed > 0 &&
    parsedSeed > depositBalance + 1e-6;

  const isOutsideDialog = (e: React.PointerEvent<HTMLDialogElement>, dialog: HTMLDialogElement) => {
    const r = dialog.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };

  const resetForm = () => {
    setQuestion('');
    setQuestionTouched(false);
    setSeedInput('10');
    setSeedTouched(false);
    setDurationPreset('1w');
    setAccessMode('open');
    setWhitelistRaw('');
    setError(null);
  };

  const handleClose = () => {
    if (submitting) return;
    setError(null);
    onClose();
  };

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setQuestionTouched(true);
    setSeedTouched(true);
    setError(null);

    const trimmedQ = question.trim();
    if (trimmedQ.length < 5) {
      setError('Enter a YES/NO question (at least 5 characters).');
      return;
    }
    if (parsedSeed < YAP_MIN_SEED_USD || parsedSeed > YAP_MAX_SEED_USD) {
      setError(`Seed liquidity must be between $${YAP_MIN_SEED_USD} and $${YAP_MAX_SEED_USD}.`);
      return;
    }
    if (!walletAddress) {
      onClose();
      setWalletDialogOpen(true);
      return;
    }
    if (insufficientBalance) {
      setError('Top up your Doblo balance first.');
      return;
    }

    setSubmitting(true);
    const release = reserveBalance(parsedSeed);
    const toastId = pushToast({
      status: 'pending',
      badge: 'YAP',
      badgeTone: 'solar',
      title: 'Launching Yap…',
      description: `Seeding ${formatUsd(parsedSeed)} at 50/50 odds.`,
    });

    try {
      await ensureSession();
      const res = await authorizedFetch('/api/backend/api/yaps', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          userAddress: walletAddress,
          question: trimmedQ,
          seedLiquidityUsd: parsedSeed,
          durationPreset,
          accessMode,
          whitelistAddresses: parsedWhitelist,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        yap?: YapWithContext;
        error?: string;
      };
      if (!res.ok || !json.yap) {
        throw new Error(json.error || `Failed to create Yap (${res.status})`);
      }

      updateToast(toastId, {
        status: 'success',
        badge: 'YAP',
        badgeTone: 'bloom',
        title: 'Yap is live',
        description:
          accessMode === 'whitelisted'
            ? 'Private Yap created. Copy your invite link from Hosted.'
            : `${formatUsd(parsedSeed)} seeded at 50/50 odds.`,
      });

      resetForm();
      onCreated(json.yap);
      onClose();
      void refreshBalances();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to launch Yap.';
      setError(msg);
      updateToast(toastId, {
        status: 'error',
        badge: 'YAP',
        badgeTone: 'doom',
        title: 'Could not launch Yap',
        description: msg,
      });
    } finally {
      release();
      setSubmitting(false);
    }
  };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault();
        handleClose();
      }}
      onPointerDown={(e) => {
        if (dialogRef.current && !submitting) {
          pressedOutsideRef.current = isOutsideDialog(e, dialogRef.current);
        }
      }}
      onPointerUp={(e) => {
        if (
          dialogRef.current &&
          !submitting &&
          pressedOutsideRef.current &&
          isOutsideDialog(e, dialogRef.current)
        ) {
          handleClose();
        }
        pressedOutsideRef.current = false;
      }}
      className="nb-card m-auto max-h-[88dvh] w-[min(92vw,500px)] overflow-y-auto bg-[var(--surface)] p-5 text-[var(--ink)] sm:p-6"
    >
      {/* Header — matches WalletModal */}
      <div className="flex items-start justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <h2 id={titleId} className="text-xl font-extrabold tracking-tight">
            New Yap
          </h2>
          <span className="nb-badge bg-[var(--peach)]">pm-AMM</span>
          <span className="nb-badge bg-[var(--surface-muted)]">Self-resolved</span>
        </div>
        <button
          type="button"
          onClick={handleClose}
          disabled={submitting}
          aria-label="Close new Yap dialog"
          className="nb-icon-btn bg-[var(--surface-muted)] hover:bg-[var(--doom-soft)] disabled:opacity-50"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      <form onSubmit={handleSubmit} noValidate className="mt-5 space-y-4">
        {/* Question */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <label htmlFor={questionId} className="font-display text-sm font-extrabold tracking-tight">
              Subject (YES / NO)
            </label>
            <span className="text-[11px] font-semibold text-[var(--ink-muted)] tabular-nums">
              {question.length}/180
            </span>
          </div>
          <textarea
            id={questionId}
            rows={2}
            maxLength={180}
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            onBlur={() => setQuestionTouched(true)}
            placeholder="Will SOL break $250 before Sunday?"
            className={`nb-input resize-none py-2.5 text-sm ${
              questionInvalid ? 'user-invalid-fallback' : ''
            }`}
          />
        </div>

        {/* Seed Liquidity — reuses Doblo's UsdcAmountInput */}
        <UsdcAmountInput
          id={seedInputId}
          label="Seed liquidity"
          value={seedInput}
          onChange={setSeedInput}
          onBlur={() => setSeedTouched(true)}
          minUsd={YAP_MIN_SEED_USD}
          maxUsd={YAP_MAX_SEED_USD}
          balance={depositBalance}
          walletConnected={Boolean(walletAddress)}
          invalid={seedInvalid}
          accentColor="var(--peach)"
          insufficientBalance={insufficientBalance}
        />

        {walletAddress && insufficientBalance && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border-2 border-[var(--border)] bg-[var(--solar-soft)] px-3 py-2 text-xs font-bold">
            <span>Top up your Doblo balance to seed this Yap.</span>
            <button
              type="button"
              onClick={() => {
                onClose();
                setWalletDialogOpen(true);
              }}
              className="nb-pill-chip bg-[var(--surface)] px-3 text-[11px] font-extrabold hover:bg-[var(--bloom)]"
            >
              Deposit / Top Up
            </button>
          </div>
        )}

        {/* Duration */}
        <div className="space-y-2">
          <span className="block font-display text-sm font-extrabold tracking-tight">
            Duration
          </span>
          <div className="grid grid-cols-3 gap-2">
            {DURATION_OPTIONS.map((opt) => {
              const active = durationPreset === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setDurationPreset(opt.value)}
                  className={`nb-pill-chip w-full ${
                    active
                      ? 'bg-[var(--solar)]'
                      : 'bg-[var(--surface)] hover:bg-[var(--surface-muted)]'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Access Mode — uses Doblo's nb-stance-card */}
        <div className="space-y-2">
          <span className="block font-display text-sm font-extrabold tracking-tight">
            Trading access
          </span>
          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              aria-pressed={accessMode === 'open'}
              onClick={() => setAccessMode('open')}
              className={`nb-stance-card p-3.5 text-left ${
                accessMode === 'open'
                  ? 'bg-[var(--sky-soft)] shadow-[var(--shadow-sm)]'
                  : 'bg-[var(--surface)] opacity-80 hover:opacity-100'
              }`}
            >
              <div className="flex items-center gap-2 text-sm font-extrabold">
                <Globe className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>Open</span>
              </div>
              <p className="mt-1 text-xs font-medium text-[var(--ink-muted)]">
                Anyone on Doblo can trade.
              </p>
            </button>

            <button
              type="button"
              aria-pressed={accessMode === 'whitelisted'}
              onClick={() => setAccessMode('whitelisted')}
              className={`nb-stance-card p-3.5 text-left ${
                accessMode === 'whitelisted'
                  ? 'bg-[var(--lilac-soft)] shadow-[var(--shadow-sm)]'
                  : 'bg-[var(--surface)] opacity-80 hover:opacity-100'
              }`}
            >
              <div className="flex items-center gap-2 text-sm font-extrabold">
                <Lock className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>Whitelisted</span>
              </div>
              <p className="mt-1 text-xs font-medium text-[var(--ink-muted)]">
                Invite link or allowlist only.
              </p>
            </button>
          </div>

          {accessMode === 'whitelisted' && (
            <div className="nb-card-inset space-y-2 p-3.5">
              <label htmlFor={whitelistId} className="block text-xs font-bold">
                Pre-approved wallets (optional)
              </label>
              <textarea
                id={whitelistId}
                rows={2}
                value={whitelistRaw}
                onChange={(e) => setWhitelistRaw(e.target.value)}
                placeholder="Paste Solana addresses separated by commas or new lines"
                className="nb-input resize-none py-2 font-mono text-xs"
              />
              <p className="text-xs font-medium text-[var(--ink-muted)]">
                {parsedWhitelist.length > 0
                  ? `${parsedWhitelist.length} wallet${parsedWhitelist.length === 1 ? '' : 's'} pre-approved, plus a shareable invite link.`
                  : 'A private invite link is generated automatically when you launch.'}
              </p>
            </div>
          )}
        </div>

        {/* Live pm-AMM Preview Ledger */}
        {impactPreviewPct !== null && (
          <div className="nb-ledger text-xs">
            <div className="flex items-center justify-between px-3.5 py-2.5">
              <span className="font-semibold text-[var(--ink-muted)]">Starting odds</span>
              <span className="font-bold tabular-nums">50¢ YES / 50¢ NO</span>
            </div>
            <div className="nb-ledger-row flex items-center justify-between px-3.5 py-2.5">
              <span className="font-semibold text-[var(--ink-muted)]">$1 bet price impact</span>
              <span className="font-bold tabular-nums">~{impactPreviewPct.toFixed(1)}%</span>
            </div>
            <div className="nb-ledger-row flex items-center justify-between px-3.5 py-2.5">
              <span className="font-semibold text-[var(--ink-muted)]">Host fee &amp; resolution</span>
              <span className="font-bold">1% fees · You resolve</span>
            </div>
          </div>
        )}

        {error && (
          <div className="rounded-2xl border-2 border-[var(--border)] bg-[var(--doom-soft)] px-3.5 py-2.5 text-xs font-bold text-[var(--tone-negative)]">
            {error}
          </div>
        )}

        <div className="flex items-center justify-end gap-2.5 pt-1">
          <button
            type="button"
            onClick={handleClose}
            disabled={submitting}
            className="nb-btn bg-[var(--surface)] text-sm hover:bg-[var(--surface-muted)]"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={submitting || insufficientBalance}
            className="nb-btn bg-[var(--peach)] text-sm hover:bg-[var(--bloom)]"
          >
            {submitting ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                Launching…
              </>
            ) : !walletAddress ? (
              'Connect Wallet'
            ) : (
              <>
                <Plus className="h-4 w-4" aria-hidden="true" />
                Launch Yap · {formatUsd(Math.max(0, parsedSeed))}
              </>
            )}
          </button>
        </div>
      </form>
    </dialog>
  );
}
