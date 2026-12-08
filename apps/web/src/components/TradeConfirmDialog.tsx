'use client';

import type {
  ExecuteTradeResponse,
  PrepareTradeResponse,
  ThesisEntryMode,
  ThesisLegBlueprint,
  ThesisRecord,
  TradeAction,
} from '@doomorbloom/shared';
import { PROTOCOL_MAX_BET_USD, PROTOCOL_MIN_BET_USD } from '@doomorbloom/shared';
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  ChevronRight,
  Loader2,
  ShieldAlert,
  Wallet,
  X,
} from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { useAppState } from '@/components/AppContext';
import { UsdcAmountInput } from '@/components/UsdcAmountInput';
import {
  formatCents,
  formatMarketSourceLabel,
  formatResolverTrustBadge,
  formatUsd,
  solanaExplorerAddressUrl,
  solanaExplorerTxUrl,
  truncateAddress,
} from '@/lib/format';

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

  const {
    walletAddress,
    authorizedFetch,
    setWalletDialogOpen,
    depositBalance,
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
  const [partialRefundUsdc, setPartialRefundUsdc] = useState<number>(0);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (pending) {
      setAmountInput('10');
      setAmountTouched(false);
      setErrorMsg(null);
      setStatusStep(null);
      setConfirmedSig(null);
      setPartialRefundUsdc(0);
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
    (!Number.isFinite(parsedAmount) ||
      parsedAmount < PROTOCOL_MIN_BET_USD ||
      parsedAmount > PROTOCOL_MAX_BET_USD);

  const executeTradeFromDeposit = async (params: {
    thesisId?: string;
    action: TradeAction;
    topic: string;
    stance: 'doom' | 'bloom';
    amountUsd: number;
    entryMode: ThesisEntryMode;
    rawText?: string | null;
    isPublic: boolean;
    counterTake?: string | null;
    legs?: ThesisLegBlueprint[];
  }) => {
    if (!walletAddress) {
      setWalletDialogOpen(true);
      return;
    }

    setStatusStep('Placing your bet…');
    const res = await authorizedFetch('/api/backend/api/trades/execute', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        thesisId: params.thesisId,
        action: params.action,
        userAddress: walletAddress,
        amountUsd: params.amountUsd,
        entryMode: params.entryMode,
        topic: params.topic,
        stance: params.stance,
        rawText: params.rawText ?? undefined,
        isPublic: params.isPublic,
        counterTake: params.counterTake ?? undefined,
        legs: params.legs,
      }),
    });

    const json = (await res.json().catch(() => ({}))) as Partial<ExecuteTradeResponse> & {
      error?: string;
    };
    if (!res.ok || !json.primarySignature) {
      throw new Error(json.error || `Trade execution failed (${res.status})`);
    }

    const finalThesisId = json.thesis?.id ?? params.thesisId ?? '';
    if (finalThesisId) {
      setSelectedThesisId(finalThesisId);
    }
    setConfirmedSig(json.primarySignature);
    setPartialRefundUsdc(json.partialRefundUsdc ?? 0);
    setStatusStep(null);

    await Promise.all([refreshSnapshot(), refreshBalances()]);
    onConfirmed?.(finalThesisId, json.primarySignature);
  };

  const handleContinueSelectAmount = async () => {
    if (!pending || pending.mode !== 'select_amount') return;
    setAmountTouched(true);
    setErrorMsg(null);

    if (
      !Number.isFinite(parsedAmount) ||
      parsedAmount < PROTOCOL_MIN_BET_USD ||
      parsedAmount > PROTOCOL_MAX_BET_USD
    ) {
      document.getElementById(amountInputId)?.focus();
      return;
    }

    if (!walletAddress) {
      setWalletDialogOpen(true);
      return;
    }

    setIsSigning(true);
    setStatusStep('Placing your bet…');
    try {
      await executeTradeFromDeposit({
        thesisId: pending.thesis.id,
        action: pending.action,
        topic: pending.thesis.topic,
        stance: pending.thesis.stance,
        amountUsd: parsedAmount,
        entryMode: pending.thesis.entry_mode ?? 'tweet',
        rawText: pending.thesis.raw_text ?? null,
        isPublic: false,
        counterTake: pending.thesis.counter_take ?? null,
        legs: pending.thesis.legs_blueprint ?? undefined,
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Trade execution failed.');
      setStatusStep(null);
    } finally {
      setIsSigning(false);
    }
  };

  const handleSignPrepared = async () => {
    if (!pending || pending.mode === 'select_amount') return;
    if (!walletAddress) {
      setWalletDialogOpen(true);
      return;
    }

    setIsSigning(true);
    setErrorMsg(null);
    try {
      await executeTradeFromDeposit({
        thesisId: pending.prepared.thesisId,
        action: pending.prepared.action,
        topic: pending.prepared.topic,
        stance: pending.prepared.stance,
        amountUsd: pending.amountUsd,
        entryMode: pending.entryMode,
        rawText: pending.rawText,
        isPublic: pending.isPublic,
        counterTake: pending.prepared.counterTake,
        legs: pending.prepared.legs,
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Trade execution failed.');
      setStatusStep(null);
    } finally {
      setIsSigning(false);
    }
  };

  if (!pending) {
    return <dialog ref={dialogRef} className="hidden" />;
  }

  const insufficientUsdc =
    depositBalance !== null &&
    Number.isFinite(activeAmountUsd) &&
    activeAmountUsd > 0 &&
    depositBalance < activeAmountUsd;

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
          <div className="mt-4">
            <UsdcAmountInput
              id={amountInputId}
              value={amountInput}
              onChange={(next) => {
                setAmountInput(next);
                setErrorMsg(null);
              }}
              onBlur={() => setAmountTouched(true)}
              minUsd={PROTOCOL_MIN_BET_USD}
              maxUsd={PROTOCOL_MAX_BET_USD}
              balance={depositBalance}
              walletConnected={Boolean(walletAddress)}
              invalid={amountInvalid}
              disabled={isSigning}
              accentColor={pending.action === 'FADE' ? 'var(--doom)' : 'var(--bloom)'}
            />
          </div>
        )}

        {insufficientUsdc && !confirmedSig && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-2xl border-2 border-[#141414] bg-[var(--doom-soft)] p-3 text-xs font-bold text-[#7f1d1d]">
            <span>
              Need {formatUsd(activeAmountUsd)} Doblo balance (have {formatUsd(depositBalance ?? 0)}).
            </span>
            <button
              type="button"
              onClick={() => {
                onClose();
                setWalletDialogOpen(true);
              }}
              className="nb-pill-chip bg-[var(--surface)] px-3 text-[11px] font-extrabold text-[var(--ink)] hover:bg-[var(--solar)]"
            >
              Deposit / Top Up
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
                View receipt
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
                disabled={isSigning || insufficientUsdc}
                onClick={() => void handleContinueSelectAmount()}
                className={`nb-btn text-sm disabled:opacity-55 ${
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
                    Bet {pending.action} · {Number.isFinite(parsedAmount) && parsedAmount > 0 ? formatUsd(parsedAmount) : '$0'}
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

      <div className="mt-4 space-y-2.5">
        <div className="nb-terminal p-3.5">
          <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2 border-b border-[var(--term-border)] pb-2 font-mono text-[11px] font-bold">
            <span className="text-[var(--term-ink-muted)]">
              Your bet · {prepared.quoteSummary.length}{' '}
              {prepared.quoteSummary.length === 1 ? 'market' : 'markets'}
            </span>
            <span className="nb-terminal-pill bg-[var(--term-surface)] text-[var(--bloom)]">
              {prepared.serializedTxs.length > 1
                ? `${prepared.serializedTxs.length} steps`
                : '1 click · Devnet'}
            </span>
          </div>

          <ul className="space-y-2">
            {prepared.quoteSummary.map((leg) => (
              <li
                key={`${leg.marketPda}-${leg.side}`}
                className="nb-terminal-row p-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <p className="flex-1 text-xs font-bold leading-snug text-[var(--term-ink)]">
                    {leg.question}
                  </p>
                  <span
                    className={`shrink-0 rounded-full px-2 py-0.5 font-mono text-[10px] font-extrabold text-[var(--ink)] ${
                      leg.side === 'YES' ? 'bg-[var(--bloom)]' : 'bg-[var(--doom)]'
                    }`}
                  >
                    {leg.side}
                  </span>
                </div>

                <div className="mt-1.5 flex items-center justify-between gap-2 font-mono text-[11px] tabular-nums">
                  <span className="font-medium text-[var(--term-ink-muted)]">
                    {formatUsd(leg.collateralUsdc)} → ~{leg.estimatedShares.toFixed(2)} shares
                  </span>
                  <span className="font-extrabold text-[var(--term-ink)]">
                    {formatCents(leg.entryPrice)}
                  </span>
                </div>
              </li>
            ))}
          </ul>

          <details className="nb-details mt-2.5 border-t border-[var(--term-border)] pt-2.5 text-xs">
            <summary className="flex cursor-pointer items-center gap-1.5 font-bold text-[var(--term-ink-muted)] transition-colors hover:text-[var(--term-ink)]">
              <ChevronRight className="nb-details-chevron h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>Market &amp; settlement details</span>
            </summary>

            <div className="mt-2.5 space-y-2 text-[11px] font-medium text-[var(--term-ink-muted)]">
              {prepared.counterTake && (
                <p className="rounded-xl border border-[var(--solar)]/35 bg-[var(--term-surface)] px-2.5 py-2 text-[var(--term-ink)]">
                  <strong className="font-extrabold text-[var(--solar)]">The other side: </strong>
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
                    className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--term-border)] pt-1.5 font-mono"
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
                        className="inline-flex items-center gap-0.5 text-[var(--sky)] underline"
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
        </div>

        {hasExternalScoredLeg && (
          <div className="flex items-start gap-2 rounded-2xl border border-[#141414]/25 bg-[var(--sky-soft)] p-3 text-xs font-semibold">
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-[#0369a1]" aria-hidden="true" />
            <span>Outside market — settled by a public third-party resolver.</span>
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
            Need {formatUsd(amountUsd)} Doblo balance (have {formatUsd(depositBalance ?? 0)}).
          </span>
          <button
            type="button"
            onClick={() => {
              onClose();
              setWalletDialogOpen(true);
            }}
            className="nb-pill-chip bg-[var(--surface)] px-3 text-[11px] font-extrabold text-[var(--ink)] hover:bg-[var(--solar)]"
          >
            Deposit / Top Up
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
          <div className="space-y-0.5 text-sm font-extrabold text-[#14532d]">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="h-5 w-5 shrink-0" aria-hidden="true" />
              <span>Trade confirmed</span>
            </div>
            {partialRefundUsdc > 0 && (
              <p className="text-xs font-bold">
                Refunded {formatUsd(partialRefundUsdc)} for markets that couldn&apos;t be filled.
              </p>
            )}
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
              disabled={isSigning || insufficientUsdc}
              onClick={() => void handleSignPrepared()}
              className={`nb-btn text-sm disabled:opacity-55 ${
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
