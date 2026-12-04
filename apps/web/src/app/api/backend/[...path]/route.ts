import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const ALLOWED_GET_PATTERNS = [
  /^health$/,
  /^api\/auth\/nonce$/,
  /^api\/wallet\/quote$/,
  /^api\/wallet\/0x[0-9a-fA-F]{40}$/,
  /^api\/topics$/,
  /^api\/x402\/thesis$/,
  /^agents\/(scout|critic|trader|warden)\.json$/,
];

const ALLOWED_POST_PATTERNS = [
  /^api\/auth\/verify$/,
  /^api\/wallet\/deposit$/,
  /^api\/wallet\/limits$/,
  /^api\/wallet\/withdraw$/,
  /^api\/topics\/refresh$/,
  /^api\/theses$/,
  /^api\/theses\/[0-9a-fA-F-]+\/refresh$/,
  /^api\/theses\/[0-9a-fA-F-]+\/close$/,
  /^api\/positions\/[0-9a-fA-F-]+\/settle$/,
  /^api\/demo\/rogue-test$/,
  /^a2a\/(scout|critic|trader|warden)$/,
  /^mcp\/(scout|critic|trader|warden)$/,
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
    const authToken = request.headers.get('x-auth-token');
    if (authToken) forwardHeaders.set('x-auth-token', authToken);
    const xPayment = request.headers.get('x-payment');
    if (xPayment) forwardHeaders.set('x-payment', xPayment);
    const paymentSig = request.headers.get('payment-signature');
    if (paymentSig) forwardHeaders.set('payment-signature', paymentSig);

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

    const xPayRequired = upstream.headers.get('x-payment-required');
    if (xPayRequired) responseHeaders.set('x-payment-required', xPayRequired);

    const xPayResponse = upstream.headers.get('x-payment-response');
    if (xPayResponse) responseHeaders.set('x-payment-response', xPayResponse);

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
