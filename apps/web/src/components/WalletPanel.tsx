'use client';

import {
  PROTOCOL_MIN_BET_USD,
  SEPOLIA_ADDRESSES,
  SUPPORTED_DEPOSIT_ASSETS,
  doomBloomDepositGatewayAbi,
  doomBloomMarketSimAbi,
  type SupportedCryptoAsset,
  type WalletTransactionRecord,
} from '@doomorbloom/shared';
import {
  ArrowDownLeft,
  ArrowRight,
  ArrowUpRight,
  CheckCircle2,
  Coins,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Sliders,
  Wallet,
  Zap,
} from 'lucide-react';
import Link from 'next/link';
import { useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent, type KeyboardEvent } from 'react';
import {
  erc20Abi,
  formatEther,
  formatUnits,
  parseSignature,
  parseUnits,
  type Hex,
} from 'viem';
import {
  useBalance,
  useChainId,
  useConnect,
  useConnection,
  usePublicClient,
  useReadContract,
  useSignTypedData,
  useSwitchChain,
  useWriteContract,
} from 'wagmi';
import { sepolia } from 'wagmi/chains';
import { useAppState } from '@/components/AppContext';
import {
  BloomMascot,
  DoomBloomDuoScene,
  DoomMascot,
  TokenIcon,
} from '@/components/Mascots';
import { etherscanTxUrl, formatTimeAgo, formatUsd, truncateHex } from '@/lib/format';

const ERC20_PERMIT_READ_ABI = [
  {
    type: 'function',
    name: 'name',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ type: 'string' }],
  },
  {
    type: 'function',
    name: 'nonces',
    stateMutability: 'view',
    inputs: [{ name: 'owner', type: 'address' }],
    outputs: [{ type: 'uint256' }],
  },
] as const;

const PERMIT_TYPES = {
  Permit: [
    { name: 'owner', type: 'address' },
    { name: 'spender', type: 'address' },
    { name: 'value', type: 'uint256' },
    { name: 'nonce', type: 'uint256' },
    { name: 'deadline', type: 'uint256' },
  ],
} as const;

function depositPresetsFor(asset: SupportedCryptoAsset): readonly string[] {
  if (asset.symbol === 'USDC') return ['10', '25', '100'];
  return ['0.005', '0.01', '0.05'];
}

