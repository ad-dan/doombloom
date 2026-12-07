/**
 * Price Oracle Service for `CUSTOM_PYTH` Devnet prediction pools.
 *
 * - Primary: Pyth Hermes v2 (`/v2/updates/price/latest`) when `PYTH_API_KEY` is configured.
 * - Zero-key fallback: Coinbase Spot API + CoinGecko Simple Price API for the same canonical
 *   Pyth feed IDs, so price-threshold pools work out-of-the-box without requiring paid keys.
 */

export interface OracleAssetSpec {
  symbol: string;
  name: string;
  /** Canonical Pyth Network 32-byte hex price feed ID (0x-prefixed). */
  pythFeedId: string;
  coinbasePair: string;
  coingeckoId: string;
  keywords: string[];
  /** Approximate daily annualized volatility used to price short-horizon binary threshold candidates. */
  dailyVolPct: number;
}

export const ORACLE_ASSETS: readonly OracleAssetSpec[] = [
  {
    symbol: 'BTC',
    name: 'Bitcoin',
    pythFeedId: '0xe62df6c8b4a85fe1a67db44dc12de5db330f7ac66b72dc658afedf0f4a415b43',
    coinbasePair: 'BTC-USD',
    coingeckoId: 'bitcoin',
    keywords: ['btc', 'bitcoin', 'crypto'],
    dailyVolPct: 0.032,
  },
  {
    symbol: 'ETH',
    name: 'Ethereum',
    pythFeedId: '0xff61491a931112ddf1bd8147cd1b641375f79f5825126d665480874634fd0ace',
    coinbasePair: 'ETH-USD',
    coingeckoId: 'ethereum',
    keywords: ['eth', 'ethereum', 'crypto'],
    dailyVolPct: 0.038,
  },
  {
    symbol: 'SOL',
    name: 'Solana',
    pythFeedId: '0xef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d',
    coinbasePair: 'SOL-USD',
    coingeckoId: 'solana',
    keywords: ['sol', 'solana', 'crypto', 'memecoin', 'defi'],
    dailyVolPct: 0.048,
  },
  {
    symbol: 'XRP',
    name: 'XRP',
    pythFeedId: '0xec5d399846a9209f3fe5881d70aae9268c94339ff9817e8d18ff19fa05eea1c8',
    coinbasePair: 'XRP-USD',
    coingeckoId: 'ripple',
    keywords: ['xrp', 'ripple'],
    dailyVolPct: 0.045,
  },
  {
    symbol: 'DOGE',
    name: 'Dogecoin',
    pythFeedId: '0xdcef50dd0a4cd2dcc17e45df1676dcb336a11a61c69df7a0299b0150c672d25c',
    coinbasePair: 'DOGE-USD',
    coingeckoId: 'dogecoin',
    keywords: ['doge', 'dogecoin', 'elon', 'meme'],
    dailyVolPct: 0.055,
  },
  {
    symbol: 'AVAX',
    name: 'Avalanche',
    pythFeedId: '0x93da3352f9f1d105fdfe4971cfa80e9dd777bfc5d0f683ebb6e1294b92137bb',
    coinbasePair: 'AVAX-USD',
    coingeckoId: 'avalanche-2',
    keywords: ['avax', 'avalanche'],
    dailyVolPct: 0.05,
  },
  {
    symbol: 'LINK',
    name: 'Chainlink',
    pythFeedId: '0x8ac0c70fff57e9aefdf5edf44b51d62c2d433653cbb2cf5cc06bb115af04d221',
    coinbasePair: 'LINK-USD',
    coingeckoId: 'chainlink',
    keywords: ['link', 'chainlink', 'oracle'],
    dailyVolPct: 0.046,
  },
  {
    symbol: 'SUI',
    name: 'Sui',
    pythFeedId: '0x23d7315113f5b1d3ba7a83604c44b94d79f4fd69af77f804fc7f920a6dc65744',
    coinbasePair: 'SUI-USD',
    coingeckoId: 'sui',
    keywords: ['sui'],
    dailyVolPct: 0.055,
  },
  {
    symbol: 'GOLD',
    name: 'Gold (XAU)',
    pythFeedId: '0x765d2ba906dbc32ca17cc11f5310a89e9ee1f6420508c63861f2f8ba4ee34bb2',
    coinbasePair: 'PAXG-USD',
    coingeckoId: 'pax-gold',
    keywords: ['gold', 'xau', 'inflation', 'macro', 'fed', 'rates', 'tariff', 'war', 'geopolitics'],
    dailyVolPct: 0.012,
  },
];

export type OraclePriceSource = 'pyth_hermes' | 'coinbase' | 'coingecko';

