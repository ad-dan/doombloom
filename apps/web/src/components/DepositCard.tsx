'use client';

import {
  PROTOCOL_MIN_BET_USD,
  SEPOLIA_ADDRESSES,
  type ThesisStance,
} from '@doomorbloom/shared';
import {
  AlertTriangle,
  ArrowRight,
  ArrowUpRight,
  Check,
  DollarSign,
  Loader2,
  Rocket,
  Sparkles,
  Wallet,
} from 'lucide-react';
import Link from 'next/link';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { Hex } from 'viem';
import {
  useChainId,
  useConnect,
  useConnection,
  useSwitchChain,
} from 'wagmi';
import { sepolia } from 'wagmi/chains';
import { useAppState } from '@/components/AppContext';
import { BloomMascot, DoomMascot } from '@/components/Mascots';
import { TopicCombobox } from '@/components/TopicCombobox';
import { etherscanAddressUrl, formatUsd, truncateHex } from '@/lib/format';

const USD_PRESETS = ['0.5', '1', '2', '5'] as const;

export interface SubmittedDepositNotice {
  thesisId?: string;
  onchainThesisId?: Hex;
  topic: string;
  stance: ThesisStance;
}

interface DepositCardProps {
  adminMode?: boolean;
  onThesisSubmitted: (notice: SubmittedDepositNotice) => void;
}

