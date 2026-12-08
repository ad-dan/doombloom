'use client';

import type {
  DailyThesisPromptsResponse,
  DraftThesisResponse,
  LinkedTweetPreview,
  PrepareTradeResponse,
  ThesisPromptOption,
} from '@doomorbloom/shared';
import {
  CURATED_THESIS_PROMPT_POOL,
  attachTweetSourceToRawText,
  isCryptoRelatedPrompt,
  isStandaloneTweetUrl,
  parseTweetStatusUrl,
} from '@doomorbloom/shared';
import {
  AlertTriangle,
  ExternalLink,
  Flame,
  Link2,
  Loader2,
  Shuffle,
  X,
} from 'lucide-react';
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type FormEvent,
} from 'react';
import { useAppState } from '@/components/AppContext';
import type { PendingPreparedTrade } from '@/components/TradeConfirmDialog';
import {
  UI_DEFAULT_BET_USD,
  UI_MAX_BET_USD,
  UI_MIN_BET_USD,
  UsdcAmountInput,
} from '@/components/UsdcAmountInput';
import { formatUsd } from '@/lib/format';

const VISIBLE_PROMPT_COUNT = 3;
const INITIAL_PROMPT_OPTIONS: ThesisPromptOption[] = CURATED_THESIS_PROMPT_POOL.slice(0, 6);

interface ThesisComposerProps {
  onPreparedTrade: (pending: PendingPreparedTrade) => void;
}