export interface SpotPriceQuote {
  symbol: string;
  pythFeedId: string;
  price: number;
  source: OraclePriceSource;
  timestampIso: string;
}

export interface PythThresholdCandidate {
  conditionId: string;
  marketSlug: string;
  question: string;
  symbol: string;
  pythFeedId: string;
  targetPrice: number;
  spotPrice: number;
  yesPrice: number;
  noPrice: number;
  expiryTs: string;
  oracleSource: OraclePriceSource;
}

export function isPythHermesKeyConfigured(): boolean {
  return Boolean(process.env.PYTH_API_KEY?.trim());
}

export function getPriceOracleMode(): 'pyth_hermes' | 'spot_fallback' {
  return isPythHermesKeyConfigured() ? 'pyth_hermes' : 'spot_fallback';
}

export function findOracleAsset(symbolOrFeedId: string): OracleAssetSpec | undefined {
  const norm = symbolOrFeedId.trim().toLowerCase();
  const hexNorm = norm.startsWith('0x') ? norm : `0x${norm}`;
  return ORACLE_ASSETS.find(
    (a) =>
      a.symbol.toLowerCase() === norm ||
      a.name.toLowerCase() === norm ||
      a.pythFeedId.toLowerCase() === hexNorm,
  );
}

const spotCache = new Map<string, { quote: SpotPriceQuote; cachedAt: number }>();
const SPOT_CACHE_TTL_MS = 25_000;

async function fetchFromPythHermes(asset: OracleAssetSpec): Promise<SpotPriceQuote | null> {
  const apiKey = process.env.PYTH_API_KEY?.trim();
  if (!apiKey) return null;

  const baseUrl = (process.env.PYTH_HERMES_URL?.trim() || 'https://hermes.pyth.network').replace(/\/+$/, '');
  const url = `${baseUrl}/v2/updates/price/latest?ids[]=${encodeURIComponent(asset.pythFeedId)}`;
  const res = await fetch(url, {
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    signal: AbortSignal.timeout(6_000),
  });
  if (!res.ok) return null;

  const payload = (await res.json()) as {
    parsed?: Array<{
      price?: { price?: string; expo?: number; publish_time?: number };
    }>;
  };
  const p = payload.parsed?.[0]?.price;
  if (!p?.price || typeof p.expo !== 'number') return null;

  const numeric = Number(p.price) * Math.pow(10, p.expo);
  if (!Number.isFinite(numeric) || numeric <= 0) return null;

  return {
    symbol: asset.symbol,
    pythFeedId: asset.pythFeedId,
    price: numeric,
    source: 'pyth_hermes',
    timestampIso: p.publish_time
      ? new Date(p.publish_time * 1000).toISOString()
      : new Date().toISOString(),
  };
}

async function fetchFromCoinbase(asset: OracleAssetSpec): Promise<SpotPriceQuote | null> {
  const url = `https://api.coinbase.com/v2/prices/${encodeURIComponent(asset.coinbasePair)}/spot`;
  const res = await fetch(url, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(6_000),
  });
  if (!res.ok) return null;

  const json = (await res.json()) as { data?: { amount?: string } };
  const amount = Number.parseFloat(json.data?.amount ?? '');
  if (!Number.isFinite(amount) || amount <= 0) return null;

  return {
    symbol: asset.symbol,
    pythFeedId: asset.pythFeedId,
    price: amount,
    source: 'coinbase',
    timestampIso: new Date().toISOString(),
  };
}

async function fetchFromCoinGecko(asset: OracleAssetSpec): Promise<SpotPriceQuote | null> {
  const url = `https://api.coingecko.com/api/v3/simple/price?ids=${encodeURIComponent(
    asset.coingeckoId,
  )}&vs_currencies=usd`;
  const res = await fetch(url, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(6_000),
  });
  if (!res.ok) return null;

  const json = (await res.json()) as Record<string, { usd?: number }>;
  const usd = json[asset.coingeckoId]?.usd;
  if (typeof usd !== 'number' || !Number.isFinite(usd) || usd <= 0) return null;

  return {
    symbol: asset.symbol,
    pythFeedId: asset.pythFeedId,
    price: usd,
    source: 'coingecko',
    timestampIso: new Date().toISOString(),
  };
}

export async function fetchSpotPrice(symbolOrFeedId: string): Promise<SpotPriceQuote | null> {
  const asset = findOracleAsset(symbolOrFeedId);
  if (!asset) return null;

  const cached = spotCache.get(asset.symbol);
  if (cached && Date.now() - cached.cachedAt < SPOT_CACHE_TTL_MS) {
    return cached.quote;
  }

  const quote =
    (await fetchFromPythHermes(asset).catch(() => null)) ??
    (await fetchFromCoinbase(asset).catch(() => null)) ??
    (await fetchFromCoinGecko(asset).catch(() => null));

  if (quote) {
    spotCache.set(asset.symbol, { quote, cachedAt: Date.now() });
  }
  return quote;
}

