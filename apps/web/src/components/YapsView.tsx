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
  Plus,
  RefreshCw,
  UserPlus,
} from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useAppState } from '@/components/AppContext';
import { DaisyDoodle } from '@/components/Mascots';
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

function getStatusBadge(yap: YapWithContext, expired: boolean): { text: string; bg: string } {
  if (yap.status === 'RESOLVED_YES') return { text: 'Resolved YES', bg: 'bg-[var(--bloom)]' };
  if (yap.status === 'RESOLVED_NO') return { text: 'Resolved NO', bg: 'bg-[var(--doom)]' };
  if (yap.status === 'VOID') return { text: 'Voided', bg: 'bg-[var(--surface-muted)]' };
  if (expired) return { text: 'Awaiting resolve', bg: 'bg-[var(--solar)]' };
  return { text: 'Live', bg: 'bg-[var(--bloom-soft)]' };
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
  const [hostDrawer, setHostDrawer] = useState<'none' | 'resolve' | 'whitelist'>('none');
  const [whitelistInput, setWhitelistInput] = useState('');
  const [copiedInvite, setCopiedInvite] = useState(false);

  const isCreator = Boolean(walletAddress && yap.creator_address === walletAddress);
  const { label: timeLabel, expired } = formatTimeRemaining(yap.expires_at);
  const badge = getStatusBadge(yap, expired);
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
  }, [
    buyAction,
    isOpenForTrading,
    parsedAmount,
    yap.fee_bps,
    yap.l_param,
    yap.reserve_no,
    yap.reserve_yes,
  ]);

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

  const insufficientBalance =
    walletAddress !== null &&
    depositBalance !== null &&
    parsedAmount > 0 &&
    parsedAmount > depositBalance + 1e-6;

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
      setHostDrawer('none');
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
      setHostDrawer('none');
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <article className="nb-card flex flex-col justify-between bg-[var(--surface)] p-5">
      <div className="space-y-4">
        {/* Top Row: Status + Access + Countdown */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className={`nb-badge ${badge.bg}`}>{badge.text}</span>
            <span
              className={`nb-badge ${
                yap.access_mode === 'whitelisted' ? 'bg-[var(--lilac-soft)]' : 'bg-[var(--sky-soft)]'
              }`}
            >
              {yap.access_mode === 'whitelisted' ? (
                <>
                  <Lock className="h-3 w-3" aria-hidden="true" /> Private
                </>
              ) : (
                <>
                  <Globe className="h-3 w-3" aria-hidden="true" /> Open
                </>
              )}
            </span>
            {isCreator && <span className="nb-badge bg-[var(--peach-soft)]">Host</span>}
          </div>

          <span className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--ink-muted)] tabular-nums">
            <Clock className="h-3.5 w-3.5" aria-hidden="true" />
            {yap.status === 'OPEN' ? timeLabel : yap.duration_preset}
          </span>
        </div>

        {/* Question */}
        <h3 className="text-lg font-extrabold leading-snug tracking-tight">{yap.question}</h3>

        {/* Odds Meter */}
        <div className="space-y-2">
          <div className="flex items-baseline justify-between text-sm font-extrabold tabular-nums">
            <span>YES {yesPct}¢</span>
            <span>NO {noPct}¢</span>
          </div>
          <div className="flex h-3 overflow-hidden rounded-full border-2 border-[var(--border)] bg-[var(--doom)]">
            <div
              className="h-full bg-[var(--bloom)] transition-all duration-300"
              style={{ width: `${Math.max(3, Math.min(97, yesPct))}%` }}
            />
          </div>
        </div>

        {/* Clean Metric Strip */}
        <div className="nb-metric-strip grid grid-cols-3 divide-x divide-[#141414]/12 px-2 py-2.5 text-center text-xs">
          <div className="px-2">
            <div className="text-[11px] font-medium text-[var(--ink-muted)]">Seed</div>
            <div className="mt-0.5 font-extrabold tabular-nums">
              {formatUsd(yap.seed_liquidity_usdc)}
            </div>
          </div>
          <div className="px-2">
            <div className="text-[11px] font-medium text-[var(--ink-muted)]">Volume</div>
            <div className="mt-0.5 font-extrabold tabular-nums">{formatUsd(yap.volume_usdc)}</div>
          </div>
          <div className="px-2">
            <div className="text-[11px] font-medium text-[var(--ink-muted)]">Host</div>
            <div className="mt-0.5 truncate font-bold">
              {isCreator ? 'You' : truncateAddress(yap.creator_address, 4, 4)}
            </div>
          </div>
        </div>

        {/* User Position Ledger */}
        {hasPosition && pos && (
          <div className="nb-ledger">
            <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-xs">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="font-semibold text-[var(--ink-muted)]">Your shares</span>
                {hasYes && (
                  <span className="rounded-full border border-[var(--border)] bg-[var(--bloom)] px-2 py-0.5 font-bold tabular-nums">
                    {pos.yes_shares.toFixed(2)} YES
                  </span>
                )}
                {hasNo && (
                  <span className="rounded-full border border-[var(--border)] bg-[var(--doom)] px-2 py-0.5 font-bold tabular-nums">
                    {pos.no_shares.toFixed(2)} NO
                  </span>
                )}
              </div>
              <span className="font-extrabold tabular-nums">
                {yap.status === 'OPEN'
                  ? `Est. ${formatUsd(estPosValue)}`
                  : `Payout ${formatUsd(pos.payout_usdc)}`}
              </span>
            </div>

            {isOpenForTrading && (
              <div className="nb-ledger-row flex flex-wrap items-center justify-end gap-2 px-3.5 py-2">
                {hasYes && (
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => void runTrade('SELL_YES', pos.yes_shares)}
                    className="nb-pill-chip min-h-8 bg-[var(--surface)] px-3 py-1 text-xs hover:bg-[var(--solar)] disabled:opacity-50"
                  >
                    {busyAction === 'SELL_YES' ? 'Selling…' : 'Sell YES'}
                  </button>
                )}
                {hasNo && (
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => void runTrade('SELL_NO', pos.no_shares)}
                    className="nb-pill-chip min-h-8 bg-[var(--surface)] px-3 py-1 text-xs hover:bg-[var(--solar)] disabled:opacity-50"
                  >
                    {busyAction === 'SELL_NO' ? 'Selling…' : 'Sell NO'}
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        {/* Resolved Host Return */}
        {yap.status !== 'OPEN' && isCreator && (
          <div className="nb-ledger flex items-center justify-between px-3.5 py-2.5 text-xs">
            <span className="font-semibold text-[var(--ink-muted)]">Host LP + fees returned</span>
            <span className="font-extrabold tabular-nums">
              {formatUsd(yap.creator_payout_usdc)}
            </span>
          </div>
        )}
      </div>

      {/* Bottom Interactive Area */}
      <div className="mt-5 space-y-3 border-t border-[var(--border)]/14 pt-4">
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
            className="nb-btn w-full bg-[var(--lilac)] text-sm"
          >
            {busyAction === 'JOIN' ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <Link2 className="h-4 w-4" aria-hidden="true" />
            )}
            Accept Invite &amp; Trade
          </button>
        ) : isOpenForTrading ? (
          <div className="space-y-3">
            {/* Side Picker */}
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                aria-pressed={selectedSide === 'YES'}
                onClick={() => setSelectedSide('YES')}
                className={`nb-pill-chip w-full ${
                  selectedSide === 'YES'
                    ? 'bg-[var(--bloom)]'
                    : 'bg-[var(--surface)] hover:bg-[var(--bloom-soft)]'
                }`}
              >
                YES · {yesPct}¢
              </button>
              <button
                type="button"
                aria-pressed={selectedSide === 'NO'}
                onClick={() => setSelectedSide('NO')}
                className={`nb-pill-chip w-full ${
                  selectedSide === 'NO'
                    ? 'bg-[var(--doom)]'
                    : 'bg-[var(--surface)] hover:bg-[var(--doom-soft)]'
                }`}
              >
                NO · {noPct}¢
              </button>
            </div>

            {/* Amount Presets + Input + Submit */}
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1.5">
                {QUICK_BET_AMOUNTS.map((amt) => (
                  <button
                    key={amt}
                    type="button"
                    aria-pressed={parsedAmount === amt}
                    onClick={() => setAmountInput(String(amt))}
                    className={`nb-pill-chip px-2.5 text-xs tabular-nums ${
                      parsedAmount === amt
                        ? 'bg-[var(--solar)]'
                        : 'bg-[var(--surface)] hover:bg-[var(--surface-muted)]'
                    }`}
                  >
                    ${amt}
                  </button>
                ))}
              </div>

              <div className="relative min-w-[74px] flex-1">
                <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-xs font-bold text-[var(--ink-muted)]">
                  $
                </span>
                <input
                  type="number"
                  min={YAP_MIN_TRADE_USD}
                  max={YAP_MAX_TRADE_USD}
                  step="0.5"
                  value={amountInput}
                  onChange={(e) => setAmountInput(e.target.value)}
                  aria-label="Trade amount in USDC"
                  className="h-9 w-full rounded-full border-2 border-[var(--border)] bg-[var(--surface)] pl-6 pr-3 text-xs font-bold tabular-nums focus:bg-[var(--surface)]"
                />
              </div>

              <button
                type="button"
                disabled={
                  busyAction !== null || parsedAmount < YAP_MIN_TRADE_USD || insufficientBalance
                }
                onClick={() => void runTrade(buyAction, parsedAmount)}
                className={`nb-btn min-h-[40px] px-4 py-1.5 text-xs ${
                  selectedSide === 'YES' ? 'bg-[var(--bloom)]' : 'bg-[var(--doom)]'
                }`}
              >
                {busyAction === buyAction ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  `Buy ${selectedSide}`
                )}
              </button>
            </div>

            {/* Quote Preview */}
            {buyQuote && (
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-semibold text-[var(--ink-muted)] tabular-nums">
                <span>
                  Est. {buyQuote.sharesAmount.toFixed(2)} shares ({(buyQuote.avgPrice * 100).toFixed(1)}¢ avg)
                </span>
                <span>Odds → {Math.round(buyQuote.priceAfter * 100)}¢ YES</span>
              </div>
            )}
            {insufficientBalance && (
              <p className="text-xs font-bold text-[var(--tone-danger)]">
                Insufficient Doblo balance ({formatUsd(depositBalance ?? 0)} avail).
              </p>
            )}
          </div>
        ) : null}

        {/* Host Action Strip */}
        {isCreator && yap.status === 'OPEN' && (
          <div className="space-y-2.5 pt-1">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                aria-pressed={hostDrawer === 'resolve'}
                onClick={() => setHostDrawer((d) => (d === 'resolve' ? 'none' : 'resolve'))}
                className={`nb-pill-chip text-xs ${
                  hostDrawer === 'resolve'
                    ? 'bg-[var(--solar)]'
                    : 'bg-[var(--surface)] hover:bg-[var(--solar-soft)]'
                }`}
              >
                <Gavel className="h-3.5 w-3.5" aria-hidden="true" />
                Resolve
              </button>

              {canCopyInvite && (
                <button
                  type="button"
                  onClick={() => void handleCopyInvite()}
                  className="nb-pill-chip bg-[var(--lilac-soft)] text-xs hover:bg-[var(--lilac)]"
                >
                  {copiedInvite ? (
                    <Check className="h-3.5 w-3.5" aria-hidden="true" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  {copiedInvite ? 'Copied link' : 'Copy invite'}
                </button>
              )}

              {yap.access_mode === 'whitelisted' && (
                <button
                  type="button"
                  aria-pressed={hostDrawer === 'whitelist'}
                  onClick={() => setHostDrawer((d) => (d === 'whitelist' ? 'none' : 'whitelist'))}
                  className={`nb-pill-chip text-xs ${
                    hostDrawer === 'whitelist'
                      ? 'bg-[var(--lilac)]'
                      : 'bg-[var(--surface)] hover:bg-[var(--surface-muted)]'
                  }`}
                >
                  <UserPlus className="h-3.5 w-3.5" aria-hidden="true" />
                  Whitelist ({yap.whitelist_count})
                </button>
              )}
            </div>

            {hostDrawer === 'resolve' && (
              <div className="nb-card-inset space-y-2.5 p-3.5">
                <p className="text-xs font-semibold text-[var(--ink-muted)]">
                  Settle this Yap? Winners and your remaining pool credit straight to Doblo balances.
                </p>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => void runResolve('YES')}
                    className="nb-pill-chip bg-[var(--bloom)] text-xs"
                  >
                    {busyAction === 'RESOLVE_YES' ? 'Resolving…' : 'Resolve YES'}
                  </button>
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => void runResolve('NO')}
                    className="nb-pill-chip bg-[var(--doom)] text-xs"
                  >
                    {busyAction === 'RESOLVE_NO' ? 'Resolving…' : 'Resolve NO'}
                  </button>
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => void runResolve('VOID')}
                    className="nb-pill-chip bg-[var(--surface)] text-xs hover:bg-[var(--surface-muted)]"
                  >
                    {busyAction === 'RESOLVE_VOID' ? 'Refunding…' : 'Void & refund'}
                  </button>
                </div>
              </div>
            )}

            {hostDrawer === 'whitelist' && (
              <div className="nb-card-inset space-y-2.5 p-3.5">
                <textarea
                  rows={2}
                  value={whitelistInput}
                  onChange={(e) => setWhitelistInput(e.target.value)}
                  placeholder="Paste Solana addresses (comma or newline separated)"
                  className="nb-input resize-none py-2 font-mono text-xs"
                />
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setHostDrawer('none')}
                    className="nb-pill-chip bg-[var(--surface)] text-xs"
                  >
                    Close
                  </button>
                  <button
                    type="button"
                    disabled={busyAction !== null || whitelistInput.trim().length < 32}
                    onClick={() => void runAddWhitelist()}
                    className="nb-pill-chip bg-[var(--lilac)] text-xs disabled:opacity-50"
                  >
                    {busyAction === 'WHITELIST' ? 'Adding…' : 'Add wallets'}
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
    [
      authorizedFetch,
      ensureSession,
      fetchYaps,
      pushToast,
      refreshBalances,
      setWalletDialogOpen,
      updateToast,
      walletAddress,
    ],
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
    <div className="nb-enter space-y-6">
      {/* Page Header — matches Doblo & Stan pages */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight sm:text-3xl">
            <span>Start a </span>
            <span className="nb-sticker-word mx-0.5 -rotate-1 bg-[var(--peach)] text-[var(--ink)]">
              Yap
            </span>
            <DaisyDoodle className="ms-1.5 inline-block h-6 w-6 align-text-bottom" />
          </h1>
          <p className="mt-1.5 text-sm font-medium text-[var(--ink-muted)]">
            Custom YES/NO pm-AMM markets—open or invite-only, seeded and resolved by you.
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => void fetchYaps(true)}
            disabled={refreshing}
            aria-label="Refresh Yaps"
            className="nb-icon-btn bg-[var(--surface)] hover:bg-[var(--surface-muted)] disabled:opacity-50"
          >
            <RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => setModalOpen(true)}
            className="nb-btn bg-[var(--peach)] text-sm hover:bg-[var(--bloom)]"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            New Yap
          </button>
        </div>
      </div>

      {/* Tab Rail — uses Doblo's nb-tab-rail & nb-tab */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div role="tablist" aria-label="Yaps sections" className="nb-tab-rail">
          {(
            [
              { id: 'explore', label: 'Explore', count: exploreYaps.length },
              { id: 'in_play', label: 'In Play', count: inPlayYaps.length },
              { id: 'hosted', label: 'Hosted', count: hostedYaps.length },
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
                className="nb-tab inline-flex items-center gap-2"
              >
                <span>{tab.label}</span>
                <span className="rounded-full bg-[var(--surface)]/80 px-1.5 py-0.5 text-[11px] font-extrabold tabular-nums">
                  {tab.count}
                </span>
              </button>
            );
          })}
        </div>

        {inviteParam && (
          <span className="nb-badge bg-[var(--lilac-soft)]">
            <Lock className="h-3 w-3" aria-hidden="true" />
            Invite link active
          </span>
        )}
      </div>

      {/* Error */}
      {error && (
        <div className="nb-card-sm bg-[var(--doom-soft)] px-4 py-3 text-sm font-bold text-[var(--tone-negative)]">
          {error}
        </div>
      )}

      {/* Grid */}
      {loading ? (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          {[0, 1].map((idx) => (
            <div
              key={idx}
              className="nb-card-inset h-64 animate-pulse"
            />
          ))}
        </div>
      ) : displayedYaps.length === 0 ? (
        <div className="nb-card flex flex-col items-center justify-center bg-[var(--surface)] px-6 py-12 text-center">
          <h2 className="text-lg font-extrabold tracking-tight">
            {activeTab === 'hosted'
              ? 'No hosted Yaps yet'
              : activeTab === 'in_play'
                ? 'No Yaps in play yet'
                : 'No open Yaps yet'}
          </h2>
          <p className="mt-1.5 max-w-sm text-sm font-medium text-[var(--ink-muted)]">
            {activeTab === 'hosted'
              ? 'Launch a custom YES/NO market with as little as $5 from your Doblo balance.'
              : activeTab === 'in_play'
                ? 'Pick a side on an open Yap or open a friend’s invite link to see positions here.'
                : 'Be the first to open a Yap and let people trade YES or NO on your take.'}
          </p>
          <button
            type="button"
            onClick={() => (activeTab === 'in_play' ? setActiveTab('explore') : setModalOpen(true))}
            className="nb-btn mt-5 bg-[var(--solar)] text-sm hover:bg-[var(--bloom)]"
          >
            {activeTab === 'in_play' ? (
              'Explore open Yaps'
            ) : (
              <>
                <Plus className="h-4 w-4" aria-hidden="true" />
                New Yap
              </>
            )}
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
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
