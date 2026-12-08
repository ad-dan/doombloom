'use client';

import {
  splitTweetSourceFromRawText,
  type ThesisRecord,
  type TradeAction,
} from '@doomorbloom/shared';
import {
  ExternalLink,
  Flame,
  Loader2,
  Search,
  Sparkles,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { useAppState } from '@/components/AppContext';
import { BloomMascot, DoomMascot } from '@/components/Mascots';
import type { PendingPreparedTrade } from '@/components/TradeConfirmDialog';
import { formatTimeAgo, formatUsd, truncateAddress } from '@/lib/format';
import { getThesisFallbackStakeUsd } from '@/lib/positions';

type FeedFilter = 'all' | 'trending' | 'doom' | 'bloom' | 'mine';

interface SocialConvictionFeedProps {
  onPreparedTrade: (pending: PendingPreparedTrade) => void;
  entryModeFilter?: 'all' | 'tweet' | 'quick';
  heading?: string;
  subtitle?: string;
  emptyPrompt?: string;
}

export function extractThesisDisplay(thesis: ThesisRecord): {
  headline: string;
  body: string | null;
  sourceTweet: { url: string; authorHandle: string | null } | null;
} {
  const raw = thesis.raw_text?.trim() ?? '';
  if (!raw) {
    return {
      headline: thesis.topic,
      body:
        thesis.stance === 'doom'
          ? `Expecting a drop in ${thesis.topic}.`
          : `Expecting a rise in ${thesis.topic}.`,
      sourceTweet: null,
    };
  }

  const { body: cleanRaw, source: sourceTweet } = splitTweetSourceFromRawText(raw);

  const parts = cleanRaw
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);

  if (parts.length >= 2) {
    return {
      headline: parts[0],
      body: parts.slice(1).join(' '),
      sourceTweet,
    };
  }

  return {
    headline: thesis.topic,
    body: cleanRaw || null,
    sourceTweet,
  };
}

