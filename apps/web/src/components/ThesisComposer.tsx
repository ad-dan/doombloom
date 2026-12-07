'use client';

import type { DraftThesisResponse, PrepareTradeResponse } from '@doomorbloom/shared';
import { AlertTriangle, Flame, Loader2, X } from 'lucide-react';
import { useId, useRef, useState, type FormEvent } from 'react';
import { useAppState } from '@/components/AppContext';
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
        throw new Error(json.error || `Request failed (${res.status})`);
      }

      setLatestDraft(json);
      setRawText('');
      setTweetTouched(false);
      if (json.thesis?.id) {
        setSelectedThesisId(json.thesis.id);
      }
      await refreshSnapshot();
    } catch (err) {
      setDraftError(err instanceof Error ? err.message : 'Could not post thesis.');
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
        throw new Error(json.error || `Request failed (${res.status})`);
      }
      onPreparedTrade({
        prepared: json,
        amountUsd: draftStakeUsd,
        entryMode: 'tweet',
        rawText: latestDraft.thesis.raw_text ?? null,
        isPublic: latestDraft.thesis.is_public ?? true,
      });
    } catch (err) {
      setDraftError(err instanceof Error ? err.message : 'Could not prepare trade.');
    } finally {
      setIsPreparingDraftApe(false);
    }
  };

  return (
    <section
      aria-label="Post a thesis"
      className="nb-card bg-[var(--surface)] p-4 sm:p-5"
    >
      <form onSubmit={(e) => void handleTweetSubmit(e)} noValidate className="space-y-3">
        <div>
          <label htmlFor={tweetInputId} className="visually-hidden">
            Your market thesis
          </label>
          <div className="relative">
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
              placeholder="What do you think happens next? e.g. Fed cuts rates twice in 2026..."
              className={`nb-input min-h-[96px] resize-y py-3 pr-14 text-sm leading-relaxed sm:text-base ${
                tweetInvalid ? 'user-invalid-fallback' : ''
              }`}
            />
            <span className="pointer-events-none absolute right-3 bottom-2.5 font-mono text-[11px] font-bold text-[var(--ink-muted)] tabular-nums">
              {rawText.length}/500
            </span>
          </div>

          {tweetInvalid && (
            <p
              id={tweetErrorId}
              className="mt-1.5 flex items-center gap-1.5 text-xs font-bold text-[#991b1b]"
            >
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              Write at least 8 characters.
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5" aria-label="Examples">
          {SAMPLE_TWEETS.map((sample) => (
            <button
              key={sample.label}
              type="button"
              onClick={() => {
                setRawText(sample.text);
                setTweetTouched(false);
                setDraftError(null);
              }}
              className="nb-pill-chip min-h-[30px] bg-[var(--surface-muted)]/70 px-2.5 py-0.5 text-[11px] hover:bg-[var(--solar-soft)]"
            >
              {sample.label}
            </button>
          ))}
        </div>

        {draftError && (
          <div
            role="alert"
            className="nb-card-sm bg-[var(--doom-soft)] px-3.5 py-2 text-xs font-bold text-[#7f1d1d]"
          >
            {draftError}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <label className="flex cursor-pointer items-center gap-2 text-xs font-bold text-[var(--ink-muted)]">
            <input
              type="checkbox"
              checked={tweetPublic}
              onChange={(e) => setTweetPublic(e.target.checked)}
              className="h-4 w-4 accent-[#141414]"
            />
            <span>Share to feed</span>
          </label>

          <button
            type="submit"
            disabled={isDrafting}
            className="nb-btn bg-[var(--solar)] px-6 text-sm"
          >
            {isDrafting ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                <span>Posting…</span>
              </>
            ) : (
              <span>Post Thesis</span>
            )}
          </button>
        </div>
      </form>

      {latestDraft?.thesis && (
        <div className="mt-4 space-y-3 rounded-2xl border-2 border-[#141414] bg-[var(--bloom-soft)]/70 p-4">
          <div className="flex items-start justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="nb-badge bg-[var(--bloom)] uppercase">
                {latestDraft.thesis.stance}
              </span>
              <span className="text-sm font-extrabold">{latestDraft.thesis.topic}</span>
            </div>
            <button
              type="button"
              onClick={() => setLatestDraft(null)}
              aria-label="Dismiss draft preview"
              className="rounded-full p-1 hover:bg-black/10"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          <p className="text-xs font-semibold text-[var(--ink-muted)]">
            {latestDraft.causalNarrative}
          </p>

          {latestDraft.counterTake && (
            <details className="nb-details rounded-xl border border-[#141414]/40 bg-[var(--solar-soft)] px-3 py-1.5 text-xs">
              <summary className="cursor-pointer font-bold">Counter-take</summary>
              <p className="mt-1 font-medium text-[var(--ink-muted)]">
                {latestDraft.counterTake}
              </p>
            </details>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#141414]/15 pt-2.5">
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
              Stake ${draftStakeUsd}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
