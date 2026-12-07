'use client';

import type { PrepareTradeResponse, ThesisStance } from '@doomorbloom/shared';
import { PROTOCOL_MIN_BET_USD } from '@doomorbloom/shared';
import { AlertTriangle, Coins, Loader2, Wallet } from 'lucide-react';
import { useId, useRef, useState, type FormEvent } from 'react';
import { useAppState } from '@/components/AppContext';
import { BloomMascot, DoomMascot } from '@/components/Mascots';
import { TopicCombobox } from '@/components/TopicCombobox';
import type { PendingPreparedTrade } from '@/components/TradeConfirmDialog';
import { formatUsd } from '@/lib/format';

const STAKE_PRESETS = [10, 25, 50, 100] as const;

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
    usdcBalance,
    isMintingFaucet,
    mintTestUsdc,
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
  const [amountInput, setAmountInput] = useState('25');
  const [stakeTouched, setStakeTouched] = useState(false);
  const [quickPublic, setQuickPublic] = useState(true);
  const [isPreparingQuick, setIsPreparingQuick] = useState(false);
  const [quickError, setQuickError] = useState<string | null>(null);

  const topicTrimmed = topic.trim();
  const topicInvalid = topicTouched && topicTrimmed.length < 2;

  const parsedAmount = Number(amountInput);
  const stakeInvalid =
    stakeTouched &&
    (!Number.isFinite(parsedAmount) || parsedAmount < PROTOCOL_MIN_BET_USD || parsedAmount > 10_000);

  const insufficientBalance =
    walletAddress !== null &&
    usdcBalance !== null &&
    Number.isFinite(parsedAmount) &&
    parsedAmount > 0 &&
    usdcBalance < parsedAmount;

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
                    Bet against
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
                    Bet for
                  </div>
                </div>
              </div>
            </label>
          </div>
        </fieldset>

        <div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label
              htmlFor={stakeInputId}
              className="font-display text-sm font-extrabold tracking-tight"
            >
              Amount
            </label>
            <span className="text-[11px] font-semibold text-[var(--ink-muted)] tabular-nums">
              {walletAddress && usdcBalance !== null
                ? `Balance ${formatUsd(usdcBalance)}`
                : `Min ${formatUsd(PROTOCOL_MIN_BET_USD)}`}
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
              Enter ${PROTOCOL_MIN_BET_USD} to $10,000.
            </p>
          )}

          {insufficientBalance && (
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border-2 border-[#141414] bg-[var(--solar-soft)] px-3 py-2 text-xs font-bold">
              <span>Balance below {formatUsd(parsedAmount)}.</span>
              <button
                type="button"
                onClick={() => void mintTestUsdc()}
                disabled={isMintingFaucet}
                className="nb-pill-chip min-h-[30px] bg-[var(--bloom)] px-2.5 text-[11px]"
              >
                {isMintingFaucet ? (
                  <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                ) : (
                  <Coins className="h-3 w-3" aria-hidden="true" />
                )}
                Get USDC
              </button>
            </div>
          )}
        </div>

        {quickError && (
          <div
            role="alert"
            className="nb-card-sm bg-[var(--doom-soft)] px-3.5 py-2 text-xs font-bold text-[#7f1d1d]"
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