export function WalletPanel() {
  const {
    adminMode,
    walletSummary,
    isLoadingWallet,
    walletError,
    refreshWallet,
    ensureSiweSession,
  } = useAppState();

  const { address, isConnected } = useConnection();
  const chainId = useChainId();
  const { connectors, mutateAsync: connectAsync, isPending: isConnecting } = useConnect();
  const { mutateAsync: switchChainAsync, isPending: isSwitching } = useSwitchChain();
  const { mutateAsync: writeContractAsync } = useWriteContract();
  const { mutateAsync: signTypedDataAsync } = useSignTypedData();
  const publicClient = usePublicClient({ chainId: sepolia.id });

  const assets = walletSummary?.supportedAssets?.length
    ? walletSummary.supportedAssets
    : SUPPORTED_DEPOSIT_ASSETS;

  const [vaultTab, setVaultTab] = useState<'deposit' | 'withdraw'>('deposit');
  const depositTabRef = useRef<HTMLButtonElement | null>(null);
  const withdrawTabRef = useRef<HTMLButtonElement | null>(null);

  const handleVaultTabKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft' || e.key === 'Home' || e.key === 'End') {
      e.preventDefault();
      const nextTab =
        e.key === 'Home'
          ? 'deposit'
          : e.key === 'End'
            ? 'withdraw'
            : vaultTab === 'deposit'
              ? 'withdraw'
              : 'deposit';
      setVaultTab(nextTab);
      (nextTab === 'deposit' ? depositTabRef : withdrawTabRef).current?.focus();
    }
  };
  const [selectedSymbol, setSelectedSymbol] = useState<string>(assets[0]?.symbol ?? 'ETH');
  const selectedAsset = useMemo(
    () => assets.find((a) => a.symbol === selectedSymbol) ?? assets[0],
    [assets, selectedSymbol],
  );

  // Deposit state
  const [depositAmount, setDepositAmount] = useState('0.005');
  const [depositQuote, setDepositQuote] = useState<{
    estimatedUsd: number;
    source: 'direct' | 'uniswap';
  } | null>(null);
  const [quoteError, setQuoteError] = useState<string | null>(null);
  const [isQuoting, setIsQuoting] = useState(false);
  const [depositPhase, setDepositPhase] = useState<
    'idle' | 'signing' | 'approving' | 'depositing' | 'confirming' | 'crediting' | 'done'
  >('idle');
  const [depositError, setDepositError] = useState<string | null>(null);
  const [depositNotice, setDepositNotice] = useState<string | null>(null);
  const [lastDepositHash, setLastDepositHash] = useState<Hex | null>(null);

  // Limits state
  const [minBetInput, setMinBetInput] = useState<string>('0.5');
  const [maxBetInput, setMaxBetInput] = useState<string>('2');
  const [limitsDirty, setLimitsDirty] = useState(false);
  const [isSavingLimits, setIsSavingLimits] = useState(false);
  const [limitsError, setLimitsError] = useState<string | null>(null);
  const [limitsNotice, setLimitsNotice] = useState<string | null>(null);

  // Withdraw state
  const [withdrawAmount, setWithdrawAmount] = useState('');
  const [withdrawPhase, setWithdrawPhase] = useState<
    'idle' | 'withdrawing' | 'confirming' | 'syncing' | 'done'
  >('idle');
  const [withdrawError, setWithdrawError] = useState<string | null>(null);
  const [withdrawNotice, setWithdrawNotice] = useState<string | null>(null);
  const [lastWithdrawHash, setLastWithdrawHash] = useState<Hex | null>(null);

  const gatewayAddress = SEPOLIA_ADDRESSES.contracts.depositGateway;
  const marketSimAddress = SEPOLIA_ADDRESSES.contracts.marketSim;
  const isWrongChain = isConnected && chainId !== sepolia.id;

  const { data: ethBal, refetch: refetchEthBal } = useBalance({
    address,
    chainId: sepolia.id,
    query: { enabled: Boolean(address) },
  });

  const { data: erc20Bal, refetch: refetchErc20Bal } = useReadContract({
    address: selectedAsset && !selectedAsset.isNative ? selectedAsset.address : undefined,
    abi: erc20Abi,
    functionName: 'balanceOf',
    args: address ? [address] : undefined,
    chainId: sepolia.id,
    query: {
      enabled: Boolean(address && selectedAsset && !selectedAsset.isNative),
    },
  });

  useEffect(() => {
    if (!walletSummary || limitsDirty) return;
    const min = walletSummary.account.min_bet_usd;
    const max = walletSummary.account.max_bet_usd;
    setMinBetInput(min !== null ? String(min) : String(walletSummary.protocolMinBetUsd));
    setMaxBetInput(max !== null ? String(max) : '');
  }, [limitsDirty, walletSummary]);

  const assetSymbol = selectedAsset?.symbol ?? '';
  const assetSwapToUsdc = Boolean(selectedAsset?.swapToUsdc);

  useEffect(() => {
    const trimmed = depositAmount.trim();
    const num = Number(trimmed);
    if (!assetSymbol || !Number.isFinite(num) || num <= 0) {
      setIsQuoting(false);
      setDepositQuote(null);
      setQuoteError(null);
      return;
    }
    if (!assetSwapToUsdc) {
      setIsQuoting(false);
      setQuoteError(null);
      setDepositQuote({ estimatedUsd: num, source: 'direct' });
      return;
    }

    const controller = new AbortController();
    setIsQuoting(true);
    setQuoteError(null);

    const timer = setTimeout(async () => {
      try {
        const res = await fetch(
          `/api/backend/api/wallet/quote?symbol=${encodeURIComponent(
            assetSymbol,
          )}&amount=${encodeURIComponent(trimmed)}`,
          { cache: 'no-store', signal: controller.signal },
        );
        const json = (await res.json().catch(() => ({}))) as {
          estimatedUsd?: number;
          source?: 'direct' | 'uniswap';
          error?: string;
        };
        if (controller.signal.aborted) return;
        if (!res.ok || !Number.isFinite(json.estimatedUsd)) {
          setDepositQuote(null);
          setQuoteError(json.error || 'Unable to quote USD value for this amount.');
          return;
        }
        setDepositQuote({
          estimatedUsd: json.estimatedUsd!,
          source: json.source ?? 'uniswap',
        });
        setQuoteError(null);
      } catch (err) {
        if (controller.signal.aborted) return;
        setDepositQuote(null);
        setQuoteError(err instanceof Error ? err.message : 'Unable to estimate USD value.');
      } finally {
        if (!controller.signal.aborted) {
          setIsQuoting(false);
        }
      }
    }, 350);

    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [depositAmount, assetSymbol, assetSwapToUsdc]);

  const selectedMetaMaskBalance = useMemo(() => {
    if (!isConnected || !selectedAsset) return 'Connect wallet';
    if (selectedAsset.isNative) {
      return ethBal ? `${Number(formatEther(ethBal.value)).toFixed(4)} ETH` : '—';
    }
    if (typeof erc20Bal === 'bigint') {
      const decimals = selectedAsset.decimals;
      const shown = Number(formatUnits(erc20Bal, decimals)).toFixed(decimals <= 6 ? 2 : 4);
      return `${shown} ${selectedAsset.symbol}`;
    }
    return '—';
  }, [erc20Bal, ethBal, isConnected, selectedAsset]);

  const handleSelectAsset = (asset: SupportedCryptoAsset) => {
    setSelectedSymbol(asset.symbol);
    setDepositAmount(depositPresetsFor(asset)[0]);
    setDepositError(null);
    setDepositNotice(null);
  };

  const handleConnect = async () => {
    const connector = connectors[0];
    if (!connector) return;
    await connectAsync({ connector, chainId: sepolia.id });
  };

  const handleDeposit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setDepositError(null);
    setDepositNotice(null);

    if (!isConnected || !address) {
      setDepositError('Connect your wallet first.');
      return;
    }
    if (isWrongChain) {
      await switchChainAsync({ chainId: sepolia.id });
    }
    if (!publicClient || !selectedAsset) {
      setDepositError('Network client not ready.');
      return;
    }

    const parsedNum = Number(depositAmount.trim());
    if (!Number.isFinite(parsedNum) || parsedNum <= 0) {
      setDepositError('Enter a deposit amount greater than 0.');
      return;
    }

    try {
      const amountRaw = parseUnits(depositAmount.trim(), selectedAsset.decimals);
      let txHash: Hex;

      if (selectedAsset.isNative) {
        setDepositPhase('depositing');
        txHash = await writeContractAsync({
          address: gatewayAddress,
          abi: doomBloomDepositGatewayAbi,
          functionName: 'depositNative',
          value: amountRaw,
          chainId: sepolia.id,
        });
      } else {
        const currentAllowance = (await publicClient.readContract({
          address: selectedAsset.address,
          abi: erc20Abi,
          functionName: 'allowance',
          args: [address, gatewayAddress],
        })) as bigint;

        let usedPermit = false;
        if (currentAllowance < amountRaw && selectedAsset.supportsPermit) {
          try {
            setDepositPhase('signing');
            const [tokenName, nonce] = await Promise.all([
              publicClient.readContract({
                address: selectedAsset.address,
                abi: ERC20_PERMIT_READ_ABI,
                functionName: 'name',
              }),
              publicClient.readContract({
                address: selectedAsset.address,
                abi: ERC20_PERMIT_READ_ABI,
                functionName: 'nonces',
                args: [address],
              }),
            ]);
            const deadline = BigInt(Math.floor(Date.now() / 1000) + 3600);
            const sigHex = await signTypedDataAsync({
              domain: {
                name: tokenName,
                version: '2',
                chainId: sepolia.id,
                verifyingContract: selectedAsset.address,
              },
              types: PERMIT_TYPES,
              primaryType: 'Permit',
              message: {
                owner: address,
                spender: gatewayAddress,
                value: amountRaw,
                nonce,
                deadline,
              },
            });
            const parsedSig = parseSignature(sigHex);
            const vNum = parsedSig.v !== undefined ? Number(parsedSig.v) : parsedSig.yParity + 27;

            setDepositPhase('depositing');
            txHash = await writeContractAsync({
              address: gatewayAddress,
              abi: doomBloomDepositGatewayAbi,
              functionName: 'depositTokenWithPermit',
              args: [
                selectedAsset.address,
                amountRaw,
                deadline,
                vNum,
                parsedSig.r,
                parsedSig.s,
              ],
              chainId: sepolia.id,
            });
            usedPermit = true;
          } catch (permitErr) {
            const msg = permitErr instanceof Error ? permitErr.message : '';
            if (msg.toLowerCase().includes('rejected') || msg.toLowerCase().includes('denied')) {
              throw permitErr;
            }
          }
        }

        if (!usedPermit) {
          if (currentAllowance < amountRaw) {
            setDepositPhase('approving');
            const approveHash = await writeContractAsync({
              address: selectedAsset.address,
              abi: erc20Abi,
              functionName: 'approve',
              args: [gatewayAddress, amountRaw],
              chainId: sepolia.id,
            });
            await publicClient.waitForTransactionReceipt({ hash: approveHash });
          }

          setDepositPhase('depositing');
          txHash = await writeContractAsync({
            address: gatewayAddress,
            abi: doomBloomDepositGatewayAbi,
            functionName: 'depositToken',
            args: [selectedAsset.address, amountRaw],
            chainId: sepolia.id,
          });
        }
      }

      setLastDepositHash(txHash!);
      setDepositPhase('confirming');

      const receipt = await publicClient.waitForTransactionReceipt({ hash: txHash! });
      if (receipt.status !== 'success') {
        throw new Error(`Deposit transaction reverted (${txHash!}).`);
      }

      setDepositPhase('crediting');
      const notifyRes = await fetch('/api/backend/api/wallet/deposit', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ depositTxHash: txHash!, async: true }),
      });

      if (!notifyRes.ok) {
        const errBody = await notifyRes.json().catch(() => ({}));
        throw new Error(
          typeof errBody?.error === 'string'
            ? errBody.error
            : `Deposit sync returned HTTP ${notifyRes.status}`,
        );
      }

      setDepositPhase('done');
      setDepositNotice(
        selectedAsset.swapToUsdc
          ? `Confirmed! Converting ${depositAmount} ${selectedAsset.symbol} to USD…`
          : `Confirmed! Crediting ${depositAmount} USDC to your wallet…`,
      );
      await Promise.all([refreshWallet(), refetchEthBal(), refetchErc20Bal()]);
    } catch (err) {
      setDepositPhase('idle');
      setDepositError(err instanceof Error ? err.message : 'Deposit failed');
    }
  };

  const handleSaveLimits = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setLimitsError(null);
    setLimitsNotice(null);

    if (!isConnected || !address) {
      setLimitsError('Connect your wallet first.');
      return;
    }

    const protocolMin = walletSummary?.protocolMinBetUsd ?? PROTOCOL_MIN_BET_USD;
    const minVal = minBetInput.trim() === '' ? protocolMin : Number(minBetInput.trim());
    const maxVal = maxBetInput.trim() === '' ? null : Number(maxBetInput.trim());

    if (!Number.isFinite(minVal) || minVal < protocolMin) {
      setLimitsError(`Minimum bet size must be at least $${protocolMin.toFixed(2)}.`);
      return;
    }
    if (maxVal !== null) {
      if (!Number.isFinite(maxVal) || maxVal < minVal) {
        setLimitsError('Maximum bet must be ≥ minimum bet.');
        return;
      }
    }

    setIsSavingLimits(true);
    try {
      const token = await ensureSiweSession();
      const res = await fetch('/api/backend/api/wallet/limits', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          userAddress: address,
          minBetUsd: minVal,
          maxBetUsd: maxVal,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(json?.error || `Failed to save limits (HTTP ${res.status})`);
      }

      setLimitsDirty(false);
      setLimitsNotice(
        `Saved: $${minVal.toFixed(2)} min${maxVal !== null ? ` · $${maxVal.toFixed(2)} max` : ' · No max'}.`,
      );
      await refreshWallet();
    } catch (err) {
      setLimitsError(err instanceof Error ? err.message : 'Failed to save bet limits');
    } finally {
      setIsSavingLimits(false);
    }
  };

  const handleWithdraw = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setWithdrawError(null);
    setWithdrawNotice(null);

    if (!isConnected || !address) {
      setWithdrawError('Connect your wallet first.');
      return;
    }
    if (isWrongChain) {
      await switchChainAsync({ chainId: sepolia.id });
    }
    if (!publicClient) {
      setWithdrawError('Network client not ready.');
      return;
    }

    const withdrawable = walletSummary?.withdrawableUsd ?? 0;
    const num = Number(withdrawAmount.trim());
    if (!Number.isFinite(num) || num <= 0) {
      setWithdrawError('Enter a withdrawal amount greater than $0.');
      return;
    }
    if (num > withdrawable + 0.000001) {
      setWithdrawError(`Exceeds withdrawable balance (${formatUsd(withdrawable)}).`);
      return;
    }

    try {
      const amountRaw = parseUnits(withdrawAmount.trim(), 6);
      setWithdrawPhase('withdrawing');
      const txHash = await writeContractAsync({
        address: marketSimAddress,
        abi: doomBloomMarketSimAbi,
        functionName: 'withdraw',
        args: [amountRaw],
        chainId: sepolia.id,
      });

      setLastWithdrawHash(txHash);
      setWithdrawPhase('confirming');
      const receipt = await publicClient.waitForTransactionReceipt({ hash: txHash });
      if (receipt.status !== 'success') {
        throw new Error(`Withdrawal transaction reverted (${txHash}).`);
      }

      setWithdrawPhase('syncing');
      const token = await ensureSiweSession();
      const res = await fetch('/api/backend/api/wallet/withdraw', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          userAddress: address,
          withdrawTxHash: txHash,
        }),
      });

      if (!res.ok) {
        const errBody = await res.json().catch(() => ({}));
        throw new Error(
          typeof errBody?.error === 'string'
            ? errBody.error
            : `Withdrawal sync returned HTTP ${res.status}`,
        );
      }

      setWithdrawPhase('done');
      setWithdrawAmount('');
      setWithdrawNotice(`Withdrew ${formatUsd(num)} USDC to your wallet.`);
      await Promise.all([refreshWallet(), refetchEthBal(), refetchErc20Bal()]);
    } catch (err) {
      setWithdrawPhase('idle');
      setWithdrawError(err instanceof Error ? err.message : 'Withdrawal failed');
    }
  };

  const isDepositingBusy =
    depositPhase === 'signing' ||
    depositPhase === 'approving' ||
    depositPhase === 'depositing' ||
    depositPhase === 'confirming' ||
    depositPhase === 'crediting';

  const depositButtonLabel = (() => {
    switch (depositPhase) {
      case 'signing':
        return 'Sign Permit…';
      case 'approving':
        return `Approve ${selectedAsset?.symbol}…`;
      case 'depositing':
        return 'Confirm in Wallet…';
      case 'confirming':
        return 'Confirming…';
      case 'crediting':
        return 'Crediting…';
      default:
        return `Deposit ${depositAmount || '0'} ${selectedAsset?.symbol ?? ''}`;
    }
  })();

  const isWithdrawingBusy =
    withdrawPhase === 'withdrawing' ||
    withdrawPhase === 'confirming' ||
    withdrawPhase === 'syncing';

  const withdrawButtonLabel = (() => {
    switch (withdrawPhase) {
      case 'withdrawing':
        return 'Confirm in Wallet…';
      case 'confirming':
        return 'Confirming…';
      case 'syncing':
        return 'Updating…';
      default:
        return `Withdraw ${withdrawAmount ? formatUsd(Number(withdrawAmount)) : '$0.00'} USDC`;
    }
  })();

  const availableUsd = walletSummary?.availableUsd ?? 0;
  const lockedUsd = walletSummary?.lockedUsd ?? 0;
  const withdrawableUsd = walletSummary?.withdrawableUsd ?? 0;
  const totalVaultUsd = availableUsd + lockedUsd;
  const availPct = totalVaultUsd > 0 ? Math.round((availableUsd / totalVaultUsd) * 100) : 100;

  const protocolMin = walletSummary?.protocolMinBetUsd ?? PROTOCOL_MIN_BET_USD;
  const minBetDisplay = walletSummary?.account.min_bet_usd ?? protocolMin;
  const maxBetDisplay = walletSummary?.account.max_bet_usd;

  const sliderMaxBound = 25;
  const sliderMinBound = protocolMin;
  const parsedMaxVal = maxBetInput.trim() === '' ? sliderMaxBound : Number(maxBetInput);
  const sliderValue = Number.isFinite(parsedMaxVal)
    ? Math.max(sliderMinBound, Math.min(sliderMaxBound, parsedMaxVal))
    : sliderMaxBound;
  const sliderProgressPct =
    sliderMaxBound > sliderMinBound
      ? ((sliderValue - sliderMinBound) / (sliderMaxBound - sliderMinBound)) * 100
      : 100;

  if (!isConnected) {
    return (
      <section className="nb-card bg-[var(--sky-soft)] p-6 text-center sm:p-9">
        <DoomBloomDuoScene />
        <h2 className="mt-3 text-2xl font-extrabold tracking-tight">Connect your wallet</h2>
        <p className="mx-auto mt-1.5 max-w-md text-sm font-medium text-[var(--ink-muted)]">
          Add ETH, WETH, or USDC, set bet limits, and withdraw anytime.
        </p>
        <button
          type="button"
          onClick={handleConnect}
          disabled={isConnecting}
          className="nb-btn mt-5 bg-[var(--solar)] text-sm"
        >
          <Wallet className="h-4 w-4" aria-hidden="true" />
          {isConnecting ? 'Connecting…' : 'Connect Wallet'}
        </button>
      </section>
    );
  }

  return (
    <div className="space-y-5">
      {/* Smart Vault Summary Strip */}
      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-3">
        <div className="nb-card bg-[var(--bloom)] p-4">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-extrabold uppercase tracking-wider text-[var(--ink)]/80">
              Available Balance
            </span>
            <button
              type="button"
              onClick={() => void refreshWallet()}
              disabled={isLoadingWallet}
              aria-label="Refresh wallet balance"
              className="nb-icon-btn min-h-[32px] min-w-[32px] bg-[var(--surface)] hover:bg-[var(--solar)]"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${isLoadingWallet ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
            </button>
          </div>
          <div className="font-display mt-1 text-3xl font-extrabold tabular-nums">
            {formatUsd(availableUsd)}
          </div>
          <div className="mt-0.5 text-xs font-semibold text-[var(--ink)]/80">Ready to invest</div>
        </div>

        <div className="nb-card flex flex-col justify-between bg-[var(--sky)] p-4">
          <div>
            <div className="text-[11px] font-extrabold uppercase tracking-wider text-[var(--ink)]/80">
              Locked in Orders
            </div>
            <div className="font-display mt-1 text-3xl font-extrabold tabular-nums">
              {formatUsd(lockedUsd)}
            </div>
          </div>

          <div className="mt-2 space-y-1">
            <div className="flex justify-between text-[10px] font-extrabold uppercase tabular-nums">
              <span>{availPct}% Free</span>
              <span>{100 - availPct}% Reserved</span>
            </div>
            <div
              className="flex h-2 overflow-hidden rounded-full border border-[#141414] bg-[var(--surface)]"
              aria-hidden="true"
            >
              <div className="bg-[var(--bloom)]" style={{ width: `${availPct}%` }} />
            </div>
          </div>
        </div>

        <div className="nb-card flex flex-col justify-between bg-[var(--lilac)] p-4">
          <div>
            <div className="text-[11px] font-extrabold uppercase tracking-wider text-[var(--ink)]/80">
              Bet Guardrails
            </div>
            <div className="font-display mt-1 text-2xl font-extrabold tabular-nums">
              {formatUsd(minBetDisplay)} –{' '}
              {maxBetDisplay !== null && maxBetDisplay !== undefined
                ? formatUsd(maxBetDisplay)
                : 'No Max'}
            </div>
          </div>
          <div className="mt-2 text-xs font-semibold">
            <Link
              href="/"
              className="inline-flex items-center gap-1 rounded-full border border-[#141414] bg-[var(--surface)] px-2.5 py-0.5 font-bold text-[var(--ink)] no-underline hover:bg-[var(--solar)]"
            >
              Use on Invest
              <ArrowRight className="h-3 w-3" aria-hidden="true" />
            </Link>
          </div>
        </div>
      </div>

      {walletError && (
        <div
          role="alert"
          className="rounded-2xl border-2 border-[#141414] bg-[var(--doom-soft)] px-4 py-2.5 text-sm font-bold text-[#7f1d1d]"
        >
          Wallet sync notice: {walletError}
        </div>
      )}

      {/* Main 2-Column Workspace: Unified Deposit/Withdraw Console + Guardrails */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Left: Tabbed Vault Console */}
        <section aria-label="Vault deposits and withdrawals" className="nb-card p-5 lg:col-span-7">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div
              className="nb-tab-rail"
              role="tablist"
              aria-label="Vault action"
              onKeyDown={handleVaultTabKeyDown}
            >
              <button
                ref={depositTabRef}
                type="button"
                id="tab-deposit"
                role="tab"
                aria-selected={vaultTab === 'deposit'}
                tabIndex={vaultTab === 'deposit' ? 0 : -1}
                onClick={() => setVaultTab('deposit')}
                className="nb-tab inline-flex items-center gap-1.5"
              >
                <ArrowDownLeft className="h-3.5 w-3.5" aria-hidden="true" />
                Deposit
              </button>
              <button
                ref={withdrawTabRef}
                type="button"
                id="tab-withdraw"
                role="tab"
                aria-selected={vaultTab === 'withdraw'}
                tabIndex={vaultTab === 'withdraw' ? 0 : -1}
                onClick={() => setVaultTab('withdraw')}
                className="nb-tab inline-flex items-center gap-1.5"
              >
                <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                Withdraw ({formatUsd(withdrawableUsd)})
              </button>
            </div>

            {adminMode && (
              <span className="nb-badge bg-[var(--sky)] text-[10px]">Permit / Swap</span>
            )}
          </div>

          {/* Deposit Tab Panel */}
          <div role="tabpanel" aria-labelledby="tab-deposit" hidden={vaultTab !== 'deposit'}>
            <form onSubmit={handleDeposit} className="space-y-4">
              <fieldset>
                <legend className="text-xs font-extrabold uppercase tracking-wider text-[var(--ink-muted)]">
                  Select Deposit Asset
                </legend>
                <div className="mt-1.5 grid grid-cols-3 gap-2">
                  {assets.map((asset) => {
                    const selected = selectedAsset?.symbol === asset.symbol;
                    return (
                      <label
                        key={asset.symbol}
                        htmlFor={`wallet-asset-${asset.symbol}`}
                        className={`nb-radio-pill flex min-h-[46px] cursor-pointer items-center justify-center gap-2 rounded-full border-2 border-[#141414] px-3 text-sm font-bold transition-colors ${
                          selected
                            ? 'bg-[var(--sky)] shadow-[2px_2px_0_#141414]'
                            : 'bg-[var(--surface)] hover:bg-[var(--surface-muted)]'
                        }`}
                      >
                        <input
                          id={`wallet-asset-${asset.symbol}`}
                          type="radio"
                          name="wallet-asset"
                          value={asset.symbol}
                          checked={selected}
                          onChange={() => handleSelectAsset(asset)}
                          className="visually-hidden"
                        />
                        <TokenIcon symbol={asset.symbol} className="h-5 w-5 shrink-0" />
                        <span>{asset.symbol}</span>
                      </label>
                    );
                  })}
                </div>
                <div className="mt-2 flex items-center justify-between text-xs font-semibold text-[var(--ink-muted)]">
                  <span className="tabular-nums">Wallet: {selectedMetaMaskBalance}</span>
                  {selectedAsset?.symbol === 'USDC' && (
                    <a
                      href="https://faucet.circle.com/"
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-0.5 font-bold text-[var(--ink)] underline"
                    >
                      {adminMode ? 'Get Sepolia USDC' : 'Get Test USDC'}
                      <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                    </a>
                  )}
                </div>
              </fieldset>

              <div>
                <label
                  htmlFor="wallet-deposit-amount"
                  className="block text-xs font-extrabold uppercase tracking-wider text-[var(--ink-muted)]"
                >
                  Amount ({selectedAsset?.symbol})
                </label>
                <input
                  id="wallet-deposit-amount"
                  type="text"
                  inputMode="decimal"
                  value={depositAmount}
                  onChange={(e) => setDepositAmount(e.target.value)}
                  placeholder={selectedAsset ? depositPresetsFor(selectedAsset)[0] : '0.01'}
                  className="nb-input mt-1.5 tabular-nums"
                />
                {selectedAsset && (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {depositPresetsFor(selectedAsset).map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setDepositAmount(preset)}
                        className={`nb-pill-chip min-h-[34px] px-3 text-xs tabular-nums ${
                          depositAmount === preset
                            ? 'bg-[var(--solar)]'
                            : 'bg-[var(--surface)] hover:bg-[var(--surface-muted)]'
                        }`}
                      >
                        {preset} {selectedAsset.symbol}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Route & USD Conversion Pill */}
              <div className="nb-card-inset px-3.5 py-2.5 text-xs font-bold">
                {selectedAsset?.swapToUsdc && (
                  <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-bold text-[var(--ink-muted)]">
                    <span className="rounded-full border border-[#141414]/40 bg-[var(--surface)] px-2 py-0.5 text-[var(--ink)]">
                      {selectedAsset.symbol}
                    </span>
                    <ArrowRight className="h-3 w-3" aria-hidden="true" />
                    <span className="rounded-full border border-[#141414]/40 bg-[var(--pink-soft)] px-2 py-0.5 text-[var(--ink)]">
                      {adminMode ? 'Uniswap Trading API' : 'Auto-Convert'}
                    </span>
                    <ArrowRight className="h-3 w-3" aria-hidden="true" />
                    <span className="rounded-full border border-[#141414]/40 bg-[var(--sky-soft)] px-2 py-0.5 text-[var(--ink)]">
                      USD Balance
                    </span>
                  </div>
                )}

                {isQuoting ? (
                  <span className="flex items-center gap-1.5">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    Calculating USD credit…
                  </span>
                ) : quoteError ? (
                  <span className="text-[#991b1b]">{quoteError}</span>
                ) : depositQuote ? (
                  <div className="flex items-center justify-between">
                    <span className="text-[var(--ink-muted)]">Estimated Credit</span>
                    <span className="text-sm font-extrabold tabular-nums">
                      ≈ {formatUsd(depositQuote.estimatedUsd)} USDC
                    </span>
                  </div>
                ) : (
                  <span className="text-[var(--ink-muted)]">Enter amount to preview credit.</span>
                )}
              </div>

              {isWrongChain ? (
                <button
                  type="button"
                  onClick={() => switchChainAsync({ chainId: sepolia.id })}
                  disabled={isSwitching}
                  className="nb-btn w-full bg-[var(--solar)] text-sm"
                >
                  {isSwitching ? 'Switching…' : 'Switch to Sepolia'}
                </button>
              ) : (
                <button
                  type="submit"
                  disabled={isDepositingBusy}
                  className="nb-btn w-full bg-[var(--bloom)] text-sm"
                >
                  {isDepositingBusy ? (
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <Coins className="h-4 w-4" aria-hidden="true" />
                  )}
                  {depositButtonLabel}
                </button>
              )}

              {depositNotice && (
                <div className="nb-pop flex items-center gap-2.5 rounded-2xl border-2 border-[#141414] bg-[var(--bloom-soft)] px-3.5 py-2.5 text-xs font-bold">
                  <BloomMascot variant="badge" mood="excited" className="h-8 w-8 shrink-0" />
                  <div className="min-w-0">
                    <p>{depositNotice}</p>
                    {lastDepositHash && (
                      <a
                        href={etherscanTxUrl(lastDepositHash)}
                        target="_blank"
                        rel="noreferrer"
                        className="mt-0.5 inline-flex items-center gap-1 font-mono underline"
                      >
                        Tx {truncateHex(lastDepositHash)}
                        <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                      </a>
                    )}
                  </div>
                </div>
              )}

              {depositError && (
                <div
                  role="alert"
                  className="flex items-center gap-2.5 rounded-2xl border-2 border-[#141414] bg-[var(--doom-soft)] px-3.5 py-2.5 text-xs font-bold text-[#7f1d1d]"
                >
                  <DoomMascot variant="badge" mood="oops" className="h-8 w-8 shrink-0" />
                  <span>{depositError}</span>
                </div>
              )}
            </form>
          </div>

          {/* Withdraw Tab Panel */}
          <div role="tabpanel" aria-labelledby="tab-withdraw" hidden={vaultTab !== 'withdraw'}>
            <form onSubmit={handleWithdraw} className="space-y-4">
              <div className="nb-card-inset flex items-center justify-between gap-2 px-3.5 py-2.5">
                <span className="text-xs font-bold text-[var(--ink-muted)]">
                  Withdrawable USDC Balance
                </span>
                <span className="nb-badge bg-[var(--bloom)] tabular-nums">
                  {formatUsd(withdrawableUsd)}
                </span>
              </div>

              <div>
                <div className="flex items-center justify-between text-xs font-bold">
                  <label
                    htmlFor="withdraw-amount-usd"
                    className="uppercase tracking-wider text-[var(--ink-muted)]"
                  >
                    Amount ($ USDC)
                  </label>
                  <span className="tabular-nums text-[var(--ink-muted)]">
                    Max: {formatUsd(withdrawableUsd)}
                  </span>
                </div>
                <input
                  id="withdraw-amount-usd"
                  type="text"
                  inputMode="decimal"
                  value={withdrawAmount}
                  onChange={(e) => setWithdrawAmount(e.target.value)}
                  placeholder={withdrawableUsd > 0 ? withdrawableUsd.toFixed(2) : '0.00'}
                  className="nb-input mt-1.5 tabular-nums"
                />
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {[
                    { label: '25%', factor: 0.25 },
                    { label: '50%', factor: 0.5 },
                    { label: 'Max', factor: 1 },
                  ].map((pct) => (
                    <button
                      key={pct.label}
                      type="button"
                      disabled={withdrawableUsd <= 0}
                      onClick={() => {
                        const val = Math.floor(withdrawableUsd * pct.factor * 100) / 100;
                        setWithdrawAmount(val > 0 ? val.toFixed(2) : '');
                      }}
                      className="nb-pill-chip min-h-[34px] bg-[var(--surface)] px-3 text-xs hover:bg-[var(--solar)] disabled:opacity-40"
                    >
                      {pct.label}
                    </button>
                  ))}
                </div>
              </div>

              <button
                type="submit"
                disabled={isWithdrawingBusy || withdrawableUsd <= 0}
                className="nb-btn w-full bg-[var(--sky)] text-sm disabled:opacity-50"
              >
                {isWithdrawingBusy ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Wallet className="h-4 w-4" aria-hidden="true" />
                )}
                {withdrawButtonLabel}
              </button>

              {withdrawNotice && (
                <div className="nb-pop flex items-center gap-2.5 rounded-2xl border-2 border-[#141414] bg-[var(--bloom-soft)] px-3.5 py-2.5 text-xs font-bold">
                  <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <div className="min-w-0">
                    <p>{withdrawNotice}</p>
                    {lastWithdrawHash && (
                      <a
                        href={etherscanTxUrl(lastWithdrawHash)}
                        target="_blank"
                        rel="noreferrer"
                        className="mt-0.5 inline-flex items-center gap-1 font-mono underline"
                      >
                        Tx {truncateHex(lastWithdrawHash)}
                        <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                      </a>
                    )}
                  </div>
                </div>
              )}

              {withdrawError && (
                <div
                  role="alert"
                  className="flex items-center gap-2.5 rounded-2xl border-2 border-[#141414] bg-[var(--doom-soft)] px-3.5 py-2.5 text-xs font-bold text-[#7f1d1d]"
                >
                  <DoomMascot variant="badge" mood="oops" className="h-7 w-7 shrink-0" />
                  <span>{withdrawError}</span>
                </div>
              )}
            </form>
          </div>
        </section>

        {/* Right: Bet Size Guardrails with Native Range Slider */}
        <section aria-labelledby="limits-heading" className="nb-card flex flex-col justify-between p-5 lg:col-span-5">
          <div>
            <div className="mb-3.5 flex items-center gap-2.5">
              <span className="inline-flex h-10 w-10 items-center justify-center rounded-full border-2 border-[#141414] bg-[var(--solar)] shadow-[2px_2px_0_#141414]">
                <Sliders className="h-4 w-4" aria-hidden="true" />
              </span>
              <div>
                <h2 id="limits-heading" className="text-lg font-extrabold tracking-tight">
                  Bet Guardrails
                </h2>
                <p className="text-xs font-medium text-[var(--ink-muted)]">
                  Cap agent stake sizes per conviction
                </p>
              </div>
            </div>

            <form onSubmit={handleSaveLimits} className="space-y-4">
              {/* Max Bet Slider */}
              <div className="nb-card-inset p-3">
                <div className="flex items-center justify-between text-xs font-bold">
                  <label htmlFor="max-bet-slider">Quick Max Cap</label>
                  <span className="rounded-full border border-[#141414] bg-[var(--solar)] px-2 py-0.5 font-mono text-[11px] font-extrabold tabular-nums">
                    {maxBetInput.trim() === '' ? 'No limit' : formatUsd(Number(maxBetInput) || sliderValue)}
                  </span>
                </div>
                <input
                  id="max-bet-slider"
                  type="range"
                  min={sliderMinBound}
                  max={sliderMaxBound}
                  step={0.5}
                  value={sliderValue}
                  aria-valuetext={
                    maxBetInput.trim() === ''
                      ? 'No maximum bet cap'
                      : `${formatUsd(sliderValue)} maximum bet`
                  }
                  onChange={(e) => {
                    setLimitsDirty(true);
                    setMaxBetInput(e.target.value);
                  }}
                  className="nb-range mt-1"
                  style={
                    {
                      '--slider-progress': `${sliderProgressPct}%`,
                      '--slider-fill-color': 'var(--solar)',
                    } as CSSProperties
                  }
                />
                <div className="flex justify-between font-mono text-[10px] font-bold text-[var(--ink-muted)]">
                  <span>{formatUsd(sliderMinBound)}</span>
                  <span>$12.50</span>
                  <span>$25+</span>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="min-bet-usd"
                    className="block text-xs font-extrabold uppercase tracking-wider text-[var(--ink-muted)]"
                  >
                    Min ($)
                  </label>
                  <input
                    id="min-bet-usd"
                    type="number"
                    min={protocolMin}
                    step="0.1"
                    value={minBetInput}
                    onChange={(e) => {
                      setLimitsDirty(true);
                      setMinBetInput(e.target.value);
                    }}
                    className="nb-input mt-1 tabular-nums"
                  />
                </div>

                <div>
                  <label
                    htmlFor="max-bet-usd"
                    className="block text-xs font-extrabold uppercase tracking-wider text-[var(--ink-muted)]"
                  >
                    Max ($)
                  </label>
                  <input
                    id="max-bet-usd"
                    type="number"
                    min={protocolMin}
                    step="0.5"
                    placeholder="No limit"
                    value={maxBetInput}
                    onChange={(e) => {
                      setLimitsDirty(true);
                      setMaxBetInput(e.target.value);
                    }}
                    className="nb-input mt-1 tabular-nums"
                  />
                </div>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {[
                  { label: '$0.50–$1', min: '0.5', max: '1' },
                  { label: '$1–$2', min: '1', max: '2' },
                  { label: '$0.50–$5', min: '0.5', max: '5' },
                  { label: 'No max', min: '0.5', max: '' },
                ].map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => {
                      setLimitsDirty(true);
                      setMinBetInput(preset.min);
                      setMaxBetInput(preset.max);
                    }}
                    className="nb-pill-chip min-h-[34px] bg-[var(--surface)] px-3 text-xs tabular-nums hover:bg-[var(--solar)]"
                  >
                    {preset.label}
                  </button>
                ))}
              </div>

              <button
                type="submit"
                disabled={isSavingLimits}
                className="nb-btn w-full bg-[var(--solar)] text-sm"
              >
                {isSavingLimits ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                )}
                {isSavingLimits ? 'Saving…' : 'Save Bet Limits'}
              </button>

              {limitsNotice && (
                <div className="nb-pop flex items-center gap-2 rounded-2xl border-2 border-[#141414] bg-[var(--bloom-soft)] px-3.5 py-2 text-xs font-bold">
                  <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>{limitsNotice}</span>
                </div>
              )}
              {limitsError && (
                <div
                  role="alert"
                  className="flex items-center gap-2 rounded-2xl border-2 border-[#141414] bg-[var(--doom-soft)] px-3.5 py-2 text-xs font-bold text-[#7f1d1d]"
                >
                  <span>{limitsError}</span>
                </div>
              )}
            </form>
          </div>
        </section>
      </div>

      {/* Wallet Activity Table */}
      <section aria-labelledby="ledger-heading" className="nb-card p-5">
        <div className="mb-3.5 flex items-center justify-between gap-2">
          <h2 id="ledger-heading" className="text-lg font-extrabold tracking-tight">
            Activity Ledger
          </h2>
          {walletSummary && walletSummary.transactions.length > 0 && (
            <span className="nb-badge bg-[var(--surface-muted)] tabular-nums">
              {walletSummary.transactions.length} events
            </span>
          )}
        </div>

        <WalletTransactionsTable transactions={walletSummary?.transactions ?? []} />
      </section>
    </div>
  );
}

