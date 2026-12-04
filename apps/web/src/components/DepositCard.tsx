'use client';

import {
  SEPOLIA_ADDRESSES,
  doomBloomDepositGatewayAbi,
  type ThesisStance,
} from '@doomorbloom/shared';
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  Flame,
  Loader2,
  Rocket,
  Sprout,
  Wallet,
} from 'lucide-react';
import { useState, type FormEvent } from 'react';
import {
  decodeEventLog,
  erc20Abi,
  formatEther,
  formatUnits,
  parseEther,
  parseUnits,
  type Address,
  type Hex,
} from 'viem';
import {
  useBalance,
  useChainId,
  useConnect,
  useConnection,
  usePublicClient,
  useReadContract,
  useSwitchChain,
  useWriteContract,
} from 'wagmi';
import { sepolia } from 'wagmi/chains';
import { etherscanAddressUrl, etherscanTxUrl, truncateHex } from '@/lib/format';

type DepositAsset = 'ETH' | 'WETH' | 'USDC';

const TOPIC_PRESETS = ['Trump', 'NVIDIA', 'Fed Rates', 'Bitcoin', 'AI Agents'] as const;

const AMOUNT_PRESETS: Record<DepositAsset, readonly string[]> = {
  ETH: ['0.001', '0.005', '0.01'],
  WETH: ['0.001', '0.005', '0.01'],
  USDC: ['1', '5', '10'],
};

export interface SubmittedDepositNotice {
  depositTxHash: Hex;
  onchainThesisId?: Hex;
  topic: string;
  stance: ThesisStance;
}

interface DepositCardProps {
  adminMode?: boolean;
  onThesisSubmitted: (notice: SubmittedDepositNotice) => void;
}

