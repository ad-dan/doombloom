'use client';

import {
  PREDICT_DEVNET_USDC_MINT,
  PREDICT_PM_AMM_PROGRAM_ID,
  PREDICT_SWAP_FEE_BPS,
} from '@doomorbloom/shared';
import {
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  Check,
  Coins,
  Copy,
  Flame,
  HeartHandshake,
  Layers,
  MessageSquareText,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Wallet,
} from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import {
  AgentAvatar,
  BrandDuoAvatar,
  DaisyDoodle,
  SharedPoolDoodle,
  ThesisBubbleDoodle,
  TopicSproutDoodle,
} from '@/components/Mascots';
import { solanaExplorerAddressUrl } from '@/lib/format';

const SECTIONS = [
  { id: 'overview', label: 'Overview' },
  { id: 'getting-started', label: 'Getting Started' },
  { id: 'ways-to-play', label: 'Ways to Play' },
  { id: 'agents', label: 'The 4 Agents' },
  { id: 'pm-amm', label: 'How pm-AMM Works' },
  { id: 'reference', label: 'Basics & Devnet' },
] as const;

const AGENTS = [
  {
    role: 'scout' as const,
    name: 'Bloomer',
    title: 'Scout',
    accentBg: 'bg-[var(--bloom-soft)]',
    badgeBg: 'bg-[var(--bloom)]',
    step: '01 · Match',
    summary:
      'Turns your plain-English take or topic into a weighted 2–4 leg market basket sourced from Polymarket, Kalshi, Jupiter Predict, or custom Solana pools.',
  },
  {
    role: 'critic' as const,
    name: 'Doomer',
    title: 'Critic',
    accentBg: 'bg-[var(--doom-soft)]',
    badgeBg: 'bg-[var(--doom)]',
    step: '02 · Sanity-Check',
    summary:
      'Audits every leg to make sure YES/NO directions actually match your thesis, flags risky expiry dates, and writes the opposing Counter-Take.',
  },
  {
    role: 'trader' as const,
    name: 'Zoomer',
    title: 'Trader',
    accentBg: 'bg-[var(--sky-soft)]',
    badgeBg: 'bg-[var(--sky)]',
    step: '03 · Execute',
    summary:
      'Quotes each leg against Devnet pm-AMM pools and executes the whole basket atomically from your Doblo balance—no per-trade wallet popups.',
  },
  {
    role: 'warden' as const,
    name: 'Boomer',
    title: 'Warden',
    accentBg: 'bg-[var(--peach-soft)]',
    badgeBg: 'bg-[var(--peach)]',
    step: '04 · Settle',
    summary:
      'Seeds missing Devnet pools, watches market resolutions, auto-credits settled winnings to your balance, and tracks resolver reliability scores.',
  },
] as const;

function CopyAddressRow({
  label,
  address,
  description,
}: {
  label: string;
  address: string;
  description: string;
}) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(address);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard failures in restricted contexts
    }
  };

  return (
    <div className="nb-card-inset flex flex-col gap-2 p-3.5 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <div className="text-xs font-extrabold uppercase tracking-wider text-[var(--ink-muted)]">
          {label}
        </div>
        <div className="mt-0.5 truncate font-mono text-xs font-bold text-[var(--ink)] sm:text-sm">
          {address}
        </div>
        <p className="mt-0.5 text-xs font-medium text-[var(--ink-muted)]">{description}</p>
      </div>

      <div className="flex shrink-0 items-center gap-2">
        <button
          type="button"
          onClick={() => void handleCopy()}
          className="nb-pill-chip bg-[var(--surface)] hover:bg-[var(--solar-soft)]"
          aria-label={`Copy ${label}`}
        >
          {copied ? (
            <>
              <Check className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
              <span>Copied</span>
            </>
          ) : (
            <>
              <Copy className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Copy</span>
            </>
          )}
        </button>

        <a
          href={solanaExplorerAddressUrl(address)}
          target="_blank"
          rel="noopener noreferrer"
          className="nb-pill-chip bg-[var(--surface)] no-underline hover:bg-[var(--sky-soft)]"
        >
          <span>Explorer</span>
          <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
        </a>
      </div>
    </div>
  );
}

