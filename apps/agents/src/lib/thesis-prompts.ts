import {
  POLYMARKET_GAMMA_BASE_URL,
  getCuratedDailyThesisPrompts,
  getNextUtcMidnightIso,
  isCryptoRelatedPrompt,
  normalizeGammaMarket,
  type DailyThesisPromptsResponse,
  type RawGammaEventPayload,
  type ThesisPromptOption,
} from '@doomorbloom/shared';
import { z } from 'zod';
import { callStructuredJson, getLlmModel } from './llm.js';

const DEFAULT_DAILY_PROMPT_COUNT = 6;
const MIN_PROMPT_RUNWAY_MS = 36 * 60 * 60 * 1000;

/**
 * Filter out crypto, gossip, spammy tweet-count markets, and routine sports box-scores
 * so daily composer prompts stay intelligent, current-events-focused, and non-crypto.
 */
const EXCLUDED_PROMPT_EVENT_PATTERN =
  /\b(crypto|cryptocurrency|bitcoin|btc|ethereum|eth|solana|sol|xrp|ripple|doge|dogecoin|memecoin|defi|altcoin|sui|avax|chainlink|stablecoin|usdc|usdt|tether|binance|coinbase|nft|web3|blockchain|onchain|token|airdrop|fdv|satoshi|sbf|tweets?\s+(?:december|january|february|march|april|may|june|july|august|september|october|november)|#\s*tweets|pro football|nba:|nfl:|nhl:|mlb:|ufc\s+\d|premier league|champions league|la liga|serie a|bundesliga|vs\.\s+[a-z]+\s+(?:fc|united|city)|murder|homicide|convicted|divorce|pregnant|wedding|affairs|arrested|bad bunny|taylor swift|spotify|billboard|grammy|grammys|jesus christ|clavicular|yarmulke)\b/i;

const BETTING_JARGON_PATTERN =
  /\b(polymarket|kalshi|prediction market|betting odds|implied probability|yes\/no|\d+\s?¢)\b/i;

type PromptCategory =
  | 'ai'
  | 'tech'
  | 'macro'
  | 'geopolitics'
  | 'science'
  | 'culture';

interface LiveCurrentEvent {
  slug: string;
  title: string;
  category: PromptCategory;
  tags: string[];
  volume24hr: number;
  totalVolume: number;
  sampleMarkets: Array<{
    question: string;
    yesPct: number;
    endDate: string | null;
  }>;
}

const GeneratedPromptSchema = z.object({
  label: z.string().min(4).max(32),
  text: z.string().min(75).max(340),
  category: z.enum(['ai', 'tech', 'macro', 'geopolitics', 'science', 'culture']),
});

const GeneratedPromptsResponseSchema = z.object({
  prompts: z.array(GeneratedPromptSchema).min(3).max(8),
});

let cachedDailyPrompts: DailyThesisPromptsResponse | null = null;
let inFlightDailyPrompts: Promise<DailyThesisPromptsResponse> | null = null;

function slugifyId(label: string, dateUtc: string): string {
  const slug = label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
  return `${dateUtc}:${slug || 'thesis'}`;
}

function classifyEventCategory(title: string, tagSlugs: string[]): PromptCategory {
  const hay = `${title} ${tagSlugs.join(' ')}`.toLowerCase();
  if (/\b(ai|openai|anthropic|claude|deepseek|gemini|nvidia|llm|model|agent|agi|compute)\b/.test(hay)) {
    return 'ai';
  }
  if (/\b(space|spacex|starship|nasa|mars|moon|nuclear|fusion|climate|biotech|fda|quantum|science|energy)\b/.test(hay)) {
    return 'science';
  }
  if (/\b(fed|fomc|inflation|cpi|gdp|recession|tariff|treasury|economy|oil|gold|rates|jobs|unemployment)\b/.test(hay)) {
    return 'macro';
  }
  if (/\b(china|taiwan|europe|eu|nato|middle east|trade|sanctions|geopolitics|defense|election|summit|treaty)\b/.test(hay)) {
    return 'geopolitics';
  }
  if (/\b(movie|film|box office|oscar|gaming|gta|dune|avengers|streaming|culture|media)\b/.test(hay)) {
    return 'culture';
  }
  return 'tech';
}

function hasEnoughRunway(expiryIso: string | null | undefined): boolean {
  if (!expiryIso) return true;
  const ms = Date.parse(expiryIso);
  if (!Number.isFinite(ms)) return true;
  return ms - Date.now() >= MIN_PROMPT_RUNWAY_MS;
}

async function fetchLiveCurrentEventsForPrompts(): Promise<LiveCurrentEvent[]> {
  const tagQueries: Array<{ tagSlug: string; order: 'volume24hr' | 'volume'; limit: number }> = [
    { tagSlug: 'ai', order: 'volume24hr', limit: 18 },
    { tagSlug: 'tech', order: 'volume24hr', limit: 18 },
    { tagSlug: 'economy', order: 'volume24hr', limit: 18 },
    { tagSlug: 'geopolitics', order: 'volume24hr', limit: 18 },
    { tagSlug: 'business', order: 'volume24hr', limit: 15 },
    { tagSlug: 'science', order: 'volume', limit: 15 },
    { tagSlug: 'space', order: 'volume', limit: 12 },
    { tagSlug: 'movies', order: 'volume', limit: 12 },
  ];

  const responses = await Promise.all(
    tagQueries.map(async (q) => {
      try {
        const url = `${POLYMARKET_GAMMA_BASE_URL}/events?active=true&closed=false&tag_slug=${encodeURIComponent(
          q.tagSlug,
        )}&order=${q.order}&ascending=false&limit=${q.limit}`;
        const res = await fetch(url, {
          headers: { Accept: 'application/json' },
          signal: AbortSignal.timeout(10_000),
        });
        if (!res.ok) return [] as Array<RawGammaEventPayload & { volume?: number | string }>;
        const data = await res.json();
        return Array.isArray(data)
          ? (data as Array<RawGammaEventPayload & { volume?: number | string }>)
          : [];
      } catch {
        return [] as Array<RawGammaEventPayload & { volume?: number | string }>;
      }
    }),
  );

  const seenIds = new Set<string>();
  const events: LiveCurrentEvent[] = [];

  for (const batch of responses) {
    for (const rawEv of batch) {
      const id = rawEv.id != null ? String(rawEv.id) : rawEv.slug ?? '';
      const title = (rawEv.title ?? '').trim();
      const slug = (rawEv.slug ?? '').trim();
      if (!id || !title || !slug || seenIds.has(id)) continue;
      seenIds.add(id);

      const tags = (rawEv.tags ?? [])
        .map((t) => String(t.label ?? t.slug ?? '').trim())
        .filter(Boolean);
      const tagSlugs = (rawEv.tags ?? [])
        .map((t) => String(t.slug ?? t.label ?? '').trim().toLowerCase())
        .filter(Boolean);

      if (
        EXCLUDED_PROMPT_EVENT_PATTERN.test(title) ||
        EXCLUDED_PROMPT_EVENT_PATTERN.test(tagSlugs.join(' ')) ||
        isCryptoRelatedPrompt(title, tagSlugs.join(' '))
      ) {
        continue;
      }

      const sampleMarkets: LiveCurrentEvent['sampleMarkets'] = [];
      for (const rawMkt of rawEv.markets ?? []) {
        const norm = normalizeGammaMarket(rawMkt, {
          eventSlug: slug,
          eventTitle: title,
          tags,
          minLiquidity: 500,
        });
        if (!norm) continue;
        if (norm.yesPrice < 0.05 || norm.yesPrice > 0.95) continue;
        if (!hasEnoughRunway(norm.endDate)) continue;
        if (
          EXCLUDED_PROMPT_EVENT_PATTERN.test(norm.question) ||
          isCryptoRelatedPrompt(norm.question, '')
        ) {
          continue;
        }
        sampleMarkets.push({
          question: norm.question,
          yesPct: Math.round(norm.yesPrice * 100),
          endDate: norm.endDate,
        });
      }

      if (sampleMarkets.length === 0) continue;

      sampleMarkets.sort(
        (a, b) => Math.abs(a.yesPct - 50) - Math.abs(b.yesPct - 50),
      );

      events.push({
        slug,
        title,
        category: classifyEventCategory(title, tagSlugs),
        tags: tags.slice(0, 4),
        volume24hr: Math.round(Number(rawEv.volume24hr ?? 0) || 0),
        totalVolume: Math.round(Number(rawEv.volume ?? 0) || 0),
        sampleMarkets: sampleMarkets.slice(0, 3),
      });
    }
  }

  events.sort(
    (a, b) =>
      b.volume24hr * 4 + b.totalVolume * 0.05 - (a.volume24hr * 4 + a.totalVolume * 0.05),
  );

  // Round-robin across categories so the LLM sees a balanced cross-section of current events
  const byCategory = new Map<PromptCategory, LiveCurrentEvent[]>();
  for (const ev of events) {
    const arr = byCategory.get(ev.category) ?? [];
    arr.push(ev);
    byCategory.set(ev.category, arr);
  }

  const order: PromptCategory[] = ['ai', 'macro', 'geopolitics', 'tech', 'science', 'culture'];
  const diversified: LiveCurrentEvent[] = [];
  let depth = 0;
  while (diversified.length < 24) {
    let added = false;
    for (const cat of order) {
      const arr = byCategory.get(cat);
      if (arr && depth < arr.length) {
        diversified.push(arr[depth]);
        added = true;
        if (diversified.length >= 24) break;
      }
    }
    if (!added) break;
    depth++;
  }

  return diversified;
}

async function generateDailyThesisPromptsFresh(
  dateUtc: string,
  count: number,
): Promise<DailyThesisPromptsResponse> {
  const now = new Date();
  const updatedAt = now.toISOString();
  const nextRefreshAt = getNextUtcMidnightIso(now);
  const curatedFallback = getCuratedDailyThesisPrompts(dateUtc, count);

  const liveEvents = await fetchLiveCurrentEventsForPrompts();
  if (!process.env.LLM_API_KEY?.trim() || liveEvents.length === 0) {
    return {
      dateUtc,
      source: 'curated_fallback',
      updatedAt,
      nextRefreshAt,
      prompts: curatedFallback,
    };
  }

  try {
    const llmRes = await callStructuredJson({
      model: getLlmModel(),
      reasoningEffort: 'none',
      maxTokens: 4_096,
      timeoutMs: 45_000,
      systemPrompt: `You write daily quick-fill thesis pills for an intelligent forecasting & conviction market app.
Given today's live current events ("events"), produce ${count} sharp, interesting, non-crypto thesis options spanning distinct categories (ai, tech, macro, geopolitics, science, culture).

Strict rules:
1. ZERO crypto content: never mention Bitcoin, Ethereum, Solana, crypto, tokens, DeFi, memecoins, NFTs, Web3, or blockchains.
2. Ground EVERY prompt in a real current event from "events" so it feels timely and relevant today (${dateUtc}).
3. "label" (the clickable pill): Short and sweet — 2 to 4 words, max 26 characters, Title Case, punchy and intriguing (e.g. "AI Power Crunch", "China Chip Race", "Fed Pause Trap", "Starship Cadence", "Dunesday Box Office"). No emojis, no question marks, no trailing punctuation.
4. "text" (the thesis auto-filled into the input box): Decent, intelligent, and specific — 1 to 2 crisp sentences (110–250 characters) expressing a clear, falsifiable directional view with a real causal mechanism or macro/industry insight.
5. Write in sharp human English. NEVER use betting jargon ("Polymarket", "Kalshi", "odds", "YES/NO", "26¢") and NEVER phrase the thesis as a question.
6. Balance perspectives (mix bullish/optimistic and skeptical/contrarian takes) and avoid repeating the same theme twice.

Return JSON: { "prompts": [ { "label": string, "text": string, "category": "ai" | "tech" | "macro" | "geopolitics" | "science" | "culture" } ] }.`,
      userPrompt: JSON.stringify({
        dateUtc,
        events: liveEvents.slice(0, 22),
      }),
      schema: GeneratedPromptsResponseSchema,
    });

    const cleaned: ThesisPromptOption[] = [];
    const seenLabels = new Set<string>();

    for (const item of llmRes.prompts) {
      const label = item.label
        .replace(/["'“”?!.]+$/g, '')
        .replace(/\s+/g, ' ')
        .trim();
      const text = item.text.replace(/\s+/g, ' ').trim();

      if (!label || label.length > 32 || text.length < 75 || text.length > 360) continue;
      if (isCryptoRelatedPrompt(label, text)) continue;
      if (BETTING_JARGON_PATTERN.test(label) || BETTING_JARGON_PATTERN.test(text)) continue;

      const labelKey = label.toLowerCase();
      if (seenLabels.has(labelKey)) continue;
      seenLabels.add(labelKey);

      cleaned.push({
        id: slugifyId(label, dateUtc),
        label,
        text,
        category: item.category,
      });
    }

    if (cleaned.length >= 3) {
      // Pad with curated fallback only if fewer than requested
      const finalPrompts = [...cleaned];
      for (const fb of curatedFallback) {
        if (finalPrompts.length >= count) break;
        if (!seenLabels.has(fb.label.toLowerCase())) {
          finalPrompts.push(fb);
          seenLabels.add(fb.label.toLowerCase());
        }
      }

      return {
        dateUtc,
        source: 'live_llm',
        updatedAt,
        nextRefreshAt,
        prompts: finalPrompts.slice(0, count),
      };
    }
  } catch (err) {
    console.warn('[thesis-prompts] LLM daily prompt generation failed, using curated fallback:', err);
  }

  return {
    dateUtc,
    source: 'curated_fallback',
    updatedAt,
    nextRefreshAt,
    prompts: curatedFallback,
  };
}

export async function getDailyThesisPrompts(opts?: {
  force?: boolean;
  count?: number;
}): Promise<DailyThesisPromptsResponse> {
  const dateUtc = new Date().toISOString().slice(0, 10);
  const count = Math.min(8, Math.max(3, opts?.count ?? DEFAULT_DAILY_PROMPT_COUNT));

  if (
    !opts?.force &&
    cachedDailyPrompts &&
    cachedDailyPrompts.dateUtc === dateUtc &&
    cachedDailyPrompts.prompts.length >= Math.min(3, count)
  ) {
    return {
      ...cachedDailyPrompts,
      prompts: cachedDailyPrompts.prompts.slice(0, count),
    };
  }

  if (inFlightDailyPrompts) {
    const res = await inFlightDailyPrompts;
    return {
      ...res,
      prompts: res.prompts.slice(0, count),
    };
  }

  inFlightDailyPrompts = generateDailyThesisPromptsFresh(dateUtc, Math.max(count, DEFAULT_DAILY_PROMPT_COUNT))
    .then((res) => {
      // Only overwrite a live_llm cache for the same day if the new result is live_llm or forced
      if (
        !cachedDailyPrompts ||
        cachedDailyPrompts.dateUtc !== res.dateUtc ||
        res.source === 'live_llm' ||
        opts?.force
      ) {
        cachedDailyPrompts = res;
      }
      return cachedDailyPrompts;
    })
    .finally(() => {
      inFlightDailyPrompts = null;
    });

  const res = await inFlightDailyPrompts;
  return {
    ...res,
    prompts: res.prompts.slice(0, count),
  };
}
