import OpenAI from 'openai';
import type { ReasoningEffort } from 'openai/resources/shared';
import type { ZodType } from 'zod';

export const DEFAULT_OPENROUTER_BASE_URL = 'https://openrouter.ai/api/v1';
export const DEFAULT_LLM_MODEL = 'deepseek/deepseek-v4.1-flash-1017';
export const DEFAULT_REASONING_EFFORT: NonNullable<ReasoningEffort> = 'high';
const STANDARD_MAX_TOKENS = 4_096;
const HIGH_REASONING_MAX_TOKENS = 16_384;
const STANDARD_TIMEOUT_MS = 45_000;
const HIGH_REASONING_TIMEOUT_MS = 120_000;

const VALID_REASONING_EFFORTS = new Set<string>([
  'none',
  'minimal',
  'low',
  'medium',
  'high',
  'xhigh',
  'max',
]);

let cachedClientKey = '';
let cachedOpenAi: OpenAI | null = null;

function resolveBaseUrl(apiKey: string): string | undefined {
  const configured = process.env.LLM_BASE_URL?.trim();
  if (configured) return configured;
  if (apiKey.startsWith('sk-or-')) return DEFAULT_OPENROUTER_BASE_URL;
  return undefined;
}

function getOpenAiClient(): OpenAI {
  const apiKey = process.env.LLM_API_KEY?.trim();
  if (!apiKey) {
    throw new Error('Missing LLM_API_KEY in environment');
  }
  const baseURL = resolveBaseUrl(apiKey);
  const cacheKey = `${apiKey}|${baseURL ?? ''}`;
  if (cachedOpenAi && cachedClientKey === cacheKey) {
    return cachedOpenAi;
  }

  const isOpenRouter = Boolean(baseURL?.includes('openrouter.ai'));
  cachedClientKey = cacheKey;
  cachedOpenAi = new OpenAI({
    apiKey,
    baseURL,
    timeout: HIGH_REASONING_TIMEOUT_MS,
    maxRetries: 0,
    ...(isOpenRouter
      ? {
          defaultHeaders: {
            'HTTP-Referer':
              process.env.OPENROUTER_REFERER?.trim() || 'https://doomorbloom.vercel.app',
            'X-Title': process.env.OPENROUTER_TITLE?.trim() || 'DoomOrBloom',
          },
        }
      : {}),
  });
  return cachedOpenAi;
}

export function getLlmModel(override?: string): string {
  return override?.trim() || process.env.LLM_MODEL?.trim() || DEFAULT_LLM_MODEL;
}

function normalizeEffortForModel(
  effort: NonNullable<ReasoningEffort>,
  model: string,
): NonNullable<ReasoningEffort> {
  // DeepSeek V4.1 Flash supports: none, low, high, max (not minimal/medium/xhigh)
  if (model.startsWith('deepseek/deepseek-v4')) {
    if (effort === 'minimal' || effort === 'medium') return 'low';
    if (effort === 'xhigh') return 'max';
  }
  return effort;
}

function shouldSendDefaultReasoningEffort(model: string): boolean {
  return (
    model.startsWith('deepseek/deepseek-v4') ||
    model.startsWith('deepseek/deepseek-r1') ||
    model.startsWith('deepseek/deepseek-v3.2') ||
    model.startsWith('deepseek/deepseek-v3.1')
  );
}

export function getLlmReasoningEffort(
  model: string,
  override?: NonNullable<ReasoningEffort>,
): NonNullable<ReasoningEffort> | undefined {
  if (override && VALID_REASONING_EFFORTS.has(override)) {
    return normalizeEffortForModel(override, model);
  }
  const envVal = process.env.LLM_REASONING_EFFORT?.trim().toLowerCase();
  if (envVal && VALID_REASONING_EFFORTS.has(envVal)) {
    return normalizeEffortForModel(envVal as NonNullable<ReasoningEffort>, model);
  }
  if (shouldSendDefaultReasoningEffort(model)) {
    return normalizeEffortForModel(DEFAULT_REASONING_EFFORT, model);
  }
  return undefined;
}

function isDeepReasoningEffort(effort?: NonNullable<ReasoningEffort>): boolean {
  return effort === 'high' || effort === 'max';
}

export function getDefaultMaxTokens(effort?: NonNullable<ReasoningEffort>): number {
  return isDeepReasoningEffort(effort) ? HIGH_REASONING_MAX_TOKENS : STANDARD_MAX_TOKENS;
}

export function getRequestTimeoutMs(effort?: NonNullable<ReasoningEffort>): number {
  const rawEnv = process.env.LLM_TIMEOUT_MS?.trim();
  if (rawEnv) {
    const parsed = Number(rawEnv);
    if (Number.isFinite(parsed) && parsed > 0) {
      return parsed;
    }
  }
  return isDeepReasoningEffort(effort) ? HIGH_REASONING_TIMEOUT_MS : STANDARD_TIMEOUT_MS;
}

