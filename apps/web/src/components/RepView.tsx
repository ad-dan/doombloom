'use client';

import type { ResolverPolicyMode, ResolverReputationRecord } from '@doomorbloom/shared';
import { ArrowUpRight, RefreshCw } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useAppState } from '@/components/AppContext';
import { solanaExplorerAddressUrl, truncateAddress } from '@/lib/format';

const MAX_ELIGIBLE_ROWS = 25;

function isEligibleResolver(
  r: ResolverReputationRecord,
  policyMode: ResolverPolicyMode,
  minTrustScore: number,
): boolean {
  if (r.tier === 'BLOCKED') return false;
  if (r.tier === 'SELF' || r.tier === 'VERIFIED') return true;
  if (policyMode === 'strict') return false;
  if (policyMode === 'open') return true;
  return r.tier === 'SCORED' && Number(r.trust_score) >= minTrustScore;
}

function getResolverDisplayName(r: ResolverReputationRecord): string | null {
  if (r.tier === 'SELF') return 'Doblo';
  if (r.tier === 'VERIFIED') return 'Verified';
  return null;
}

export function RepView() {
  const { resolvers, resolverPolicy, refreshResolvers, isLoadingSnapshot } = useAppState();
  const [isRefreshing, setIsRefreshing] = useState(false);

  const eligibleTop = useMemo(() => {
    return resolvers
      .filter((r) =>
        isEligibleResolver(r, resolverPolicy.policyMode, resolverPolicy.minTrustScore),
      )
      .sort(
        (a, b) =>
          Number(b.trust_score) - Number(a.trust_score) ||
          b.resolved_markets - a.resolved_markets,
      )
      .slice(0, MAX_ELIGIBLE_ROWS);
  }, [resolverPolicy.minTrustScore, resolverPolicy.policyMode, resolvers]);

  const handleRefresh = async () => {
    setIsRefreshing(true);
    try {
      await refreshResolvers(true);
    } finally {
      setIsRefreshing(false);
    }
  };

  return (
    <div className="nb-enter space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight sm:text-3xl">Market Resolvers</h1>
          <p className="mt-0.5 text-sm font-medium text-[var(--ink-muted)]">
            Public sources that settle market outcomes, ranked by track record.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void handleRefresh()}
          disabled={isRefreshing}
          className="nb-pill-chip bg-[var(--surface)] hover:bg-[var(--peach-soft)] disabled:opacity-50"
        >
          <RefreshCw
            className={`h-3.5 w-3.5 ${isRefreshing ? 'animate-spin' : ''}`}
            aria-hidden="true"
          />
          Refresh
        </button>
      </div>

      <div className="nb-card overflow-hidden bg-[var(--surface)]">
        {eligibleTop.length === 0 ? (
          <div className="p-6 text-center text-sm font-semibold text-[var(--ink-muted)]">
            {isLoadingSnapshot ? 'Loading…' : 'No resolvers listed yet.'}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-[var(--border-medium)] bg-[var(--surface-muted)]/75 text-xs font-extrabold text-[var(--ink-muted)]">
                  <th className="w-20 px-4 py-3">Rank</th>
                  <th className="px-4 py-3">Resolver</th>
                  <th className="w-44 px-4 py-3 text-right">Track Record</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#141414]/12">
                {eligibleTop.map((r, idx) => {
                  const name = getResolverDisplayName(r);
                  const score = Math.round(Number(r.trust_score));
                  const clampedScore = Math.max(0, Math.min(100, score));
                  return (
                    <tr
                      key={r.authority_pubkey}
                      className="transition-colors hover:bg-[var(--surface-muted)]/45"
                    >
                      <td className="px-4 py-3 font-mono text-xs font-extrabold text-[var(--ink-muted)] tabular-nums">
                        #{idx + 1}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap items-center gap-2">
                          {name && <span className="font-extrabold text-[var(--ink)]">{name}</span>}
                          <a
                            href={solanaExplorerAddressUrl(r.authority_pubkey)}
                            target="_blank"
                            rel="noreferrer"
                            title={r.authority_pubkey}
                            className="inline-flex items-center gap-1 font-mono text-xs font-bold text-[var(--ink-muted)] transition-colors hover:text-[var(--ink)] hover:underline"
                          >
                            <span className="hidden sm:inline">{r.authority_pubkey}</span>
                            <span className="sm:hidden">
                              {truncateAddress(r.authority_pubkey, 6, 6)}
                            </span>
                            <ArrowUpRight className="h-3 w-3 shrink-0" aria-hidden="true" />
                          </a>
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex items-center justify-end gap-2.5">
                          <div
                            className="hidden h-1.5 w-16 overflow-hidden rounded-full bg-[var(--border-subtle)] sm:block"
                            aria-hidden="true"
                          >
                            <div
                              className={`h-full rounded-full ${
                                score >= 90
                                  ? 'bg-[#16a34a]'
                                  : score >= 75
                                    ? 'bg-[#0284c7]'
                                    : 'bg-[#ca8a04]'
                              }`}
                              style={{ width: `${clampedScore}%` }}
                            />
                          </div>
                          <span
                            className={`inline-block rounded-full border border-[var(--border-medium)] px-2.5 py-0.5 font-mono text-xs font-extrabold tabular-nums ${
                              score >= 90
                                ? 'bg-[var(--bloom)]'
                                : score >= 75
                                  ? 'bg-[var(--sky-soft)]'
                                  : 'bg-[var(--solar-soft)]'
                            }`}
                          >
                            {score}/100
                          </span>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
