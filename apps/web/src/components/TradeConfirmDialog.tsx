'use client';

import type { PrepareTradeResponse, ThesisEntryMode } from '@doomorbloom/shared';
import { useConnection, useWallet } from '@solana/wallet-adapter-react';
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  Coins,
  Loader2,
  ShieldAlert,
  Sparkles,
  Wallet,
  X,
} from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { useAppState } from '@/components/AppContext';
import { AgentAvatar } from '@/components/Mascots';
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

export interface PendingPreparedTrade {
  prepared: PrepareTradeResponse;
  amountUsd: number;
  entryMode: ThesisEntryMode;
  rawText?: string | null;
  isPublic: boolean;
}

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

  const [isSigning, setIsSigning] = useState(false);
  const [statusStep, setStatusStep] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [confirmedSig, setConfirmedSig] = useState<string | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (pending && !dialog.open) {
      setErrorMsg(null);
      setStatusStep(null);
      setConfirmedSig(null);
      setIsSigning(false);
      dialog.showModal();
    } else if (!pending && dialog.open) {
      dialog.close();
    }
  }, [pending]);

  const isOutsideDialog = (e: React.PointerEvent<HTMLDialogElement>, dialog: HTMLDialogElement) => {
    const r = dialog.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };

  const handleSignAndConfirm = async () => {
    if (!pending) return;
    if (!publicKey || !walletAddress) {
      setWalletDialogOpen(true);
      return;
    }

    setIsSigning(true);
    setErrorMsg(null);
    setStatusStep('Waiting for Phantom approval…');

    try {
      const { primarySignature } = await executePreparedVersionedTxs({
        connection,
        serializedTxs:
          pending.prepared.serializedTxs.length > 0
            ? pending.prepared.serializedTxs
            : [pending.prepared.serializedTx],
        sendTransaction: (tx, conn) => sendTransaction(tx, conn, { skipPreflight: false }),
      });

      setStatusStep('Indexing confirmed Devnet bundle…');

      const confirmRes = await fetch('/api/backend/api/trades/confirm', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          signature: primarySignature,
          userAddress: walletAddress,
          thesisId: pending.prepared.thesisId,
          action: pending.prepared.action,
          topic: pending.prepared.topic,
          stance: pending.prepared.stance,
          entryMode: pending.entryMode,
          rawText: pending.rawText ?? null,
          isPublic: pending.isPublic,
          amountUsd: pending.amountUsd,
          counterTake: pending.prepared.counterTake || null,
          quoteSummary: pending.prepared.quoteSummary,
          legs: pending.prepared.legs,
        }),
      });

      const confirmJson = (await confirmRes.json().catch(() => ({}))) as {
        error?: string;
        thesis?: { id: string };
      };
      if (!confirmRes.ok) {
        throw new Error(confirmJson.error || `Confirm failed (HTTP ${confirmRes.status})`);
      }

      const finalThesisId = confirmJson.thesis?.id ?? pending.prepared.thesisId;
      setSelectedThesisId(finalThesisId);
      setConfirmedSig(primarySignature);
      setStatusStep(null);

      await Promise.all([refreshSnapshot(), refreshBalances()]);
      onConfirmed?.(finalThesisId, primarySignature);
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

  const { prepared, amountUsd } = pending;
  const isFade = prepared.action === 'FADE';
  const isDoom = prepared.stance === 'doom';
  const insufficientUsdc = usdcBalance !== null && usdcBalance < amountUsd;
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
      className="nb-card m-auto max-h-[88dvh] w-[min(94vw,620px)] overflow-y-auto bg-[var(--surface)] p-5 text-[var(--ink)] sm:p-6"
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
                    : 'bg-[var(--solar)]'
              }`}
            >
              {prepared.action === 'ORIGINAL'
                ? '1-Click Bundle'
                : `${prepared.action} Execution`}
            </span>
            <span
              className={`nb-badge uppercase ${
                isDoom ? 'bg-[var(--doom-soft)]' : 'bg-[var(--bloom-soft)]'
              }`}
            >
              {prepared.stance}
            </span>
            <span className="nb-badge bg-[var(--sky-soft)] font-mono">
              {prepared.quoteSummary.length}{' '}
              {prepared.quoteSummary.length === 1 ? 'leg' : 'legs'} · {formatUsd(amountUsd)}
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

      {prepared.counterTake && (
        <div className="mt-4 flex items-start gap-2.5 rounded-2xl border-2 border-[#141414] bg-[var(--solar-soft)] p-3">
          <AgentAvatar role="critic" className="h-8 w-8 shrink-0" />
          <div className="min-w-0 text-xs">
            <div className="font-extrabold uppercase tracking-wide text-[var(--ink)]">
              Doomer Counter-Take
            </div>
            <p className="mt-0.5 font-semibold leading-snug text-[var(--ink-muted)]">
              {prepared.counterTake}
            </p>
          </div>
        </div>
      )}

      <div className="mt-4 space-y-2.5">
        <div className="flex items-center justify-between text-xs font-extrabold uppercase tracking-wider text-[var(--ink-muted)]">
          <span>Zoomer v0 Bundle Preview</span>
          <span
            className={`rounded-full border border-[#141414] px-2 py-0.5 text-[10px] ${
              prepared.simulationOk ? 'bg-[var(--bloom)]' : 'bg-[var(--solar)]'
            }`}
          >
            {prepared.simulationOk ? 'Preflight OK' : 'Review Simulation'}
          </span>
        </div>

        <ul className="space-y-2">
          {prepared.quoteSummary.map((leg) => {
            const auth = leg.creatorAuthority ?? leg.resolverTrust?.authority ?? null;
            const trustBadge = formatResolverTrustBadge({
              trust: leg.resolverTrust,
              reputation: auth ? resolversByAuthority.get(auth) ?? null : null,
              authority: auth,
            });
            return (
              <li
                key={`${leg.marketPda}-${leg.side}`}
                className="rounded-2xl border-2 border-[#141414] bg-[var(--surface-muted)]/60 p-3"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <p className="flex-1 text-xs font-extrabold leading-snug">{leg.question}</p>
                  <div className="flex shrink-0 flex-wrap items-center gap-1">
                    <span className="rounded-full border border-[#141414] bg-[var(--surface)] px-2 py-0.5 font-mono text-[10px] font-bold">
                      {formatMarketSourceLabel(leg.sourceType, leg.conditionId)}
                    </span>
                    <span
                      title={trustBadge.detail}
                      className={`rounded-full border border-[#141414] px-2 py-0.5 font-mono text-[10px] font-extrabold ${trustBadge.bgClass}`}
                    >
                      {trustBadge.label}
                    </span>
                    <span
                      className={`rounded-full border border-[#141414] px-2 py-0.5 font-mono text-[10px] font-extrabold ${
                        leg.side === 'YES' ? 'bg-[var(--bloom)]' : 'bg-[var(--doom)]'
                      }`}
                    >
                      BUY {leg.side}
                    </span>
                  </div>
                </div>

                <div className="mt-2 flex flex-wrap items-center justify-between gap-2 font-mono text-[11px] font-bold text-[var(--ink-muted)]">
                  <span>
                    {formatUsd(leg.collateralUsdc)} → ~{leg.estimatedShares.toFixed(2)} {leg.side} shares
                  </span>
                  <span>
                    Odds {formatCents(leg.entryPrice)} · Min {leg.minSharesOut.toFixed(2)} sh
                  </span>
                </div>

                <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-[10px] font-semibold text-[var(--ink-muted)]">
                  <span>{trustBadge.detail}</span>
                  {trustBadge.authority && (
                    <a
                      href={solanaExplorerAddressUrl(trustBadge.authority)}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-0.5 font-mono font-bold underline"
                    >
                      Resolver {truncateAddress(trustBadge.authority, 4, 4)}
                      <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                    </a>
                  )}
                </div>

                {leg.needsLiquiditySeed && (
                  <div className="mt-1.5 inline-flex items-center gap-1 rounded-full border border-[#141414] bg-[var(--lilac-soft)] px-2 py-0.5 text-[10px] font-bold">
                    <Sparkles className="h-3 w-3" aria-hidden="true" />
                    Includes initial LP seed + swap in same tx
                  </div>
                )}
              </li>
            );
          })}
        </ul>

        {hasExternalScoredLeg && (
          <div className="flex items-start gap-2 rounded-2xl border-2 border-[#141414] bg-[var(--sky-soft)] p-3 text-xs font-semibold">
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-[#0369a1]" aria-hidden="true" />
            <span>
              One or more legs trade on reputation-scored external Devnet pools. Settlement depends on
              their on-chain resolver authority rather than Boomer.
            </span>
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
            Wallet has {formatUsd(usdcBalance ?? 0)} mUSDC, needs {formatUsd(amountUsd)}.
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
            Mint 1,000 mUSDC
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
        <div className="mt-4 space-y-3 rounded-2xl border-2 border-[#141414] bg-[var(--bloom-soft)] p-4">
          <div className="flex items-center gap-2 text-sm font-extrabold text-[#14532d]">
            <CheckCircle2 className="h-5 w-5 shrink-0" aria-hidden="true" />
            <span>Executed on Solana Devnet!</span>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <a
              href={solanaExplorerTxUrl(confirmedSig)}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 rounded-full border-2 border-[#141414] bg-[var(--surface)] px-3 py-1 font-mono text-xs font-bold underline"
            >
              Tx {truncateAddress(confirmedSig, 8, 6)}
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
              Connect Wallet to Sign
            </button>
          ) : (
            <button
              type="button"
              autoFocus
              disabled={isSigning}
              onClick={() => void handleSignAndConfirm()}
              className={`nb-btn text-sm ${
                isFade ? 'bg-[var(--doom)]' : 'bg-[var(--bloom)]'
              }`}
            >
              {isSigning ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  <span>{statusStep ?? 'Signing…'}</span>
                </>
              ) : (
                <>
                  <Sparkles className="h-4 w-4" aria-hidden="true" />
                  <span>
                    Sign {prepared.serializedTxs.length > 1 ? `${prepared.serializedTxs.length} Txs` : '1-Click'} in Phantom ({formatUsd(amountUsd)})
                  </span>
                </>
              )}
            </button>
          )}
        </div>
      )}
    </dialog>
  );
}
