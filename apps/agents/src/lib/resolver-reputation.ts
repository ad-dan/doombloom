import type * as PmAmmSdkTypes from '@pm-amm/sdk';
import type {
  ResolverPolicyMode,
  ResolverReputationRecord,
  ResolverTrustSummary,
  ResolverTrustTier,
} from '@doomorbloom/shared';
import { PublicKey } from '@solana/web3.js';
import { decodeMarketName, marketState, safeBnToNumber } from './pm-amm.js';
import { ORACLE_ASSETS } from './price-oracle.js';

const MAX_VALID_END_TS = 4_102_444_800; // 2100-01-01
const ABANDON_GRACE_SECS = 3_600; // 1h grace window after expiry before flagging abandoned
const ORACLE_AUDIT_WINDOW_SECS = 72 * 3_600; // Audit objective markets expired within last 72h
const ORACLE_CLEAR_MARGIN_PCT = 0.02; // 2% margin away from strike to avoid feed-spread/wick false positives

export interface RawMarketEntry {
  publicKey: PublicKey;
  account: PmAmmSdkTypes.MarketAccount;
}

export function getResolverPolicyMode(): ResolverPolicyMode {
  const raw = process.env.RESOLVER_POLICY_MODE?.trim().toLowerCase();
  if (raw === 'strict' || raw === 'reputation' || raw === 'open') {
    return raw;
  }
  return 'reputation';
}

export function getMinResolverTrustScore(): number {
  const raw = Number(process.env.MIN_RESOLVER_TRUST_SCORE ?? 55);
  return Number.isFinite(raw) ? Math.max(0, Math.min(100, raw)) : 55;
}

function parseAddressSet(envValue: string | undefined): Set<string> {
  const set = new Set<string>();
  if (!envValue) return set;
  for (const part of envValue.split(',')) {
    const clean = part.trim();
    if (!clean) continue;
    try {
      set.add(new PublicKey(clean).toBase58());
    } catch {
      // Ignore malformed pubkey entries
    }
  }
  return set;
}

export function getVerifiedAuthoritiesSet(): Set<string> {
  return parseAddressSet(process.env.VERIFIED_MARKET_AUTHORITIES);
}

export function getBlockedAuthoritiesSet(): Set<string> {
  return parseAddressSet(process.env.BLOCKED_MARKET_AUTHORITIES);
}

export function isReadableMarketQuestion(question: string): boolean {
  const q = question.trim();
  if (q.length < 12 || !q.includes(' ')) return false;
  if (q.includes('|') || /@\d{8,}/.test(q)) return false;
  if (/^[a-z0-9-]+$/i.test(q)) return false;
  if (/\b\d{5,}>\d{3,}\b/.test(q)) return false;
  return true;
}

interface ParsedObjectivePriceClaim {
  coinbasePair: string;
  op: 'gt' | 'lt';
  targetPrice: number;
}

function parseObjectivePriceClaim(question: string): ParsedObjectivePriceClaim | null {
  const q = question.trim();
  if (!q || /\b(vs|or|win|beat|reach|hit)\b/i.test(q)) return null;

  // Match patterns like "BTC > $56,000", "SOL >= 60", "ETH<1310", "Gold > $3,625"
  const m = q.match(
    /\b(BTC|ETH|SOL|XRP|DOGE|AVAX|LINK|SUI|GOLD)\b\s*(>=|<=|>|<|above|below|under|over)\s*\$?([0-9][0-9,]*(?:\.[0-9]+)?)\b/i,
  );
  if (!m) return null;

  const sym = m[1].toUpperCase();
  const opRaw = m[2].toLowerCase();
  const targetPrice = Number(m[3].replace(/,/g, ''));
  if (!Number.isFinite(targetPrice) || targetPrice <= 0) return null;

  const asset = ORACLE_ASSETS.find((a) => a.symbol === sym);
  if (!asset) return null;

  const op: 'gt' | 'lt' =
    opRaw === '<' || opRaw === '<=' || opRaw === 'below' || opRaw === 'under' ? 'lt' : 'gt';
  return { coinbasePair: asset.coinbasePair, op, targetPrice };
}

