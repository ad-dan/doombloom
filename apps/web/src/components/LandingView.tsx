'use client';

import {
  ArrowRight,
  CheckCircle2,
  Coins,
  Flame,
  HeartHandshake,
  MessageSquareText,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import Link from 'next/link';
import { type CSSProperties, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { LandingRoutingSimulator } from '@/components/LandingRoutingSimulator';
import { LandingTickerTape } from '@/components/LandingTickerTape';
import { ThemeToggle } from '@/components/ThemeToggle';
import {
  BloomMascot,
  BrandDuoAvatar,
  DaisyDoodle,
  DoomBloomDuoScene,
  DoomMascot,
  SquiggleTrend,
  ThesisBubbleDoodle,
  TokenIcon,
  TopicSproutDoodle,
} from '@/components/Mascots';

type PreviewSide = 'ape' | 'fade';
type StanceChoice = 'doom' | 'bloom';

interface HeroLeg {
  question: string;
  apeSide: 'YES' | 'NO';
  fadeSide: 'YES' | 'NO';
  apePrice: number; // cents 1-99
}

interface HeroPreset {
  id: string;
  chip: string;
  quote: string;
  baseStance: StanceChoice;
  counterTake: string;
  legs: HeroLeg[];
}

const STICKER_WORDS = ['nouns', 'takes', 'headlines', 'stories'] as const;
const STAKE_PRESETS = [5, 10, 25] as const;

const HERO_PRESETS: HeroPreset[] = [
  {
    id: 'ai-hype',
    chip: 'AI hype cools off',
    quote: 'AI spending slows down this year while the Fed cuts rates twice.',
    baseStance: 'doom',
    counterTake: 'High prices keep the Fed on hold, even if tech spending slows down.',
    legs: [
      {
        question: 'Fed cuts rates twice this year',
        apeSide: 'YES',
        fadeSide: 'NO',
        apePrice: 62,
      },
      {
        question: 'Big Tech AI spending beats forecasts',
        apeSide: 'NO',
        fadeSide: 'YES',
        apePrice: 44,
      },
    ],
  },
  {
    id: 'gta-vi',
    chip: 'GTA VI breaks records',
    quote: 'GTA VI launches on schedule and shatters opening-week sales records.',
    baseStance: 'bloom',
    counterTake: 'Rockstar delays the launch again and pushes the sales record into next year.',
    legs: [
      {
        question: 'GTA VI releases on schedule',
        apeSide: 'YES',
        fadeSide: 'NO',
        apePrice: 64,
      },
      {
        question: 'GTA VI tops $1B in opening week',
        apeSide: 'YES',
        fadeSide: 'NO',
        apePrice: 72,
      },
    ],
  },
  {
    id: 'tariffs',
    chip: 'Prices stay high',
    quote: 'New tariffs keep prices high and push rate cuts into next year.',
    baseStance: 'doom',
    counterTake: 'Companies adjust fast and prices cool off anyway.',
    legs: [
      {
        question: 'Inflation stays above 2.8% this fall',
        apeSide: 'YES',
        fadeSide: 'NO',
        apePrice: 54,
      },
      {
        question: 'Fed holds rates steady through summer',
        apeSide: 'YES',
        fadeSide: 'NO',
        apePrice: 49,
      },
    ],
  },
  {
    id: 'spacex-starship',
    chip: 'SpaceX nails Starship',
    quote: 'SpaceX catches Starship again and ramps up orbital launches this year.',
    baseStance: 'bloom',
    counterTake: 'Test setbacks and FAA reviews keep Starship grounded for months.',
    legs: [
      {
        question: 'SpaceX completes 10+ Starship flights',
        apeSide: 'YES',
        fadeSide: 'NO',
        apePrice: 58,
      },
      {
        question: 'Starship deploys an orbital payload',
        apeSide: 'YES',
        fadeSide: 'NO',
        apePrice: 66,
      },
    ],
  },
];

const GUARANTEES = [
  {
    title: 'Your wallet, your keys',
    body: 'Connect Phantom or Solflare. Posting is free, and your money stays in your wallet until you trade.',
  },
  {
    title: 'Fair, public results',
    body: 'Markets settle through public resolvers ranked by track record. You can check them anytime.',
  },
  {
    title: 'Try it free first',
    body: 'Grab free test USDC inside the app and try every feature before using real money.',
  },
] as const;

function buildCustomPreview(raw: string): HeroPreset {
  const clean = raw.trim();
  const lower = clean.toLowerCase();
  const isBearish =
    /\b(crash|cool|drop|fall|dump|recession|delay|miss|stall|bubble|down|doom|cut|bear)\b/.test(
      lower,
    );
  const shortSubject = clean.length > 44 ? `${clean.slice(0, 41).trim()}…` : clean;

  return {
    id: 'custom',
    chip: 'Your take',
    quote: clean,
    baseStance: isBearish ? 'doom' : 'bloom',
    counterTake: `The other side thinks “${shortSubject}” won’t happen, and takes the opposite bet.`,
    legs: [
      {
        question: `Main market: ${shortSubject}`,
        apeSide: 'YES',
        fadeSide: 'NO',
        apePrice: isBearish ? 46 : 56,
      },
      {
        question: 'Related market in this topic',
        apeSide: isBearish ? 'NO' : 'YES',
        fadeSide: isBearish ? 'YES' : 'NO',
        apePrice: isBearish ? 52 : 61,
      },
    ],
  };
}

export function LandingView() {
  const customTakeInputId = useId();
  const stanSliderId = useId();

  // Enhancement #1 & #5: Hero playground + kinetic sticker word
  const [wordIndex, setWordIndex] = useState(0);
  const [presetIndex, setPresetIndex] = useState(0);
  const [customTake, setCustomTake] = useState('');
  const [previewSide, setPreviewSide] = useState<PreviewSide>('ape');
  const [heroStake, setHeroStake] = useState<(typeof STAKE_PRESETS)[number]>(10);
  const [presetPopKey, setPresetPopKey] = useState(0);
  const [mascotCheerKey, setMascotCheerKey] = useState(0);

  // Refs for compositor-friendly cursor-reactive peeking mascots (no per-pixel React re-renders)
  const heroCardColumnRef = useRef<HTMLDivElement>(null);
  const mascotStageRef = useRef<HTMLDivElement>(null);
  const pointerRafRef = useRef<number | null>(null);
  const canTrackPointerRef = useRef(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const motionQuery = window.matchMedia('(prefers-reduced-motion: no-preference)');
    const pointerQuery = window.matchMedia('(pointer: fine)');
    const syncCapability = () => {
      canTrackPointerRef.current = motionQuery.matches && pointerQuery.matches;
      if (!canTrackPointerRef.current && mascotStageRef.current) {
        mascotStageRef.current.style.setProperty('--mx', '0');
        mascotStageRef.current.style.setProperty('--my', '0');
      }
    };
    syncCapability();
    motionQuery.addEventListener('change', syncCapability);
    pointerQuery.addEventListener('change', syncCapability);
    return () => {
      motionQuery.removeEventListener('change', syncCapability);
      pointerQuery.removeEventListener('change', syncCapability);
      if (pointerRafRef.current !== null) {
        window.cancelAnimationFrame(pointerRafRef.current);
      }
    };
  }, []);

  const handleHeroPointerMove = useCallback((e: React.PointerEvent<HTMLElement>) => {
    if (!canTrackPointerRef.current || !heroCardColumnRef.current || !mascotStageRef.current) {
      return;
    }
    const clientX = e.clientX;
    const clientY = e.clientY;
    if (pointerRafRef.current !== null) {
      window.cancelAnimationFrame(pointerRafRef.current);
    }
    pointerRafRef.current = window.requestAnimationFrame(() => {
      pointerRafRef.current = null;
      const anchor = heroCardColumnRef.current;
      const stage = mascotStageRef.current;
      if (!anchor || !stage) return;
      const rect = anchor.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height * 0.25;
      const dx = Math.max(-1, Math.min(1, (clientX - cx) / (rect.width * 0.85)));
      const dy = Math.max(-1, Math.min(1, (clientY - cy) / (rect.height * 0.85)));
      stage.style.setProperty('--mx', dx.toFixed(3));
      stage.style.setProperty('--my', dy.toFixed(3));
    });
  }, []);

  const handleHeroPointerLeave = useCallback(() => {
    if (pointerRafRef.current !== null) {
      window.cancelAnimationFrame(pointerRafRef.current);
      pointerRafRef.current = null;
    }
    if (mascotStageRef.current) {
      mascotStageRef.current.style.setProperty('--mx', '0');
      mascotStageRef.current.style.setProperty('--my', '0');
    }
  }, []);

  // Enhancement #4: Interactive toys for the 3 Ways to Play
  const [tugApeVotes, setTugApeVotes] = useState(64);
  const [tugFadeVotes, setTugFadeVotes] = useState(36);
  const [tugPop, setTugPop] = useState<{ id: number; side: PreviewSide } | null>(null);
  const [dobloPick, setDobloPick] = useState<StanceChoice>('bloom');
  const [weeklyVolumeK, setWeeklyVolumeK] = useState(40); // $40k weekly topic volume

  // Cycle the yellow sticker word only when user allows motion
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (!window.matchMedia('(prefers-reduced-motion: no-preference)').matches) return;

    const interval = window.setInterval(() => {
      setWordIndex((i) => (i + 1) % STICKER_WORDS.length);
    }, 2800);
    return () => window.clearInterval(interval);
  }, []);

  const activePreset = useMemo(() => {
    if (customTake.trim().length >= 5) {
      return buildCustomPreview(customTake);
    }
    return HERO_PRESETS[presetIndex] ?? HERO_PRESETS[0];
  }, [customTake, presetIndex]);

  const isApe = previewSide === 'ape';
  const effectiveConviction: StanceChoice = isApe
    ? activePreset.baseStance
    : activePreset.baseStance === 'doom'
      ? 'bloom'
      : 'doom';

  // Compute estimated payout for a specific face ('ape' front or 'fade' back)
  const getFacePayout = (faceSide: PreviewSide) => {
    const faceIsApe = faceSide === 'ape';
    const sum = activePreset.legs.reduce((acc, leg) => {
      const price = faceIsApe ? leg.apePrice : 100 - leg.apePrice;
      return acc + price;
    }, 0);
    const avgCents = Math.max(15, Math.min(85, Math.round(sum / activePreset.legs.length)));
    return (heroStake / (avgCents / 100)).toFixed(2);
  };

  const heroThesisHref = `/thesis?q=${encodeURIComponent(activePreset.quote)}`;

  const handleFlipSide = (next: PreviewSide) => {
    if (next === previewSide) return;
    setPreviewSide(next);
    setMascotCheerKey((k) => k + 1);
  };

  const handleSelectPreset = (idx: number) => {
    setCustomTake('');
    setPresetIndex(idx);
    setPreviewSide('ape');
    setPresetPopKey((k) => k + 1);
    setMascotCheerKey((k) => k + 1);
  };

  // Toy 1: Thesis tug-of-war
  const totalTug = tugApeVotes + tugFadeVotes;
  const apePct = Math.round((tugApeVotes / totalTug) * 100);
  const fadePct = 100 - apePct;

  const nudgeTug = (side: PreviewSide) => {
    if (side === 'ape') {
      setTugApeVotes((v) => v + 4);
    } else {
      setTugFadeVotes((v) => v + 4);
    }
    setTugPop({ id: Date.now(), side });
  };

  // Toy 3: Stan volume slider math (1% fee on topic volume, $25 stake in a ~$2,500 topic pool = 1% pool share)
  const weeklyFeePool = weeklyVolumeK * 10; // 1% of ($weeklyVolumeK * 1000)
  const estStanWeekly = (weeklyFeePool * 0.01).toFixed(2);
  const sliderProgressPct = `${Math.round(((weeklyVolumeK - 5) / (250 - 5)) * 100)}%`;

  const renderSpecimenFace = (faceSide: PreviewSide) => {
    const faceIsApe = faceSide === 'ape';
    const faceConviction: StanceChoice = faceIsApe
      ? activePreset.baseStance
      : activePreset.baseStance === 'doom'
        ? 'bloom'
        : 'doom';
    const isHidden = faceIsApe ? !isApe : isApe;
    const facePayout = getFacePayout(faceSide);
    const nextFlipSide: PreviewSide = faceIsApe ? 'fade' : 'ape';

    return (
      <div
        aria-hidden={isHidden}
        inert={isHidden}
        className={`nb-flip-face ${
          faceIsApe
            ? 'nb-flip-face-front bg-[var(--surface)]'
            : 'nb-flip-face-back bg-[var(--surface-muted)]'
        } nb-card-hero relative flex flex-col justify-between p-5 sm:p-6`}
      >
        <div>
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] pb-3.5">
            <div className="flex items-center gap-2">
              {faceConviction === 'doom' ? (
                <DoomMascot variant="badge" className="h-8 w-8 shrink-0" />
              ) : (
                <BloomMascot variant="badge" className="h-8 w-8 shrink-0" />
              )}
              <div>
                <div className="font-display text-xs font-extrabold text-[var(--ink-muted)]">
                  {faceIsApe
                    ? customTake.trim().length >= 5
                      ? 'Your take preview'
                      : 'How a take looks'
                    : 'Flipped counter-take'}
                </div>
                <div className="text-xs font-bold text-[var(--ink)]">
                  {faceIsApe ? 'Backing this take (APE)' : 'Betting against it (FADE)'}
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={() => handleFlipSide(nextFlipSide)}
              title={faceIsApe ? 'Flip card to FADE side' : 'Flip card back to APE side'}
              className={`nb-badge cursor-pointer uppercase transition-colors ${
                faceConviction === 'doom'
                  ? 'bg-[var(--doom)] hover:bg-[var(--doom-soft)]'
                  : 'bg-[var(--bloom)] hover:bg-[var(--bloom-soft)]'
              }`}
            >
              <span>
                {faceConviction === 'doom' ? 'Doom' : 'Bloom'}
                {!faceIsApe ? ' · Flipped' : ''}
              </span>
              <RefreshCw className="h-3 w-3 shrink-0" aria-hidden="true" />
            </button>
          </div>

          <blockquote className="mt-4 font-display text-lg font-extrabold tracking-tight text-[var(--ink)] sm:text-xl">
            “{faceIsApe ? activePreset.quote : activePreset.counterTake}”
          </blockquote>

          {/* Market Legs */}
          <ul role="list" className="nb-ledger mt-4">
            {activePreset.legs.map((leg) => {
              const side = faceIsApe ? leg.apeSide : leg.fadeSide;
              const price = faceIsApe ? leg.apePrice : 100 - leg.apePrice;
              return (
                <li
                  key={leg.question}
                  className="nb-ledger-row flex items-center justify-between gap-3 bg-[var(--surface)]/80 px-3.5 py-2.5 text-sm"
                >
                  <span className="min-w-0 flex-1 font-bold text-[var(--ink)]">
                    {leg.question}
                  </span>
                  <span className="flex shrink-0 items-center gap-2 font-mono text-xs font-extrabold tabular-nums">
                    <span
                      className={`rounded-full border border-[var(--border)] px-2.5 py-0.5 transition-colors ${
                        side === 'YES' ? 'bg-[var(--bloom)]' : 'bg-[var(--doom)]'
                      }`}
                    >
                      {side}
                    </span>
                    <span className="text-[var(--ink-muted)]">{price}¢</span>
                  </span>
                </li>
              );
            })}
          </ul>

          {/* Counter-Take / Original Take Inset */}
          <div className="nb-card-inset mt-3.5 px-3.5 py-2.5">
            <div className="font-display text-[11px] font-extrabold uppercase tracking-wider text-[var(--ink-muted)]">
              {faceIsApe ? 'The other side' : 'Original take'}
            </div>
            <p className="mt-1 text-xs font-semibold leading-relaxed text-[var(--ink)]">
              {faceIsApe ? activePreset.counterTake : activePreset.quote}
            </p>
          </div>
        </div>

        <div>
          {/* Live Stake & Payout Preview */}
          <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2 rounded-2xl border-2 border-[var(--border)] bg-[var(--bg-canvas)] px-3.5 py-2.5">
            <div className="flex items-center gap-1.5">
              <span className="text-[11px] font-extrabold uppercase tracking-wider text-[var(--ink-muted)]">
                Stake
              </span>
              {STAKE_PRESETS.map((amt) => (
                <button
                  key={amt}
                  type="button"
                  aria-pressed={heroStake === amt}
                  onClick={() => setHeroStake(amt)}
                  className={`rounded-full border border-[var(--border)] px-2.5 py-0.5 font-mono text-xs font-extrabold tabular-nums transition-colors ${
                    heroStake === amt
                      ? 'bg-[var(--solar)] text-[var(--ink)]'
                      : 'bg-[var(--surface)] text-[var(--ink-muted)] hover:text-[var(--ink)]'
                  }`}
                >
                  ${amt}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1.5 font-mono text-xs font-extrabold tabular-nums">
              <span className="text-[var(--ink-muted)]">Est. win</span>
              <span className="rounded-full border border-[var(--border)] bg-[var(--bloom-soft)] px-2.5 py-0.5 text-[var(--ink)]">
                ~${facePayout}
              </span>
            </div>
          </div>

          {/* Interactive APE / FADE Switch + Direct Trade Link */}
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 pt-0.5">
            <div className="flex items-center gap-2">
              <button
                type="button"
                aria-pressed={isApe}
                onClick={() => handleFlipSide('ape')}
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
                onClick={() => handleFlipSide('fade')}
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

            <Link
              href={heroThesisHref}
              className="inline-flex items-center gap-1.5 font-display text-xs font-extrabold text-[var(--ink)] underline decoration-2 underline-offset-4 hover:text-[var(--ink-muted)]"
            >
              <span>Open in App</span>
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          </div>
        </div>
      </div>
    );
  };

  return (
    <div id="top" data-conviction={effectiveConviction} className="flex min-h-dvh flex-col">
      {/* Top Bar */}
      <header className="sticky top-0 z-30 border-b-[2.5px] border-[var(--border)] bg-[var(--bg-canvas)]/92 backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-3 sm:px-6">
          <Link href="/" className="group flex items-center gap-2.5 no-underline">
            <BrandDuoAvatar className="h-9 w-9 shrink-0 transition-transform group-hover:rotate-[-5deg]" />
            <span className="font-display flex items-center gap-1 text-xl font-extrabold tracking-tight text-[var(--ink)]">
              <span>Doblo</span>
              <DaisyDoodle className="h-4 w-4 shrink-0" />
            </span>
          </Link>

          <nav aria-label="Primary" className="flex items-center gap-2 sm:gap-4">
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
              href="/docs"
              className="hidden text-sm font-bold text-[var(--ink-muted)] no-underline hover:text-[var(--ink)] sm:inline-block"
            >
              Docs
            </Link>
            <ThemeToggle variant="icon" />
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
        <section
          onPointerMove={handleHeroPointerMove}
          onPointerLeave={handleHeroPointerLeave}
          className="mx-auto max-w-6xl px-4 pb-12 pt-8 sm:px-6 sm:pb-16 sm:pt-12 lg:pt-16"
        >
          <div className="grid grid-cols-1 items-center gap-10 lg:grid-cols-12 lg:gap-10">
            {/* Hero Pitch */}
            <div className="nb-enter space-y-5 lg:col-span-6">
              <div className="inline-flex items-center gap-2">
                <span className="nb-badge bg-[var(--surface)]">
                  <span
                    className="h-2 w-2 rounded-full border border-[var(--border)] bg-[#22c55e]"
                    aria-hidden="true"
                  />
                  Try free on Devnet · Keep your keys
                </span>
              </div>

              <h1 className="text-4xl font-extrabold leading-[1.15] tracking-tight sm:text-5xl">
                <span>Trade </span>
                <button
                  type="button"
                  onClick={() => setWordIndex((i) => (i + 1) % STICKER_WORDS.length)}
                  title="Click to stamp next word"
                  className="nb-sticker-word nb-stamp-in mx-0.5 cursor-pointer bg-[var(--solar)] text-[var(--ink)] hover:bg-[var(--bloom)]"
                  key={STICKER_WORDS[wordIndex]}
                >
                  {STICKER_WORDS[wordIndex]}
                </button>
                <span>, not numbers.</span>
              </h1>

              <p className="max-w-xl text-base font-medium leading-relaxed text-[var(--ink-muted)] sm:text-lg">
                Pick a topic or write what you think happens next. Pick{' '}
                <strong className="text-[var(--ink)]">Doom</strong> or{' '}
                <strong className="text-[var(--ink)]">Bloom</strong>, and Doblo finds the right
                markets, writes the other side, and lets you bet in one click.
              </p>

              {/* Preset hot-take chips */}
              <div className="space-y-2 pt-1">
                <div className="text-xs font-extrabold uppercase tracking-wider text-[var(--ink-muted)]">
                  Try a take live:
                </div>
                <div className="flex flex-wrap gap-2">
                  {HERO_PRESETS.map((preset, idx) => {
                    const selected = customTake.trim().length < 5 && presetIndex === idx;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        aria-pressed={selected}
                        onClick={() => handleSelectPreset(idx)}
                        className={`nb-pill-chip text-xs ${
                          selected
                            ? preset.baseStance === 'doom'
                              ? 'bg-[var(--doom)]'
                              : 'bg-[var(--bloom)]'
                            : 'bg-[var(--surface)] hover:bg-[var(--solar-soft)]'
                        }`}
                      >
                        {preset.chip}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Inline custom take box */}
              <div className="max-w-xl">
                <label htmlFor={customTakeInputId} className="visually-hidden">
                  Type your own market take to preview
                </label>
                <div className="flex items-center gap-2 rounded-2xl border-[2.5px] border-[var(--border)] bg-[var(--surface)] p-1.5 shadow-[3px_3px_0_var(--shadow-color)]">
                  <Sparkles
                    className="ml-2 h-4 w-4 shrink-0 text-[var(--ink-muted)]"
                    aria-hidden="true"
                  />
                  <input
                    id={customTakeInputId}
                    type="text"
                    value={customTake}
                    onChange={(e) => setCustomTake(e.target.value)}
                    placeholder="Or type your own take… e.g. Apple stock beats expectations"
                    className="w-full min-w-0 bg-transparent px-1 py-1.5 text-sm font-semibold text-[var(--ink)] placeholder:text-[var(--placeholder)] focus:outline-none"
                  />
                  {customTake.trim().length > 0 && (
                    <button
                      type="button"
                      onClick={() => setCustomTake('')}
                      className="rounded-full border border-[var(--border-medium)] px-2.5 py-1 text-[11px] font-bold text-[var(--ink-muted)] hover:bg-[var(--surface-muted)] hover:text-[var(--ink)]"
                    >
                      Clear
                    </button>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-3 pt-1">
                <Link
                  href={heroThesisHref}
                  className="nb-btn bg-[var(--solar)] px-6 py-3 text-base no-underline hover:bg-[var(--bloom)]"
                >
                  <span>{customTake.trim().length >= 5 ? 'Trade this take' : 'Launch App'}</span>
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

            {/* Interactive Thesis Specimen Card with Reactive Peeking Mascots & 3D Flip */}
            <div ref={heroCardColumnRef} className="nb-enter relative pt-6 lg:col-span-6 lg:pt-8">
              {/* Peeking Mascots reacting to active conviction + cursor position */}
              <div
                ref={mascotStageRef}
                aria-hidden="true"
                className="nb-mascot-stage pointer-events-none absolute -top-2 left-6 right-8 z-0 flex items-end justify-between"
              >
                <div
                  data-active={effectiveConviction === 'doom'}
                  style={{ '--tilt-rest': '-6deg' } as CSSProperties}
                  className="nb-mascot-peek"
                >
                  <div
                    key={effectiveConviction === 'doom' ? `doom-${mascotCheerKey}` : 'doom-idle'}
                    className={
                      effectiveConviction === 'doom' && mascotCheerKey > 0 ? 'nb-mascot-cheer' : ''
                    }
                  >
                    <DoomMascot
                      variant="card"
                      mood={effectiveConviction === 'doom' ? 'excited' : 'default'}
                      className="h-16 w-16 sm:h-20 sm:w-20"
                    />
                  </div>
                </div>
                <div
                  data-active={effectiveConviction === 'bloom'}
                  style={{ '--tilt-rest': '6deg' } as CSSProperties}
                  className="nb-mascot-peek"
                >
                  <div
                    key={
                      effectiveConviction === 'bloom' ? `bloom-${mascotCheerKey}` : 'bloom-idle'
                    }
                    className={
                      effectiveConviction === 'bloom' && mascotCheerKey > 0 ? 'nb-mascot-cheer' : ''
                    }
                  >
                    <BloomMascot
                      variant="card"
                      mood={effectiveConviction === 'bloom' ? 'excited' : 'default'}
                      className="h-16 w-16 sm:h-20 sm:w-20"
                    />
                  </div>
                </div>
              </div>

              <DaisyDoodle className="nb-scroll-tilt pointer-events-none absolute top-2 -right-2 z-20 hidden h-9 w-9 rotate-12 sm:block" />

              {/* 3D APE <-> FADE Flip Stage */}
              <div
                key={presetPopKey}
                className={`nb-flip-stage relative z-10 ${presetPopKey > 0 ? 'nb-card-flip-pop' : ''}`}
              >
                <div className="nb-flip-card" data-flipped={!isApe}>
                  {renderSpecimenFace('ape')}
                  {renderSpecimenFace('fade')}
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Live Market Ticker Tape */}
        <LandingTickerTape />

        {/* Three Ways to Play — Interactive Dedicated Sections */}
        <div
          id="ways-to-play"
          className="mx-auto max-w-6xl space-y-12 px-4 py-12 sm:space-y-16 sm:px-6 sm:py-16"
        >
          <div className="max-w-xl">
            <h2 className="text-2xl font-extrabold tracking-tight sm:text-3xl">
              Three ways to play a view
            </h2>
            <p className="mt-1.5 text-sm font-medium text-[var(--ink-muted)] sm:text-base">
              Write a take, make a quick call, or earn fees on a whole topic. Try the cards below.
            </p>
          </div>

          {/* Way 1: Post a Thesis — Interactive APE / FADE Tug-of-War */}
          <section
            aria-labelledby="way-thesis-heading"
            className="nb-reveal grid grid-cols-1 items-center gap-7 lg:grid-cols-12 lg:gap-10"
          >
            <div className="space-y-4 lg:col-span-5">
              <span className="nb-badge bg-[var(--solar)] uppercase">
                <MessageSquareText className="h-3.5 w-3.5" aria-hidden="true" />
                01 · Thesis
              </span>
              <h3
                id="way-thesis-heading"
                className="text-2xl font-extrabold tracking-tight sm:text-3xl"
              >
                Write what you think. Let the crowd take a side.
              </h3>
              <p className="text-sm font-medium leading-relaxed text-[var(--ink-muted)] sm:text-base">
                Write what you think in plain English. Posting is free, with no gas fees. Doblo
                matches your take to live markets and shows the opposite side right underneath, so
                anyone can back it or bet against it.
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

            {/* Interactive Graphic: Thesis Tug-of-War */}
            <div className="lg:col-span-7">
              <div className="nb-card bg-[var(--solar-soft)]/70 p-5 sm:p-6">
                <div className="space-y-3">
                  <div className="rounded-2xl border-2 border-[var(--border)] bg-[var(--surface)] p-4 shadow-[3px_3px_0_var(--shadow-color)]">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 text-[11px] font-extrabold uppercase tracking-wider text-[var(--ink-muted)]">
                          <span>Your take</span>
                          <span className="rounded-full border border-[var(--border)] bg-[var(--bloom)] px-2 py-0.5 text-[10px] text-[var(--ink)]">
                            Free to post
                          </span>
                        </div>
                        <p className="mt-2 font-display text-sm font-extrabold text-[var(--ink)] sm:text-base">
                          “Gold hits a new record high as central banks keep buying.”
                        </p>
                      </div>
                      <ThesisBubbleDoodle className="nb-scroll-tilt h-14 w-14 shrink-0" />
                    </div>
                  </div>

                  <div className="relative rounded-2xl border-2 border-[var(--border)] bg-[var(--surface)] p-4 shadow-[3px_3px_0_var(--shadow-color)]">
                    {tugPop && (
                      <span
                        key={tugPop.id}
                        className={`nb-fee-pop pointer-events-none absolute -top-3 rounded-full border-2 border-[var(--border)] px-2.5 py-0.5 font-mono text-xs font-extrabold text-[var(--ink)] ${
                          tugPop.side === 'ape'
                            ? 'left-6 bg-[var(--bloom)]'
                            : 'right-6 bg-[var(--doom)]'
                        }`}
                      >
                        +1 {tugPop.side === 'ape' ? 'APE' : 'FADE'}
                      </span>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-extrabold">
                      <button
                        type="button"
                        onClick={() => nudgeTug('ape')}
                        className="nb-pill-chip bg-[var(--bloom)] px-3 text-xs"
                      >
                        <BloomMascot variant="badge" className="h-4 w-4 shrink-0" />
                        <span>APE · {apePct}%</span>
                      </button>
                      <span className="text-[11px] font-bold text-[var(--ink-muted)]">
                        Tap to vote
                      </span>
                      <button
                        type="button"
                        onClick={() => nudgeTug('fade')}
                        className="nb-pill-chip bg-[var(--doom)] px-3 text-xs"
                      >
                        <span>FADE · {fadePct}%</span>
                        <DoomMascot variant="badge" className="h-4 w-4 shrink-0" />
                      </button>
                    </div>

                    <div
                      className="mt-3 flex h-4 overflow-hidden rounded-full border-2 border-[var(--border)] bg-[var(--surface-muted)]"
                      aria-label={`Crowd split: ${apePct}% APE, ${fadePct}% FADE`}
                    >
                      <div
                        className="border-r-2 border-[var(--border)] bg-[var(--bloom)] transition-[width] duration-300 ease-out"
                        style={{ width: `${apePct}%` }}
                      />
                      <div className="flex-1 bg-[var(--doom)]" />
                    </div>

                    <div className="mt-2 flex items-center justify-between text-[11px] font-bold text-[var(--ink-muted)]">
                      <span>Backs the take as written</span>
                      <span>Takes the opposite side</span>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </section>

          {/* Way 2: Pick Doom or Bloom — Interactive Selectable Stance Cards */}
          <section
            aria-labelledby="way-doblo-heading"
            className="nb-reveal grid grid-cols-1 items-center gap-7 lg:grid-cols-12 lg:gap-10"
          >
            <div className="order-2 lg:order-1 lg:col-span-7">
              <div className="nb-card bg-[var(--surface)] p-5 sm:p-6">
                <div className="mb-3 flex items-center justify-between gap-2">
                  <span className="nb-badge bg-[var(--surface-muted)]">Topic · Energy &amp; AI</span>
                  <span className="nb-badge bg-[var(--solar-soft)] font-mono">$2 – $25 USDC</span>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <button
                    type="button"
                    aria-pressed={dobloPick === 'doom'}
                    onClick={() => setDobloPick('doom')}
                    className={`nb-stance-card bg-[var(--doom)] p-4 text-left ${
                      dobloPick === 'doom'
                        ? 'shadow-[5px_5px_0_var(--shadow-color)] ring-2 ring-[var(--border)] ring-offset-2 ring-offset-[var(--surface)]'
                        : 'opacity-75 shadow-[2px_2px_0_var(--shadow-color)] hover:opacity-100'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="mascot-float">
                        <DoomMascot
                          variant="card"
                          mood={dobloPick === 'doom' ? 'excited' : 'default'}
                          className="h-16 w-16 shrink-0"
                        />
                      </div>
                      <SquiggleTrend direction="down" className="mt-1 h-5 w-8" />
                    </div>
                    <div className="mt-2 font-display text-lg font-extrabold text-[var(--ink-on-accent)]">
                      Doom
                    </div>
                    <p className="mt-0.5 text-xs font-bold text-[var(--ink-on-accent)]/85">
                      Expecting a drop
                    </p>
                  </button>

                  <button
                    type="button"
                    aria-pressed={dobloPick === 'bloom'}
                    onClick={() => setDobloPick('bloom')}
                    className={`nb-stance-card bg-[var(--bloom)] p-4 text-left ${
                      dobloPick === 'bloom'
                        ? 'shadow-[5px_5px_0_var(--shadow-color)] ring-2 ring-[var(--border)] ring-offset-2 ring-offset-[var(--surface)]'
                        : 'opacity-75 shadow-[2px_2px_0_var(--shadow-color)] hover:opacity-100'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="mascot-wiggle">
                        <BloomMascot
                          variant="card"
                          mood={dobloPick === 'bloom' ? 'excited' : 'default'}
                          className="h-16 w-16 shrink-0"
                        />
                      </div>
                      <SquiggleTrend direction="up" className="mt-1 h-5 w-8" />
                    </div>
                    <div className="mt-2 font-display text-lg font-extrabold text-[var(--ink-on-accent)]">
                      Bloom
                    </div>
                    <p className="mt-0.5 text-xs font-bold text-[var(--ink-on-accent)]/85">
                      Expecting a rise
                    </p>
                  </button>
                </div>

                <Link
                  href={`/doblo?topic=${encodeURIComponent('Energy & AI')}&stance=${dobloPick}`}
                  className="mt-3.5 flex items-center justify-between rounded-xl border-2 border-[var(--border)] bg-[var(--bg-canvas)] px-3.5 py-2.5 text-xs font-extrabold text-[var(--ink)] no-underline transition-colors hover:bg-[var(--solar-soft)]"
                >
                  <span>
                    {dobloPick === 'doom' ? 'Doom' : 'Bloom'} selected on Energy &amp; AI
                  </span>
                  <span
                    className={`inline-flex items-center gap-1 rounded-full border border-[var(--border)] px-2.5 py-0.5 ${
                      dobloPick === 'doom' ? 'bg-[var(--doom)]' : 'bg-[var(--bloom)]'
                    }`}
                  >
                    <span>1-click bet</span>
                    <ArrowRight className="h-3 w-3" aria-hidden="true" />
                  </span>
                </Link>
              </div>
            </div>

            <div className="order-1 space-y-4 lg:order-2 lg:col-span-5">
              <span className="nb-badge bg-[var(--bloom)] uppercase">
                <Flame className="h-3.5 w-3.5" aria-hidden="true" />
                02 · Doom or Bloom
              </span>
              <h3
                id="way-doblo-heading"
                className="text-2xl font-extrabold tracking-tight sm:text-3xl"
              >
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
                  href={`/doblo?stance=${dobloPick}`}
                  className="nb-btn bg-[var(--bloom)] px-5 py-2.5 text-sm no-underline hover:bg-[var(--solar)]"
                >
                  <span>Pick Doom or Bloom</span>
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Link>
              </div>
            </div>
          </section>

          {/* Way 3: Stan a Topic — Interactive Topic Volume Fee Estimator */}
          <section
            aria-labelledby="way-stan-heading"
            className="nb-reveal grid grid-cols-1 items-center gap-7 lg:grid-cols-12 lg:gap-10"
          >
            <div className="space-y-4 lg:col-span-5">
              <span className="nb-badge bg-[var(--pink)] uppercase">
                <HeartHandshake className="h-3.5 w-3.5" aria-hidden="true" />
                03 · Stan
              </span>
              <h3
                id="way-stan-heading"
                className="text-2xl font-extrabold tracking-tight sm:text-3xl"
              >
                Don’t guess Yes or No. Earn fees on the whole topic.
              </h3>
              <p className="text-sm font-medium leading-relaxed text-[var(--ink-muted)] sm:text-base">
                Rather be the house than pick a side? Back a topic you expect people to argue over.
                You earn <strong className="text-[var(--ink)]">1% fees</strong> on every trade in
                that topic, without watching end dates.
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

            {/* Interactive Topic Fee Estimator Card */}
            <div className="lg:col-span-7">
              <div className="nb-card bg-[var(--pink-soft)]/75 p-5 sm:p-6">
                <div className="rounded-2xl border-2 border-[var(--border)] bg-[var(--surface)] p-4 shadow-[3px_3px_0_var(--shadow-color)]">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5">
                      <TopicSproutDoodle className="nb-scroll-tilt h-12 w-12 shrink-0" />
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

                  {/* Interactive Volume Slider */}
                  <div className="mt-4 rounded-xl border-2 border-[var(--border)] bg-[var(--bg-canvas)] p-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-extrabold">
                      <label htmlFor={stanSliderId} className="text-[var(--ink)]">
                        Weekly trading in this topic
                      </label>
                      <span className="rounded-full border border-[var(--border)] bg-[var(--solar)] px-2.5 py-0.5 font-mono text-xs tabular-nums">
                        ${weeklyVolumeK}k / wk
                      </span>
                    </div>

                    <input
                      id={stanSliderId}
                      type="range"
                      min={5}
                      max={250}
                      step={5}
                      value={weeklyVolumeK}
                      onChange={(e) => setWeeklyVolumeK(Number(e.target.value))}
                      className="nb-range mt-1.5"
                      style={{
                        ['--slider-progress' as string]: sliderProgressPct,
                        ['--slider-fill-color' as string]: 'var(--pink)',
                      }}
                    />

                    <div className="mt-1 grid grid-cols-2 gap-2.5 pt-1">
                      <div className="rounded-xl border border-[var(--border-medium)] bg-[var(--surface)] px-3 py-2">
                        <div className="text-[10px] font-extrabold uppercase tracking-wider text-[var(--ink-muted)]">
                          Weekly fees (1%)
                        </div>
                        <div className="mt-0.5 font-mono text-base font-extrabold text-[var(--ink)] tabular-nums">
                          ${weeklyFeePool.toLocaleString()}
                        </div>
                      </div>
                      <div className="rounded-xl border border-[var(--border-medium)] bg-[var(--bloom-soft)] px-3 py-2">
                        <div className="text-[10px] font-extrabold uppercase tracking-wider text-[var(--ink-muted)]">
                          Your share (on $25)
                        </div>
                        <div className="mt-0.5 font-mono text-base font-extrabold text-[var(--ink)] tabular-nums">
                          ~${estStanWeekly}/wk
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    <div className="rounded-xl border-2 border-[var(--border)] bg-[var(--bloom-soft)] p-3">
                      <div className="flex items-center gap-1.5 text-xs font-extrabold">
                        <Coins className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Earn from every trade</span>
                      </div>
                      <p className="mt-1 text-xs font-semibold text-[var(--ink-muted)]">
                        Every bet in your topic—whether people agree or disagree—pays into your
                        pool.
                      </p>
                    </div>

                    <div className="rounded-xl border-2 border-[var(--border)] bg-[var(--lilac-soft)] p-3">
                      <div className="flex items-center gap-1.5 text-xs font-extrabold">
                        <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Moves to new markets</span>
                      </div>
                      <p className="mt-1 text-xs font-semibold text-[var(--ink-muted)]">
                        When a market ends, your USDC moves to a fresh one automatically.
                      </p>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </section>
        </div>

        {/* Liquidity Routing — Animated Interactive Simulator */}
        <LandingRoutingSimulator />

        {/* Simple Guarantees */}
        <section
          aria-label="What to expect"
          className="mx-auto max-w-6xl px-4 pb-4 pt-8 sm:px-6 sm:pt-10"
        >
          <div className="nb-card bg-[var(--surface)] p-5 sm:p-7">
            <ul role="list" className="grid grid-cols-1 gap-6 md:grid-cols-3">
              {GUARANTEES.map((item) => (
                <li key={item.title} className="flex items-start gap-3">
                  <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full border-2 border-[var(--border)] bg-[var(--bloom)]">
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
              Ready to make a call?
            </h2>
            <p className="mx-auto mt-2 max-w-md text-sm font-medium text-[var(--ink-muted)] sm:text-base">
              Post a take for free, pick Doom or Bloom, or back a topic in under a minute.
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
                <span>How results settle</span>
              </Link>
            </div>
          </div>
        </section>
      </main>

      {/* Footer */}
      <footer className="border-t-2 border-[var(--border-subtle)] bg-[var(--bg-canvas)]/80 px-4 py-5 text-xs font-semibold text-[var(--ink-muted)] sm:px-6">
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
            <Link href="/docs" className="hover:text-[var(--ink)] hover:underline">
              Docs
            </Link>
          </nav>
        </div>
      </footer>
    </div>
  );
}
