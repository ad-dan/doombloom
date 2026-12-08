'use client';

import { Layers, Play, RefreshCw, Sparkles, Zap } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { SharedPoolDoodle, TokenIcon, TopicSproutDoodle } from '@/components/Mascots';

type TracerMode = 'bet' | 'stan';

const AGGREGATION_SOURCES = [
  { name: 'Polymarket', tag: 'Global events' },
  { name: 'Kalshi', tag: 'Macro & rates' },
  { name: 'Jupiter Predict', tag: 'Solana native' },
  { name: 'Custom Pools', tag: 'When markets are missing' },
] as const;

const ROTATING_MARKETS = [
  'AI Capex Q4',
  'NVDA Margin Beat',
  'Data Center Power',
  'TSMC Wafer Supply',
] as const;

function FlowConnector({
  color,
  boosted,
}: {
  color: string;
  boosted: boolean;
}) {
  return (
    <div className="flex items-center justify-center" aria-hidden="true">
      {/* Vertical animated stream on mobile/tablet */}
      <svg
        viewBox="0 0 24 34"
        fill="none"
        className="h-8 w-6 lg:hidden"
      >
        <path
          d="M12 2V26"
          stroke={color}
          strokeWidth="2.5"
          strokeLinecap="round"
          className={boosted ? 'nb-flow-dash-fast' : 'nb-flow-dash'}
        />
        <path
          d="M6.5 21.5L12 28L17.5 21.5"
          stroke={color}
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>

      {/* Horizontal animated stream on desktop */}
      <svg
        viewBox="0 0 42 24"
        fill="none"
        className="hidden h-6 w-10 lg:block"
      >
        <path
          d="M2 12H34"
          stroke={color}
          strokeWidth="2.5"
          strokeLinecap="round"
          className={boosted ? 'nb-flow-dash-fast' : 'nb-flow-dash'}
        />
        <path
          d="M29 6.5L36.5 12L29 17.5"
          stroke={color}
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </div>
  );
}

