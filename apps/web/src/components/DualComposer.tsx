'use client';

import type {
  DraftThesisResponse,
  PrepareTradeResponse,
  ThesisStance,
} from '@doomorbloom/shared';
import { PROTOCOL_MIN_BET_USD } from '@doomorbloom/shared';
import {
  AlertTriangle,
  Flame,
  Loader2,
  MessageSquarePlus,
  Rocket,
  Sparkles,
  Wallet,
} from 'lucide-react';
import {
  useId,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import { useAppState } from '@/components/AppContext';
import { BloomMascot, DoomMascot } from '@/components/Mascots';
import { TopicCombobox } from '@/components/TopicCombobox';
import type { PendingPreparedTrade } from '@/components/TradeConfirmDialog';
import { formatUsd } from '@/lib/format';

type ComposerMode = 'tweet' | 'quick';

const STAKE_PRESETS = [10, 25, 50, 100] as const;

const SAMPLE_TWEETS = [
  'AI capex slows in 2026 while Fed cuts rates twice — tech valuations cool off.',
  'Bitcoin breaks new highs as ETF inflows accelerate and macro liquidity expands.',
  'Geopolitical tariff escalation keeps inflation sticky and delays rate cuts.',
];

interface DualComposerProps {
  onPreparedTrade: (pending: PendingPreparedTrade) => void;
}

export function DualComposer({ onPreparedTrade }: DualComposerProps) {
  const tweetTabId = useId();
  const quickTabId = useId();
  const tweetInputId = useId();
  const tweetErrorId = useId();
  const stakeInputId = useId();
  const stakeErrorId = useId();

  const tweetTabRef = useRef<HTMLButtonElement | null>(null);
  const quickTabRef = useRef<HTMLButtonElement | null>(null);
  const tweetTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const topicInputRef = useRef<HTMLInputElement | null>(null);

  const {
    walletAddress,
    setWalletDialogOpen,
    topics,
    topTopics,
    topicsFeed,
    isLoadingTopics,
    isRefreshingTopics,
    refreshTopics,
    refreshSnapshot,
    setSelectedThesisId,
  } = useAppState();

  const [mode, setMode] = useState<ComposerMode>('tweet');

  // Tweet Thesis state
  const [rawText, setRawText] = useState('');
  const [tweetTouched, setTweetTouched] = useState(false);
  const [tweetPublic, setTweetPublic] = useState(true);
  const [isDrafting, setIsDrafting] = useState(false);
  const [draftError, setDraftError] = useState<string | null>(null);
  const [latestDraft, setLatestDraft] = useState<DraftThesisResponse | null>(null);
  const [isPreparingDraftApe, setIsPreparingDraftApe] = useState(false);

  // Quick Conviction state
  const [topic, setTopic] = useState('');
  const [topicTouched, setTopicTouched] = useState(false);
  const [stance, setStance] = useState<ThesisStance>('bloom');
  const [amountInput, setAmountInput] = useState('25');
  const [stakeTouched, setStakeTouched] = useState(false);
  const [quickPublic, setQuickPublic] = useState(true);
  const [isPreparingQuick, setIsPreparingQuick] = useState(false);
  const [quickError, setQuickError] = useState<string | null>(null);

  const tweetTrimmed = rawText.trim();
  const tweetInvalid = tweetTouched && tweetTrimmed.length < 8;

  const topicTrimmed = topic.trim();
  const topicInvalid = topicTouched && topicTrimmed.length < 2;

  const parsedAmount = Number(amountInput);
  const stakeInvalid =
    stakeTouched &&
    (!Number.isFinite(parsedAmount) || parsedAmount < PROTOCOL_MIN_BET_USD || parsedAmount > 10_000);

  const handleTabKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft' || e.key === 'Home' || e.key === 'End') {
      e.preventDefault();
      const next: ComposerMode =
        e.key === 'Home'
          ? 'tweet'
          : e.key === 'End'
            ? 'quick'
            : mode === 'tweet'
              ? 'quick'
              : 'tweet';
      setMode(next);
      requestAnimationFrame(() => {
        if (next === 'tweet') tweetTabRef.current?.focus();
        else quickTabRef.current?.focus();
      });
    }
  };

  const handleTweetSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setTweetTouched(true);
    setDraftError(null);

    if (tweetTrimmed.length < 8) {
      tweetTextareaRef.current?.focus();
      return;
    }

    setIsDrafting(true);
    try {
      const res = await fetch('/api/backend/api/theses/draft', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          entryMode: 'tweet',
          rawText: tweetTrimmed,
          userAddress: walletAddress ?? undefined,
          isPublic: tweetPublic,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as DraftThesisResponse & {
        error?: string;
      };
      if (!res.ok) {
        throw new Error(json.error || `Draft failed (HTTP ${res.status})`);
      }

      setLatestDraft(json);
      setRawText('');
      setTweetTouched(false);
      if (json.thesis?.id) {
        setSelectedThesisId(json.thesis.id);
      }
      await refreshSnapshot();
    } catch (err) {
      setDraftError(err instanceof Error ? err.message : 'Failed to compile tweet thesis.');
    } finally {
      setIsDrafting(false);
    }
  };

  const handleApeLatestDraft = async () => {
    if (!latestDraft?.thesis) return;
    if (!walletAddress) {
      setWalletDialogOpen(true);
      return;
    }
    setIsPreparingDraftApe(true);
    setDraftError(null);
    try {
      const res = await fetch('/api/backend/api/trades/prepare', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          thesisId: latestDraft.thesis.id,
          action: 'ORIGINAL',
          userAddress: walletAddress,
          amountUsd: 25,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as PrepareTradeResponse & {
        error?: string;
      };
      if (!res.ok) {
        throw new Error(json.error || `Prepare failed (HTTP ${res.status})`);
      }
      onPreparedTrade({
        prepared: json,
        amountUsd: 25,
        entryMode: 'tweet',
        rawText: latestDraft.thesis.raw_text ?? null,
        isPublic: latestDraft.thesis.is_public ?? true,
      });
    } catch (err) {
      setDraftError(err instanceof Error ? err.message : 'Failed to prepare Phantom bundle.');
    } finally {
      setIsPreparingDraftApe(false);
    }
  };

  const handleQuickSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setTopicTouched(true);
    setStakeTouched(true);
    setQuickError(null);

    if (topicTrimmed.length < 2) {
      topicInputRef.current?.focus();
      return;
    }
    if (!Number.isFinite(parsedAmount) || parsedAmount < PROTOCOL_MIN_BET_USD || parsedAmount > 10_000) {
      document.getElementById(stakeInputId)?.focus();
      return;
    }
    if (!walletAddress) {
      setWalletDialogOpen(true);
      return;
    }

    setIsPreparingQuick(true);
    try {
      const res = await fetch('/api/backend/api/trades/prepare', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          entryMode: 'quick',
          action: 'ORIGINAL',
          topic: topicTrimmed,
          stance,
          userAddress: walletAddress,
          amountUsd: parsedAmount,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as PrepareTradeResponse & {
        error?: string;
      };
      if (!res.ok) {
        throw new Error(json.error || `Prepare failed (HTTP ${res.status})`);
      }

      setSelectedThesisId(json.thesisId);
      onPreparedTrade({
        prepared: json,
        amountUsd: parsedAmount,
        entryMode: 'quick',
        rawText: null,
        isPublic: quickPublic,
      });
    } catch (err) {
      setQuickError(err instanceof Error ? err.message : 'Failed to prepare trade bundle.');
    } finally {
      setIsPreparingQuick(false);
    }
  };

  return (
    <section
      data-conviction={mode === 'quick' ? stance : undefined}
      aria-label="Conviction Composer"
      className="nb-card bg-[var(--surface)] p-5 sm:p-6"
    >
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div
          role="tablist"
          aria-label="Composer mode"
          className="nb-tab-rail"
        >
          <button
            ref={tweetTabRef}
            id={tweetTabId}
            type="button"
            role="tab"
            aria-selected={mode === 'tweet'}
            onClick={() => setMode('tweet')}
            onKeyDown={handleTabKeyDown}
            className="nb-tab inline-flex items-center gap-1.5"
          >
            <MessageSquarePlus className="h-3.5 w-3.5" aria-hidden="true" />
            Tweet Thesis (Free)
          </button>
          <button
            ref={quickTabRef}
            id={quickTabId}
            type="button"
            role="tab"
            aria-selected={mode === 'quick'}
            onClick={() => setMode('quick')}
            onKeyDown={handleTabKeyDown}
            className="nb-tab inline-flex items-center gap-1.5"
          >
            <Rocket className="h-3.5 w-3.5" aria-hidden="true" />
            Quick Conviction
          </button>
        </div>

        <span className="nb-badge bg-[var(--sky-soft)] font-mono text-[11px]">
          {mode === 'tweet' ? 'Zero gas to post' : '1-click Phantom v0 tx'}
        </span>
      </div>

      {/* Tab Panel 1: Free Tweet Thesis */}
      <div
        role="tabpanel"
        aria-labelledby={tweetTabId}
        hidden={mode !== 'tweet'}
      >
        <form onSubmit={(e) => void handleTweetSubmit(e)} noValidate className="space-y-4">
          <div>
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor={tweetInputId}
                className="font-display text-sm font-extrabold tracking-tight"
              >
                Drop your market take <span aria-hidden="true">*</span>
              </label>
              <span className="font-mono text-[11px] font-bold text-[var(--ink-muted)] tabular-nums">
                {rawText.length}/500
              </span>
            </div>

            <textarea
              ref={tweetTextareaRef}
              id={tweetInputId}
              name="rawText"
              required
              minLength={8}
              maxLength={500}
              rows={3}
              value={rawText}
              onChange={(e) => {
                setRawText(e.target.value);
                setDraftError(null);
              }}
              onBlur={() => setTweetTouched(true)}
              aria-invalid={tweetInvalid ? 'true' : 'false'}
              aria-describedby={tweetInvalid ? tweetErrorId : undefined}
              placeholder="e.g. AI capex slows in 2026, NVDA misses earnings and Fed cuts rates twice..."
              className={`nb-input mt-2 min-h-[96px] resize-y py-3 text-sm leading-relaxed ${
                tweetInvalid ? 'user-invalid-fallback' : ''
              }`}
            />

            {tweetInvalid && (
              <p
                id={tweetErrorId}
                className="mt-1.5 flex items-center gap-1.5 text-xs font-bold text-[#991b1b]"
              >
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                Write at least 8 characters describing your market thesis.
              </p>
            )}

            <div className="mt-2.5 flex flex-wrap gap-1.5" aria-label="Sample thesis ideas">
              {SAMPLE_TWEETS.map((sample, idx) => (
                <button
                  key={sample}
                  type="button"
                  onClick={() => {
                    setRawText(sample);
                    setTweetTouched(false);
                    setDraftError(null);
                  }}
                  className="nb-pill-chip bg-[var(--surface-muted)]/70 px-2.5 py-1 text-[11px] hover:bg-[var(--solar-soft)]"
                >
                  <Sparkles className="h-3 w-3 shrink-0" aria-hidden="true" />
                  Sample #{idx + 1}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border-2 border-[#141414] bg-[var(--surface-muted)]/55 px-3.5 py-2.5">
            <label className="flex cursor-pointer items-center gap-2 text-xs font-bold">
              <input
                type="checkbox"
                checked={tweetPublic}
                onChange={(e) => setTweetPublic(e.target.checked)}
                className="h-4 w-4 accent-[#141414]"
              />
              <span>Publish to Social Feed (others can APE or FADE)</span>
            </label>

            <span className="text-[11px] font-semibold text-[var(--ink-muted)]">
              Bloomer builds basket · Doomer writes FADE take
            </span>
          </div>

          {draftError && (
            <div
              role="alert"
              className="nb-card-sm bg-[var(--doom-soft)] px-3.5 py-2.5 text-xs font-bold text-[#7f1d1d]"
            >
              {draftError}
            </div>
          )}

          <button
            type="submit"
            disabled={isDrafting}
            className="nb-btn w-full bg-[var(--solar)] text-sm sm:text-base"
          >
            {isDrafting ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                <span>Bloomer &amp; Doomer compiling basket…</span>
              </>
            ) : (
              <>
                <MessageSquarePlus className="h-4 w-4" aria-hidden="true" />
                <span>Post Thesis (Free)</span>
              </>
            )}
          </button>
        </form>

        {latestDraft?.thesis && (
          <div className="mt-4 space-y-3 rounded-2xl border-2 border-[#141414] bg-[var(--bloom-soft)]/70 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <span className="nb-badge bg-[var(--bloom)] uppercase">
                  Compiled · {latestDraft.verdict}
                </span>
                <span className="text-xs font-extrabold">{latestDraft.thesis.topic}</span>
              </div>
              <button
                type="button"
                disabled={isPreparingDraftApe}
                onClick={() => void handleApeLatestDraft()}
                className="nb-pill-chip bg-[var(--solar)] text-xs font-extrabold hover:bg-[var(--bloom)]"
              >
                {isPreparingDraftApe ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Flame className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                Stake $25 on Your Take
              </button>
            </div>
            <p className="text-xs font-semibold text-[var(--ink-muted)]">
              {latestDraft.causalNarrative}
            </p>
            {latestDraft.counterTake && (
              <p className="rounded-xl border border-[#141414] bg-[var(--solar-soft)] px-3 py-2 text-xs font-bold">
                Doomer FADE Take: {latestDraft.counterTake}
              </p>
            )}
          </div>
        )}
      </div>

      {/* Tab Panel 2: Quick Conviction */}
      <div
        role="tabpanel"
        aria-labelledby={quickTabId}
        hidden={mode !== 'quick'}
      >
        <form onSubmit={(e) => void handleQuickSubmit(e)} noValidate className="space-y-4">
          <TopicCombobox
            value={topic}
            onChange={(next) => {
              setTopic(next);
              setQuickError(null);
            }}
            onBlurValidation={() => setTopicTouched(true)}
            invalid={topicInvalid}
            topics={topics}
            topTopics={topTopics}
            updatedAt={topicsFeed?.updatedAt}
            source={topicsFeed?.source}
            isLoading={isLoadingTopics}
            isRefreshing={isRefreshingTopics}
            onRefresh={() => void refreshTopics(true)}
            inputRef={topicInputRef}
          />

          <fieldset className="space-y-2">
            <legend className="font-display text-sm font-extrabold tracking-tight">
              2. Pick your conviction stance <span aria-hidden="true">*</span>
            </legend>

            <div className="grid grid-cols-2 gap-3">
              <label
                className={`nb-stance-card p-3.5 ${
                  stance === 'doom'
                    ? 'bg-[var(--doom)] shadow-[4px_4px_0_#141414]'
                    : 'bg-[var(--doom-soft)]/55 opacity-80 hover:opacity-100'
                }`}
              >
                <input
                  type="radio"
                  name="stance"
                  value="doom"
                  checked={stance === 'doom'}
                  onChange={() => setStance('doom')}
                  className="visually-hidden"
                />
                <div className="flex items-center gap-2.5">
                  <DoomMascot variant="badge" className="h-9 w-9 shrink-0" />
                  <div>
                    <div className="font-display text-base font-extrabold">DOOM</div>
                    <div className="text-[11px] font-bold text-[var(--ink)]/80">
                      Bearish / Risk-Off
                    </div>
                  </div>
                </div>
              </label>

              <label
                className={`nb-stance-card p-3.5 ${
                  stance === 'bloom'
                    ? 'bg-[var(--bloom)] shadow-[4px_4px_0_#141414]'
                    : 'bg-[var(--bloom-soft)]/60 opacity-80 hover:opacity-100'
                }`}
              >
                <input
                  type="radio"
                  name="stance"
                  value="bloom"
                  checked={stance === 'bloom'}
                  onChange={() => setStance('bloom')}
                  className="visually-hidden"
                />
                <div className="flex items-center gap-2.5">
                  <BloomMascot variant="badge" className="h-9 w-9 shrink-0" />
                  <div>
                    <div className="font-display text-base font-extrabold">BLOOM</div>
                    <div className="text-[11px] font-bold text-[var(--ink)]/80">
                      Bullish / Risk-On
                    </div>
                  </div>
                </div>
              </label>
            </div>
          </fieldset>

          <div>
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor={stakeInputId}
                className="font-display text-sm font-extrabold tracking-tight"
              >
                3. Test USDC Stake <span aria-hidden="true">*</span>
              </label>
              <span className="text-[11px] font-semibold text-[var(--ink-muted)]">
                Min {formatUsd(PROTOCOL_MIN_BET_USD)} · Devnet mUSDC
              </span>
            </div>

            <div className="mt-2 flex flex-wrap items-center gap-2">
              {STAKE_PRESETS.map((preset) => {
                const selected = Number(amountInput) === preset;
                return (
                  <button
                    key={preset}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => {
                      setAmountInput(String(preset));
                      setStakeTouched(false);
                      setQuickError(null);
                    }}
                    className={`nb-pill-chip px-3.5 font-mono ${
                      selected
                        ? 'bg-[var(--solar)]'
                        : 'bg-[var(--surface)] hover:bg-[var(--peach-soft)]'
                    }`}
                  >
                    ${preset}
                  </button>
                );
              })}

              <div className="relative min-w-[110px] flex-1">
                <input
                  id={stakeInputId}
                  name="amountUsd"
                  type="text"
                  inputMode="decimal"
                  required
                  value={amountInput}
                  onChange={(e) => {
                    setAmountInput(e.target.value);
                    setQuickError(null);
                  }}
                  onBlur={() => setStakeTouched(true)}
                  aria-invalid={stakeInvalid ? 'true' : 'false'}
                  aria-describedby={stakeInvalid ? stakeErrorId : undefined}
                  placeholder="25"
                  className={`nb-input min-h-[40px] py-1.5 font-mono text-sm ${
                    stakeInvalid ? 'user-invalid-fallback' : ''
                  }`}
                />
              </div>
            </div>

            {stakeInvalid && (
              <p
                id={stakeErrorId}
                className="mt-1.5 flex items-center gap-1.5 text-xs font-bold text-[#991b1b]"
              >
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                Enter an amount between ${PROTOCOL_MIN_BET_USD} and $10,000.
              </p>
            )}
          </div>

          <label className="flex cursor-pointer items-center gap-2 rounded-2xl border-2 border-[#141414] bg-[var(--surface-muted)]/55 px-3.5 py-2.5 text-xs font-bold">
            <input
              type="checkbox"
              checked={quickPublic}
              onChange={(e) => setQuickPublic(e.target.checked)}
              className="h-4 w-4 accent-[#141414]"
            />
            <span>Share to Social Feed (let others APE or FADE your basket)</span>
          </label>

          {quickError && (
            <div
              role="alert"
              className="nb-card-sm bg-[var(--doom-soft)] px-3.5 py-2.5 text-xs font-bold text-[#7f1d1d]"
            >
              {quickError}
            </div>
          )}

          {!walletAddress ? (
            <button
              type="button"
              onClick={() => setWalletDialogOpen(true)}
              className="nb-btn w-full bg-[var(--solar)] text-sm sm:text-base"
            >
              <Wallet className="h-4 w-4" aria-hidden="true" />
              <span>Connect Phantom / Solflare to Stake</span>
            </button>
          ) : (
            <button
              type="submit"
              disabled={isPreparingQuick}
              className={`nb-btn w-full text-sm sm:text-base ${
                stance === 'doom' ? 'bg-[var(--doom)]' : 'bg-[var(--bloom)]'
              }`}
            >
              {isPreparingQuick ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  <span>Building 1-Click Phantom Bundle…</span>
                </>
              ) : (
                <>
                  <Rocket className="h-4 w-4" aria-hidden="true" />
                  <span>
                    Deploy {stance.toUpperCase()} ({formatUsd(Number.isFinite(parsedAmount) ? parsedAmount : 0)})
                  </span>
                </>
              )}
            </button>
          )}
        </form>
      </div>
    </section>
  );
}
