'use client';

import { useWallet } from '@solana/wallet-adapter-react';
import { WalletReadyState } from '@solana/wallet-adapter-base';
import {
  AlertTriangle,
  ArrowUpRight,
  Check,
  Coins,
  Copy,
  Loader2,
  LogOut,
  RefreshCw,
  Sparkles,
  Wallet,
  X,
} from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { useAppState } from '@/components/AppContext';
import { DEMO_WALLET_NAME } from '@/lib/demo-wallet';
import { formatUsd, solanaExplorerAddressUrl, solanaExplorerTxUrl, truncateAddress } from '@/lib/format';
import { formatDevnetMismatchMessage } from '@/lib/solana';

export function WalletModal() {
  const titleId = useId();
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const pressedOutsideRef = useRef(false);

  const { wallets, select, connect, disconnect, connecting } = useWallet();
  const {
    walletAddress,
    isDemoWallet,
    walletDevnetStatus,
    walletDialogOpen,
    setWalletDialogOpen,
    solBalance,
    usdcBalance,
    isLoadingBalances,
    refreshBalances,
    isFundingWallet,
    fundingNotice,
    requestTestFunds,
  } = useAppState();

  const [copied, setCopied] = useState(false);
  const [connectError, setConnectError] = useState<string | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (walletDialogOpen && !dialog.open) {
      setConnectError(null);
      dialog.showModal();
    } else if (!walletDialogOpen && dialog.open) {
      dialog.close();
    }
  }, [walletDialogOpen]);

  const handleClose = () => {
    setWalletDialogOpen(false);
  };

  const handleSelectWallet = async (walletName: string) => {
    setConnectError(null);
    const target = wallets.find((w) => w.adapter.name === walletName);
    if (!target) return;

    try {
      select(target.adapter.name);
      if (
        target.readyState === WalletReadyState.Installed ||
        target.readyState === WalletReadyState.Loadable
      ) {
        await connect().catch(() => {
          // Some adapters auto-connect on select() via WalletProvider autoConnect
        });
      }
      setWalletDialogOpen(false);
    } catch (err) {
      setConnectError(err instanceof Error ? err.message : 'Could not connect wallet.');
    }
  };

  const handleCopy = async () => {
    if (!walletAddress) return;
    try {
      await navigator.clipboard.writeText(walletAddress);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  const isOutsideDialog = (e: React.PointerEvent<HTMLDialogElement>, dialog: HTMLDialogElement) => {
    const r = dialog.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      onClose={handleClose}
      onPointerDown={(e) => {
        if (dialogRef.current) {
          pressedOutsideRef.current = isOutsideDialog(e, dialogRef.current);
        }
      }}
      onPointerUp={(e) => {
        if (dialogRef.current && pressedOutsideRef.current && isOutsideDialog(e, dialogRef.current)) {
          handleClose();
        }
        pressedOutsideRef.current = false;
      }}
      className="nb-card m-auto w-[min(92vw,420px)] bg-[var(--surface)] p-5 text-[var(--ink)] sm:p-6"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-2">
          <h1 id={titleId} className="text-xl font-extrabold tracking-tight">
            {walletAddress ? 'Wallet' : 'Connect Wallet'}
          </h1>
          <span
            className={`nb-badge uppercase ${
              walletAddress && walletDevnetStatus.needsDevnetSetup
                ? 'bg-[var(--doom-soft)] text-[#7f1d1d]'
                : 'bg-[var(--solar)]'
            }`}
          >
            {walletAddress && walletDevnetStatus.needsDevnetSetup ? 'Wrong Network' : 'Devnet'}
          </span>
          {walletAddress && isDemoWallet && (
            <span className="nb-badge bg-[var(--bloom)] uppercase">Demo</span>
          )}
        </div>
        <button
          type="button"
          onClick={handleClose}
          aria-label="Close wallet dialog"
          className="nb-icon-btn bg-[var(--surface-muted)] hover:bg-[var(--doom-soft)]"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      {walletAddress ? (
        <div className="mt-4 space-y-4">
          {walletDevnetStatus.needsDevnetSetup && (
            <div
              role="alert"
              className="nb-card-sm flex items-start gap-2.5 bg-[var(--doom-soft)] px-3.5 py-2.5 text-xs font-bold text-[#7f1d1d]"
            >
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <div className="space-y-1">
                <div className="uppercase tracking-wide">Switch to Solana Devnet</div>
                <p className="font-medium leading-relaxed">
                  {formatDevnetMismatchMessage(walletDevnetStatus)}
                </p>
              </div>
            </div>
          )}

          <div className="nb-card-inset space-y-3 p-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-mono text-sm font-bold">
                <Wallet className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{truncateAddress(walletAddress, 6, 6)}</span>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => void handleCopy()}
                  className="nb-pill-chip bg-[var(--surface)] px-2.5 text-xs hover:bg-[var(--solar-soft)]"
                >
                  {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                  {copied ? 'Copied' : 'Copy'}
                </button>
                <a
                  href={solanaExplorerAddressUrl(walletAddress)}
                  target="_blank"
                  rel="noreferrer"
                  className="nb-pill-chip bg-[var(--surface)] px-2.5 text-xs no-underline hover:bg-[var(--sky-soft)]"
                >
                  Explorer
                  <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                </a>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div className="rounded-xl border-2 border-[#141414] bg-[var(--surface)] p-3">
                <div className="text-[10px] font-extrabold uppercase tracking-wider text-[var(--ink-muted)]">
                  USDC
                </div>
                <div className="mt-0.5 text-lg font-extrabold tabular-nums">
                  {usdcBalance !== null ? formatUsd(usdcBalance) : '—'}
                </div>
              </div>
              <div className="rounded-xl border-2 border-[#141414] bg-[var(--surface)] p-3">
                <div className="text-[10px] font-extrabold uppercase tracking-wider text-[var(--ink-muted)]">
                  SOL
                </div>
                <div className="mt-0.5 text-lg font-extrabold tabular-nums">
                  {solBalance !== null ? `${solBalance.toFixed(3)} SOL` : '—'}
                </div>
              </div>
            </div>
          </div>

          {fundingNotice && (
            <div
              role="status"
              className={`nb-card-sm px-3.5 py-2.5 text-xs font-bold ${
                fundingNotice.isError
                  ? 'bg-[var(--doom-soft)] text-[#7f1d1d]'
                  : 'bg-[var(--bloom-soft)] text-[#14532d]'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span>{fundingNotice.text}</span>
                {fundingNotice.txSig && (
                  <a
                    href={solanaExplorerTxUrl(fundingNotice.txSig)}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-0.5 underline"
                  >
                    Tx
                    <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                  </a>
                )}
              </div>
            </div>
          )}

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void requestTestFunds()}
              disabled={isFundingWallet}
              className="nb-btn flex-1 bg-[var(--bloom)] text-sm"
            >
              {isFundingWallet ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <Coins className="h-4 w-4" aria-hidden="true" />
              )}
              {isFundingWallet ? 'Funding…' : 'Get 25 USDC'}
            </button>

            <button
              type="button"
              onClick={() => void refreshBalances()}
              disabled={isLoadingBalances}
              aria-label="Refresh balances"
              className="nb-icon-btn bg-[var(--surface)] hover:bg-[var(--solar-soft)]"
            >
              <RefreshCw
                className={`h-4 w-4 ${isLoadingBalances ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
            </button>
          </div>

          <button
            type="button"
            onClick={() => {
              void disconnect();
              handleClose();
            }}
            className="nb-btn w-full bg-[var(--surface-muted)] text-sm hover:bg-[var(--doom-soft)]"
          >
            <LogOut className="h-4 w-4" aria-hidden="true" />
            Disconnect
          </button>
        </div>
      ) : (
        <div className="mt-4 space-y-3">
          {connectError && (
            <div
              role="alert"
              className="nb-card-sm bg-[var(--doom-soft)] px-3 py-2 text-xs font-bold text-[#7f1d1d]"
            >
              {connectError}
            </div>
          )}

          <ul className="space-y-2">
            {wallets.map((w) => {
              const isDemo = w.adapter.name === DEMO_WALLET_NAME;
              const detected =
                w.readyState === WalletReadyState.Installed ||
                w.readyState === WalletReadyState.Loadable;
              return (
                <li key={w.adapter.name}>
                  <button
                    type="button"
                    autoFocus={isDemo}
                    disabled={connecting}
                    onClick={() => void handleSelectWallet(w.adapter.name)}
                    className={`nb-card-sm flex w-full cursor-pointer items-center justify-between gap-3 px-4 py-3 text-left transition-colors disabled:opacity-60 ${
                      isDemo
                        ? 'bg-[var(--bloom-soft)] hover:bg-[var(--bloom)]'
                        : 'bg-[var(--surface)] hover:bg-[var(--solar-soft)]'
                    }`}
                  >
                    <span className="flex items-center gap-3">
                      {w.adapter.icon ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={w.adapter.icon}
                          alt=""
                          className="h-7 w-7 rounded-lg border border-[#141414]"
                        />
                      ) : (
                        <Wallet className="h-6 w-6" aria-hidden="true" />
                      )}
                      <span className="flex flex-col">
                        <span className="text-sm font-extrabold">
                          {isDemo ? 'Instant Demo Wallet' : w.adapter.name}
                        </span>
                        {isDemo && (
                          <span className="text-[11px] font-semibold text-[#14532d]">
                            No extension · auto-funded with 25 mUSDC + SOL
                          </span>
                        )}
                      </span>
                    </span>

                    <span
                      className={`inline-flex items-center gap-1 rounded-full border border-[#141414] px-2.5 py-0.5 text-[10px] font-extrabold uppercase ${
                        isDemo
                          ? 'bg-[var(--solar)]'
                          : detected
                            ? 'bg-[var(--bloom)]'
                            : 'bg-[var(--surface-muted)]'
                      }`}
                    >
                      {isDemo ? (
                        <>
                          <Sparkles className="h-3 w-3" aria-hidden="true" />
                          1-Click
                        </>
                      ) : detected ? (
                        'Detected'
                      ) : (
                        'Install'
                      )}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </dialog>
  );
}
