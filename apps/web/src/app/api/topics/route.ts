import {
  DEFAULT_TOPIC_LIST_LIMIT,
  DEFAULT_TOPIC_REFRESH_INTERVAL_MS,
  TOP_TOPIC_BUTTON_COUNT,
  fetchAndAnalyzePolymarketTopics,
  type TopicsFeedResponse,
} from '@doomorbloom/shared';
import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

let fallbackCache: TopicsFeedResponse | null = null;
let fallbackInFlight: Promise<TopicsFeedResponse> | null = null;

function getRailwayBaseUrl(): string | null {
  const url =
    process.env.RAILWAY_API_URL?.trim() ||
    process.env.NEXT_PUBLIC_RAILWAY_API_URL?.trim();
  return url ? url.replace(/\/+$/, '') : null;
}

function isValidTopicsFeed(data: unknown): data is TopicsFeedResponse {
  if (!data || typeof data !== 'object') return false;
  const candidate = data as Partial<TopicsFeedResponse>;
  return (
    Array.isArray(candidate.topics) &&
    candidate.topics.length > 0 &&
    Array.isArray(candidate.topTopics) &&
    candidate.topTopics.length > 0
  );
}

async function tryFetchFromAgentsService(
  method: 'GET' | 'POST',
  forceRefresh: boolean,
): Promise<TopicsFeedResponse | null> {
  const baseUrl = getRailwayBaseUrl();
  if (!baseUrl) return null;

  const targetUrl =
    method === 'POST'
      ? `${baseUrl}/api/topics/refresh`
      : `${baseUrl}/api/topics${forceRefresh ? '?refresh=1' : ''}`;

  try {
    const res = await fetch(targetUrl, {
      method,
      headers: { Accept: 'application/json' },
      cache: 'no-store',
      signal: AbortSignal.timeout(method === 'POST' || forceRefresh ? 15_000 : 6_000),
    });
    if (!res.ok) return null;
    const json = (await res.json().catch(() => null)) as unknown;
    return isValidTopicsFeed(json) ? json : null;
  } catch {
    return null;
  }
}

async function getFallbackTopics(forceRefresh: boolean): Promise<TopicsFeedResponse> {
  if (!forceRefresh && fallbackCache && fallbackCache.source !== 'fallback') {
    const expiresAt = Date.parse(fallbackCache.nextRefreshAt);
    if (Number.isFinite(expiresAt) && Date.now() < expiresAt) {
      return fallbackCache;
    }
  }

  if (fallbackInFlight) {
    return fallbackInFlight;
  }

  fallbackInFlight = fetchAndAnalyzePolymarketTopics({
    limit: DEFAULT_TOPIC_LIST_LIMIT,
    refreshIntervalMs: DEFAULT_TOPIC_REFRESH_INTERVAL_MS,
  })
    .then((feed) => {
      if (feed.source !== 'fallback' || !fallbackCache) {
        fallbackCache = feed;
      }
      return fallbackCache ?? feed;
    })
    .finally(() => {
      fallbackInFlight = null;
    });

  return fallbackInFlight;
}

export async function GET(request: Request): Promise<Response> {
  const { searchParams } = new URL(request.url);
  const forceRefresh =
    searchParams.get('refresh') === '1' || searchParams.get('refresh') === 'true';

  const upstream = await tryFetchFromAgentsService('GET', forceRefresh);
  const feed = upstream ?? (await getFallbackTopics(forceRefresh));

  return NextResponse.json(
    {
      ...feed,
      topTopics: feed.topTopics.slice(0, TOP_TOPIC_BUTTON_COUNT),
    },
    {
      headers: {
        'cache-control': 'no-store',
      },
    },
  );
}

export async function POST(): Promise<Response> {
  const upstream = await tryFetchFromAgentsService('POST', true);
  const feed = upstream ?? (await getFallbackTopics(true));

  return NextResponse.json(
    {
      ...feed,
      topTopics: feed.topTopics.slice(0, TOP_TOPIC_BUTTON_COUNT),
    },
    {
      headers: {
        'cache-control': 'no-store',
      },
    },
  );
}
