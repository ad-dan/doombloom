import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const ALLOWED_GET_PATTERNS = [
  /^health$/,
  /^api\/topics$/,
  /^api\/topics\/index$/,
  /^api\/markets$/,
  /^api\/resolvers$/,
  /^api\/oracles\/status$/,
  /^api\/stan$/,
  /^api\/theses\/prompts$/,
  /^api\/wallet\/account$/,
  /^api\/yaps$/,
  /^api\/yaps\/[0-9a-fA-F-]+$/,
];

const ALLOWED_POST_PATTERNS = [
  /^api\/auth\/challenge$/,
  /^api\/auth\/verify$/,
  /^api\/wallet\/deposit\/prepare$/,
  /^api\/wallet\/deposit\/confirm$/,
  /^api\/wallet\/withdraw$/,
  /^api\/topics\/refresh$/,
  /^api\/topics\/index\/refresh$/,
  /^api\/faucet$/,
  /^api\/theses\/draft$/,
  /^api\/theses\/prompts\/refresh$/,
  /^api\/theses\/seed$/,
  /^api\/trades\/prepare$/,
  /^api\/trades\/execute$/,
  /^api\/positions\/sell$/,
  /^api\/positions\/claim$/,
  /^api\/stan\/preview$/,
  /^api\/stan\/deposit$/,
  /^api\/stan\/claim\/prepare$/,
  /^api\/stan\/claim\/confirm$/,
  /^api\/stan\/exit\/prepare$/,
  /^api\/stan\/exit\/confirm$/,
  /^api\/stan\/rotate$/,
  /^api\/markets\/auto-settle$/,
  /^api\/markets\/[1-9A-HJ-NP-Za-km-z0-9a-fA-F:-]+\/settle$/,
  /^api\/yaps$/,
  /^api\/yaps\/[0-9a-fA-F-]+\/(trade|resolve|join|whitelist)$/,
];

function getRailwayBaseUrl(): string {
  const url =
    process.env.RAILWAY_API_URL?.trim() ||
    process.env.NEXT_PUBLIC_RAILWAY_API_URL?.trim();
  if (!url) {
    throw new Error('Server missing RAILWAY_API_URL environment variable.');
  }
  return url.replace(/\/+$/, '');
}

function isAllowedPath(method: string, joinedPath: string): boolean {
  const patterns = method === 'GET' ? ALLOWED_GET_PATTERNS : ALLOWED_POST_PATTERNS;
  return patterns.some((re) => re.test(joinedPath));
}

async function handleProxy(
  request: Request,
  context: { params: Promise<{ path: string[] }> },
): Promise<Response> {
  try {
    const { path } = await context.params;
    const joinedPath = path.join('/');
    if (!isAllowedPath(request.method, joinedPath)) {
      return NextResponse.json(
        { error: `Proxy route not allowed: ${request.method} /${joinedPath}` },
        { status: 403 },
      );
    }

    const baseUrl = getRailwayBaseUrl();
    const incomingUrl = new URL(request.url);
    const targetUrl = `${baseUrl}/${joinedPath}${incomingUrl.search}`;

    const forwardHeaders = new Headers();
    const contentType = request.headers.get('content-type');
    if (contentType) forwardHeaders.set('content-type', contentType);
    const authorization = request.headers.get('authorization');
    if (authorization) forwardHeaders.set('authorization', authorization);

    const body =
      request.method === 'GET' || request.method === 'HEAD'
        ? undefined
        : await request.text();

    const upstream = await fetch(targetUrl, {
      method: request.method,
      headers: forwardHeaders,
      body: body && body.length > 0 ? body : undefined,
      cache: 'no-store',
    });

    const responseHeaders = new Headers();
    responseHeaders.set(
      'content-type',
      upstream.headers.get('content-type') || 'application/json',
    );
    responseHeaders.set('cache-control', 'no-store');

    const responseText = await upstream.text();
    return new Response(responseText, {
      status: upstream.status,
      headers: responseHeaders,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Backend proxy request failed' },
      { status: 502 },
    );
  }
}

export async function GET(
  request: Request,
  context: { params: Promise<{ path: string[] }> },
): Promise<Response> {
  return handleProxy(request, context);
}

export async function POST(
  request: Request,
  context: { params: Promise<{ path: string[] }> },
): Promise<Response> {
  return handleProxy(request, context);
}
