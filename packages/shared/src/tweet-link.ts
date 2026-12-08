export interface LinkedTweetPreview {
  tweetId: string;
  url: string;
  authorName: string;
  authorHandle: string | null;
  text: string;
}

const TWEET_URL_REGEX =
  /https?:\/\/(?:www\.|mobile\.)?(?:x\.com|twitter\.com)\/(?:i\/web|[A-Za-z0-9_]{1,30})\/status(?:es)?\/(\d{5,25})(?:\?[^\s]*)?/i;

const STANDALONE_TWEET_URL_REGEX =
  /^https?:\/\/(?:www\.|mobile\.)?(?:x\.com|twitter\.com)\/(?:i\/web|[A-Za-z0-9_]{1,30})\/status(?:es)?\/(\d{5,25})(?:\/[^\s]*)?(?:\?[^\s]*)?$/i;

const TRAILING_SOURCE_LINE_REGEX =
  /\n{2,}—\s*(?:(@[A-Za-z0-9_]{1,30})\s*·\s*)?(https?:\/\/(?:x\.com|twitter\.com)\/[A-Za-z0-9_]{1,30}\/status\/\d{5,25})\s*$/i;

export function parseTweetStatusUrl(
  input: string,
): { tweetId: string; handle: string | null; canonicalUrl: string } | null {
  const match = input.trim().match(TWEET_URL_REGEX);
  if (!match) return null;

  const tweetId = match[1];
  const full = match[0];
  const handleMatch = full.match(
    /(?:x\.com|twitter\.com)\/([A-Za-z0-9_]{1,30})\/status/i,
  );
  const rawHandle = handleMatch?.[1] ?? null;
  const handle =
    rawHandle && rawHandle.toLowerCase() !== 'i' ? rawHandle : null;

  const canonicalUrl = handle
    ? `https://x.com/${handle}/status/${tweetId}`
    : `https://x.com/i/web/status/${tweetId}`;

  return { tweetId, handle, canonicalUrl };
}

export function isStandaloneTweetUrl(input: string): boolean {
  return STANDALONE_TWEET_URL_REGEX.test(input.trim());
}

/**
 * Formats a thesis body with an attached tweet source footer so it persists cleanly
 * inside `raw_text` without requiring a schema migration.
 */
export function attachTweetSourceToRawText(
  text: string,
  tweet: Pick<LinkedTweetPreview, 'url' | 'authorHandle'>,
  maxTotalLength = 590,
): string {
  const handlePart = tweet.authorHandle
    ? `@${tweet.authorHandle.replace(/^@/, '')} · `
    : '';
  const footer = `\n\n— ${handlePart}${tweet.url}`;
  const cleanBody = text.trim();
  const maxBodyLen = Math.max(40, maxTotalLength - footer.length);
  const trimmedBody =
    cleanBody.length > maxBodyLen
      ? `${cleanBody.slice(0, maxBodyLen - 1).trimEnd()}…`
      : cleanBody;
  return `${trimmedBody}${footer}`;
}

/**
 * Extracts a trailing linked-tweet attribution footer from `raw_text`, if present.
 */
export function splitTweetSourceFromRawText(rawText: string): {
  body: string;
  source: { url: string; authorHandle: string | null } | null;
} {
  const trimmed = rawText.trim();
  const match = trimmed.match(TRAILING_SOURCE_LINE_REGEX);
  if (!match) {
    return { body: trimmed, source: null };
  }

  const authorHandle = match[1] ? match[1].replace(/^@/, '') : null;
  const url = match[2];
  const body = trimmed.slice(0, match.index).trim();
  return {
    body,
    source: { url, authorHandle },
  };
}