function WalletTransactionsTable({
  transactions,
}: {
  transactions: WalletTransactionRecord[];
}) {
  if (transactions.length === 0) {
    return (
      <div className="flex flex-col items-center gap-2 rounded-2xl border-2 border-dashed border-[#141414] bg-[var(--peach-soft)]/60 p-6 text-center text-sm font-semibold text-[var(--ink-muted)]">
        <BloomMascot variant="badge" className="h-11 w-11" />
        <span>No wallet activity yet. Deposit crypto above to start.</span>
      </div>
    );
  }

  const badgeStyle = (type: WalletTransactionRecord['type']) => {
    switch (type) {
      case 'deposit':
      case 'winnings_credit':
      case 'bet_refund':
        return 'bg-[var(--bloom-soft)]';
      case 'withdrawal':
        return 'bg-[var(--sky-soft)]';
      default:
        return 'bg-[var(--peach-soft)]';
    }
  };

  const typeIcon = (type: WalletTransactionRecord['type']) => {
    switch (type) {
      case 'deposit':
      case 'winnings_credit':
      case 'bet_refund':
        return <ArrowDownLeft className="h-3 w-3 shrink-0" aria-hidden="true" />;
      case 'withdrawal':
        return <ArrowUpRight className="h-3 w-3 shrink-0" aria-hidden="true" />;
      default:
        return <Zap className="h-3 w-3 shrink-0" aria-hidden="true" />;
    }
  };

  const labelFor = (tx: WalletTransactionRecord) => {
    switch (tx.type) {
      case 'deposit':
        return 'DEPOSIT';
      case 'bet_debit':
        return 'BET';
      case 'bet_refund':
        return tx.metadata?.action === 'close_position' ? 'CLOSED' : 'REFUND';
      case 'winnings_credit':
        return 'WINNINGS';
      case 'withdrawal':
        return 'WITHDRAW';
    }
  };

  return (
    <div
      tabIndex={0}
      role="region"
      aria-labelledby="ledger-heading"
      className="nb-table-wrapper"
    >
      <table className="nb-table">
        <thead>
          <tr>
            <th scope="col">Type</th>
            <th scope="col">Amount</th>
            <th scope="col">Details</th>
            <th scope="col">Status</th>
            <th scope="col">Proof</th>
            <th scope="col">When</th>
          </tr>
        </thead>
        <tbody>
          {transactions.map((tx) => {
            const isCredit =
              tx.type === 'deposit' || tx.type === 'winnings_credit' || tx.type === 'bet_refund';
            return (
              <tr key={tx.id}>
                <td data-label="Type">
                  <span className={`nb-badge ${badgeStyle(tx.type)}`}>
                    {typeIcon(tx.type)}
                    {labelFor(tx)}
                  </span>
                </td>
                <td
                  data-label="Amount"
                  className={`text-sm font-extrabold tabular-nums ${
                    isCredit ? 'text-[#14532d]' : 'text-[var(--ink)]'
                  }`}
                >
                  {isCredit ? '+' : '-'}
                  {formatUsd(tx.usd_amount)}
                </td>
                <td data-label="Details" className="text-xs font-semibold">
                  {tx.type === 'deposit' && tx.token_symbol && tx.token_amount_raw ? (
                    <span>
                      {tx.token_symbol} deposit{' '}
                      <span className="font-mono text-[var(--ink-muted)]">
                        (
                        {Number(
                          formatUnits(
                            BigInt(tx.token_amount_raw),
                            tx.token_symbol === 'USDC' ? 6 : 18,
                          ),
                        ).toFixed(tx.token_symbol === 'USDC' ? 2 : 4)}{' '}
                        {tx.token_symbol})
                      </span>
                    </span>
                  ) : typeof tx.metadata?.topic === 'string' ? (
                    <span>{tx.metadata.topic}</span>
                  ) : typeof tx.metadata?.question === 'string' ? (
                    <span className="line-clamp-1">{tx.metadata.question}</span>
                  ) : (
                    <span>{tx.token_symbol ?? 'USDC'}</span>
                  )}
                </td>
                <td data-label="Status">
                  <span
                    className={`nb-badge ${
                      tx.status === 'completed'
                        ? 'bg-[var(--bloom)]'
                        : tx.status === 'failed'
                          ? 'bg-[var(--doom)]'
                          : 'bg-[var(--solar)]'
                    }`}
                  >
                    {tx.status}
                  </span>
                </td>
                <td data-label="Proof" className="font-mono text-xs">
                  <div className="flex flex-wrap gap-1.5">
                    {tx.tx_hash && (
                      <a
                        href={etherscanTxUrl(tx.tx_hash)}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-0.5 rounded-full border border-[#141414] bg-[var(--surface)] px-2 py-0.5 font-bold underline"
                      >
                        Tx
                        <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                      </a>
                    )}
                    {tx.swap_tx_hash && (
                      <a
                        href={etherscanTxUrl(tx.swap_tx_hash)}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-0.5 rounded-full border border-[#141414] bg-[var(--sky-soft)] px-2 py-0.5 font-bold underline"
                      >
                        Swap
                        <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                      </a>
                    )}
                    {tx.credit_tx_hash && (
                      <a
                        href={etherscanTxUrl(tx.credit_tx_hash)}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-0.5 rounded-full border border-[#141414] bg-[var(--bloom-soft)] px-2 py-0.5 font-bold underline"
                      >
                        Credit
                        <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                      </a>
                    )}
                  </div>
                </td>
                <td data-label="When" className="text-xs font-medium text-[var(--ink-muted)]">
                  {formatTimeAgo(tx.created_at)}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