const historicalCandleCache = new Map<string, number | null>();
const auditedMarketResultCache = new Map<string, 'pass' | 'mismatch'>();

async function fetchCoinbasePriceAtTs(pair: string, targetTs: number): Promise<number | null> {
  const bucket = Math.floor(targetTs / 60) * 60;
  const cacheKey = `${pair}:${bucket}`;
  if (historicalCandleCache.has(cacheKey)) {
    return historicalCandleCache.get(cacheKey) ?? null;
  }

  try {
    const startIso = new Date((bucket - 120) * 1000).toISOString();
    const endIso = new Date((bucket + 120) * 1000).toISOString();
    const url = `https://api.exchange.coinbase.com/products/${encodeURIComponent(
      pair,
    )}/candles?start=${encodeURIComponent(startIso)}&end=${encodeURIComponent(
      endIso,
    )}&granularity=60`;
    const res = await fetch(url, {
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(4_000),
    });
    if (!res.ok) {
      historicalCandleCache.set(cacheKey, null);
      return null;
    }
    const candles = (await res.json()) as Array<[number, number, number, number, number, number]>;
    if (!Array.isArray(candles) || candles.length === 0) {
      historicalCandleCache.set(cacheKey, null);
      return null;
    }
    // Coinbase candle format: [time, low, high, open, close, volume]
    let best = candles[0];
    let bestDiff = Math.abs(candles[0][0] - targetTs);
    for (const c of candles) {
      const diff = Math.abs(c[0] - targetTs);
      if (diff < bestDiff) {
        best = c;
        bestDiff = diff;
      }
    }
    const closePrice = Number(best[4]);
    const valid = Number.isFinite(closePrice) && closePrice > 0 ? closePrice : null;
    historicalCandleCache.set(cacheKey, valid);
    return valid;
  } catch {
    historicalCandleCache.set(cacheKey, null);
    return null;
  }
}

export function toResolverTrustSummary(
  rep: ResolverReputationRecord,
): ResolverTrustSummary {
  return {
    authority: rep.authority_pubkey,
    tier: rep.tier,
    trustScore: Number(rep.trust_score),
    resolvedMarkets: rep.resolved_markets,
    expiredMarkets: rep.expired_markets,
    abandonedMarkets: rep.abandoned_markets,
    oracleMismatches: rep.oracle_mismatches,
  };
}

export function buildFallbackReputation(
  authority: string,
  wardenAuthority: string,
): ResolverReputationRecord {
  const verifiedSet = getVerifiedAuthoritiesSet();
  const blockedSet = getBlockedAuthoritiesSet();
  const nowIso = new Date().toISOString();

  if (authority === wardenAuthority) {
    return {
      authority_pubkey: authority,
      tier: 'SELF',
      trust_score: 100,
      total_markets: 0,
      expired_markets: 0,
      resolved_markets: 0,
      abandoned_markets: 0,
      active_markets: 0,
      oracle_checked_markets: 0,
      oracle_mismatches: 0,
      avg_resolve_delay_secs: null,
      total_active_liquidity_usdc: 0,
      last_audited_at: nowIso,
      notes: 'Boomer (self-controlled warden authority)',
    };
  }
  if (blockedSet.has(authority)) {
    return {
      authority_pubkey: authority,
      tier: 'BLOCKED',
      trust_score: 0,
      total_markets: 0,
      expired_markets: 0,
      resolved_markets: 0,
      abandoned_markets: 0,
      active_markets: 0,
      oracle_checked_markets: 0,
      oracle_mismatches: 0,
      avg_resolve_delay_secs: null,
      total_active_liquidity_usdc: 0,
      last_audited_at: nowIso,
      notes: 'Blocked by BLOCKED_MARKET_AUTHORITIES',
    };
  }
  if (verifiedSet.has(authority)) {
    return {
      authority_pubkey: authority,
      tier: 'VERIFIED',
      trust_score: 95,
      total_markets: 0,
      expired_markets: 0,
      resolved_markets: 0,
      abandoned_markets: 0,
      active_markets: 0,
      oracle_checked_markets: 0,
      oracle_mismatches: 0,
      avg_resolve_delay_secs: null,
      total_active_liquidity_usdc: 0,
      last_audited_at: nowIso,
      notes: 'Allowlisted via VERIFIED_MARKET_AUTHORITIES',
    };
  }

  return {
    authority_pubkey: authority,
    tier: 'UNTRUSTED',
    trust_score: 0,
    total_markets: 0,
    expired_markets: 0,
    resolved_markets: 0,
    abandoned_markets: 0,
    active_markets: 0,
    oracle_checked_markets: 0,
    oracle_mismatches: 0,
    avg_resolve_delay_secs: null,
    total_active_liquidity_usdc: 0,
    last_audited_at: nowIso,
    notes: 'No resolver history indexed yet',
  };
}