export function ThesisComposer({ onPreparedTrade }: ThesisComposerProps) {
  const tweetInputId = useId();
  const tweetErrorId = useId();
  const draftStakeInputId = useId();
  const tweetTextareaRef = useRef<HTMLTextAreaElement | null>(null);

  const {
    walletAddress,
    setWalletDialogOpen,
    depositBalance,
    refreshSnapshot,
    setSelectedThesisId,
  } = useAppState();

  const [rawText, setRawText] = useState('');
  const [linkedTweet, setLinkedTweet] = useState<LinkedTweetPreview | null>(null);
  const [showTweetUrlInput, setShowTweetUrlInput] = useState(false);
  const [tweetUrlInput, setTweetUrlInput] = useState('');
  const [isImportingTweet, setIsImportingTweet] = useState(false);
  const [tweetImportError, setTweetImportError] = useState<string | null>(null);
  const [promptOptions, setPromptOptions] = useState<ThesisPromptOption[]>(
    INITIAL_PROMPT_OPTIONS,
  );
  const [promptOffset, setPromptOffset] = useState(0);

  const importTweetFromUrl = useCallback(async (urlToFetch: string) => {
    const parsed = parseTweetStatusUrl(urlToFetch);
    if (!parsed) {
      setTweetImportError('Paste a valid X / Twitter post URL (e.g. https://x.com/user/status/...).');
      return;
    }

    setIsImportingTweet(true);
    setTweetImportError(null);
    setDraftError(null);
    try {
      const res = await fetch(
        `/api/tweet-oembed?url=${encodeURIComponent(parsed.canonicalUrl)}`,
      );
      const json = (await res.json().catch(() => ({}))) as LinkedTweetPreview & {
        error?: string;
      };
      if (!res.ok) {
        throw new Error(json.error || `Could not load post (${res.status})`);
      }

      setLinkedTweet(json);
      setRawText(json.text.slice(0, 500));
      setTweetTouched(false);
      setShowTweetUrlInput(false);
      setTweetUrlInput('');
    } catch (err) {
      setTweetImportError(
        err instanceof Error ? err.message : 'Could not load that X post.',
      );
    } finally {
      setIsImportingTweet(false);
    }
  }, []);

  const handleTextareaPaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const pasted = e.clipboardData.getData('text').trim();
    if (!pasted || !isStandaloneTweetUrl(pasted)) return;
    // Only auto-import when the box is empty or fully selected
    const el = e.currentTarget;
    const replacesAll =
      rawText.trim().length === 0 ||
      (el.selectionStart === 0 && el.selectionEnd === rawText.length);
    if (!replacesAll) return;

    e.preventDefault();
    void importTweetFromUrl(pasted);
  };

  useEffect(() => {
    const q = new URLSearchParams(window.location.search).get('q')?.trim();
    if (q) {
      setRawText(q);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/thesis-prompts', { signal: controller.signal })
      .then((res) => (res.ok ? (res.json() as Promise<DailyThesisPromptsResponse>) : null))
      .then((data) => {
        if (!data || !Array.isArray(data.prompts)) return;
        const safe = data.prompts.filter(
          (item) =>
            item &&
            typeof item.label === 'string' &&
            typeof item.text === 'string' &&
            item.label.trim().length > 0 &&
            item.text.trim().length > 0 &&
            !isCryptoRelatedPrompt(item.label, item.text),
        );
        if (safe.length > 0) {
          setPromptOptions(safe);
          setPromptOffset(0);
        }
      })
      .catch(() => {
        // Keep curated fallback prompts on transient fetch failure
      });

    return () => controller.abort();
  }, []);

  const visiblePrompts = useMemo(() => {
    if (promptOptions.length <= VISIBLE_PROMPT_COUNT) return promptOptions;
    const out: ThesisPromptOption[] = [];
    for (let i = 0; i < VISIBLE_PROMPT_COUNT; i++) {
      out.push(promptOptions[(promptOffset + i) % promptOptions.length]);
    }
    return out;
  }, [promptOffset, promptOptions]);

  const handleShufflePrompts = () => {
    if (promptOptions.length <= VISIBLE_PROMPT_COUNT) return;
    setPromptOffset((prev) => (prev + VISIBLE_PROMPT_COUNT) % promptOptions.length);
  };
  const [tweetTouched, setTweetTouched] = useState(false);
  const [tweetPublic, setTweetPublic] = useState(true);
  const [isDrafting, setIsDrafting] = useState(false);
  const [draftError, setDraftError] = useState<string | null>(null);
  const [latestDraft, setLatestDraft] = useState<DraftThesisResponse | null>(null);
  const [draftStakeInput, setDraftStakeInput] = useState(UI_DEFAULT_BET_USD);
  const [draftStakeTouched, setDraftStakeTouched] = useState(false);
  const [isPreparingDraftApe, setIsPreparingDraftApe] = useState(false);

  const parsedDraftStake = Number(draftStakeInput);
  const draftStakeInvalid =
    draftStakeTouched &&
    (!Number.isFinite(parsedDraftStake) ||
      parsedDraftStake < UI_MIN_BET_USD ||
      parsedDraftStake > UI_MAX_BET_USD);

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
      const finalRawText = linkedTweet
        ? attachTweetSourceToRawText(tweetTrimmed, linkedTweet, 780)
        : tweetTrimmed;

      const res = await fetch('/api/backend/api/theses/draft', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          entryMode: 'tweet',
          rawText: finalRawText,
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
      setLinkedTweet(null);
      setTweetImportError(null);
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
    setDraftStakeTouched(true);
    if (
      !Number.isFinite(parsedDraftStake) ||
      parsedDraftStake < UI_MIN_BET_USD ||
      parsedDraftStake > UI_MAX_BET_USD
    ) {
      document.getElementById(draftStakeInputId)?.focus();
      return;
    }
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
          amountUsd: parsedDraftStake,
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
        amountUsd: parsedDraftStake,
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
                setTweetImportError(null);
              }}
              onPaste={handleTextareaPaste}
              onBlur={() => setTweetTouched(true)}
              aria-invalid={tweetInvalid ? 'true' : 'false'}
              aria-describedby={tweetInvalid ? tweetErrorId : undefined}
              placeholder="What do you think happens next? Write a take or paste an X post link..."
              className={`nb-input min-h-[96px] resize-y py-3 pr-14 text-sm leading-relaxed sm:text-base ${
                tweetInvalid ? 'user-invalid-fallback' : ''
              }`}
            />
            {isImportingTweet && (
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center rounded-xl bg-[var(--surface)]/80 backdrop-blur-[1px]">
                <span className="inline-flex items-center gap-1.5 rounded-full border-2 border-[var(--border)] bg-[var(--solar-soft)] px-3 py-1 text-xs font-extrabold">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  Importing post from X…
                </span>
              </div>
            )}
            <span className="pointer-events-none absolute right-3 bottom-2.5 font-mono text-[11px] font-bold text-[var(--ink-muted)] tabular-nums">
              {rawText.length}/500
            </span>
          </div>

          {linkedTweet && (
            <div className="mt-2 flex items-center justify-between gap-2 rounded-xl border-2 border-[var(--border)] bg-[var(--sky-soft)]/70 px-3 py-1.5 text-xs">
              <div className="flex min-w-0 items-center gap-1.5">
                <Link2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span className="truncate font-bold">
                  Linked X post by{' '}
                  <a
                    href={linkedTweet.url}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-0.5 underline decoration-[var(--ink-muted)] underline-offset-2 hover:text-[var(--ink)]"
                  >
                    {linkedTweet.authorHandle
                      ? `@${linkedTweet.authorHandle}`
                      : linkedTweet.authorName}
                    <ExternalLink className="h-3 w-3 shrink-0" aria-hidden="true" />
                  </a>
                </span>
              </div>
              <button
                type="button"
                onClick={() => setLinkedTweet(null)}
                aria-label="Remove linked X post"
                className="shrink-0 rounded-full p-0.5 hover:bg-black/10"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          )}

          {showTweetUrlInput && (
            <div className="mt-2 flex flex-wrap items-center gap-2 rounded-xl border-2 border-[var(--border)] bg-[var(--surface-muted)]/60 p-2">
              <input
                type="url"
                value={tweetUrlInput}
                onChange={(e) => {
                  setTweetUrlInput(e.target.value);
                  setTweetImportError(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void importTweetFromUrl(tweetUrlInput);
                  }
                }}
                placeholder="https://x.com/username/status/..."
                aria-label="X post URL"
                className="nb-input min-h-[36px] flex-1 py-1.5 text-xs"
              />
              <button
                type="button"
                disabled={isImportingTweet || !tweetUrlInput.trim()}
                onClick={() => void importTweetFromUrl(tweetUrlInput)}
                className="nb-btn min-h-[36px] bg-[var(--sky-soft)] px-3 py-1 text-xs font-extrabold hover:bg-[var(--solar)] disabled:opacity-50"
              >
                {isImportingTweet ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  'Import'
                )}
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowTweetUrlInput(false);
                  setTweetUrlInput('');
                  setTweetImportError(null);
                }}
                aria-label="Cancel tweet link"
                className="rounded-full p-1 hover:bg-black/10"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          )}

          {tweetImportError && (
            <p className="mt-1.5 flex items-center gap-1.5 text-xs font-bold text-[var(--tone-danger)]">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              {tweetImportError}
            </p>
          )}

          {tweetInvalid && (
            <p
              id={tweetErrorId}
              className="mt-1.5 flex items-center gap-1.5 text-xs font-bold text-[var(--tone-danger)]"
            >
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              Write at least 8 characters.
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5" aria-label="Examples">
          {visiblePrompts.map((sample) => (
            <button
              key={sample.id}
              type="button"
              onClick={() => {
                setRawText(sample.text);
                setLinkedTweet(null);
                setTweetImportError(null);
                setTweetTouched(false);
                setDraftError(null);
              }}
              className="nb-pill-chip min-h-[30px] bg-[var(--surface-muted)]/70 px-2.5 py-0.5 text-[11px] hover:bg-[var(--solar-soft)]"
            >
              {sample.label}
            </button>
          ))}
          {promptOptions.length > VISIBLE_PROMPT_COUNT && (
            <button
              type="button"
              onClick={handleShufflePrompts}
              aria-label="Show more thesis ideas"
              title="More ideas"
              className="nb-pill-chip min-h-[30px] bg-[var(--surface)] px-2 py-0.5 text-[11px] text-[var(--ink-muted)] hover:bg-[var(--solar-soft)] hover:text-[var(--ink)]"
            >
              <Shuffle className="h-3 w-3" aria-hidden="true" />
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setShowTweetUrlInput((prev) => !prev);
              setTweetImportError(null);
            }}
            aria-pressed={showTweetUrlInput}
            className="nb-pill-chip min-h-[30px] bg-[var(--sky-soft)]/70 px-2.5 py-0.5 text-[11px] hover:bg-[var(--sky-soft)]"
          >
            <Link2 className="h-3 w-3" aria-hidden="true" />
            <span>Link X post</span>
          </button>
        </div>

        {draftError && (
          <div
            role="alert"
            className="nb-card-sm bg-[var(--doom-soft)] px-3.5 py-2 text-xs font-bold text-[var(--tone-negative)]"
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
        <div className="mt-4 space-y-3 rounded-2xl border-2 border-[var(--border)] bg-[var(--bloom-soft)]/70 p-4">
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
            <details className="nb-details rounded-xl border border-[var(--border-medium)] bg-[var(--solar-soft)] px-3 py-1.5 text-xs">
              <summary className="cursor-pointer font-bold">The other side</summary>
              <p className="mt-1 font-medium text-[var(--ink-muted)]">
                {latestDraft.counterTake}
              </p>
            </details>
          )}

          <div className="space-y-3 border-t border-[var(--border-subtle)] pt-3">
            <UsdcAmountInput
              id={draftStakeInputId}
              label="Stake"
              value={draftStakeInput}
              onChange={(next) => {
                setDraftStakeInput(next);
                setDraftError(null);
              }}
              onBlur={() => setDraftStakeTouched(true)}
              minUsd={UI_MIN_BET_USD}
              maxUsd={UI_MAX_BET_USD}
              balance={depositBalance}
              walletConnected={Boolean(walletAddress)}
              invalid={draftStakeInvalid}
              accentColor="var(--bloom)"
            />

            <button
              type="button"
              disabled={isPreparingDraftApe}
              onClick={() => void handleApeLatestDraft()}
              className="nb-btn w-full bg-[var(--solar)] text-xs font-extrabold hover:bg-[var(--bloom)]"
            >
              {isPreparingDraftApe ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Flame className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>
                Stake {formatUsd(Number.isFinite(parsedDraftStake) ? parsedDraftStake : 0)}
              </span>
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