export function SocialConvictionFeed({
  onPreparedTrade,
  entryModeFilter = 'all',
  heading = 'Live Takes',
  subtitle = 'Back a take with APE or bet against it with FADE.',
  emptyPrompt = 'No takes match this filter.',
}: SocialConvictionFeedProps) {
  const {
    adminMode,
    walletAddress,
    theses,
    positions,
    selectedThesisId,
    setSelectedThesisId,
    isLoadingSnapshot,
    refreshSnapshot,
  } = useAppState();

  const [filter, setFilter] = useState<FeedFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [isSeedingDaily, setIsSeedingDaily] = useState(false);
  const [seedNotice, setSeedNotice] = useState<string | null>(null);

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
      const haystack = `${t.topic} ${t.raw_text ?? ''}`.toLowerCase();
      return haystack.includes(q);
    });

    if (filter === 'trending') {
      list = [...list].sort((a, b) => {
        const sa = socialStatsByParent.get(a.id);
        const sb = socialStatsByParent.get(b.id);
        const scoreA =
          (sa?.apeUsd ?? 0) + (sa?.fadeUsd ?? 0) + ((sa?.apeCount ?? 0) + (sa?.fadeCount ?? 0)) * 5;
        const scoreB =
          (sb?.apeUsd ?? 0) + (sb?.fadeUsd ?? 0) + ((sb?.apeCount ?? 0) + (sb?.fadeCount ?? 0)) * 5;
        if (scoreB !== scoreA) return scoreB - scoreA;
        return Date.parse(b.created_at) - Date.parse(a.created_at);
      });
    }
    return list;
  }, [filter, publicRoots, searchQuery, socialStatsByParent, walletAddress]);

  const handleOpenTradeDialog = (
    thesis: ThesisRecord,
    action: Extract<TradeAction, 'APE' | 'FADE'>,
  ) => {
    const { headline, body } = extractThesisDisplay(thesis);
    setSelectedThesisId(thesis.id);
    onPreparedTrade({
      mode: 'select_amount',
      thesis,
      action,
      headline,
      body,
    });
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
            {tab.id === 'trending' && <Flame className="h-3.5 w-3.5 text-[var(--tone-flame)]" aria-hidden="true" />}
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
            const hasActivity = stats.apeCount + stats.fadeCount > 0;
            const isDailySeed = thesis.onchain_thesis_id.startsWith('seed:');
            const { headline, body, sourceTweet } = extractThesisDisplay(thesis);

            return (
              <li key={thesis.id}>
                <article
                  className={`nb-card flex h-full flex-col overflow-hidden transition-shadow ${
                    isSelected ? 'ring-2 ring-[var(--border)]' : ''
                  }`}
                >
                  {/* Subtle Card Header */}
                  <div
                    className={`flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-4 py-2 ${
                      isDoom ? 'bg-[var(--doom-soft)]' : 'bg-[var(--bloom-soft)]'
                    }`}
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      {isDoom ? (
                        <DoomMascot variant="badge" className="h-5 w-5 shrink-0" />
                      ) : (
                        <BloomMascot variant="badge" className="h-5 w-5 shrink-0" />
                      )}
                      <span
                        className={`rounded-full border-[1.5px] border-[var(--border)] px-2 py-0.5 text-[10px] font-extrabold uppercase ${
                          isDoom ? 'bg-[var(--doom)]' : 'bg-[var(--bloom)]'
                        }`}
                      >
                        {thesis.stance}
                      </span>
                      <span className="truncate text-xs font-extrabold">{thesis.topic}</span>
                      {isDailySeed && (
                        <span className="inline-flex shrink-0 items-center gap-0.5 rounded-full border border-[var(--border)] bg-[var(--solar-soft)] px-1.5 py-0.5 text-[9px] font-extrabold uppercase">
                          <Sparkles className="h-2.5 w-2.5" aria-hidden="true" />
                          Daily
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-2">
                      <span className="shrink-0 font-mono text-[11px] font-semibold text-[var(--ink-muted)]">
                        {isDailySeed ? '' : `${truncateAddress(thesis.user_address, 4, 4)} · `}
                        {formatTimeAgo(thesis.created_at)}
                      </span>
                      {adminMode && (
                        <button
                          type="button"
                          onClick={() => setSelectedThesisId(thesis.id)}
                          className="cursor-pointer rounded-full border border-[var(--border)] bg-[var(--solar-soft)] px-2 py-0.5 text-[10px] font-extrabold hover:bg-[var(--solar)]"
                        >
                          Inspect
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Simple Human-Readable Body */}
                  <div className="flex flex-1 flex-col gap-2.5 p-4 sm:p-5">
                    <h3 className="text-base font-extrabold leading-snug tracking-tight sm:text-lg">
                      {headline}
                    </h3>

                    {body && (
                      <p className="text-sm font-medium leading-relaxed text-[var(--ink-muted)]">
                        {body}
                      </p>
                    )}

                    {sourceTweet && (
                      <div>
                        <a
                          href={sourceTweet.url}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 rounded-full border border-[var(--border-medium)] bg-[var(--sky-soft)]/70 px-2.5 py-0.5 text-[11px] font-bold text-[var(--ink)] hover:bg-[var(--sky-soft)]"
                        >
                          <span>
                            {sourceTweet.authorHandle
                              ? `From @${sourceTweet.authorHandle} on X`
                              : 'View source post on X'}
                          </span>
                          <ExternalLink className="h-3 w-3 shrink-0" aria-hidden="true" />
                        </a>
                      </div>
                    )}

                    {/* Clean [APE] [FADE] Footer */}
                    <div className="mt-auto flex flex-wrap items-center justify-between gap-2 pt-3">
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          title="Back this thesis"
                          onClick={() => handleOpenTradeDialog(thesis, 'APE')}
                          className="nb-pill-chip min-h-[38px] bg-[var(--bloom)] px-4 text-xs font-extrabold hover:bg-[var(--solar)]"
                        >
                          <TrendingUp className="h-3.5 w-3.5" aria-hidden="true" />
                          APE
                        </button>

                        <button
                          type="button"
                          title="Bet against this thesis"
                          onClick={() => handleOpenTradeDialog(thesis, 'FADE')}
                          className="nb-pill-chip min-h-[38px] bg-[var(--doom)] px-4 text-xs font-extrabold hover:bg-[var(--solar)]"
                        >
                          <TrendingDown className="h-3.5 w-3.5" aria-hidden="true" />
                          FADE
                        </button>
                      </div>

                      {hasActivity && (
                        <span className="rounded-full border border-[var(--border-subtle)] bg-[var(--surface-muted)]/65 px-2.5 py-1 font-mono text-[11px] font-bold text-[var(--ink-muted)] tabular-nums">
                          {stats.apeCount > 0 ? `APE ${formatUsd(stats.apeUsd)}` : ''}
                          {stats.apeCount > 0 && stats.fadeCount > 0 ? ' · ' : ''}
                          {stats.fadeCount > 0 ? `FADE ${formatUsd(stats.fadeUsd)}` : ''}
                        </span>
                      )}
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