export function DepositCard({ adminMode = false, onThesisSubmitted }: DepositCardProps) {
  const { address, isConnected } = useConnection();
  const chainId = useChainId();
  const { connectors, mutateAsync: connectAsync, isPending: isConnecting } = useConnect();
  const { mutateAsync: switchChainAsync, isPending: isSwitching } = useSwitchChain();
  const { mutateAsync: writeContractAsync } = useWriteContract();
  const publicClient = usePublicClient({ chainId: sepolia.id });

  const [topic, setTopic] = useState('Trump');
  const [stance, setStance] = useState<ThesisStance>('doom');
  const [asset, setAsset] = useState<DepositAsset>('ETH');
  const [amount, setAmount] = useState('0.001');
  const [topicTouched, setTopicTouched] = useState(false);
  const [amountTouched, setAmountTouched] = useState(false);
  const [phase, setPhase] = useState<
    'idle' | 'approving' | 'depositing' | 'confirming' | 'triggering' | 'done'
  >('idle');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [lastTxHash, setLastTxHash] = useState<Hex | null>(null);

  const gatewayAddress = SEPOLIA_ADDRESSES.contracts.depositGateway;
  const wethAddress = SEPOLIA_ADDRESSES.tokens.weth;
  const usdcAddress = SEPOLIA_ADDRESSES.tokens.usdc;
  const isWrongChain = isConnected && chainId !== sepolia.id;

  const { data: ethBal } = useBalance({
    address,
    chainId: sepolia.id,
    query: { enabled: Boolean(address) },
  });

  const { data: wethBal } = useReadContract({
    address: wethAddress,
    abi: erc20Abi,
    functionName: 'balanceOf',
    args: address ? [address] : undefined,
    chainId: sepolia.id,
    query: { enabled: Boolean(address) },
  });

  const { data: usdcBal } = useReadContract({
    address: usdcAddress,
    abi: erc20Abi,
    functionName: 'balanceOf',
    args: address ? [address] : undefined,
    chainId: sepolia.id,
    query: { enabled: Boolean(address) },
  });

  const selectedBalanceDisplay = (() => {
    if (!isConnected) return 'Connect wallet';
    if (asset === 'ETH') {
      return ethBal ? `${Number(formatEther(ethBal.value)).toFixed(4)} ETH` : '—';
    }
    if (asset === 'WETH') {
      return typeof wethBal === 'bigint'
        ? `${Number(formatEther(wethBal)).toFixed(4)} WETH`
        : '—';
    }
    return typeof usdcBal === 'bigint'
      ? `${Number(formatUnits(usdcBal, 6)).toFixed(2)} USDC`
      : '—';
  })();

  const trimmedTopic = topic.trim();
  const parsedAmountNum = Number(amount);
  const topicInvalid = topicTouched && trimmedTopic.length < 2;
  const amountInvalid =
    amountTouched && (!Number.isFinite(parsedAmountNum) || parsedAmountNum <= 0);

  const handleAssetChange = (nextAsset: DepositAsset) => {
    setAsset(nextAsset);
    setAmount(AMOUNT_PRESETS[nextAsset][0]);
    setErrorMsg(null);
  };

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
      return;
    }
    if (!Number.isFinite(parsedAmountNum) || parsedAmountNum <= 0) {
      setErrorMsg('Enter a deposit amount greater than 0.');
      return;
    }
    if (!isConnected || !address) {
      setErrorMsg('Connect MetaMask on Sepolia first.');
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
    if (!publicClient) {
      setErrorMsg('Network client is not ready yet.');
      return;
    }

    try {
      const isDoom = stance === 'doom';
      let depositTxHash: Hex;
      let tokenAddress: Address = wethAddress;
      let amountRaw: bigint;

      if (asset === 'ETH') {
        amountRaw = parseEther(amount.trim());
        setPhase('depositing');
        depositTxHash = await writeContractAsync({
          address: gatewayAddress,
          abi: doomBloomDepositGatewayAbi,
          functionName: 'depositNativeForThesis',
          args: [trimmedTopic, isDoom],
          value: amountRaw,
          chainId: sepolia.id,
        });
      } else {
        tokenAddress = asset === 'WETH' ? wethAddress : usdcAddress;
        amountRaw = asset === 'WETH' ? parseEther(amount.trim()) : parseUnits(amount.trim(), 6);

        const currentAllowance = (await publicClient.readContract({
          address: tokenAddress,
          abi: erc20Abi,
          functionName: 'allowance',
          args: [address, gatewayAddress],
        })) as bigint;

        if (currentAllowance < amountRaw) {
          setPhase('approving');
          const approveHash = await writeContractAsync({
            address: tokenAddress,
            abi: erc20Abi,
            functionName: 'approve',
            args: [gatewayAddress, amountRaw],
            chainId: sepolia.id,
          });
          await publicClient.waitForTransactionReceipt({ hash: approveHash });
        }

        setPhase('depositing');
        depositTxHash = await writeContractAsync({
          address: gatewayAddress,
          abi: doomBloomDepositGatewayAbi,
          functionName: 'depositTokenForThesis',
          args: [tokenAddress, amountRaw, trimmedTopic, isDoom],
          chainId: sepolia.id,
        });
      }

      setLastTxHash(depositTxHash);
      setPhase('confirming');

      const receipt = await publicClient.waitForTransactionReceipt({ hash: depositTxHash });
      if (receipt.status !== 'success') {
        throw new Error(`Deposit transaction reverted (${depositTxHash}).`);
      }

      let onchainThesisId: Hex | undefined;
      for (const log of receipt.logs) {
        if (log.address.toLowerCase() !== gatewayAddress.toLowerCase()) continue;
        try {
          const decoded = decodeEventLog({
            abi: doomBloomDepositGatewayAbi,
            data: log.data,
            topics: log.topics,
          });
          if (decoded.eventName === 'ThesisDeposited') {
            onchainThesisId = decoded.args.thesisId;
            break;
          }
        } catch {
          // ignore unrelated logs
        }
      }

      setPhase('triggering');
      const triggerRes = await fetch('/api/backend/api/theses', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          depositTxHash,
          onchainThesisId,
          userAddress: address,
          topic: trimmedTopic,
          stance,
          depositToken: tokenAddress,
          depositAmountRaw: amountRaw.toString(),
          async: true,
        }),
      });

      if (!triggerRes.ok) {
        const errBody = await triggerRes.json().catch(() => ({}));
        throw new Error(
          typeof errBody?.error === 'string'
            ? errBody.error
            : `Order dispatch returned HTTP ${triggerRes.status}`,
        );
      }

      setPhase('done');
      onThesisSubmitted({
        depositTxHash,
        onchainThesisId,
        topic: trimmedTopic,
        stance,
      });
    } catch (err) {
      setPhase('idle');
      setErrorMsg(err instanceof Error ? err.message : 'Deposit failed');
    }
  };

  const isBusy =
    phase === 'approving' ||
    phase === 'depositing' ||
    phase === 'confirming' ||
    phase === 'triggering';

  const statusLabel = (() => {
    switch (phase) {
      case 'approving':
        return `Approving ${asset} in wallet…`;
      case 'depositing':
        return 'Confirm deposit in MetaMask…';
      case 'confirming':
        return 'Confirming on-chain…';
      case 'triggering':
        return 'Building your market basket…';
      case 'done':
        return 'Order submitted! Building your basket now.';
      default:
        return null;
    }
  })();

  return (
    <section aria-labelledby="composer-heading" className="nb-card p-5 sm:p-6">
      <div className="mb-5 flex flex-wrap items-start justify-between gap-3 border-b-3 border-[#111111] pb-4">
        <div>
          <h2 id="composer-heading" className="text-2xl font-bold tracking-tight">
            Create Conviction Basket
          </h2>
          <p className="mt-1 text-sm text-[var(--ink-muted)]">
            Choose a subject, pick bullish or bearish, and fund your basket.
          </p>
        </div>

        {adminMode && (
          <div className="nb-card-sm bg-[var(--surface-muted)] px-3 py-1.5 text-xs">
            <div className="font-bold uppercase text-[var(--ink-muted)]">Gateway</div>
            <a
              href={etherscanAddressUrl(gatewayAddress)}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 font-mono font-bold underline"
            >
              {truncateHex(gatewayAddress, 6, 4)}
              <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
            </a>
          </div>
        )}
      </div>

      <form onSubmit={handleSubmit} noValidate className="space-y-5">
        {/* Topic Field */}
        <div>
          <label htmlFor="thesis-topic" className="block text-sm font-bold">
            What&apos;s your conviction about? <span aria-hidden="true">*</span>
          </label>
          <p id="topic-hint" className="mt-0.5 text-xs text-[var(--ink-muted)]">
            Pick a preset or type any company, macro theme, or public figure.
          </p>
          <input
            id="thesis-topic"
            name="topic"
            type="text"
            required
            minLength={2}
            maxLength={100}
            value={topic}
            onChange={(e) => setTopic(e.target.value)}
            onBlur={() => setTopicTouched(true)}
            aria-invalid={topicInvalid ? 'true' : 'false'}
            aria-describedby={topicInvalid ? 'topic-hint topic-error' : 'topic-hint'}
            placeholder="e.g. Trump, NVIDIA, Fed Rates"
            className={`nb-input mt-2 ${topicInvalid ? 'user-invalid-fallback' : ''}`}
          />
          {topicInvalid && (
            <p id="topic-error" className="mt-1.5 flex items-center gap-1.5 text-xs font-bold text-[#991b1b]">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              Enter at least 2 characters.
            </p>
          )}
          <div className="mt-2.5 flex flex-wrap gap-2">
            {TOPIC_PRESETS.map((preset) => {
              const active = topic.trim().toLowerCase() === preset.toLowerCase();
              return (
                <button
                  key={preset}
                  type="button"
                  onClick={() => {
                    setTopic(preset);
                    setTopicTouched(true);
                  }}
                  className={`cursor-pointer border-2 border-[#111111] px-2.5 py-1 text-xs font-bold transition-colors ${
                    active ? 'bg-[var(--solar)] shadow-[2px_2px_0_#111111]' : 'bg-white hover:bg-[var(--surface-muted)]'
                  }`}
                >
                  {preset}
                </button>
              );
            })}
          </div>
        </div>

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

        {/* Asset + Amount */}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <fieldset>
            <legend className="text-sm font-bold">Pay with</legend>
            <div className="mt-2 grid grid-cols-3 gap-2">
              {(['ETH', 'WETH', 'USDC'] as const).map((token) => (
                <label
                  key={token}
                  htmlFor={`asset-${token}`}
                  className={`flex min-h-[46px] cursor-pointer items-center justify-center border-3 border-[#111111] px-2 text-sm font-bold ${
                    asset === token
                      ? 'bg-[var(--sky)] shadow-[3px_3px_0_#111111]'
                      : 'bg-white hover:bg-[var(--surface-muted)]'
                  }`}
                >
                  <input
                    id={`asset-${token}`}
                    type="radio"
                    name="asset"
                    value={token}
                    checked={asset === token}
                    onChange={() => handleAssetChange(token)}
                    className="sr-only"
                  />
                  <span>{token}</span>
                </label>
              ))}
            </div>
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-mono font-semibold text-[var(--ink-muted)]">
                Available: {selectedBalanceDisplay}
              </span>
              {asset === 'USDC' && (
                <a
                  href="https://faucet.circle.com/"
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 font-bold underline decoration-2"
                >
                  Get test USDC
                  <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                </a>
              )}
            </div>
          </fieldset>

          <div>
            <label htmlFor="deposit-amount" className="block text-sm font-bold">
              Amount ({asset}) <span aria-hidden="true">*</span>
            </label>
            <input
              id="deposit-amount"
              name="amount"
              type="text"
              inputMode="decimal"
              required
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              onBlur={() => setAmountTouched(true)}
              aria-invalid={amountInvalid ? 'true' : 'false'}
              aria-describedby={amountInvalid ? 'amount-error' : undefined}
              placeholder={AMOUNT_PRESETS[asset][0]}
              className={`nb-input mt-2 font-mono ${amountInvalid ? 'user-invalid-fallback' : ''}`}
            />
            {amountInvalid && (
              <p id="amount-error" className="mt-1.5 flex items-center gap-1.5 text-xs font-bold text-[#991b1b]">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                Enter an amount greater than 0.
              </p>
            )}
            <div className="mt-2 flex flex-wrap gap-2">
              {AMOUNT_PRESETS[asset].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => {
                    setAmount(preset);
                    setAmountTouched(true);
                  }}
                  className={`cursor-pointer border-2 border-[#111111] px-2.5 py-1 font-mono text-xs font-bold ${
                    amount === preset ? 'bg-[var(--solar)]' : 'bg-white hover:bg-[var(--surface-muted)]'
                  }`}
                >
                  {preset} {asset}
                </button>
              ))}
            </div>
          </div>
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
                : `Back ${trimmedTopic || 'Topic'} (${stance.toUpperCase()}) · ${amount || '0'} ${asset}`}
            </button>
          )}

          {adminMode && lastTxHash && (
            <a
              href={etherscanTxUrl(lastTxHash)}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 border-2 border-[#111111] bg-white px-3 py-2 font-mono text-xs font-bold underline"
            >
              Tx {truncateHex(lastTxHash)}
              <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
            </a>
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
