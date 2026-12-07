'use client';

import type {
  PrepareTradeResponse,
  ThesisEntryMode,
  ThesisRecord,
  TradeAction,
} from '@doomorbloom/shared';
import { PROTOCOL_MIN_BET_USD } from '@doomorbloom/shared';
import { useConnection, useWallet } from '@solana/wallet-adapter-react';
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  ChevronRight,
  Coins,
  Loader2,
  ShieldAlert,
  Wallet,
  X,
} from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { useAppState } from '@/components/AppContext';
import {
  formatCents,
  formatMarketSourceLabel,
  formatResolverTrustBadge,
  formatUsd,
  solanaExplorerAddressUrl,
  solanaExplorerTxUrl,
  truncateAddress,
} from '@/lib/format';
import { executePreparedVersionedTxs } from '@/lib/solana';

const AMOUNT_PRESETS = [5, 10, 25, 50, 100] as const;

export type PendingPreparedTrade =
  | {
      mode?: 'prepared';
      prepared: PrepareTradeResponse;
      amountUsd: number;
      entryMode: ThesisEntryMode;
      rawText?: string | null;
      isPublic: boolean;
    }
  | {
      mode: 'select_amount';
      thesis: ThesisRecord;
      action: Extract<TradeAction, 'APE' | 'FADE'>;
      headline: string;
      body: string | null;
    };

interface TradeConfirmDialogProps {
  pending: PendingPreparedTrade | null;
  onClose: () => void;
  onConfirmed?: (thesisId: string, signature: string) => void;
}

