'use client';

import type { ResolverPolicyMode, ResolverReputationRecord } from '@doomorbloom/shared';
import { ArrowUpRight, RefreshCw, ShieldCheck } from 'lucide-react';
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
  if (r.tier === 'SELF') return 'Boomer (Warden)';
  if (r.tier === 'VERIFIED') return 'Verified Resolver';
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
          <span className="nb-badge mb-1.5 bg-[var(--peach-soft)] uppercase tracking-wider">
            <ShieldCheck className="h-3 w-3" aria-hidden="true" />
            Resolver Reputation
          </span>
          <h1 className="text-2xl font-extrabold tracking-tight sm:text-3xl">Top Eligible Resolvers</h1>
          <p className="mt-0.5 max-w-2xl text-sm font-medium text-[var(--ink-muted)]">
            Highest-scoring pm-AMM market authorities eligible for trading in DoomOrBloom.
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
            {isLoadingSnapshot
              ? 'Loading eligible market resolvers…'
              : 'No eligible resolvers indexed yet.'}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="border-b-2 border-[#141414] bg-[var(--surface-muted)] text-[11px] font-extrabold uppercase tracking-wider text-[var(--ink-muted)]">
                  <th className="w-20 px-4 py-3">Rank</th>
                  <th className="px-4 py-3">Resolver</th>
                  <th className="w-28 px-4 py-3 text-right">Score</th>
                </tr>
              </thead>
              <tbody className="divide-y-[1.5px] divide-[#141414]/15">
                {eligibleTop.map((r, idx) => {
                  const name = getResolverDisplayName(r);
                  const score = Math.round(Number(r.trust_score));
                  return (
                    <tr
                      key={r.authority_pubkey}
                      className="transition-colors hover:bg-[var(--peach-soft)]/35"
                    >
                      <td className="px-4 py-3 font-mono text-xs font-extrabold tabular-nums">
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
                            className="inline-flex items-center gap-1 font-mono text-xs font-bold text-[var(--ink-muted)] hover:text-[var(--ink)] hover:underline"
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
                        <span
                          className={`inline-block rounded-full border border-[#141414] px-2.5 py-0.5 font-mono text-xs font-extrabold tabular-nums ${
                            score >= 90
                              ? 'bg-[var(--bloom)]'
                              : score >= 75
                                ? 'bg-[var(--sky-soft)]'
                                : 'bg-[var(--solar-soft)]'
                          }`}
                        >
                          {score}/100
                        </span>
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
