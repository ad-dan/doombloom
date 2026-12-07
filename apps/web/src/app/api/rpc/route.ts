import { SOLANA_DEFAULT_DEVNET_RPC } from '@doomorbloom/shared';
import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

function getUpstreamSolanaRpcUrl(): string {
  const candidates = [
    process.env.SOLANA_RPC_URL?.trim(),
    process.env.NEXT_PUBLIC_SOLANA_RPC_URL?.trim(),
    SOLANA_DEFAULT_DEVNET_RPC,
  ];
  for (const candidate of candidates) {
    if (candidate && /^https?:\/\//i.test(candidate)) {
      return candidate;
    }
  }
  return SOLANA_DEFAULT_DEVNET_RPC;
}

function isValidJsonRpcItem(item: unknown): item is Record<string, unknown> {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return false;
  const rec = item as Record<string, unknown>;
  return rec.jsonrpc === '2.0' && typeof rec.method === 'string' && rec.method.length > 0;
}

function isValidJsonRpcPayload(payload: unknown): boolean {
  if (Array.isArray(payload)) {
    return payload.length > 0 && payload.every(isValidJsonRpcItem);
  }
  return isValidJsonRpcItem(payload);
}

export async function OPTIONS(): Promise<Response> {
  return new Response(null, {
    status: 204,
    headers: {
      allow: 'POST, OPTIONS',
      'cache-control': 'no-store',
    },
  });
}

export async function POST(request: Request): Promise<Response> {
  let payload: unknown;
  try {
    payload = await request.json();
  } catch {
    return NextResponse.json(
      { jsonrpc: '2.0', error: { code: -32700, message: 'Parse error' }, id: null },
      { status: 400 },
    );
  }

  if (!isValidJsonRpcPayload(payload)) {
    return NextResponse.json(
      { jsonrpc: '2.0', error: { code: -32600, message: 'Invalid Request' }, id: null },
      { status: 400 },
    );
  }

  const upstreamUrl = getUpstreamSolanaRpcUrl();

  try {
    const upstream = await fetch(upstreamUrl, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
      },
      body: JSON.stringify(payload),
      cache: 'no-store',
      signal: AbortSignal.timeout(45_000),
    });

    const responseText = await upstream.text();
    return new Response(responseText, {
      status: upstream.status,
      headers: {
        'content-type': upstream.headers.get('content-type') || 'application/json',
        'cache-control': 'no-store',
      },
    });
  } catch (err) {
    // Never include upstreamUrl in client errors since it may contain an API key query param.
    const reason = err instanceof Error && err.name === 'TimeoutError'
      ? 'Upstream Solana RPC timed out'
      : 'Upstream Solana RPC request failed';
    return NextResponse.json(
      { jsonrpc: '2.0', error: { code: -32000, message: reason }, id: null },
      { status: 502 },
    );
  }
}
