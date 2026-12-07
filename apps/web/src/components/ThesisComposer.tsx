'use client';

import type { DraftThesisResponse, PrepareTradeResponse } from '@doomorbloom/shared';
import {
  AlertTriangle,
  ArrowRight,
  Flame,
  Loader2,
  MessageSquarePlus,
  Sparkles,
} from 'lucide-react';
import Link from 'next/link';
import { useId, useRef, useState, type FormEvent } from 'react';
import { useAppState } from '@/components/AppContext';
import { AgentAvatar } from '@/components/Mascots';
import type { PendingPreparedTrade } from '@/components/TradeConfirmDialog';

const DRAFT_STAKE_PRESETS = [10, 25, 50, 100] as const;

const SAMPLE_TWEETS: Array<{ label: string; text: string }> = [
  {
    label: 'AI Capex Slowdown',
    text: 'AI capex slows in 2026 while Fed cuts rates twice — tech valuations cool off.',
  },
  {
    label: 'BTC ETF Inflows',
    text: 'Bitcoin breaks new highs as ETF inflows accelerate and macro liquidity expands.',
  },
  {
    label: 'Tariff Inflation',
    text: 'Geopolitical tariff escalation keeps inflation sticky and delays rate cuts.',
  },
];

interface ThesisComposerProps {
  onPreparedTrade: (pending: PendingPreparedTrade) => void;
}

export function ThesisComposer({ onPreparedTrade }: ThesisComposerProps) {
  const tweetInputId = useId();
  const tweetErrorId = useId();
  const tweetTextareaRef = useRef<HTMLTextAreaElement | null>(null);

  const {
    walletAddress,
    setWalletDialogOpen,
    refreshSnapshot,
    setSelectedThesisId,
  } = useAppState();

  const [rawText, setRawText] = useState('');
  const [tweetTouched, setTweetTouched] = useState(false);
  const [tweetPublic, setTweetPublic] = useState(true);
  const [isDrafting, setIsDrafting] = useState(false);
  const [draftError, setDraftError] = useState<string | null>(null);
  const [latestDraft, setLatestDraft] = useState<DraftThesisResponse | null>(null);
  const [draftStakeUsd, setDraftStakeUsd] = useState<number>(25);
  const [isPreparingDraftApe, setIsPreparingDraftApe] = useState(false);

  const tweetTrimmed = rawText.trim();
  const tweetInvalid = tweetTouched && tweetTrimmed.length < 8;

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
          amountUsd: draftStakeUsd,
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
        amountUsd: draftStakeUsd,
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

  return (
    <section
      aria-label="Tweet Thesis Composer"
      className="nb-card flex h-full flex-col justify-between bg-[var(--surface)] p-5 sm:p-6"
    >
      <div>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="inline-flex h-9 w-9 items-center justify-center rounded-xl border-2 border-[#141414] bg-[var(--solar)] shadow-[2px_2px_0_#141414]">
              <MessageSquarePlus className="h-4 w-4" aria-hidden="true" />
            </span>
            <div>
              <h2 className="font-display text-base font-extrabold tracking-tight sm:text-lg">
                Tweet Thesis
              </h2>
              <p className="text-[11px] font-semibold text-[var(--ink-muted)]">
                Compile a multi-market basket in plain English
              </p>
            </div>
          </div>

          <span className="nb-badge bg-[var(--sky-soft)] font-mono text-[11px]">
            Zero gas to post
          </span>
        </div>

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
              rows={4}
              value={rawText}
              onChange={(e) => {
                setRawText(e.target.value);
                setDraftError(null);
              }}
              onBlur={() => setTweetTouched(true)}
              aria-invalid={tweetInvalid ? 'true' : 'false'}
              aria-describedby={tweetInvalid ? tweetErrorId : undefined}
              placeholder="e.g. AI capex slows in 2026, NVDA misses earnings and Fed cuts rates twice..."
              className={`nb-input mt-2 min-h-[112px] resize-y py-3 text-sm leading-relaxed ${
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
              {SAMPLE_TWEETS.map((sample) => (
                <button
                  key={sample.label}
                  type="button"
                  onClick={() => {
                    setRawText(sample.text);
                    setTweetTouched(false);
                    setDraftError(null);
                  }}
                  className="nb-pill-chip bg-[var(--surface-muted)]/70 px-2.5 py-1 text-[11px] hover:bg-[var(--solar-soft)]"
                >
                  <Sparkles className="h-3 w-3 shrink-0" aria-hidden="true" />
                  {sample.label}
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
            </div>

            <p className="text-xs font-semibold text-[var(--ink-muted)]">
              {latestDraft.causalNarrative}
            </p>

            {latestDraft.counterTake && (
              <div className="flex items-start gap-2 rounded-xl border border-[#141414] bg-[var(--solar-soft)] px-3 py-2 text-xs">
                <AgentAvatar role="critic" className="mt-0.5 h-5 w-5 shrink-0" />
                <span className="font-bold">
                  Doomer FADE Take: {latestDraft.counterTake}
                </span>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#141414]/20 pt-2.5">
              <div className="flex items-center gap-1" role="group" aria-label="Select stake amount">
                {DRAFT_STAKE_PRESETS.map((amt) => (
                  <button
                    key={amt}
                    type="button"
                    aria-pressed={draftStakeUsd === amt}
                    onClick={() => setDraftStakeUsd(amt)}
                    className={`nb-pill-chip min-h-[32px] px-2.5 font-mono text-[11px] ${
                      draftStakeUsd === amt
                        ? 'bg-[var(--solar)]'
                        : 'bg-[var(--surface)] hover:bg-[var(--peach-soft)]'
                    }`}
                  >
                    ${amt}
                  </button>
                ))}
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
                Stake ${draftStakeUsd} on Your Take
              </button>
            </div>
          </div>
        )}
      </div>

      <div className="mt-4 flex items-center justify-between gap-2 border-t-2 border-[#141414]/12 pt-3 text-xs font-semibold text-[var(--ink-muted)]">
        <span>Want a direct single-topic DOOM or BLOOM bet?</span>
        <Link
          href="/doblo"
          className="inline-flex items-center gap-1 font-extrabold text-[var(--ink)] underline decoration-2 underline-offset-2 hover:text-[#1d4ed8]"
        >
          Open Doblo
          <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
        </Link>
      </div>
    </section>
  );
}