export function evaluateAuthorityTrust(params: {
  authority: string;
  reputation?: ResolverReputationRecord | null;
  wardenAuthority: string;
  policyMode?: ResolverPolicyMode;
  minTrustScore?: number;
}): {
  allowed: boolean;
  reason?: string;
  record: ResolverReputationRecord;
  summary: ResolverTrustSummary;
} {
  const policyMode = params.policyMode ?? getResolverPolicyMode();
  const minTrustScore = params.minTrustScore ?? getMinResolverTrustScore();
  const record =
    params.reputation ?? buildFallbackReputation(params.authority, params.wardenAuthority);
  const summary = toResolverTrustSummary(record);

  if (record.tier === 'BLOCKED') {
    return {
      allowed: false,
      reason: `Resolver ${params.authority.slice(0, 6)}... is BLOCKED (${
        record.notes || `${record.oracle_mismatches} oracle mismatches`
      }).`,
      record,
      summary,
    };
  }

  if (record.tier === 'SELF' || record.tier === 'VERIFIED') {
    return { allowed: true, record, summary };
  }

  if (policyMode === 'strict') {
    return {
      allowed: false,
      reason: `Strict resolver policy allows only Boomer or verified authorities (${params.authority.slice(
        0,
        6,
      )}... is ${record.tier}).`,
      record,
      summary,
    };
  }

  if (policyMode === 'open') {
    return { allowed: true, record, summary };
  }

  // 'reputation' mode
  if (record.tier === 'SCORED' && record.trust_score >= minTrustScore) {
    return { allowed: true, record, summary };
  }

  return {
    allowed: false,
    reason: `Resolver ${params.authority.slice(0, 6)}... has score ${record.trust_score}/100 (${
      record.resolved_markets
    }/${record.expired_markets} expired resolved; requires SCORED >= ${minTrustScore}).`,
    record,
    summary,
  };
}

/**
 * Computes reputation records across all on-chain pm-AMM market authorities,
 * combining liveness (resolved vs abandoned), metadata hygiene, liquidity depth,
 * and spot/candle truthfulness audits on objective price-threshold markets.
 */