export function LandingRoutingSimulator() {
  const [tracerMode, setTracerMode] = useState<TracerMode>('bet');
  const [simStep, setSimStep] = useState<0 | 1 | 2 | 3>(0);
  const [betCount, setBetCount] = useState(0);
  const [poolOneDepth, setPoolOneDepth] = useState(1420);
  const [poolTwoDepth, setPoolTwoDepth] = useState(980);
  const [stanFeesEarned, setStanFeesEarned] = useState(4.2);
  const [rotationIdx, setRotationIdx] = useState(0);
  const [feePopId, setFeePopId] = useState(0);

  const timersRef = useRef<number[]>([]);
  const isBetTrace = tracerMode === 'bet';

  const clearTimers = () => {
    for (const id of timersRef.current) {
      window.clearTimeout(id);
    }
    timersRef.current = [];
  };

  useEffect(() => {
    return () => clearTimers();
  }, []);

  const switchMode = (nextMode: TracerMode) => {
    clearTimers();
    setSimStep(0);
    setTracerMode(nextMode);
  };

  const triggerSimulation = () => {
    clearTimers();
    setSimStep(1);

    const t1 = window.setTimeout(() => {
      setSimStep(2);
      if (isBetTrace) {
        setPoolOneDepth((v) => v + 6);
        setPoolTwoDepth((v) => v + 4);
      } else {
        setStanFeesEarned((v) => Number((v + 0.18).toFixed(2)));
        setFeePopId((id) => id + 1);
      }
    }, 420);

    const t2 = window.setTimeout(() => {
      setSimStep(3);
      if (isBetTrace) {
        setBetCount((c) => c + 1);
        setStanFeesEarned((v) => Number((v + 0.1).toFixed(2)));
        setFeePopId((id) => id + 1);
      } else {
        setRotationIdx((idx) => (idx + 1) % ROTATING_MARKETS.length);
      }
    }, 900);

    const t3 = window.setTimeout(() => {
      setSimStep(0);
    }, 1850);

    timersRef.current = [t1, t2, t3];
  };

  const activeColor = isBetTrace ? '#c4ec6b' : '#ffb5e8';
  const isBoosted = simStep > 0;

  return (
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
              Here is why all three belong in the same app. Most takes touch multiple markets—so
              instead of making you hunt across Polymarket, Kalshi, and Jupiter Predict and sign
              three times, smart agents match your take, check that your YES/NO sides aren&apos;t
              flipped, and pack every leg into one click. Every overlapping bet collides in the
              exact same pool, while Stans supply the depth and earn 1% on the action.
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
              onClick={() => switchMode('bet')}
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
              onClick={() => switchMode('stan')}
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
        <div className="nb-terminal relative mt-7 p-4 sm:p-5">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3 border-b border-[var(--term-border)] pb-3 font-mono text-xs font-bold">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="inline-flex items-center gap-1.5 text-[var(--term-ink-muted)]">
                <span
                  className="h-2 w-2 rounded-full bg-[var(--bloom)]"
                  aria-hidden="true"
                />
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

            <button
              type="button"
              onClick={triggerSimulation}
              disabled={isBoosted}
              className="nb-terminal-btn border-[var(--solar)]/60 bg-[var(--solar)] text-[var(--ink)] hover:bg-[var(--bloom)] disabled:opacity-75"
            >
              {isBoosted ? (
                <>
                  <Zap className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{isBetTrace ? 'Routing $10…' : 'Catching fees…'}</span>
                </>
              ) : (
                <>
                  <Play className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                  <span>{isBetTrace ? 'Simulate a $10 trade' : 'Simulate swap burst'}</span>
                </>
              )}
            </button>
          </div>

          {isBetTrace ? (
            <div className="grid grid-cols-1 items-stretch gap-2 lg:grid-cols-[1.1fr_auto_1.2fr_auto_0.78fr] lg:gap-1.5">
              {/* Step 1: Aggregated Markets */}
              <div
                className={`nb-terminal-row flex flex-col justify-between p-4 transition-colors ${
                  simStep === 1 ? 'border-[var(--sky)] bg-[var(--term-surface-hover)]' : ''
                }`}
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-display text-xs font-extrabold text-[var(--sky)]">
                      1. Your $10 bet splits
                    </span>
                    {simStep === 1 && (
                      <span className="font-mono text-[10px] font-extrabold text-[var(--solar)]">
                        MATCHING…
                      </span>
                    )}
                  </div>
                  <p className="mt-1 text-xs font-medium leading-relaxed text-[var(--term-ink-muted)]">
                    Matches live odds across venues, or spawns a new Solana pool for missing
                    markets.
                  </p>
                </div>

                <ul role="list" className="mt-4 grid grid-cols-2 gap-2">
                  {AGGREGATION_SOURCES.map((src, idx) => (
                    <li
                      key={src.name}
                      className={`rounded-xl border px-3 py-2 transition-colors ${
                        simStep === 1 && idx < 2
                          ? 'border-[var(--sky)] bg-[var(--sky)]/12'
                          : 'border-[var(--term-border)] bg-[var(--term-bg)]'
                      }`}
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

              <FlowConnector color="#85d3ee" boosted={simStep >= 1} />

              {/* Step 2: Shared Pool Collision */}
              <div
                className={`nb-terminal-row relative flex flex-col justify-between p-4 transition-colors ${
                  simStep === 2
                    ? 'border-[var(--solar)] bg-[var(--term-surface-hover)]'
                    : 'border-[var(--solar)]/35'
                }`}
              >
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
                  <div
                    className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs font-bold text-[var(--term-ink)] transition-colors ${
                      simStep === 2
                        ? 'border-[var(--bloom)] bg-[var(--bloom)]/12'
                        : 'border-[var(--term-border)] bg-[var(--term-bg)]'
                    }`}
                  >
                    <span>$6 → Fed cuts twice</span>
                    <span className="shrink-0 rounded-full bg-[var(--bloom)] px-2 py-0.5 font-mono text-[10px] font-extrabold text-[var(--ink)] tabular-nums">
                      YES · ${poolOneDepth.toLocaleString()}
                    </span>
                  </div>
                  <div
                    className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs font-bold text-[var(--term-ink)] transition-colors ${
                      simStep === 2
                        ? 'border-[var(--doom)] bg-[var(--doom)]/12'
                        : 'border-[var(--term-border)] bg-[var(--term-bg)]'
                    }`}
                  >
                    <span>$4 → AI capex cools</span>
                    <span className="shrink-0 rounded-full bg-[var(--doom)] px-2 py-0.5 font-mono text-[10px] font-extrabold text-[var(--ink)] tabular-nums">
                      NO · ${poolTwoDepth.toLocaleString()}
                    </span>
                  </div>
                </div>
              </div>

              <FlowConnector color={activeColor} boosted={simStep >= 2} />

              {/* Step 3: 1-Click Confirmation */}
              <div
                className={`nb-terminal-row relative flex flex-col justify-between p-4 transition-colors ${
                  simStep === 3
                    ? 'border-[var(--bloom)] bg-[var(--term-surface-hover)]'
                    : 'border-[var(--bloom)]/35'
                }`}
              >
                {feePopId > 0 && isBetTrace && (
                  <span
                    key={`bet-fee-${feePopId}`}
                    className="nb-fee-pop pointer-events-none absolute -top-3 right-3 rounded-full border border-[#141414] bg-[var(--pink)] px-2 py-0.5 font-mono text-[10px] font-extrabold text-[var(--ink)]"
                  >
                    +$0.10 → Stans
                  </span>
                )}

                <div>
                  <div className="font-display text-xs font-extrabold text-[var(--bloom)]">
                    3. One tap
                  </div>
                  <p className="mt-1 text-xs font-medium leading-relaxed text-[var(--term-ink-muted)]">
                    All legs pack into one confirmation. 1% goes to Stans.
                  </p>
                </div>

                <div className="mt-4 space-y-2">
                  <div
                    className={`flex items-center justify-between gap-1.5 rounded-xl border px-2.5 py-2 text-[var(--term-ink)] transition-colors ${
                      simStep === 3
                        ? 'border-[var(--bloom)] bg-[var(--bloom)]/15'
                        : 'border-[var(--term-border-strong)] bg-[var(--term-bg)]'
                    }`}
                  >
                    <span className="flex items-center gap-1.5">
                      <TokenIcon symbol="USDC" className="h-4 w-4 shrink-0" />
                      <span className="font-mono text-[11px] font-extrabold">
                        {simStep === 3 ? 'Confirmed!' : '1 Wallet Tx'}
                      </span>
                    </span>
                    {betCount > 0 && (
                      <span className="font-mono text-[10px] font-bold text-[var(--bloom)] tabular-nums">
                        ×{betCount}
                      </span>
                    )}
                  </div>
                </div>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 items-stretch gap-2 lg:grid-cols-[0.95fr_auto_1.22fr_auto_0.85fr] lg:gap-1.5">
              {/* Step 1: Topic Liquidity */}
              <div
                className={`nb-terminal-row flex flex-col justify-between p-4 transition-colors ${
                  simStep === 1 ? 'border-[var(--pink)] bg-[var(--term-surface-hover)]' : ''
                }`}
              >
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
                  <span className="font-mono text-xs font-extrabold text-[var(--pink)]">
                    $10 USDC
                  </span>
                </div>
              </div>

              <FlowConnector color="#ffb5e8" boosted={simStep >= 1} />

              {/* Step 2: Earns From Every Angle */}
              <div
                className={`nb-terminal-row relative flex flex-col justify-between p-4 transition-colors ${
                  simStep === 2
                    ? 'border-[var(--pink)] bg-[var(--term-surface-hover)]'
                    : 'border-[var(--pink)]/35'
                }`}
              >
                {feePopId > 0 && !isBetTrace && (
                  <span
                    key={`stan-fee-${feePopId}`}
                    className="nb-fee-pop pointer-events-none absolute -top-3 right-4 rounded-full border border-[#141414] bg-[var(--bloom)] px-2.5 py-0.5 font-mono text-[10px] font-extrabold text-[var(--ink)]"
                  >
                    +$0.18 fee earned
                  </span>
                )}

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
                  <div
                    className={`rounded-xl border px-3 py-2 text-xs font-bold transition-colors ${
                      simStep === 2
                        ? 'border-[var(--bloom)] bg-[var(--bloom)]/12'
                        : 'border-[var(--term-border)] bg-[var(--term-bg)]'
                    }`}
                  >
                    <div className="text-[10px] font-semibold text-[var(--term-ink-muted)]">
                      Thesis flow
                    </div>
                    <div className="font-mono text-xs font-extrabold text-[var(--bloom)]">
                      APE + FADE → 1%
                    </div>
                  </div>
                  <div
                    className={`rounded-xl border px-3 py-2 text-xs font-bold transition-colors ${
                      simStep === 2
                        ? 'border-[var(--solar)] bg-[var(--solar)]/12'
                        : 'border-[var(--term-border)] bg-[var(--term-bg)]'
                    }`}
                  >
                    <div className="text-[10px] font-semibold text-[var(--term-ink-muted)]">
                      Accrued fees
                    </div>
                    <div className="font-mono text-xs font-extrabold text-[var(--solar)] tabular-nums">
                      ${stanFeesEarned.toFixed(2)} USDC
                    </div>
                  </div>
                </div>
              </div>

              <FlowConnector color="#b9a3fe" boosted={simStep >= 2} />

              {/* Step 3: Expiry Protection & Auto-Rotate */}
              <div
                className={`nb-terminal-row flex flex-col justify-between p-4 transition-colors ${
                  simStep === 3
                    ? 'border-[var(--lilac)] bg-[var(--term-surface-hover)]'
                    : 'border-[var(--lilac)]/35'
                }`}
              >
                <div>
                  <div className="font-display text-xs font-extrabold text-[var(--lilac)]">
                    3. Auto-rotates
                  </div>
                  <p className="mt-1 text-xs font-medium leading-relaxed text-[var(--term-ink-muted)]">
                    Tightens near expiry and rolls into fresh pools automatically.
                  </p>
                </div>

                <div className="mt-4 flex items-center gap-2 rounded-xl border border-[var(--term-border-strong)] bg-[var(--term-bg)] px-3 py-2 text-[var(--term-ink)]">
                  <RefreshCw
                    className={`h-4 w-4 shrink-0 text-[var(--lilac)] ${
                      simStep === 3 ? 'animate-spin' : ''
                    }`}
                    aria-hidden="true"
                  />
                  <span className="truncate font-mono text-[11px] font-extrabold">
                    {ROTATING_MARKETS[rotationIdx]}
                  </span>
                </div>
              </div>
            </div>
          )}

          {/* Subtle status line */}
          <div
            aria-live="polite"
            className="mt-3.5 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--term-border)] pt-3 font-mono text-[11px] text-[var(--term-ink-muted)]"
          >
            <span className="inline-flex items-center gap-1.5">
              <Sparkles className="h-3.5 w-3.5 text-[var(--solar)]" aria-hidden="true" />
              {simStep === 0 && (
                <span>
                  {isBetTrace
                    ? 'Hit Simulate to watch a $10 multi-leg bet collide in the shared pool.'
                    : 'Hit Simulate to watch live swaps pay 1% fees and auto-rotate.'}
                </span>
              )}
              {simStep === 1 && (
                <span className="text-[var(--term-ink)]">
                  {isBetTrace
                    ? 'Step 1: Scanning venues & building optimal split ($6 + $4)…'
                    : 'Step 1: Deploying $10 USDC across active AI & Chips pools…'}
                </span>
              )}
              {simStep === 2 && (
                <span className="text-[var(--solar)]">
                  {isBetTrace
                    ? 'Step 2: Legs colliding into shared pm-AMM pools…'
                    : 'Step 2: Swaps landing from both sides — +$0.18 credited to Stans.'}
                </span>
              )}
              {simStep === 3 && (
                <span className="text-[var(--bloom)]">
                  {isBetTrace
                    ? 'Step 3: Packed into 1 Solana v0 transaction · $0.10 fee sent to Stans.'
                    : `Step 3: Expiring market closed — liquidity rotated into ${ROTATING_MARKETS[rotationIdx]}.`}
                </span>
              )}
            </span>
            <span className="tabular-nums">
              Total Stan fees shown: ${stanFeesEarned.toFixed(2)}
            </span>
          </div>
        </div>

        {/* Two Plain-English Takeaways */}
        <div className="mt-6 grid grid-cols-1 gap-4 border-t border-[#141414]/12 pt-5 md:grid-cols-2">
          <div className="rounded-2xl border border-[#141414]/15 bg-[var(--bg-canvas)]/60 px-4 py-3.5">
            <div className="font-display text-sm font-extrabold text-[var(--ink)]">
              If you trade
            </div>
            <p className="mt-1 text-sm font-medium leading-relaxed text-[var(--ink-muted)]">
              When someone posts a take and another person Fades it, both bets collide in the same
              pool. More arguments just mean deeper odds and tighter fills.
            </p>
          </div>

          <div className="rounded-2xl border border-[#141414]/15 bg-[var(--bg-canvas)]/60 px-4 py-3.5">
            <div className="font-display text-sm font-extrabold text-[var(--ink)]">
              If you Stan
            </div>
            <p className="mt-1 text-sm font-medium leading-relaxed text-[var(--ink-muted)]">
              Most pools get picked off right before an event ends. Ours tighten up near expiry—and
              roll your liquidity into new markets as old ones settle.
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}