export function DepositCard({ adminMode = false, onThesisSubmitted }: DepositCardProps) {
  const {
    topics,
    topTopics,
    topicsFeed,
    isLoadingTopics,
    isRefreshingTopics,
    refreshTopics,
    walletSummary,
    refreshWallet,
    ensureSiweSession,
  } = useAppState();
  const { address, isConnected } = useConnection();
  const chainId = useChainId();
  const { connectors, mutateAsync: connectAsync, isPending: isConnecting } = useConnect();
  const { mutateAsync: switchChainAsync, isPending: isSwitching } = useSwitchChain();

  const topicInputRef = useRef<HTMLInputElement | null>(null);
  const amountInputRef = useRef<HTMLInputElement | null>(null);
  const hasUserEditedTopicRef = useRef(false);

  const [topic, setTopic] = useState(topTopics[0]?.topic ?? 'Fed Rates');
  const [stance, setStance] = useState<ThesisStance>('doom');
  const [amountUsd, setAmountUsd] = useState('1');
  const [topicTouched, setTopicTouched] = useState(false);
  const [amountTouched, setAmountTouched] = useState(false);
  const [phase, setPhase] = useState<'idle' | 'authenticating' | 'submitting' | 'done'>('idle');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!hasUserEditedTopicRef.current && topicsFeed?.topTopics[0]?.topic) {
      setTopic(topicsFeed.topTopics[0].topic);
    }
  }, [topicsFeed]);

  const marketSimAddress = SEPOLIA_ADDRESSES.contracts.marketSim;
  const isWrongChain = isConnected && chainId !== sepolia.id;

  const availableUsd = walletSummary?.availableUsd ?? 0;
  const protocolMin = walletSummary?.protocolMinBetUsd ?? PROTOCOL_MIN_BET_USD;
  const effectiveMin = walletSummary?.account.min_bet_usd ?? protocolMin;
  const effectiveMax = walletSummary?.account.max_bet_usd ?? null;

  const trimmedTopic = topic.trim();
  const parsedAmountNum = Number(amountUsd.trim());
  const topicInvalid = topicTouched && trimmedTopic.length < 2;

  const amountValidationError = (() => {
    if (!Number.isFinite(parsedAmountNum) || parsedAmountNum <= 0) {
      return 'Enter a dollar amount greater than $0.';
    }
    if (parsedAmountNum < effectiveMin) {
      return `Minimum bet is ${formatUsd(effectiveMin)}.`;
    }
    if (effectiveMax !== null && parsedAmountNum > effectiveMax) {
      return `Exceeds your ${formatUsd(effectiveMax)} max bet limit.`;
    }
    if (isConnected && walletSummary && parsedAmountNum > availableUsd + 0.000001) {
      return `Insufficient balance (${formatUsd(availableUsd)} available). Deposit in Wallet first.`;
    }
    return null;
  })();

  const amountInvalid = amountTouched && Boolean(amountValidationError);

  const handleConnect = async () => {
    setErrorMsg(null);
    const injectedConnector = connectors[0];
    if (!injectedConnector) {
      setErrorMsg('No browser wallet detected. Install or unlock MetaMask.');
      return;
    }
    try {
      await connectAsync({ connector: injectedConnector, chainId: sepolia.id });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Wallet connection failed');
    }
  };

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setTopicTouched(true);
    setAmountTouched(true);
    setErrorMsg(null);

    if (trimmedTopic.length < 2) {
      setErrorMsg('Enter a topic (at least 2 characters).');
      topicInputRef.current?.focus();
      return;
    }
    if (amountValidationError) {
      setErrorMsg(amountValidationError);
      amountInputRef.current?.focus();
      return;
    }
    if (!isConnected || !address) {
      setErrorMsg('Connect your wallet first.');
      return;
    }
    if (isWrongChain) {
      try {
        await switchChainAsync({ chainId: sepolia.id });
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Failed to switch to Sepolia');
        return;
      }
    }

    try {
      setPhase('authenticating');
      const token = await ensureSiweSession();

      setPhase('submitting');
      const triggerRes = await fetch('/api/backend/api/theses', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          userAddress: address,
          topic: trimmedTopic,
          stance,
          amountUsd: parsedAmountNum,
          async: true,
        }),
      });

      const body = await triggerRes.json().catch(() => ({}));
      if (!triggerRes.ok) {
        throw new Error(
          typeof body?.error === 'string'
            ? body.error
            : `Order dispatch returned HTTP ${triggerRes.status}`,
        );
      }

      setPhase('done');
      await refreshWallet();
      onThesisSubmitted({
        thesisId: typeof body?.thesisId === 'string' ? body.thesisId : undefined,
        onchainThesisId:
          typeof body?.onchainThesisId === 'string' ? (body.onchainThesisId as Hex) : undefined,
        topic: trimmedTopic,
        stance,
      });
    } catch (err) {
      setPhase('idle');
      setErrorMsg(err instanceof Error ? err.message : 'Order placement failed');
    }
  };

  const isBusy = phase === 'authenticating' || phase === 'submitting';
  const statusLabel = (() => {
    switch (phase) {
      case 'authenticating':
        return 'Verifying wallet…';
      case 'submitting':
        return 'Opening position…';
      case 'done':
        return 'Submitted! Fleet is matching & hedging your conviction.';
      default:
        return null;
    }
  })();

  const needsDeposit = isConnected && walletSummary && availableUsd < effectiveMin;

  return (
    <section
      aria-label="Trade composer"
      data-conviction={stance}
      className="nb-card p-5 sm:p-6"
    >
      {adminMode && (
        <div className="mb-4 flex items-center justify-between rounded-2xl border-2 border-[#141414] bg-[var(--lilac-soft)] px-3.5 py-2 text-xs font-bold">
          <span>MarketSim Contract</span>
          <a
            href={etherscanAddressUrl(marketSimAddress)}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 font-mono underline"
          >
            {truncateHex(marketSimAddress, 6, 4)}
            <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
          </a>
        </div>
      )}

      <form onSubmit={handleSubmit} noValidate className="space-y-5">
        {/* Step 1: Topic */}
        <TopicCombobox
          value={topic}
          onChange={(nextTopic) => {
            hasUserEditedTopicRef.current = true;
            setTopic(nextTopic);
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

        {/* Step 2: DOOM vs BLOOM Duel Arena */}
        <fieldset className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <legend className="font-display text-sm font-extrabold tracking-tight">
              2. Doom or Bloom?
            </legend>
            <span className="text-[11px] font-semibold text-[var(--ink-muted)]">
              {stance === 'doom'
                ? 'Bearish · Crash & Risk Hedge'
                : 'Bullish · Upside & Growth'}
            </span>
          </div>

          <div className="relative grid grid-cols-2 gap-3 sm:gap-4">
            {/* Floating center OR sticker bridging the duel */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 left-1/2 z-10 hidden -translate-x-1/2 -translate-y-1/2 sm:flex"
            >
              <span className="-rotate-6 rounded-full border-[2.5px] border-[#141414] bg-[var(--solar)] px-2.5 py-1 text-[11px] font-extrabold shadow-[3px_3px_0_#141414]">
                OR
              </span>
            </div>

            {/* DOOM Card */}
            <label
              htmlFor="stance-doom"
              className={`nb-stance-card items-center px-3 pt-3 pb-3.5 text-center sm:px-4 ${
                stance === 'doom'
                  ? 'bg-[var(--doom)] shadow-[5px_5px_0_#141414] ring-2 ring-[#141414]/15'
                  : 'bg-[var(--doom-soft)]/65 opacity-80 hover:bg-[var(--doom-soft)] hover:opacity-100'
              }`}
            >
              <input
                id="stance-doom"
                type="radio"
                name="stance"
                value="doom"
                checked={stance === 'doom'}
                onChange={() => setStance('doom')}
                className="visually-hidden"
              />

              <div className="flex w-full items-center justify-between">
                <span className="rounded-full border-[1.5px] border-[#141414] bg-[var(--surface)] px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wide">
                  Bearish
                </span>
                {stance === 'doom' && (
                  <span
                    aria-hidden="true"
                    className="inline-flex h-6 w-6 items-center justify-center rounded-full border-2 border-[#141414] bg-[var(--solar)] shadow-[1.5px_1.5px_0_#141414]"
                  >
                    <Check className="h-3.5 w-3.5 stroke-[3]" />
                  </span>
                )}
              </div>

              <div className={stance === 'doom' ? 'mascot-float mt-1.5' : 'mt-1.5'}>
                <DoomMascot
                  variant="card"
                  mood={stance === 'doom' ? 'excited' : 'default'}
                  className="h-20 w-20 sm:h-24 sm:w-24"
                />
              </div>

              <div className="font-display mt-1 rounded-full border-2 border-[#141414] bg-[var(--surface)] px-4 py-0.5 text-base font-extrabold tracking-tight shadow-[2px_2px_0_#141414] sm:text-lg">
                DOOM
              </div>
              <p className="mt-1.5 text-xs font-bold text-[var(--ink)]/85">
                Risk &amp; crash hedge
              </p>
            </label>

            {/* BLOOM Card */}
            <label
              htmlFor="stance-bloom"
              className={`nb-stance-card items-center px-3 pt-3 pb-3.5 text-center sm:px-4 ${
                stance === 'bloom'
                  ? 'bg-[var(--bloom)] shadow-[5px_5px_0_#141414] ring-2 ring-[#141414]/15'
                  : 'bg-[var(--bloom-soft)]/65 opacity-80 hover:bg-[var(--bloom-soft)] hover:opacity-100'
              }`}
            >
              <input
                id="stance-bloom"
                type="radio"
                name="stance"
                value="bloom"
                checked={stance === 'bloom'}
                onChange={() => setStance('bloom')}
                className="visually-hidden"
              />

              <div className="flex w-full items-center justify-between">
                <span className="rounded-full border-[1.5px] border-[#141414] bg-[var(--surface)] px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wide">
                  Bullish
                </span>
                {stance === 'bloom' && (
                  <span
                    aria-hidden="true"
                    className="inline-flex h-6 w-6 items-center justify-center rounded-full border-2 border-[#141414] bg-[var(--solar)] shadow-[1.5px_1.5px_0_#141414]"
                  >
                    <Check className="h-3.5 w-3.5 stroke-[3]" />
                  </span>
                )}
              </div>

              <div className={stance === 'bloom' ? 'mascot-float mt-1.5' : 'mt-1.5'}>
                <BloomMascot
                  variant="card"
                  mood={stance === 'bloom' ? 'excited' : 'default'}
                  className="h-20 w-20 sm:h-24 sm:w-24"
                />
              </div>

              <div className="font-display mt-1 rounded-full border-2 border-[#141414] bg-[var(--surface)] px-4 py-0.5 text-base font-extrabold tracking-tight shadow-[2px_2px_0_#141414] sm:text-lg">
                BLOOM
              </div>
              <p className="mt-1.5 text-xs font-bold text-[var(--ink)]/85">
                Upside &amp; growth
              </p>
            </label>
          </div>

          <div
            className={`flex items-center gap-2 rounded-2xl border-2 border-[#141414] px-3 py-2 text-xs font-semibold ${
              stance === 'doom' ? 'bg-[var(--doom-soft)]/60' : 'bg-[var(--bloom-soft)]/60'
            }`}
          >
            <Sparkles className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>
              {stance === 'doom'
                ? `Bloomer & Doomer will hunt downside / hedge outcomes on "${trimmedTopic || 'this topic'}" and filter weak liquidity.`
                : `Bloomer & Doomer will hunt bullish upside / adoption outcomes on "${trimmedTopic || 'this topic'}" and verify polarity.`}
            </span>
          </div>
        </fieldset>

        {/* Step 3: Amount */}
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label htmlFor="bet-amount-usd" className="font-display text-sm font-extrabold tracking-tight">
              3. Stake amount (USD) <span aria-hidden="true">*</span>
            </label>

            <div className="flex flex-wrap items-center gap-2 text-xs font-semibold">
              <span className="tabular-nums text-[var(--ink-muted)]">
                Avail:{' '}
                <strong className="text-[var(--ink)]">
                  {isConnected ? formatUsd(availableUsd) : '—'}
                </strong>
                {isConnected && (
                  <>
                    {' · '}
                    {formatUsd(effectiveMin)}–
                    {effectiveMax !== null ? formatUsd(effectiveMax) : '∞'}
                  </>
                )}
              </span>
              <Link
                href="/wallet"
                className="inline-flex items-center gap-0.5 rounded-full border-[1.5px] border-[#141414] bg-[var(--peach-soft)] px-2.5 py-0.5 font-bold text-[var(--ink)] no-underline hover:bg-[var(--peach)]"
              >
                Wallet
                <ArrowRight className="h-3 w-3" aria-hidden="true" />
              </Link>
            </div>
          </div>

          <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
            <div className="relative flex-1">
              <DollarSign
                className="pointer-events-none absolute top-1/2 start-3.5 h-4 w-4 -translate-y-1/2 text-[var(--ink-muted)]"
                aria-hidden="true"
              />
              <input
                ref={amountInputRef}
                id="bet-amount-usd"
                name="amountUsd"
                type="text"
                inputMode="decimal"
                autoComplete="off"
                enterKeyHint="done"
                required
                value={amountUsd}
                onChange={(e) => setAmountUsd(e.target.value)}
                onBlur={() => setAmountTouched(true)}
                aria-invalid={amountInvalid ? 'true' : 'false'}
                aria-describedby={amountInvalid ? 'amount-error' : undefined}
                placeholder="1"
                className={`nb-input ps-9 tabular-nums ${amountInvalid ? 'user-invalid-fallback' : ''}`}
              />
            </div>

            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Quick amount presets">
              {USD_PRESETS.map((preset) => {
                const active = amountUsd === preset;
                return (
                  <button
                    key={preset}
                    type="button"
                    aria-pressed={active}
                    onClick={() => {
                      setAmountUsd(preset);
                      setAmountTouched(true);
                    }}
                    className={`nb-pill-chip min-h-[46px] px-3.5 tabular-nums ${
                      active
                        ? 'bg-[var(--solar)]'
                        : 'bg-[var(--surface)] hover:bg-[var(--surface-muted)]'
                    }`}
                  >
                    ${preset}
                  </button>
                );
              })}
            </div>
          </div>

          {amountInvalid && amountValidationError && (
            <p
              id="amount-error"
              className="flex items-center gap-1.5 text-xs font-bold text-[#991b1b]"
            >
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              {amountValidationError}
            </p>
          )}

          {needsDeposit && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border-2 border-[#141414] bg-[var(--solar)] px-3.5 py-2 text-xs font-bold shadow-[2px_2px_0_#141414]">
              <span>Balance below {formatUsd(effectiveMin)} min bet.</span>
              <Link
                href="/wallet"
                className="rounded-full border-2 border-[#141414] bg-[var(--surface)] px-3 py-1 font-bold text-[var(--ink)] no-underline hover:bg-[var(--bloom)]"
              >
                Deposit in Wallet →
              </Link>
            </div>
          )}
        </div>

        {/* Step 4: Invest Submit */}
        <div className="pt-1">
          {!isConnected ? (
            <button
              type="button"
              onClick={handleConnect}
              disabled={isConnecting}
              className="nb-btn min-h-[54px] w-full bg-[var(--solar)] text-base"
            >
              <Wallet className="h-4 w-4" aria-hidden="true" />
              {isConnecting ? 'Connecting Wallet…' : 'Connect Wallet to Invest'}
            </button>
          ) : isWrongChain ? (
            <button
              type="button"
              onClick={() => switchChainAsync({ chainId: sepolia.id })}
              disabled={isSwitching}
              className="nb-btn min-h-[54px] w-full bg-[var(--solar)] text-base"
            >
              <AlertTriangle className="h-4 w-4" aria-hidden="true" />
              {isSwitching ? 'Switching Network…' : 'Switch to Sepolia'}
            </button>
          ) : (
            <button
              type="submit"
              disabled={isBusy}
              className={`nb-btn font-display min-h-[54px] w-full text-base ${
                stance === 'doom' ? 'bg-[var(--doom)]' : 'bg-[var(--bloom)]'
              }`}
            >
              {isBusy ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <Rocket className="h-4 w-4" aria-hidden="true" />
              )}
              {isBusy
                ? statusLabel
                : `Invest $${amountUsd || '0'} · ${stance.toUpperCase()} on ${trimmedTopic || 'Topic'}`}
            </button>
          )}
        </div>

        {/* Transaction Feedback */}
        <div aria-live="polite" className="space-y-2">
          {statusLabel && phase === 'done' && (
            <div className="nb-pop flex items-center gap-3 rounded-2xl border-2 border-[#141414] bg-[var(--bloom-soft)] px-3.5 py-2.5 text-sm font-bold shadow-[2px_2px_0_#141414]">
              {stance === 'doom' ? (
                <DoomMascot variant="badge" mood="excited" className="h-8 w-8 shrink-0" />
              ) : (
                <BloomMascot variant="badge" mood="excited" className="h-8 w-8 shrink-0" />
              )}
              <span>{statusLabel}</span>
            </div>
          )}
          {errorMsg && (
            <div
              role="alert"
              className="nb-pop flex items-center gap-3 rounded-2xl border-2 border-[#141414] bg-[var(--doom-soft)] px-3.5 py-2.5 text-sm font-bold text-[#7f1d1d]"
            >
              <DoomMascot variant="badge" mood="oops" className="h-8 w-8 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}
        </div>
      </form>
    </section>
  );
}