export function DocsView() {
  const curveFeePercent = (PREDICT_SWAP_FEE_BPS / 100).toFixed(0);

  return (
    <div className="nb-enter space-y-6 pb-8">
      {/* Header Banner */}
      <section
        id="overview"
        className="nb-card scroll-mt-24 bg-[var(--surface)] p-5 sm:p-7"
      >
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="max-w-2xl space-y-3">
            <div className="inline-flex flex-wrap items-center gap-2">
              <span className="nb-badge bg-[var(--solar)]">
                <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Doblo Docs</span>
              </span>
              <span className="nb-badge bg-[var(--surface-muted)]">Solana Devnet</span>
            </div>

            <h1 className="text-2xl font-extrabold tracking-tight sm:text-4xl">
              Trade nouns, not numbers.
            </h1>

            <p className="text-sm font-medium leading-relaxed text-[var(--ink-muted)] sm:text-base">
              Prediction markets are great at pricing the future, but terrible at letting you trade
              a simple idea. Usually you have to hunt across tabs, decode awkward contract wording,
              and sign half a dozen transactions just to express one opinion.
            </p>
            <p className="text-sm font-medium leading-relaxed text-[var(--ink-muted)] sm:text-base">
              <strong className="font-extrabold text-[var(--ink)]">Doblo</strong> flips that around.
              You bring a take, a topic, or a vibe—<strong className="font-extrabold text-[var(--ink)]">Doom</strong>{' '}
              (bearish) or <strong className="font-extrabold text-[var(--ink)]">Bloom</strong>{' '}
              (bullish)—and a small team of agents maps it to real markets, checks the polarity, and
              executes every leg in one click from a single Devnet balance.
            </p>
          </div>

          <div className="hidden items-center gap-2 sm:flex" aria-hidden="true">
            <BrandDuoAvatar className="h-16 w-16" />
            <DaisyDoodle className="h-6 w-6" />
          </div>
        </div>

        {/* Quick-Jump Section Nav */}
        <nav
          aria-label="Documentation sections"
          className="mt-5 flex gap-2 overflow-x-auto border-t-2 border-[var(--border-subtle)] pt-4 pb-1"
        >
          {SECTIONS.map((section) => (
            <a
              key={section.id}
              href={`#${section.id}`}
              className="nb-pill-chip flex-none bg-[var(--surface-muted)]/70 no-underline hover:bg-[var(--solar-soft)]"
            >
              {section.label}
            </a>
          ))}
        </nav>
      </section>

      {/* Getting Started */}
      <section id="getting-started" className="scroll-mt-24 space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 className="text-xl font-extrabold tracking-tight sm:text-2xl">
              Getting Started (Risk-Free)
            </h2>
            <p className="text-sm font-medium text-[var(--ink-muted)]">
              Everything runs on Solana Devnet with free Test USDC—no real money required.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3.5 md:grid-cols-3">
          <div className="nb-card-sm flex flex-col gap-2.5 bg-[var(--surface)] p-4">
            <div className="flex items-center justify-between">
              <span className="nb-badge bg-[var(--solar)]">Step 1</span>
              <Wallet className="h-4 w-4 text-[var(--ink-muted)]" aria-hidden="true" />
            </div>
            <h3 className="text-base font-extrabold">Connect & sign once</h3>
            <p className="text-sm font-medium text-[var(--ink-muted)]">
              Connect Phantom, Solflare, or use the <strong className="text-[var(--ink)]">Instant Demo Wallet</strong>{' '}
              if you just want to try the app right away. A single free{' '}
              <code className="rounded bg-[var(--surface-muted)] px-1 py-0.5 text-xs">signMessage</code>{' '}
              proves ownership of your wallet.
            </p>
          </div>

          <div className="nb-card-sm flex flex-col gap-2.5 bg-[var(--surface)] p-4">
            <div className="flex items-center justify-between">
              <span className="nb-badge bg-[var(--bloom)]">Step 2</span>
              <Coins className="h-4 w-4 text-[var(--ink-muted)]" aria-hidden="true" />
            </div>
            <h3 className="text-base font-extrabold">Claim $25 Test USDC</h3>
            <p className="text-sm font-medium text-[var(--ink-muted)]">
              Open your <strong className="text-[var(--ink)]">Doblo Account</strong> modal and hit{' '}
              <strong className="text-[var(--ink)]">Get $25</strong> (or deposit Devnet Test USDC
              from your wallet). That funds your unified Doblo balance.
            </p>
          </div>

          <div className="nb-card-sm flex flex-col gap-2.5 bg-[var(--surface)] p-4">
            <div className="flex items-center justify-between">
              <span className="nb-badge bg-[var(--sky)]">Step 3</span>
              <Sparkles className="h-4 w-4 text-[var(--ink-muted)]" aria-hidden="true" />
            </div>
            <h3 className="text-base font-extrabold">Trade in 1 click, exit anytime</h3>
            <p className="text-sm font-medium text-[var(--ink-muted)]">
              Every basket trade, early exit, Stan LP deposit, and settled payout updates your
              Doblo balance atomically without per-trade wallet popups. Withdraw back to your
              Solana wallet whenever you like.
            </p>
          </div>
        </div>
      </section>

      {/* Three Ways to Play */}
      <section id="ways-to-play" className="scroll-mt-24 space-y-3">
        <div>
          <h2 className="text-xl font-extrabold tracking-tight sm:text-2xl">Three Ways to Play</h2>
          <p className="text-sm font-medium text-[var(--ink-muted)]">
            Pick the mode that matches how much you want to say—from a full thesis to pure fee yield.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          {/* Thesis */}
          <article className="nb-card flex flex-col justify-between gap-4 bg-[var(--surface)] p-5">
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="nb-badge bg-[var(--solar)]">
                  <MessageSquareText className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Thesis</span>
                </span>
                <ThesisBubbleDoodle className="h-9 w-9 shrink-0" />
              </div>

              <h3 className="text-lg font-extrabold">Post a take, let the crowd APE or FADE</h3>

              <p className="text-sm font-medium text-[var(--ink-muted)]">
                Write what you think will happen in plain English—posting is completely free and
                needs zero gas.
              </p>

              <ul className="space-y-1.5 text-sm font-medium text-[var(--ink-muted)]">
                <li className="flex items-start gap-2">
                  <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--ink)]" />
                  <span>Agents turn your take into a 2–4 leg market basket.</span>
                </li>
                <li className="flex items-start gap-2">
                  <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--ink)]" />
                  <span>Doomer automatically writes a Counter-Take right underneath.</span>
                </li>
                <li className="flex items-start gap-2">
                  <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--ink)]" />
                  <span>
                    Anyone can <strong className="text-[var(--ink)]">APE</strong> (back your basket)
                    or <strong className="text-[var(--ink)]">FADE</strong> (flip every leg{' '}
                    <code className="rounded bg-[var(--surface-muted)] px-1 text-xs">YES ↔ NO</code>)
                    in one click.
                  </span>
                </li>
              </ul>
            </div>

            <Link
              href="/thesis"
              className="nb-btn justify-center bg-[var(--solar)] px-4 py-2 text-sm no-underline hover:bg-[var(--solar-soft)]"
            >
              <span>Open Thesis</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
          </article>

          {/* Doblo */}
          <article className="nb-card flex flex-col justify-between gap-4 bg-[var(--surface)] p-5">
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="nb-badge bg-[var(--bloom)]">
                  <Flame className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Doblo</span>
                </span>
                <BrandDuoAvatar className="h-9 w-9 shrink-0" />
              </div>

              <h3 className="text-lg font-extrabold">Quick Doom or Bloom on a topic</h3>

              <p className="text-sm font-medium text-[var(--ink-muted)]">
                Skip the write-up when you already have a gut call on a trending topic.
              </p>

              <ul className="space-y-1.5 text-sm font-medium text-[var(--ink-muted)]">
                <li className="flex items-start gap-2">
                  <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--ink)]" />
                  <span>Pick a topic (or type your own).</span>
                </li>
                <li className="flex items-start gap-2">
                  <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--ink)]" />
                  <span>
                    Choose <strong className="text-[var(--ink)]">Doom</strong> (bearish) or{' '}
                    <strong className="text-[var(--ink)]">Bloom</strong> (bullish) and a{' '}
                    <strong className="text-[var(--ink)]">$2–$25</strong> stake.
                  </span>
                </li>
                <li className="flex items-start gap-2">
                  <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--ink)]" />
                  <span>Preview the matched legs and execute instantly from your balance.</span>
                </li>
              </ul>
            </div>

            <Link
              href="/doblo"
              className="nb-btn justify-center bg-[var(--bloom)] px-4 py-2 text-sm no-underline hover:bg-[var(--bloom-soft)]"
            >
              <span>Open Doblo</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
          </article>

          {/* Stan */}
          <article className="nb-card flex flex-col justify-between gap-4 bg-[var(--surface)] p-5">
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="nb-badge bg-[var(--pink)]">
                  <HeartHandshake className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Stan</span>
                </span>
                <TopicSproutDoodle className="h-9 w-9 shrink-0" />
              </div>

              <h3 className="text-lg font-extrabold">Earn trading fees without picking a side</h3>

              <p className="text-sm font-medium text-[var(--ink-muted)]">
                Think a topic will get lots of debate, but don&apos;t want to guess YES or NO? Back
                the liquidity behind it instead.
              </p>

              <ul className="space-y-1.5 text-sm font-medium text-[var(--ink-muted)]">
                <li className="flex items-start gap-2">
                  <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--ink)]" />
                  <span>Allocate $2–$25 USDC into an entire topic.</span>
                </li>
                <li className="flex items-start gap-2">
                  <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--ink)]" />
                  <span>
                    Spread across active pools for that topic and earn{' '}
                    <strong className="text-[var(--ink)]">1% fees</strong> on swaps.
                  </span>
                </li>
                <li className="flex items-start gap-2">
                  <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--ink)]" />
                  <span>Auto-rotates out of expiring or heavily skewed pools into fresh ones.</span>
                </li>
              </ul>
            </div>

            <Link
              href="/stan"
              className="nb-btn justify-center bg-[var(--pink)] px-4 py-2 text-sm no-underline hover:bg-[var(--pink-soft)]"
            >
              <span>Open Stan</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
          </article>
        </div>
      </section>

      {/* Meet the 4 Agents */}
      <section id="agents" className="scroll-mt-24 space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="text-xl font-extrabold tracking-tight sm:text-2xl">
              Meet the 4 Agents
            </h2>
            <p className="text-sm font-medium text-[var(--ink-muted)]">
              Every trade moves through four specialized agents—watch them work live on{' '}
              <Link href="/agents" className="font-bold text-[var(--ink)] underline">
                Activity
              </Link>
              .
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
          {AGENTS.map((agent) => (
            <div
              key={agent.role}
              className="nb-card-sm flex items-start gap-3.5 bg-[var(--surface)] p-4"
            >
              <div
                className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border-2 border-[var(--border)] ${agent.accentBg}`}
              >
                <AgentAvatar role={agent.role} className="h-10 w-10" />
              </div>

              <div className="min-w-0 flex-1 space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-base font-extrabold">{agent.name}</h3>
                  <span className={`nb-badge ${agent.badgeBg} text-[11px]`}>{agent.title}</span>
                  <span className="font-mono text-[11px] font-bold text-[var(--ink-muted)]">
                    {agent.step}
                  </span>
                </div>
                <p className="text-sm font-medium leading-relaxed text-[var(--ink-muted)]">
                  {agent.summary}
                </p>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Under the Hood: pm-AMM & Mechanics */}
      <section id="pm-amm" className="scroll-mt-24 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-xl font-extrabold tracking-tight sm:text-2xl">
              How <code className="font-mono">pm-AMM</code> Works Under the Hood
            </h2>
            <p className="text-sm font-medium text-[var(--ink-muted)]">
              The market math that powers every basket trade, counter-trade, and Stan LP position.
            </p>
          </div>
        </div>

        {/* Shared Pool Highlight */}
        <div className="nb-card bg-[var(--surface)] p-5 sm:p-6">
          <div className="grid grid-cols-1 items-center gap-5 md:grid-cols-12">
            <div className="space-y-3 md:col-span-8">
              <span className="nb-badge bg-[var(--lilac)]">
                <Layers className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Shared Liquidity</span>
              </span>
              <h3 className="text-lg font-extrabold sm:text-xl">
                Disagreement deepens the pool instead of splitting it
              </h3>
              <p className="text-sm font-medium leading-relaxed text-[var(--ink-muted)]">
                Every flow on Doblo—Thesis, quick Doom/Bloom, and Stan—routes into the same Solana
                Devnet <code className="rounded bg-[var(--surface-muted)] px-1 text-xs">pm-AMM</code>{' '}
                pools. When one trader posts a thesis and <strong className="text-[var(--ink)]">APEs</strong>{' '}
                it, and another trader <strong className="text-[var(--ink)]">FADEs</strong> it, both
                trades hit the exact same pools from opposite sides. That keeps odds responsive and
                generates real swap fees for Stan LPs.
              </p>
            </div>
            <div className="flex justify-center md:col-span-4" aria-hidden="true">
              <SharedPoolDoodle className="h-28 w-44" />
            </div>
          </div>
        </div>

        {/* 3 Core Mechanics */}
        <div className="grid grid-cols-1 gap-3.5 md:grid-cols-3">
          <div className="nb-card-sm space-y-2.5 bg-[var(--surface)] p-4">
            <span className="nb-badge bg-[var(--sky-soft)]">Gaussian Invariant</span>
            <h3 className="text-base font-extrabold">Built for $0–$1 outcomes</h3>
            <p className="text-sm font-medium leading-relaxed text-[var(--ink-muted)]">
              Standard AMMs (like Uniswap&apos;s <code className="font-mono text-xs">x · y = k</code>)
              are built for tokens that can go to infinity. Prediction shares always settle at{' '}
              <strong className="text-[var(--ink)]">$0</strong> or{' '}
              <strong className="text-[var(--ink)]">$1</strong>. Doblo uses Paradigm&apos;s{' '}
              <strong className="text-[var(--ink)]">pm-AMM</strong> Gaussian curve, which
              concentrates pricing precision where odds actually move so slippage stays tight around
              50/50 and behaves smoothly near 1¢ or 99¢.
            </p>
          </div>

          <div className="nb-card-sm space-y-2.5 bg-[var(--surface)] p-4">
            <span className="nb-badge bg-[var(--solar-soft)]">Dynamic Decay</span>
            <h3 className="text-base font-extrabold">Protects LPs near expiry</h3>
            <p className="text-sm font-medium leading-relaxed text-[var(--ink-muted)]">
              In binary markets, liquidity providers usually get hurt right before settlement when
              the outcome becomes obvious. <code className="font-mono text-xs">pm-AMM</code>{' '}
              automatically scales down effective liquidity as a market approaches expiry, reducing
              toxic last-minute arbitrage against LPs.
            </p>
          </div>

          <div className="nb-card-sm space-y-2.5 bg-[var(--surface)] p-4">
            <div className="flex items-center justify-between gap-2">
              <span className="nb-badge bg-[var(--pink-soft)]">Stan Auto-Rotation</span>
              <RefreshCw className="h-4 w-4 text-[var(--ink-muted)]" aria-hidden="true" />
            </div>
            <h3 className="text-base font-extrabold">Fresh pools, hands-free</h3>
            <p className="text-sm font-medium leading-relaxed text-[var(--ink-muted)]">
              On top of dynamic decay, Stan continuously watches your topic&apos;s pools. When a
              market gets close to expiry or hits extreme odds, Stan rotates your liquidity out and
              redeploys it into fresher, actively traded pools on that topic.
            </p>
          </div>
        </div>

        {/* Account & Settlement Strip */}
        <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2">
          <div className="nb-card-sm space-y-2 bg-[var(--surface)] p-4">
            <div className="flex items-center gap-2">
              <Wallet className="h-4 w-4 text-[var(--ink)]" aria-hidden="true" />
              <h3 className="text-base font-extrabold">Unified Doblo Balance</h3>
            </div>
            <p className="text-sm font-medium leading-relaxed text-[var(--ink-muted)]">
              Because a single thesis can span 2–4 markets at once, signing a separate wallet prompt
              for every leg would be painful. Your Doblo deposit balance lets Zoomer bundle all legs
              atomically—and lets you sell positions early or withdraw Test USDC back to your wallet
              anytime.
            </p>
          </div>

          <div className="nb-card-sm space-y-2 bg-[var(--surface)] p-4">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-[var(--ink)]" aria-hidden="true" />
              <h3 className="text-base font-extrabold">Automatic Settlement & Resolvers</h3>
            </div>
            <p className="text-sm font-medium leading-relaxed text-[var(--ink-muted)]">
              When a market resolves, winning shares redeem for $1 Test USDC and Boomer auto-credits
              your Doblo balance. Every market&apos;s resolution source is tracked publicly on the{' '}
              <Link href="/rep" className="font-bold text-[var(--ink)] underline">
                Resolvers
              </Link>{' '}
              leaderboard so you can see who settles markets cleanly.
            </p>
          </div>
        </div>
      </section>

      {/* Basics & Devnet Reference */}
      <section id="reference" className="scroll-mt-24 space-y-3">
        <div>
          <h2 className="text-xl font-extrabold tracking-tight sm:text-2xl">
            Basics & Devnet Reference
          </h2>
          <p className="text-sm font-medium text-[var(--ink-muted)]">
            Key numbers and on-chain Devnet addresses if you want to verify transactions on Solana
            Explorer.
          </p>
        </div>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="nb-card-sm bg-[var(--surface)] p-3.5">
            <div className="text-[11px] font-extrabold uppercase tracking-wider text-[var(--ink-muted)]">
              Network
            </div>
            <div className="mt-1 font-display text-lg font-extrabold">Solana Devnet</div>
            <div className="text-xs font-medium text-[var(--ink-muted)]">Free Test USDC</div>
          </div>

          <div className="nb-card-sm bg-[var(--surface)] p-3.5">
            <div className="text-[11px] font-extrabold uppercase tracking-wider text-[var(--ink-muted)]">
              Stake Bounds
            </div>
            <div className="mt-1 font-display text-lg font-extrabold tabular-nums">$2 – $25</div>
            <div className="text-xs font-medium text-[var(--ink-muted)]">Per trade or Stan</div>
          </div>

          <div className="nb-card-sm bg-[var(--surface)] p-3.5">
            <div className="text-[11px] font-extrabold uppercase tracking-wider text-[var(--ink-muted)]">
              Swap Fees
            </div>
            <div className="mt-1 font-display text-lg font-extrabold tabular-nums">
              {curveFeePercent}% curve
            </div>
            <div className="text-xs font-medium text-[var(--ink-muted)]">
              USDC leg · YES↔NO free
            </div>
          </div>

          <div className="nb-card-sm bg-[var(--surface)] p-3.5">
            <div className="text-[11px] font-extrabold uppercase tracking-wider text-[var(--ink-muted)]">
              Stan LP Yield
            </div>
            <div className="mt-1 font-display text-lg font-extrabold tabular-nums">1% / swap</div>
            <div className="text-xs font-medium text-[var(--ink-muted)]">Shared across LPs</div>
          </div>
        </div>

        <div className="nb-card space-y-3 bg-[var(--surface)] p-4 sm:p-5">
          <CopyAddressRow
            label="pm-AMM Program"
            address={PREDICT_PM_AMM_PROGRAM_ID}
            description="On-chain Anchor program executing Gaussian prediction market pools on Devnet."
          />
          <CopyAddressRow
            label="Test USDC Mint"
            address={PREDICT_DEVNET_USDC_MINT}
            description="Devnet SPL token used for deposits, trades, Stan LP, and withdrawals."
          />

          <div className="flex flex-wrap items-center justify-between gap-2 border-t-2 border-[var(--border-subtle)] pt-3 text-xs font-semibold text-[var(--ink-muted)]">
            <span>Building an AI agent or want a plain-text summary?</span>
            <a
              href="/llms.txt"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 font-bold text-[var(--ink)] underline"
            >
              <span>Read /llms.txt</span>
              <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
            </a>
          </div>
        </div>
      </section>
    </div>
  );
}