function roundTargetPrice(spot: number, multiplier: number): number {
  const raw = spot * multiplier;
  if (raw >= 10_000) return Math.round(raw / 500) * 500;
  if (raw >= 1_000) return Math.round(raw / 50) * 50;
  if (raw >= 100) return Math.round(raw / 5) * 5;
  if (raw >= 10) return Math.round(raw);
  if (raw >= 1) return Math.round(raw * 20) / 20;
  return Number(raw.toFixed(3));
}

function normalCdf(x: number): number {
  const t = 1 / (1 + 0.2316419 * Math.abs(x));
  const d = 0.3989422804 * Math.exp((-x * x) / 2);
  const p =
    d *
    t *
    (0.31938153 +
      t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return x >= 0 ? 1 - p : p;
}

function formatUsdTarget(price: number): string {
  if (price >= 1_000) return `$${price.toLocaleString('en-US', { maximumFractionDigits: 0 })}`;
  if (price >= 10) return `$${price.toFixed(0)}`;
  if (price >= 1) return `$${price.toFixed(2)}`;
  return `$${price.toFixed(3)}`;
}

/**
 * Generates live-anchored `CUSTOM_PYTH` price-threshold binary market candidates
 * matching the user's thesis queries (e.g., BTC, SOL, ETH, GOLD).
 */
export async function generatePythThresholdCandidates(
  queries: string[],
  stance: 'doom' | 'bloom' = 'bloom',
): Promise<PythThresholdCandidate[]> {
  const joined = queries.join(' ').toLowerCase();
  const matched = ORACLE_ASSETS.filter((a) => a.keywords.some((kw) => joined.includes(kw)));
  const selected = (matched.length > 0 ? matched : ORACLE_ASSETS.slice(0, 3)).slice(0, 3);

  const quotes = await Promise.all(selected.map((a) => fetchSpotPrice(a.symbol).catch(() => null)));
  const expiryDate = new Date(Date.now() + 24 * 3600 * 1000);
  const expiryIso = expiryDate.toISOString();
  const dateTag = expiryIso.slice(0, 10);

  const candidates: PythThresholdCandidate[] = [];
  for (let i = 0; i < selected.length; i++) {
    const asset = selected[i];
    const quote = quotes[i];
    if (!quote) continue;

    // Anchor target ~2% above spot for bloom or ~2% below spot for doom (clean 24h directional bet)
    const mult = stance === 'doom' ? 0.98 : 1.02;
    const targetPrice = roundTargetPrice(quote.price, mult);
    const logRatio = Math.log(quote.price / targetPrice);
    const probAbove = Math.max(0.15, Math.min(0.85, normalCdf(logRatio / asset.dailyVolPct)));
    const yesPrice = Number(probAbove.toFixed(4));
    const noPrice = Number((1 - yesPrice).toFixed(4));

    const targetLabel = formatUsdTarget(targetPrice);
    const slug = `pyth-${asset.symbol.toLowerCase()}-above-${String(targetPrice).replace('.', '_')}-${dateTag}`;
    candidates.push({
      conditionId: `pyth:${asset.symbol.toLowerCase()}:${targetPrice}:${dateTag}`,
      marketSlug: slug,
      question: `Will ${asset.symbol} be above ${targetLabel} in 24h?`,
      symbol: asset.symbol,
      pythFeedId: asset.pythFeedId,
      targetPrice,
      spotPrice: quote.price,
      yesPrice,
      noPrice,
      expiryTs: expiryIso,
      oracleSource: quote.source,
    });
  }

  return candidates;
}

/**
 * Evaluates a `CUSTOM_PYTH` market's winning side (`'yes' | 'no'`) using current spot price.
 * Respects `<` / `below` / `under` polarity if present in the question text.
 */
export async function evaluatePythThresholdOutcome(params: {
  pythFeedId: string;
  targetPrice: number;
  question?: string;
}): Promise<{
  side: 'yes' | 'no';
  spotPrice: number;
  source: OraclePriceSource;
  symbol: string;
} | null> {
  const quote = await fetchSpotPrice(params.pythFeedId);
  if (!quote) return null;

  const qLower = (params.question ?? '').toLowerCase();
  const isBelowQuestion = /\b(below|under)\b|<|\bleq\b/.test(qLower);
  const yesWon = isBelowQuestion
    ? quote.price < params.targetPrice
    : quote.price >= params.targetPrice;

  return {
    side: yesWon ? 'yes' : 'no',
    spotPrice: quote.price,
    source: quote.source,
    symbol: quote.symbol,
  };
}
