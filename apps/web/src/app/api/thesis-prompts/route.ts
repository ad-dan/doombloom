import {
  getCuratedDailyThesisPrompts,
  getNextUtcMidnightIso,
  isCryptoRelatedPrompt,
  type DailyThesisPromptsResponse,
} from '@doomorbloom/shared';
import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

let cachedResponse: DailyThesisPromptsResponse | null = null;
let inFlightRequest: Promise<DailyThesisPromptsResponse> | null = null;

function getRailwayBaseUrl(): string | null {
  const url =
    process.env.RAILWAY_API_URL?.trim() ||
    process.env.NEXT_PUBLIC_RAILWAY_API_URL?.trim();
  return url ? url.replace(/\/+$/, '') : null;
}

function isValidDailyPromptsResponse(data: unknown): data is DailyThesisPromptsResponse {
  if (!data || typeof data !== 'object') return false;
  const candidate = data as Partial<DailyThesisPromptsResponse>;
  return (
    typeof candidate.dateUtc === 'string' &&
    Array.isArray(candidate.prompts) &&
    candidate.prompts.length > 0 &&
    candidate.prompts.every(
      (item) =>
        item &&
        typeof item.id === 'string' &&
        typeof item.label === 'string' &&
        typeof item.text === 'string' &&
        item.label.trim().length > 0 &&
        item.text.trim().length > 0 &&
        !isCryptoRelatedPrompt(item.label, item.text),
    )
  );
}

async function tryFetchFromAgentsService(
  forceRefresh: boolean,
): Promise<DailyThesisPromptsResponse | null> {
  const baseUrl = getRailwayBaseUrl();
  if (!baseUrl) return null;

  const targetUrl = `${baseUrl}/api/theses/prompts${forceRefresh ? '?refresh=1' : ''}`;
  try {
    const res = await fetch(targetUrl, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      cache: 'no-store',
      signal: AbortSignal.timeout(forceRefresh ? 25_000 : 12_000),
    });
    if (!res.ok) return null;
    const json = (await res.json().catch(() => null)) as unknown;
    return isValidDailyPromptsResponse(json) ? json : null;
  } catch {
    return null;
  }
}

function buildCuratedFallback(dateUtc: string): DailyThesisPromptsResponse {
  const now = new Date();
  return {
    dateUtc,
    source: 'curated_fallback',
    updatedAt: now.toISOString(),
    nextRefreshAt: getNextUtcMidnightIso(now),
    prompts: getCuratedDailyThesisPrompts(dateUtc, 6),
  };
}

async function loadDailyPrompts(forceRefresh: boolean): Promise<DailyThesisPromptsResponse> {
  const dateUtc = new Date().toISOString().slice(0, 10);

  if (
    !forceRefresh &&
    cachedResponse &&
    cachedResponse.dateUtc === dateUtc &&
    cachedResponse.source === 'live_llm'
  ) {
    return cachedResponse;
  }

  if (inFlightRequest) {
    return inFlightRequest;
  }

  inFlightRequest = (async () => {
    const upstream = await tryFetchFromAgentsService(forceRefresh);
    if (upstream) {
      cachedResponse = upstream;
      return upstream;
    }
    if (cachedResponse && cachedResponse.dateUtc === dateUtc) {
      return cachedResponse;
    }
    const fallback = buildCuratedFallback(dateUtc);
    cachedResponse = fallback;
    return fallback;
  })().finally(() => {
    inFlightRequest = null;
  });

  return inFlightRequest;
}

export async function GET(request: Request): Promise<Response> {
  const { searchParams } = new URL(request.url);
  const forceRefresh =
    searchParams.get('refresh') === '1' || searchParams.get('refresh') === 'true';

  const payload = await loadDailyPrompts(forceRefresh);

  return NextResponse.json(payload, {
    headers: {
      'cache-control': forceRefresh
        ? 'no-store'
        : 'public, s-maxage=3600, stale-while-revalidate=86400',
    },
  });
}
