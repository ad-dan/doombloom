'use client';

import type { AgentRole } from '@doomorbloom/shared';
import {
  ArrowUpRight,
  BadgeCheck,
  Globe,
  Loader2,
  RefreshCw,
  Terminal,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import {
  resolveAllAgentsLive,
  type LiveEnsResolutionBundle,
} from '@/lib/ensv2';
import { etherscanAddressUrl, truncateHex } from '@/lib/format';

const ROLE_COLORS: Record<AgentRole, string> = {
  scout: 'bg-[var(--bloom)]',
  critic: 'bg-[var(--solar)]',
  trader: 'bg-[var(--sky)]',
  warden: 'bg-[var(--lilac)]',
};

export function EnsDirectory() {
  const [bundle, setBundle] = useState<LiveEnsResolutionBundle | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [probeState, setProbeState] = useState<{
    role: AgentRole;
    kind: 'card' | 'a2a';
    loading: boolean;
    output: string | null;
  } | null>(null);

  const loadEns = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const resolved = await resolveAllAgentsLive();
      setBundle(resolved);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to resolve ENSv2 records on Sepolia');
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadEns();
  }, [loadEns]);

  const handleProbe = async (role: AgentRole, kind: 'card' | 'a2a') => {
    setProbeState({ role, kind, loading: true, output: null });
    try {
      const res =
        kind === 'card'
          ? await fetch(`/api/backend/agents/${role}.json`)
          : await fetch(`/api/backend/a2a/${role}`, {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({
                jsonrpc: '2.0',
                id: 'ui-probe',
                method: 'status',
              }),
            });
      const data = await res.json();
      setProbeState({
        role,
        kind,
        loading: false,
        output: JSON.stringify(data, null, 2),
      });
    } catch (err) {
      setProbeState({
        role,
        kind,
        loading: false,
        output: `Error: ${err instanceof Error ? err.message : String(err)}`,
      });
    }
  };

  return (
    <section aria-labelledby="ens-heading" className="nb-card p-5 sm:p-6">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3 border-b-3 border-[#111111] pb-4">
        <div>
          <span className="nb-badge bg-[var(--bloom)]">ENSv2 + ERC-8004 DISCOVERY</span>
          <h2 id="ens-heading" className="mt-2 text-2xl font-bold tracking-tight">
            Live Sepolia ENSv2 Agent Directory
          </h2>
          <p className="mt-1 text-sm text-[var(--ink-muted)]">
            Resolved directly on Sepolia via <code className="font-mono font-bold">UniversalResolverV2</code>{' '}
            &amp; <code className="font-mono font-bold">@ensdomains/ensjs</code>—zero hardcoded mocks.
            Includes ENSIP-25 ERC-8004 verification and ENSIP-26 A2A/MCP/x402 endpoints.
          </p>
        </div>

        <button
          type="button"
          onClick={loadEns}
          disabled={isLoading}
          className="nb-btn bg-[var(--solar)] text-sm"
        >
          <RefreshCw
            className={`h-4 w-4 ${isLoading ? 'animate-spin' : ''}`}
            aria-hidden="true"
          />
          {isLoading ? 'Resolving Sepolia…' : 'Re-Resolve Live ENSv2'}
        </button>
      </div>

      {bundle && (
        <div className="mb-5 grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="nb-card-sm bg-[var(--surface-muted)] p-3 text-xs">
            <div className="font-bold uppercase text-[var(--ink-muted)]">Parent ENSv2 Domain</div>
            <div className="mt-1 flex items-center gap-1.5 font-mono text-sm font-bold">
              <Globe className="h-4 w-4" aria-hidden="true" />
              {bundle.domain}
            </div>
          </div>

          <div className="nb-card-sm bg-[var(--surface-muted)] p-3 text-xs">
            <div className="font-bold uppercase text-[var(--ink-muted)]">
              UserRegistryImpl Subregistry
            </div>
            <a
              href={etherscanAddressUrl(bundle.subregistryAddress)}
              target="_blank"
              rel="noreferrer"
              className="mt-1 inline-flex items-center gap-1 font-mono text-sm font-bold underline"
            >
              {truncateHex(bundle.subregistryAddress, 8, 6)}
              <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
            </a>
          </div>

          <div className="nb-card-sm bg-[var(--surface-muted)] p-3 text-xs">
            <div className="font-bold uppercase text-[var(--ink-muted)]">UniversalResolverV2</div>
            <a
              href={etherscanAddressUrl(bundle.universalResolverV2)}
              target="_blank"
              rel="noreferrer"
              className="mt-1 inline-flex items-center gap-1 font-mono text-sm font-bold underline"
            >
              {truncateHex(bundle.universalResolverV2, 8, 6)}
              <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
            </a>
          </div>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="mb-4 border-2 border-[#111111] bg-[var(--doom-soft)] px-4 py-3 text-sm font-bold text-[#7f1d1d]"
        >
          {error}
        </div>
      )}

      {isLoading && !bundle ? (
        <div className="flex items-center justify-center gap-2 border-2 border-[#111111] bg-[var(--surface-muted)] p-8 text-sm font-bold">
          <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
          Querying Sepolia UniversalResolverV2 for bloomer, doomer, zoomer &amp; boomer…
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {bundle?.agents.map((agent) => {
            const ensip25Verified = agent.ensip25Value === '1';
            const cardActive =
              probeState?.role === agent.role && probeState.kind === 'card';
            const a2aActive =
              probeState?.role === agent.role && probeState.kind === 'a2a';

            return (
              <article
                key={agent.role}
                className="border-3 border-[#111111] bg-white p-4 shadow-[4px_4px_0_#111111]"
              >
                <div className="flex flex-wrap items-start justify-between gap-2 border-b-2 border-[#111111] pb-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={`nb-badge ${ROLE_COLORS[agent.role]}`}>
                        {agent.displayName} ({agent.role})
                      </span>
                      {agent.agentId && (
                        <span className="nb-badge bg-white font-mono">
                          ERC-8004 #{agent.agentId}
                        </span>
                      )}
                      {ensip25Verified && (
                        <span className="nb-badge bg-[var(--bloom-soft)]">
                          <BadgeCheck className="h-3.5 w-3.5" aria-hidden="true" />
                          ENSIP-25 Verified
                        </span>
                      )}
                    </div>
                    <h3 className="mt-2 font-mono text-lg font-bold">{agent.subname}</h3>
                  </div>
                </div>

                {agent.descriptionText && (
                  <p className="mt-2.5 text-xs font-medium text-[var(--ink-muted)]">
                    {agent.descriptionText}
                  </p>
                )}

                <dl className="mt-3 space-y-1.5 font-mono text-xs">
                  <div className="flex flex-wrap justify-between gap-2">
                    <dt className="font-bold text-[var(--ink-muted)]">ETH Record:</dt>
                    <dd>
                      {agent.ethAddress ? (
                        <a
                          href={etherscanAddressUrl(agent.ethAddress)}
                          target="_blank"
                          rel="noreferrer"
                          className="font-bold underline"
                        >
                          {truncateHex(agent.ethAddress, 8, 6)}
                        </a>
                      ) : (
                        '—'
                      )}
                    </dd>
                  </div>
                  <div className="flex flex-wrap justify-between gap-2">
                    <dt className="font-bold text-[var(--ink-muted)]">ENSIP-25 Key:</dt>
                    <dd className="max-w-full truncate font-semibold">
                      {agent.ensip25Key ? `${truncateHex(agent.ensip25Key, 24, 12)} = ${agent.ensip25Value ?? 'null'}` : '—'}
                    </dd>
                  </div>
                  <div className="flex flex-wrap justify-between gap-2">
                    <dt className="font-bold text-[var(--ink-muted)]">agent-endpoint[a2a]:</dt>
                    <dd className="max-w-full truncate font-semibold">
                      {agent.endpoints.a2a ?? '—'}
                    </dd>
                  </div>
                  <div className="flex flex-wrap justify-between gap-2">
                    <dt className="font-bold text-[var(--ink-muted)]">agent-endpoint[mcp]:</dt>
                    <dd className="max-w-full truncate font-semibold">
                      {agent.endpoints.mcp ?? '—'}
                    </dd>
                  </div>
                  {agent.endpoints.x402 && (
                    <div className="flex flex-wrap justify-between gap-2">
                      <dt className="font-bold text-[var(--ink-muted)]">agent-endpoint[x402]:</dt>
                      <dd className="max-w-full truncate font-semibold text-[#111111]">
                        {agent.endpoints.x402}
                      </dd>
                    </div>
                  )}
                  <div className="flex flex-wrap justify-between gap-2">
                    <dt className="font-bold text-[var(--ink-muted)]">agent-context:</dt>
                    <dd className="max-w-full truncate font-semibold">
                      {agent.endpoints.context ?? '—'}
                    </dd>
                  </div>
                </dl>

                <div className="mt-3.5 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => handleProbe(agent.role, 'card')}
                    className="cursor-pointer border-2 border-[#111111] bg-[var(--surface-muted)] px-2.5 py-1.5 text-xs font-bold hover:bg-[var(--solar)]"
                  >
                    <Terminal className="mr-1 inline h-3.5 w-3.5" aria-hidden="true" />
                    Inspect ERC-8004 Card
                  </button>
                  <button
                    type="button"
                    onClick={() => handleProbe(agent.role, 'a2a')}
                    className="cursor-pointer border-2 border-[#111111] bg-[var(--sky)] px-2.5 py-1.5 text-xs font-bold hover:bg-[var(--solar)]"
                  >
                    Ping A2A Status
                  </button>
                </div>

                {(cardActive || a2aActive) && probeState && (
                  <div className="mt-3 border-2 border-[#111111] bg-[#111111] p-3 text-[#f4f4f5]">
                    <div className="mb-1 flex items-center justify-between text-[11px] font-bold uppercase text-[var(--solar)]">
                      <span>
                        {probeState.kind === 'card'
                          ? `/agents/${agent.role}.json`
                          : `POST /a2a/${agent.role}`}
                      </span>
                      <button
                        type="button"
                        onClick={() => setProbeState(null)}
                        className="cursor-pointer text-white underline"
                      >
                        Close
                      </button>
                    </div>
                    {probeState.loading ? (
                      <div className="font-mono text-xs">Fetching from Railway…</div>
                    ) : (
                      <pre className="max-h-52 overflow-auto font-mono text-[11px] leading-relaxed">
                        {probeState.output}
                      </pre>
                    )}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
