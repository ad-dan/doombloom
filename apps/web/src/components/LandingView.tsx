'use client';

import {
  ArrowDown,
  ArrowRight,
  CheckCircle2,
  Coins,
  Flame,
  HeartHandshake,
  Layers,
  MessageSquareText,
  RefreshCw,
  ShieldCheck,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import {
  BloomMascot,
  BrandDuoAvatar,
  DaisyDoodle,
  DoomBloomDuoScene,
  DoomMascot,
  SharedPoolDoodle,
  SquiggleTrend,
  ThesisBubbleDoodle,
  TokenIcon,
  TopicSproutDoodle,
} from '@/components/Mascots';

type PreviewSide = 'ape' | 'fade';
type TracerMode = 'bet' | 'stan';

const PREVIEW_LEGS = [
  {
    question: 'Fed cuts rates twice by year-end',
    apeSide: 'YES' as const,
    fadeSide: 'NO' as const,
    apeOdds: '62¢',
    fadeOdds: '38¢',
  },
  {
    question: 'Big Tech AI capex beats consensus',
    apeSide: 'NO' as const,
    fadeSide: 'YES' as const,
    apeOdds: '44¢',
    fadeOdds: '56¢',
  },
];

const AGGREGATION_SOURCES = [
  { name: 'Polymarket', tag: 'Global events', bg: 'bg-[var(--sky-soft)]' },
  { name: 'Kalshi', tag: 'Macro & rates', bg: 'bg-[var(--solar-soft)]' },
  { name: 'Jupiter Predict', tag: 'Solana native', bg: 'bg-[var(--bloom-soft)]' },
  { name: 'Custom Pools', tag: 'When markets are missing', bg: 'bg-[var(--lilac-soft)]' },
] as const;

const GUARANTEES = [
  {
    title: 'Your wallet, your keys',
    body: 'Connect Phantom or Solflare. Posting a thesis is free, and funds stay in your wallet until you trade.',
  },
  {
    title: 'Ranked market resolvers',
    body: 'Outcomes settle through public, reliability-ranked resolvers you can inspect anytime in the app.',
  },
  {
    title: 'Try risk-free on Devnet',
    body: 'Grab free test USDC from the built-in faucet and try every flow before using real funds.',
  },
] as const;

export function LandingView() {
  const [previewSide, setPreviewSide] = useState<PreviewSide>('ape');
  const [tracerMode, setTracerMode] = useState<TracerMode>('bet');
  const isApe = previewSide === 'ape';
  const isBetTrace = tracerMode === 'bet';

  return (
    <div id="top" className="flex min-h-dvh flex-col">
      {/* Top Bar */}
      <header className="sticky top-0 z-30 border-b-[2.5px] border-[#141414] bg-[var(--bg-canvas)]/92 backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-3 sm:px-6">
          <Link href="/" className="group flex items-center gap-2.5 no-underline">
            <BrandDuoAvatar className="h-9 w-9 shrink-0 transition-transform group-hover:rotate-[-5deg]" />
            <span className="font-display flex items-center gap-1 text-xl font-extrabold tracking-tight text-[var(--ink)]">
              <span>Doblo</span>
              <DaisyDoodle className="h-4 w-4 shrink-0" />
            </span>
          </Link>

          <nav aria-label="Primary" className="flex items-center gap-2 sm:gap-5">
            <a
              href="#ways-to-play"
              className="hidden text-sm font-bold text-[var(--ink-muted)] no-underline hover:text-[var(--ink)] sm:inline-block"
            >
              Ways to play
            </a>
            <a
              href="#routing"
              className="hidden text-sm font-bold text-[var(--ink-muted)] no-underline hover:text-[var(--ink)] sm:inline-block"
            >
              How it routes
            </a>
            <Link
              href="/thesis"
              className="nb-btn bg-[var(--solar)] px-4 py-2 text-sm no-underline hover:bg-[var(--bloom)]"
            >
              <span>Launch App</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
          </nav>
        </div>
      </header>

      <main id="main-content" tabIndex={-1} className="flex-1">
        {/* Hero */}
        <section className="mx-auto max-w-6xl px-4 pb-12 pt-8 sm:px-6 sm:pb-16 sm:pt-12 lg:pt-16">
          <div className="grid grid-cols-1 items-center gap-8 lg:grid-cols-12 lg:gap-10">
            {/* Hero Pitch */}
            <div className="nb-enter space-y-5 lg:col-span-6">
              <div className="inline-flex items-center gap-2">
                <span className="nb-badge bg-[var(--surface)]">
                  <span
                    className="h-2 w-2 rounded-full border border-[#141414] bg-[#22c55e]"
                    aria-hidden="true"
                  />
                  Solana Devnet · Non-custodial
                </span>
              </div>

              <h1 className="text-4xl font-extrabold leading-[1.12] tracking-tight sm:text-5xl">
                <span>Trade </span>
                <span className="nb-sticker-word mx-0.5 -rotate-1 bg-[var(--solar)] text-[var(--ink)]">
                  nouns
                </span>
                <span>, not numbers.</span>
              </h1>

              <p className="max-w-xl text-base font-medium leading-relaxed text-[var(--ink-muted)] sm:text-lg">
                Pick a topic or write what you think happens next. Choose{' '}
                <strong className="text-[var(--ink)]">Doom</strong> or{' '}
                <strong className="text-[var(--ink)]">Bloom</strong>, and Doblo matches the
                markets, writes the counter-take, and settles in one click.
              </p>

              <div className="flex flex-wrap items-center gap-3 pt-1">
                <Link
                  href="/thesis"
                  className="nb-btn bg-[var(--solar)] px-6 py-3 text-base no-underline hover:bg-[var(--bloom)]"
                >
                  <span>Launch App</span>
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Link>

                <a
                  href="#ways-to-play"
                  className="nb-btn bg-[var(--surface)] px-5 py-3 text-sm no-underline hover:bg-[var(--surface-muted)]"
                >
                  See how it works
                </a>
              </div>
            </div>

            {/* Interactive Thesis Specimen Card */}
            <div className="nb-enter relative lg:col-span-6">
              <DaisyDoodle className="pointer-events-none absolute -top-4 -right-2 z-10 hidden h-9 w-9 rotate-12 sm:block" />
              <div className="nb-card-hero bg-[var(--surface)] p-5 sm:p-6">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#141414]/15 pb-3.5">
                  <div className="flex items-center gap-2">
                    {isApe ? (
                      <DoomMascot variant="badge" className="h-8 w-8 shrink-0" />
                    ) : (
                      <BloomMascot variant="badge" className="h-8 w-8 shrink-0" />
                    )}
                    <div>
                      <div className="font-display text-xs font-extrabold text-[var(--ink-muted)]">
                        Example thesis card
                      </div>
                      <div className="text-xs font-bold text-[var(--ink)]">
                        {isApe ? 'Backing the thesis (APE)' : 'Betting against it (FADE)'}
                      </div>
                    </div>
                  </div>

                  <span
                    className={`nb-badge uppercase ${
                      isApe ? 'bg-[var(--doom)]' : 'bg-[var(--bloom)]'
                    }`}
                  >
                    {isApe ? 'Doom' : 'Bloom · Flipped'}
                  </span>
                </div>

                <blockquote className="mt-4 font-display text-lg font-extrabold tracking-tight text-[var(--ink)] sm:text-xl">
                  “AI capex cools off this year while the Fed still cuts twice.”
                </blockquote>

                {/* Market Legs */}
                <ul role="list" className="nb-ledger mt-4">
                  {PREVIEW_LEGS.map((leg) => {
                    const side = isApe ? leg.apeSide : leg.fadeSide;
                    const odds = isApe ? leg.apeOdds : leg.fadeOdds;
                    return (
                      <li
                        key={leg.question}
                        className="nb-ledger-row flex items-center justify-between gap-3 bg-[var(--surface)]/75 px-3.5 py-2.5 text-sm"
                      >
                        <span className="min-w-0 flex-1 font-bold text-[var(--ink)]">
                          {leg.question}
                        </span>
                        <span className="flex shrink-0 items-center gap-2 font-mono text-xs font-extrabold tabular-nums">
                          <span
                            className={`rounded-full border border-[#141414] px-2.5 py-0.5 ${
                              side === 'YES' ? 'bg-[var(--bloom)]' : 'bg-[var(--doom)]'
                            }`}
                          >
                            {side}
                          </span>
                          <span className="text-[var(--ink-muted)]">{odds}</span>
                        </span>
                      </li>
                    );
                  })}
                </ul>

                {/* Counter-Take */}
                <div className="nb-card-inset mt-3.5 px-3.5 py-2.5">
                  <div className="font-display text-[11px] font-extrabold uppercase tracking-wider text-[var(--ink-muted)]">
                    Counter-take
                  </div>
                  <p className="mt-1 text-xs font-semibold leading-relaxed text-[var(--ink)]">
                    Sticky inflation keeps rate cuts on hold even if chip spending slows down.
                  </p>
                </div>

                {/* Interactive APE / FADE Switch */}
                <div className="mt-4 flex flex-wrap items-center justify-between gap-3 pt-1">
                  <span className="text-xs font-bold text-[var(--ink-muted)]">
                    Try flipping sides:
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      aria-pressed={isApe}
                      onClick={() => setPreviewSide('ape')}
                      className={`nb-pill-chip px-3.5 ${
                        isApe
                          ? 'bg-[var(--bloom)]'
                          : 'bg-[var(--surface)] hover:bg-[var(--bloom-soft)]'
                      }`}
                    >
                      <TrendingUp className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>APE</span>
                    </button>
                    <button
                      type="button"
                      aria-pressed={!isApe}
                      onClick={() => setPreviewSide('fade')}
                      className={`nb-pill-chip px-3.5 ${
                        !isApe
                          ? 'bg-[var(--doom)]'
                          : 'bg-[var(--surface)] hover:bg-[var(--doom-soft)]'
                      }`}
                    >
                      <TrendingDown className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>FADE</span>
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Three Ways to Play — Dedicated Sections */}
        <div id="ways-to-play" className="mx-auto max-w-6xl space-y-12 px-4 py-8 sm:space-y-16 sm:px-6 sm:py-12">
          <div className="max-w-xl">
            <h2 className="text-2xl font-extrabold tracking-tight sm:text-3xl">
              Three ways to play a view
            </h2>
            <p className="mt-1.5 text-sm font-medium text-[var(--ink-muted)] sm:text-base">
              Start with a sentence, make a two-tap call, or back the whole topic.
            </p>
          </div>

          {/* Way 1: Post a Thesis */}
          <section
            aria-labelledby="way-thesis-heading"
            className="nb-reveal grid grid-cols-1 items-center gap-7 lg:grid-cols-12 lg:gap-10"
          >
            <div className="space-y-4 lg:col-span-5">
              <span className="nb-badge bg-[var(--solar)] uppercase">
                <MessageSquareText className="h-3.5 w-3.5" aria-hidden="true" />
                01 · Thesis
              </span>
              <h3 id="way-thesis-heading" className="text-2xl font-extrabold tracking-tight sm:text-3xl">
                Write what you think. Let the crowd take a side.
              </h3>
              <p className="text-sm font-medium leading-relaxed text-[var(--ink-muted)] sm:text-base">
                Post a market thesis in plain English—for free, with zero gas. Doblo matches it to
                live markets and puts the opposing counter-take right underneath, so anyone can APE
                with your call or FADE against it.
              </p>
              <div className="pt-1">
                <Link
                  href="/thesis"
                  className="nb-btn bg-[var(--solar)] px-5 py-2.5 text-sm no-underline hover:bg-[var(--bloom)]"
                >
                  <span>Post a thesis</span>
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Link>
              </div>
            </div>

            {/* Graphic: Thesis Composer -> Live Feed Card */}
            <div className="lg:col-span-7" aria-hidden="true">
              <div className="nb-card bg-[var(--solar-soft)]/70 p-5 sm:p-6">
                <div className="space-y-3">
                  <div className="rounded-2xl border-2 border-[#141414] bg-[var(--surface)] p-4 shadow-[3px_3px_0_#141414]">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 text-[11px] font-extrabold uppercase tracking-wider text-[var(--ink-muted)]">
                          <span>Your take</span>
                          <span className="rounded-full border border-[#141414] bg-[var(--bloom)] px-2 py-0.5 text-[10px] text-[var(--ink)]">
                            Free to post
                          </span>
                        </div>
                        <p className="mt-2 font-display text-sm font-extrabold text-[var(--ink)] sm:text-base">
                          “Bitcoin breaks new highs as ETF inflows keep climbing.”
                        </p>
                      </div>
                      <ThesisBubbleDoodle className="h-14 w-14 shrink-0" />
                    </div>
                  </div>

                  <div className="rounded-2xl border-2 border-[#141414] bg-[var(--surface)] p-4 shadow-[3px_3px_0_#141414]">
                    <div className="flex items-center justify-between gap-2 text-xs font-extrabold">
                      <span className="inline-flex items-center gap-1.5">
                        <BloomMascot variant="badge" className="h-5 w-5 shrink-0" />
                        APE (Back it)
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        FADE (Bet against)
                        <DoomMascot variant="badge" className="h-5 w-5 shrink-0" />
                      </span>
                    </div>
                    <div className="mt-2.5 flex h-4 overflow-hidden rounded-full border-2 border-[#141414] bg-[var(--surface-muted)]">
                      <div className="w-[64%] border-r-2 border-[#141414] bg-[var(--bloom)]" />
                      <div className="flex-1 bg-[var(--doom)]" />
                    </div>
                    <div className="mt-2 flex items-center justify-between text-[11px] font-bold text-[var(--ink-muted)]">
                      <span>Buys thesis legs as proposed</span>
                      <span>Flips every leg YES ↔ NO</span>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </section>

          {/* Way 2: Pick Doom or Bloom */}
          <section
            aria-labelledby="way-doblo-heading"
            className="nb-reveal grid grid-cols-1 items-center gap-7 lg:grid-cols-12 lg:gap-10"
          >
            <div className="order-2 lg:order-1 lg:col-span-7" aria-hidden="true">
              <div className="nb-card bg-[var(--surface)] p-5 sm:p-6">
                <div className="mb-3 flex items-center justify-between gap-2">
                  <span className="nb-badge bg-[var(--surface-muted)]">Topic · Energy &amp; AI</span>
                  <span className="nb-badge bg-[var(--solar-soft)] font-mono">$2 – $25 USDC</span>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div className="rounded-2xl border-2 border-[#141414] bg-[var(--doom)] p-4 shadow-[3px_3px_0_#141414]">
                    <div className="flex items-start justify-between gap-2">
                      <div className="mascot-float">
                        <DoomMascot variant="card" className="h-16 w-16 shrink-0" />
                      </div>
                      <SquiggleTrend direction="down" className="mt-1 h-5 w-8" />
                    </div>
                    <div className="mt-2 font-display text-lg font-extrabold text-[var(--ink)]">
                      Doom
                    </div>
                    <p className="mt-0.5 text-xs font-bold text-[var(--ink)]/85">
                      Bearish outlook
                    </p>
                  </div>

                  <div className="rounded-2xl border-2 border-[#141414] bg-[var(--bloom)] p-4 shadow-[3px_3px_0_#141414]">
                    <div className="flex items-start justify-between gap-2">
                      <div className="mascot-wiggle">
                        <BloomMascot variant="card" mood="excited" className="h-16 w-16 shrink-0" />
                      </div>
                      <SquiggleTrend direction="up" className="mt-1 h-5 w-8" />
                    </div>
                    <div className="mt-2 font-display text-lg font-extrabold text-[var(--ink)]">
                      Bloom
                    </div>
                    <p className="mt-0.5 text-xs font-bold text-[var(--ink)]/85">
                      Bullish outlook
                    </p>
                  </div>
                </div>

                <div className="mt-3.5 flex items-center justify-between rounded-xl border-2 border-[#141414] bg-[var(--bg-canvas)] px-3.5 py-2 text-xs font-extrabold">
                  <span>Pick a side &amp; confirm once</span>
                  <span className="rounded-full border border-[#141414] bg-[var(--solar)] px-2.5 py-0.5">
                    1-Click Swap
                  </span>
                </div>
              </div>
            </div>

            <div className="order-1 space-y-4 lg:order-2 lg:col-span-5">
              <span className="nb-badge bg-[var(--bloom)] uppercase">
                <Flame className="h-3.5 w-3.5" aria-hidden="true" />
                02 · Doom or Bloom
              </span>
              <h3 id="way-doblo-heading" className="text-2xl font-extrabold tracking-tight sm:text-3xl">
                Skip the write-up. Call Doom or Bloom in two taps.
              </h3>
              <p className="text-sm font-medium leading-relaxed text-[var(--ink-muted)] sm:text-base">
                Already know which way a topic is heading? Pick any trending topic, tap{' '}
                <strong className="text-[var(--ink)]">Doom</strong> or{' '}
                <strong className="text-[var(--ink)]">Bloom</strong>, choose a USDC stake, and
                confirm in one wallet popup.
              </p>
              <div className="pt-1">
                <Link
                  href="/doblo"
                  className="nb-btn bg-[var(--bloom)] px-5 py-2.5 text-sm no-underline hover:bg-[var(--solar)]"
                >
                  <span>Pick Doom or Bloom</span>
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Link>
              </div>
            </div>
          </section>

          {/* Way 3: Stan a Topic */}
          <section
            aria-labelledby="way-stan-heading"
            className="nb-reveal grid grid-cols-1 items-center gap-7 lg:grid-cols-12 lg:gap-10"
          >
            <div className="space-y-4 lg:col-span-5">
              <span className="nb-badge bg-[var(--pink)] uppercase">
                <HeartHandshake className="h-3.5 w-3.5" aria-hidden="true" />
                03 · Stan
              </span>
              <h3 id="way-stan-heading" className="text-2xl font-extrabold tracking-tight sm:text-3xl">
                Don’t guess Yes or No. Earn fees on the whole topic.
              </h3>
              <p className="text-sm font-medium leading-relaxed text-[var(--ink-muted)] sm:text-base">
                Rather be the house than pick a side? Back a topic you expect people to argue over.
                You collect <strong className="text-[var(--ink)]">1% fees</strong> on every trade
                inside that topic, without watching expiry dates.
              </p>
              <div className="pt-1">
                <Link
                  href="/stan"
                  className="nb-btn bg-[var(--pink)] px-5 py-2.5 text-sm no-underline hover:bg-[var(--solar)]"
                >
                  <span>Stan a topic</span>
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Link>
              </div>
            </div>

            {/* Graphic: Topic Pool Card (focused on the Stan benefit, distinct from #routing tracer) */}
            <div className="lg:col-span-7" aria-hidden="true">
              <div className="nb-card bg-[var(--pink-soft)]/75 p-5 sm:p-6">
                <div className="rounded-2xl border-2 border-[#141414] bg-[var(--surface)] p-4 shadow-[3px_3px_0_#141414]">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5">
                      <TopicSproutDoodle className="h-12 w-12 shrink-0" />
                      <div>
                        <span className="font-display block text-sm font-extrabold">
                          Topic Pool · Macro &amp; Rates
                        </span>
                        <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[var(--ink-muted)]">
                          <TokenIcon symbol="USDC" className="h-3.5 w-3.5 shrink-0" />
                          Backed in USDC · $2 – $25
                        </span>
                      </div>
                    </div>
                    <span className="nb-badge bg-[var(--pink)]">1% fee per trade</span>
                  </div>

                  <div className="mt-3.5 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    <div className="rounded-xl border-2 border-[#141414] bg-[var(--bloom-soft)] p-3.5">
                      <div className="flex items-center gap-1.5 text-xs font-extrabold">
                        <Coins className="h-3.5 w-3.5" />
                        <span>Paid by every angle</span>
                      </div>
                      <p className="mt-1 text-xs font-semibold text-[var(--ink-muted)]">
                        Thesis, APE, FADE, Doom, and Bloom trades all route fees into your topic
                        pool.
                      </p>
                    </div>

                    <div className="rounded-xl border-2 border-[#141414] bg-[var(--lilac-soft)] p-3.5">
                      <div className="flex items-center gap-1.5 text-xs font-extrabold">
                        <RefreshCw className="h-3.5 w-3.5" />
                        <span>Hands-off rotation</span>
                      </div>
                      <p className="mt-1 text-xs font-semibold text-[var(--ink-muted)]">
                        As old markets settle, your USDC automatically rotates into fresh ones.
                      </p>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </section>
        </div>

        {/* Liquidity Routing — The Payoff (Why all three belong together) */}
        <section id="routing" className="mx-auto max-w-6xl px-4 py-10 sm:px-6 sm:py-16">
          <div className="nb-reveal nb-card bg-[var(--surface)] p-5 sm:p-8 lg:p-10">
            <div className="flex flex-wrap items-end justify-between gap-5">
              <div className="max-w-2xl">
                <span className="nb-badge bg-[var(--sky)] uppercase">
                  <Layers className="h-3.5 w-3.5" aria-hidden="true" />
                  How It All Connects
                </span>
                <h2 className="mt-3 text-2xl font-extrabold tracking-tight sm:text-3xl">
                  Fifty different takes. One shared pool.
                </h2>
                <p className="mt-2.5 text-sm font-medium leading-relaxed text-[var(--ink-muted)] sm:text-base">
                  Here is why all three belong in the same app. Most takes touch multiple
                  markets—so instead of making you hunt across Polymarket, Kalshi, and Jupiter
                  Predict and sign three times, smart agents match your take, check that your
                  YES/NO sides aren&apos;t flipped, and pack every leg into one click. Every
                  overlapping bet collides in the exact same pool, while Stans supply the depth and
                  earn 1% on the action.
                </p>
              </div>

              {/* Interactive Tracer Toggle */}
              <div
                role="group"
                aria-label="Trace liquidity flow"
                className="inline-flex flex-wrap items-center gap-2 rounded-full border-2 border-[#141414] bg-[var(--surface-muted)] p-1.5"
              >
                <button
                  type="button"
                  aria-pressed={isBetTrace}
                  onClick={() => setTracerMode('bet')}
                  className={`nb-pill-chip px-3.5 text-xs ${
                    isBetTrace
                      ? 'bg-[var(--solar)]'
                      : 'border-transparent bg-transparent hover:bg-[var(--surface)]'
                  }`}
                >
                  Follow a $10 bet
                </button>
                <button
                  type="button"
                  aria-pressed={!isBetTrace}
                  onClick={() => setTracerMode('stan')}
                  className={`nb-pill-chip px-3.5 text-xs ${
                    !isBetTrace
                      ? 'bg-[var(--pink)]'
                      : 'border-transparent bg-transparent hover:bg-[var(--surface)]'
                  }`}
                >
                  Follow a $10 Stan
                </button>
              </div>
            </div>

            {/* Interactive Flow Tracer — Dark Precision Engine Frame */}
            <div className="nb-terminal mt-7 p-4 sm:p-5">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-[var(--term-border)] pb-3 font-mono text-xs font-bold">
                <span className="text-[var(--term-ink-muted)]">
                  Solana Devnet · Paradigm pm-AMM engine
                </span>
                <span
                  className={`nb-terminal-pill bg-[var(--term-surface)] ${
                    isBetTrace ? 'text-[var(--bloom)]' : 'text-[var(--pink)]'
                  }`}
                >
                  {isBetTrace ? '1-click v0 bundle' : 'Auto-rotating topic LP'}
                </span>
              </div>

              {isBetTrace ? (
                <div className="grid grid-cols-1 items-stretch gap-3.5 lg:grid-cols-[1.1fr_auto_1.15fr_auto_0.75fr] lg:gap-3">
                  {/* Step 1: Aggregated Markets */}
                  <div className="nb-terminal-row flex flex-col justify-between p-4">
                    <div>
                      <div className="font-display text-xs font-extrabold text-[var(--sky)]">
                        1. Your $10 bet splits
                      </div>
                      <p className="mt-1 text-xs font-medium leading-relaxed text-[var(--term-ink-muted)]">
                        Matches live odds across venues, or spawns a new Solana pool for missing
                        markets.
                      </p>
                    </div>

                    <ul role="list" className="mt-4 grid grid-cols-2 gap-2">
                      {AGGREGATION_SOURCES.map((src) => (
                        <li
                          key={src.name}
                          className="rounded-xl border border-[var(--term-border)] bg-[var(--term-bg)] px-3 py-2"
                        >
                          <div className="font-display text-xs font-extrabold text-[var(--term-ink)]">
                            {src.name}
                          </div>
                          <div className="text-[11px] font-medium text-[var(--term-ink-muted)]">
                            {src.tag}
                          </div>
                        </li>
                      ))}
                    </ul>
                  </div>

                  {/* Arrow */}
                  <div className="flex items-center justify-center" aria-hidden="true">
                    <ArrowDown className="h-5 w-5 text-[var(--term-ink-muted)] lg:hidden" />
                    <ArrowRight className="hidden h-5 w-5 text-[var(--term-ink-muted)] lg:block" />
                  </div>

                  {/* Step 2: Shared Pool Collision */}
                  <div className="nb-terminal-row flex flex-col justify-between border-[var(--solar)]/35 p-4">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="font-display text-xs font-extrabold text-[var(--solar)]">
                          2. Takes collide in one pool
                        </div>
                        <p className="mt-1 text-xs font-medium leading-relaxed text-[var(--term-ink-muted)]">
                          Overlapping bets from Thesis, Doom/Bloom, and opposing Fades hit the same
                          pool.
                        </p>
                      </div>
                      <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-[var(--surface)] p-1">
                        <SharedPoolDoodle className="h-10 w-10" />
                      </span>
                    </div>

                    <div className="mt-4 space-y-2">
                      <div className="flex items-center justify-between gap-2 rounded-xl border border-[var(--term-border)] bg-[var(--term-bg)] px-3 py-2 text-xs font-bold text-[var(--term-ink)]">
                        <span>$6 → Fed cuts twice</span>
                        <span className="shrink-0 rounded-full bg-[var(--bloom)] px-2 py-0.5 font-mono text-[10px] font-extrabold text-[var(--ink)]">
                          YES · Pool #1
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2 rounded-xl border border-[var(--term-border)] bg-[var(--term-bg)] px-3 py-2 text-xs font-bold text-[var(--term-ink)]">
                        <span>$4 → AI capex cools</span>
                        <span className="shrink-0 rounded-full bg-[var(--doom)] px-2 py-0.5 font-mono text-[10px] font-extrabold text-[var(--ink)]">
                          NO · Pool #2
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Arrow */}
                  <div className="flex items-center justify-center" aria-hidden="true">
                    <ArrowDown className="h-5 w-5 text-[var(--term-ink-muted)] lg:hidden" />
                    <ArrowRight className="hidden h-5 w-5 text-[var(--term-ink-muted)] lg:block" />
                  </div>

                  {/* Step 3: 1-Click Confirmation */}
                  <div className="nb-terminal-row flex flex-col justify-between border-[var(--bloom)]/35 p-4">
                    <div>
                      <div className="font-display text-xs font-extrabold text-[var(--bloom)]">
                        3. One tap
                      </div>
                      <p className="mt-1 text-xs font-medium leading-relaxed text-[var(--term-ink-muted)]">
                        All legs pack into one confirmation. 1% goes to Stans.
                      </p>
                    </div>

                    <div className="mt-4 flex items-center gap-1.5 rounded-xl border border-[var(--term-border-strong)] bg-[var(--term-bg)] px-2.5 py-2 text-[var(--term-ink)]">
                      <TokenIcon symbol="USDC" className="h-4 w-4 shrink-0" />
                      <span className="font-mono text-[11px] font-extrabold">1 Wallet Tx</span>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-1 items-stretch gap-3.5 lg:grid-cols-[0.95fr_auto_1.2fr_auto_0.85fr] lg:gap-3">
                  {/* Step 1: Topic Liquidity */}
                  <div className="nb-terminal-row flex flex-col justify-between p-4">
                    <div>
                      <div className="font-display text-xs font-extrabold text-[var(--pink)]">
                        1. Back a topic ($10)
                      </div>
                      <p className="mt-1 text-xs font-medium leading-relaxed text-[var(--term-ink-muted)]">
                        Pick a subject getting volume—no need to guess Yes or No.
                      </p>
                    </div>

                    <div className="mt-4 flex items-center justify-between rounded-xl border border-[var(--pink)]/35 bg-[var(--term-bg)] px-3 py-2.5 text-[var(--term-ink)]">
                      <div className="flex items-center gap-2">
                        <TokenIcon symbol="USDC" className="h-5 w-5 shrink-0" />
                        <span className="font-display text-xs font-extrabold">AI &amp; Chips</span>
                      </div>
                      <span className="font-mono text-xs font-extrabold text-[var(--pink)]">$10 USDC</span>
                    </div>
                  </div>

                  {/* Arrow */}
                  <div className="flex items-center justify-center" aria-hidden="true">
                    <ArrowDown className="h-5 w-5 text-[var(--term-ink-muted)] lg:hidden" />
                    <ArrowRight className="hidden h-5 w-5 text-[var(--term-ink-muted)] lg:block" />
                  </div>

                  {/* Step 2: Earns From Every Angle */}
                  <div className="nb-terminal-row flex flex-col justify-between border-[var(--pink)]/35 p-4">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="font-display text-xs font-extrabold text-[var(--pink)]">
                          2. Catch 1% on every swap
                        </div>
                        <p className="mt-1 text-xs font-medium leading-relaxed text-[var(--term-ink-muted)]">
                          Your USDC spreads across active markets in that topic and earns off every
                          side.
                        </p>
                      </div>
                      <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-[var(--surface)] p-1">
                        <TopicSproutDoodle className="h-10 w-10" />
                      </span>
                    </div>

                    <div className="mt-4 grid grid-cols-2 gap-2">
                      <div className="rounded-xl border border-[var(--term-border)] bg-[var(--term-bg)] px-3 py-2 text-xs font-bold">
                        <div className="text-[10px] font-semibold text-[var(--term-ink-muted)]">Thesis flow</div>
                        <div className="font-mono text-xs font-extrabold text-[var(--bloom)]">APE + FADE → 1%</div>
                      </div>
                      <div className="rounded-xl border border-[var(--term-border)] bg-[var(--term-bg)] px-3 py-2 text-xs font-bold">
                        <div className="text-[10px] font-semibold text-[var(--term-ink-muted)]">Quick flow</div>
                        <div className="font-mono text-xs font-extrabold text-[var(--solar)]">Doom + Bloom → 1%</div>
                      </div>
                    </div>
                  </div>

                  {/* Arrow */}
                  <div className="flex items-center justify-center" aria-hidden="true">
                    <ArrowDown className="h-5 w-5 text-[var(--term-ink-muted)] lg:hidden" />
                    <ArrowRight className="hidden h-5 w-5 text-[var(--term-ink-muted)] lg:block" />
                  </div>

                  {/* Step 3: Expiry Protection & Auto-Rotate */}
                  <div className="nb-terminal-row flex flex-col justify-between border-[var(--lilac)]/35 p-4">
                    <div>
                      <div className="font-display text-xs font-extrabold text-[var(--lilac)]">
                        3. Auto-rotates
                      </div>
                      <p className="mt-1 text-xs font-medium leading-relaxed text-[var(--term-ink-muted)]">
                        Tightens near expiry and rolls into fresh pools automatically.
                      </p>
                    </div>

                    <div className="mt-4 flex items-center gap-2 rounded-xl border border-[var(--term-border-strong)] bg-[var(--term-bg)] px-3 py-2 text-[var(--term-ink)]">
                      <RefreshCw className="h-4 w-4 shrink-0 text-[var(--lilac)]" aria-hidden="true" />
                      <span className="font-mono text-[11px] font-extrabold">Next Market</span>
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Two Plain-English Takeaways */}
            <div className="mt-6 grid grid-cols-1 gap-4 border-t border-[#141414]/12 pt-5 md:grid-cols-2">
              <div className="rounded-2xl border border-[#141414]/15 bg-[var(--bg-canvas)]/60 px-4 py-3.5">
                <div className="font-display text-sm font-extrabold text-[var(--ink)]">
                  If you trade
                </div>
                <p className="mt-1 text-sm font-medium leading-relaxed text-[var(--ink-muted)]">
                  When someone posts a take and another person Fades it, both bets collide in the
                  same pool. More arguments just mean deeper odds and tighter fills.
                </p>
              </div>

              <div className="rounded-2xl border border-[#141414]/15 bg-[var(--bg-canvas)]/60 px-4 py-3.5">
                <div className="font-display text-sm font-extrabold text-[var(--ink)]">
                  If you Stan
                </div>
                <p className="mt-1 text-sm font-medium leading-relaxed text-[var(--ink-muted)]">
                  Most pools get picked off right before an event ends. Ours tighten up near
                  expiry—and roll your liquidity into new markets as old ones settle.
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* Simple Guarantees */}
        <section aria-label="What to expect" className="mx-auto max-w-6xl px-4 pb-4 pt-8 sm:px-6 sm:pt-10">
          <div className="nb-card bg-[var(--surface)] p-5 sm:p-7">
            <ul role="list" className="grid grid-cols-1 gap-6 md:grid-cols-3">
              {GUARANTEES.map((item) => (
                <li key={item.title} className="flex items-start gap-3">
                  <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full border-2 border-[#141414] bg-[var(--bloom)]">
                    <CheckCircle2 className="h-4 w-4 text-[var(--ink)]" aria-hidden="true" />
                  </span>
                  <div>
                    <h3 className="text-sm font-extrabold tracking-tight sm:text-base">
                      {item.title}
                    </h3>
                    <p className="mt-1 text-sm font-medium leading-relaxed text-[var(--ink-muted)]">
                      {item.body}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        </section>

        {/* Final CTA */}
        <section className="mx-auto max-w-4xl px-4 pb-16 pt-10 text-center sm:px-6 sm:pb-20 sm:pt-14">
          <div className="nb-card bg-[var(--peach-soft)] px-6 py-9 sm:px-10 sm:py-12">
            <DoomBloomDuoScene />

            <h2 className="mt-4 text-2xl font-extrabold tracking-tight sm:text-3xl">
              Got a take worth pricing?
            </h2>
            <p className="mx-auto mt-2 max-w-md text-sm font-medium text-[var(--ink-muted)] sm:text-base">
              Post a thesis for free, pick Doom or Bloom, or stan a topic in under a minute.
            </p>

            <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
              <Link
                href="/thesis"
                className="nb-btn bg-[var(--solar)] px-7 py-3 text-base no-underline hover:bg-[var(--bloom)]"
              >
                <span>Launch App</span>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Link>
              <Link
                href="/rep"
                className="nb-btn bg-[var(--surface)] px-5 py-3 text-sm no-underline hover:bg-[var(--surface-muted)]"
              >
                <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                <span>Trusted Resolvers</span>
              </Link>
            </div>
          </div>
        </section>
      </main>

      {/* Footer */}
      <footer className="border-t-2 border-[#141414]/15 bg-[var(--bg-canvas)]/80 px-4 py-5 text-xs font-semibold text-[var(--ink-muted)] sm:px-6">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-display font-extrabold text-[var(--ink)]">Doblo</span>
            <span aria-hidden="true">·</span>
            <span>Trade nouns, not numbers</span>
            <span aria-hidden="true">·</span>
            <span>Solana Devnet</span>
          </div>

          <nav aria-label="App shortcuts" className="flex flex-wrap items-center gap-4">
            <Link href="/thesis" className="hover:text-[var(--ink)] hover:underline">
              Thesis
            </Link>
            <Link href="/doblo" className="hover:text-[var(--ink)] hover:underline">
              Doblo
            </Link>
            <Link href="/stan" className="hover:text-[var(--ink)] hover:underline">
              Stan
            </Link>
            <Link href="/positions" className="hover:text-[var(--ink)] hover:underline">
              Portfolio
            </Link>
          </nav>
        </div>
      </footer>
    </div>
  );
}
