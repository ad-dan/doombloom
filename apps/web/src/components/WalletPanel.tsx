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
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  CheckCircle2,
  Coins,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Sliders,
  Wallet,
} from 'lucide-react';
import Link from 'next/link';
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  erc20Abi,
  formatEther,
  formatUnits,
  parseSignature,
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
  useSignTypedData,
  useSwitchChain,
  useWriteContract,
} from 'wagmi';
import { sepolia } from 'wagmi/chains';
import { useAppState } from '@/components/AppContext';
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
  if (asset.decimals <= 8) return ['0.005', '0.01', '0.05'];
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

  // Sync limit inputs from backend once loaded (unless user is mid-edit)
  useEffect(() => {
    if (!walletSummary || limitsDirty) return;
    const min = walletSummary.account.min_bet_usd;
    const max = walletSummary.account.max_bet_usd;
    setMinBetInput(min !== null ? String(min) : String(walletSummary.protocolMinBetUsd));
    setMaxBetInput(max !== null ? String(max) : '');
  }, [limitsDirty, walletSummary]);

  const assetSymbol = selectedAsset?.symbol ?? '';
  const assetSwapToUsdc = Boolean(selectedAsset?.swapToUsdc);

  // Quote USD preview when depositing non-USDC crypto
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
        setQuoteError(err instanceof Error ? err.message : 'Unable to fetch Uniswap quote.');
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
            // Fall back to standard approve + deposit if permit fails or wallet doesn't support it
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
          ? `Deposit confirmed! Converting ${depositAmount} ${selectedAsset.symbol} to USD and crediting your wallet…`
          : `Deposit of ${depositAmount} USDC confirmed and crediting to your wallet…`,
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
        setLimitsError('Maximum bet size must be greater than or equal to minimum bet size.');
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
        `Saved bet limits: $${minVal.toFixed(2)} min${maxVal !== null ? ` · $${maxVal.toFixed(2)} max` : ' · No max cap'}.`,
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
      setWithdrawError(`Withdrawal exceeds withdrawable balance (${formatUsd(withdrawable)}).`);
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
      setWithdrawNotice(`Withdrew ${formatUsd(num)} USDC directly to your wallet.`);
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
        return 'Sign Permit in MetaMask…';
      case 'approving':
        return `Approve ${selectedAsset?.symbol}…`;
      case 'depositing':
        return 'Confirm Deposit in MetaMask…';
      case 'confirming':
        return 'Confirming on Sepolia…';
      case 'crediting':
        return 'Crediting Wallet…';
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
        return 'Confirm Withdraw in MetaMask…';
      case 'confirming':
        return 'Confirming Withdrawal…';
      case 'syncing':
        return 'Updating Ledger…';
      default:
        return `Withdraw ${withdrawAmount ? formatUsd(Number(withdrawAmount)) : '$0.00'} USDC`;
    }
  })();

  const availableUsd = walletSummary?.availableUsd ?? 0;
  const lockedUsd = walletSummary?.lockedUsd ?? 0;
  const withdrawableUsd = walletSummary?.withdrawableUsd ?? 0;
  const minBetDisplay = walletSummary?.account.min_bet_usd ?? walletSummary?.protocolMinBetUsd ?? PROTOCOL_MIN_BET_USD;
  const maxBetDisplay = walletSummary?.account.max_bet_usd;

  if (!isConnected) {
    return (
      <section className="nb-card p-6 sm:p-8 text-center">
        <Wallet className="mx-auto h-10 w-10" aria-hidden="true" />
        <h2 className="mt-3 text-2xl font-bold">Connect your wallet</h2>
        <p className="mx-auto mt-2 max-w-md text-sm text-[var(--ink-muted)]">
          Connect MetaMask on Sepolia to deposit crypto, set your min/max bet limits, and withdraw
          your winnings.
        </p>
        <button
          type="button"
          onClick={handleConnect}
          disabled={isConnecting}
          className="nb-btn mt-5 bg-[var(--solar)] text-base"
        >
          <Wallet className="h-4 w-4" aria-hidden="true" />
          {isConnecting ? 'Connecting…' : 'Connect Wallet'}
        </button>
      </section>
    );
  }

  return (
    <div className="space-y-6">
      {/* Top Balance Summary Row */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="nb-card bg-[var(--bloom-soft)] p-4 sm:p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wide text-[var(--ink-muted)]">
              Available Balance
            </span>
            <button
              type="button"
              onClick={() => void refreshWallet()}
              disabled={isLoadingWallet}
              aria-label="Refresh wallet balance"
              className="cursor-pointer border-2 border-[#111111] bg-white p-1 hover:bg-[var(--solar)]"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${isLoadingWallet ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
            </button>
          </div>
          <div className="mt-1 font-mono text-3xl font-bold">{formatUsd(availableUsd)}</div>
          <p className="mt-1 text-xs font-medium text-[var(--ink-muted)]">
            Ready to bet in USD or withdraw
          </p>
        </div>

        <div className="nb-card bg-[var(--surface-muted)] p-4 sm:p-5">
          <div className="text-xs font-bold uppercase tracking-wide text-[var(--ink-muted)]">
            Locked in Active Orders
          </div>
          <div className="mt-1 font-mono text-3xl font-bold">{formatUsd(lockedUsd)}</div>
          <p className="mt-1 text-xs font-medium text-[var(--ink-muted)]">
            Reserved while agents open positions
          </p>
        </div>

        <div className="nb-card bg-[var(--solar)] p-4 sm:p-5">
          <div className="text-xs font-bold uppercase tracking-wide text-[var(--ink-muted)]">
            Active Bet Size Limits
          </div>
          <div className="mt-1 font-mono text-2xl font-bold">
            {formatUsd(minBetDisplay)} – {maxBetDisplay !== null && maxBetDisplay !== undefined ? formatUsd(maxBetDisplay) : 'No Max'}
          </div>
          <p className="mt-1 text-xs font-medium text-[var(--ink-muted)]">
            Enforced on every bet on{' '}
            <Link href="/" className="font-bold underline">
              Invest
            </Link>
          </p>
        </div>
      </div>

      {walletError && (
        <div
          role="alert"
          className="border-3 border-[#111111] bg-[var(--doom-soft)] px-4 py-3 text-sm font-bold text-[#7f1d1d]"
        >
          Wallet sync notice: {walletError}
        </div>
      )}

      {/* Main 2-Column Grid: Deposit | Limits + Withdraw */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Deposit Supported Crypto */}
        <section aria-labelledby="deposit-heading" className="nb-card p-5 sm:p-6 lg:col-span-6">
          <div className="mb-4 flex items-start justify-between gap-3 border-b-3 border-[#111111] pb-4">
            <div>
              <h2 id="deposit-heading" className="flex items-center gap-2 text-xl font-bold">
                <Coins className="h-5 w-5" aria-hidden="true" />
                Deposit Crypto
              </h2>
              <p className="mt-1 text-xs font-medium text-[var(--ink-muted)]">
                Supported tokens automatically convert to USD so you only enter dollar amounts when
                betting.
              </p>
            </div>
            {adminMode && (
              <span className="nb-badge bg-[var(--sky)] font-mono">1-Click Permit / Swap</span>
            )}
          </div>

          <form onSubmit={handleDeposit} className="space-y-4">
            <fieldset>
              <legend className="text-sm font-bold">Choose cryptocurrency</legend>
              <div className="mt-2 grid grid-cols-3 gap-2">
                {assets.map((asset) => (
                  <label
                    key={asset.symbol}
                    htmlFor={`wallet-asset-${asset.symbol}`}
                    className={`flex min-h-[46px] cursor-pointer items-center justify-center border-3 border-[#111111] px-2 text-sm font-bold ${
                      selectedAsset?.symbol === asset.symbol
                        ? 'bg-[var(--sky)] shadow-[3px_3px_0_#111111]'
                        : 'bg-white hover:bg-[var(--surface-muted)]'
                    }`}
                  >
                    <input
                      id={`wallet-asset-${asset.symbol}`}
                      type="radio"
                      name="wallet-asset"
                      value={asset.symbol}
                      checked={selectedAsset?.symbol === asset.symbol}
                      onChange={() => handleSelectAsset(asset)}
                      className="sr-only"
                    />
                    <span>{asset.symbol}</span>
                  </label>
                ))}
              </div>
              <div className="mt-2 flex items-center justify-between text-xs font-mono font-semibold text-[var(--ink-muted)]">
                <span>MetaMask: {selectedMetaMaskBalance}</span>
                {selectedAsset?.symbol === 'USDC' && (
                  <a
                    href="https://faucet.circle.com/"
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 font-sans font-bold underline"
                  >
                    Get Sepolia USDC
                    <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                  </a>
                )}
              </div>
            </fieldset>

            <div>
              <label htmlFor="wallet-deposit-amount" className="block text-sm font-bold">
                Amount ({selectedAsset?.symbol})
              </label>
              <input
                id="wallet-deposit-amount"
                type="text"
                inputMode="decimal"
                value={depositAmount}
                onChange={(e) => setDepositAmount(e.target.value)}
                placeholder={selectedAsset ? depositPresetsFor(selectedAsset)[0] : '0.01'}
                className="nb-input mt-2 font-mono"
              />
              {selectedAsset && (
                <div className="mt-2 flex flex-wrap gap-2">
                  {depositPresetsFor(selectedAsset).map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setDepositAmount(preset)}
                      className={`cursor-pointer border-2 border-[#111111] px-2.5 py-1 font-mono text-xs font-bold ${
                        depositAmount === preset
                          ? 'bg-[var(--solar)]'
                          : 'bg-white hover:bg-[var(--surface-muted)]'
                      }`}
                    >
                      {preset} {selectedAsset.symbol}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* USD Conversion Preview */}
            <div className="border-2 border-[#111111] bg-[var(--surface-muted)] px-3.5 py-2.5 text-xs font-bold">
              {isQuoting ? (
                <span className="flex items-center gap-1.5 font-mono">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  Quoting Uniswap USD value…
                </span>
              ) : quoteError ? (
                <span className="text-[#991b1b]">{quoteError}</span>
              ) : depositQuote ? (
                <div className="flex items-center justify-between">
                  <span>Estimated Wallet Credit</span>
                  <span className="font-mono text-sm">
                    ≈ {formatUsd(depositQuote.estimatedUsd)} USDC
                  </span>
                </div>
              ) : (
                <span className="text-[var(--ink-muted)]">
                  Enter an amount to preview USD wallet credit.
                </span>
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
                  <ArrowDownLeft className="h-4 w-4" aria-hidden="true" />
                )}
                {depositButtonLabel}
              </button>
            )}

            {depositNotice && (
              <div className="flex items-start gap-2 border-2 border-[#111111] bg-[var(--bloom-soft)] px-3 py-2 text-xs font-bold">
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <div>
                  <p>{depositNotice}</p>
                  {lastDepositHash && (
                    <a
                      href={etherscanTxUrl(lastDepositHash)}
                      target="_blank"
                      rel="noreferrer"
                      className="mt-1 inline-flex items-center gap-1 font-mono underline"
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
                className="flex items-start gap-2 border-2 border-[#111111] bg-[var(--doom-soft)] px-3 py-2 text-xs font-bold text-[#7f1d1d]"
              >
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{depositError}</span>
              </div>
            )}
          </form>
        </section>

        {/* Right Column: Min/Max Limits + Withdraw Winnings */}
        <div className="space-y-6 lg:col-span-6">
          {/* Min/Max Bet Size Card */}
          <section aria-labelledby="limits-heading" className="nb-card p-5 sm:p-6">
            <div className="mb-4 border-b-3 border-[#111111] pb-3">
              <h2 id="limits-heading" className="flex items-center gap-2 text-xl font-bold">
                <Sliders className="h-5 w-5" aria-hidden="true" />
                Bet Size Guardrails
              </h2>
              <p className="mt-1 text-xs font-medium text-[var(--ink-muted)]">
                Set your minimum and maximum bet size in USD. Bets outside these bounds are blocked.
              </p>
            </div>

            <form onSubmit={handleSaveLimits} className="space-y-4">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="min-bet-usd" className="block text-xs font-bold uppercase">
                    Min Bet ($)
                  </label>
                  <input
                    id="min-bet-usd"
                    type="number"
                    min={walletSummary?.protocolMinBetUsd ?? PROTOCOL_MIN_BET_USD}
                    step="0.1"
                    value={minBetInput}
                    onChange={(e) => {
                      setLimitsDirty(true);
                      setMinBetInput(e.target.value);
                    }}
                    className="nb-input mt-1.5 font-mono"
                  />
                </div>

                <div>
                  <label htmlFor="max-bet-usd" className="block text-xs font-bold uppercase">
                    Max Bet ($) <span className="font-normal text-[var(--ink-muted)]">(optional)</span>
                  </label>
                  <input
                    id="max-bet-usd"
                    type="number"
                    min={walletSummary?.protocolMinBetUsd ?? PROTOCOL_MIN_BET_USD}
                    step="0.5"
                    placeholder="No limit"
                    value={maxBetInput}
                    onChange={(e) => {
                      setLimitsDirty(true);
                      setMaxBetInput(e.target.value);
                    }}
                    className="nb-input mt-1.5 font-mono"
                  />
                </div>
              </div>

              <div className="flex flex-wrap gap-2">
                {[
                  { label: '$0.50 – $1', min: '0.5', max: '1' },
                  { label: '$1 – $2', min: '1', max: '2' },
                  { label: '$0.50 – $5', min: '0.5', max: '5' },
                  { label: '$0.50 min · No max', min: '0.5', max: '' },
                ].map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => {
                      setLimitsDirty(true);
                      setMinBetInput(preset.min);
                      setMaxBetInput(preset.max);
                    }}
                    className="cursor-pointer border-2 border-[#111111] bg-white px-2.5 py-1 font-mono text-xs font-bold hover:bg-[var(--solar)]"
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
                {isSavingLimits ? 'Saving Limits…' : 'Save Bet Limits'}
              </button>

              {limitsNotice && (
                <div className="flex items-center gap-2 border-2 border-[#111111] bg-[var(--bloom-soft)] px-3 py-2 text-xs font-bold">
                  <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>{limitsNotice}</span>
                </div>
              )}
              {limitsError && (
                <div
                  role="alert"
                  className="flex items-center gap-2 border-2 border-[#111111] bg-[var(--doom-soft)] px-3 py-2 text-xs font-bold text-[#7f1d1d]"
                >
                  <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>{limitsError}</span>
                </div>
              )}
            </form>
          </section>

          {/* Withdraw Winnings Card */}
          <section aria-labelledby="withdraw-heading" className="nb-card p-5 sm:p-6">
            <div className="mb-4 flex items-start justify-between gap-2 border-b-3 border-[#111111] pb-3">
              <div>
                <h2 id="withdraw-heading" className="flex items-center gap-2 text-xl font-bold">
                  <ArrowUpRight className="h-5 w-5" aria-hidden="true" />
                  Withdraw Winnings &amp; Balance
                </h2>
                <p className="mt-1 text-xs font-medium text-[var(--ink-muted)]">
                  Withdraw any unlocked USDC balance (winnings + unused deposits) back to your
                  wallet.
                </p>
              </div>
              <span className="nb-badge bg-[var(--bloom-soft)] font-mono">
                {formatUsd(withdrawableUsd)}
              </span>
            </div>

            <form onSubmit={handleWithdraw} className="space-y-4">
              <div>
                <div className="flex items-center justify-between">
                  <label htmlFor="withdraw-amount-usd" className="text-xs font-bold uppercase">
                    Withdraw Amount ($ USDC)
                  </label>
                  <span className="font-mono text-xs text-[var(--ink-muted)]">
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
                  className="nb-input mt-1.5 font-mono"
                />
                <div className="mt-2 flex flex-wrap gap-2">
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
                      className="cursor-pointer border-2 border-[#111111] bg-white px-2.5 py-1 font-mono text-xs font-bold hover:bg-[var(--solar)] disabled:opacity-40"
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
                <div className="flex items-start gap-2 border-2 border-[#111111] bg-[var(--bloom-soft)] px-3 py-2 text-xs font-bold">
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  <div>
                    <p>{withdrawNotice}</p>
                    {lastWithdrawHash && (
                      <a
                        href={etherscanTxUrl(lastWithdrawHash)}
                        target="_blank"
                        rel="noreferrer"
                        className="mt-1 inline-flex items-center gap-1 font-mono underline"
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
                  className="flex items-start gap-2 border-2 border-[#111111] bg-[var(--doom-soft)] px-3 py-2 text-xs font-bold text-[#7f1d1d]"
                >
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>{withdrawError}</span>
                </div>
              )}
            </form>
          </section>
        </div>
      </div>

      {/* Wallet Activity Table */}
      <section aria-labelledby="ledger-heading" className="nb-card p-5 sm:p-6">
        <div className="mb-4 flex items-center justify-between border-b-3 border-[#111111] pb-3">
          <div>
            <h2 id="ledger-heading" className="text-xl font-bold">
              Wallet Activity
            </h2>
            <p className="mt-0.5 text-xs font-medium text-[var(--ink-muted)]">
              Deposits, USD conversions, bet stakes, returned stakes, and withdrawals.
            </p>
          </div>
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
      <div className="border-2 border-dashed border-[#111111] bg-[var(--surface-muted)] p-6 text-center text-sm font-medium text-[var(--ink-muted)]">
        No wallet activity yet. Deposit crypto above to fund your conviction bets.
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
        return 'bg-[var(--sky)]';
      default:
        return 'bg-[var(--surface-muted)]';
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
    <div className="nb-table-wrapper">
      <table className="nb-table">
        <thead>
          <tr>
            <th scope="col">Type</th>
            <th scope="col">Amount (USD)</th>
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
                <td>
                  <span className={`nb-badge font-mono ${badgeStyle(tx.type)}`}>
                    {labelFor(tx)}
                  </span>
                </td>
                <td className="font-mono text-sm font-bold">
                  {isCredit ? '+' : '-'}
                  {formatUsd(tx.usd_amount)}
                </td>
                <td className="text-xs font-medium">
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
                <td>
                  <span
                    className={`nb-badge font-mono ${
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
                <td className="font-mono text-xs">
                  <div className="flex flex-wrap gap-1.5">
                    {tx.tx_hash && (
                      <a
                        href={etherscanTxUrl(tx.tx_hash)}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-0.5 border border-[#111111] bg-white px-1.5 py-0.5 font-bold underline"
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
                        className="inline-flex items-center gap-0.5 border border-[#111111] bg-[var(--sky)] px-1.5 py-0.5 font-bold underline"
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
                        className="inline-flex items-center gap-0.5 border border-[#111111] bg-[var(--bloom-soft)] px-1.5 py-0.5 font-bold underline"
                      >
                        Credit
                        <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                      </a>
                    )}
                  </div>
                </td>
                <td className="font-mono text-xs text-[var(--ink-muted)]">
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
