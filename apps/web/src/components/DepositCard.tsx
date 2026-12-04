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
  CheckCircle2,
  DollarSign,
  Flame,
  Loader2,
  Rocket,
  Sprout,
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
import { TopicCombobox } from '@/components/TopicCombobox';
import { etherscanAddressUrl, formatUsd, truncateHex } from '@/lib/format';

const USD_PRESETS = ['5', '10', '25', '50'] as const;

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
  const [amountUsd, setAmountUsd] = useState('10');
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
      return `Amount must be at least ${formatUsd(effectiveMin)} (your minimum bet size).`;
    }
    if (effectiveMax !== null && parsedAmountNum > effectiveMax) {
      return `Amount exceeds your maximum bet limit of ${formatUsd(effectiveMax)}.`;
    }
    if (isConnected && walletSummary && parsedAmountNum > availableUsd + 0.000001) {
      return `Insufficient wallet balance (${formatUsd(availableUsd)} available). Deposit funds in Wallet first.`;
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
        return 'Verifying wallet session…';
      case 'submitting':
        return 'Reserving funds & building basket…';
      case 'done':
        return 'Order submitted! Agents are building your market basket.';
      default:
        return null;
    }
  })();

  const needsDeposit = isConnected && walletSummary && availableUsd < effectiveMin;

  return (
    <section aria-labelledby="composer-heading" className="nb-card p-5 sm:p-6">
      <div className="mb-5 flex flex-wrap items-start justify-between gap-3 border-b-3 border-[#111111] pb-4">
        <div>
          <h2 id="composer-heading" className="text-2xl font-bold tracking-tight">
            Create Conviction Basket
          </h2>
          <p className="mt-1 text-sm text-[var(--ink-muted)]">
            Choose a subject, pick bullish or bearish, and enter your dollar amount.
          </p>
        </div>

        {adminMode && (
          <div className="nb-card-sm bg-[var(--surface-muted)] px-3 py-1.5 text-xs">
            <div className="font-bold uppercase text-[var(--ink-muted)]">MarketSim</div>
            <a
              href={etherscanAddressUrl(marketSimAddress)}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 font-mono font-bold underline"
            >
              {truncateHex(marketSimAddress, 6, 4)}
              <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
            </a>
          </div>
        )}
      </div>

      <form onSubmit={handleSubmit} noValidate className="space-y-5">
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

        {/* Doom vs Bloom Stance */}
        <fieldset className="space-y-2">
          <legend className="text-sm font-bold">Which way do you lean?</legend>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label
              htmlFor="stance-doom"
              className={`flex cursor-pointer items-start gap-3 border-3 border-[#111111] p-3.5 transition-transform ${
                stance === 'doom'
                  ? 'bg-[var(--doom)] shadow-[4px_4px_0_#111111]'
                  : 'bg-white hover:bg-[var(--doom-soft)]'
              }`}
            >
              <input
                id="stance-doom"
                type="radio"
                name="stance"
                value="doom"
                checked={stance === 'doom'}
                onChange={() => setStance('doom')}
                className="mt-1 h-4 w-4 accent-[#111111]"
              />
              <div>
                <div className="flex items-center gap-1.5 font-bold">
                  <Flame className="h-4 w-4" aria-hidden="true" />
                  <span>DOOM · Bearish</span>
                </div>
                <p className="mt-0.5 text-xs font-medium">
                  Downside risks, misses, or negative outcomes.
                </p>
              </div>
            </label>

            <label
              htmlFor="stance-bloom"
              className={`flex cursor-pointer items-start gap-3 border-3 border-[#111111] p-3.5 transition-transform ${
                stance === 'bloom'
                  ? 'bg-[var(--bloom)] shadow-[4px_4px_0_#111111]'
                  : 'bg-white hover:bg-[var(--bloom-soft)]'
              }`}
            >
              <input
                id="stance-bloom"
                type="radio"
                name="stance"
                value="bloom"
                checked={stance === 'bloom'}
                onChange={() => setStance('bloom')}
                className="mt-1 h-4 w-4 accent-[#111111]"
              />
              <div>
                <div className="flex items-center gap-1.5 font-bold">
                  <Sprout className="h-4 w-4" aria-hidden="true" />
                  <span>BLOOM · Bullish</span>
                </div>
                <p className="mt-0.5 text-xs font-medium">
                  Upside momentum, approvals, and wins.
                </p>
              </div>
            </label>
          </div>
        </fieldset>

        {/* Dollar Bet Amount + Wallet Status */}
        <div className="space-y-3 border-3 border-[#111111] bg-[var(--surface-muted)] p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-2 font-mono font-bold">
              <span>
                Wallet:{' '}
                <span className="underline">
                  {isConnected ? formatUsd(availableUsd) : 'Not connected'}
                </span>
              </span>
              {isConnected && (
                <span className="border-l-2 border-[#111111] pl-2 text-[var(--ink-muted)]">
                  Limits: {formatUsd(effectiveMin)} –{' '}
                  {effectiveMax !== null ? formatUsd(effectiveMax) : 'No Max'}
                </span>
              )}
            </div>

            <Link
              href="/wallet"
              className="inline-flex items-center gap-1 font-bold underline decoration-2"
            >
              Deposit / Edit Limits
              <ArrowRight className="h-3 w-3" aria-hidden="true" />
            </Link>
          </div>

          <div>
            <label htmlFor="bet-amount-usd" className="block text-sm font-bold">
              Bet Amount (USD) <span aria-hidden="true">*</span>
            </label>
            <div className="relative mt-2">
              <DollarSign
                className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[var(--ink-muted)]"
                aria-hidden="true"
              />
              <input
                ref={amountInputRef}
                id="bet-amount-usd"
                name="amountUsd"
                type="text"
                inputMode="decimal"
                required
                value={amountUsd}
                onChange={(e) => setAmountUsd(e.target.value)}
                onBlur={() => setAmountTouched(true)}
                aria-invalid={amountInvalid ? 'true' : 'false'}
                aria-describedby={amountInvalid ? 'amount-error' : undefined}
                placeholder="10"
                className={`nb-input pl-9 font-mono ${amountInvalid ? 'user-invalid-fallback' : ''}`}
              />
            </div>

            {amountInvalid && amountValidationError && (
              <p
                id="amount-error"
                className="mt-1.5 flex items-center gap-1.5 text-xs font-bold text-[#991b1b]"
              >
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                {amountValidationError}
              </p>
            )}

            <div className="mt-2.5 flex flex-wrap gap-2">
              {USD_PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => {
                    setAmountUsd(preset);
                    setAmountTouched(true);
                  }}
                  className={`cursor-pointer border-2 border-[#111111] px-3 py-1 font-mono text-xs font-bold ${
                    amountUsd === preset
                      ? 'bg-[var(--solar)]'
                      : 'bg-white hover:bg-[var(--surface-muted)]'
                  }`}
                >
                  ${preset}
                </button>
              ))}
            </div>
          </div>

          {needsDeposit && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-2 border-[#111111] bg-[var(--solar)] px-3 py-2 text-xs font-bold">
              <span>Your Wallet balance is below {formatUsd(effectiveMin)}. Deposit crypto first.</span>
              <Link
                href="/wallet"
                className="border-2 border-[#111111] bg-white px-2.5 py-1 font-bold no-underline hover:bg-[var(--bloom)]"
              >
                Go to Wallet →
              </Link>
            </div>
          )}
        </div>

        {/* Submit */}
        <div className="flex flex-wrap items-center gap-3 pt-1">
          {!isConnected ? (
            <button
              type="button"
              onClick={handleConnect}
              disabled={isConnecting}
              className="nb-btn w-full bg-[var(--solar)] text-base sm:w-auto"
            >
              <Wallet className="h-4 w-4" aria-hidden="true" />
              {isConnecting ? 'Connecting Wallet…' : 'Connect Wallet to Invest'}
            </button>
          ) : isWrongChain ? (
            <button
              type="button"
              onClick={() => switchChainAsync({ chainId: sepolia.id })}
              disabled={isSwitching}
              className="nb-btn w-full bg-[var(--solar)] text-base sm:w-auto"
            >
              <AlertTriangle className="h-4 w-4" aria-hidden="true" />
              {isSwitching ? 'Switching Network…' : 'Switch to Sepolia'}
            </button>
          ) : (
            <button
              type="submit"
              disabled={isBusy}
              className={`nb-btn w-full text-base sm:w-auto ${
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
                : `Back ${trimmedTopic || 'Topic'} (${stance.toUpperCase()}) · $${amountUsd || '0'}`}
            </button>
          )}
        </div>

        {/* Status / Error */}
        <div aria-live="polite" className="space-y-2">
          {statusLabel && phase === 'done' && (
            <div className="flex items-center gap-2 border-2 border-[#111111] bg-[var(--bloom-soft)] px-3.5 py-2.5 text-sm font-bold">
              <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{statusLabel}</span>
            </div>
          )}
          {errorMsg && (
            <div
              role="alert"
              className="flex items-start gap-2 border-2 border-[#111111] bg-[var(--doom-soft)] px-3.5 py-2.5 text-sm font-bold text-[#7f1d1d]"
            >
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{errorMsg}</span>
            </div>
          )}
        </div>
      </form>
    </section>
  );
}
