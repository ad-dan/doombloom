'use client';

import type { PrepareTradeResponse, ThesisStance } from '@doomorbloom/shared';
import { Loader2, Wallet } from 'lucide-react';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { useAppState } from '@/components/AppContext';
import { BloomMascot, DoomMascot } from '@/components/Mascots';
import { TopicCombobox } from '@/components/TopicCombobox';
import type { PendingPreparedTrade } from '@/components/TradeConfirmDialog';
import {
  UI_DEFAULT_BET_USD,
  UI_MAX_BET_USD,
  UI_MIN_BET_USD,
  UsdcAmountInput,
} from '@/components/UsdcAmountInput';
import { formatUsd } from '@/lib/format';

interface DobloComposerProps {
  onPreparedTrade: (pending: PendingPreparedTrade) => void;
}

export function DobloComposer({ onPreparedTrade }: DobloComposerProps) {
  const stakeInputId = useId();
  const stakeErrorId = useId();
  const topicInputRef = useRef<HTMLInputElement | null>(null);

  const {
    walletAddress,
    setWalletDialogOpen,
    depositBalance,
    topics,
    topTopics,
    topicsFeed,
    isLoadingTopics,
    isRefreshingTopics,
    refreshTopics,
    setSelectedThesisId,
  } = useAppState();

  const [topic, setTopic] = useState('');
  const [topicTouched, setTopicTouched] = useState(false);
  const [stance, setStance] = useState<ThesisStance>('bloom');

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const paramTopic = params.get('topic')?.trim();
    const paramStance = params.get('stance')?.trim().toLowerCase();
    if (paramTopic) {
      setTopic(paramTopic);
    }
    if (paramStance === 'doom' || paramStance === 'bloom') {
      setStance(paramStance);
    }
  }, []);
  const [amountInput, setAmountInput] = useState(UI_DEFAULT_BET_USD);
  const [stakeTouched, setStakeTouched] = useState(false);
  const [quickPublic, setQuickPublic] = useState(true);
  const [isPreparingQuick, setIsPreparingQuick] = useState(false);
  const [quickError, setQuickError] = useState<string | null>(null);

  const topicTrimmed = topic.trim();
  const topicInvalid = topicTouched && topicTrimmed.length < 2;

  const parsedAmount = Number(amountInput);
  const stakeInvalid =
    stakeTouched &&
    (!Number.isFinite(parsedAmount) ||
      parsedAmount < UI_MIN_BET_USD ||
      parsedAmount > UI_MAX_BET_USD);

  const insufficientBalance =
    walletAddress !== null &&
    depositBalance !== null &&
    Number.isFinite(parsedAmount) &&
    parsedAmount > 0 &&
    depositBalance < parsedAmount;

  const handleQuickSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setTopicTouched(true);
    setStakeTouched(true);
    setQuickError(null);

    if (topicTrimmed.length < 2) {
      topicInputRef.current?.focus();
      return;
    }
    if (
      !Number.isFinite(parsedAmount) ||
      parsedAmount < UI_MIN_BET_USD ||
      parsedAmount > UI_MAX_BET_USD
    ) {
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
        throw new Error(json.error || `Request failed (${res.status})`);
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
      setQuickError(err instanceof Error ? err.message : 'Could not prepare trade.');
    } finally {
      setIsPreparingQuick(false);
    }
  };

  return (
    <section
      data-conviction={stance}
      aria-label="Quick bet"
      className="nb-card bg-[var(--surface)] p-4 sm:p-5"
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
            Stance
          </legend>

          <div className="grid grid-cols-2 gap-3">
            <label
              className={`nb-stance-card p-3.5 ${
                stance === 'doom'
                  ? 'bg-[var(--doom)] shadow-[4px_4px_0_var(--shadow-color)]'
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
                  <div
                    className={`text-[11px] font-bold ${
                      stance === 'doom'
                        ? 'text-[var(--ink-on-accent)]/80'
                        : 'text-[var(--ink)]/80'
                    }`}
                  >
                    Bet against
                  </div>
                </div>
              </div>
            </label>

            <label
              className={`nb-stance-card p-3.5 ${
                stance === 'bloom'
                  ? 'bg-[var(--bloom)] shadow-[4px_4px_0_var(--shadow-color)]'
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
                  <div
                    className={`text-[11px] font-bold ${
                      stance === 'bloom'
                        ? 'text-[var(--ink-on-accent)]/80'
                        : 'text-[var(--ink)]/80'
                    }`}
                  >
                    Bet for
                  </div>
                </div>
              </div>
            </label>
          </div>
        </fieldset>

        <UsdcAmountInput
          id={stakeInputId}
          value={amountInput}
          onChange={(next) => {
            setAmountInput(next);
            setQuickError(null);
          }}
          onBlur={() => setStakeTouched(true)}
          minUsd={UI_MIN_BET_USD}
          maxUsd={UI_MAX_BET_USD}
          balance={depositBalance}
          walletConnected={Boolean(walletAddress)}
          invalid={stakeInvalid}
          errorId={stakeErrorId}
          accentColor={stance === 'doom' ? 'var(--doom)' : 'var(--bloom)'}
          insufficientBalance={insufficientBalance}
        />

        {quickError && (
          <div
            role="alert"
            className="nb-card-sm bg-[var(--doom-soft)] px-3.5 py-2 text-xs font-bold text-[var(--tone-negative)]"
          >
            {quickError}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <label className="flex cursor-pointer items-center gap-2 text-xs font-bold text-[var(--ink-muted)]">
            <input
              type="checkbox"
              checked={quickPublic}
              onChange={(e) => setQuickPublic(e.target.checked)}
              className="h-4 w-4 accent-[#141414]"
            />
            <span>Share to feed</span>
          </label>

          {!walletAddress ? (
            <button
              type="button"
              onClick={() => setWalletDialogOpen(true)}
              className="nb-btn bg-[var(--solar)] px-6 text-sm"
            >
              <Wallet className="h-4 w-4" aria-hidden="true" />
              <span>Connect Wallet</span>
            </button>
          ) : (
            <button
              type="submit"
              disabled={isPreparingQuick}
              className={`nb-btn px-6 text-sm ${
                stance === 'doom' ? 'bg-[var(--doom)]' : 'bg-[var(--bloom)]'
              }`}
            >
              {isPreparingQuick ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  <span>Preparing…</span>
                </>
              ) : (
                <span>
                  Bet {stance.toUpperCase()} · {formatUsd(Number.isFinite(parsedAmount) ? parsedAmount : 0)}
                </span>
              )}
            </button>
          )}
        </div>
      </form>
    </section>
  );
}
