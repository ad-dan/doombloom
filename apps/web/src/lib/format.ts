import type {
  ResolverReputationRecord,
  ResolverTrustSummary,
  ResolverTrustTier,
} from '@doomorbloom/shared';

export function truncateAddress(value: string | null | undefined, start = 5, end = 4): string {
  if (!value) return '—';
  if (value.length <= start + end + 2) return value;
  return `${value.slice(0, start)}…${value.slice(-end)}`;
}

export const truncateHex = truncateAddress;

export function solanaExplorerTxUrl(signature: string, cluster = 'devnet'): string {
  return `https://explorer.solana.com/tx/${encodeURIComponent(signature)}?cluster=${encodeURIComponent(cluster)}`;
}

export function solanaExplorerAddressUrl(address: string, cluster = 'devnet'): string {
  return `https://explorer.solana.com/address/${encodeURIComponent(address)}?cluster=${encodeURIComponent(cluster)}`;
}

export function polymarketMarketUrl(slug: string): string {
  return `https://polymarket.com/event/${encodeURIComponent(slug)}`;
}

export function formatUsd(amount: number): string {
  if (!Number.isFinite(amount)) return '$0.00';
  const sign = amount < 0 ? '-' : '';
  return `${sign}$${Math.abs(amount).toFixed(2)}`;
}

export function formatCompactUsd(amount: number): string {
  if (!Number.isFinite(amount) || amount <= 0) return '$0';
  if (amount >= 1_000_000) return `$${(amount / 1_000_000).toFixed(1)}M`;
  if (amount >= 1_000) return `$${(amount / 1_000).toFixed(0)}K`;
  return `$${amount.toFixed(0)}`;
}

export function formatSignedUsd(amount: number): string {
  if (!Number.isFinite(amount)) return '$0.00';
  const sign = amount > 0 ? '+' : amount < 0 ? '-' : '';
  return `${sign}$${Math.abs(amount).toFixed(2)}`;
}

export function formatCents(prob: number): string {
  if (!Number.isFinite(prob)) return '0.0¢';
  return `${(prob * 100).toFixed(1)}¢`;
}

export function formatTimeAgo(iso: string): string {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return iso;
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return new Date(ts).toLocaleDateString();
}

export function formatMarketSourceLabel(
  sourceType?: string | null,
  conditionId?: string | null,
): string {
  const cond = (conditionId ?? '').toLowerCase();
  if (sourceType === 'CUSTOM_PYTH' || cond.startsWith('pyth:')) return 'PYTH ORACLE';
  if (cond.startsWith('kalshi:')) return 'KALSHI';
  if (cond.startsWith('jup:')) return 'JUPITER';
  if (sourceType === 'MIRRORED') return 'MIRRORED';
  return 'PM-AMM';
}

export interface ResolverBadgeInfo {
  label: string;
  detail: string;
  tier: ResolverTrustTier | 'UNKNOWN';
  bgClass: string;
  authority: string | null;
}

export function formatResolverTrustBadge(params: {
  trust?: ResolverTrustSummary | null;
  reputation?: ResolverReputationRecord | null;
  authority?: string | null;
}): ResolverBadgeInfo {
  const rep = params.reputation;
  const trust = params.trust;
  const authority = trust?.authority ?? rep?.authority_pubkey ?? params.authority ?? null;
  const tier = trust?.tier ?? rep?.tier ?? 'UNKNOWN';
  const score = trust?.trustScore ?? (rep ? Number(rep.trust_score) : null);
  const resolved = trust?.resolvedMarkets ?? rep?.resolved_markets ?? 0;
  const expired = trust?.expiredMarkets ?? rep?.expired_markets ?? 0;

  if (tier === 'SELF') {
    return {
      label: 'Boomer Owned',
      detail: 'Settled directly by Boomer (warden) oracle/keeper',
      tier,
      bgClass: 'bg-[var(--bloom-soft)] text-[#14532d]',
      authority,
    };
  }
  if (tier === 'VERIFIED') {
    return {
      label: 'Verified Resolver',
      detail: 'Allowlisted partner resolver authority',
      tier,
      bgClass: 'bg-[var(--bloom-soft)] text-[#14532d]',
      authority,
    };
  }
  if (tier === 'SCORED') {
    const rateTxt = expired > 0 ? ` · ${resolved}/${expired} resolved` : '';
    return {
      label: `Rep ${score ?? 0}/100`,
      detail: `External resolver scored ${score ?? 0}/100${rateTxt}`,
      tier,
      bgClass: 'bg-[var(--sky-soft)] text-[#141414]',
      authority,
    };
  }
  if (tier === 'BLOCKED') {
    return {
      label: 'Blocked Resolver',
      detail: 'Failed oracle or liveness audit',
      tier,
      bgClass: 'bg-[var(--doom-soft)] text-[#7f1d1d]',
      authority,
    };
  }
  if (tier === 'UNTRUSTED') {
    return {
      label: 'Unverified',
      detail: `Insufficient resolver history (${resolved}/${expired} resolved)`,
      tier,
      bgClass: 'bg-[var(--solar-soft)] text-[#78350f]',
      authority,
    };
  }
  return {
    label: authority ? `Auth ${truncateAddress(authority, 4, 4)}` : 'External',
    detail: authority ? `Market authority: ${authority}` : 'External resolver authority',
    tier: 'UNKNOWN',
    bgClass: 'bg-[var(--surface-muted)] text-[var(--ink-muted)]',
    authority,
  };
}
