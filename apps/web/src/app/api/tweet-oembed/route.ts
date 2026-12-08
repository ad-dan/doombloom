import { parseTweetStatusUrl, type LinkedTweetPreview } from '@doomorbloom/shared';
import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';
export const maxDuration = 15;

interface TwitterOEmbedPayload {
  url?: string;
  author_name?: string;
  author_url?: string;
  html?: string;
}

const NAMED_HTML_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  mdash: '—',
  ndash: '–',
  hellip: '…',
  lsquo: '‘',
  rsquo: '’',
  ldquo: '“',
  rdquo: '”',
};

function decodeHtmlEntities(input: string): string {
  return input.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (full, entity: string) => {
    if (entity.startsWith('#x') || entity.startsWith('#X')) {
      const code = Number.parseInt(entity.slice(2), 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : full;
    }
    if (entity.startsWith('#')) {
      const code = Number.parseInt(entity.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : full;
    }
    return NAMED_HTML_ENTITIES[entity] ?? full;
  });
}

function extractTweetTextFromOEmbedHtml(html: string): string {
  // X oEmbed wraps the tweet body in <blockquote class="twitter-tweet"><p ...>BODY</p>&mdash; ...</blockquote>
  const pMatch = html.match(/<p\b[^>]*>([\s\S]*?)<\/p>/i);
  const rawBody = pMatch ? pMatch[1] : html;

  let text = rawBody
    .replace(/<br\s*\/?>/gi, '\n')
    // Remove pic.twitter.com / pic.x.com media links that add noise
    .replace(/<a\b[^>]*>(?:https?:\/\/)?(?:pic\.(?:twitter|x)\.com|t\.co)\/[^<]*<\/a>/gi, '')
    // Strip remaining tags while preserving inner text
    .replace(/<[^>]+>/g, '');

  text = decodeHtmlEntities(text)
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();

  // Remove any trailing bare t.co or pic.twitter.com links
  text = text.replace(/(?:\s+(?:https?:\/\/)?(?:t\.co|pic\.(?:twitter|x)\.com)\/\S+)+\s*$/gi, '').trim();

  return text;
}

function extractHandleFromAuthorUrl(authorUrl?: string): string | null {
  if (!authorUrl) return null;
  const match = authorUrl.match(/(?:twitter\.com|x\.com)\/([A-Za-z0-9_]{1,30})(?:\/|\?|$)/i);
  const handle = match?.[1] ?? null;
  if (!handle || handle.toLowerCase() === 'i') return null;
  return handle;
}

export async function GET(request: Request): Promise<Response> {
  const { searchParams } = new URL(request.url);
  const rawUrl = searchParams.get('url')?.trim() ?? '';

  if (!rawUrl) {
    return NextResponse.json({ error: 'Missing tweet URL.' }, { status: 400 });
  }

  const parsed = parseTweetStatusUrl(rawUrl);
  if (!parsed) {
    return NextResponse.json(
      { error: 'Please paste a valid X / Twitter post URL (e.g. https://x.com/user/status/...).' },
      { status: 400 },
    );
  }

  const oembedEndpoint = `https://publish.x.com/oembed?url=${encodeURIComponent(
    parsed.canonicalUrl,
  )}&omit_script=true&dnt=true`;

  try {
    const res = await fetch(oembedEndpoint, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'User-Agent': 'Doblo/1.0 (+https://doblo.vercel.app)',
      },
      cache: 'no-store',
      signal: AbortSignal.timeout(10_000),
    });

    if (res.status === 404 || res.status === 403) {
      return NextResponse.json(
        { error: 'Could not load that post — it may be private, deleted, or unavailable.' },
        { status: 404 },
      );
    }

    if (!res.ok) {
      return NextResponse.json(
        { error: `X oEmbed returned HTTP ${res.status}. Try pasting the text directly.` },
        { status: 502 },
      );
    }

    const payload = (await res.json()) as TwitterOEmbedPayload;
    const text = payload.html ? extractTweetTextFromOEmbedHtml(payload.html) : '';
    if (!text || text.length < 4) {
      return NextResponse.json(
        { error: 'That post has no readable text (it may be image/video-only).' },
        { status: 422 },
      );
    }

    const authorHandle =
      extractHandleFromAuthorUrl(payload.author_url) ?? parsed.handle;
    const canonicalUrl = authorHandle
      ? `https://x.com/${authorHandle}/status/${parsed.tweetId}`
      : parsed.canonicalUrl;

    const result: LinkedTweetPreview = {
      tweetId: parsed.tweetId,
      url: canonicalUrl,
      authorName: payload.author_name?.trim() || (authorHandle ? `@${authorHandle}` : 'X Post'),
      authorHandle,
      text: text.slice(0, 500),
    };

    return NextResponse.json(result, {
      headers: {
        'cache-control': 'public, s-maxage=300, stale-while-revalidate=3600',
      },
    });
  } catch (err) {
    const msg =
      err instanceof Error && err.name === 'TimeoutError'
        ? 'Timed out loading that X post. Try again or paste the text directly.'
        : 'Could not reach X to fetch that post. Try pasting the text directly.';
    return NextResponse.json({ error: msg }, { status: 502 });
  }
}
