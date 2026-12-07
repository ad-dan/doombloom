'use client';

import type {
  PrepareTradeResponse,
  SolMarketRecord,
  ThesisLegBlueprint,
  ThesisRecord,
  TradeAction,
} from '@doomorbloom/shared';
import {
  ArrowUpRight,
  Flame,
  HeartHandshake,
  Loader2,
  MessageSquareText,
  Search,
  Sparkles,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import { useAppState } from '@/components/AppContext';
import { AgentAvatar, BloomMascot, DoomMascot } from '@/components/Mascots';
import type { PendingPreparedTrade } from '@/components/TradeConfirmDialog';
import {
  formatCents,
  formatMarketSourceLabel,
  formatResolverTrustBadge,
  formatTimeAgo,
  formatUsd,
  solanaExplorerTxUrl,
  truncateAddress,
} from '@/lib/format';
import { getThesisFallbackStakeUsd } from '@/lib/positions';

type FeedFilter = 'all' | 'trending' | 'doom' | 'bloom' | 'mine';

const FEED_STAKE_PILLS = [5, 10, 25, 50] as const;

interface SocialConvictionFeedProps {
  onPreparedTrade: (pending: PendingPreparedTrade) => void;
  entryModeFilter?: 'all' | 'tweet' | 'quick';
  badgeLabel?: string;
  heading?: string;
  subtitle?: string;
  emptyPrompt?: string;
}

function resolveLiveLegPrice(
  leg: ThesisLegBlueprint,
  marketsByKey: Map<string, SolMarketRecord>,
): { price: number; live: boolean; status?: string } {
  const m =
    (leg.marketPda ? marketsByKey.get(leg.marketPda) : undefined) ??
    (leg.marketIdHex ? marketsByKey.get(leg.marketIdHex) : undefined) ??
    (leg.conditionId ? marketsByKey.get(leg.conditionId) : undefined);

  if (!m) {
    return { price: leg.entryPrice, live: false };
  }
  const yes = Number(m.yes_price ?? 0.5);
  return {
    price: leg.side === 'YES' ? yes : 1 - yes,
    live: true,
    status: m.status,
  };
}

export function SocialConvictionFeed({
  onPreparedTrade,
  entryModeFilter = 'all',
  badgeLabel = 'Social Conviction Feed',
  heading = 'APE or FADE Live Theses',
  subtitle = 'Copy a basket with APE or flip every leg with FADE against live Devnet pm-AMM curves.',
  emptyPrompt = 'Post a free Tweet Thesis above or switch feed filters.',
}: SocialConvictionFeedProps) {
  const {
    walletAddress,
    setWalletDialogOpen,
    theses,
    positions,
    marketsByKey,
    resolversByAuthority,
    stanStatsByTopic,
    selectedThesisId,
    setSelectedThesisId,
    isLoadingSnapshot,
  } = useAppState();

  const [filter, setFilter] = useState<FeedFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [stakeByThesis, setStakeByThesis] = useState<Record<string, number>>({});
  const [loadingActionKey, setLoadingActionKey] = useState<string | null>(null);
  const [actionErrorByThesis, setActionErrorByThesis] = useState<Record<string, string>>({});

  // Aggregate APE vs FADE child trades per root thesis
  const socialStatsByParent = useMemo(() => {
    const map = new Map<
      string,
      { apeCount: number; apeUsd: number; fadeCount: number; fadeUsd: number }
    >();

    const ensure = (id: string) => {
      let entry = map.get(id);
      if (!entry) {
        entry = { apeCount: 0, apeUsd: 0, fadeCount: 0, fadeUsd: 0 };
        map.set(id, entry);
      }
      return entry;
    };

    for (const t of theses) {
      const stake = getThesisFallbackStakeUsd(t);
      if (t.parent_thesis_id) {
        const entry = ensure(t.parent_thesis_id);
        if (t.trade_action === 'FADE') {
          entry.fadeCount += 1;
          entry.fadeUsd += stake;
        } else {
          entry.apeCount += 1;
          entry.apeUsd += stake;
        }
      } else if (t.trade_tx_sig && stake > 0) {
        const entry = ensure(t.id);
        entry.apeCount += 1;
        entry.apeUsd += stake;
      }
    }

    return map;
  }, [theses]);

  const publicRoots = useMemo(() => {
    return theses.filter((t) => {
      if (t.parent_thesis_id || t.is_public === false) return false;
      if (entryModeFilter !== 'all' && (t.entry_mode ?? 'quick') !== entryModeFilter) {
        return false;
      }
      return Boolean(
        t.legs_blueprint?.length || positions.some((p) => p.thesis_id === t.id) || t.raw_text,
      );
    });
  }, [entryModeFilter, positions, theses]);

  const visibleFeed = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    let list = publicRoots.filter((t) => {
      if (filter === 'doom' && t.stance !== 'doom') return false;
      if (filter === 'bloom' && t.stance !== 'bloom') return false;
      if (filter === 'mine') {
        if (!walletAddress || t.user_address !== walletAddress) return false;
      }
      if (!q) return true;
      const haystack = `${t.topic} ${t.raw_text ?? ''} ${t.counter_take ?? ''} ${
        t.legs_blueprint?.map((l) => l.question).join(' ') ?? ''
      }`.toLowerCase();
      return haystack.includes(q);
    });

    if (filter === 'trending') {
      list = [...list].sort((a, b) => {
        const sa = socialStatsByParent.get(a.id);
        const sb = socialStatsByParent.get(b.id);
        const scoreA = (sa?.apeUsd ?? 0) + (sa?.fadeUsd ?? 0) + ((sa?.apeCount ?? 0) + (sa?.fadeCount ?? 0)) * 5;
        const scoreB = (sb?.apeUsd ?? 0) + (sb?.fadeUsd ?? 0) + ((sb?.apeCount ?? 0) + (sb?.fadeCount ?? 0)) * 5;
        if (scoreB !== scoreA) return scoreB - scoreA;
        return Date.parse(b.created_at) - Date.parse(a.created_at);
      });
    }
    return list;
  }, [filter, publicRoots, searchQuery, socialStatsByParent, walletAddress]);

  const handleApeOrFade = async (thesis: ThesisRecord, action: Extract<TradeAction, 'APE' | 'FADE'>) => {
    if (!walletAddress) {
      setWalletDialogOpen(true);
      return;
    }

    const amountUsd = stakeByThesis[thesis.id] ?? 10;
    const key = `${thesis.id}:${action}`;
    setLoadingActionKey(key);
    setActionErrorByThesis((prev) => {
      const next = { ...prev };
      delete next[thesis.id];
      return next;
    });

    try {
      const res = await fetch('/api/backend/api/trades/prepare', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          thesisId: thesis.id,
          action,
          userAddress: walletAddress,
          amountUsd,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as PrepareTradeResponse & {
        error?: string;
      };
      if (!res.ok) {
        throw new Error(json.error || `Failed to prepare ${action} (${res.status})`);
      }

      setSelectedThesisId(thesis.id);
      onPreparedTrade({
        prepared: json,
        amountUsd,
        entryMode: thesis.entry_mode ?? 'tweet',
        rawText: thesis.raw_text ?? null,
        isPublic: false,
      });
    } catch (err) {
      setActionErrorByThesis((prev) => ({
        ...prev,
        [thesis.id]: err instanceof Error ? err.message : `Failed to prepare ${action}.`,
      }));
    } finally {
      setLoadingActionKey(null);
    }
  };

  return (
    <section aria-labelledby="social-feed-heading" className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <span className="nb-badge bg-[var(--peach)] uppercase">{badgeLabel}</span>
          <h2 id="social-feed-heading" className="mt-1.5 text-2xl font-extrabold tracking-tight">
            {heading}
          </h2>
          <p className="text-xs font-medium text-[var(--ink-muted)] sm:text-sm">{subtitle}</p>
        </div>

        <search className="w-full sm:w-64">
          <label htmlFor="feed-search" className="visually-hidden">
            Search theses and markets
          </label>
          <div className="relative">
            <Search
              className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-[var(--ink-muted)]"
              aria-hidden="true"
            />
            <input
              id="feed-search"
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter by topic or market…"
              className="nb-input min-h-[42px] py-1.5 pl-9 text-sm"
            />
          </div>
        </search>
      </div>

      <div role="group" aria-label="Filter social feed" className="flex flex-wrap gap-2">
        {(
          [
            { id: 'all', label: `All (${publicRoots.length})` },
            { id: 'trending', label: 'Trending' },
            { id: 'doom', label: 'Doom' },
            { id: 'bloom', label: 'Bloom' },
            { id: 'mine', label: 'Mine' },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            aria-pressed={filter === tab.id}
            onClick={() => setFilter(tab.id)}
            className={`nb-pill-chip ${
              filter === tab.id
                ? 'bg-[var(--solar)]'
                : 'bg-[var(--surface)] hover:bg-[var(--peach-soft)]'
            }`}
          >
            {tab.id === 'trending' && <Flame className="h-3.5 w-3.5 text-[#c2410c]" aria-hidden="true" />}
            {tab.label}
          </button>
        ))}
      </div>

      {isLoadingSnapshot && visibleFeed.length === 0 ? (
        <div className="nb-card flex items-center justify-center gap-2 bg-[var(--surface)] p-8 text-sm font-bold">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          Loading Devnet conviction feed…
        </div>
      ) : visibleFeed.length === 0 ? (
        <div className="nb-card border-dashed bg-[var(--peach-soft)] p-7 text-center">
          <Sparkles className="mx-auto h-7 w-7" aria-hidden="true" />
          <h3 className="mt-2 text-lg font-extrabold">No matching theses yet</h3>
          <p className="mt-1 text-xs font-medium text-[var(--ink-muted)]">{emptyPrompt}</p>
        </div>
      ) : (
        <ul role="list" className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {visibleFeed.map((thesis) => {
            const isDoom = thesis.stance === 'doom';
            const isSelected = selectedThesisId === thesis.id;
            const stats = socialStatsByParent.get(thesis.id) ?? {
              apeCount: 0,
              apeUsd: 0,
              fadeCount: 0,
              fadeUsd: 0,
            };
            const totalSocialVol = stats.apeUsd + stats.fadeUsd;
            const apePct =
              totalSocialVol > 0 ? Math.round((stats.apeUsd / totalSocialVol) * 100) : 50;
            const fadePct = totalSocialVol > 0 ? 100 - apePct : 50;

            const thesisPositions = positions.filter((p) => p.thesis_id === thesis.id);
            const blueprintLegs: ThesisLegBlueprint[] =
              thesis.legs_blueprint && thesis.legs_blueprint.length > 0
                ? thesis.legs_blueprint
                : thesisPositions.map((p) => ({
                    conditionId: p.condition_id,
                    marketSlug: p.market_slug,
                    question: p.question,
                    side: p.side,
                    entryPrice: Number(p.current_price || p.entry_price || 0.5),
                    weightBps: Math.round(10_000 / Math.max(1, thesisPositions.length)),
                    rationale: p.rationale,
                    sourceType: p.source_type ?? 'MIRRORED',
                    marketIdHex: p.market_id_hex ?? undefined,
                    marketPda: p.market_pda ?? undefined,
                  }));

            const chosenStake = stakeByThesis[thesis.id] ?? 10;
            const apeLoading = loadingActionKey === `${thesis.id}:APE`;
            const fadeLoading = loadingActionKey === `${thesis.id}:FADE`;
            const cardError = actionErrorByThesis[thesis.id];
            const topicStan = stanStatsByTopic.get(thesis.topic.trim().toLowerCase());

            return (
              <li key={thesis.id}>
                <article
                  className={`nb-card flex h-full flex-col overflow-hidden transition-shadow ${
                    isSelected ? 'ring-2 ring-[#141414]' : ''
                  }`}
                >
                  {/* Card Top Bar */}
                  <div
                    className={`flex flex-wrap items-center justify-between gap-2 border-b-2 border-[#141414] px-4 py-2.5 ${
                      isDoom ? 'bg-[var(--doom-soft)]' : 'bg-[var(--bloom-soft)]'
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      {isDoom ? (
                        <DoomMascot variant="badge" className="h-7 w-7 shrink-0" />
                      ) : (
                        <BloomMascot variant="badge" className="h-7 w-7 shrink-0" />
                      )}
                      <span
                        className={`rounded-full border-[1.5px] border-[#141414] px-2 py-0.5 text-[10px] font-extrabold uppercase ${
                          isDoom ? 'bg-[var(--doom)]' : 'bg-[var(--bloom)]'
                        }`}
                      >
                        {thesis.stance}
                      </span>
                      <span className="font-mono text-[11px] font-bold text-[var(--ink-muted)]">
                        {truncateAddress(thesis.user_address, 4, 4)} · {formatTimeAgo(thesis.created_at)}
                      </span>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <span className="rounded-full border border-[#141414] bg-[var(--surface)] px-2 py-0.5 text-[10px] font-extrabold uppercase">
                        {thesis.entry_mode === 'tweet' ? 'Tweet' : 'Quick'}
                      </span>
                      <button
                        type="button"
                        onClick={() => setSelectedThesisId(thesis.id)}
                        className="cursor-pointer rounded-full border border-[#141414] bg-[var(--solar-soft)] px-2 py-0.5 text-[10px] font-extrabold hover:bg-[var(--solar)]"
                      >
                        {thesis.trade_tx_sig ? 'Live' : 'Free Post'}
                      </button>
                    </div>
                  </div>

                  {/* Thesis Text & Basket Legs */}
                  <div className="flex flex-1 flex-col gap-3 p-4">
                    <div>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[11px] font-extrabold uppercase tracking-wider text-[var(--ink-muted)]">
                          {thesis.topic}
                        </span>
                        <Link
                          href={`/stan?topic=${encodeURIComponent(thesis.topic)}`}
                          className={`inline-flex items-center gap-1 rounded-full border border-[#141414] px-2 py-0.5 text-[10px] font-extrabold transition-colors ${
                            topicStan && topicStan.stanCount > 0
                              ? 'bg-[var(--pink-soft)] hover:bg-[var(--pink)]'
                              : 'bg-[var(--surface-muted)] hover:bg-[var(--pink-soft)]'
                          }`}
                          title={`Stan ${thesis.topic} pm-AMM pools to earn 1% fees`}
                        >
                          <HeartHandshake className="h-3 w-3 shrink-0" aria-hidden="true" />
                          {topicStan && topicStan.stanCount > 0
                            ? `${topicStan.stanCount} Stan${topicStan.stanCount === 1 ? '' : 's'} · ${formatUsd(
                                topicStan.totalDepositedUsdc,
                              )} LP`
                            : 'Stan topic (earn 1%)'}
                        </Link>
                      </div>
                      {thesis.raw_text ? (
                        <p className="mt-1 flex items-start gap-1.5 text-sm font-bold leading-snug">
                          <MessageSquareText
                            className="mt-0.5 h-4 w-4 shrink-0 text-[var(--ink-muted)]"
                            aria-hidden="true"
                          />
                          <span>&ldquo;{thesis.raw_text}&rdquo;</span>
                        </p>
                      ) : (
                        <h3 className="mt-0.5 text-base font-extrabold leading-snug">
                          {thesis.topic} ({thesis.stance.toUpperCase()})
                        </h3>
                      )}
                    </div>

                    {blueprintLegs.length > 0 && (
                      <ul className="space-y-1.5">
                        {blueprintLegs.map((leg, idx) => {
                          const odds = resolveLiveLegPrice(leg, marketsByKey);
                          const marketRow =
                            (leg.marketPda ? marketsByKey.get(leg.marketPda) : undefined) ??
                            (leg.marketIdHex ? marketsByKey.get(leg.marketIdHex) : undefined) ??
                            (leg.conditionId ? marketsByKey.get(leg.conditionId) : undefined);
                          const authority =
                            leg.creatorAuthority ??
                            leg.resolverTrust?.authority ??
                            marketRow?.creator_authority ??
                            null;
                          const trustBadge =
                            leg.resolverTrust || authority
                              ? formatResolverTrustBadge({
                                  trust: leg.resolverTrust,
                                  reputation: authority
                                    ? resolversByAuthority.get(authority) ?? null
                                    : null,
                                  authority,
                                })
                              : null;
                          const weightPct = Math.round((leg.weightBps || 0) / 100);
                          return (
                            <li
                              key={`${leg.conditionId}-${idx}`}
                              className="flex items-center justify-between gap-2 rounded-xl border-[1.5px] border-[#141414] bg-[var(--surface-muted)]/60 px-2.5 py-2 text-xs"
                            >
                              <div className="min-w-0 flex-1">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span
                                    className={`shrink-0 rounded-full border border-[#141414] px-1.5 py-0.5 font-mono text-[9px] font-extrabold ${
                                      leg.side === 'YES'
                                        ? 'bg-[var(--bloom)]'
                                        : 'bg-[var(--doom)]'
                                    }`}
                                  >
                                    {leg.side}
                                  </span>
                                  <span className="shrink-0 rounded-full border border-[#141414]/40 bg-[var(--surface)] px-1.5 py-0.5 font-mono text-[9px] font-bold">
                                    {formatMarketSourceLabel(leg.sourceType, leg.conditionId)}
                                  </span>
                                  {trustBadge && (
                                    <span
                                      title={trustBadge.detail}
                                      className={`shrink-0 rounded-full border border-[#141414]/50 px-1.5 py-0.5 font-mono text-[9px] font-extrabold ${trustBadge.bgClass}`}
                                    >
                                      {trustBadge.label}
                                    </span>
                                  )}
                                  <span className="font-mono text-[10px] font-bold text-[var(--ink-muted)]">
                                    {weightPct}%
                                  </span>
                                </div>
                                <p className="mt-1 truncate font-bold text-[var(--ink)]">
                                  {leg.question}
                                </p>
                              </div>

                              <div className="shrink-0 text-right font-mono">
                                <div className="text-xs font-extrabold tabular-nums">
                                  {formatCents(odds.price)}
                                </div>
                                <div className="text-[9px] font-bold uppercase text-[var(--ink-muted)]">
                                  {odds.live ? 'Live Pool' : 'Ref'}
                                </div>
                              </div>
                            </li>
                          );
                        })}
                      </ul>
                    )}

                    {thesis.counter_take && (
                      <div className="flex items-start gap-2 rounded-xl border-[1.5px] border-[#141414] bg-[var(--solar-soft)] px-3 py-2 text-xs">
                        <AgentAvatar role="critic" className="mt-0.5 h-6 w-6 shrink-0" />
                        <div className="min-w-0">
                          <span className="font-extrabold uppercase">Doomer Counter-Take: </span>
                          <span className="font-semibold text-[var(--ink-muted)]">
                            {thesis.counter_take}
                          </span>
                        </div>
                      </div>
                    )}

                    {/* APE vs FADE Ratio Bar */}
                    <div className="mt-auto space-y-1.5 pt-1">
                      <div className="flex items-center justify-between text-[11px] font-extrabold tabular-nums">
                        <span className="text-[#14532d]">
                          APE {formatUsd(stats.apeUsd)} ({stats.apeCount})
                        </span>
                        <span className="text-[#991b1b]">
                          FADE {formatUsd(stats.fadeUsd)} ({stats.fadeCount})
                        </span>
                      </div>
                      <div
                        className="flex h-2.5 overflow-hidden rounded-full border-[1.5px] border-[#141414] bg-[var(--surface-muted)]"
                        aria-hidden="true"
                      >
                        <div className="bg-[var(--bloom)]" style={{ width: `${apePct}%` }} />
                        <div
                          className="border-s border-[#141414] bg-[var(--doom)]"
                          style={{ width: `${fadePct}%` }}
                        />
                      </div>
                    </div>

                    {cardError && (
                      <div
                        role="alert"
                        className="rounded-xl border border-[#141414] bg-[var(--doom-soft)] px-3 py-2 text-xs font-bold text-[#7f1d1d]"
                      >
                        {cardError}
                      </div>
                    )}

                    {/* Stake Pills + APE / FADE Action Buttons */}
                    <div className="flex flex-wrap items-center justify-between gap-2 border-t-2 border-[#141414]/15 pt-3">
                      <div className="flex items-center gap-1" role="group" aria-label="Select stake amount">
                        {FEED_STAKE_PILLS.map((amt) => (
                          <button
                            key={amt}
                            type="button"
                            aria-pressed={chosenStake === amt}
                            onClick={() =>
                              setStakeByThesis((prev) => ({ ...prev, [thesis.id]: amt }))
                            }
                            className={`nb-pill-chip min-h-[32px] px-2.5 font-mono text-[11px] ${
                              chosenStake === amt
                                ? 'bg-[var(--solar)]'
                                : 'bg-[var(--surface)] hover:bg-[var(--peach-soft)]'
                            }`}
                          >
                            ${amt}
                          </button>
                        ))}
                      </div>

                      <div className="flex items-center gap-2">
                        {thesis.trade_tx_sig && (
                          <a
                            href={solanaExplorerTxUrl(thesis.trade_tx_sig)}
                            target="_blank"
                            rel="noreferrer"
                            aria-label="View creator transaction on Solana Explorer"
                            className="nb-icon-btn min-h-[36px] min-w-[36px] bg-[var(--surface)] hover:bg-[var(--sky-soft)]"
                          >
                            <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                          </a>
                        )}

                        <button
                          type="button"
                          disabled={Boolean(loadingActionKey)}
                          onClick={() => void handleApeOrFade(thesis, 'APE')}
                          className="nb-pill-chip min-h-[36px] bg-[var(--bloom)] px-3.5 text-xs font-extrabold hover:bg-[var(--solar)] disabled:opacity-55"
                        >
                          {apeLoading ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                          ) : (
                            <TrendingUp className="h-3.5 w-3.5" aria-hidden="true" />
                          )}
                          APE
                        </button>

                        <button
                          type="button"
                          disabled={Boolean(loadingActionKey)}
                          onClick={() => void handleApeOrFade(thesis, 'FADE')}
                          className="nb-pill-chip min-h-[36px] bg-[var(--doom)] px-3.5 text-xs font-extrabold hover:bg-[var(--solar)] disabled:opacity-55"
                        >
                          {fadeLoading ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                          ) : (
                            <TrendingDown className="h-3.5 w-3.5" aria-hidden="true" />
                          )}
                          FADE
                        </button>
                      </div>
                    </div>
                  </div>
                </article>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
