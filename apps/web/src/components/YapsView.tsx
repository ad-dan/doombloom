'use client';

import {
  YAP_MAX_TRADE_USD,
  YAP_MIN_TRADE_USD,
  quoteYapTrade,
  type YapOutcome,
  type YapTradeAction,
  type YapWithContext,
} from '@doomorbloom/shared';
import {
  Check,
  Clock,
  Copy,
  Gavel,
  Globe,
  Link2,
  Loader2,
  Lock,
  Megaphone,
  Plus,
  RefreshCw,
  UserPlus,
} from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useAppState } from '@/components/AppContext';
import { NewYapModal } from '@/components/NewYapModal';
import { formatUsd, truncateAddress } from '@/lib/format';

type YapsTab = 'explore' | 'in_play' | 'hosted';

const QUICK_BET_AMOUNTS = [1, 2, 5, 10];

function formatTimeRemaining(expiresAt: string): { label: string; expired: boolean } {
  const diffMs = new Date(expiresAt).getTime() - Date.now();
  if (diffMs <= 0) return { label: 'Expired', expired: true };
  const mins = Math.floor(diffMs / 60_000);
  const hours = Math.floor(mins / 60);
  const days = Math.floor(hours / 24);
  if (days >= 1) return { label: `${days}d ${hours % 24}h left`, expired: false };
  if (hours >= 1) return { label: `${hours}h ${mins % 60}m left`, expired: false };
  return { label: `${Math.max(1, mins)}m left`, expired: false };
}

function statusPill(yap: YapWithContext, expired: boolean): { text: string; className: string } {
  if (yap.status === 'RESOLVED_YES') {
    return { text: 'RESOLVED YES', className: 'bg-[var(--bloom)] text-[#141414]' };
  }
  if (yap.status === 'RESOLVED_NO') {
    return { text: 'RESOLVED NO', className: 'bg-[var(--doom)] text-[#141414]' };
  }
  if (yap.status === 'VOID') {
    return { text: 'VOID · REFUNDED', className: 'bg-[var(--surface-muted)] text-[#141414]' };
  }
  if (expired) {
    return { text: 'AWAITING RESOLVE', className: 'bg-[var(--solar)] text-[#141414]' };
  }
  return { text: 'LIVE', className: 'bg-[var(--bloom-soft)] text-[#141414]' };
}

interface YapCardProps {
  yap: YapWithContext;
  walletAddress: string | null;
  depositBalance: number | null;
  inviteParam: string | null;
  onTrade: (yap: YapWithContext, action: YapTradeAction, amount: number) => Promise<void>;
  onResolve: (yap: YapWithContext, outcome: YapOutcome) => Promise<void>;
  onJoin: (yap: YapWithContext, inviteCode: string) => Promise<void>;
  onAddWhitelist: (yap: YapWithContext, wallets: string[]) => Promise<void>;
}

