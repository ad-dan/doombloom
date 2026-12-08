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
import { Globe, Loader2, Lock, Plus, Sparkles, X } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react';
import { useAppState } from '@/components/AppContext';
import { formatUsd } from '@/lib/format';

interface NewYapModalProps {
  open: boolean;
  onClose: () => void;
  onCreated: (yap: YapWithContext) => void;
}

const SEED_PRESETS = [5, 10, 25, 50];
const DURATION_OPTIONS: Array<{ value: YapDurationPreset; label: string; hint: string }> = [
  { value: '1d', label: '1 Day', hint: '24h sprint' },
  { value: '1w', label: '1 Week', hint: '7 days' },
  { value: '1m', label: '1 Month', hint: '30 days max' },
];

export function NewYapModal({ open, onClose, onCreated }: NewYapModalProps) {
  const titleId = useId();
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
  const [seedInput, setSeedInput] = useState('10');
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

  const insufficientBalance =
    walletAddress !== null &&
    depositBalance !== null &&
    parsedSeed > 0 &&
    parsedSeed > depositBalance + 1e-6;

  const resetForm = () => {
    setQuestion('');
    setSeedInput('10');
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
    setError(null);

    const trimmedQ = question.trim();
    if (trimmedQ.length < 5) {
      setError('Enter a clear YES/NO question (at least 5 characters).');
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
      setError('Insufficient Doblo balance. Top up your balance first.');
      return;
    }

    setSubmitting(true);
    const release = reserveBalance(parsedSeed);
    const toastId = pushToast({
      status: 'pending',
      badge: 'YAP',
      badgeTone: 'solar',
      title: 'Launching Yap…',
      description: `Seeding ${formatUsd(parsedSeed)} into pm-AMM pool.`,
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
            ? 'Private Yap created. Share your invite link from Hosted.'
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
        pressedOutsideRef.current = e.target === dialogRef.current;
      }}
      onClick={(e) => {
        if (pressedOutsideRef.current && e.target === dialogRef.current) {
          handleClose();
        }
        pressedOutsideRef.current = false;
      }}
      className="m-auto w-[min(94vw,540px)] rounded-3xl border-2 border-[#141414] bg-[var(--surface)] p-0 text-[var(--ink)] shadow-[var(--shadow-lg)] backdrop:bg-black/45 backdrop:backdrop-blur-[2px]"
    >
      <div className="flex items-center justify-between border-b-2 border-[#141414] bg-[var(--peach)] px-5 py-4">
        <div className="flex items-center gap-2">
          <Sparkles className="h-5 w-5" aria-hidden="true" />
          <h2 id={titleId} className="text-lg font-black tracking-tight">
            New Yap
          </h2>
        </div>
        <button
          type="button"
          onClick={handleClose}
          disabled={submitting}
          aria-label="Close modal"
          className="inline-flex h-8 w-8 items-center justify-center rounded-full border-2 border-[#141414] bg-[var(--surface)] hover:bg-[var(--solar)] disabled:opacity-50"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <form onSubmit={handleSubmit} className="space-y-5 p-5">
        {/* Subject / Question */}
        <div className="space-y-1.5">
          <label htmlFor="yap-question" className="block text-xs font-black uppercase tracking-wider">
            Question (Resolves YES / NO)
          </label>
          <textarea
            id="yap-question"
            rows={2}
            maxLength={180}
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder="e.g. Will SOL break $250 before Sunday midnight?"
            className="w-full resize-none rounded-2xl border-2 border-[#141414] bg-[var(--bg-canvas)] px-3.5 py-2.5 text-sm font-semibold placeholder:text-[var(--ink-muted)]/70 focus:bg-[var(--surface)]"
          />
          <div className="flex items-center justify-between text-[11px] font-semibold text-[var(--ink-muted)]">
            <span>You resolve this Yap yourself — no oracle.</span>
            <span className="font-mono tabular-nums">{question.length}/180</span>
          </div>
        </div>

        {/* Seed Liquidity */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <label htmlFor="yap-seed" className="text-xs font-black uppercase tracking-wider">
              Seed Liquidity (USDC)
            </label>
            <span className="font-mono text-[11px] font-bold text-[var(--ink-muted)] tabular-nums">
              Balance: {depositBalance !== null ? formatUsd(depositBalance) : '—'}
            </span>
          </div>
          <div className="flex flex-wrap gap-2">
            {SEED_PRESETS.map((preset) => {
              const active = parsedSeed === preset;
              return (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setSeedInput(String(preset))}
                  className={`rounded-xl border-2 border-[#141414] px-3 py-1.5 font-mono text-xs font-extrabold transition ${
                    active
                      ? 'bg-[var(--solar)] shadow-[var(--shadow-sm)]'
                      : 'bg-[var(--surface)] hover:bg-[var(--surface-muted)]'
                  }`}
                >
                  ${preset}
                </button>
              );
            })}
            <div className="relative flex-1 min-w-[110px]">
              <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 font-mono text-xs font-black text-[var(--ink-muted)]">
                $
              </span>
              <input
                id="yap-seed"
                type="number"
                min={YAP_MIN_SEED_USD}
                max={YAP_MAX_SEED_USD}
                step="1"
                value={seedInput}
                onChange={(e) => setSeedInput(e.target.value)}
                className="w-full rounded-xl border-2 border-[#141414] bg-[var(--bg-canvas)] py-1.5 pl-6 pr-3 font-mono text-xs font-extrabold tabular-nums focus:bg-[var(--surface)]"
              />
            </div>
          </div>
          {impactPreviewPct !== null && (
            <p className="text-[11px] font-semibold text-[var(--ink-muted)]">
              Starts at 50/50 · A $1 bet moves odds ~{impactPreviewPct.toFixed(1)}% · You earn 1% fees &amp; reclaim remaining pool on resolve.
            </p>
          )}
          {insufficientBalance && (
            <div className="flex items-center justify-between gap-2 rounded-xl border-2 border-[#141414] bg-[var(--solar-soft)] px-3 py-2 text-xs font-bold">
              <span>Not enough Doblo balance.</span>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  setWalletDialogOpen(true);
                }}
                className="rounded-full border-2 border-[#141414] bg-[var(--surface)] px-3 py-0.5 text-[11px] font-black hover:bg-[var(--bloom)]"
              >
                Top Up
              </button>
            </div>
          )}
        </div>

        {/* Duration */}
        <div className="space-y-1.5">
          <span className="block text-xs font-black uppercase tracking-wider">Duration</span>
          <div className="grid grid-cols-3 gap-2">
            {DURATION_OPTIONS.map((opt) => {
              const active = durationPreset === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => setDurationPreset(opt.value)}
                  className={`rounded-2xl border-2 border-[#141414] px-3 py-2 text-left transition ${
                    active
                      ? 'bg-[var(--bloom)] shadow-[var(--shadow-sm)]'
                      : 'bg-[var(--surface)] hover:bg-[var(--surface-muted)]'
                  }`}
                >
                  <div className="text-xs font-black">{opt.label}</div>
                  <div className="text-[10px] font-semibold text-[var(--ink-muted)]">{opt.hint}</div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Access Mode */}
        <div className="space-y-2">
          <span className="block text-xs font-black uppercase tracking-wider">Who can trade?</span>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setAccessMode('open')}
              className={`flex items-start gap-2.5 rounded-2xl border-2 border-[#141414] p-3 text-left transition ${
                accessMode === 'open'
                  ? 'bg-[var(--sky)] shadow-[var(--shadow-sm)]'
                  : 'bg-[var(--surface)] hover:bg-[var(--surface-muted)]'
              }`}
            >
              <Globe className="mt-0.5 h-4 w-4 shrink-0" />
              <div>
                <div className="text-xs font-black">Open</div>
                <div className="text-[11px] font-semibold text-[var(--ink-muted)]">
                  Listed publicly for anyone
                </div>
              </div>
            </button>
            <button
              type="button"
              onClick={() => setAccessMode('whitelisted')}
              className={`flex items-start gap-2.5 rounded-2xl border-2 border-[#141414] p-3 text-left transition ${
                accessMode === 'whitelisted'
                  ? 'bg-[var(--lilac)] shadow-[var(--shadow-sm)]'
                  : 'bg-[var(--surface)] hover:bg-[var(--surface-muted)]'
              }`}
            >
              <Lock className="mt-0.5 h-4 w-4 shrink-0" />
              <div>
                <div className="text-xs font-black">Whitelisted</div>
                <div className="text-[11px] font-semibold text-[var(--ink-muted)]">
                  Invite link or allowlist
                </div>
              </div>
            </button>
          </div>

          {accessMode === 'whitelisted' && (
            <div className="space-y-1.5 rounded-2xl border-2 border-[#141414] bg-[var(--lilac-soft)] p-3">
              <label htmlFor="yap-whitelist" className="block text-[11px] font-black uppercase tracking-wider">
                Optional Wallet Allowlist (one per line or comma-separated)
              </label>
              <textarea
                id="yap-whitelist"
                rows={2}
                value={whitelistRaw}
                onChange={(e) => setWhitelistRaw(e.target.value)}
                placeholder="Paste Solana wallet addresses (optional — you'll also get a shareable invite link)"
                className="w-full resize-none rounded-xl border-2 border-[#141414] bg-[var(--surface)] px-2.5 py-2 font-mono text-[11px] font-semibold placeholder:font-sans placeholder:text-[var(--ink-muted)]/70"
              />
              <div className="text-[11px] font-semibold text-[var(--ink-muted)]">
                {parsedWhitelist.length > 0
                  ? `${parsedWhitelist.length} wallet${parsedWhitelist.length === 1 ? '' : 's'} will be pre-approved + invite link generated.`
                  : 'A private invite link will be generated automatically when you launch.'}
              </div>
            </div>
          )}
        </div>

        {error && (
          <div className="rounded-xl border-2 border-[#141414] bg-[var(--doom-soft)] px-3 py-2 text-xs font-bold text-[#7f1d1d]">
            {error}
          </div>
        )}

        <div className="flex items-center justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={handleClose}
            disabled={submitting}
            className="rounded-2xl border-2 border-[#141414] bg-[var(--surface)] px-4 py-2.5 text-xs font-black hover:bg-[var(--surface-muted)] disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={submitting || insufficientBalance}
            className="inline-flex items-center gap-2 rounded-2xl border-2 border-[#141414] bg-[var(--solar)] px-5 py-2.5 text-xs font-black shadow-[var(--shadow-sm)] transition hover:-translate-y-0.5 hover:bg-[var(--bloom)] disabled:opacity-50"
          >
            {submitting ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Launching…
              </>
            ) : !walletAddress ? (
              'Connect Wallet to Launch'
            ) : (
              <>
                <Plus className="h-4 w-4" />
                Launch Yap ({formatUsd(Math.max(0, parsedSeed))})
              </>
            )}
          </button>
        </div>
      </form>
    </dialog>
  );
}
