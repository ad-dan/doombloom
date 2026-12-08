'use client';

import type { PrepareDepositResponse, SolWalletTransactionRecord } from '@doomorbloom/shared';
import { useConnection, useWallet } from '@solana/wallet-adapter-react';
import { WalletReadyState } from '@solana/wallet-adapter-base';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  Check,
  ChevronRight,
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
import {
  formatTimeAgo,
  formatUsd,
  solanaExplorerAddressUrl,
  solanaExplorerTxUrl,
  truncateAddress,
} from '@/lib/format';
import { executePreparedVersionedTxs, formatDevnetMismatchMessage } from '@/lib/solana';

type WalletActionPanel = 'none' | 'deposit' | 'withdraw';

function formatWalletTxLabel(tx: SolWalletTransactionRecord): string {
  const source = typeof tx.metadata?.source === 'string' ? tx.metadata.source : null;
  if (source === 'faucet') return 'Test USDC';
  if (source === 'onchain_deposit') return 'Deposit';
  if (source === 'trade_entry') return 'Trade';
  if (source === 'trade_sell') return 'Sold Position';
  if (source === 'market_settlement') return 'Winnings';
  if (source === 'stan_deposit') return 'Stan LP';
  if (source === 'stan_claim') return 'Stan Fees';
  if (source === 'stan_exit') return 'Stan Exit';
  if (source === 'trade_partial_refund' || source === 'trade_failed_refund' || source === 'stan_deposit_failed_refund') {
    return 'Refund';
  }
  switch (tx.type) {
    case 'deposit':
      return 'Deposit';
    case 'bet_debit':
      return 'Trade';
    case 'bet_refund':
      return 'Refund';
    case 'winnings_credit':
      return 'Payout';
    case 'withdrawal':
      return 'Withdraw';
  }
}