function YapCard({
  yap,
  walletAddress,
  depositBalance,
  inviteParam,
  onTrade,
  onResolve,
  onJoin,
  onAddWhitelist,
}: YapCardProps) {
  const [selectedSide, setSelectedSide] = useState<'YES' | 'NO'>('YES');
  const [amountInput, setAmountInput] = useState('1');
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [resolveOpen, setResolveOpen] = useState(false);
  const [whitelistOpen, setWhitelistOpen] = useState(false);
  const [whitelistInput, setWhitelistInput] = useState('');
  const [copiedInvite, setCopiedInvite] = useState(false);

  const isCreator = Boolean(walletAddress && yap.creator_address === walletAddress);
  const { label: timeLabel, expired } = formatTimeRemaining(yap.expires_at);
  const pill = statusPill(yap, expired);
  const isOpenForTrading = yap.status === 'OPEN' && !expired;

  const yesPct = Math.round(yap.yes_price * 100);
  const noPct = 100 - yesPct;
  const parsedAmount = Number(amountInput) || 0;

  const buyAction: YapTradeAction = selectedSide === 'YES' ? 'BUY_YES' : 'BUY_NO';

  const buyQuote = useMemo(() => {
    if (!isOpenForTrading || parsedAmount < YAP_MIN_TRADE_USD) return null;
    try {
      return quoteYapTrade(
        {
          reserveYes: yap.reserve_yes,
          reserveNo: yap.reserve_no,
          lParam: yap.l_param,
          feeBps: yap.fee_bps,
        },
        buyAction,
        parsedAmount,
      );
    } catch {
      return null;
    }
  }, [buyAction, isOpenForTrading, parsedAmount, yap.fee_bps, yap.l_param, yap.reserve_no, yap.reserve_yes]);

  const pos = yap.user_position;
  const hasYes = (pos?.yes_shares ?? 0) > 0.0001;
  const hasNo = (pos?.no_shares ?? 0) > 0.0001;
  const hasPosition = hasYes || hasNo;

  const estPosValue = useMemo(() => {
    if (!pos) return 0;
    if (yap.status !== 'OPEN') return pos.payout_usdc;
    return pos.yes_shares * yap.yes_price + pos.no_shares * (1 - yap.yes_price);
  }, [pos, yap.status, yap.yes_price]);

  const canCopyInvite = isCreator && yap.access_mode === 'whitelisted' && Boolean(yap.invite_code);
  const needsJoin =
    yap.access_mode === 'whitelisted' &&
    !isCreator &&
    !yap.is_whitelisted &&
    Boolean(inviteParam && yap.invite_code === inviteParam);

  const handleCopyInvite = async () => {
    if (!yap.invite_code || typeof window === 'undefined') return;
    const url = `${window.location.origin}/yaps?invite=${encodeURIComponent(yap.invite_code)}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedInvite(true);
      setTimeout(() => setCopiedInvite(false), 2000);
    } catch {
      // ignore clipboard errors
    }
  };

  const runTrade = async (action: YapTradeAction, amount: number) => {
    setBusyAction(action);
    try {
      await onTrade(yap, action, amount);
    } finally {
      setBusyAction(null);
    }
  };

  const runResolve = async (outcome: YapOutcome) => {
    setBusyAction(`RESOLVE_${outcome}`);
    try {
      await onResolve(yap, outcome);
      setResolveOpen(false);
    } finally {
      setBusyAction(null);
    }
  };

  const runAddWhitelist = async () => {
    const wallets = whitelistInput
      .split(/[\s,]+/)
      .map((s) => s.trim())
      .filter((s) => s.length >= 32);
    if (wallets.length === 0) return;
    setBusyAction('WHITELIST');
    try {
      await onAddWhitelist(yap, wallets);
      setWhitelistInput('');
      setWhitelistOpen(false);
    } finally {
      setBusyAction(null);
    }
  };

  const insufficientBalance =
    walletAddress !== null &&
    depositBalance !== null &&
    parsedAmount > 0 &&
    parsedAmount > depositBalance + 1e-6;

  return (
    <article className="flex flex-col justify-between rounded-3xl border-2 border-[#141414] bg-[var(--surface)] p-4 shadow-[var(--shadow-md)]">
      <div className="space-y-3">
        {/* Top Meta Badges */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <span
              className={`inline-flex items-center rounded-full border-2 border-[#141414] px-2.5 py-0.5 text-[10px] font-black tracking-wide ${pill.className}`}
            >
              {pill.text}
            </span>
            <span
              className={`inline-flex items-center gap-1 rounded-full border-2 border-[#141414] px-2 py-0.5 text-[10px] font-extrabold ${
                yap.access_mode === 'whitelisted' ? 'bg-[var(--lilac-soft)]' : 'bg-[var(--sky-soft)]'
              }`}
            >
              {yap.access_mode === 'whitelisted' ? (
                <>
                  <Lock className="h-3 w-3" /> Private
                </>
              ) : (
                <>
                  <Globe className="h-3 w-3" /> Open
                </>
              )}
            </span>
            {isCreator && (
              <span className="inline-flex items-center rounded-full border-2 border-[#141414] bg-[var(--peach-soft)] px-2 py-0.5 text-[10px] font-black">
                Host
              </span>
            )}
          </div>

          <span className="inline-flex items-center gap-1 font-mono text-[11px] font-bold text-[var(--ink-muted)] tabular-nums">
            <Clock className="h-3.5 w-3.5" />
            {yap.status === 'OPEN' ? timeLabel : yap.duration_preset}
          </span>
        </div>

        {/* Question */}
        <h3 className="text-base font-black leading-snug tracking-tight">{yap.question}</h3>

        {/* Odds Bar */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between font-mono text-xs font-black tabular-nums">
            <span className="text-[#141414]">YES {yesPct}¢</span>
            <span className="text-[#141414]">NO {noPct}¢</span>
          </div>
          <div className="flex h-3.5 overflow-hidden rounded-full border-2 border-[#141414] bg-[var(--doom)]">
            <div
              className="h-full bg-[var(--bloom)] transition-all duration-300"
              style={{ width: `${Math.max(2, Math.min(98, yesPct))}%` }}
            />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-semibold text-[var(--ink-muted)]">
            <span className="font-mono tabular-nums">
              Seed {formatUsd(yap.seed_liquidity_usdc)} · Vol {formatUsd(yap.volume_usdc)} · {yap.trade_count}{' '}
              {yap.trade_count === 1 ? 'bet' : 'bets'}
            </span>
            <span>
              by {isCreator ? 'You' : truncateAddress(yap.creator_address)}
            </span>
          </div>
        </div>

        {/* User Position Strip */}
        {hasPosition && pos && (
          <div className="rounded-2xl border-2 border-[#141414] bg-[var(--bg-canvas)] p-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2 font-mono font-extrabold tabular-nums">
                <span className="text-[10px] uppercase tracking-wider text-[var(--ink-muted)]">Your position</span>
                {hasYes && (
                  <span className="rounded-lg border border-[#141414] bg-[var(--bloom)] px-2 py-0.5 text-[11px]">
                    {pos.yes_shares.toFixed(2)} YES
                  </span>
                )}
                {hasNo && (
                  <span className="rounded-lg border border-[#141414] bg-[var(--doom)] px-2 py-0.5 text-[11px]">
                    {pos.no_shares.toFixed(2)} NO
                  </span>
                )}
              </div>
              <span className="font-mono text-[11px] font-black tabular-nums">
                {yap.status === 'OPEN'
                  ? `Est. ${formatUsd(estPosValue)}`
                  : `Payout ${formatUsd(pos.payout_usdc)}`}
              </span>
            </div>

            {isOpenForTrading && (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {hasYes && (
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => void runTrade('SELL_YES', pos.yes_shares)}
                    className="rounded-lg border border-[#141414] bg-[var(--surface)] px-2.5 py-1 text-[11px] font-black hover:bg-[var(--solar)] disabled:opacity-50"
                  >
                    {busyAction === 'SELL_YES' ? 'Selling…' : 'Sell All YES'}
                  </button>
                )}
                {hasNo && (
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => void runTrade('SELL_NO', pos.no_shares)}
                    className="rounded-lg border border-[#141414] bg-[var(--surface)] px-2.5 py-1 text-[11px] font-black hover:bg-[var(--solar)] disabled:opacity-50"
                  >
                    {busyAction === 'SELL_NO' ? 'Selling…' : 'Sell All NO'}
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        {/* Resolved Creator Summary */}
        {yap.status !== 'OPEN' && isCreator && (
          <div className="flex items-center justify-between rounded-2xl border-2 border-[#141414] bg-[var(--peach-soft)] px-3 py-2 text-xs font-bold">
            <span>Host LP + Fees Returned</span>
            <span className="font-mono font-black tabular-nums">
              {formatUsd(yap.creator_payout_usdc)}
            </span>
          </div>
        )}
      </div>

      {/* Bottom Action Area */}
      <div className="mt-4 space-y-2.5 border-t-2 border-[#141414]/15 pt-3">
        {needsJoin && inviteParam ? (
          <button
            type="button"
            disabled={busyAction !== null}
            onClick={async () => {
              setBusyAction('JOIN');
              try {
                await onJoin(yap, inviteParam);
              } finally {
                setBusyAction(null);
              }
            }}
            className="flex w-full items-center justify-center gap-2 rounded-2xl border-2 border-[#141414] bg-[var(--lilac)] px-4 py-2.5 text-xs font-black shadow-[var(--shadow-sm)] hover:-translate-y-0.5 disabled:opacity-50"
          >
            {busyAction === 'JOIN' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Link2 className="h-4 w-4" />}
            Accept Invite &amp; Unlock Trading
          </button>
        ) : isOpenForTrading ? (
          <div className="space-y-2">
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => setSelectedSide('YES')}
                className={`rounded-xl border-2 border-[#141414] py-1.5 text-xs font-black transition ${
                  selectedSide === 'YES'
                    ? 'bg-[var(--bloom)] shadow-[var(--shadow-sm)]'
                    : 'bg-[var(--surface)] hover:bg-[var(--bloom-soft)]'
                }`}
              >
                YES · {yesPct}¢
              </button>
              <button
                type="button"
                onClick={() => setSelectedSide('NO')}
                className={`rounded-xl border-2 border-[#141414] py-1.5 text-xs font-black transition ${
                  selectedSide === 'NO'
                    ? 'bg-[var(--doom)] shadow-[var(--shadow-sm)]'
                    : 'bg-[var(--surface)] hover:bg-[var(--doom-soft)]'
                }`}
              >
                NO · {noPct}¢
              </button>
            </div>

            <div className="flex items-center gap-1.5">
              {QUICK_BET_AMOUNTS.map((amt) => (
                <button
                  key={amt}
                  type="button"
                  onClick={() => setAmountInput(String(amt))}
                  className={`rounded-lg border-2 border-[#141414] px-2.5 py-1 font-mono text-[11px] font-extrabold ${
                    parsedAmount === amt
                      ? 'bg-[var(--solar)]'
                      : 'bg-[var(--surface)] hover:bg-[var(--surface-muted)]'
                  }`}
                >
                  ${amt}
                </button>
              ))}
              <div className="relative flex-1">
                <span className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 font-mono text-[11px] font-black text-[var(--ink-muted)]">
                  $
                </span>
                <input
                  type="number"
                  min={YAP_MIN_TRADE_USD}
                  max={YAP_MAX_TRADE_USD}
                  step="0.5"
                  value={amountInput}
                  onChange={(e) => setAmountInput(e.target.value)}
                  aria-label="Bet amount in USDC"
                  className="w-full rounded-lg border-2 border-[#141414] bg-[var(--bg-canvas)] py-1 pl-5 pr-2 font-mono text-[11px] font-extrabold tabular-nums focus:bg-[var(--surface)]"
                />
              </div>
              <button
                type="button"
                disabled={busyAction !== null || parsedAmount < YAP_MIN_TRADE_USD || insufficientBalance}
                onClick={() => void runTrade(buyAction, parsedAmount)}
                className={`inline-flex shrink-0 items-center gap-1.5 rounded-xl border-2 border-[#141414] px-3.5 py-1.5 text-xs font-black shadow-[var(--shadow-sm)] transition hover:-translate-y-0.5 disabled:opacity-50 ${
                  selectedSide === 'YES' ? 'bg-[var(--bloom)]' : 'bg-[var(--doom)]'
                }`}
              >
                {busyAction === buyAction ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  `Buy ${selectedSide}`
                )}
              </button>
            </div>

            {buyQuote && (
              <div className="flex flex-wrap items-center justify-between gap-1 text-[11px] font-semibold text-[var(--ink-muted)] font-mono tabular-nums">
                <span>
                  ~{buyQuote.sharesAmount.toFixed(2)} shares ({(buyQuote.avgPrice * 100).toFixed(1)}¢ avg)
                </span>
                <span>
                  Odds → {Math.round(buyQuote.priceAfter * 100)}¢ YES
                </span>
              </div>
            )}
            {insufficientBalance && (
              <p className="text-[11px] font-bold text-[#991b1b]">
                Insufficient Doblo balance ({formatUsd(depositBalance ?? 0)} available).
              </p>
            )}
          </div>
        ) : null}

        {/* Host Controls (Resolve + Private Invite/Whitelist) */}
        {isCreator && yap.status === 'OPEN' && (
          <div className="space-y-2 pt-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setResolveOpen((v) => !v)}
                className="inline-flex items-center gap-1.5 rounded-xl border-2 border-[#141414] bg-[var(--solar)] px-3 py-1.5 text-[11px] font-black hover:bg-[var(--peach)]"
              >
                <Gavel className="h-3.5 w-3.5" />
                Resolve
              </button>

              {canCopyInvite && (
                <button
                  type="button"
                  onClick={() => void handleCopyInvite()}
                  className="inline-flex items-center gap-1.5 rounded-xl border-2 border-[#141414] bg-[var(--lilac-soft)] px-3 py-1.5 text-[11px] font-black hover:bg-[var(--lilac)]"
                >
                  {copiedInvite ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                  {copiedInvite ? 'Copied Link' : 'Invite Link'}
                </button>
              )}

              {yap.access_mode === 'whitelisted' && (
                <button
                  type="button"
                  onClick={() => setWhitelistOpen((v) => !v)}
                  className="inline-flex items-center gap-1.5 rounded-xl border-2 border-[#141414] bg-[var(--surface)] px-3 py-1.5 text-[11px] font-black hover:bg-[var(--surface-muted)]"
                >
                  <UserPlus className="h-3.5 w-3.5" />
                  Whitelist ({yap.whitelist_count})
                </button>
              )}
            </div>

            {resolveOpen && (
              <div className="rounded-2xl border-2 border-[#141414] bg-[var(--solar-soft)] p-2.5 space-y-2">
                <div className="text-[11px] font-black">
                  Settle this Yap? Winners &amp; your remaining pool auto-credit to Doblo Balances.
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => void runResolve('YES')}
                    className="rounded-xl border-2 border-[#141414] bg-[var(--bloom)] px-3 py-1 text-[11px] font-black hover:-translate-y-0.5 disabled:opacity-50"
                  >
                    {busyAction === 'RESOLVE_YES' ? 'Resolving…' : 'Resolve YES'}
                  </button>
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => void runResolve('NO')}
                    className="rounded-xl border-2 border-[#141414] bg-[var(--doom)] px-3 py-1 text-[11px] font-black hover:-translate-y-0.5 disabled:opacity-50"
                  >
                    {busyAction === 'RESOLVE_NO' ? 'Resolving…' : 'Resolve NO'}
                  </button>
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => void runResolve('VOID')}
                    className="rounded-xl border-2 border-[#141414] bg-[var(--surface)] px-3 py-1 text-[11px] font-black hover:bg-[var(--surface-muted)] disabled:opacity-50"
                  >
                    {busyAction === 'RESOLVE_VOID' ? 'Refunding…' : 'Void & Refund'}
                  </button>
                </div>
              </div>
            )}

            {whitelistOpen && (
              <div className="rounded-2xl border-2 border-[#141414] bg-[var(--lilac-soft)] p-2.5 space-y-2">
                <textarea
                  rows={2}
                  value={whitelistInput}
                  onChange={(e) => setWhitelistInput(e.target.value)}
                  placeholder="Paste Solana wallet addresses (comma or newline separated)"
                  className="w-full resize-none rounded-xl border-2 border-[#141414] bg-[var(--surface)] px-2.5 py-1.5 font-mono text-[11px] font-semibold"
                />
                <div className="flex justify-end gap-1.5">
                  <button
                    type="button"
                    onClick={() => setWhitelistOpen(false)}
                    className="rounded-lg border border-[#141414] bg-[var(--surface)] px-2.5 py-1 text-[11px] font-bold"
                  >
                    Close
                  </button>
                  <button
                    type="button"
                    disabled={busyAction !== null || whitelistInput.trim().length < 32}
                    onClick={() => void runAddWhitelist()}
                    className="rounded-lg border-2 border-[#141414] bg-[var(--lilac)] px-3 py-1 text-[11px] font-black disabled:opacity-50"
                  >
                    {busyAction === 'WHITELIST' ? 'Adding…' : 'Add Wallets'}
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </article>
  );
}

export function YapsView() {
  const searchParams = useSearchParams();
  const inviteParam = searchParams.get('invite')?.trim() || null;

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

  const [yaps, setYaps] = useState<YapWithContext[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<YapsTab>('explore');
  const [modalOpen, setModalOpen] = useState(false);

  const fetchYaps = useCallback(
    async (silent = false) => {
      if (silent) setRefreshing(true);
      else setLoading(true);
      setError(null);
      try {
        const params = new URLSearchParams();
        if (walletAddress) params.set('userAddress', walletAddress);
        if (inviteParam) params.set('invite', inviteParam);
        const query = params.toString() ? `?${params.toString()}` : '';
        const res = await fetch(`/api/backend/api/yaps${query}`, { cache: 'no-store' });
        const json = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          yaps?: YapWithContext[];
          error?: string;
        };
        if (!res.ok) {
          throw new Error(json.error || `Failed to load Yaps (${res.status})`);
        }
        setYaps(json.yaps ?? []);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Could not load Yaps.');
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [inviteParam, walletAddress],
  );

  useEffect(() => {
    void fetchYaps(false);
  }, [fetchYaps]);

  const hostedYaps = useMemo(
    () => (walletAddress ? yaps.filter((y) => y.creator_address === walletAddress) : []),
    [walletAddress, yaps],
  );

  const inPlayYaps = useMemo(
    () =>
      walletAddress
        ? yaps.filter(
            (y) =>
              y.user_position !== null &&
              (y.user_position.yes_shares > 0.0001 ||
                y.user_position.no_shares > 0.0001 ||
                y.user_position.settled),
          )
        : [],
    [walletAddress, yaps],
  );

  const exploreYaps = useMemo(
    () =>
      yaps.filter(
        (y) =>
          y.access_mode === 'open' ||
          Boolean(inviteParam && y.invite_code && y.invite_code === inviteParam),
      ),
    [inviteParam, yaps],
  );

  const displayedYaps =
    activeTab === 'hosted' ? hostedYaps : activeTab === 'in_play' ? inPlayYaps : exploreYaps;

  const handleTrade = useCallback(
    async (yap: YapWithContext, action: YapTradeAction, amount: number) => {
      if (!walletAddress) {
        setWalletDialogOpen(true);
        return;
      }
      const isBuy = action === 'BUY_YES' || action === 'BUY_NO';
      const release = isBuy ? reserveBalance(amount) : () => undefined;
      const toastId = pushToast({
        status: 'pending',
        badge: 'YAP',
        badgeTone: action.includes('YES') ? 'bloom' : 'doom',
        title: isBuy
          ? `Buying ${action === 'BUY_YES' ? 'YES' : 'NO'} (${formatUsd(amount)})…`
          : `Selling ${action === 'SELL_YES' ? 'YES' : 'NO'} shares…`,
        description: yap.question,
      });

      try {
        await ensureSession();
        const res = await authorizedFetch(`/api/backend/api/yaps/${yap.id}/trade`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            userAddress: walletAddress,
            action,
            amount,
            inviteCode: inviteParam ?? undefined,
          }),
        });
        const json = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          error?: string;
          quote?: { sharesAmount: number; usdcAmount: number };
        };
        if (!res.ok) {
          throw new Error(json.error || `Trade failed (${res.status})`);
        }

        updateToast(toastId, {
          status: 'success',
          badge: 'YAP',
          badgeTone: action.includes('YES') ? 'bloom' : 'doom',
          title: isBuy
            ? `Bought ${json.quote?.sharesAmount.toFixed(2) ?? ''} ${action === 'BUY_YES' ? 'YES' : 'NO'}`
            : `Sold for ${formatUsd(json.quote?.usdcAmount ?? 0)}`,
          description: yap.question,
        });

        await Promise.all([fetchYaps(true), refreshBalances()]);
      } catch (err) {
        updateToast(toastId, {
          status: 'error',
          badge: 'YAP',
          badgeTone: 'doom',
          title: 'Yap trade failed',
          description: err instanceof Error ? err.message : 'Trade failed.',
        });
      } finally {
        release();
      }
    },
    [
      authorizedFetch,
      ensureSession,
      fetchYaps,
      inviteParam,
      pushToast,
      refreshBalances,
      reserveBalance,
      setWalletDialogOpen,
      updateToast,
      walletAddress,
    ],
  );

  const handleResolve = useCallback(
    async (yap: YapWithContext, outcome: YapOutcome) => {
      if (!walletAddress) {
        setWalletDialogOpen(true);
        return;
      }
      const toastId = pushToast({
        status: 'pending',
        badge: 'YAP',
        badgeTone: 'solar',
        title: `Resolving Yap as ${outcome}…`,
        description: yap.question,
      });
      try {
        await ensureSession();
        const res = await authorizedFetch(`/api/backend/api/yaps/${yap.id}/resolve`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ userAddress: walletAddress, outcome }),
        });
        const json = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          creatorPayoutUsd?: number;
          error?: string;
        };
        if (!res.ok) {
          throw new Error(json.error || `Resolve failed (${res.status})`);
        }
        updateToast(toastId, {
          status: 'success',
          badge: 'YAP',
          badgeTone: 'bloom',
          title: `Resolved ${outcome}`,
          description: `Returned ${formatUsd(json.creatorPayoutUsd ?? 0)} to your Doblo balance.`,
        });
        await Promise.all([fetchYaps(true), refreshBalances()]);
      } catch (err) {
        updateToast(toastId, {
          status: 'error',
          badge: 'YAP',
          badgeTone: 'doom',
          title: 'Could not resolve Yap',
          description: err instanceof Error ? err.message : 'Resolve failed.',
        });
      }
    },
    [authorizedFetch, ensureSession, fetchYaps, pushToast, refreshBalances, setWalletDialogOpen, updateToast, walletAddress],
  );

  const handleJoin = useCallback(
    async (yap: YapWithContext, code: string) => {
      if (!walletAddress) {
        setWalletDialogOpen(true);
        return;
      }
      const toastId = pushToast({
        status: 'pending',
        badge: 'YAP',
        badgeTone: 'solar',
        title: 'Joining private Yap…',
      });
      try {
        await ensureSession();
        const res = await authorizedFetch(`/api/backend/api/yaps/${yap.id}/join`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ userAddress: walletAddress, inviteCode: code }),
        });
        const json = (await res.json().catch(() => ({}))) as { error?: string };
        if (!res.ok) throw new Error(json.error || 'Could not join Yap.');
        updateToast(toastId, {
          status: 'success',
          badge: 'YAP',
          badgeTone: 'bloom',
          title: 'Invite accepted',
          description: 'You can now trade this private Yap.',
        });
        await fetchYaps(true);
      } catch (err) {
        updateToast(toastId, {
          status: 'error',
          badge: 'YAP',
          badgeTone: 'doom',
          title: 'Invite failed',
          description: err instanceof Error ? err.message : 'Could not join Yap.',
        });
      }
    },
    [authorizedFetch, ensureSession, fetchYaps, pushToast, setWalletDialogOpen, updateToast, walletAddress],
  );

  const handleAddWhitelist = useCallback(
    async (yap: YapWithContext, wallets: string[]) => {
      if (!walletAddress) return;
      const toastId = pushToast({
        status: 'pending',
        badge: 'YAP',
        badgeTone: 'solar',
        title: 'Updating whitelist…',
      });
      try {
        await ensureSession();
        const res = await authorizedFetch(`/api/backend/api/yaps/${yap.id}/whitelist`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ userAddress: walletAddress, wallets }),
        });
        const json = (await res.json().catch(() => ({}))) as { added?: number; error?: string };
        if (!res.ok) throw new Error(json.error || 'Failed to add wallets.');
        updateToast(toastId, {
          status: 'success',
          badge: 'YAP',
          badgeTone: 'bloom',
          title: `Added ${json.added ?? wallets.length} wallet(s)`,
        });
        await fetchYaps(true);
      } catch (err) {
        updateToast(toastId, {
          status: 'error',
          badge: 'YAP',
          badgeTone: 'doom',
          title: 'Whitelist update failed',
          description: err instanceof Error ? err.message : 'Could not update whitelist.',
        });
      }
    },
    [authorizedFetch, ensureSession, fetchYaps, pushToast, updateToast, walletAddress],
  );

  return (
    <div className="mx-auto w-full max-w-6xl space-y-6 px-4 py-6 sm:px-6">
      {/* Header */}
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-1">
          <div className="inline-flex items-center gap-1.5 rounded-full border-2 border-[#141414] bg-[var(--peach)] px-3 py-0.5 text-[11px] font-black uppercase tracking-wider">
            <Megaphone className="h-3.5 w-3.5" />
            Custom pm-AMM · Self-Resolved
          </div>
          <h1 className="text-3xl font-black tracking-tight sm:text-4xl">Yaps</h1>
          <p className="max-w-xl text-sm font-medium text-[var(--ink-muted)]">
            Spin up a custom YES/NO market in seconds—open to everyone or invite-only for your group.
            Seed with your Doblo balance, resolve it yourself.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void fetchYaps(true)}
            disabled={refreshing}
            aria-label="Refresh Yaps"
            className="inline-flex h-11 w-11 items-center justify-center rounded-2xl border-2 border-[#141414] bg-[var(--surface)] shadow-[var(--shadow-sm)] hover:bg-[var(--surface-muted)] disabled:opacity-50"
          >
            <RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} />
          </button>
          <button
            type="button"
            onClick={() => setModalOpen(true)}
            className="inline-flex items-center gap-2 rounded-2xl border-2 border-[#141414] bg-[var(--solar)] px-5 py-2.5 text-sm font-black shadow-[var(--shadow-md)] transition hover:-translate-y-0.5 hover:bg-[var(--bloom)]"
          >
            <Plus className="h-4 w-4" />
            New Yap
          </button>
        </div>
      </header>

      {/* Segmented Section Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          role="tablist"
          aria-label="Yaps sections"
          className="inline-flex rounded-2xl border-2 border-[#141414] bg-[var(--surface)] p-1 shadow-[var(--shadow-sm)]"
        >
          {(
            [
              { id: 'explore', label: 'Explore', count: exploreYaps.length, bg: 'bg-[var(--sky)]' },
              { id: 'in_play', label: 'In Play', count: inPlayYaps.length, bg: 'bg-[var(--bloom)]' },
              { id: 'hosted', label: 'Hosted', count: hostedYaps.length, bg: 'bg-[var(--peach)]' },
            ] as const
          ).map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                role="tab"
                type="button"
                aria-selected={active}
                onClick={() => setActiveTab(tab.id)}
                className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-black transition ${
                  active
                    ? `border-2 border-[#141414] ${tab.bg} shadow-[var(--shadow-sm)]`
                    : 'border-2 border-transparent text-[var(--ink-muted)] hover:text-[var(--ink)]'
                }`}
              >
                <span>{tab.label}</span>
                <span className="rounded-full border border-[#141414]/40 bg-[var(--surface)] px-1.5 py-0.5 font-mono text-[10px] tabular-nums">
                  {tab.count}
                </span>
              </button>
            );
          })}
        </div>

        {inviteParam && (
          <div className="inline-flex items-center gap-1.5 rounded-full border-2 border-[#141414] bg-[var(--lilac-soft)] px-3 py-1 text-xs font-bold">
            <Lock className="h-3.5 w-3.5" />
            Invite link active
          </div>
        )}
      </div>

      {/* Error State */}
      {error && (
        <div className="rounded-2xl border-2 border-[#141414] bg-[var(--doom-soft)] p-4 text-sm font-bold text-[#7f1d1d]">
          {error}
        </div>
      )}

      {/* Content Grid */}
      {loading ? (
        <div className="grid gap-4 md:grid-cols-2">
          {[0, 1, 2, 3].map((idx) => (
            <div
              key={idx}
              className="h-56 animate-pulse rounded-3xl border-2 border-[#141414]/25 bg-[var(--surface)]"
            />
          ))}
        </div>
      ) : displayedYaps.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-3xl border-2 border-dashed border-[#141414]/40 bg-[var(--surface)]/70 px-6 py-14 text-center">
          <Megaphone className="mb-3 h-8 w-8 text-[var(--ink-muted)]" />
          <h2 className="text-lg font-black">
            {activeTab === 'hosted'
              ? 'You haven’t hosted a Yap yet'
              : activeTab === 'in_play'
                ? 'No Yaps in play yet'
                : 'No open Yaps yet'}
          </h2>
          <p className="mt-1 max-w-sm text-xs font-semibold text-[var(--ink-muted)]">
            {activeTab === 'hosted'
              ? 'Launch your first custom YES/NO market with as little as $5 from your Doblo balance.'
              : activeTab === 'in_play'
                ? 'Jump into an open Yap or accept a friend’s private invite link to see your positions here.'
                : 'Be the first to open a Yap and let people bet YES or NO on your take.'}
          </p>
          <button
            type="button"
            onClick={() => (activeTab === 'in_play' ? setActiveTab('explore') : setModalOpen(true))}
            className="mt-4 inline-flex items-center gap-2 rounded-2xl border-2 border-[#141414] bg-[var(--solar)] px-4 py-2 text-xs font-black shadow-[var(--shadow-sm)] hover:bg-[var(--bloom)]"
          >
            {activeTab === 'in_play' ? (
              'Browse Open Yaps'
            ) : (
              <>
                <Plus className="h-4 w-4" />
                New Yap
              </>
            )}
          </button>
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {displayedYaps.map((yap) => (
            <YapCard
              key={yap.id}
              yap={yap}
              walletAddress={walletAddress}
              depositBalance={depositBalance}
              inviteParam={inviteParam}
              onTrade={handleTrade}
              onResolve={handleResolve}
              onJoin={handleJoin}
              onAddWhitelist={handleAddWhitelist}
            />
          ))}
        </div>
      )}

      <NewYapModal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        onCreated={(created) => {
          setYaps((prev) => [created, ...prev.filter((y) => y.id !== created.id)]);
          setActiveTab('hosted');
        }}
      />
    </div>
  );
}
