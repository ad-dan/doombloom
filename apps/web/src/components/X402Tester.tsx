'use client';

import {
  SEPOLIA_ADDRESSES,
  type ThesisStance,
  type X402Challenge,
  type X402ReceiptRecord,
  type X402ThesisResponse,
} from '@doomorbloom/shared';
import {
  AlertTriangle,
  ArrowRight,
  ArrowUpRight,
  CheckCircle2,
  Coins,
  KeyRound,
  Loader2,
  Zap,
} from 'lucide-react';
import { useState } from 'react';
import { erc20Abi, formatUnits, type Address, type Hex } from 'viem';
import {
  useChainId,
  useConnect,
  useConnection,
  usePublicClient,
  useReadContract,
  useSwitchChain,
  useWriteContract,
} from 'wagmi';
import { sepolia } from 'wagmi/chains';
import { etherscanTxUrl, formatTimeAgo, truncateHex } from '@/lib/format';

interface X402TesterProps {
  receipts: X402ReceiptRecord[];
  onDataUpdated: () => Promise<void>;
}

const DEFAULT_PAY_AMOUNT_RAW = 100_000n; // 0.10 Sepolia USDC

export function X402Tester({ receipts, onDataUpdated }: X402TesterProps) {
  const { address, isConnected } = useConnection();
  const chainId = useChainId();
  const { connectors, mutateAsync: connectAsync } = useConnect();
  const { mutateAsync: switchChainAsync } = useSwitchChain();
  const { mutateAsync: writeContractAsync } = useWriteContract();
  const publicClient = usePublicClient({ chainId: sepolia.id });

  const [topic, setTopic] = useState('Trump');
  const [stance, setStance] = useState<ThesisStance>('doom');
  const [stepStatus, setStepStatus] = useState<
    'idle' | 'probing' | 'paying' | 'confirming' | 'verifying'
  >('idle');
  const [challenge402, setChallenge402] = useState<X402Challenge | null>(null);
  const [raw402Payload, setRaw402Payload] = useState<string | null>(null);
  const [paidTxHash, setPaidTxHash] = useState<Hex | null>(null);
  const [thesisResponse, setThesisResponse] = useState<X402ThesisResponse | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const usdcAddress = SEPOLIA_ADDRESSES.tokens.usdc;
  const { data: usdcBal } = useReadContract({
    address: usdcAddress,
    abi: erc20Abi,
    functionName: 'balanceOf',
    args: address ? [address] : undefined,
    chainId: sepolia.id,
    query: { enabled: Boolean(address) },
  });

  const probeEndpoint = async (): Promise<X402Challenge> => {
    const cleanTopic = topic.trim() || 'Trump';
    const res = await fetch(
      `/api/backend/api/x402/thesis?topic=${encodeURIComponent(cleanTopic)}&stance=${stance}`,
    );
    const body = await res.json().catch(() => ({}));
    if (res.status !== 402) {
      throw new Error(`Expected HTTP 402 challenge, got HTTP ${res.status}`);
    }
    const challenge: X402Challenge = body.payment ?? body.accepts?.[0];
    if (!challenge) {
      throw new Error('402 response did not include payment instructions.');
    }
    setChallenge402(challenge);
    setRaw402Payload(JSON.stringify(body, null, 2));
    return challenge;
  };

  const handleProbeOnly = async () => {
    setErrorMsg(null);
    setThesisResponse(null);
    setStepStatus('probing');
    try {
      await probeEndpoint();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to probe x402 endpoint');
    } finally {
      setStepStatus('idle');
    }
  };

  const handlePayAndUnlock = async () => {
    setErrorMsg(null);
    setThesisResponse(null);

    try {
      if (!isConnected || !address) {
        const injectedConnector = connectors[0];
        if (!injectedConnector) {
          throw new Error('MetaMask not detected in browser.');
        }
        await connectAsync({ connector: injectedConnector, chainId: sepolia.id });
        return;
      }

      if (chainId !== sepolia.id) {
        await switchChainAsync({ chainId: sepolia.id });
      }
      if (!publicClient) {
        throw new Error('Sepolia RPC client not ready.');
      }

      setStepStatus('probing');
      const challenge = challenge402 ?? (await probeEndpoint());
      const amountRaw = BigInt(challenge.maxAmountRequired || DEFAULT_PAY_AMOUNT_RAW);
      const payTo = challenge.payTo as Address;

      if (typeof usdcBal === 'bigint' && usdcBal < amountRaw) {
        throw new Error(
          `Insufficient Sepolia USDC (${formatUnits(usdcBal, 6)} USDC). Need ${formatUnits(amountRaw, 6)} USDC.`,
        );
      }

      setStepStatus('paying');
      const txHash = await writeContractAsync({
        address: usdcAddress,
        abi: erc20Abi,
        functionName: 'transfer',
        args: [payTo, amountRaw],
        chainId: sepolia.id,
      });
      setPaidTxHash(txHash);

      setStepStatus('confirming');
      const receipt = await publicClient.waitForTransactionReceipt({ hash: txHash });
      if (receipt.status !== 'success') {
        throw new Error(`USDC payment tx reverted (${txHash})`);
      }

      setStepStatus('verifying');
      const xPaymentPayload = btoa(
        JSON.stringify({
          txHash,
          chainId: sepolia.id,
          payer: address,
        }),
      );

      const cleanTopic = topic.trim() || 'Trump';
      const paidRes = await fetch(
        `/api/backend/api/x402/thesis?topic=${encodeURIComponent(cleanTopic)}&stance=${stance}`,
        {
          headers: {
            'X-PAYMENT': xPaymentPayload,
          },
        },
      );
      const paidBody = await paidRes.json().catch(() => ({}));
      if (!paidRes.ok) {
        throw new Error(
          typeof paidBody?.error === 'string'
            ? paidBody.error
            : `x402 verification failed (HTTP ${paidRes.status})`,
        );
      }

      setThesisResponse(paidBody as X402ThesisResponse);
      await onDataUpdated();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'x402 payment flow failed');
    } finally {
      setStepStatus('idle');
    }
  };

  const isBusy = stepStatus !== 'idle';

  const handshakeSteps = [
    {
      label: '1. Request',
      sub: 'GET /x402/thesis',
      done: Boolean(challenge402 || thesisResponse),
      active: stepStatus === 'probing',
    },
    {
      label: '2. 402 Gate',
      sub: '0.10 USDC Terms',
      done: Boolean(challenge402 || thesisResponse),
      active: false,
    },
    {
      label: '3. Sepolia Pay',
      sub: 'ERC-20 Transfer',
      done: Boolean(paidTxHash && (stepStatus === 'verifying' || thesisResponse)),
      active: stepStatus === 'paying' || stepStatus === 'confirming',
    },
    {
      label: '4. 200 OK',
      sub: 'Thesis Unlocked',
      done: Boolean(thesisResponse),
      active: stepStatus === 'verifying',
    },
  ];

  return (
    <section aria-labelledby="x402-heading" className="nb-card p-5 sm:p-6">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3 border-b-2 border-[#141414]/15 pb-4">
        <div>
          <span className="nb-badge bg-[var(--solar)]">HTTP 402 AGENT PAYWALL</span>
          <h2 id="x402-heading" className="mt-2 text-2xl font-extrabold tracking-tight">
            Interactive Sepolia <code className="font-mono">x402</code> Explorer
          </h2>
          <p className="mt-1 text-sm font-medium text-[var(--ink-muted)]">
            Machine-to-machine intelligence endpoint (<code className="font-mono font-bold">GET /api/x402/thesis</code>):
            returns <code className="font-mono font-bold">402 Payment Required</code> until paid
            with <code className="font-mono font-bold">0.10 Sepolia USDC</code> to the shared
            Bloxchain Account.
          </p>
        </div>

        <div className="nb-card-sm bg-[var(--sky-soft)] px-3.5 py-2 font-mono text-xs">
          <div className="font-extrabold uppercase tracking-wider text-[var(--ink-muted)]">
            Your Sepolia USDC
          </div>
          <div className="mt-0.5 text-sm font-extrabold">
            {isConnected && typeof usdcBal === 'bigint'
              ? `${Number(formatUnits(usdcBal, 6)).toFixed(2)} USDC`
              : 'Connect MetaMask'}
          </div>
        </div>
      </div>

      {/* 4-Step Handshake Stepper */}
      <div className="nb-card-inset mb-5 grid grid-cols-2 gap-2 p-3 sm:grid-cols-4">
        {handshakeSteps.map((st, idx) => (
          <div key={st.label} className="flex items-center gap-1.5">
            <div
              className={`flex-1 rounded-xl border-2 border-[#141414] px-2.5 py-2 text-xs ${
                st.done
                  ? 'bg-[var(--bloom-soft)] font-bold'
                  : st.active
                    ? 'bg-[var(--solar)] font-bold shadow-[2px_2px_0_#141414]'
                    : 'bg-[var(--surface)] opacity-75'
              }`}
            >
              <div className="font-extrabold">{st.label}</div>
              <div className="truncate font-mono text-[10px] text-[var(--ink-muted)]">
                {st.sub}
              </div>
            </div>
            {idx < 3 && (
              <ArrowRight
                className="hidden h-3.5 w-3.5 shrink-0 text-[var(--ink-muted)] sm:block"
                aria-hidden="true"
              />
            )}
          </div>
        ))}
      </div>

      {/* Controls */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="sm:col-span-2">
          <label htmlFor="x402-topic" className="block text-xs font-extrabold uppercase tracking-wider text-[var(--ink-muted)]">
            Query Topic
          </label>
          <input
            id="x402-topic"
            type="text"
            value={topic}
            onChange={(e) => setTopic(e.target.value)}
            placeholder="Trump, NVIDIA, Fed Rates…"
            className="nb-input mt-1.5"
          />
        </div>

        <div>
          <span className="block text-xs font-extrabold uppercase tracking-wider text-[var(--ink-muted)]">
            Stance
          </span>
          <div className="mt-1.5 grid grid-cols-2 gap-2">
            {(['doom', 'bloom'] as const).map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setStance(s)}
                aria-pressed={stance === s}
                className={`nb-pill-chip min-h-[48px] text-xs font-extrabold uppercase ${
                  stance === s
                    ? s === 'doom'
                      ? 'bg-[var(--doom)]'
                      : 'bg-[var(--bloom)]'
                    : 'bg-[var(--surface)] hover:bg-[var(--surface-muted)]'
                }`}
              >
                {s}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="mt-4 flex flex-wrap gap-3">
        <button
          type="button"
          onClick={handleProbeOnly}
          disabled={isBusy}
          className="nb-btn bg-[var(--surface)] text-sm"
        >
          {stepStatus === 'probing' ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          ) : (
            <KeyRound className="h-4 w-4" aria-hidden="true" />
          )}
          1. Request Without Payment (Get 402)
        </button>

        <button
          type="button"
          onClick={handlePayAndUnlock}
          disabled={isBusy}
          className="nb-btn bg-[var(--solar)] text-sm"
        >
          {isBusy && stepStatus !== 'probing' ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          ) : (
            <Zap className="h-4 w-4" aria-hidden="true" />
          )}
          {stepStatus === 'paying'
            ? 'Confirm 0.1 USDC Transfer in MetaMask…'
            : stepStatus === 'confirming'
              ? 'Waiting for Sepolia Receipt…'
              : stepStatus === 'verifying'
                ? 'Sending X-PAYMENT & Running Bloomer + Doomer…'
                : '2. Pay 0.1 USDC via x402 & Unlock Thesis'}
        </button>
      </div>

      {errorMsg && (
        <div
          role="alert"
          className="mt-4 flex items-start gap-2 rounded-2xl border-2 border-[#141414] bg-[var(--doom-soft)] px-3.5 py-2.5 text-sm font-bold text-[#7f1d1d]"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* 402 Challenge + 200 Unlocked Output */}
      <div className="mt-5 grid grid-cols-1 gap-4 lg:grid-cols-2">
        {raw402Payload && (
          <div className="rounded-2xl border-2 border-[#141414] bg-[var(--nav-dark)] p-4 text-[#f4f4f5] shadow-[3px_3px_0_#141414]">
            <div className="mb-2 flex items-center justify-between text-xs font-bold uppercase text-[var(--solar)]">
              <span>HTTP 402 Payment Required</span>
              <span className="font-mono">eip155:11155111 · 0.10 USDC</span>
            </div>
            <pre className="max-h-64 overflow-auto font-mono text-[11px] leading-relaxed">
              {raw402Payload}
            </pre>
          </div>
        )}

        {thesisResponse && (
          <div className="nb-pop rounded-2xl border-[2.5px] border-[#141414] bg-[var(--bloom-soft)] p-4 shadow-[4px_4px_0_#141414]">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b-2 border-[#141414]/20 pb-2.5">
              <div className="flex items-center gap-1.5 font-extrabold">
                <CheckCircle2 className="h-4 w-4 text-[#15803d]" aria-hidden="true" />
                <span>HTTP 200 OK · Unlocked via x402</span>
              </div>
              {paidTxHash && (
                <a
                  href={etherscanTxUrl(paidTxHash)}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 rounded-full border border-[#141414] bg-[var(--surface)] px-2.5 py-0.5 font-mono text-xs font-bold underline"
                >
                  Payment Tx: {truncateHex(paidTxHash)}
                  <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                </a>
              )}
            </div>

            <div className="mt-2.5 text-xs font-bold">
              Doomer Audit Verdict:{' '}
              <span className="nb-badge bg-[var(--solar)]">{thesisResponse.audit.verdict}</span>
            </div>
            <p className="mt-1.5 text-xs font-medium">{thesisResponse.audit.summary}</p>

            <ul className="mt-3 space-y-2">
              {thesisResponse.markets.map((m) => (
                <li
                  key={m.conditionId}
                  className="nb-card-sm p-2.5 text-xs"
                >
                  <div className="flex items-center justify-between gap-2 font-bold">
                    <span>{m.question}</span>
                    <span className="flex shrink-0 items-center gap-1.5">
                      {m.exposureType === 'second_order' && (
                        <span className="nb-badge bg-[var(--lilac)] font-mono text-[10px]">
                          INDIRECT
                        </span>
                      )}
                      <span className="nb-badge bg-[var(--sky)] font-mono">
                        {m.side} · {(m.weightBps / 100).toFixed(0)}%
                      </span>
                    </span>
                  </div>
                  <p className="mt-1 text-[11px] text-[var(--ink-muted)]">{m.rationale}</p>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      {/* Verified x402 Receipts Ledger */}
      {receipts.length > 0 && (
        <div className="nb-card-inset mt-5 p-4">
          <h3 className="flex items-center gap-1.5 text-sm font-extrabold uppercase tracking-wide">
            <Coins className="h-4 w-4" aria-hidden="true" />
            Verified x402 Payment Receipts (Anti-Replay Ledger)
          </h3>
          <div className="mt-2.5 grid grid-cols-1 gap-2 sm:grid-cols-2">
            {receipts.slice(0, 6).map((r) => (
              <div
                key={r.tx_hash}
                className="nb-card-sm flex items-center justify-between gap-2 px-3 py-2 text-xs"
              >
                <div>
                  <div className="font-bold">
                    {r.topic} · {r.stance.toUpperCase()}
                  </div>
                  <div className="font-mono text-[11px] text-[var(--ink-muted)]">
                    Payer {truncateHex(r.payer_address)} · {formatTimeAgo(r.created_at)}
                  </div>
                </div>
                <a
                  href={etherscanTxUrl(r.tx_hash)}
                  target="_blank"
                  rel="noreferrer"
                  className="rounded-full border border-[#141414] bg-[var(--solar)] px-2.5 py-0.5 font-mono font-bold underline"
                >
                  {formatUnits(BigInt(r.amount_raw || '0'), 6)} USDC
                </a>
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
