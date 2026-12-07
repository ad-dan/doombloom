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
  ChevronRight,
  Flame,
  HeartHandshake,
  Loader2,
  Search,
  Sparkles,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import { useAppState } from '@/components/AppContext';
import { BloomMascot, DoomMascot } from '@/components/Mascots';
import type { PendingPreparedTrade } from '@/components/TradeConfirmDialog';
import {
  formatCents,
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
  heading?: string;
  subtitle?: string;
  emptyPrompt?: string;
}

function resolveLiveLegPrice(
  leg: ThesisLegBlueprint,
  marketsByKey: Map<string, SolMarketRecord>,
): number {
  const m =
    (leg.marketPda ? marketsByKey.get(leg.marketPda) : undefined) ??
    (leg.marketIdHex ? marketsByKey.get(leg.marketIdHex) : undefined) ??
    (leg.conditionId ? marketsByKey.get(leg.conditionId) : undefined);

  if (!m) {
    return leg.entryPrice;
  }
  const yes = Number(m.yes_price ?? 0.5);
  return leg.side === 'YES' ? yes : 1 - yes;
}

export function SocialConvictionFeed({
  onPreparedTrade,
  entryModeFilter = 'all',
  heading = 'Live Theses',
  subtitle = 'APE backs a thesis; FADE bets against it.',
  emptyPrompt = 'No theses match this filter.',
}: SocialConvictionFeedProps) {
  const {
    adminMode,
    walletAddress,
    setWalletDialogOpen,
    theses,
    positions,
    marketsByKey,
    stanStatsByTopic,
    selectedThesisId,
    setSelectedThesisId,
    isLoadingSnapshot,
    refreshSnapshot,
  } = useAppState();

  const [filter, setFilter] = useState<FeedFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [stakeByThesis, setStakeByThesis] = useState<Record<string, number>>({});
  const [loadingActionKey, setLoadingActionKey] = useState<string | null>(null);
  const [actionErrorByThesis, setActionErrorByThesis] = useState<Record<string, string>>({});
  const [isSeedingDaily, setIsSeedingDaily] = useState(false);
  const [seedNotice, setSeedNotice] = useState<string | null>(null);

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
        throw new Error(json.error || `Request failed (${res.status})`);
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
        [thesis.id]: err instanceof Error ? err.message : `Could not prepare ${action}.`,
      }));
    } finally {
      setLoadingActionKey(null);
    }
  };

  const handleSeedDailyTheses = async () => {
    setIsSeedingDaily(true);
    setSeedNotice(null);
    try {
      const res = await fetch('/api/backend/api/theses/seed', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ force: true }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        error?: string;
        createdCount?: number;
        retiredCount?: number;
        skipped?: boolean;
        reason?: string;
      };
      if (!res.ok) {
        throw new Error(json.error || `Seed failed (${res.status})`);
      }
      if (json.skipped) {
        setSeedNotice(`Skipped (${json.reason ?? 'already up to date'}).`);
      } else {
        setSeedNotice(
          `Seeded ${json.createdCount ?? 0} daily theses${
            (json.retiredCount ?? 0) > 0 ? `, retired ${json.retiredCount}` : ''
          }.`,
        );
      }
      await refreshSnapshot();
    } catch (err) {
      setSeedNotice(err instanceof Error ? err.message : 'Could not seed daily theses.');
    } finally {
      setIsSeedingDaily(false);
    }
  };

  return (
    <section aria-labelledby="social-feed-heading" className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 id="social-feed-heading" className="text-xl font-extrabold tracking-tight sm:text-2xl">
            {heading}
          </h2>
          {subtitle && (
            <p className="text-xs font-medium text-[var(--ink-muted)] sm:text-sm">{subtitle}</p>
          )}
        </div>

        <search className="w-full sm:w-60">
          <label htmlFor="feed-search" className="visually-hidden">
            Search feed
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
              placeholder="Search feed…"
              className="nb-input min-h-[40px] py-1.5 pl-9 text-sm"
            />
          </div>
        </search>
      </div>

      <div role="group" aria-label="Filter feed" className="flex flex-wrap items-center gap-2">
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

        {adminMode && entryModeFilter === 'all' && (
          <button
            type="button"
            disabled={isSeedingDaily}
            onClick={() => void handleSeedDailyTheses()}
            className="nb-pill-chip ml-auto bg-[var(--solar-soft)] hover:bg-[var(--solar)] disabled:opacity-60"
          >
            {isSeedingDaily ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            Seed Daily
          </button>
        )}
      </div>

      {seedNotice && (
        <div
          role="status"
          className="nb-card-sm bg-[var(--solar-soft)] px-3.5 py-2 text-xs font-bold"
        >
          {seedNotice}
        </div>
      )}

      {isLoadingSnapshot && visibleFeed.length === 0 ? (
        <div className="nb-card flex items-center justify-center gap-2 bg-[var(--surface)] p-8 text-sm font-bold">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          Loading feed…
        </div>
      ) : visibleFeed.length === 0 ? (
        <div className="nb-card border-dashed bg-[var(--peach-soft)] p-6 text-center">
          <p className="text-sm font-extrabold">{emptyPrompt}</p>
        </div>
      ) : (
        <ul role="list" className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {visibleFeed.map((thesis) => {
            const isDoom = thesis.stance === 'doom';
            const isSelected = adminMode && selectedThesisId === thesis.id;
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
            const isDailySeed = thesis.onchain_thesis_id.startsWith('seed:');

            return (
              <li key={thesis.id}>
                <article
                  className={`nb-card flex h-full flex-col overflow-hidden transition-shadow ${
                    isSelected ? 'ring-2 ring-[#141414]' : ''
                  }`}
                >
                  {/* Card Top Bar */}
                  <div
                    className={`flex flex-wrap items-center justify-between gap-2 border-b-2 border-[#141414] px-4 py-2 ${
                      isDoom ? 'bg-[var(--doom-soft)]' : 'bg-[var(--bloom-soft)]'
                    }`}
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      {isDoom ? (
                        <DoomMascot variant="badge" className="h-6 w-6 shrink-0" />
                      ) : (
                        <BloomMascot variant="badge" className="h-6 w-6 shrink-0" />
                      )}
                      <span
                        className={`rounded-full border-[1.5px] border-[#141414] px-2 py-0.5 text-[10px] font-extrabold uppercase ${
                          isDoom ? 'bg-[var(--doom)]' : 'bg-[var(--bloom)]'
                        }`}
                      >
                        {thesis.stance}
                      </span>
                      <span className="truncate text-xs font-extrabold">{thesis.topic}</span>
                      {isDailySeed && (
                        <span className="inline-flex shrink-0 items-center gap-0.5 rounded-full border border-[#141414] bg-[var(--solar-soft)] px-1.5 py-0.5 text-[9px] font-extrabold uppercase">
                          <Sparkles className="h-2.5 w-2.5" aria-hidden="true" />
                          Daily
                        </span>
                      )}
                      <span className="shrink-0 font-mono text-[11px] font-semibold text-[var(--ink-muted)]">
                        {isDailySeed ? 'Bloomer' : truncateAddress(thesis.user_address, 4, 4)} ·{' '}
                        {formatTimeAgo(thesis.created_at)}
                      </span>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <Link
                        href={`/stan?topic=${encodeURIComponent(thesis.topic)}`}
                        className={`inline-flex items-center gap-1 rounded-full border border-[#141414] px-2 py-0.5 text-[10px] font-extrabold transition-colors ${
                          topicStan && topicStan.stanCount > 0
                            ? 'bg-[var(--pink-soft)] hover:bg-[var(--pink)]'
                            : 'bg-[var(--surface)] hover:bg-[var(--pink-soft)]'
                        }`}
                        title={`Provide liquidity for ${thesis.topic} and earn 1% fees`}
                      >
                        <HeartHandshake className="h-3 w-3 shrink-0" aria-hidden="true" />
                        {topicStan && topicStan.stanCount > 0
                          ? `${topicStan.stanCount} Stan${topicStan.stanCount === 1 ? '' : 's'}`
                          : 'Stan'}
                      </Link>
                      {adminMode && (
                        <button
                          type="button"
                          onClick={() => setSelectedThesisId(thesis.id)}
                          className="cursor-pointer rounded-full border border-[#141414] bg-[var(--solar-soft)] px-2 py-0.5 text-[10px] font-extrabold hover:bg-[var(--solar)]"
                        >
                          Inspect
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Body */}
                  <div className="flex flex-1 flex-col gap-3 p-4">
                    {thesis.raw_text && (
                      <p className="text-sm font-bold leading-snug">
                        &ldquo;{thesis.raw_text}&rdquo;
                      </p>
                    )}

                    {blueprintLegs.length > 0 && (
                      <ul className="space-y-1.5">
                        {blueprintLegs.map((leg, idx) => {
                          const oddsPrice = resolveLiveLegPrice(leg, marketsByKey);
                          return (
                            <li
                              key={`${leg.conditionId}-${idx}`}
                              className="flex items-center justify-between gap-2.5 rounded-xl border-[1.5px] border-[#141414]/70 bg-[var(--surface-muted)]/55 px-2.5 py-2 text-xs"
                            >
                              <span
                                className={`shrink-0 rounded-full border border-[#141414] px-1.5 py-0.5 font-mono text-[9px] font-extrabold ${
                                  leg.side === 'YES'
                                    ? 'bg-[var(--bloom)]'
                                    : 'bg-[var(--doom)]'
                                }`}
                              >
                                {leg.side}
                              </span>
                              <span className="min-w-0 flex-1 truncate font-bold text-[var(--ink)]">
                                {leg.question}
                              </span>
                              <span className="shrink-0 font-mono text-xs font-extrabold tabular-nums">
                                {formatCents(oddsPrice)}
                              </span>
                            </li>
                          );
                        })}
                      </ul>
                    )}

                    {thesis.counter_take && (
                      <details className="nb-details rounded-xl border border-[#141414]/30 bg-[var(--solar-soft)]/70 px-3 py-1.5 text-xs">
                        <summary className="flex cursor-pointer items-center gap-1.5 font-bold text-[var(--ink-muted)] hover:text-[var(--ink)]">
                          <ChevronRight
                            className="nb-details-chevron h-3.5 w-3.5 shrink-0"
                            aria-hidden="true"
                          />
                          <span>Counter-take</span>
                        </summary>
                        <p className="mt-1.5 font-medium text-[var(--ink-muted)]">
                          {thesis.counter_take}
                        </p>
                      </details>
                    )}

                    {/* APE vs FADE Bar */}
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
                        className="flex h-2 overflow-hidden rounded-full border-[1.5px] border-[#141414] bg-[var(--surface-muted)]"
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

                    {/* Stake Pills + APE / FADE */}
                    <div className="flex flex-wrap items-center justify-between gap-2 border-t-2 border-[#141414]/12 pt-3">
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
                        {adminMode && thesis.trade_tx_sig && (
                          <a
                            href={solanaExplorerTxUrl(thesis.trade_tx_sig)}
                            target="_blank"
                            rel="noreferrer"
                            aria-label="View transaction"
                            className="nb-icon-btn min-h-[36px] min-w-[36px] bg-[var(--surface)] hover:bg-[var(--sky-soft)]"
                          >
                            <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                          </a>
                        )}

                        <button
                          type="button"
                          title="Back this thesis"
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
                          title="Bet against this thesis"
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
