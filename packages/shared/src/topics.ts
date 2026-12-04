import type { PolymarketTopic, TopicCategory, TopicsFeedResponse } from './types.js';

export const POLYMARKET_GAMMA_BASE_URL = 'https://gamma-api.polymarket.com';
export const DEFAULT_TOPIC_REFRESH_INTERVAL_MS = 15 * 60 * 1000;
export const DEFAULT_TOPIC_LIST_LIMIT = 100;
export const TOP_TOPIC_BUTTON_COUNT = 5;

export interface RawGammaTag {
  id?: string | number;
  slug?: string;
  label?: string;
}

export interface RawGammaEventMarket {
  id?: string | number;
  conditionId?: string;
  slug?: string;
  question?: string;
  description?: string;
  outcomes?: string | string[];
  outcomePrices?: string | Array<string | number>;
  liquidityNum?: number | string;
  liquidity?: number | string;
  volume24hr?: number | string;
  volumeNum?: number | string;
  active?: boolean;
  closed?: boolean;
  acceptingOrders?: boolean;
  endDate?: string;
}

export interface ParsedOutcomePrices {
  yesPrice: number;
  noPrice: number;
  outcomes: string[];
}

export interface NormalizedGammaMarket {
  id: string;
  conditionId: string;
  slug: string;
  eventSlug: string;
  eventTitle: string;
  tags: string[];
  question: string;
  description: string;
  outcomes: string[];
  yesPrice: number;
  noPrice: number;
  liquidity: number;
  volume24hr: number;
  active: boolean;
  closed: boolean;
  endDate: string | null;
}

export interface RawGammaEventPayload {
  id?: string | number;
  slug?: string;
  title?: string;
  description?: string;
  volume24hr?: number | string;
  liquidity?: number | string;
  tags?: RawGammaTag[];
  markets?: RawGammaEventMarket[];
}

export interface AnalyzedPolymarketEvent {
  id: string;
  slug: string;
  title: string;
  tags: string[];
  tagSlugs: string[];
  validMarketCount: number;
  volume24hr: number;
  liquidity: number;
  sampleQuestions: string[];
  markets: NormalizedGammaMarket[];
}

export const FALLBACK_TOPICS: readonly PolymarketTopic[] = [
  {
    topic: 'Fed Rates',
    category: 'Macro',
    summary: 'Federal Reserve FOMC rate decisions and macro policy expectations.',
    marketCount: 4,
    volume24hr: 0,
    liquidity: 0,
    score: 50,
    sampleMarkets: ['Fed interest rate decisions'],
  },
  {
    topic: 'Bitcoin',
    category: 'Crypto',
    summary: 'Bitcoin price milestones and crypto market outlook.',
    marketCount: 10,
    volume24hr: 0,
    liquidity: 0,
    score: 48,
    sampleMarkets: ['Bitcoin price targets'],
  },
  {
    topic: 'Trump',
    category: 'Politics',
    summary: 'Trump administration policy, cabinet moves, and political markets.',
    marketCount: 10,
    volume24hr: 0,
    liquidity: 0,
    score: 46,
    sampleMarkets: ['Trump administration & policy markets'],
  },
  {
    topic: 'NVIDIA',
    category: 'Tech & AI',
    summary: 'NVIDIA leadership, GPU compute pricing, and AI hardware demand.',
    marketCount: 8,
    volume24hr: 0,
    liquidity: 0,
    score: 44,
    sampleMarkets: ['NVIDIA & GPU compute markets'],
  },
  {
    topic: 'AI',
    category: 'Tech & AI',
    summary: 'Frontier AI valuations, model milestones, and compute infrastructure.',
    marketCount: 8,
    volume24hr: 0,
    liquidity: 0,
    score: 42,
    sampleMarkets: ['AI model & valuation markets'],
  },
];

const FIXTURE_OR_WEATHER_TAG_SLUGS = new Set([
  'games',
  'weather',
  'temperature',
]);

const SPORTS_EVENT_TAG_SLUGS = new Set([
  'sports',
  'esports',
  'soccer',
  'basketball',
  'baseball',
  'hockey',
  'tennis',
  'golf',
  'pga-tour',
  'mma',
  'ufc',
  'boxing',
  'cfb',
  'ncaaf',
  'cbb',
  'ncaa',
  'nfl',
  'nba',
  'nhl',
  'mlb',
  'cs2',
  'counter-strike-2',
  'dota-2',
  'league-of-legends',
  'valorant',
  'f1',
  'cricket',
  'rugby',
  'darts',
  'champions-league',
  'ucl',
  'epl',
  'premier-league',
  'laliga',
  'la-liga',
  'ligue-1',
  'bundesliga',
  'serie-a',
  'sea',
  'uel',
  'uefa-europa-league',
  'euros',
  'super-bowl',
  'stanley-cup',
  'ballon-dor',
  'football',
]);