export async function computeResolverReputations(params: {
  markets: RawMarketEntry[];
  wardenAuthority: string;
  maxOracleAuditsPerRun?: number;
}): Promise<ResolverReputationRecord[]> {
  const nowSecs = Math.floor(Date.now() / 1000);
  const verifiedSet = getVerifiedAuthoritiesSet();
  const blockedSet = getBlockedAuthoritiesSet();
  const minTrustScore = getMinResolverTrustScore();
  const maxAudits = params.maxOracleAuditsPerRun ?? 12;

  interface Acc {
    totalMarkets: number;
    expiredMarkets: number;
    resolvedMarkets: number;
    abandonedMarkets: number;
    activeMarkets: number;
    readableMarkets: number;
    totalActiveLiquidityUsdc: number;
    oracleChecked: number;
    oracleMismatches: number;
    auditCandidates: Array<{
      marketPda: string;
      endTs: number;
      winner: 'yes' | 'no';
      claim: ParsedObjectivePriceClaim;
    }>;
  }

  const byAuth = new Map<string, Acc>();
  const ensureAcc = (auth: string): Acc => {
    let acc = byAuth.get(auth);
    if (!acc) {
      acc = {
        totalMarkets: 0,
        expiredMarkets: 0,
        resolvedMarkets: 0,
        abandonedMarkets: 0,
        activeMarkets: 0,
        readableMarkets: 0,
        totalActiveLiquidityUsdc: 0,
        oracleChecked: 0,
        oracleMismatches: 0,
        auditCandidates: [],
      };
      byAuth.set(auth, acc);
    }
    return acc;
  };

  // Always include Boomer and explicit allow/blocklist entries
  ensureAcc(params.wardenAuthority);
  for (const v of verifiedSet) ensureAcc(v);
  for (const b of blockedSet) ensureAcc(b);

  for (const entry of params.markets) {
    const auth = entry.account.authority.toBase58();
    const acc = ensureAcc(auth);
    acc.totalMarkets += 1;

    const question = decodeMarketName(entry.account.name);
    const readable = isReadableMarketQuestion(question);
    if (readable) acc.readableMarkets += 1;

    const rawEndTs = safeBnToNumber(entry.account.endTs, 0);
    if (rawEndTs <= 0 || rawEndTs > MAX_VALID_END_TS) {
      continue;
    }

    const rawLastAccrual = safeBnToNumber(entry.account.lastAccrualTs, 0);
    const safeAcct =
      rawLastAccrual <= MAX_VALID_END_TS
        ? entry.account
        : ({
            ...entry.account,
            lastAccrualTs: entry.account.endTs,
          } as PmAmmSdkTypes.MarketAccount);

    let st;
    try {
      st = marketState(safeAcct, nowSecs);
    } catch {
      continue;
    }

    const isExpired = rawEndTs <= nowSecs;
    if (isExpired) {
      acc.expiredMarkets += 1;
      if (st.resolved) {
        acc.resolvedMarkets += 1;
        const pdaStr = entry.publicKey.toBase58();
        const cachedAudit = auditedMarketResultCache.get(pdaStr);
        if (cachedAudit === 'pass') {
          acc.oracleChecked += 1;
        } else if (cachedAudit === 'mismatch') {
          acc.oracleChecked += 1;
          acc.oracleMismatches += 1;
        } else if (
          st.winner &&
          nowSecs - rawEndTs <= ORACLE_AUDIT_WINDOW_SECS &&
          readable
        ) {
          const claim = parseObjectivePriceClaim(question);
          if (claim) {
            acc.auditCandidates.push({
              marketPda: pdaStr,
              endTs: rawEndTs,
              winner: st.winner,
              claim,
            });
          }
        }
      } else if (nowSecs - rawEndTs >= ABANDON_GRACE_SECS) {
        acc.abandonedMarkets += 1;
      }
    } else if (st.resolved) {
      acc.resolvedMarkets += 1;
    } else {
      const lEffUsdc = st.lEff / 1e6;
      if (
        st.secondsLeft >= 300 &&
        lEffUsdc >= 2 &&
        st.price >= 0.02 &&
        st.price <= 0.98 &&
        question.length >= 6
      ) {
        acc.activeMarkets += 1;
        acc.totalActiveLiquidityUsdc += lEffUsdc;
      }
    }
  }

  // Run bounded historical-candle truthfulness checks on recently resolved objective claims
  let auditsRemaining = maxAudits;
  for (const acc of byAuth.values()) {
    if (auditsRemaining <= 0) break;
    for (const cand of acc.auditCandidates.slice(0, 3)) {
      if (auditsRemaining <= 0) break;
      auditsRemaining -= 1;
      const spot = await fetchCoinbasePriceAtTs(cand.claim.coinbasePair, cand.endTs);
      if (spot === null) continue;

      const diffRatio = (spot - cand.claim.targetPrice) / cand.claim.targetPrice;
      if (Math.abs(diffRatio) < ORACLE_CLEAR_MARGIN_PCT) {
        // Too close to strike to call definitively without exact Pyth slot feed
        continue;
      }

      const expectedWinner: 'yes' | 'no' =
        cand.claim.op === 'gt'
          ? spot > cand.claim.targetPrice
            ? 'yes'
            : 'no'
          : spot < cand.claim.targetPrice
            ? 'yes'
            : 'no';

      acc.oracleChecked += 1;
      if (expectedWinner !== cand.winner) {
        acc.oracleMismatches += 1;
        auditedMarketResultCache.set(cand.marketPda, 'mismatch');
      } else {
        auditedMarketResultCache.set(cand.marketPda, 'pass');
      }
    }
  }

  const nowIso = new Date().toISOString();
  const records: ResolverReputationRecord[] = [];

  for (const [auth, acc] of byAuth.entries()) {
    const completionRaw =
      acc.expiredMarkets > 0 ? acc.resolvedMarkets / acc.expiredMarkets : 0;
    const readableRatio =
      acc.totalMarkets > 0 ? acc.readableMarkets / acc.totalMarkets : 1;

    let tier: ResolverTrustTier;
    let trustScore: number;
    let notes: string;

    if (auth === params.wardenAuthority) {
      tier = 'SELF';
      trustScore = 100;
      notes = 'Boomer (self-controlled warden authority)';
    } else if (blockedSet.has(auth)) {
      tier = 'BLOCKED';
      trustScore = 0;
      notes = 'Blocked via BLOCKED_MARKET_AUTHORITIES';
    } else if (acc.oracleMismatches > 0) {
      tier = 'BLOCKED';
      trustScore = 0;
      notes = `Failed ${acc.oracleMismatches} objective oracle audit(s)`;
    } else if (acc.expiredMarkets >= 5 && completionRaw < 0.25) {
      tier = 'BLOCKED';
      trustScore = 0;
      notes = `Abandoned ${acc.abandonedMarkets}/${acc.expiredMarkets} expired markets (${Math.round(
        completionRaw * 100,
      )}% resolved)`;
    } else if (verifiedSet.has(auth)) {
      tier = 'VERIFIED';
      trustScore = 95;
      notes = 'Allowlisted via VERIFIED_MARKET_AUTHORITIES';
    } else {
      const smoothedCompletion = (acc.resolvedMarkets + 1) / (acc.expiredMarkets + 3);
      const livenessPts = smoothedCompletion * 55;
      const maturityPts = Math.min(20, Math.log10(acc.resolvedMarkets + 1) * 10);
      const hygienePts =
        readableRatio * 10 + Math.min(5, Math.log10(acc.totalActiveLiquidityUsdc + 1));
      const oraclePts = Math.min(10, acc.oracleChecked * 2.5);
      const abandonRatio =
        acc.expiredMarkets > 0 ? acc.abandonedMarkets / acc.expiredMarkets : 0;
      const abandonPenalty =
        acc.abandonedMarkets >= 2 ? abandonRatio * 35 : acc.abandonedMarkets * 5;

      trustScore = Math.max(
        0,
        Math.min(
          94,
          Math.round(livenessPts + maturityPts + hygienePts + oraclePts - abandonPenalty),
        ),
      );

      if (acc.resolvedMarkets >= 3 && completionRaw >= 0.6 && trustScore >= minTrustScore) {
        tier = 'SCORED';
        notes = `${acc.resolvedMarkets}/${acc.expiredMarkets} expired resolved (${Math.round(
          completionRaw * 100,
        )}%)${acc.oracleChecked > 0 ? `, ${acc.oracleChecked} oracle-verified` : ''}`;
      } else {
        tier = 'UNTRUSTED';
        notes =
          acc.resolvedMarkets < 3
            ? `Insufficient resolved history (${acc.resolvedMarkets}/3 min)`
            : `Low resolution reliability (${acc.resolvedMarkets}/${acc.expiredMarkets} expired resolved)`;
      }
    }

    records.push({
      authority_pubkey: auth,
      tier,
      trust_score: trustScore,
      total_markets: acc.totalMarkets,
      expired_markets: acc.expiredMarkets,
      resolved_markets: acc.resolvedMarkets,
      abandoned_markets: acc.abandonedMarkets,
      active_markets: acc.activeMarkets,
      oracle_checked_markets: acc.oracleChecked,
      oracle_mismatches: acc.oracleMismatches,
      avg_resolve_delay_secs: null,
      total_active_liquidity_usdc: Number(acc.totalActiveLiquidityUsdc.toFixed(2)),
      last_audited_at: nowIso,
      notes,
    });
  }

  records.sort((a, b) => b.trust_score - a.trust_score || b.resolved_markets - a.resolved_markets);
  return records;
}