export function WalletModal() {
  const titleId = useId();
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const pressedOutsideRef = useRef(false);

  const { connection } = useConnection();
  const { wallets, select, connect, disconnect, connecting } = useWallet();
  const {
    walletAddress,
    isDemoWallet,
    walletDevnetStatus,
    sendDevnetTransaction,
    walletDialogOpen,
    setWalletDialogOpen,
    solBalance,
    onchainUsdcBalance,
    depositBalance,
    lockedBalance,
    walletTransactions,
    authorizedFetch,
    isLoadingBalances,
    refreshBalances,
    isFundingWallet,
    fundingNotice,
    requestTestFunds,
  } = useAppState();

  const [copied, setCopied] = useState(false);
  const [connectError, setConnectError] = useState<string | null>(null);
  const [panel, setPanel] = useState<WalletActionPanel>('none');
  const [amountInput, setAmountInput] = useState('10');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [panelStatus, setPanelStatus] = useState<string | null>(null);
  const [panelError, setPanelError] = useState<string | null>(null);
  const [panelTxSig, setPanelTxSig] = useState<string | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (walletDialogOpen && !dialog.open) {
      setConnectError(null);
      setPanelError(null);
      setPanelStatus(null);
      setPanelTxSig(null);
      dialog.showModal();
    } else if (!walletDialogOpen && dialog.open) {
      dialog.close();
    }
  }, [walletDialogOpen]);

  const handleClose = () => {
    if (!isSubmitting) {
      setWalletDialogOpen(false);
    }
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

  const togglePanel = (next: WalletActionPanel) => {
    setPanelError(null);
    setPanelStatus(null);
    setPanelTxSig(null);
    setPanel((curr) => {
      const target = curr === next ? 'none' : next;
      if (target === 'deposit') {
        const defaultAmt =
          onchainUsdcBalance !== null && onchainUsdcBalance > 0
            ? Math.min(25, Math.floor(onchainUsdcBalance * 100) / 100)
            : 10;
        setAmountInput(String(defaultAmt || 10));
      } else if (target === 'withdraw') {
        const defaultAmt =
          depositBalance !== null && depositBalance > 0
            ? Math.min(25, Math.floor(depositBalance * 100) / 100)
            : 5;
        setAmountInput(String(defaultAmt || 5));
      }
      return target;
    });
  };

  const handleDepositSubmit = async () => {
    if (!walletAddress) return;
    const amt = Number(amountInput);
    if (!Number.isFinite(amt) || amt < 1 || amt > 10_000) {
      setPanelError('Enter an amount between $1 and $10,000 USDC.');
      return;
    }

    setIsSubmitting(true);
    setPanelError(null);
    setPanelTxSig(null);
    setPanelStatus('Preparing deposit…');
    try {
      const prepRes = await fetch('/api/backend/api/wallet/deposit/prepare', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ userAddress: walletAddress, amountUsd: amt }),
      });
      const prepared = (await prepRes.json().catch(() => ({}))) as PrepareDepositResponse & {
        error?: string;
      };
      if (!prepRes.ok || !prepared.serializedTx) {
        throw new Error(prepared.error || `Deposit prepare failed (${prepRes.status})`);
      }

      setPanelStatus('Confirm transfer in wallet…');
      const { primarySignature } = await executePreparedVersionedTxs({
        connection,
        serializedTxs: [prepared.serializedTx],
        sendTransaction: (tx, conn) => sendDevnetTransaction(tx, conn),
        simulationOk: prepared.simulationOk,
        simulationWarning: prepared.simulationWarning,
      });

      setPanelStatus('Crediting Doblo balance…');
      const confRes = await fetch('/api/backend/api/wallet/deposit/confirm', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          userAddress: walletAddress,
          signature: primarySignature,
        }),
      });
      const confJson = (await confRes.json().catch(() => ({}))) as {
        error?: string;
        creditedUsdc?: number;
      };
      if (!confRes.ok) {
        throw new Error(confJson.error || `Deposit confirm failed (${confRes.status})`);
      }

      setPanelTxSig(primarySignature);
      setPanelStatus(
        `Deposited ${formatUsd(confJson.creditedUsdc ?? amt)} into your Doblo balance.`,
      );
      await refreshBalances();
    } catch (err) {
      setPanelError(err instanceof Error ? err.message : 'Deposit failed.');
      setPanelStatus(null);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleWithdrawSubmit = async () => {
    if (!walletAddress) return;
    const amt = Number(amountInput);
    if (!Number.isFinite(amt) || amt < 0.5 || amt > 10_000) {
      setPanelError('Enter an amount between $0.50 and $10,000 USDC.');
      return;
    }

    setIsSubmitting(true);
    setPanelError(null);
    setPanelTxSig(null);
    setPanelStatus('Signing & sending withdrawal…');
    try {
      const res = await authorizedFetch('/api/backend/api/wallet/withdraw', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ userAddress: walletAddress, amountUsd: amt }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        error?: string;
        signature?: string;
        withdrawnUsdc?: number;
      };
      if (!res.ok) {
        throw new Error(json.error || `Withdrawal failed (${res.status})`);
      }

      setPanelTxSig(json.signature ?? null);
      setPanelStatus(
        `Withdrew ${formatUsd(json.withdrawnUsdc ?? amt)} to your Solana wallet.`,
      );
      await refreshBalances();
    } catch (err) {
      setPanelError(err instanceof Error ? err.message : 'Withdrawal failed.');
      setPanelStatus(null);
    } finally {
      setIsSubmitting(false);
    }
  };

  const isOutsideDialog = (e: React.PointerEvent<HTMLDialogElement>, dialog: HTMLDialogElement) => {
    const r = dialog.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };

  const maxDepositVal =
    onchainUsdcBalance !== null && onchainUsdcBalance > 0
      ? Math.floor(onchainUsdcBalance * 100) / 100
      : 0;
  const maxWithdrawVal =
    depositBalance !== null && depositBalance > 0
      ? Math.floor(depositBalance * 100) / 100
      : 0;

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      onClose={handleClose}
      onPointerDown={(e) => {
        if (dialogRef.current && !isSubmitting) {
          pressedOutsideRef.current = isOutsideDialog(e, dialogRef.current);
        }
      }}
      onPointerUp={(e) => {
        if (
          dialogRef.current &&
          !isSubmitting &&
          pressedOutsideRef.current &&
          isOutsideDialog(e, dialogRef.current)
        ) {
          handleClose();
        }
        pressedOutsideRef.current = false;
      }}
      className="nb-card m-auto max-h-[88dvh] w-[min(92vw,450px)] overflow-y-auto bg-[var(--surface)] p-5 text-[var(--ink)] sm:p-6"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-2">
          <h1 id={titleId} className="text-xl font-extrabold tracking-tight">
            {walletAddress ? 'Doblo Account' : 'Connect Wallet'}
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
          disabled={isSubmitting}
          aria-label="Close wallet dialog"
          className="nb-icon-btn bg-[var(--surface-muted)] hover:bg-[var(--doom-soft)] disabled:opacity-50"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      {walletAddress ? (
        <div className="mt-4 space-y-3.5">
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

          {/* Primary Doblo Balance Card */}
          <div className="nb-card-inset space-y-3 p-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-mono text-xs font-bold">
                <Wallet className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{truncateAddress(walletAddress, 6, 6)}</span>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => void handleCopy()}
                  className="nb-pill-chip bg-[var(--surface)] px-2.5 text-[11px] hover:bg-[var(--solar-soft)]"
                >
                  {copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                  {copied ? 'Copied' : 'Copy'}
                </button>
                <a
                  href={solanaExplorerAddressUrl(walletAddress)}
                  target="_blank"
                  rel="noreferrer"
                  className="nb-pill-chip bg-[var(--surface)] px-2.5 text-[11px] no-underline hover:bg-[var(--sky-soft)]"
                >
                  Explorer
                  <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                </a>
              </div>
            </div>

            <div className="rounded-xl border-2 border-[#141414] bg-[var(--surface)] p-3.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] font-extrabold uppercase tracking-wider text-[var(--ink-muted)]">
                  Doblo Balance (Available)
                </span>
                {lockedBalance !== null && lockedBalance > 0 && (
                  <span className="rounded-full border border-[#141414] bg-[var(--solar-soft)] px-2 py-0.5 font-mono text-[10px] font-bold">
                    {formatUsd(lockedBalance)} locked
                  </span>
                )}
              </div>
              <div className="mt-1 font-mono text-2xl font-extrabold tabular-nums">
                {depositBalance !== null ? formatUsd(depositBalance) : '—'}
              </div>
            </div>

            {/* Compact On-Chain Wallet Balances */}
            <div className="flex items-center justify-between gap-2 rounded-xl border border-[#141414]/25 bg-[var(--surface)]/75 px-3 py-2 text-[11px] font-bold">
              <span className="text-[var(--ink-muted)]">
                Wallet:{' '}
                <strong className="font-mono text-[var(--ink)] tabular-nums">
                  {onchainUsdcBalance !== null ? formatUsd(onchainUsdcBalance) : '—'}
                </strong>{' '}
                ·{' '}
                <strong className="font-mono text-[var(--ink)] tabular-nums">
                  {solBalance !== null ? `${solBalance.toFixed(3)} SOL` : '—'}
                </strong>
              </span>
              <button
                type="button"
                onClick={() => void refreshBalances()}
                disabled={isLoadingBalances}
                aria-label="Refresh balances"
                className="rounded-lg p-1 hover:bg-[var(--solar-soft)]"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${isLoadingBalances ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
              </button>
            </div>
          </div>

          {/* Primary Actions */}
          <div className="grid grid-cols-3 gap-2">
            <button
              type="button"
              onClick={() => togglePanel('deposit')}
              disabled={isSubmitting}
              className={`nb-btn px-3 py-2.5 text-xs ${
                panel === 'deposit' ? 'bg-[var(--solar)]' : 'bg-[var(--surface)] hover:bg-[var(--solar-soft)]'
              }`}
            >
              <ArrowDownLeft className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              Deposit
            </button>

            <button
              type="button"
              onClick={() => togglePanel('withdraw')}
              disabled={isSubmitting || (depositBalance !== null && depositBalance < 0.5)}
              className={`nb-btn px-3 py-2.5 text-xs ${
                panel === 'withdraw' ? 'bg-[var(--sky)]' : 'bg-[var(--surface)] hover:bg-[var(--sky-soft)]'
              }`}
            >
              <ArrowUpRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              Withdraw
            </button>

            <button
              type="button"
              onClick={() => void requestTestFunds()}
              disabled={isFundingWallet || isSubmitting}
              className="nb-btn bg-[var(--bloom)] px-3 py-2.5 text-xs"
            >
              {isFundingWallet ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Coins className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              )}
              {isFundingWallet ? 'Adding…' : 'Get $25'}
            </button>
          </div>

          {/* Inline Deposit / Withdraw Panel */}
          {panel !== 'none' && (
            <div className="nb-card-sm space-y-2.5 bg-[var(--surface-muted)]/60 p-3.5">
              <div className="flex items-center justify-between text-xs font-extrabold">
                <span>
                  {panel === 'deposit'
                    ? 'Deposit mUSDC to Doblo Balance'
                    : 'Withdraw mUSDC to Wallet'}
                </span>
                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={() =>
                    setAmountInput(
                      String(panel === 'deposit' ? maxDepositVal || 10 : maxWithdrawVal || 5),
                    )
                  }
                  className="rounded-md border border-[#141414]/40 bg-[var(--surface)] px-2 py-0.5 font-mono text-[10px] hover:bg-[var(--solar)]"
                >
                  Max {formatUsd(panel === 'deposit' ? maxDepositVal : maxWithdrawVal)}
                </button>
              </div>

              <div className="flex items-center gap-2">
                <input
                  type="text"
                  inputMode="decimal"
                  value={amountInput}
                  disabled={isSubmitting}
                  onChange={(e) => {
                    setAmountInput(e.target.value);
                    setPanelError(null);
                  }}
                  placeholder="10"
                  className="nb-input flex-1 py-2 font-mono text-sm font-bold"
                />
                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={() =>
                    void (panel === 'deposit' ? handleDepositSubmit() : handleWithdrawSubmit())
                  }
                  className={`nb-btn px-4 py-2 text-xs ${
                    panel === 'deposit' ? 'bg-[var(--solar)]' : 'bg-[var(--sky)]'
                  }`}
                >
                  {isSubmitting ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  ) : panel === 'deposit' ? (
                    'Confirm'
                  ) : (
                    'Send'
                  )}
                </button>
              </div>

              {panel === 'deposit' && (onchainUsdcBalance ?? 0) <= 0 && (
                <p className="text-[11px] font-semibold text-[var(--ink-muted)]">
                  No on-chain Devnet mUSDC detected. Click <strong>Get $25</strong> above to credit your Doblo balance immediately.
                </p>
              )}

              {panelStatus && (
                <div className="flex items-center justify-between gap-2 rounded-xl border border-[#141414] bg-[var(--bloom-soft)] px-3 py-2 text-xs font-bold text-[#14532d]">
                  <span>{panelStatus}</span>
                  {panelTxSig && (
                    <a
                      href={solanaExplorerTxUrl(panelTxSig)}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-0.5 underline"
                    >
                      Tx
                      <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                    </a>
                  )}
                </div>
              )}

              {panelError && (
                <div className="rounded-xl border border-[#141414] bg-[var(--doom-soft)] px-3 py-2 text-xs font-bold text-[#7f1d1d]">
                  {panelError}
                </div>
              )}
            </div>
          )}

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

          {/* Recent Activity */}
          {walletTransactions.length > 0 && (
            <details className="nb-details rounded-xl border-2 border-[#141414]/25 bg-[var(--surface-muted)]/40 px-3 py-2 text-xs">
              <summary className="flex cursor-pointer items-center justify-between font-extrabold text-[var(--ink-muted)] hover:text-[var(--ink)]">
                <span className="inline-flex items-center gap-1.5">
                  <ChevronRight className="nb-details-chevron h-3.5 w-3.5" aria-hidden="true" />
                  Recent Activity
                </span>
                <span className="font-mono text-[10px]">{walletTransactions.length}</span>
              </summary>
              <ul className="mt-2 space-y-1.5">
                {walletTransactions.slice(0, 6).map((tx) => {
                  const isCredit =
                    tx.type === 'deposit' ||
                    tx.type === 'winnings_credit' ||
                    tx.type === 'bet_refund';
                  const explorerSig = tx.tx_hash || tx.credit_tx_hash;
                  return (
                    <li
                      key={tx.id}
                      className="flex items-center justify-between gap-2 rounded-lg border border-[#141414]/20 bg-[var(--surface)] px-2.5 py-1.5 text-[11px]"
                    >
                      <div className="min-w-0">
                        <span className="font-extrabold">{formatWalletTxLabel(tx)}</span>
                        <span className="ml-1.5 text-[10px] text-[var(--ink-muted)]">
                          {formatTimeAgo(tx.created_at)}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 font-mono font-bold tabular-nums">
                        <span className={isCredit ? 'text-[#14532d]' : 'text-[var(--ink)]'}>
                          {isCredit ? '+' : '-'}
                          {formatUsd(Number(tx.usd_amount || 0))}
                        </span>
                        {explorerSig && (
                          <a
                            href={solanaExplorerTxUrl(explorerSig)}
                            target="_blank"
                            rel="noreferrer"
                            aria-label="View transaction"
                            className="text-[var(--ink-muted)] hover:text-[var(--ink)]"
                          >
                            <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                          </a>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </details>
          )}

          <button
            type="button"
            disabled={isSubmitting}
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
                            No extension · auto-funded with $25 Doblo balance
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