const SPORTS_CATEGORY_PATTERN =
  /\b(sports|esports|nba|nfl|nhl|mlb|ncaa|cfb|cbb|soccer|football|basketball|hockey|tennis|golf|pga|f1|formula 1|ufc|mma|darts|cs2|champions league|premier league|epl|laliga|bundesliga|serie a|ligue 1|stanley cup|super bowl|ballon d'or|australian open|wimbledon|world cup|euro 2028|europa league)\b/;

const IGNORED_TAG_LABELS = new Set([
  'recurring',
  'hide from new',
  'multi strikes',
  'yearly',
  'monthly',
  'weekly',
  'daily',
  'today',
  'hit price',
  'neg risk',
  'parent for derivative',
  'main election',
  'global elections',
  'world elections',
  'post election',
  'primaries',
  'privates',
  'best of 2026',
  'best of 2025',
  'best of 2027',
  'games',
  'ornn',
  'crypto prices',
  'tweet markets',
  'crypto culture',
  'macro indicators',
  'macro geopolitics',
  'global rates',
  'economic policy',
  'world affairs',
  'cabinet shakeup',
  'ceasefire',
  'peace deal',
  'military strikes',
  'foreign policy',
  'protocol-risk',
  'protocol risk',
  'resign',
  'ceo',
  'arrest',
  'arrested',
  'close',
  'purges',
  'magazine',
  'poty',
  'celebrities',
  'pre-market',
  'pre market',
  'fdv',
  'corporate financials',
  'awards',
  'president',
  'parliament',
  'shipping',
  'weather',
  'temperature',
  'team futures',
  'nba tip-off',
  'nba playoffs',
  'nfl playoffs',
  'nhl playoffs',
  'ucl matchday',
  'football awards',
  'mvp',
  'the odyssey',
  'spider-man',
  'spider man',
  'parlays',
  'derivatives',
  'kpi',
  'cmi',
  'international election props',
  'ukraine map',
  'ai rankings',
  'ai releases',
  'token sales',
  'token launch',
  'market cap',
  'rate',
  'military actions',
  'military',
  'stocks',
  'math',
  'millennium prize',
]);

const IGNORED_TAG_SLUGS = new Set(
  Array.from(IGNORED_TAG_LABELS).map((s) => s.replace(/\s+/g, '-')),
);

const UMBRELLA_TOPIC_KEYS = new Set([
  'politics',
  'world',
  'culture',
  'finance',
  'business',
  'economy',
  'tech',
  'science',
  'elections',
  'united states',
  'crypto',
  'geopolitics',
  'big tech',
  'middle east',
  'ai',
  'cryptography',
  'movies',
  'sports',
  'esports',
  'soccer',
  'basketball',
  'football',
  'hockey',
  'tennis',
  'golf',
]);

const TAG_SYNONYMS: Record<string, string> = {
  fed: 'Fed Rates',
  fomc: 'Fed Rates',
  'fed rates': 'Fed Rates',
  'federal reserve': 'Fed Rates',
  'us election': 'US Election',
  'u.s. election': 'US Election',
  '2028 election': 'US Election',
  '2026 election': 'US Election',
  'french election': 'French Election',
  'french elections': 'French Election',
  'israel election': 'Israel',
  'israel x iran': 'Iran',
  'u.s. x iran': 'Iran',
  'iran ceasefire': 'Iran',
  'spain elections': 'Spain',
  'serbia elections': 'Serbia',
  'trump cabinet': 'Trump',
  'trump-machado': 'Venezuela',
  'trump-netanyahu': 'Israel',
  'pete hegseth': 'Trump',
  hegseth: 'Trump',
  'kevin warsh': 'Fed Rates',
  llm: 'AI',
  'ai bubble': 'AI',
  'anthropic ipo': 'Anthropic',
  'dario amodei': 'Anthropic',
  claude: 'Anthropic',
  'claude opus': 'Anthropic',
  'claude sonnet': 'Anthropic',
  'jensen huang': 'NVIDIA',
  'gpu prices': 'NVIDIA',
  h200: 'NVIDIA',
  h100: 'NVIDIA',
  b200: 'NVIDIA',
  b300: 'NVIDIA',
  compute: 'NVIDIA',
  gta: 'GTA VI',
  'gta 6': 'GTA VI',
  'gta vi': 'GTA VI',
  gaming: 'GTA VI',
  rockstar: 'GTA VI',
  xi: 'China',
  'xi jinping': 'China',
  putin: 'Ukraine',
  zelensky: 'Ukraine',
  zelenskyy: 'Ukraine',
  'ukraine peace deal': 'Ukraine',
  russia: 'Ukraine',
  starmer: 'UK Politics',
  'uk labour leadership': 'UK Politics',
  'time poty': 'TIME Person of the Year',
  'google search': 'Google',
  google: 'Google',
  maduro: 'Venezuela',
  'strait of hormuz': 'Iran',
  blockade: 'Iran',
  'pedro sanchez': 'Spain',
  sbf: 'Trump',
  'sam bankman freid': 'Trump',
  'sam bankman-fried': 'Trump',
  'fed chair': 'Fed Rates',
  cpi: 'Inflation',
  'cpi release': 'Inflation',
  inflation: 'Inflation',
  '2028 presidential election': 'US Election',
  'trump presidency': 'Trump',
  macron: 'French Election',
  'iran regime': 'Iran',
  khamenei: 'Iran',
  'iran nuclear': 'Iran',
  houthis: 'Yemen',
  'open ai': 'OpenAI',
  chatgpt: 'OpenAI',
  'gpt releases': 'OpenAI',
  'openai ipo': 'OpenAI',
  nvda: 'NVIDIA',
  'nvidia earnings': 'NVIDIA',
  ipo: 'IPOs',
  ipos: 'IPOs',
  ripple: 'XRP',
  xrp: 'XRP',
  gold: 'Gold',
  'comex gold features': 'Gold',
  silver: 'Silver',
  tesla: 'Tesla',
  openai: 'OpenAI',
  'elon musk': 'Elon Musk',
  bitcoin: 'Bitcoin',
  satoshi: 'Bitcoin',
  ethereum: 'Ethereum',
  solana: 'Solana',
  trump: 'Trump',
  nvidia: 'NVIDIA',
  anthropic: 'Anthropic',
  iran: 'Iran',
  israel: 'Israel',
  china: 'China',
  taiwan: 'Taiwan',
  venezuela: 'Venezuela',
  spain: 'Spain',
  serbia: 'Serbia',
  ukraine: 'Ukraine',
  france: 'France',
  oil: 'Oil',
  'champions league': 'Champions League',
  ucl: 'Champions League',
  'premier league': 'Premier League',
  epl: 'Premier League',
  'serie a': 'Serie A',
  sea: 'Serie A',
  'la liga': 'La Liga',
  laliga: 'La Liga',
  'ligue 1': 'Ligue 1',
  bundesliga: 'Bundesliga',
  'stanley cup': 'NHL',
  'super bowl': 'NFL',
  'nba finals': 'NBA',
  'counter strike 2': 'CS2',
  'pga tour': 'PGA Tour',
  movies: 'Movies',
  cryptography: 'Cryptography',
  encryption: 'Cryptography',
  ai: 'AI',
  crypto: 'Crypto',
  economy: 'Economy',
  geopolitics: 'Geopolitics',
  politics: 'Politics',
};

const TITLE_ENTITY_PATTERNS: ReadonlyArray<{ pattern: RegExp; topic: string }> = [
  { pattern: /\belon musk\b/i, topic: 'Elon Musk' },
  { pattern: /\btrump\b/i, topic: 'Trump' },
  { pattern: /\bfed\b|\bfederal reserve\b|\bfomc\b|\binterest rates?\b/i, topic: 'Fed Rates' },
  { pattern: /\bbitcoin\b|\bbtc\b/i, topic: 'Bitcoin' },
  { pattern: /\bethereum\b|\beth\b/i, topic: 'Ethereum' },
  { pattern: /\bsolana\b|\bsol\b/i, topic: 'Solana' },
  { pattern: /\bnvidia\b|\bjensen huang\b|\bh100\b|\bh200\b|\bb200\b|\bb300\b/i, topic: 'NVIDIA' },
  { pattern: /\banthropic\b|\bclaude\b/i, topic: 'Anthropic' },
  { pattern: /\bopenai\b|\bchatgpt\b|\bsam altman\b/i, topic: 'OpenAI' },
  { pattern: /\biran\b|\bhormuz\b/i, topic: 'Iran' },
  { pattern: /\bisrael\b/i, topic: 'Israel' },
  { pattern: /\bukraine\b|\brussia\b/i, topic: 'Ukraine' },
  { pattern: /\btaiwan\b/i, topic: 'Taiwan' },
  { pattern: /\bchina\b|\bxi jinping\b/i, topic: 'China' },
  { pattern: /\bvenezuela\b|\bmaduro\b/i, topic: 'Venezuela' },
  { pattern: /\bfrench presidential\b|\bfrench election\b/i, topic: 'French Election' },
  { pattern: /\bpresidential\b.*\b2028\b|\bpresidential nominee\b/i, topic: 'US Election' },
  { pattern: /\bgta\s*(vi|6)\b/i, topic: 'GTA VI' },
  { pattern: /\btime person of the year\b/i, topic: 'TIME Person of the Year' },
  { pattern: /\btesla\b|\belon musk.*tsla\b/i, topic: 'Tesla' },
  { pattern: /\bgold\b|\bcomex gold\b/i, topic: 'Gold' },
  { pattern: /\bsilver\b/i, topic: 'Silver' },
  { pattern: /\bxrp\b|\bripple\b/i, topic: 'XRP' },
  { pattern: /\bcpi\b|\binflation\b/i, topic: 'Inflation' },
  { pattern: /\brecession\b|\bgdp\b|\btariffs?\b/i, topic: 'Economy' },
];

export function toFiniteNumber(value: unknown): number {
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  if (typeof value === 'string') {
    const parsed = Number.parseFloat(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

export function parseJsonStringArray(raw: unknown): unknown[] {
  if (Array.isArray(raw)) return raw;
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}

/**
 * Safely parses Polymarket's stringified `outcomes` and `outcomePrices` fields.
 */
export function parseOutcomePrices(
  rawOutcomes: unknown,
  rawOutcomePrices: unknown,
): ParsedOutcomePrices | null {
  const outcomes = parseJsonStringArray(rawOutcomes).map((v) => String(v));
  const prices = parseJsonStringArray(rawOutcomePrices).map((v) => toFiniteNumber(v));

  if (prices.length < 2) return null;

  const yesIdx = outcomes.findIndex((o) => o.trim().toLowerCase() === 'yes');
  const noIdx = outcomes.findIndex((o) => o.trim().toLowerCase() === 'no');

  // If binary outcomes are not literally named Yes/No, skip to avoid mislabeling polarity
  if (yesIdx === -1 || noIdx === -1) {
    return null;
  }

  const yesPrice = prices[yesIdx];
  const noPrice = prices[noIdx];
  if (
    !Number.isFinite(yesPrice) ||
    !Number.isFinite(noPrice) ||
    yesPrice <= 0 ||
    noPrice <= 0 ||
    yesPrice >= 1 ||
    noPrice >= 1
  ) {
    return null;
  }

  return { yesPrice, noPrice, outcomes };
}

/**
 * Normalizes a raw Gamma market object into a validated, tradable binary Yes/No market.
 */
export function normalizeGammaMarket(
  raw: RawGammaEventMarket,
  options: {
    eventSlug?: string;
    eventTitle?: string;
    tags?: string[];
    minLiquidity?: number;
  } = {},
): NormalizedGammaMarket | null {
  if (!raw.conditionId || !raw.slug || !raw.question) return null;
  if (raw.active === false || raw.closed === true || raw.acceptingOrders === false) return null;

  const parsed = parseOutcomePrices(raw.outcomes, raw.outcomePrices);
  if (!parsed) return null;

  // Must stay within DoomBloomMarketSim bounds (100..9900 bps -> 0.01..0.99); use 0.02..0.98 buffer
  if (
    parsed.yesPrice < 0.02 ||
    parsed.yesPrice > 0.98 ||
    parsed.noPrice < 0.02 ||
    parsed.noPrice > 0.98
  ) {
    return null;
  }

  const liquidity = toFiniteNumber(raw.liquidityNum ?? raw.liquidity);
  if (options.minLiquidity !== undefined && liquidity < options.minLiquidity) {
    return null;
  }
  const volume24hr = toFiniteNumber(raw.volume24hr ?? raw.volumeNum);

  return {
    id: String(raw.id ?? raw.conditionId),
    conditionId: raw.conditionId,
    slug: raw.slug,
    eventSlug: options.eventSlug || raw.slug,
    eventTitle: (options.eventTitle ?? '').trim(),
    tags: options.tags ?? [],
    question: raw.question.trim(),
    description: (raw.description ?? '').trim(),
    outcomes: parsed.outcomes,
    yesPrice: parsed.yesPrice,
    noPrice: parsed.noPrice,
    liquidity,
    volume24hr,
    active: Boolean(raw.active ?? true),
    closed: Boolean(raw.closed ?? false),
    endDate: raw.endDate ?? null,
  };
}

function isMatchFixtureEvent(title: string, tagSlugs: string[]): boolean {
  if (tagSlugs.some((slug) => FIXTURE_OR_WEATHER_TAG_SLUGS.has(slug))) {
    return true;
  }
  return (
    /\bvs\.?\b/i.test(title) ||
    /\bfight night\b/i.test(title) ||
    /-\s*(more markets|exact score)\b/i.test(title) ||
    /\bhighest temperature\b|\blowest temperature\b|\bweather\b/i.test(title)
  );
}

export function isSportsEvent(ev: Pick<AnalyzedPolymarketEvent, 'tags' | 'tagSlugs'>): boolean {
  if (ev.tagSlugs.some((slug) => SPORTS_EVENT_TAG_SLUGS.has(slug))) {
    return true;
  }
  return SPORTS_CATEGORY_PATTERN.test(ev.tags.join(' ').toLowerCase());
}

const SPORTS_ENTITY_NOISE = new Set([
  'anyone else',
  'another team',
  'another player',
  'other',
  'the field',
  'field',
  'none',
  'nobody',
  'draw',
  'tie',
  'yes',
  'no',
]);

/**
 * Extracts canonical team or athlete names from sports futures/award market questions.
 */
export function extractSportsEntityFromQuestion(question: string): string | null {
  const match = question
    .trim()
    .match(
      /^Will\s+(?:the\s+)?(.+?)\s+(?:win|be\s+named|make|reach|qualify\s+for|finish|play\s+in|advance\s+to|capture|clinch)\b/i,
    );
  if (!match) return null;

  let entity = match[1]
    .replace(/^the\s+/i, '')
    .replace(/\s+(?:be|team|club)\s*$/i, '')
    .replace(/[\s,;:]+$/, '')
    .trim();

  if (entity.length < 3 || entity.length > 36) return null;
  if (/^(a|an|any|some|either|neither|both|more|less)\b/i.test(entity)) return null;
  if (/^\d+$/.test(entity)) return null;
  if (SPORTS_ENTITY_NOISE.has(entity.toLowerCase())) return null;
  return entity;
}

function normalizeTagLabel(rawLabel: string, rawSlug: string): string | null {
  const cleanLabel = rawLabel.replace(/[^\p{L}\p{N}\s.\-']/gu, ' ').replace(/\s+/g, ' ').trim();
  const cleanSlug = rawSlug.trim().toLowerCase();

  if (!cleanLabel && !cleanSlug) return null;
  const key = cleanLabel.toLowerCase();
  if (IGNORED_TAG_LABELS.has(key) || IGNORED_TAG_SLUGS.has(cleanSlug)) return null;
  if (/^(earn|rewards)\b/i.test(cleanLabel) || /^\d+(\.\d+)?$/.test(cleanLabel)) return null;

  if (TAG_SYNONYMS[key]) return TAG_SYNONYMS[key];
  if (TAG_SYNONYMS[cleanSlug.replace(/-/g, ' ')]) {
    return TAG_SYNONYMS[cleanSlug.replace(/-/g, ' ')];
  }
  if (cleanLabel.length < 2 || cleanLabel.length > 36) return null;
  if (/^[a-z]/.test(cleanLabel)) {
    return cleanLabel.charAt(0).toUpperCase() + cleanLabel.slice(1);
  }
  return cleanLabel;
}

function matchCategoryText(text: string): TopicCategory | null {
  const lower = text.toLowerCase();
  if (/\b(fed|fomc|fed rates|rates|economy|gdp|inflation|cpi|recession|tariff|macro|treasury|oil|gold|silver|commodit\w*|energy)\b/.test(lower)) {
    return 'Macro';
  }
  if (/\b(bitcoin|ethereum|solana|xrp|ripple|hyperliquid|crypto|satoshi|defi|token|nft|blockchain)\b/.test(lower)) {
    return 'Crypto';
  }
  if (/\b(ai|nvidia|anthropic|openai|grok|tesla|quantum|gpu|compute|tech|google|apple|microsoft|software|cryptography|cloudflare)\b/.test(lower)) {
    return 'Tech & AI';
  }
  if (SPORTS_CATEGORY_PATTERN.test(lower)) {
    return 'Sports';
  }
  if (/\b(geopolitics|iran|israel|ukraine|russia|china|taiwan|venezuela|ceasefire|war|middle east|nato|european union|europe|gaza|lebanon|yemen)\b/.test(lower)) {
    return 'Geopolitics';
  }
  if (/\b(election|politics|trump|president|senate|house|congress|prime minister|parliament|uk politics|spain|serbia|french|france)\b/.test(lower)) {
    return 'Politics';
  }
  if (/\b(finance|business|company|valuation|ipos?|market cap)\b/.test(lower)) {
    return 'Business';
  }
  if (/\b(culture|movie|movies|gta|celebrities|elon musk|time person|music|box office|oscars|awards)\b/.test(lower)) {
    return 'Culture';
  }
  return null;
}

export function inferCategoryFromTags(tags: string[], topicName = ''): TopicCategory {
  if (topicName) {
    const byTopic = matchCategoryText(topicName);
    if (byTopic) return byTopic;
  }
  const tagsJoined = tags.join(' ').toLowerCase();
  if (SPORTS_CATEGORY_PATTERN.test(tagsJoined)) {
    return 'Sports';
  }
  return matchCategoryText(tagsJoined) ?? 'Markets';
}

/**
 * Selects up to `count` top topics with mild per-category balancing so one high-volume category
 * (such as Sports or Crypto) doesn't monopolize all quick-pick buttons.
 */
export function selectDiverseTopTopics(
  topics: PolymarketTopic[],
  count = TOP_TOPIC_BUTTON_COUNT,
  maxPerCategory = 2,
): PolymarketTopic[] {
  if (topics.length <= count) return topics.slice(0, count);

  const selected: PolymarketTopic[] = [];
  const selectedKeys = new Set<string>();
  const countsByCategory = new Map<TopicCategory, number>();

  for (const item of topics) {
    const used = countsByCategory.get(item.category) ?? 0;
    if (used >= maxPerCategory) continue;
    selected.push(item);
    selectedKeys.add(item.topic.toLowerCase());
    countsByCategory.set(item.category, used + 1);
    if (selected.length >= count) break;
  }

  if (selected.length < count) {
    for (const item of topics) {
      const key = item.topic.toLowerCase();
      if (selectedKeys.has(key)) continue;
      selected.push(item);
      selectedKeys.add(key);
      if (selected.length >= count) break;
    }
  }

  return selected;
}

export function computeTopicScore(params: {
  topic: string;
  volume24hr: number;
  liquidity: number;
  eventCount: number;
  marketCount: number;
}): number {
  const volScore = Math.log10(Math.max(0, params.volume24hr) + 1) * 65;
  const liqScore = Math.log10(Math.max(0, params.liquidity) + 1) * 28;
  const breadthScore = Math.min(params.eventCount, 6) * 7 + Math.min(params.marketCount, 20) * 0.7;
  const isUmbrella = UMBRELLA_TOPIC_KEYS.has(params.topic.trim().toLowerCase());
  const specificityAdjustment = isUmbrella ? -30 : 12;
  return Math.round((volScore + liqScore + breadthScore + specificityAdjustment) * 10) / 10;
}

export interface FetchPolymarketEventsOptions {
  minLiquidity?: number;
  timeoutMs?: number;
  volumePages?: number;
  liquidityPages?: number;
  pageSize?: number;
  concurrency?: number;
  maxMarketsPerEvent?: number;
}

/**
 * Fetches active, open Polymarket events sorted by 24h volume and liquidity,
 * filtering down to non-fixture events backed by tradable binary Yes/No markets.
 */
export async function fetchActivePolymarketEvents(
  options: FetchPolymarketEventsOptions = {},
): Promise<{ events: AnalyzedPolymarketEvent[]; totalValidMarkets: number }> {
  const minLiquidity = options.minLiquidity ?? 500;
  const timeoutMs = options.timeoutMs ?? 15_000;
  const volumePages = Math.max(1, options.volumePages ?? 2);
  const liquidityPages = Math.max(0, options.liquidityPages ?? 1);
  const pageSize = Math.min(500, Math.max(20, options.pageSize ?? 100));
  const batchSize = Math.max(1, options.concurrency ?? 2);
  const maxMarketsPerEvent = options.maxMarketsPerEvent ?? 60;

  const urls: string[] = [];
  for (let i = 0; i < volumePages; i++) {
    urls.push(
      `${POLYMARKET_GAMMA_BASE_URL}/events?active=true&closed=false&order=volume24hr&ascending=false&limit=${pageSize}&offset=${i * pageSize}&liquidity_min=${minLiquidity}`,
    );
  }
  for (let i = 0; i < liquidityPages; i++) {
    urls.push(
      `${POLYMARKET_GAMMA_BASE_URL}/events?active=true&closed=false&order=liquidity&ascending=false&limit=${pageSize}&offset=${i * pageSize}&liquidity_min=${minLiquidity}`,
    );
  }

  // Fetch in bounded concurrent batches so multi-megabyte /events responses don't saturate bandwidth
  const responses: RawGammaEventPayload[][] = [];
  let lastError: unknown = null;
  for (let i = 0; i < urls.length; i += batchSize) {
    const chunk = urls.slice(i, i + batchSize);
    const chunkSettled = await Promise.allSettled(
      chunk.map(async (url) => {
        const res = await fetch(url, {
          headers: { Accept: 'application/json' },
          signal: AbortSignal.timeout(timeoutMs),
          cache: 'no-store',
        });
        if (!res.ok) {
          throw new Error(`Polymarket /events failed (${res.status})`);
        }
        return (await res.json()) as RawGammaEventPayload[];
      }),
    );
    for (const item of chunkSettled) {
      if (item.status === 'fulfilled') {
        responses.push(item.value);
      } else {
        lastError = item.reason;
      }
    }
  }

  if (responses.length === 0) {
    throw lastError instanceof Error
      ? lastError
      : new Error('All Polymarket /events requests failed');
  }

  const byEventKey = new Map<string, RawGammaEventPayload>();
  for (const list of responses) {
    if (!Array.isArray(list)) continue;
    for (const ev of list) {
      const key = String(ev.id ?? ev.slug ?? '');
      if (key && !byEventKey.has(key)) {
        byEventKey.set(key, ev);
      }
    }
  }

  const events: AnalyzedPolymarketEvent[] = [];
  let totalValidMarkets = 0;

  for (const rawEv of byEventKey.values()) {
    const title = (rawEv.title ?? '').trim();
    const slug = (rawEv.slug ?? '').trim();
    if (!title || !slug) continue;

    const tagsRaw = Array.isArray(rawEv.tags) ? rawEv.tags : [];
    const tagSlugs = tagsRaw.map((t) => String(t.slug ?? '').trim().toLowerCase()).filter(Boolean);
    const tags = tagsRaw.map((t) => String(t.label ?? '').trim()).filter(Boolean);

    if (isMatchFixtureEvent(title, tagSlugs)) continue;

    const normalizedMarkets: NormalizedGammaMarket[] = [];
    for (const rawMkt of Array.isArray(rawEv.markets) ? rawEv.markets : []) {
      const normalized = normalizeGammaMarket(rawMkt, {
        eventSlug: slug,
        eventTitle: title,
        tags,
        minLiquidity,
      });
      if (normalized) normalizedMarkets.push(normalized);
    }
    if (normalizedMarkets.length === 0) continue;

    normalizedMarkets.sort(
      (a, b) => b.volume24hr * 0.6 + b.liquidity * 0.4 - (a.volume24hr * 0.6 + a.liquidity * 0.4),
    );
    const cappedMarkets = normalizedMarkets.slice(0, maxMarketsPerEvent);

    totalValidMarkets += normalizedMarkets.length;
    events.push({
      id: String(rawEv.id ?? slug),
      slug,
      title,
      tags,
      tagSlugs,
      validMarketCount: normalizedMarkets.length,
      volume24hr: toFiniteNumber(rawEv.volume24hr),
      liquidity: toFiniteNumber(rawEv.liquidity),
      sampleQuestions: cappedMarkets.slice(0, 5).map((m) => m.question),
      markets: cappedMarkets,
    });
  }

  events.sort((a, b) => b.volume24hr - a.volume24hr);
  return { events, totalValidMarkets };
}

function extractCandidateTopicsForEvent(ev: AnalyzedPolymarketEvent): string[] {
  const candidates = new Set<string>();

  for (let i = 0; i < ev.tags.length; i++) {
    const normalized = normalizeTagLabel(ev.tags[i] ?? '', ev.tagSlugs[i] ?? '');
    if (normalized) candidates.add(normalized);
  }

  for (const rule of TITLE_ENTITY_PATTERNS) {
    if (rule.pattern.test(ev.title)) {
      candidates.add(rule.topic);
    }
  }

  // Prefer specific topics over broad umbrella tags whenever specific topics exist for the event
  const specific = Array.from(candidates).filter((t) => !UMBRELLA_TOPIC_KEYS.has(t.toLowerCase()));
  if (specific.length > 0) {
    return specific;
  }
  return Array.from(candidates);
}

/**
 * Deterministically clusters and scores active Polymarket events into ranked conviction topics,
 * including distilled sports teams and athletes extracted from championship/award futures.
 */
export function analyzePolymarketEvents(
  events: AnalyzedPolymarketEvent[],
  limit = DEFAULT_TOPIC_LIST_LIMIT,
): PolymarketTopic[] {
  const buckets = new Map<
    string,
    {
      topic: string;
      events: Map<string, AnalyzedPolymarketEvent>;
      allTags: Set<string>;
      sportsEventsCount: number;
      nonSportsEventsCount: number;
      overrideMarketCount?: number;
      overrideVolume24hr?: number;
      overrideLiquidity?: number;
    }
  >();

  const addEventBucket = (
    rawName: string,
    ev: AnalyzedPolymarketEvent,
    isSportsSource: boolean,
    marketMetrics?: { volume24hr: number; liquidity: number },
  ) => {
    const key = rawName.toLowerCase();
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = {
        topic: rawName,
        events: new Map(),
        allTags: new Set(),
        sportsEventsCount: 0,
        nonSportsEventsCount: 0,
        ...(marketMetrics ? { overrideMarketCount: 0, overrideVolume24hr: 0, overrideLiquidity: 0 } : {}),
      };
      buckets.set(key, bucket);
    }
    if (!bucket.events.has(ev.id)) {
      bucket.events.set(ev.id, ev);
      if (isSportsSource) bucket.sportsEventsCount += 1;
      else bucket.nonSportsEventsCount += 1;
      for (const tag of ev.tags) bucket.allTags.add(tag);
    }
    if (marketMetrics && bucket.overrideMarketCount !== undefined) {
      bucket.overrideMarketCount += 1;
      bucket.overrideVolume24hr = (bucket.overrideVolume24hr ?? 0) + marketMetrics.volume24hr;
      bucket.overrideLiquidity = (bucket.overrideLiquidity ?? 0) + marketMetrics.liquidity;
    }
  };

  for (const ev of events) {
    if (isSportsEvent(ev)) {
      // Extract concrete teams/players from individual markets using each market's own liquidity & volume
      let extractedAnyEntity = false;
      for (const mkt of ev.markets) {
        const entity = extractSportsEntityFromQuestion(mkt.question);
        if (!entity) continue;
        extractedAnyEntity = true;
        addEventBucket(entity, ev, true, {
          volume24hr: mkt.volume24hr,
          liquidity: mkt.liquidity,
        });
      }
      if (extractedAnyEntity) {
        continue;
      }
    }

    const topicNames = extractCandidateTopicsForEvent(ev);
    const evIsSports = isSportsEvent(ev);
    for (const rawName of topicNames) {
      addEventBucket(rawName, ev, evIsSports);
    }
  }

  const candidates: Array<{ topic: PolymarketTopic; eventSignature: string }> = [];
  for (const bucket of buckets.values()) {
    const evList = Array.from(bucket.events.values()).sort((a, b) => b.volume24hr - a.volume24hr);
    const marketCount =
      bucket.overrideMarketCount ?? evList.reduce((sum, ev) => sum + ev.validMarketCount, 0);
    const volume24hr =
      bucket.overrideVolume24hr ?? evList.reduce((sum, ev) => sum + ev.volume24hr, 0);
    const liquidity =
      bucket.overrideLiquidity ?? evList.reduce((sum, ev) => sum + ev.liquidity, 0);

    // Filter out tiny one-off tags/entities with negligible volume & single event
    if (evList.length === 1 && volume24hr < 5_000 && liquidity < 25_000) {
      continue;
    }

    const topTitles = evList.slice(0, 2).map((e) => e.title);
    const sampleMarkets = evList.slice(0, 3).map((e) => e.title);
    const mktLabel = `${marketCount} market${marketCount === 1 ? '' : 's'}`;
    const summary =
      evList.length === 1
        ? `1 active event (${mktLabel}): ${topTitles[0]}`
        : `${evList.length} active events (${mktLabel}) incl. ${topTitles.join(' · ')}`;

    const eventSignature = evList
      .map((e) => e.id)
      .sort()
      .join('|');

    const primarilySports =
      bucket.sportsEventsCount > 0 && bucket.sportsEventsCount >= bucket.nonSportsEventsCount;
    const category: TopicCategory = primarilySports
      ? 'Sports'
      : inferCategoryFromTags(Array.from(bucket.allTags), bucket.topic);

    candidates.push({
      topic: {
        topic: bucket.topic,
        category,
        summary,
        marketCount,
        volume24hr: Math.round(volume24hr),
        liquidity: Math.round(liquidity),
        score: computeTopicScore({
          topic: bucket.topic,
          volume24hr,
          liquidity,
          eventCount: evList.length,
          marketCount,
        }),
        sampleMarkets,
      },
      eventSignature,
    });
  }

  candidates.sort((a, b) => b.topic.score - a.topic.score || b.topic.volume24hr - a.topic.volume24hr);

  // Deduplicate topics backed by the exact same set of Polymarket events;
  // for Sports futures events containing many contenders, cap to the top 3 entities per exact event signature.
  const signatureCounts = new Map<string, number>();
  const deduped: PolymarketTopic[] = [];
  for (const item of candidates) {
    const usedCount = signatureCounts.get(item.eventSignature) ?? 0;
    const maxForSignature = item.topic.category === 'Sports' ? 3 : 1;
    if (usedCount >= maxForSignature) continue;
    signatureCounts.set(item.eventSignature, usedCount + 1);
    deduped.push(item.topic);
  }

  // Reserve up to 25% of slots for top Sports teams/athletes when available so individual-market
  // volume doesn't get completely drowned out by multi-million-dollar macro/political buckets.
  const sportsSlice = deduped.filter((t) => t.category === 'Sports').slice(0, Math.max(4, Math.floor(limit / 4)));
  const nonSportsLimit = limit - sportsSlice.length;
  const nonSportsSlice = deduped.filter((t) => t.category !== 'Sports').slice(0, nonSportsLimit);
  const selectedSet = new Set([...nonSportsSlice, ...sportsSlice].map((t) => t.topic.toLowerCase()));
  const filled = [...nonSportsSlice, ...sportsSlice];
  if (filled.length < limit) {
    for (const item of deduped) {
      if (selectedSet.has(item.topic.toLowerCase())) continue;
      filled.push(item);
      selectedSet.add(item.topic.toLowerCase());
      if (filled.length >= limit) break;
    }
  }

  return filled.sort((a, b) => b.score - a.score || b.volume24hr - a.volume24hr);
}

/**
 * Fetches live Polymarket events and generates a ranked dynamic topic feed.
 */
export async function fetchAndAnalyzePolymarketTopics(options?: {
  limit?: number;
  refreshIntervalMs?: number;
}): Promise<TopicsFeedResponse> {
  const limit = options?.limit ?? DEFAULT_TOPIC_LIST_LIMIT;
  const refreshIntervalMs = options?.refreshIntervalMs ?? DEFAULT_TOPIC_REFRESH_INTERVAL_MS;
  const now = Date.now();
  const updatedAt = new Date(now).toISOString();
  const nextRefreshAt = new Date(now + refreshIntervalMs).toISOString();

  try {
    const { events, totalValidMarkets } = await fetchActivePolymarketEvents();
    const analyzed = analyzePolymarketEvents(events, limit);
    const topics = analyzed.length >= TOP_TOPIC_BUTTON_COUNT ? analyzed : [...FALLBACK_TOPICS];

    return {
      topics,
      topTopics: selectDiverseTopTopics(topics, TOP_TOPIC_BUTTON_COUNT),
      updatedAt,
      nextRefreshAt,
      refreshIntervalMs,
      analyzedEventsCount: events.length,
      analyzedMarketsCount: totalValidMarkets,
      source: analyzed.length >= TOP_TOPIC_BUTTON_COUNT ? 'gamma' : 'fallback',
    };
  } catch {
    return {
      topics: [...FALLBACK_TOPICS],
      topTopics: FALLBACK_TOPICS.slice(0, TOP_TOPIC_BUTTON_COUNT),
      updatedAt,
      nextRefreshAt,
      refreshIntervalMs,
      analyzedEventsCount: 0,
      analyzedMarketsCount: 0,
      source: 'fallback',
    };
  }
}