function extractJsonText(raw: string): string {
  // Strip any inline thinking tags before scanning for JSON braces
  const withoutThinking = raw.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  const fenceMatch = withoutThinking.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  const candidate = fenceMatch ? fenceMatch[1].trim() : withoutThinking;
  const firstBrace = candidate.indexOf('{');
  const lastBrace = candidate.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    return candidate.slice(firstBrace, lastBrace + 1);
  }
  return candidate;
}

type ChatCompletionPayload = OpenAI.Chat.Completions.ChatCompletionCreateParamsNonStreaming;

async function createCompletionWithParamFallback(
  client: OpenAI,
  payload: ChatCompletionPayload,
  timeoutMs: number,
): Promise<OpenAI.Chat.Completions.ChatCompletion> {
  const current: ChatCompletionPayload = { ...payload };

  for (let i = 0; i < 4; i++) {
    try {
      return await client.chat.completions.create(current, { timeout: timeoutMs });
    } catch (err) {
      const status =
        err instanceof OpenAI.APIError
          ? err.status
          : (err as { status?: number } | null)?.status;
      const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
      if (status !== 400 && status !== 422) {
        throw err;
      }

      let stripped = false;
      if (current.response_format && msg.includes('response_format')) {
        delete current.response_format;
        stripped = true;
      }
      if (current.reasoning_effort && msg.includes('reasoning')) {
        delete current.reasoning_effort;
        stripped = true;
      }
      if (current.temperature !== undefined && msg.includes('temperature')) {
        delete current.temperature;
        stripped = true;
      }
      if (!stripped) {
        throw err;
      }
    }
  }

  return client.chat.completions.create(current, { timeout: timeoutMs });
}

export interface StructuredLlmParams<T> {
  systemPrompt: string;
  userPrompt: string;
  schema: ZodType<T>;
  model?: string;
  temperature?: number;
  maxTokens?: number;
  timeoutMs?: number;
  reasoningEffort?: NonNullable<ReasoningEffort>;
}

/**
 * Calls the configured chat model (defaulting to OpenRouter `deepseek/deepseek-v4.1-flash-1017`
 * with `high` reasoning effort, expanded token/timeout budget, and JSON object output)
 * and validates the response with Zod. Retries once if JSON or schema validation fails.
 */
export async function callStructuredJson<T>(params: StructuredLlmParams<T>): Promise<T> {
  const client = getOpenAiClient();
  const model = getLlmModel(params.model);
  const reasoningEffort = getLlmReasoningEffort(model, params.reasoningEffort);
  const maxTokens = params.maxTokens ?? getDefaultMaxTokens(reasoningEffort);
  const timeoutMs = params.timeoutMs ?? getRequestTimeoutMs(reasoningEffort);

  const messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[] = [
    {
      role: 'system',
      content: `${params.systemPrompt}\n\nIMPORTANT: Respond with ONLY a valid JSON object matching the requested schema. Do not include markdown fences, prose, or commentary outside the JSON.`,
    },
    { role: 'user', content: params.userPrompt },
  ];

  let lastError: unknown;
  for (let attempt = 0; attempt < 2; attempt++) {
    let content: string | null | undefined;
    let finishReason: string | null | undefined;
    try {
      const completion = await createCompletionWithParamFallback(
        client,
        {
          model,
          temperature: params.temperature ?? 0.2,
          max_tokens: maxTokens,
          response_format: { type: 'json_object' },
          ...(reasoningEffort ? { reasoning_effort: reasoningEffort } : {}),
          messages,
        },
        timeoutMs,
      );
      content = completion.choices[0]?.message?.content;
      finishReason = completion.choices[0]?.finish_reason;
    } catch (apiErr) {
      throw new Error(
        `LLM API request failed (${model}): ${
          apiErr instanceof Error ? apiErr.message : String(apiErr)
        }`,
      );
    }

    try {
      if (!content) {
        throw new Error(
          `LLM returned empty message content (finish_reason=${finishReason ?? 'unknown'})`,
        );
      }
      const jsonStr = extractJsonText(content);
      const parsed = JSON.parse(jsonStr);
      return params.schema.parse(parsed);
    } catch (err) {
      lastError = err;
      const errMsg = err instanceof Error ? err.message : String(err);
      const reasonSuffix = finishReason && finishReason !== 'stop' ? ` [finish_reason=${finishReason}]` : '';
      lastError = new Error(`${errMsg}${reasonSuffix}`);
      if (content) {
        messages.push({ role: 'assistant', content });
      }
      messages.push({
        role: 'user',
        content: `Your previous output failed JSON/schema validation (${errMsg}${reasonSuffix}). Reply with ONLY a valid JSON object matching the requested schema.`,
      });
    }
  }

  throw new Error(
    `LLM structured output failed after 2 attempts (${model}): ${
      lastError instanceof Error ? lastError.message : String(lastError)
    }`,
  );
}
