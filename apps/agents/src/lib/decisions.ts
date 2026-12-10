import { z } from 'zod';

export const DEFAULT_OPENROUTER_DECISIONS_URL = 'https://openrouter.ai/api/alpha/decisions';
export const DEFAULT_DECISION_MODEL = 'perplexity/pplx-decider-v1.3:free';
const DEFAULT_DECISION_TIMEOUT_MS = 8_000;
const MAX_QUESTIONS_PER_REQUEST = 250;

export interface NoulDecisionQuestion {
  type: 'noul';
  instructions: string;
  criteria?: {
    true?: string;
    false?: string;
  };
}

export interface ChoiceDecisionQuestion {
  type: 'choice';
  instructions: string;
  criteria: Record<string, string | null>;
}

export interface ScoreDecisionQuestion {
  type: 'score';
  instructions: string;
  criteria: string[];
}

export type DecisionQuestion =
  | NoulDecisionQuestion
  | ChoiceDecisionQuestion
  | ScoreDecisionQuestion;

export interface NormalizedNoulAnswer {
  type: 'noul';
  /** Calibrated probability of YES / true in [0, 1]. */
  pYes: number;
  confidence: number;
}

export interface NormalizedChoiceAnswer {
  type: 'choice';
  choice: string;
  probabilities: Record<string, number>;
  confidence: number;
}

export interface NormalizedScoreAnswer {
  type: 'score';
  score: number;
  /** Normalized expected score in [0, 1] relative to criteria.length - 1. */
  normalizedScore: number;
  probabilities: Record<string, number>;
  confidence: number;
}

export type NormalizedDecisionAnswer =
  | NormalizedNoulAnswer
  | NormalizedChoiceAnswer
  | NormalizedScoreAnswer;

export interface CallDecisionsParams<Q extends Record<string, DecisionQuestion>> {
  state: string | Record<string, unknown> | unknown[];
  questions: Q;
  model?: string;
  timeoutMs?: number;
}

export interface CallDecisionsResult {
  model: string;
  latencyMs: number;
  answers: Record<string, NormalizedDecisionAnswer>;
}

const RawAnswerSchema = z
  .object({
    type: z.enum(['noul', 'choice', 'score']),
    noul: z.number().optional(),
    choice: z.string().optional(),
    score: z.number().optional(),
    confidence: z.number().optional(),
    probabilities: z.record(z.string(), z.number()).optional(),
  })
  .passthrough();

const RawDecisionsResponseSchema = z
  .object({
    id: z.string().optional(),
    model: z.string().optional(),
    answers: z.record(z.string(), RawAnswerSchema),
  })
  .passthrough();

export function getDecisionModel(override?: string): string {
  return override?.trim() || process.env.DECISION_MODEL?.trim() || DEFAULT_DECISION_MODEL;
}

export function resolveDecisionsUrl(): string | null {
  const explicit = process.env.OPENROUTER_DECISIONS_URL?.trim();
  if (explicit) return explicit;

  const base = process.env.LLM_BASE_URL?.trim();
  if (!base || base.includes('openrouter.ai')) {
    return DEFAULT_OPENROUTER_DECISIONS_URL;
  }
  return null;
}

export function isDecisionsApiEnabled(): boolean {
  const apiKey = process.env.LLM_API_KEY?.trim();
  if (!apiKey) return false;
  const modelCfg = process.env.DECISION_MODEL?.trim().toLowerCase();
  if (modelCfg === 'off' || modelCfg === 'disabled' || modelCfg === 'none') {
    return false;
  }
  return resolveDecisionsUrl() !== null;
}

