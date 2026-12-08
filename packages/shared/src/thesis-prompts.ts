export interface ThesisPromptOption {
  id: string;
  /** Short, punchy pill label (2–4 words). */
  label: string;
  /** Intelligent, well-reasoned 1–2 sentence thesis filled into the composer. */
  text: string;
  /** High-level domain category (e.g. ai, macro, space, geopolitics, energy, culture). */
  category?: string;
}

export interface DailyThesisPromptsResponse {
  dateUtc: string;
  source: 'live_llm' | 'live_events' | 'curated_fallback';
  updatedAt: string;
  nextRefreshAt: string;
  prompts: ThesisPromptOption[];
}

export const CRYPTO_THESIS_PROMPT_PATTERN =
  /\b(crypto|cryptocurrency|bitcoin|btc|ethereum|eth|solana|sol|xrp|ripple|doge|dogecoin|memecoin|meme\s*coin|defi|altcoin|sui|avax|chainlink|stablecoin|usdc|usdt|tether|binance|coinbase|kraken|nft|nfts|web3|blockchain|onchain|on-chain|token|tokens|airdrop|fdv|satoshi|halving|etf\s+inflows?\s+for\s+btc)\b/i;

export function isCryptoRelatedPrompt(label: string, text: string): boolean {
  return CRYPTO_THESIS_PROMPT_PATTERN.test(label) || CRYPTO_THESIS_PROMPT_PATTERN.test(text);
}

/**
 * Curated, strictly non-crypto fallback pool of intelligent, current-events-grounded
 * thesis prompts. Rotated deterministically by UTC date when live generation is unavailable.
 */
export const CURATED_THESIS_PROMPT_POOL: ThesisPromptOption[] = [
  {
    id: 'ai-power-bottleneck',
    label: 'AI Power Crunch',
    text: 'Hyperscaler AI buildouts hit a hard grid bottleneck before chip supply eases, pushing data center timelines back and driving a surge in nuclear and natural gas power deals.',
    category: 'energy',
  },
  {
    id: 'open-weights-parity',
    label: 'Open-Weight Parity',
    text: 'Open-weight models close the reasoning gap with frontier closed labs within months, compressing API pricing and shifting value from raw model providers to distribution.',
    category: 'ai',
  },
  {
    id: 'fed-sticky-services',
    label: 'Sticky Services Inflation',
    text: 'Shelter and healthcare inflation stay stubbornly above target even as goods cool, forcing the Fed to hold rates higher for longer than equity markets are pricing in.',
    category: 'macro',
  },
  {
    id: 'starship-cadence',
    label: 'Starship Cadence',
    text: 'SpaceX clears rapid booster reuse and hits regular orbital launches this year, slashing launch costs enough to unlock a new wave of commercial satellite constellations.',
    category: 'space',
  },
  {
    id: 'china-domestic-chips',
    label: 'China Chip Push',
    text: 'Export controls accelerate China’s domestic semiconductor and AI training stack faster than expected, narrowing the compute gap on inference and enterprise deployments.',
    category: 'geopolitics',
  },
  {
    id: 'glp1-oral-wave',
    label: 'Oral GLP-1 Shift',
    text: 'Next-generation oral weight-loss pills gain broader insurance coverage and disrupt both injectable incumbents and legacy packaged-food margins faster than Wall Street models.',
    category: 'biotech',
  },
  {
    id: 'robotaxi-expansion',
    label: 'Robotaxi Breakout',
    text: 'Autonomous ride-hailing clears regulatory hurdles across major U.S. metros this year, turning paid driverless miles from a novelty into a real margin threat for legacy fleets.',
    category: 'tech',
  },
  {
    id: 'tariff-supply-reroute',
    label: 'Supply Chain Reroute',
    text: 'New trade tariffs pass through unevenly—consumer electronics margins absorb the shock while manufacturing investment accelerates into Mexico, India, and Southeast Asia.',
    category: 'macro',
  },
  {
    id: 'theatrical-event-boom',
    label: 'Event Cinema Surge',
    text: 'Audiences keep skipping mid-budget streaming filler but turn out in force for IMAX-scale theatrical events, pushing tentpole box office records higher than studio forecasts.',
    category: 'culture',
  },
  {
    id: 'defense-autonomy',
    label: 'Drone Warfare Shift',
    text: 'Allied defense budgets reallocate aggressively from legacy hardware toward low-cost autonomous drones and counter-drone software, creating a new tier of prime contractors.',
    category: 'geopolitics',
  },
  {
    id: 'nuclear-restarts',
    label: 'Nuclear Comeback',
    text: 'U.S. and European regulators fast-track plant life extensions and small modular reactor approvals as industrial electrification makes 24/7 baseload power non-negotiable.',
    category: 'energy',
  },
  {
    id: 'enterprise-ai-roi',
    label: 'Enterprise AI Reality',
    text: 'CIOs tighten software budgets as pilot AI tools fail to show measurable ROI, separating workflow-native winners from thin wrapper startups over the next two quarters.',
    category: 'ai',
  },
];

function hashDateUtc(dateUtc: string): number {
  let hash = 2166136261;
  for (let i = 0; i < dateUtc.length; i++) {
    hash ^= dateUtc.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export function getNextUtcMidnightIso(now = new Date()): string {
  const next = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1, 0, 0, 0, 0),
  );
  return next.toISOString();
}

export function getCuratedDailyThesisPrompts(
  dateUtc = new Date().toISOString().slice(0, 10),
  count = 6,
): ThesisPromptOption[] {
  const safePool = CURATED_THESIS_PROMPT_POOL.filter(
    (p) => !isCryptoRelatedPrompt(p.label, p.text),
  );
  if (safePool.length === 0) return [];

  const desired = Math.min(safePool.length, Math.max(1, count));
  const seed = hashDateUtc(dateUtc);
  const startIdx = seed % safePool.length;
  // Pick a stride coprime with pool length (12 -> 5 or 7) for varied daily mixes across categories
  const stride = safePool.length === 12 ? 5 : 1;

  const picked: ThesisPromptOption[] = [];
  const usedIds = new Set<string>();
  const usedCategories = new Set<string>();

  for (let i = 0; i < safePool.length * 2 && picked.length < desired; i++) {
    const candidate = safePool[(startIdx + i * stride) % safePool.length];
    if (usedIds.has(candidate.id)) continue;
    // Prefer distinct categories on the first pass
    if (i < safePool.length && candidate.category && usedCategories.has(candidate.category)) {
      continue;
    }
    usedIds.add(candidate.id);
    if (candidate.category) usedCategories.add(candidate.category);
    picked.push(candidate);
  }

  return picked;
}
