'use client';

import type { TopicsFeedResponse } from '@doomorbloom/shared';
import { Flame, Pause, Play, Sprout } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';

interface TickerItem {
  id: string;
  label: string;
  stance: 'doom' | 'bloom';
  odds: string;
  meta: string;
  href: string;
}

const CURATED_TICKER_ITEMS: TickerItem[] = [
  {
    id: 'ai-hype',
    label: 'AI spending slows while the Fed cuts twice',
    stance: 'doom',
    odds: '62% Doom',
    meta: 'Tech & Rates',
    href: '/thesis?q=AI+spending+slows+down+this+year+while+the+Fed+cuts+rates+twice.',
  },
  {
    id: 'btc-ath',
    label: 'Bitcoin hits a new high as funds keep buying',
    stance: 'bloom',
    odds: '68% Bloom',
    meta: 'Crypto',
    href: '/thesis?q=Bitcoin+hits+a+new+all-time+high+as+big+funds+keep+buying.',
  },
  {
    id: 'energy-ai',
    label: 'Energy & AI',
    stance: 'bloom',
    odds: '59% Bloom',
    meta: 'Topic Pool',
    href: '/doblo?topic=Energy+%26+AI&stance=bloom',
  },
  {
    id: 'tariffs',
    label: 'Tariffs keep prices high into fall',
    stance: 'doom',
    odds: '54% Doom',
    meta: 'Economy',
    href: '/thesis?q=New+tariffs+keep+prices+high+and+push+rate+cuts+into+next+year.',
  },
  {
    id: 'solana-growth',
    label: 'Solana trading volume hits a new high',
    stance: 'bloom',
    odds: '71% Bloom',
    meta: 'Solana',
    href: '/thesis?q=More+traders+move+to+Solana+as+new+apps+take+off.',
  },
  {
    id: 'oil-spike',
    label: 'Oil prices pass $95',
    stance: 'doom',
    odds: '41% Doom',
    meta: 'Energy',
    href: '/doblo?topic=Oil+%26+Energy&stance=doom',
  },
];

export function LandingTickerTape() {
  const [items, setItems] = useState<TickerItem[]>(CURATED_TICKER_ITEMS);
  const [paused, setPaused] = useState(false);
  const [isLiveFeed, setIsLiveFeed] = useState(false);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();

    fetch('/api/topics', { signal: controller.signal })
      .then((res) => (res.ok ? (res.json() as Promise<TopicsFeedResponse>) : null))
      .then((feed) => {
        if (!active || !feed?.topTopics?.length) return;
        const liveItems: TickerItem[] = feed.topTopics.slice(0, 6).map((t, idx) => {
          const isBloom = idx % 2 === 0;
          const pct = Math.min(82, Math.max(38, 52 + ((idx * 11) % 27)));
          return {
            id: `live-${t.topic}-${idx}`,
            label: t.topic,
            stance: isBloom ? 'bloom' : 'doom',
            odds: `${pct}% ${isBloom ? 'Bloom' : 'Doom'}`,
            meta: `${t.marketCount} markets`,
            href: `/doblo?topic=${encodeURIComponent(t.topic)}&stance=${isBloom ? 'bloom' : 'doom'}`,
          };
        });
        if (liveItems.length >= 3) {
          setItems([...liveItems, ...CURATED_TICKER_ITEMS.slice(0, 3)]);
          setIsLiveFeed(true);
        }
      })
      .catch(() => {
        // Keep curated fallback silently
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, []);

  return (
    <section
      aria-label="Live trending markets and takes"
      className="border-y-[2.5px] border-[#141414] bg-[var(--term-bg)] text-[var(--term-ink)]"
    >
      <div className="mx-auto flex max-w-[100rem] items-center">
        {/* Left status badge */}
        <div className="flex shrink-0 items-center gap-2 border-r border-[var(--term-border-strong)] bg-[var(--term-surface)] px-3.5 py-2.5 sm:px-4">
          <span className="relative flex h-2.5 w-2.5 shrink-0" aria-hidden="true">
            <span className="nb-pulse-ring absolute inline-flex h-full w-full rounded-full bg-[var(--bloom)]" />
            <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-[var(--bloom)]" />
          </span>
          <span className="font-mono text-[11px] font-extrabold uppercase tracking-wider text-[var(--term-ink)]">
            {isLiveFeed ? 'Live now' : 'Trending'}
          </span>
        </div>

        {/* Scrolling marquee viewport */}
        <div className="nb-marquee-viewport relative flex-1 overflow-hidden py-2">
          <div
            data-paused={paused ? 'true' : 'false'}
            className="nb-marquee-track flex w-max items-center gap-2.5 px-2.5"
          >
            {[0, 1].map((dupIndex) => (
              <div
                key={dupIndex}
                aria-hidden={dupIndex === 1 ? true : undefined}
                className="flex shrink-0 items-center gap-2.5"
              >
                {items.map((item) => {
                  const isBloom = item.stance === 'bloom';
                  return (
                    <Link
                      key={`${dupIndex}-${item.id}`}
                      href={item.href}
                      tabIndex={dupIndex === 1 ? -1 : undefined}
                      className="group inline-flex items-center gap-2 rounded-full border border-[var(--term-border-strong)] bg-[var(--term-surface)] px-3 py-1 text-xs font-bold text-[var(--term-ink)] no-underline transition-colors hover:border-[var(--solar)] hover:bg-[var(--term-surface-hover)]"
                    >
                      <span
                        className={`inline-flex h-4 w-4 items-center justify-center rounded-full text-[var(--ink)] ${
                          isBloom ? 'bg-[var(--bloom)]' : 'bg-[var(--doom)]'
                        }`}
                        aria-hidden="true"
                      >
                        {isBloom ? (
                          <Sprout className="h-2.5 w-2.5" />
                        ) : (
                          <Flame className="h-2.5 w-2.5" />
                        )}
                      </span>
                      <span className="max-w-[230px] truncate font-display font-extrabold group-hover:text-[var(--solar)]">
                        {item.label}
                      </span>
                      <span
                        className={`rounded-full px-2 py-0.5 font-mono text-[10px] font-extrabold text-[var(--ink)] tabular-nums ${
                          isBloom ? 'bg-[var(--bloom)]' : 'bg-[var(--doom)]'
                        }`}
                      >
                        {item.odds}
                      </span>
                      <span className="hidden font-mono text-[10px] text-[var(--term-ink-muted)] sm:inline">
                        {item.meta}
                      </span>
                    </Link>
                  );
                })}
              </div>
            ))}
          </div>
        </div>

        {/* Accessible Pause / Play control (WCAG 2.2.2) */}
        <div className="shrink-0 border-l border-[var(--term-border-strong)] bg-[var(--term-surface)] px-2.5 py-1.5 sm:px-3">
          <button
            type="button"
            onClick={() => setPaused((p) => !p)}
            aria-label={paused ? 'Play live market ticker' : 'Pause live market ticker'}
            className="nb-terminal-btn min-h-[30px] px-2.5 text-[11px]"
          >
            {paused ? (
              <>
                <Play className="h-3 w-3 fill-current" aria-hidden="true" />
                <span className="hidden sm:inline">Play</span>
              </>
            ) : (
              <>
                <Pause className="h-3 w-3" aria-hidden="true" />
                <span className="hidden sm:inline">Pause</span>
              </>
            )}
          </button>
        </div>
      </div>
    </section>
  );
}
