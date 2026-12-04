import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

const ALLOWED_RPC_METHODS = new Set([
  'eth_chainId',
  'net_version',
  'web3_clientVersion',
  'eth_blockNumber',
  'eth_call',
  'eth_getBalance',
  'eth_getCode',
  'eth_getStorageAt',
  'eth_getTransactionCount',
  'eth_getTransactionByHash',
  'eth_getTransactionReceipt',
  'eth_getBlockByNumber',
  'eth_getBlockByHash',
  'eth_getLogs',
  'eth_estimateGas',
  'eth_gasPrice',
  'eth_maxPriorityFeePerGas',
  'eth_feeHistory',
]);

function getServerSepoliaRpcUrl(): string {
  const url =
    process.env.SEPOLIA_RPC_URL?.trim() ||
    process.env.NEXT_PUBLIC_SEPOLIA_RPC_URL?.trim();
  if (!url) {
    throw new Error('Server missing SEPOLIA_RPC_URL environment variable.');
  }
  return url;
}

interface JsonRpcItem {
  jsonrpc?: unknown;
  id?: unknown;
  method?: unknown;
  params?: unknown;
}

function validateRpcPayload(payload: unknown): { valid: boolean; error?: string; id?: unknown } {
  if (!payload || typeof payload !== 'object') {
    return { valid: false, error: 'Invalid JSON-RPC payload' };
  }
  const items = Array.isArray(payload) ? payload : [payload];
  if (items.length === 0 || items.length > 50) {
    return { valid: false, error: 'Batch size out of bounds (1-50)' };
  }
  for (const item of items as JsonRpcItem[]) {
    if (!item || typeof item !== 'object' || typeof item.method !== 'string') {
      return { valid: false, error: 'Missing JSON-RPC method', id: item?.id ?? null };
    }
    if (!ALLOWED_RPC_METHODS.has(item.method)) {
      return {
        valid: false,
        error: `RPC method "${item.method}" is not permitted on this read proxy`,
        id: item.id ?? null,
      };
    }
  }
  return { valid: true };
}

export async function POST(request: Request): Promise<Response> {
  try {
    const rpcUrl = getServerSepoliaRpcUrl();
    const rawBody = await request.text();
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawBody);
    } catch {
      return NextResponse.json(
        { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } },
        { status: 400 },
      );
    }

    const validation = validateRpcPayload(parsed);
    if (!validation.valid) {
      return NextResponse.json(
        {
          jsonrpc: '2.0',
          id: validation.id ?? null,
          error: { code: -32601, message: validation.error ?? 'Method not allowed' },
        },
        { status: 403 },
      );
    }

    const upstream = await fetch(rpcUrl, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
      },
      body: rawBody,
      cache: 'no-store',
    });

    const text = await upstream.text();
    return new Response(text, {
      status: upstream.status,
      headers: {
        'content-type': upstream.headers.get('content-type') || 'application/json',
        'cache-control': 'no-store',
      },
    });
  } catch (err) {
    return NextResponse.json(
      {
        jsonrpc: '2.0',
        id: null,
        error: {
          code: -32603,
          message: err instanceof Error ? err.message : 'Upstream RPC proxy failure',
        },
      },
      { status: 500 },
    );
  }
}
