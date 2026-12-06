'use client';

import {
  SEPOLIA_ADDRESSES,
  type AgentLogRecord,
  type ThesisRecord,
} from '@doomorbloom/shared';
import {
  AlertOctagon,
  ArrowRight,
  ArrowUpRight,
  CheckCircle2,
  Loader2,
  Lock,
  ShieldAlert,
  ShieldCheck,
  ShieldOff,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { AgentAvatar } from '@/components/Mascots';
import { etherscanAddressUrl, etherscanTxUrl, formatTimeAgo, truncateHex } from '@/lib/format';

interface RogueActionDemoProps {
  activeThesis: ThesisRecord | null;
  logs: AgentLogRecord[];
  healthBalances: {
    eth: string;
    weth: string;
    usdc: string;
    marketSimReserveUsdc: string;
  } | null;
  onDataUpdated: () => Promise<void>;
}

interface RogueResult {
  rejected: boolean;
  txHash: string;
  reason: string;
  target: string;
  selector: string;
  etherscanUrl: string;
}

const WHITELIST_POLICY = [
  {
    operation: 'WETH_DEPOSIT',
    targetName: 'Sepolia WETH',
    target: SEPOLIA_ADDRESSES.tokens.weth,
    signature: 'deposit()',
    selector: '0xd0e30db0',
  },
  {
    operation: 'ERC20_APPROVE',
    targetName: 'WETH & USDC',
    target: SEPOLIA_ADDRESSES.tokens.usdc,
    signature: 'approve(address,uint256)',
    selector: '0x095ea7b3',
  },
  {
    operation: 'UNISWAP_PROXY_SWAP',
    targetName: 'Uniswap Permit2-Disabled Proxy',
    target: SEPOLIA_ADDRESSES.uniswap.permit2DisabledProxy,
    signature: 'execute(address,address,uint256,bytes,bytes[],uint256)',
    selector: '0x1e607b2e',
  },
  {
    operation: 'UNISWAP_UNIVERSAL_SWAP',
    targetName: 'Uniswap Universal Router',
    target: SEPOLIA_ADDRESSES.uniswap.universalRouter,
    signature: 'execute(bytes,bytes[],uint256)',
    selector: '0x3593564c',
  },
  {
    operation: 'DOOMBLOOM_CREDIT_WALLET',
    targetName: 'DoomBloomMarketSim',
    target: SEPOLIA_ADDRESSES.contracts.marketSim,
    signature: 'creditUserBalance(address,bytes32,uint256)',
    selector: '0xfad4e735',
  },
  {
    operation: 'DOOMBLOOM_OPEN_POS_BAL',
    targetName: 'DoomBloomMarketSim',
    target: SEPOLIA_ADDRESSES.contracts.marketSim,
    signature: 'openPositionsFromBalance(bytes32,address,(...)[])',
    selector: '0xeaf952c7',
  },
  {
    operation: 'DOOMBLOOM_OPEN_POSITIONS',
    targetName: 'DoomBloomMarketSim',
    target: SEPOLIA_ADDRESSES.contracts.marketSim,
    signature: 'openPositions(bytes32,address,(...)[])',
    selector: '0xbdfc3840',
  },
  {
    operation: 'DOOMBLOOM_SETTLE_POSITION',
    targetName: 'DoomBloomMarketSim',
    target: SEPOLIA_ADDRESSES.contracts.marketSim,
    signature: 'settlePosition(uint256,bool)',
    selector: '0x5a390f16',
  },
] as const;

export function RogueActionDemo({
  activeThesis,
  logs,
  healthBalances,
  onDataUpdated,
}: RogueActionDemoProps) {
  const [isTesting, setIsTesting] = useState(false);
  const [rogueError, setRogueError] = useState<string | null>(null);
  const [latestRogueResult, setLatestRogueResult] = useState<RogueResult | null>(null);

  const bloxchainAddress =
    process.env.NEXT_PUBLIC_BLOXCHAIN_ACCOUNT?.trim() ||
    SEPOLIA_ADDRESSES.contracts.bloxchainAccount ||
    '0xb5744D57471b132Cbbce8E6969eD1673C2eF95B6';

  const allowedLogs = useMemo(
    () =>
      logs.filter(
        (l) =>
          (l.event_type === 'bloxchain_allowed' || l.event_type === 'uniswap_swap') &&
          Boolean(l.tx_hash),
      ),
    [logs],
  );

  const rejectedLogs = useMemo(
    () => logs.filter((l) => l.event_type === 'bloxchain_rejected'),
    [logs],
  );

  const verificationTxs = (
    SEPOLIA_ADDRESSES as unknown as {
      verificationTxs?: Record<string, string>;
    }
  ).verificationTxs;

  const handleRunRogueTest = async () => {
    setIsTesting(true);
    setRogueError(null);
    try {
      const res = await fetch('/api/backend/api/demo/rogue-test', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(activeThesis ? { thesisId: activeThesis.id } : {}),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(json?.error || `Rogue test failed (HTTP ${res.status})`);
      }
      setLatestRogueResult(json as RogueResult);
      await onDataUpdated();
    } catch (err) {
      setRogueError(err instanceof Error ? err.message : 'Failed to dispatch rogue test');
    } finally {
      setIsTesting(false);
    }
  };

  return (
    <section aria-labelledby="bloxchain-heading" className="nb-card p-5 sm:p-6">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3 border-b-2 border-[#141414]/15 pb-4">
        <div>
          <span className="nb-badge bg-[var(--sky)]">BLOXCHAIN GUARDRAILS</span>
          <h2 id="bloxchain-heading" className="mt-2 text-2xl font-extrabold tracking-tight">
            Governance &amp; On-Chain Security
          </h2>
          <p className="mt-1 text-sm font-medium text-[var(--ink-muted)]">
            Every trade passes through Bloxchain&apos;s <code className="font-mono font-bold">RuntimeRBAC</code> +{' '}
            <code className="font-mono font-bold">GuardController</code> whitelist. Unauthorized
            transfers revert deterministically on Sepolia.
          </p>
        </div>

        <button
          type="button"
          onClick={handleRunRogueTest}
          disabled={isTesting}
          className="nb-btn bg-[var(--doom)] text-sm"
        >
          {isTesting ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          ) : (
            <AlertOctagon className="h-4 w-4" aria-hidden="true" />
          )}
          {isTesting
            ? 'Dispatching Rogue Tx to Sepolia…'
            : 'Simulate Rogue Action (Test Revert)'}
        </button>
      </div>

      {/* Interactive Security Gate Visual */}
      <div className="mb-5 grid grid-cols-1 gap-3 md:grid-cols-2">
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border-2 border-[#141414] bg-[var(--bloom-soft)] px-3.5 py-2.5 text-xs font-bold">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-[#15803d]" aria-hidden="true" />
            <span>Whitelisted Selector</span>
          </div>
          <div className="flex items-center gap-1.5 font-mono text-[11px]">
            <span className="rounded-full border border-[#141414] bg-[var(--surface)] px-2 py-0.5">
              openPositions()
            </span>
            <ArrowRight className="h-3 w-3" aria-hidden="true" />
            <span className="rounded-full border border-[#141414] bg-[var(--bloom)] px-2 py-0.5 font-extrabold">
              ALLOWED
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border-2 border-[#141414] bg-[var(--doom-soft)] px-3.5 py-2.5 text-xs font-bold">
          <div className="flex items-center gap-2">
            <ShieldOff className="h-4 w-4 text-[#991b1b]" aria-hidden="true" />
            <span>Unlisted Target / Call</span>
          </div>
          <div className="flex items-center gap-1.5 font-mono text-[11px]">
            <span className="rounded-full border border-[#141414] bg-[var(--surface)] px-2 py-0.5">
              transfer(0xdEaD)
            </span>
            <ArrowRight className="h-3 w-3" aria-hidden="true" />
            <span className="rounded-full border border-[#141414] bg-[var(--doom)] px-2 py-0.5 font-extrabold">
              REVERTED
            </span>
          </div>
        </div>
      </div>

      {/* Live Rogue Action Result Banner */}
      <div aria-live="polite" className="mb-5 space-y-2">
        {latestRogueResult && (
          <div className="nb-pop rounded-2xl border-[2.5px] border-[#141414] bg-[var(--doom-soft)] p-4 shadow-[4px_4px_0_#141414]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-extrabold text-[#7f1d1d]">
                <ShieldAlert className="h-5 w-5 shrink-0" aria-hidden="true" />
                <span>ON-CHAIN REVERT CONFIRMED — BLOXCHAIN BLOCKED ROGUE TRANSFER</span>
              </div>
              <a
                href={latestRogueResult.etherscanUrl || etherscanTxUrl(latestRogueResult.txHash)}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 rounded-full border-2 border-[#141414] bg-[var(--surface)] px-3 py-1 font-mono text-xs font-bold underline"
              >
                Reverted Tx: {truncateHex(latestRogueResult.txHash, 10, 6)}
                <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
              </a>
            </div>
            <div className="mt-2.5 grid grid-cols-1 gap-2 rounded-xl border border-[#141414]/25 bg-[var(--surface)]/75 p-2.5 font-mono text-xs sm:grid-cols-3">
              <div>
                <span className="font-bold">Target:</span> {truncateHex(latestRogueResult.target, 8, 6)}
              </div>
              <div>
                <span className="font-bold">Selector:</span> {latestRogueResult.selector}
              </div>
              <div className="sm:col-span-3">
                <span className="font-bold">Revert Reason:</span> {latestRogueResult.reason}
              </div>
            </div>
          </div>
        )}
        {rogueError && (
          <div
            role="alert"
            className="rounded-2xl border-2 border-[#141414] bg-[var(--doom-soft)] px-3.5 py-2.5 text-sm font-bold text-[#7f1d1d]"
          >
            {rogueError}
          </div>
        )}
      </div>

      {/* Account & Actor Architecture Strip */}
      <div className="mb-5 grid grid-cols-1 gap-3 md:grid-cols-4">
        <div className="nb-card-sm bg-[var(--solar)] p-3.5">
          <div className="flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wider">
            <Lock className="h-3.5 w-3.5" aria-hidden="true" />
            Shared Vault
          </div>
          <a
            href={etherscanAddressUrl(bloxchainAddress)}
            target="_blank"
            rel="noreferrer"
            className="mt-1 inline-flex items-center gap-1 font-mono text-sm font-bold underline"
          >
            {truncateHex(bloxchainAddress, 8, 6)}
            <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
          </a>
          {healthBalances && (
            <div className="mt-1 font-mono text-xs font-semibold">
              {Number(healthBalances.usdc).toFixed(2)} USDC · {Number(healthBalances.weth).toFixed(4)} WETH
            </div>
          )}
        </div>

        <div className="nb-card-sm bg-[var(--surface)] p-3.5">
          <div className="flex items-center gap-2">
            <AgentAvatar role="trader" className="h-7 w-7 shrink-0" />
            <div className="text-[11px] font-extrabold uppercase tracking-wider text-[var(--ink-muted)]">
              TRADER_ROLE
            </div>
          </div>
          <a
            href={etherscanAddressUrl(SEPOLIA_ADDRESSES.actors.trader)}
            target="_blank"
            rel="noreferrer"
            className="mt-1.5 inline-flex items-center gap-1 font-mono text-sm font-bold underline"
          >
            {truncateHex(SEPOLIA_ADDRESSES.actors.trader, 8, 6)}
            <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
          </a>
          <div className="mt-0.5 text-xs font-medium text-[var(--ink-muted)]">
            Raw EIP-712 digest signer
          </div>
        </div>

        <div className="nb-card-sm bg-[var(--surface)] p-3.5">
          <div className="flex items-center gap-2">
            <AgentAvatar role="warden" className="h-7 w-7 shrink-0" />
            <div className="text-[11px] font-extrabold uppercase tracking-wider text-[var(--ink-muted)]">
              BROADCASTER_ROLE
            </div>
          </div>
          <a
            href={etherscanAddressUrl(SEPOLIA_ADDRESSES.actors.warden)}
            target="_blank"
            rel="noreferrer"
            className="mt-1.5 inline-flex items-center gap-1 font-mono text-sm font-bold underline"
          >
            {truncateHex(SEPOLIA_ADDRESSES.actors.warden, 8, 6)}
            <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
          </a>
          <div className="mt-0.5 text-xs font-medium text-[var(--ink-muted)]">
            Instant auto-execute relayer
          </div>
        </div>

        <div className="nb-card-sm bg-[var(--bloom-soft)] p-3.5">
          <div className="text-[11px] font-extrabold uppercase tracking-wider text-[var(--ink-muted)]">
            MarketSim Reserve
          </div>
          <div className="font-display mt-1 text-lg font-extrabold tabular-nums">
            {healthBalances ? `$${Number(healthBalances.marketSimReserveUsdc).toFixed(2)} USDC` : '—'}
          </div>
          <a
            href={etherscanAddressUrl(SEPOLIA_ADDRESSES.contracts.marketSim)}
            target="_blank"
            rel="noreferrer"
            className="mt-0.5 inline-flex items-center gap-1 font-mono text-xs font-bold underline"
          >
            {truncateHex(SEPOLIA_ADDRESSES.contracts.marketSim, 6, 4)}
            <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
          </a>
        </div>
      </div>

      {/* Whitelist Policy + Allowed vs Rejected Logs */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        {/* Whitelisted Selectors */}
        <div className="nb-card-inset p-4">
          <h3 className="flex items-center gap-2 text-sm font-extrabold uppercase tracking-wide">
            <ShieldCheck className="h-4 w-4 text-[#15803d]" aria-hidden="true" />
            GuardController Allowlist ({WHITELIST_POLICY.length} rules)
          </h3>
          <div className="mt-3 space-y-2">
            {WHITELIST_POLICY.map((item) => (
              <div
                key={item.operation}
                className="nb-card-sm flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs"
              >
                <div className="min-w-0 flex-1">
                  <div className="font-extrabold">{item.targetName}</div>
                  <div className="truncate font-mono text-[11px] text-[var(--ink-muted)]">
                    {item.signature}
                  </div>
                </div>
                <div className="shrink-0 text-right font-mono">
                  <a
                    href={etherscanAddressUrl(item.target)}
                    target="_blank"
                    rel="noreferrer"
                    className="font-bold underline"
                  >
                    {truncateHex(item.target, 6, 4)}
                  </a>
                  <div className="mt-0.5">
                    <span className="rounded-full border border-[#141414]/40 bg-[var(--solar-soft)] px-2 py-0.5 text-[10px] font-bold">
                      {item.selector}
                    </span>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Allowed vs Rejected Proof Log */}
        <div className="space-y-4">
          <div className="rounded-2xl border-2 border-[#141414] bg-[var(--bloom-soft)] p-4">
            <h3 className="flex items-center gap-2 text-sm font-extrabold uppercase tracking-wide">
              <CheckCircle2 className="h-4 w-4 text-[#15803d]" aria-hidden="true" />
              Allowed Auto-Execute Log
            </h3>
            <div className="mt-2.5 max-h-48 space-y-2 overflow-y-auto pr-1">
              {allowedLogs.length > 0 ? (
                allowedLogs.slice(0, 8).map((log) => (
                  <div
                    key={log.id}
                    className="nb-card-sm flex items-center justify-between gap-2 px-3 py-2 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="truncate font-bold">{log.message}</div>
                      <div className="font-mono text-[11px] text-[var(--ink-muted)]">
                        {log.event_type} · {formatTimeAgo(log.created_at)}
                      </div>
                    </div>
                    {log.tx_hash && (
                      <a
                        href={etherscanTxUrl(log.tx_hash)}
                        target="_blank"
                        rel="noreferrer"
                        className="shrink-0 rounded-full border border-[#141414] bg-[var(--bloom)] px-2.5 py-0.5 font-mono text-[11px] font-bold underline"
                      >
                        {truncateHex(log.tx_hash)}
                      </a>
                    )}
                  </div>
                ))
              ) : (
                verificationTxs?.allowedUniswapSwap && (
                  <div className="nb-card-sm px-3 py-2 font-mono text-xs">
                    Seed Swap:{' '}
                    <a
                      href={etherscanTxUrl(verificationTxs.allowedUniswapSwap)}
                      target="_blank"
                      rel="noreferrer"
                      className="font-bold underline"
                    >
                      {truncateHex(verificationTxs.allowedUniswapSwap)}
                    </a>
                  </div>
                )
              )}
            </div>
          </div>

          <div className="rounded-2xl border-2 border-[#141414] bg-[var(--doom-soft)] p-4">
            <h3 className="flex items-center gap-2 text-sm font-extrabold uppercase tracking-wide">
              <ShieldAlert className="h-4 w-4 text-[#991b1b]" aria-hidden="true" />
              Rejected Rogue Action Proofs
            </h3>
            <div className="mt-2.5 max-h-48 space-y-2 overflow-y-auto pr-1">
              {rejectedLogs.map((log) => (
                <div
                  key={log.id}
                  className="nb-card-sm flex items-center justify-between gap-2 px-3 py-2 text-xs"
                >
                  <div className="min-w-0">
                    <div className="truncate font-bold text-[#7f1d1d]">{log.message}</div>
                    <div className="font-mono text-[11px] text-[var(--ink-muted)]">
                      {formatTimeAgo(log.created_at)}
                    </div>
                  </div>
                  {log.tx_hash && (
                    <a
                      href={etherscanTxUrl(log.tx_hash)}
                      target="_blank"
                      rel="noreferrer"
                      className="shrink-0 rounded-full border border-[#141414] bg-[var(--doom)] px-2.5 py-0.5 font-mono text-[11px] font-bold underline"
                    >
                      {truncateHex(log.tx_hash)}
                    </a>
                  )}
                </div>
              ))}
              {verificationTxs?.rejectedRogueCall && (
                <div className="nb-card-sm flex items-center justify-between gap-2 px-3 py-2 text-xs">
                  <div className="min-w-0">
                    <div className="font-bold">Baseline On-Chain Proof</div>
                    <div className="truncate font-mono text-[11px] text-[var(--ink-muted)]">
                      {verificationTxs.rejectedReason || 'TargetNotWhitelisted'}
                    </div>
                  </div>
                  <a
                    href={etherscanTxUrl(verificationTxs.rejectedRogueCall)}
                    target="_blank"
                    rel="noreferrer"
                    className="shrink-0 rounded-full border border-[#141414] bg-[var(--doom)] px-2.5 py-0.5 font-mono text-[11px] font-bold underline"
                  >
                    {truncateHex(verificationTxs.rejectedRogueCall)}
                  </a>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
