'use client';

import {
  ArrowRight,
  CheckCircle2,
  Flame,
  HeartHandshake,
  MessageSquareText,
  ShieldCheck,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import {
  AgentAvatar,
  BloomMascot,
  BrandDuoAvatar,
  DaisyDoodle,
  DoomBloomDuoScene,
  DoomMascot,
} from '@/components/Mascots';

type PreviewSide = 'ape' | 'fade';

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

const MODES = [
  {
    id: 'thesis',
    badge: 'Free to post',
    badgeBg: 'bg-[var(--solar)]',
    cardBg: 'bg-[var(--surface)]',
    href: '/thesis',
    cta: 'Post a thesis',
    title: 'Write what you think.',
    body: 'Say what you expect in plain English. Doblo matches your take to live markets and puts the opposing view right beside it.',
    icon: MessageSquareText,
    iconBg: 'bg-[var(--solar)]',
  },
  {
    id: 'doblo',
    badge: 'Quick call',
    badgeBg: 'bg-[var(--bloom)]',
    cardBg: 'bg-[var(--surface)]',
    href: '/doblo',
    cta: 'Pick Doom or Bloom',
    title: 'Tap a topic, take a side.',
    body: 'Skip the blank page. Choose a live topic, pick Doom or Bloom, set your stake, and confirm once in your wallet.',
    icon: Flame,
    iconBg: 'bg-[var(--bloom)]',
  },
  {
    id: 'stan',
    badge: 'Earn 1% fees',
    badgeBg: 'bg-[var(--pink)]',
    cardBg: 'bg-[var(--surface)]',
    href: '/stan',
    cta: 'Stan a topic',
    title: 'Back the whole conversation.',
    body: 'Rather not guess a direction? Supply USDC to a topic pool, earn 1% on every trade, and auto-rotate into new markets.',
    icon: HeartHandshake,
    iconBg: 'bg-[var(--pink)]',
  },
] as const;

const SPECIALISTS = [
  {
    role: 'scout' as const,
    name: 'Bloomer',
    job: 'Finds the markets',
    cardBg: 'bg-[var(--bloom-soft)]',
    detail: 'Reads your take, pulls active prediction markets, and drafts custom pools if none exist.',
  },
  {
    role: 'critic' as const,
    name: 'Doomer',
    job: 'Writes the counter-take',
    cardBg: 'bg-[var(--solar-soft)]',
    detail: 'Checks for flipped odds or weak assumptions, then states the strongest case against you.',
  },
  {
    role: 'trader' as const,
    name: 'Zoomer',
    job: 'Packs one transaction',
    cardBg: 'bg-[var(--sky-soft)]',
    detail: 'Routes every leg into a single Solana transaction so you only approve once.',
  },
  {
    role: 'warden' as const,
    name: 'Boomer',
    job: 'Seeds & settles',
    cardBg: 'bg-[var(--lilac-soft)]',
    detail: 'Seeds pool liquidity and resolves finished markets through ranked resolvers.',
  },
] as const;

const GUARANTEES = [
  {
    title: 'Non-custodial wallet',
    body: 'Connect Phantom or Solflare. Posting a thesis is free, and funds stay in your wallet until you trade.',
  },
  {
    title: 'Both sides on every card',
    body: 'Every thesis shows its market legs and counter-take up front, so you can APE with it or FADE against it.',
  },
  {
    title: 'Live on Solana Devnet',
    body: 'Grab free test USDC from the in-app faucet and try every flow without risking real funds.',
  },
] as const;

export function LandingView() {
  const [previewSide, setPreviewSide] = useState<PreviewSide>('ape');
  const isApe = previewSide === 'ape';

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
              href="#how-it-works"
              className="hidden text-sm font-bold text-[var(--ink-muted)] no-underline hover:text-[var(--ink)] sm:inline-block"
            >
              How it works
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
                <span>Write a take. Pick </span>
                <span className="nb-sticker-word mx-0.5 -rotate-2 bg-[var(--doom)] text-[var(--ink)]">
                  Doom
                </span>
                <span> or </span>
                <span className="nb-sticker-word mx-0.5 rotate-1 bg-[var(--bloom)] text-[var(--ink)]">
                  Bloom
                </span>
                <span>.</span>
              </h1>

              <p className="max-w-xl text-base font-medium leading-relaxed text-[var(--ink-muted)] sm:text-lg">
                Say what you think happens next, or pick a topic in two taps. Doblo pairs your view
                with live prediction markets, writes the counter-take beside it, and lets anyone
                back you or bet against you in one click.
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
                  href="#how-it-works"
                  className="nb-btn bg-[var(--surface)] px-5 py-3 text-sm no-underline hover:bg-[var(--surface-muted)]"
                >
                  See how it works
                </a>
              </div>
            </div>

            {/* Interactive Thesis Specimen Card */}
            <div className="nb-enter lg:col-span-6">
              <div className="nb-card bg-[var(--surface)] p-5 sm:p-6">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b-2 border-[#141414]/12 pb-3.5">
                  <div className="flex items-center gap-2">
                    {isApe ? (
                      <DoomMascot variant="badge" className="h-8 w-8 shrink-0" />
                    ) : (
                      <BloomMascot variant="badge" className="h-8 w-8 shrink-0" />
                    )}
                    <div>
                      <div className="font-display text-xs font-extrabold uppercase tracking-wider text-[var(--ink-muted)]">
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
                <ul role="list" className="mt-4 space-y-2">
                  {PREVIEW_LEGS.map((leg) => {
                    const side = isApe ? leg.apeSide : leg.fadeSide;
                    const odds = isApe ? leg.apeOdds : leg.fadeOdds;
                    return (
                      <li
                        key={leg.question}
                        className="flex items-center justify-between gap-3 rounded-2xl border-2 border-[#141414] bg-[var(--bg-canvas)]/70 px-3.5 py-2.5 text-sm"
                      >
                        <span className="min-w-0 flex-1 font-bold text-[var(--ink)]">
                          {leg.question}
                        </span>
                        <span className="flex shrink-0 items-center gap-2 font-mono text-xs font-extrabold tabular-nums">
                          <span
                            className={`rounded-full border-[1.5px] border-[#141414] px-2.5 py-0.5 ${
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
                  <div className="flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wider text-[var(--ink-muted)]">
                    <AgentAvatar role="critic" className="h-5 w-5 shrink-0" />
                    <span>Doomer counter-take</span>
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

        {/* Three Ways to Play */}
        <section
          id="ways-to-play"
          className="mx-auto max-w-6xl px-4 py-10 sm:px-6 sm:py-14"
        >
          <div className="max-w-xl">
            <h2 className="text-2xl font-extrabold tracking-tight sm:text-3xl">
              Three ways to play a view
            </h2>
            <p className="mt-2 text-sm font-medium text-[var(--ink-muted)] sm:text-base">
              Write a full thesis, make a quick directional call, or back a topic pool for fees.
            </p>
          </div>

          <ul role="list" className="mt-6 grid grid-cols-1 gap-5 md:grid-cols-3">
            {MODES.map((mode) => {
              const Icon = mode.icon;
              return (
                <li key={mode.id} className="nb-reveal flex">
                  <article
                    className={`nb-card flex w-full flex-col justify-between p-5 sm:p-6 ${mode.cardBg}`}
                  >
                    <div>
                      <div className="flex items-center justify-between gap-3">
                        <span
                          className={`flex h-10 w-10 items-center justify-center rounded-2xl border-2 border-[#141414] shadow-[2px_2px_0_#141414] ${mode.iconBg}`}
                        >
                          <Icon className="h-5 w-5 text-[var(--ink)]" aria-hidden="true" />
                        </span>
                        <span className={`nb-badge ${mode.badgeBg}`}>{mode.badge}</span>
                      </div>

                      <h3 className="mt-4 text-lg font-extrabold tracking-tight sm:text-xl">
                        {mode.title}
                      </h3>
                      <p className="mt-2 text-sm font-medium leading-relaxed text-[var(--ink-muted)]">
                        {mode.body}
                      </p>
                    </div>

                    <div className="mt-5 pt-2">
                      <Link
                        href={mode.href}
                        className="inline-flex items-center gap-1.5 font-display text-sm font-extrabold text-[var(--ink)] underline decoration-2 underline-offset-4 hover:opacity-75"
                      >
                        <span>{mode.cta}</span>
                        <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                      </Link>
                    </div>
                  </article>
                </li>
              );
            })}
          </ul>
        </section>

        {/* How It Works: The 4 Specialists */}
        <section
          id="how-it-works"
          className="mx-auto max-w-6xl px-4 py-10 sm:px-6 sm:py-14"
        >
          <div className="max-w-xl">
            <h2 className="text-2xl font-extrabold tracking-tight sm:text-3xl">
              Four specialists check every trade
            </h2>
            <p className="mt-2 text-sm font-medium text-[var(--ink-muted)] sm:text-base">
              Before you sign, a four-step pipeline finds the markets, tests the logic, and bundles
              the transaction.
            </p>
          </div>

          <ol className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {SPECIALISTS.map((agent, index) => (
              <li key={agent.role} className="nb-reveal flex">
                <div
                  className={`nb-card-sm flex w-full flex-col justify-between p-4 sm:p-5 ${agent.cardBg}`}
                >
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <AgentAvatar role={agent.role} className="h-11 w-11 shrink-0" />
                      <span className="nb-badge bg-[var(--surface)] font-mono">0{index + 1}</span>
                    </div>
                    <h3 className="mt-3.5 text-base font-extrabold tracking-tight">
                      {agent.name}
                    </h3>
                    <p className="text-xs font-extrabold uppercase tracking-wider text-[var(--ink-muted)]">
                      {agent.job}
                    </p>
                    <p className="mt-2 text-sm font-medium leading-relaxed text-[var(--ink)]/85">
                      {agent.detail}
                    </p>
                  </div>
                </div>
              </li>
            ))}
          </ol>
        </section>

        {/* Simple Guarantees */}
        <section aria-label="What to expect" className="mx-auto max-w-6xl px-4 py-6 sm:px-6">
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
          <div className="flex items-center gap-2">
            <span className="font-display font-extrabold text-[var(--ink)]">Doblo</span>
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