function getDecisionTimeoutMs(override?: number): number {
  if (override && Number.isFinite(override) && override > 0) return override;
  const raw = process.env.DECISION_TIMEOUT_MS?.trim();
  if (raw) {
    const parsed = Number(raw);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return DEFAULT_DECISION_TIMEOUT_MS;
}

function clamp01(n: number): number {
  if (!Number.isFinite(n)) return 0.5;
  return Math.max(0, Math.min(1, n));
}

function normalizeAnswer(
  question: DecisionQuestion,
  raw: z.infer<typeof RawAnswerSchema>,
): NormalizedDecisionAnswer | null {
  if (question.type === 'noul' && raw.type === 'noul') {
    const pYes = clamp01(
      typeof raw.noul === 'number'
        ? raw.noul
        : typeof raw.probabilities?.true === 'number'
          ? raw.probabilities.true
          : 0.5,
    );
    const confidence = clamp01(
      typeof raw.confidence === 'number' ? raw.confidence : Math.max(pYes, 1 - pYes),
    );
    return { type: 'noul', pYes, confidence };
  }

  if (question.type === 'choice' && raw.type === 'choice') {
    const probs = raw.probabilities ?? {};
    let bestChoice = raw.choice ?? '';
    let bestProb = typeof probs[bestChoice] === 'number' ? probs[bestChoice] : 0;
    if (!bestChoice) {
      for (const [k, v] of Object.entries(probs)) {
        if (v > bestProb) {
          bestChoice = k;
          bestProb = v;
        }
      }
    }
    if (!bestChoice) return null;
    const confidence = clamp01(typeof raw.confidence === 'number' ? raw.confidence : bestProb);
    return { type: 'choice', choice: bestChoice, probabilities: probs, confidence };
  }

  if (question.type === 'score' && raw.type === 'score') {
    const maxIndex = Math.max(1, question.criteria.length - 1);
    const probs = raw.probabilities ?? {};
    let score = typeof raw.score === 'number' && Number.isFinite(raw.score) ? raw.score : NaN;
    if (!Number.isFinite(score)) {
      let weighted = 0;
      let totalProb = 0;
      for (const [k, p] of Object.entries(probs)) {
        const idx = Number(k);
        if (Number.isFinite(idx)) {
          weighted += idx * p;
          totalProb += p;
        }
      }
      score = totalProb > 0 ? weighted / totalProb : 0;
    }
    const maxProb = Object.values(probs).reduce((acc, p) => (p > acc ? p : acc), 0);
    const confidence = clamp01(typeof raw.confidence === 'number' ? raw.confidence : maxProb);
    return {
      type: 'score',
      score,
      normalizedScore: clamp01(score / maxIndex),
      probabilities: probs,
      confidence,
    };
  }

  return null;
}

/**
 * Calls OpenRouter's alpha Decisions API (`POST /api/alpha/decisions`) using the configured
 * decision model (default `perplexity/pplx-decider-v1.3:free`). Returns calibrated `noul`, `choice`, and
 * `score` probabilities with zero output tokens.
 */
export async function callDecisions<Q extends Record<string, DecisionQuestion>>(
  params: CallDecisionsParams<Q>,
): Promise<CallDecisionsResult> {
  const apiKey = process.env.LLM_API_KEY?.trim();
  if (!apiKey) {
    throw new Error('Missing LLM_API_KEY in environment');
  }
  const url = resolveDecisionsUrl();
  if (!url) {
    throw new Error('OpenRouter Decisions API URL not available for configured LLM_BASE_URL');
  }

  const entries = Object.entries(params.questions);
  if (entries.length === 0) {
    return { model: getDecisionModel(params.model), latencyMs: 0, answers: {} };
  }
  if (entries.length > MAX_QUESTIONS_PER_REQUEST) {
    throw new Error(
      `Decision request exceeded batch cap (${entries.length} > ${MAX_QUESTIONS_PER_REQUEST})`,
    );
  }

  const model = getDecisionModel(params.model);
  const timeoutMs = getDecisionTimeoutMs(params.timeoutMs);
  const startedAt = Date.now();

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        'HTTP-Referer': process.env.OPENROUTER_REFERER?.trim() || 'https://doblo.vercel.app',
        'X-Title': process.env.OPENROUTER_TITLE?.trim() || 'Doblo',
      },
      body: JSON.stringify({
        model,
        state: params.state,
        questions: params.questions,
      }),
      signal: controller.signal,
    });

    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`OpenRouter Decisions API ${res.status}: ${text.slice(0, 300)}`);
    }

    const json = await res.json();
    const parsed = RawDecisionsResponseSchema.parse(json);
    const answers: Record<string, NormalizedDecisionAnswer> = {};

    for (const [key, q] of entries) {
      const rawAns = parsed.answers[key];
      if (!rawAns) continue;
      const norm = normalizeAnswer(q, rawAns);
      if (norm) answers[key] = norm;
    }

    return {
      model: parsed.model || model,
      latencyMs: Date.now() - startedAt,
      answers,
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Convenience wrapper that never throws: returns `null` when Decisions API is disabled or fails,
 * so callers can cleanly fall back to DeepSeek or deterministic heuristics.
 */
export async function tryCallDecisions<Q extends Record<string, DecisionQuestion>>(
  params: CallDecisionsParams<Q>,
  label: string,
): Promise<CallDecisionsResult | null> {
  if (!isDecisionsApiEnabled()) return null;
  try {
    return await callDecisions(params);
  } catch (err) {
    console.warn(`[decisions:${label}] OpenRouter decision call failed, using fallback:`, err);
    return null;
  }
}