export function TradeConfirmDialog({
  pending,
  onClose,
  onConfirmed,
}: TradeConfirmDialogProps) {
  const titleId = useId();
  const amountInputId = useId();
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const pressedOutsideRef = useRef(false);

  const { connection } = useConnection();
  const { publicKey, sendTransaction } = useWallet();
  const {
    walletAddress,
    setWalletDialogOpen,
    usdcBalance,
    mintTestUsdc,
    isMintingFaucet,
    resolversByAuthority,
    refreshSnapshot,
    refreshBalances,
    setSelectedThesisId,
  } = useAppState();

  const [amountInput, setAmountInput] = useState('10');
  const [amountTouched, setAmountTouched] = useState(false);
  const [isSigning, setIsSigning] = useState(false);
  const [statusStep, setStatusStep] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [confirmedSig, setConfirmedSig] = useState<string | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (pending) {
      setAmountInput('10');
      setAmountTouched(false);
      setErrorMsg(null);
      setStatusStep(null);
      setConfirmedSig(null);
      setIsSigning(false);
      if (!dialog.open) {
        dialog.showModal();
      }
    } else if (dialog.open) {
      dialog.close();
    }
  }, [pending]);

  const isOutsideDialog = (e: React.PointerEvent<HTMLDialogElement>, dialog: HTMLDialogElement) => {
    const r = dialog.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };

  const isSelectAmount = pending?.mode === 'select_amount';
  const parsedAmount = Number(amountInput);
  const activeAmountUsd = isSelectAmount
    ? parsedAmount
    : pending?.amountUsd ?? 0;
  const amountInvalid =
    isSelectAmount &&
    amountTouched &&
    (!Number.isFinite(parsedAmount) || parsedAmount < PROTOCOL_MIN_BET_USD || parsedAmount > 10_000);

  const executeConfirmTransaction = async (params: {
    prepared: PrepareTradeResponse;
    amountUsd: number;
    entryMode: ThesisEntryMode;
    rawText?: string | null;
    isPublic: boolean;
  }) => {
    if (!publicKey || !walletAddress) {
      setWalletDialogOpen(true);
      return;
    }

    setStatusStep('Confirm in wallet…');
    const { primarySignature } = await executePreparedVersionedTxs({
      connection,
      serializedTxs:
        params.prepared.serializedTxs.length > 0
          ? params.prepared.serializedTxs
          : [params.prepared.serializedTx],
      sendTransaction: (tx, conn) => sendTransaction(tx, conn, { skipPreflight: false }),
    });

    setStatusStep('Finalizing…');

    const confirmRes = await fetch('/api/backend/api/trades/confirm', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        signature: primarySignature,
        userAddress: walletAddress,
        thesisId: params.prepared.thesisId,
        action: params.prepared.action,
        topic: params.prepared.topic,
        stance: params.prepared.stance,
        entryMode: params.entryMode,
        rawText: params.rawText ?? null,
        isPublic: params.isPublic,
        amountUsd: params.amountUsd,
        counterTake: params.prepared.counterTake || null,
        quoteSummary: params.prepared.quoteSummary,
        legs: params.prepared.legs,
      }),
    });

    const confirmJson = (await confirmRes.json().catch(() => ({}))) as {
      error?: string;
      thesis?: { id: string };
    };
    if (!confirmRes.ok) {
      throw new Error(confirmJson.error || `Confirm failed (${confirmRes.status})`);
    }

    const finalThesisId = confirmJson.thesis?.id ?? params.prepared.thesisId;
    setSelectedThesisId(finalThesisId);
    setConfirmedSig(primarySignature);
    setStatusStep(null);

    await Promise.all([refreshSnapshot(), refreshBalances()]);
    onConfirmed?.(finalThesisId, primarySignature);
  };

  const handleContinueSelectAmount = async () => {
    if (!pending || pending.mode !== 'select_amount') return;
    setAmountTouched(true);
    setErrorMsg(null);

    if (
      !Number.isFinite(parsedAmount) ||
      parsedAmount < PROTOCOL_MIN_BET_USD ||
      parsedAmount > 10_000
    ) {
      document.getElementById(amountInputId)?.focus();
      return;
    }

    if (!publicKey || !walletAddress) {
      setWalletDialogOpen(true);
      return;
    }

    setIsSigning(true);
    setStatusStep('Preparing trade…');
    try {
      const res = await fetch('/api/backend/api/trades/prepare', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          thesisId: pending.thesis.id,
          action: pending.action,
          userAddress: walletAddress,
          amountUsd: parsedAmount,
        }),
      });
      const prepared = (await res.json().catch(() => ({}))) as PrepareTradeResponse & {
        error?: string;
      };
      if (!res.ok) {
        throw new Error(prepared.error || `Could not prepare ${pending.action} (${res.status}).`);
      }

      await executeConfirmTransaction({
        prepared,
        amountUsd: parsedAmount,
        entryMode: pending.thesis.entry_mode ?? 'tweet',
        rawText: pending.thesis.raw_text ?? null,
        isPublic: false,
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Transaction failed or rejected.');
      setStatusStep(null);
    } finally {
      setIsSigning(false);
    }
  };

  const handleSignPrepared = async () => {
    if (!pending || pending.mode === 'select_amount') return;
    if (!publicKey || !walletAddress) {
      setWalletDialogOpen(true);
      return;
    }

    setIsSigning(true);
    setErrorMsg(null);
    try {
      await executeConfirmTransaction({
        prepared: pending.prepared,
        amountUsd: pending.amountUsd,
        entryMode: pending.entryMode,
        rawText: pending.rawText,
        isPublic: pending.isPublic,
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Transaction failed or rejected.');
      setStatusStep(null);
    } finally {
      setIsSigning(false);
    }
  };

  if (!pending) {
    return <dialog ref={dialogRef} className="hidden" />;
  }

  const insufficientUsdc =
    usdcBalance !== null &&
    Number.isFinite(activeAmountUsd) &&
    activeAmountUsd > 0 &&
    usdcBalance < activeAmountUsd;

  if (pending.mode === 'select_amount') {
    const isFade = pending.action === 'FADE';
    return (
      <dialog
        ref={dialogRef}
        aria-labelledby={titleId}
        onClose={() => {
          if (!isSigning) onClose();
        }}
        onPointerDown={(e) => {
          if (dialogRef.current && !isSigning) {
            pressedOutsideRef.current = isOutsideDialog(e, dialogRef.current);
          }
        }}
        onPointerUp={(e) => {
          if (
            dialogRef.current &&
            !isSigning &&
            pressedOutsideRef.current &&
            isOutsideDialog(e, dialogRef.current)
          ) {
            onClose();
          }
          pressedOutsideRef.current = false;
        }}
        className="nb-card m-auto max-h-[88dvh] w-[min(94vw,480px)] overflow-y-auto bg-[var(--surface)] p-5 text-[var(--ink)] sm:p-6"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <span
                className={`nb-badge uppercase ${
                  isFade ? 'bg-[var(--doom)]' : 'bg-[var(--bloom)]'
                }`}
              >
                {pending.action}
              </span>
              <span className="nb-badge bg-[var(--surface-muted)]">
                {pending.thesis.topic}
              </span>
            </div>
            <h1 id={titleId} className="mt-2.5 text-lg font-extrabold leading-snug tracking-tight sm:text-xl">
              {pending.headline}
            </h1>
          </div>

          <button
            type="button"
            onClick={onClose}
            disabled={isSigning}
            aria-label="Close trade dialog"
            className="nb-icon-btn shrink-0 bg-[var(--surface-muted)] hover:bg-[var(--doom-soft)] disabled:opacity-50"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {pending.body && (
          <p className="mt-2 text-sm font-medium leading-relaxed text-[var(--ink-muted)]">
            {pending.body}
          </p>
        )}

        {!confirmedSig && (
          <div className="mt-4 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <label htmlFor={amountInputId} className="font-display text-sm font-extrabold">
                Enter amount (USDC)
              </label>
              <span className="text-[11px] font-semibold text-[var(--ink-muted)] tabular-nums">
                {walletAddress && usdcBalance !== null
                  ? `Balance ${formatUsd(usdcBalance)}`
                  : `Min ${formatUsd(PROTOCOL_MIN_BET_USD)}`}
              </span>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {AMOUNT_PRESETS.map((preset) => {
                const selected = Number(amountInput) === preset;
                return (
                  <button
                    key={preset}
                    type="button"
                    disabled={isSigning}
                    aria-pressed={selected}
                    onClick={() => {
                      setAmountInput(String(preset));
                      setAmountTouched(false);
                      setErrorMsg(null);
                    }}
                    className={`nb-pill-chip px-3 font-mono text-xs ${
                      selected
                        ? 'bg-[var(--solar)]'
                        : 'bg-[var(--surface)] hover:bg-[var(--peach-soft)]'
                    }`}
                  >
                    ${preset}
                  </button>
                );
              })}
            </div>

            <input
              id={amountInputId}
              type="text"
              inputMode="decimal"
              disabled={isSigning}
              value={amountInput}
              onChange={(e) => {
                setAmountInput(e.target.value);
                setErrorMsg(null);
              }}
              onBlur={() => setAmountTouched(true)}
              placeholder="10"
              className={`nb-input min-h-[44px] py-2 font-mono text-base font-bold ${
                amountInvalid ? 'user-invalid-fallback' : ''
              }`}
            />

            {amountInvalid && (
              <p className="flex items-center gap-1.5 text-xs font-bold text-[#991b1b]">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                Enter ${PROTOCOL_MIN_BET_USD} to $10,000.
              </p>
            )}
          </div>
        )}

        {insufficientUsdc && !confirmedSig && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-2xl border-2 border-[#141414] bg-[var(--doom-soft)] p-3 text-xs font-bold text-[#7f1d1d]">
            <span>
              Need {formatUsd(activeAmountUsd)} USDC (have {formatUsd(usdcBalance ?? 0)}).
            </span>
            <button
              type="button"
              onClick={() => void mintTestUsdc()}
              disabled={isMintingFaucet}
              className="nb-pill-chip bg-[var(--bloom)] text-[var(--ink)]"
            >
              {isMintingFaucet ? (
                <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
              ) : (
                <Coins className="h-3 w-3" aria-hidden="true" />
              )}
              Get 1,000 USDC
            </button>
          </div>
        )}

        {errorMsg && (
          <div
            role="alert"
            className="mt-3 flex items-start gap-2 rounded-2xl border-2 border-[#141414] bg-[var(--doom-soft)] p-3 text-xs font-bold text-[#7f1d1d]"
          >
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{errorMsg}</span>
          </div>
        )}

        {confirmedSig ? (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-2xl border-2 border-[#141414] bg-[var(--bloom-soft)] p-4">
            <div className="flex items-center gap-2 text-sm font-extrabold text-[#14532d]">
              <CheckCircle2 className="h-5 w-5 shrink-0" aria-hidden="true" />
              <span>Trade confirmed</span>
            </div>
            <div className="flex items-center gap-2">
              <a
                href={solanaExplorerTxUrl(confirmedSig)}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 rounded-full border-2 border-[#141414] bg-[var(--surface)] px-3 py-1 font-mono text-xs font-bold underline"
              >
                View Tx
                <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
              </a>
              <button
                type="button"
                onClick={onClose}
                className="nb-btn bg-[var(--solar)] text-xs"
              >
                Done
              </button>
            </div>
          </div>
        ) : (
          <div className="mt-5 flex flex-wrap items-center justify-end gap-2.5">
            <button
              type="button"
              onClick={onClose}
              disabled={isSigning}
              className="nb-btn bg-[var(--surface-muted)] text-sm"
            >
              Cancel
            </button>

            {!walletAddress ? (
              <button
                type="button"
                autoFocus
                onClick={() => setWalletDialogOpen(true)}
                className="nb-btn bg-[var(--solar)] text-sm"
              >
                <Wallet className="h-4 w-4" aria-hidden="true" />
                Connect Wallet
              </button>
            ) : (
              <button
                type="button"
                autoFocus
                disabled={isSigning}
                onClick={() => void handleContinueSelectAmount()}
                className={`nb-btn text-sm ${
                  isFade ? 'bg-[var(--doom)]' : 'bg-[var(--bloom)]'
                }`}
              >
                {isSigning ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    <span>{statusStep ?? 'Processing…'}</span>
                  </>
                ) : (
                  <span>
                    Continue · {Number.isFinite(parsedAmount) && parsedAmount > 0 ? formatUsd(parsedAmount) : '$0'}
                  </span>
                )}
              </button>
            )}
          </div>
        )}
      </dialog>
    );
  }

  const { prepared, amountUsd } = pending;
  const isFade = prepared.action === 'FADE';
  const isDoom = prepared.stance === 'doom';
  const hasExternalScoredLeg = prepared.quoteSummary.some((leg) => {
    const auth = leg.creatorAuthority ?? leg.resolverTrust?.authority ?? null;
    const tier =
      leg.resolverTrust?.tier ?? (auth ? resolversByAuthority.get(auth)?.tier : undefined);
    return tier && tier !== 'SELF' && tier !== 'VERIFIED';
  });

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      onClose={() => {
        if (!isSigning) onClose();
      }}
      onPointerDown={(e) => {
        if (dialogRef.current && !isSigning) {
          pressedOutsideRef.current = isOutsideDialog(e, dialogRef.current);
        }
      }}
      onPointerUp={(e) => {
        if (
          dialogRef.current &&
          !isSigning &&
          pressedOutsideRef.current &&
          isOutsideDialog(e, dialogRef.current)
        ) {
          onClose();
        }
        pressedOutsideRef.current = false;
      }}
      className="nb-card m-auto max-h-[88dvh] w-[min(94vw,560px)] overflow-y-auto bg-[var(--surface)] p-5 text-[var(--ink)] sm:p-6"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <span
              className={`nb-badge uppercase ${
                isFade
                  ? 'bg-[var(--doom)]'
                  : prepared.action === 'APE'
                    ? 'bg-[var(--bloom)]'
                    : isDoom
                      ? 'bg-[var(--doom-soft)]'
                      : 'bg-[var(--bloom-soft)]'
              }`}
            >
              {prepared.action === 'ORIGINAL' ? prepared.stance : prepared.action}
            </span>
            <span className="nb-badge bg-[var(--sky-soft)] font-mono">
              {formatUsd(amountUsd)}
            </span>
          </div>
          <h1 id={titleId} className="mt-2 truncate text-xl font-extrabold tracking-tight">
            {prepared.topic}
          </h1>
        </div>

        <button
          type="button"
          onClick={onClose}
          disabled={isSigning}
          aria-label="Close trade confirmation dialog"
          className="nb-icon-btn shrink-0 bg-[var(--surface-muted)] hover:bg-[var(--doom-soft)] disabled:opacity-50"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      <div className="mt-4 space-y-2">
        <ul className="space-y-2">
          {prepared.quoteSummary.map((leg) => (
            <li
              key={`${leg.marketPda}-${leg.side}`}
              className="rounded-2xl border-2 border-[#141414] bg-[var(--surface-muted)]/60 p-3"
            >
              <div className="flex items-start justify-between gap-2">
                <p className="flex-1 text-xs font-extrabold leading-snug">{leg.question}</p>
                <span
                  className={`shrink-0 rounded-full border border-[#141414] px-2 py-0.5 font-mono text-[10px] font-extrabold ${
                    leg.side === 'YES' ? 'bg-[var(--bloom)]' : 'bg-[var(--doom)]'
                  }`}
                >
                  {leg.side}
                </span>
              </div>

              <div className="mt-1.5 flex items-center justify-between gap-2 font-mono text-[11px] font-bold text-[var(--ink-muted)]">
                <span>
                  {formatUsd(leg.collateralUsdc)} → ~{leg.estimatedShares.toFixed(2)} shares
                </span>
                <span>{formatCents(leg.entryPrice)}</span>
              </div>
            </li>
          ))}
        </ul>

        <details className="nb-details rounded-2xl border border-[#141414]/30 bg-[var(--surface-muted)]/35 px-3 py-2 text-xs">
          <summary className="flex cursor-pointer items-center gap-1.5 font-bold text-[var(--ink-muted)] hover:text-[var(--ink)]">
            <ChevronRight className="nb-details-chevron h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>Details</span>
          </summary>

          <div className="mt-2.5 space-y-2 text-[11px] font-semibold text-[var(--ink-muted)]">
            {prepared.counterTake && (
              <p className="rounded-xl border border-[#141414]/25 bg-[var(--solar-soft)] px-2.5 py-2 text-[var(--ink)]">
                <strong className="font-extrabold">Counter-take: </strong>
                {prepared.counterTake}
              </p>
            )}

            {prepared.quoteSummary.map((leg) => {
              const auth = leg.creatorAuthority ?? leg.resolverTrust?.authority ?? null;
              const trustBadge = formatResolverTrustBadge({
                trust: leg.resolverTrust,
                reputation: auth ? resolversByAuthority.get(auth) ?? null : null,
                authority: auth,
              });
              return (
                <div
                  key={`detail-${leg.marketPda}-${leg.side}`}
                  className="flex flex-wrap items-center justify-between gap-2 border-t border-[#141414]/15 pt-1.5 font-mono"
                >
                  <span>
                    {formatMarketSourceLabel(leg.sourceType, leg.conditionId)} · Min{' '}
                    {leg.minSharesOut.toFixed(2)} sh · {trustBadge.label}
                  </span>
                  {trustBadge.authority && (
                    <a
                      href={solanaExplorerAddressUrl(trustBadge.authority)}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-0.5 underline"
                    >
                      {truncateAddress(trustBadge.authority, 4, 4)}
                      <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                    </a>
                  )}
                </div>
              );
            })}
          </div>
        </details>

        {hasExternalScoredLeg && (
          <div className="flex items-start gap-2 rounded-2xl border-2 border-[#141414] bg-[var(--sky-soft)] p-3 text-xs font-semibold">
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-[#0369a1]" aria-hidden="true" />
            <span>External market — settled by third-party resolver.</span>
          </div>
        )}
      </div>

      {prepared.simulationWarning && (
        <div className="mt-3 flex items-start gap-2 rounded-2xl border-2 border-[#141414] bg-[var(--solar-soft)] p-3 text-xs font-bold">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#b45309]" aria-hidden="true" />
          <span>{prepared.simulationWarning}</span>
        </div>
      )}

      {insufficientUsdc && !confirmedSig && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-2xl border-2 border-[#141414] bg-[var(--doom-soft)] p-3 text-xs font-bold text-[#7f1d1d]">
          <span>
            Need {formatUsd(amountUsd)} USDC (have {formatUsd(usdcBalance ?? 0)}).
          </span>
          <button
            type="button"
            onClick={() => void mintTestUsdc()}
            disabled={isMintingFaucet}
            className="nb-pill-chip bg-[var(--bloom)] text-[var(--ink)]"
          >
            {isMintingFaucet ? (
              <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
            ) : (
              <Coins className="h-3 w-3" aria-hidden="true" />
            )}
            Get 1,000 USDC
          </button>
        </div>
      )}

      {errorMsg && (
        <div
          role="alert"
          className="mt-3 flex items-start gap-2 rounded-2xl border-2 border-[#141414] bg-[var(--doom-soft)] p-3 text-xs font-bold text-[#7f1d1d]"
        >
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{errorMsg}</span>
        </div>
      )}

      {confirmedSig ? (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-2xl border-2 border-[#141414] bg-[var(--bloom-soft)] p-4">
          <div className="flex items-center gap-2 text-sm font-extrabold text-[#14532d]">
            <CheckCircle2 className="h-5 w-5 shrink-0" aria-hidden="true" />
            <span>Trade confirmed</span>
          </div>
          <div className="flex items-center gap-2">
            <a
              href={solanaExplorerTxUrl(confirmedSig)}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 rounded-full border-2 border-[#141414] bg-[var(--surface)] px-3 py-1 font-mono text-xs font-bold underline"
            >
              View Tx
              <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
            </a>
            <button
              type="button"
              onClick={onClose}
              className="nb-btn bg-[var(--solar)] text-xs"
            >
              Done
            </button>
          </div>
        </div>
      ) : (
        <div className="mt-5 flex flex-wrap items-center justify-end gap-2.5">
          <button
            type="button"
            onClick={onClose}
            disabled={isSigning}
            className="nb-btn bg-[var(--surface-muted)] text-sm"
          >
            Cancel
          </button>

          {!walletAddress ? (
            <button
              type="button"
              autoFocus
              onClick={() => setWalletDialogOpen(true)}
              className="nb-btn bg-[var(--solar)] text-sm"
            >
              <Wallet className="h-4 w-4" aria-hidden="true" />
              Connect Wallet
            </button>
          ) : (
            <button
              type="button"
              autoFocus
              disabled={isSigning}
              onClick={() => void handleSignPrepared()}
              className={`nb-btn text-sm ${
                isFade ? 'bg-[var(--doom)]' : 'bg-[var(--bloom)]'
              }`}
            >
              {isSigning ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  <span>{statusStep ?? 'Confirming…'}</span>
                </>
              ) : (
                <span>
                  Confirm · {formatUsd(amountUsd)}
                </span>
              )}
            </button>
          )}
        </div>
      )}
    </dialog>
  );
}
